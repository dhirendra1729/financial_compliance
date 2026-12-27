package com.kfs.packs;

import com.kfs.cases.ResourceNotFoundException;
import com.kfs.packs.JurisdictionPackRepository.FactSchemaRecord;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.JurisdictionPackRepository.PackSigningKeyRecord;
import com.kfs.packs.PackFixtureVerifier.FixtureVerificationReport;
import com.kfs.packs.PackFixtureVerifier.GoldenFixture;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Safe fail-closed pack installer (Phase 1f / BC3):
 * - Re-verifies pack status (VERIFIED), active signing key window, and Ed25519 signature.
 * - Requires 100% golden-fixture pass rate before staging any rule.
 * - Always stages rules as REVIEW_PENDING (never auto-activating), preserving 4-eyes Maker-Checker.
 * - Propagates V17 rule governance metadata (severity, waivable) to compliance.rules.
 */
@Service
public class PackInstallService {

    public record PackInstallResult(
            UUID packRowId,
            String packId,
            String packVersion,
            FixtureVerificationReport fixtureReport,
            List<UUID> stagedRuleVersionIds,
            List<String> stagedRuleIds
    ) {}

    private final JurisdictionPackRepository packRepository;
    private final Ed25519PackVerifier packVerifier;
    private final PackFixtureVerifier fixtureVerifier;
    private final RuleLifecycleService ruleLifecycleService;
    private final AuditLedgerService auditLedgerService;
    private final ObjectMapper objectMapper;

    public PackInstallService(
            JurisdictionPackRepository packRepository,
            Ed25519PackVerifier packVerifier,
            PackFixtureVerifier fixtureVerifier,
            RuleLifecycleService ruleLifecycleService,
            AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper
    ) {
        this.packRepository = packRepository;
        this.packVerifier = packVerifier;
        this.fixtureVerifier = fixtureVerifier;
        this.ruleLifecycleService = ruleLifecycleService;
        this.auditLedgerService = auditLedgerService;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public FixtureVerificationReport verifyPackFixtures(UUID packRowId, List<GoldenFixture> fixtures) {
        VerifiedPackContext ctx = loadAndReverifyPack(packRowId);
        List<GoldenFixture> effectiveFixtures = resolveEffectiveFixtures(ctx.manifestNode(), fixtures);
        if (effectiveFixtures.isEmpty()) {
            throw new IllegalArgumentException("At least one golden fixture is required to verify a jurisdiction pack");
        }
        return fixtureVerifier.verify(
                ctx.pack().manifestJcsJson(),
                ctx.schema().jsonSchema(),
                ctx.schema().schemaSha256(),
                effectiveFixtures
        );
    }

    @Transactional
    public PackInstallResult installPack(UUID packRowId, List<GoldenFixture> fixtures) {
        String tenantId = requireWritableTenantId();
        VerifiedPackContext ctx = loadAndReverifyPack(packRowId);
        List<GoldenFixture> effectiveFixtures = resolveEffectiveFixtures(ctx.manifestNode(), fixtures);
        if (effectiveFixtures.isEmpty()) {
            throw new IllegalArgumentException("At least one golden fixture is required before installing a pack");
        }

        FixtureVerificationReport report = fixtureVerifier.verify(
                ctx.pack().manifestJcsJson(),
                ctx.schema().jsonSchema(),
                ctx.schema().schemaSha256(),
                effectiveFixtures
        );
        if (!report.allPassed()) {
            throw new IllegalStateException(
                    "Pack installation aborted: golden fixture pass rate " + report.passedFixtures()
                            + "/" + report.totalFixtures() + " (100% required)"
            );
        }

        JsonNode rules = ctx.manifestNode().get("rules");
        if (rules == null || !rules.isArray() || rules.isEmpty()) {
            throw new IllegalArgumentException("Jurisdiction pack manifest contains zero rules");
        }

        String actor = KfsSecurityContext.currentSubjectOrFallback("SYSTEM_PACK_INSTALLER");
        List<UUID> stagedVersionIds = new ArrayList<>(rules.size());
        List<String> stagedRuleIds = new ArrayList<>(rules.size());

        for (JsonNode r : rules) {
            String ruleId = r.path("rule_id").asText("").trim();
            String title = r.path("title").asText(ruleId).trim();
            String citationRef = r.path("citation_ref").asText("").trim();
            String issuer = r.path("issuer").asText(ctx.pack().regulatorCode()).trim();
            String jurisdiction = r.path("jurisdiction").asText(ctx.pack().countryCode()).trim();
            String domainPack = r.path("domain_pack").asText(ctx.pack().packId()).trim();
            String sourceText = r.path("source_text").asText(title).trim();
            String severity = r.path("severity").asText("HIGH").trim().toUpperCase();
            boolean waivable = !r.has("waivable") || r.get("waivable").asBoolean(true);
            String validFromStr = r.hasNonNull("effective_date")
                    ? r.get("effective_date").asText()
                    : ctx.pack().effectiveDate().toString();
            LocalDate validFrom = LocalDate.parse(validFromStr);

            String appAstJson = objectMapper.writeValueAsString(r.get("applicability_ast"));
            String ruleAstJson = objectMapper.writeValueAsString(r.get("rule_ast"));
            String metricsJson = objectMapper.writeValueAsString(Map.of(
                    "source", "signed_jurisdiction_pack",
                    "packId", ctx.pack().packId(),
                    "packVersion", ctx.pack().packVersion(),
                    "fixturePassRate", report.passRate(),
                    "fixturesPassed", report.passedFixtures()
            ));

            RuleVersionRecord staged = ruleLifecycleService.submitReviewPendingDraftWithGovernance(
                    new ManualDraftCommand(
                            ruleId,
                            issuer,
                            jurisdiction,
                            domainPack,
                            title,
                            citationRef,
                            validFrom,
                            null,
                            "ORIGINAL",
                            null,
                            sourceText,
                            appAstJson,
                            ruleAstJson,
                            "[]",
                            metricsJson
                    ),
                    actor,
                    severity,
                    waivable
            );
            stagedVersionIds.add(staged.ruleVersionId());
            stagedRuleIds.add(ruleId);
        }

        if (auditLedgerService != null) {
            auditLedgerService.appendEvent(
                    "packs-" + tenantId,
                    "PACK_INSTALLED",
                    null,
                    ctx.pack().packId(),
                    null,
                    ctx.pack().countryCode(),
                    "REVIEW_PENDING",
                    List.of(),
                    Map.of(),
                    null,
                    Map.of(
                            "packRowId", ctx.pack().packRowId().toString(),
                            "packId", ctx.pack().packId(),
                            "packVersion", ctx.pack().packVersion(),
                            "manifestSha256", ctx.pack().manifestSha256(),
                            "fixturesPassed", report.passedFixtures(),
                            "fixturesTotal", report.totalFixtures(),
                            "stagedRuleIds", stagedRuleIds
                    )
            );
        }

        return new PackInstallResult(
                ctx.pack().packRowId(),
                ctx.pack().packId(),
                ctx.pack().packVersion(),
                report,
                List.copyOf(stagedVersionIds),
                List.copyOf(stagedRuleIds)
        );
    }

    private VerifiedPackContext loadAndReverifyPack(UUID packRowId) {
        if (packRowId == null) {
            throw new IllegalArgumentException("packRowId is required");
        }
        JurisdictionPackRecord pack = packRepository.findVisiblePack(packRowId)
                .orElseThrow(() -> new ResourceNotFoundException("Jurisdiction pack not found: " + packRowId));
        if (!"VERIFIED".equals(pack.packStatus())) {
            throw new IllegalStateException("Only VERIFIED jurisdiction packs can be verified or installed");
        }
        PackSigningKeyRecord key = packRepository.findVisibleSigningKeyByRowId(pack.signingKeyRowId())
                .orElseThrow(() -> new IllegalStateException("Pack signing key is not visible or does not exist"));
        if (!"ACTIVE".equals(key.status())) {
            throw new IllegalStateException("Pack signing key is not ACTIVE");
        }
        Instant now = Instant.now();
        if (key.validFrom() != null && now.isBefore(key.validFrom())) {
            throw new IllegalStateException("Pack signing key is not yet valid");
        }
        if (key.validUntil() != null && !now.isBefore(key.validUntil())) {
            throw new IllegalStateException("Pack signing key has expired");
        }
        packVerifier.verify(
                key.algorithm(),
                key.publicKeyBase64(),
                key.keyFingerprintSha256(),
                pack.manifestJcsJson(),
                pack.manifestSha256(),
                pack.signatureBase64()
        );
        FactSchemaRecord schema = packRepository.findVisibleFactSchema(pack.factSchemaId())
                .orElseThrow(() -> new IllegalStateException("Referenced FactSchema is not visible or does not exist"));
        JsonNode manifestNode;
        try {
            manifestNode = objectMapper.readTree(pack.manifestJcsJson());
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to parse verified pack manifest JSON");
        }
        return new VerifiedPackContext(pack, schema, manifestNode);
    }

    private List<GoldenFixture> resolveEffectiveFixtures(JsonNode manifestNode, List<GoldenFixture> supplied) {
        if (supplied != null && !supplied.isEmpty()) {
            return supplied;
        }
        JsonNode embedded = manifestNode.get("golden_fixtures");
        if (embedded != null && embedded.isArray() && !embedded.isEmpty()) {
            return fixtureVerifier.parseFixturesJson(objectMapper.writeValueAsString(embedded));
        }
        return List.of();
    }

    private static String requireWritableTenantId() {
        String tenantId = TenantContext.requireCurrent().tenantId();
        if (tenantId == null || tenantId.isBlank() || "GLOBAL".equals(tenantId.trim())) {
            throw new AccessDeniedException("GLOBAL scope is read-only for pack installation");
        }
        return tenantId.trim();
    }

    private record VerifiedPackContext(
            JurisdictionPackRecord pack,
            FactSchemaRecord schema,
            JsonNode manifestNode
    ) {}
}

