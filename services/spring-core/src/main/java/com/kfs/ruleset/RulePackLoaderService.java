package com.kfs.ruleset;

import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;
import tools.jackson.databind.ObjectMapper;

/**
 * Loads structured central/state rule packs through the fail-closed RuleLifecycleService.
 * Packs ALWAYS enter REVIEW_PENDING first and require explicit human approval to activate.
 */
@Service
public class RulePackLoaderService {

    private final RuleLifecycleService lifecycleService;
    private final RuleRepository ruleRepository;
    private final ObjectMapper objectMapper;

    public RulePackLoaderService(
            RuleLifecycleService lifecycleService,
            RuleRepository ruleRepository,
            ObjectMapper objectMapper
    ) {
        this.lifecycleService = lifecycleService;
        this.ruleRepository = ruleRepository;
        this.objectMapper = objectMapper;
    }

    @SuppressWarnings("unchecked")
    @Transactional
    public List<RuleVersionRecord> loadPack(
            Path yamlPath,
            boolean activateWithApproval,
            String approvedBy,
            String reviewNotes
    ) throws IOException {
        if (yamlPath == null) {
            throw new IllegalArgumentException("yamlPath is required");
        }
        if (activateWithApproval && (approvedBy == null || approvedBy.isBlank())) {
            throw new IllegalArgumentException("approvedBy must be non-blank to approve/activate a rule pack");
        }

        LoaderOptions loaderOptions = new LoaderOptions();
        loaderOptions.setMaxAliasesForCollections(50);
        loaderOptions.setCodePointLimit(2 * 1024 * 1024);
        loaderOptions.setNestingDepthLimit(32);
        loaderOptions.setAllowDuplicateKeys(false);
        loaderOptions.setAllowRecursiveKeys(false);
        Yaml yaml = new Yaml(new SafeConstructor(loaderOptions));
        Map<String, Object> pack;
        try (InputStream in = openPackStream(yamlPath)) {
            pack = yaml.load(in);
        }
        if (pack == null || !pack.containsKey("rules")) {
            throw new IllegalArgumentException("Invalid rule pack YAML: missing 'rules'");
        }

        String issuer = String.valueOf(pack.get("issuer"));
        String jurisdiction = String.valueOf(pack.get("jurisdiction"));
        String domainPack = String.valueOf(pack.get("domainPack"));
        LocalDate effectiveDate = LocalDate.parse(String.valueOf(pack.get("effectiveDate")));
        List<Map<String, Object>> rules = (List<Map<String, Object>>) pack.get("rules");

        List<RuleVersionRecord> results = new ArrayList<>();
        for (Map<String, Object> rule : rules) {
            String ruleId = String.valueOf(rule.get("ruleId"));
            String title = String.valueOf(rule.get("title"));
            String citationRef = String.valueOf(rule.get("citationRef"));
            String amendmentType = String.valueOf(rule.getOrDefault("amendmentType", "ORIGINAL"));
            String sourceText = String.valueOf(rule.get("sourceText"));
            String appJson = objectMapper.writeValueAsString(rule.get("applicabilityAst"));
            String ruleJson = objectMapper.writeValueAsString(rule.get("ruleAst"));
            String desiredSha = sha256Hex(ruleJson);

            Optional<RuleVersionRecord> existingActive = ruleRepository.findActiveRuleForUpdate(ruleId);
            if (existingActive.isPresent() && desiredSha.equals(existingActive.get().astSha256())) {
                results.add(existingActive.get());
                continue;
            }

            UUID supersedesId = existingActive.map(RuleVersionRecord::ruleVersionId).orElse(null);
            String effectiveAmendment = supersedesId != null ? "SUBSTITUTION" : amendmentType;
            RuleVersionRecord draft = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    ruleId,
                    issuer,
                    jurisdiction,
                    domainPack,
                    title,
                    citationRef,
                    effectiveDate,
                    null,
                    effectiveAmendment,
                    supersedesId,
                    sourceText,
                    appJson,
                    ruleJson,
                    "[]",
                    "{\"schemaValidRate\":1.0,\"astRoundTripRate\":1.0,\"source\":\"rule_pack\"}"
            ), "SYSTEM_PACK_LOADER");

            if (activateWithApproval) {
                lifecycleService.approveVersion(draft.ruleVersionId(), approvedBy, reviewNotes);
                results.add(lifecycleService.activateVersion(draft.ruleVersionId(), approvedBy, reviewNotes));
            } else {
                results.add(draft);
            }
        }
        return results;
    }

    /**
     * Resolves rule pack YAML strictly within allowlisted rule-packs roots.
     * Forbids absolute paths, '..' traversal segments, null bytes, and symlink escapes (GAP-07).
     */
    static InputStream openPackStream(Path yamlPath) throws IOException {
        if (yamlPath == null) {
            throw new IllegalArgumentException("yamlPath is required");
        }
        String raw = yamlPath.toString();
        if (raw.isBlank() || raw.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Invalid rule pack path");
        }
        if (yamlPath.isAbsolute() || raw.startsWith("/") || raw.startsWith("\\")) {
            throw new IllegalArgumentException("Absolute rule pack paths are forbidden: " + yamlPath);
        }
        String unified = raw.replace('\\', '/');
        for (String segment : unified.split("/")) {
            if ("..".equals(segment)) {
                throw new IllegalArgumentException("Path traversal '..' is forbidden in rule pack path: " + yamlPath);
            }
        }
        Path normalizedInput = yamlPath.normalize();
        if (normalizedInput.isAbsolute() || normalizedInput.startsWith("..")) {
            throw new IllegalArgumentException("Invalid rule pack path: " + yamlPath);
        }

        String relUnderRulePacks = unified;
        while (relUnderRulePacks.startsWith("./")) {
            relUnderRulePacks = relUnderRulePacks.substring(2);
        }
        if (relUnderRulePacks.startsWith("rule-packs/")) {
            relUnderRulePacks = relUnderRulePacks.substring("rule-packs/".length());
        }
        if (relUnderRulePacks.isBlank() || relUnderRulePacks.startsWith("/")) {
            throw new IllegalArgumentException("Invalid rule pack path: " + yamlPath);
        }
        String lowerRel = relUnderRulePacks.toLowerCase(java.util.Locale.ROOT);
        if (!lowerRel.endsWith(".yaml") && !lowerRel.endsWith(".yml")) {
            throw new IllegalArgumentException("Rule pack path must reference a .yaml or .yml file: " + yamlPath);
        }

        List<Path> allowedRoots = List.of(
                Path.of("rule-packs"),
                Path.of("../../rule-packs"),
                Path.of("/app/rule-packs")
        );
        for (Path root : allowedRoots) {
            if (!Files.isDirectory(root)) {
                continue;
            }
            Path realRoot = root.toRealPath();
            Path candidate = realRoot.resolve(relUnderRulePacks).normalize();
            if (!candidate.startsWith(realRoot)) {
                throw new IllegalArgumentException("Rule pack path escapes allowlisted root: " + yamlPath);
            }
            if (Files.exists(candidate)) {
                Path realCandidate = candidate.toRealPath();
                if (!realCandidate.startsWith(realRoot)) {
                    throw new IllegalArgumentException(
                            "Symlink escape outside allowlisted rule-packs directory is forbidden: " + yamlPath
                    );
                }
                if (Files.isRegularFile(realCandidate)) {
                    return Files.newInputStream(realCandidate);
                }
            }
        }

        String cpResource = "/rule-packs/" + relUnderRulePacks;
        InputStream cpStream = RulePackLoaderService.class.getResourceAsStream(cpResource);
        if (cpStream != null) {
            return cpStream;
        }
        throw new IllegalArgumentException("Rule pack not found under allowlisted rule-packs root: " + yamlPath);
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
