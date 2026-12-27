package com.kfs.ruleset;

import com.kfs.client.PythonLlmClient;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Enforces the human-in-the-loop rule lifecycle:
 * DRAFT / REVIEW_PENDING -> APPROVED -> ACTIVE -> SUPERSEDED / REPEALED.
 * LLM-compiled rules NEVER auto-activate.
 */
@Service
public class RuleLifecycleService {

    public record IngestCommand(
            String ruleId,
            String issuer,
            String jurisdiction,
            String domainPack,
            String title,
            String citationRef,
            LocalDate validFrom,
            LocalDate validTo,
            String amendmentType,
            UUID supersedesVersionId,
            String sourceType,
            String rawContent,
            String filePath
    ) {}

    public record ManualDraftCommand(
            String ruleId,
            String issuer,
            String jurisdiction,
            String domainPack,
            String title,
            String citationRef,
            LocalDate validFrom,
            LocalDate validTo,
            String amendmentType,
            UUID supersedesVersionId,
            String sourceText,
            String applicabilityAstJson,
            String ruleAstJson,
            String deoGenFixturesJson,
            String compileMetricsJson
    ) {}

    public record RuleEvaluationResult(
            String ruleId,
            UUID ruleVersionId,
            int versionNum,
            String jurisdiction,
            String citationRef,
            ApplicabilityDecision applicability,
            TraceNode trace
    ) {}

    private final RuleRepository ruleRepository;
    private final RuleCacheService ruleCacheService;
    private final RuleApplicabilityEvaluator applicabilityEvaluator;
    private final RuleEvaluator ruleEvaluator;
    private final PythonLlmClient pythonLlmClient;
    private final com.kfs.privacy.AuditLedgerService auditLedgerService;
    private final com.kfs.assistant.KnowledgeBaseService knowledgeBaseService;
    private final ObjectMapper objectMapper;

    public RuleLifecycleService(
            RuleRepository ruleRepository,
            RuleCacheService ruleCacheService,
            RuleApplicabilityEvaluator applicabilityEvaluator,
            RuleEvaluator ruleEvaluator,
            PythonLlmClient pythonLlmClient,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            com.kfs.assistant.KnowledgeBaseService knowledgeBaseService,
            ObjectMapper objectMapper
    ) {
        this.ruleRepository = ruleRepository;
        this.ruleCacheService = ruleCacheService;
        this.applicabilityEvaluator = applicabilityEvaluator;
        this.ruleEvaluator = ruleEvaluator;
        this.pythonLlmClient = pythonLlmClient;
        this.auditLedgerService = auditLedgerService;
        this.knowledgeBaseService = knowledgeBaseService;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public List<RuleVersionRecord> ingestRegulation(IngestCommand cmd) {
        PythonLlmClient.IngestRegulationResponse response = pythonLlmClient.ingestRegulation(
                new PythonLlmClient.IngestRegulationRequest(
                        cmd.ruleId(),
                        cmd.issuer(),
                        cmd.jurisdiction(),
                        cmd.domainPack(),
                        cmd.title(),
                        cmd.citationRef(),
                        cmd.sourceType() != null ? cmd.sourceType() : "text",
                        cmd.rawContent(),
                        cmd.filePath()
                )
        );
        if (response == null || response.clauses() == null || response.clauses().isEmpty()) {
            throw new IllegalStateException("Ingestion service returned zero compiled clauses");
        }

        String metricsJson = response.metrics() != null
                ? objectMapper.writeValueAsString(response.metrics())
                : "{}";

        List<RuleVersionRecord> inserted = new ArrayList<>();
        for (int i = 0; i < response.clauses().size(); i++) {
            PythonLlmClient.CompiledClauseDto clause = response.clauses().get(i);
            String effectiveRuleId = response.clauses().size() == 1
                    ? cmd.ruleId()
                    : cmd.ruleId() + "__" + (clause.clauseId() != null ? clause.clauseId() : ("C" + (i + 1)));

            String appJson = objectMapper.writeValueAsString(clause.applicabilityAst());
            String ruleJson = objectMapper.writeValueAsString(clause.ruleAst());
            // Fail-closed validation: AST must deserialize cleanly into closed RuleNode hierarchy.
            ruleCacheService.parseAst(appJson);
            ruleCacheService.parseAst(ruleJson);

            ruleRepository.upsertRuleHeader(
                    effectiveRuleId,
                    cmd.issuer(),
                    cmd.jurisdiction(),
                    cmd.domainPack(),
                    cmd.title()
            );
            int versionNum = ruleRepository.nextVersionNum(effectiveRuleId);
            String fixturesJson = clause.deoGenFixtures() != null
                    ? objectMapper.writeValueAsString(clause.deoGenFixtures())
                    : "[]";
            String sha = (clause.astSha256() != null && clause.astSha256().length() == 64)
                    ? clause.astSha256()
                    : sha256Hex(ruleJson);

            String createdBy = KfsSecurityContext.currentSubjectOrFallback("SYSTEM_LEGACY");
            UUID versionId = ruleRepository.insertVersion(
                    effectiveRuleId,
                    versionNum,
                    "REVIEW_PENDING",
                    cmd.validFrom(),
                    cmd.validTo(),
                    cmd.supersedesVersionId(),
                    cmd.amendmentType(),
                    clause.citationRef() != null ? clause.citationRef() : cmd.citationRef(),
                    clause.sourceText(),
                    appJson,
                    ruleJson,
                    sha,
                    fixturesJson,
                    metricsJson,
                    createdBy
            );

            if (clause.citationEdges() != null) {
                for (Map<String, String> edge : clause.citationEdges()) {
                    String edgeType = edge.getOrDefault("edge_type", "REFERENCES");
                    String targetRef = edge.getOrDefault("target_ref", "");
                    if (!targetRef.isBlank()) {
                        ruleRepository.insertCitationEdge(versionId, edgeType, targetRef);
                    }
                }
            }
            RuleVersionRecord saved = ruleRepository.findVersionById(versionId).orElseThrow();
            knowledgeBaseService.syncRuleVersion(saved);
            inserted.add(saved);
        }
        return inserted;
    }

    @Transactional
    public RuleVersionRecord submitReviewPendingDraft(ManualDraftCommand cmd) {
        return submitReviewPendingDraft(cmd, null);
    }

    @Transactional
    public RuleVersionRecord submitReviewPendingDraft(ManualDraftCommand cmd, String createdByOverride) {
        return submitReviewPendingDraftInternal(cmd, createdByOverride, null, null);
    }

    @Transactional
    public RuleVersionRecord submitReviewPendingDraftWithGovernance(
            ManualDraftCommand cmd,
            String createdByOverride,
            String severity,
            boolean waivable
    ) {
        return submitReviewPendingDraftInternal(cmd, createdByOverride, severity, waivable);
    }

    private RuleVersionRecord submitReviewPendingDraftInternal(
            ManualDraftCommand cmd,
            String createdByOverride,
            String severity,
            Boolean waivable
    ) {
        ruleCacheService.parseAst(cmd.applicabilityAstJson());
        ruleCacheService.parseAst(cmd.ruleAstJson());

        if (severity != null && waivable != null) {
            ruleRepository.upsertRuleHeader(
                    cmd.ruleId(),
                    cmd.issuer(),
                    cmd.jurisdiction(),
                    cmd.domainPack(),
                    cmd.title(),
                    severity,
                    waivable
            );
        } else {
            ruleRepository.upsertRuleHeader(
                    cmd.ruleId(),
                    cmd.issuer(),
                    cmd.jurisdiction(),
                    cmd.domainPack(),
                    cmd.title()
            );
        }
        int nextVer = ruleRepository.nextVersionNum(cmd.ruleId());
        String sha = sha256Hex(cmd.ruleAstJson());
        String createdBy = (createdByOverride != null && !createdByOverride.isBlank())
                ? createdByOverride.trim()
                : KfsSecurityContext.currentSubjectOrFallback("SYSTEM_LEGACY");
        UUID id = ruleRepository.insertVersion(
                cmd.ruleId(),
                nextVer,
                "REVIEW_PENDING",
                cmd.validFrom(),
                cmd.validTo(),
                cmd.supersedesVersionId(),
                cmd.amendmentType(),
                cmd.citationRef(),
                cmd.sourceText(),
                cmd.applicabilityAstJson(),
                cmd.ruleAstJson(),
                sha,
                cmd.deoGenFixturesJson(),
                cmd.compileMetricsJson(),
                createdBy
        );
        RuleVersionRecord saved = ruleRepository.findVersionById(id).orElseThrow();
        knowledgeBaseService.syncRuleVersion(saved);
        return saved;
    }

    @Transactional
    public RuleVersionRecord approveVersion(UUID versionId, String approvedBy, String reviewNotes) {
        String effectiveApprover = resolveActor(approvedBy);
        if (effectiveApprover == null || effectiveApprover.isBlank()) {
            throw new IllegalArgumentException("approvedBy must be non-blank for human sign-off");
        }
        RuleVersionRecord rec = ruleRepository.findVersionById(versionId)
                .orElseThrow(() -> new IllegalArgumentException("Rule version not found: " + versionId));
        enforceTenantOwnershipForMutation(rec);
        if (!"DRAFT".equals(rec.status()) && !"REVIEW_PENDING".equals(rec.status())) {
            throw new IllegalStateException("Only DRAFT or REVIEW_PENDING can be approved; found " + rec.status());
        }
        enforceMakerChecker(rec.createdBy(), effectiveApprover);

        ruleCacheService.parseAst(rec.applicabilityAstJson());
        ruleCacheService.parseAst(rec.ruleAstJson());

        ruleRepository.approveVersion(versionId, effectiveApprover, reviewNotes);
        RuleVersionRecord approved = ruleRepository.findVersionById(versionId).orElseThrow();
        knowledgeBaseService.syncRuleVersion(approved);
        return approved;
    }

    @Transactional
    public RuleVersionRecord activateVersion(UUID versionId, String activatedBy, String reviewNotes) {
        String effectiveActivator = resolveActor(activatedBy);
        if (effectiveActivator == null || effectiveActivator.isBlank()) {
            throw new IllegalArgumentException("activatedBy must be non-blank to activate a rule");
        }
        RuleVersionRecord rec = ruleRepository.findVersionById(versionId)
                .orElseThrow(() -> new IllegalArgumentException("Rule version not found: " + versionId));
        enforceTenantOwnershipForMutation(rec);
        if (!"APPROVED".equals(rec.status())) {
            throw new IllegalStateException(
                    "Fail-closed gate: version must be APPROVED before activation (current status=" + rec.status() + ")"
            );
        }
        ruleCacheService.parseAst(rec.applicabilityAstJson());
        ruleCacheService.parseAst(rec.ruleAstJson());

        if (rec.supersedesVersionId() != null) {
            ruleRepository.supersedeVersion(rec.supersedesVersionId(), rec.validFrom());
        }

        ruleRepository.activateVersion(versionId, effectiveActivator, reviewNotes);
        ruleRepository.notifyRuleActivated(rec.ruleId());
        ruleCacheService.invalidateAll();
        auditLedgerService.appendEvent(
                "RULE_LIFECYCLE:" + rec.ruleId(),
                "RULE_ACTIVATED",
                null,
                rec.ruleId(),
                rec.versionNum(),
                null,
                "ACTIVE",
                List.of(),
                Map.of(),
                null,
                Map.of(
                        "versionId", versionId.toString(),
                        "approvedBy", rec.approvedBy() != null ? rec.approvedBy() : "",
                        "activatedBy", effectiveActivator
                )
        );
        RuleVersionRecord activated = ruleRepository.findVersionById(versionId).orElseThrow();
        knowledgeBaseService.syncRuleVersion(activated);
        if (rec.supersedesVersionId() != null) {
            ruleRepository.findVersionById(rec.supersedesVersionId())
                    .ifPresent(knowledgeBaseService::syncRuleVersion);
        }
        return activated;
    }

    @Transactional
    public RuleVersionRecord repealVersion(UUID versionId, LocalDate repealDate, String actor, String reviewNotes) {
        String effectiveActor = resolveActor(actor);
        if (effectiveActor == null || effectiveActor.isBlank()) {
            throw new IllegalArgumentException("actor must be non-blank to repeal a rule");
        }
        RuleVersionRecord rec = ruleRepository.findVersionById(versionId)
                .orElseThrow(() -> new IllegalArgumentException("Rule version not found: " + versionId));
        enforceTenantOwnershipForMutation(rec);
        LocalDate effectiveRepealDate = repealDate != null ? repealDate : LocalDate.now();
        ruleRepository.repealVersion(
                versionId,
                effectiveRepealDate,
                effectiveActor,
                reviewNotes
        );
        ruleRepository.notifyRuleActivated(rec.ruleId());
        ruleCacheService.invalidateAll();
        auditLedgerService.appendEvent(
                "RULE_LIFECYCLE:" + rec.ruleId(),
                "RULE_REPEALED",
                null,
                rec.ruleId(),
                rec.versionNum(),
                null,
                "REPEALED",
                List.of(),
                Map.of(),
                null,
                Map.of(
                        "versionId", versionId.toString(),
                        "repealDate", effectiveRepealDate.toString(),
                        "repealedBy", effectiveActor
                )
        );
        RuleVersionRecord repealed = ruleRepository.findVersionById(versionId).orElseThrow();
        knowledgeBaseService.syncRuleVersion(repealed);
        return repealed;
    }

    private static String resolveActor(String callerSupplied) {
        if (KfsSecurityContext.isAuthenticatedHttpUser()) {
            return KfsSecurityContext.requirePrincipal().subject().trim();
        }
        return callerSupplied != null ? callerSupplied.trim() : null;
    }

    private static void enforceTenantOwnershipForMutation(RuleVersionRecord rec) {
        if (rec == null || rec.tenantId() == null || rec.tenantId().isBlank()) {
            return;
        }
        String callerTenant = KfsSecurityContext.currentTenantIdOrDefault(null);
        if (callerTenant == null || callerTenant.isBlank()) {
            TenantContext.TenantScope scope = TenantContext.current();
            callerTenant = scope != null ? scope.tenantId() : null;
        }
        if (callerTenant != null && !callerTenant.isBlank() && !callerTenant.equals(rec.tenantId())) {
            throw new AccessDeniedException(
                    "Tenant '" + callerTenant + "' cannot mutate rule version owned by '" + rec.tenantId() + "'"
            );
        }
    }

    private static void enforceMakerChecker(String createdBy, String approvingActor) {
        if (createdBy == null
                || createdBy.isBlank()
                || "SYSTEM_LEGACY".equals(createdBy)
                || "SYSTEM_PACK_LOADER".equals(createdBy)) {
            return;
        }
        if (createdBy.trim().equalsIgnoreCase(approvingActor.trim())) {
            throw new MakerCheckerViolationException(
                    "MAKER_CHECKER_VIOLATION: Rule author cannot approve their own draft"
            );
        }
    }

    public List<RuleVersionRecord> getReviewQueue() {
        return ruleRepository.findReviewQueue();
    }

    public List<RuleVersionRecord> getActiveRulesAsOf(LocalDate asOfDate) {
        return ruleRepository.findActiveRulesAsOf(asOfDate != null ? asOfDate : LocalDate.now());
    }

    public List<RuleEvaluationResult> evaluateAsOf(EvaluationContext ctx) {
        LocalDate effectiveDate = ctx.asOfDate() != null ? ctx.asOfDate() : LocalDate.now();
        EvaluationContext effectiveCtx = ctx.asOfDate() != null
                ? ctx
                : ctx.withAsOfDate(effectiveDate);
        List<RuleCacheService.CompiledRuleEntry> entries = ruleCacheService.getActiveRulesAsOf(effectiveDate);

        List<RuleEvaluationResult> results = new ArrayList<>(entries.size());
        for (RuleCacheService.CompiledRuleEntry entry : entries) {
            ApplicabilityDecision appDecision = applicabilityEvaluator.checkApplicability(
                    entry.applicabilityAst(), effectiveCtx);
            TraceNode trace = appDecision.applicable()
                    ? ruleEvaluator.evaluate(entry.ruleAst(), effectiveCtx)
                    : new TraceNode(
                            "applicability",
                            "APPLICABILITY",
                            appDecision.status(),
                            "Excluded by applicability AST (" + appDecision.status() + ")",
                            List.of(),
                            Map.of(),
                            List.of(appDecision.trace())
                    );
            results.add(new RuleEvaluationResult(
                    entry.record().ruleId(),
                    entry.record().ruleVersionId(),
                    entry.record().versionNum(),
                    entry.record().jurisdiction(),
                    entry.record().citationRef(),
                    appDecision,
                    trace
            ));
        }
        return results;
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
