package com.kfs.cases;

import com.kfs.cases.ExceptionCaseRepository.RuleGovernanceMetadata;
import com.kfs.cases.ExceptionCaseRepository.UpsertResult;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.SolverRemediateRequest;
import com.kfs.client.PythonLlmClient.SolverRemediateResponse;
import com.kfs.client.PythonLlmClient.SolverRuleAstInput;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.ruleset.RuleRepository;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.KfsPrincipal;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import com.kfs.webhooks.WebhookService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * BC7 Exception Case Management service: severity-indexed SLAs, active deduplication,
 * non-waivable IPI hard stops, Z3 MaxSMT remediation proposals, and verified re-audit closure.
 */
@Service
public class ExceptionCaseService {

    public static final int MAX_PAGE_SIZE = 200;
    private static final Set<String> ALLOWED_MANUAL_STATUSES = Set.of(
            "OPEN", "IN_TRIAGE", "REMEDIATION_IN_PROGRESS", "VERIFICATION_PENDING"
    );
    private static final Set<String> SENIOR_CLOSURE_ROLES = Set.of(
            "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"
    );
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};
    private static final TypeReference<List<Map<String, Object>>> LIST_OF_MAP_TYPE = new TypeReference<>() {};
    private static final TypeReference<List<String>> LIST_OF_STRING_TYPE = new TypeReference<>() {};

    public record CaseDetail(
            ExceptionCaseRecord exceptionCase,
            List<CaseActivityEventRecord> activity,
            List<WaiverRequestRecord> waivers
    ) {}

    public record UpdateCaseCommand(
            String assigneeSubject,
            String status,
            List<String> externalTicketRefs,
            String notes
    ) {}

    public record AttachEvidenceCommand(
            String evidenceType,
            String referenceId,
            String notes,
            boolean submitForVerification
    ) {}

    public record BatchRuleFailureSummary(
            String ruleId,
            Integer ruleVersionNum,
            int failCount,
            int indeterminateCount
    ) {}

    private final ExceptionCaseRepository caseRepository;
    private final WaiverRepository waiverRepository;
    private final RuleRepository ruleRepository;
    private final PythonLlmClient pythonLlmClient;
    private final AuditLedgerService auditLedgerService;
    private final WebhookService webhookService;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public ExceptionCaseService(
            ExceptionCaseRepository caseRepository,
            WaiverRepository waiverRepository,
            RuleRepository ruleRepository,
            PythonLlmClient pythonLlmClient,
            AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper
    ) {
        this(caseRepository, waiverRepository, ruleRepository, pythonLlmClient, auditLedgerService, null, objectMapper, Clock.systemUTC());
    }

    @Autowired
    public ExceptionCaseService(
            ExceptionCaseRepository caseRepository,
            WaiverRepository waiverRepository,
            RuleRepository ruleRepository,
            ObjectProvider<PythonLlmClient> pythonLlmClientProvider,
            AuditLedgerService auditLedgerService,
            ObjectProvider<WebhookService> webhookServiceProvider,
            ObjectMapper objectMapper
    ) {
        this(
                caseRepository,
                waiverRepository,
                ruleRepository,
                pythonLlmClientProvider != null ? pythonLlmClientProvider.getIfAvailable() : null,
                auditLedgerService,
                webhookServiceProvider != null ? webhookServiceProvider.getIfAvailable() : null,
                objectMapper,
                Clock.systemUTC()
        );
    }

    public ExceptionCaseService(
            ExceptionCaseRepository caseRepository,
            WaiverRepository waiverRepository,
            RuleRepository ruleRepository,
            PythonLlmClient pythonLlmClient,
            AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this(caseRepository, waiverRepository, ruleRepository, pythonLlmClient, auditLedgerService, null, objectMapper, clock);
    }

    public ExceptionCaseService(
            ExceptionCaseRepository caseRepository,
            WaiverRepository waiverRepository,
            RuleRepository ruleRepository,
            PythonLlmClient pythonLlmClient,
            AuditLedgerService auditLedgerService,
            WebhookService webhookService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.caseRepository = caseRepository;
        this.waiverRepository = waiverRepository;
        this.ruleRepository = ruleRepository;
        this.pythonLlmClient = pythonLlmClient;
        this.auditLedgerService = auditLedgerService;
        this.webhookService = webhookService;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional
    public ExceptionCaseRecord openOrDeduplicateCase(
            String originType,
            UUID originRefId,
            String companyId,
            String ruleId,
            Integer ruleVersionNum,
            String verdictOutcome,
            String summaryText
    ) {
        return upsertInternal(originType, originRefId, companyId, ruleId, ruleVersionNum, verdictOutcome, 1, summaryText);
    }

    @Transactional
    public List<UUID> openBatchExceptionCases(
            UUID batchId,
            String companyId,
            List<BatchRuleFailureSummary> failures
    ) {
        if (batchId == null || failures == null || failures.isEmpty()) {
            return List.of();
        }
        List<UUID> openedIds = new ArrayList<>();
        for (BatchRuleFailureSummary failure : failures) {
            int totalFailures = Math.max(1, failure.failCount() + failure.indeterminateCount());
            String outcome = failure.failCount() > 0 ? "FAIL" : "INDETERMINATE";
            String summary = "Batch audit " + batchId + " recorded " + failure.failCount() + " FAIL and "
                    + failure.indeterminateCount() + " INDETERMINATE verdicts on rule " + failure.ruleId();
            ExceptionCaseRecord rec = upsertInternal(
                    "BATCH_RECORD",
                    batchId,
                    companyId,
                    failure.ruleId(),
                    failure.ruleVersionNum(),
                    outcome,
                    totalFailures,
                    summary
            );
            openedIds.add(rec.caseId());
        }
        return List.copyOf(openedIds);
    }

    private ExceptionCaseRecord upsertInternal(
            String rawOriginType,
            UUID originRefId,
            String companyId,
            String ruleId,
            Integer ruleVersionNum,
            String rawOutcome,
            int incrementCount,
            String summaryText
    ) {
        if (originRefId == null) {
            throw new IllegalArgumentException("originRefId is required");
        }
        String originType = normalizeOriginType(rawOriginType);
        String effectiveRuleId = requireNonBlank(ruleId, "ruleId", 128);
        String cleanCompany = trimToNull(companyId);

        Optional<RuleGovernanceMetadata> governance = caseRepository.findRuleGovernanceMetadata(effectiveRuleId);
        String severity = governance.map(RuleGovernanceMetadata::severity).orElse("HIGH");
        boolean waivable = governance.map(RuleGovernanceMetadata::waivable).orElse(true);
        String verdictOutcome = normalizeOutcome(rawOutcome);

        if ("IPI_ALERT".equals(originType)) {
            severity = "CRITICAL";
            waivable = false;
            verdictOutcome = "IPI_THREAT";
        }

        Instant now = clock.instant();
        Instant slaDueAt = now.plus(slaWindowForSeverity(severity));
        String dedupKey = buildDedupKey(originType, originRefId, cleanCompany, effectiveRuleId);
        String safeSummary = truncate(summaryText, 500);

        UpsertResult upsert = caseRepository.upsertActiveCase(
                originType,
                originRefId,
                dedupKey,
                cleanCompany,
                effectiveRuleId,
                ruleVersionNum,
                verdictOutcome,
                severity,
                waivable,
                slaDueAt,
                incrementCount,
                safeSummary,
                now
        );
        ExceptionCaseRecord saved = upsert.record();
        String actor = currentActorOrSystem();
        String eventType = upsert.newlyCreated() ? "CASE_OPENED" : "CASE_OCCURRENCE_RECORDED";

        Map<String, Object> activityDetails = new LinkedHashMap<>();
        activityDetails.put("originType", originType);
        activityDetails.put("originRefId", originRefId.toString());
        activityDetails.put("ruleId", effectiveRuleId);
        activityDetails.put("verdictOutcome", verdictOutcome);
        activityDetails.put("severity", severity);
        activityDetails.put("waivable", waivable);
        activityDetails.put("occurrenceCount", saved.occurrenceCount());
        caseRepository.insertActivityEvent(
                saved.caseId(),
                eventType,
                actor,
                objectMapper.writeValueAsString(activityDetails),
                now
        );

        if (upsert.newlyCreated()) {
            appendZeroPiiCaseAuditEvent(saved, "CASE_OPENED", Map.of(
                    "originType", originType,
                    "originRefId", originRefId.toString(),
                    "severity", severity,
                    "waivable", waivable,
                    "slaDueAt", slaDueAt.toString()
            ));
            if (webhookService != null) {
                webhookService.enqueueEvent("case.opened", Map.of(
                        "caseId", saved.caseId().toString(),
                        "originType", originType,
                        "originRefId", originRefId.toString(),
                        "ruleId", effectiveRuleId,
                        "verdictOutcome", verdictOutcome,
                        "severity", severity,
                        "waivable", waivable,
                        "slaDueAt", slaDueAt.toString()
                ));
            }
        }
        return saved;
    }

    @Transactional(readOnly = true)
    public List<ExceptionCaseRecord> listCases(
            String status,
            String severity,
            String ruleId,
            boolean slaBreachedOnly,
            int limit,
            int offset
    ) {
        int clampedLimit = Math.max(1, Math.min(limit, MAX_PAGE_SIZE));
        int safeOffset = Math.max(0, offset);
        return caseRepository.listCases(status, severity, ruleId, slaBreachedOnly, clock.instant(), clampedLimit, safeOffset);
    }

    @Transactional(readOnly = true)
    public CaseDetail getCaseDetail(UUID caseId) {
        ExceptionCaseRecord rec = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
        return new CaseDetail(
                rec,
                caseRepository.listActivityEvents(caseId),
                waiverRepository.listByCase(caseId)
        );
    }

    @Transactional
    public ExceptionCaseRecord updateCase(UUID caseId, UpdateCaseCommand cmd) {
        if (cmd == null) {
            throw new IllegalArgumentException("Update payload is required");
        }
        ExceptionCaseRecord existing = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
        if ("REMEDIATED_CLOSED".equals(existing.status())) {
            throw new IllegalStateException("Closed exception cases cannot be modified");
        }

        Instant now = clock.instant();
        String actor = currentActorOrSystem();
        String assignee = trimToNull(cmd.assigneeSubject());
        String externalTicketsJson = null;
        if (cmd.externalTicketRefs() != null) {
            List<String> sanitized = cmd.externalTicketRefs().stream()
                    .filter(s -> s != null && !s.isBlank())
                    .map(s -> truncate(s.trim(), 64))
                    .toList();
            externalTicketsJson = objectMapper.writeValueAsString(sanitized);
        }
        if (assignee != null || externalTicketsJson != null) {
            caseRepository.updateAssignmentAndTickets(caseId, assignee, externalTicketsJson, now);
        }

        String requestedStatus = trimToNull(cmd.status());
        if (requestedStatus != null && !requestedStatus.equals(existing.status())) {
            String normalizedStatus = requestedStatus.toUpperCase(Locale.ROOT);
            if (!ALLOWED_MANUAL_STATUSES.contains(normalizedStatus)) {
                throw new IllegalArgumentException("Unsupported manual case status transition: " + normalizedStatus);
            }
            Instant breachedAt = existing.slaDueAt().isBefore(now) ? now : null;
            caseRepository.updateStatus(caseId, normalizedStatus, breachedAt, now);
        }

        Map<String, Object> details = new LinkedHashMap<>();
        if (assignee != null) details.put("assigneeSubject", assignee);
        if (requestedStatus != null) details.put("status", requestedStatus.toUpperCase(Locale.ROOT));
        if (cmd.notes() != null && !cmd.notes().isBlank()) details.put("notes", truncate(cmd.notes().trim(), 500));
        caseRepository.insertActivityEvent(caseId, "CASE_UPDATED", actor, objectMapper.writeValueAsString(details), now);

        return caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
    }

    @Transactional
    public ExceptionCaseRecord attachEvidence(UUID caseId, AttachEvidenceCommand cmd) {
        if (cmd == null) {
            throw new IllegalArgumentException("Evidence payload is required");
        }
        ExceptionCaseRecord existing = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
        if ("REMEDIATED_CLOSED".equals(existing.status())) {
            throw new IllegalStateException("Cannot attach evidence to an already closed case");
        }

        String evidenceType = requireNonBlank(cmd.evidenceType(), "evidenceType", 64).toUpperCase(Locale.ROOT);
        String referenceId = requireNonBlank(cmd.referenceId(), "referenceId", 128);
        Instant now = clock.instant();
        String actor = currentActorOrSystem();

        List<Map<String, Object>> evidenceList = parseEvidenceList(existing.remediationEvidenceJson());
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("evidenceId", UUID.randomUUID().toString());
        entry.put("evidenceType", evidenceType);
        entry.put("referenceId", referenceId);
        entry.put("notes", truncate(cmd.notes(), 500));
        entry.put("attachedBy", actor);
        entry.put("attachedAt", now.toString());
        evidenceList.add(entry);

        String nextStatus = cmd.submitForVerification() ? "VERIFICATION_PENDING" : null;
        caseRepository.updateRemediationEvidence(caseId, objectMapper.writeValueAsString(evidenceList), nextStatus, now);
        caseRepository.insertActivityEvent(
                caseId,
                "EVIDENCE_ATTACHED",
                actor,
                objectMapper.writeValueAsString(entry),
                now
        );
        return caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
    }

    @Transactional
    public ExceptionCaseRecord requestZ3RemediationProposal(
            UUID caseId,
            Map<String, Object> currentFacts,
            List<String> immutableFields
    ) {
        ExceptionCaseRecord existing = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
        if (pythonLlmClient == null) {
            throw new IllegalStateException("Python LLM / Z3 solver client is not configured");
        }

        RuleVersionRecord ruleVersion = resolveRuleVersionForCase(existing)
                .orElseThrow(() -> new IllegalStateException("No rule AST found for ruleId=" + existing.ruleId()));

        Map<String, Object> appAst = objectMapper.readValue(ruleVersion.applicabilityAstJson(), MAP_TYPE);
        Map<String, Object> ruleAst = objectMapper.readValue(ruleVersion.ruleAstJson(), MAP_TYPE);
        SolverRuleAstInput astInput = new SolverRuleAstInput(
                ruleVersion.ruleId(),
                ruleVersion.versionNum(),
                ruleVersion.jurisdiction(),
                appAst,
                ruleAst
        );
        SolverRemediateResponse remediation = pythonLlmClient.remediateFacts(new SolverRemediateRequest(
                List.of(astInput),
                currentFacts != null ? currentFacts : Map.of(),
                immutableFields != null ? immutableFields : List.of()
        ));

        Instant now = clock.instant();
        String remediationJson = objectMapper.writeValueAsString(remediation);
        caseRepository.updateZ3Remediation(caseId, remediationJson, now);
        caseRepository.insertActivityEvent(
                caseId,
                "Z3_REMEDIATION_GENERATED",
                currentActorOrSystem(),
                objectMapper.writeValueAsString(Map.of(
                        "status", remediation.status() != null ? remediation.status() : "UNKNOWN",
                        "ruleId", existing.ruleId(),
                        "versionNum", ruleVersion.versionNum()
                )),
                now
        );
        return caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
    }

    @Transactional
    public ExceptionCaseRecord closeCaseVerified(UUID caseId, UUID verifiedReAuditRefId, String notes) {
        ExceptionCaseRecord existing = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
        if ("REMEDIATED_CLOSED".equals(existing.status())) {
            throw new IllegalStateException("Exception case is already closed");
        }

        boolean hasVerifiedRef = verifiedReAuditRefId != null;
        if (!hasVerifiedRef) {
            List<Map<String, Object>> evidence = parseEvidenceList(existing.remediationEvidenceJson());
            if (evidence.isEmpty() || !callerHasSeniorClosureRole()) {
                throw new AccessDeniedException(
                        "Verified closure requires either verifiedReAuditRefId or attached remediation evidence signed off by COMPLIANCE_OFFICER/APPROVER/ADMIN"
                );
            }
        }

        Instant now = clock.instant();
        String actor = currentActorOrSystem();
        int updated = caseRepository.markClosed(caseId, verifiedReAuditRefId, actor, now);
        if (updated == 0) {
            throw new IllegalStateException("Exception case could not be closed");
        }

        Map<String, Object> details = new LinkedHashMap<>();
        if (verifiedReAuditRefId != null) details.put("verifiedReAuditRefId", verifiedReAuditRefId.toString());
        if (notes != null && !notes.isBlank()) details.put("notes", truncate(notes.trim(), 500));
        caseRepository.insertActivityEvent(
                caseId,
                "CASE_REMEDIATED_CLOSED",
                actor,
                objectMapper.writeValueAsString(details),
                now
        );

        ExceptionCaseRecord closed = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + caseId));
        appendZeroPiiCaseAuditEvent(closed, "CASE_REMEDIATED_CLOSED", details);
        return closed;
    }

    private Optional<RuleVersionRecord> resolveRuleVersionForCase(ExceptionCaseRecord rec) {
        if (rec.ruleVersionNum() != null) {
            Optional<RuleVersionRecord> exact = ruleRepository.findVersionByRuleAndVersion(rec.ruleId(), rec.ruleVersionNum());
            if (exact.isPresent()) {
                return exact;
            }
        }
        LocalDate today = LocalDate.now(clock.withZone(ZoneOffset.UTC));
        return ruleRepository.findActiveRulesAsOf(today).stream()
                .filter(rv -> rec.ruleId().equals(rv.ruleId()))
                .findFirst();
    }

    private void appendZeroPiiCaseAuditEvent(
            ExceptionCaseRecord rec,
            String eventType,
            Map<String, Object> extraDetails
    ) {
        if (auditLedgerService == null) {
            return;
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("caseId", rec.caseId().toString());
        payload.put("originType", rec.originType());
        payload.put("status", rec.status());
        payload.put("severity", rec.severity());
        if (extraDetails != null) {
            payload.putAll(extraDetails);
        }
        auditLedgerService.appendEvent(
                "CASES:" + rec.tenantId(),
                eventType,
                null,
                rec.ruleId(),
                rec.ruleVersionNum(),
                null,
                rec.verdictOutcome(),
                List.of(),
                Map.of(),
                null,
                payload
        );
    }

    private List<Map<String, Object>> parseEvidenceList(String json) {
        if (json == null || json.isBlank()) {
            return new ArrayList<>();
        }
        try {
            return new ArrayList<>(objectMapper.readValue(json, LIST_OF_MAP_TYPE));
        } catch (Exception ex) {
            return new ArrayList<>();
        }
    }

    public static Duration slaWindowForSeverity(String severity) {
        if (severity == null) {
            return Duration.ofHours(24);
        }
        return switch (severity.trim().toUpperCase(Locale.ROOT)) {
            case "CRITICAL" -> Duration.ofHours(4);
            case "MEDIUM" -> Duration.ofDays(5);
            case "LOW" -> Duration.ofDays(15);
            default -> Duration.ofHours(24);
        };
    }

    private static String buildDedupKey(String originType, UUID originRefId, String companyId, String ruleId) {
        String key;
        if ("BATCH_RECORD".equals(originType)) {
            key = "BATCH:" + originRefId + ":" + ruleId;
        } else if ("IPI_ALERT".equals(originType)) {
            key = "IPI:" + (companyId != null ? companyId : originRefId.toString()) + ":" + ruleId;
        } else {
            key = originType + ":" + (companyId != null ? companyId : "TENANT") + ":" + ruleId;
        }
        return key.length() <= 256 ? key : key.substring(0, 256);
    }

    private static boolean callerHasSeniorClosureRole() {
        Optional<KfsPrincipal> principal = KfsSecurityContext.currentPrincipal();
        if (principal.isPresent()) {
            for (String role : principal.get().roles()) {
                if (SENIOR_CLOSURE_ROLES.contains(role)) {
                    return true;
                }
            }
        }
        TenantContext.TenantScope scope = TenantContext.current();
        return scope != null && scope.role() != null && SENIOR_CLOSURE_ROLES.contains(scope.role().toUpperCase(Locale.ROOT));
    }

    private static String currentActorOrSystem() {
        return KfsSecurityContext.currentPrincipal()
                .map(KfsPrincipal::subject)
                .filter(s -> !s.isBlank())
                .orElseGet(() -> {
                    TenantContext.TenantScope scope = TenantContext.current();
                    return (scope != null && scope.subject() != null && !scope.subject().isBlank())
                            ? scope.subject()
                            : "system";
                });
    }

    private static String normalizeOriginType(String raw) {
        String norm = requireNonBlank(raw, "originType", 64).toUpperCase(Locale.ROOT);
        return switch (norm) {
            case "GATE_DECISION", "DOCUMENT_AUDIT", "BATCH_RECORD", "IPI_ALERT", "PORTFOLIO_DRIFT" -> norm;
            default -> throw new IllegalArgumentException("Unsupported originType: " + norm);
        };
    }

    private static String normalizeOutcome(String raw) {
        String norm = requireNonBlank(raw, "verdictOutcome", 32).toUpperCase(Locale.ROOT);
        return switch (norm) {
            case "FAIL", "INDETERMINATE", "IPI_THREAT" -> norm;
            case "HOLD_FOR_REVIEW" -> "INDETERMINATE";
            default -> throw new IllegalArgumentException("Unsupported verdictOutcome: " + norm);
        };
    }

    private static String requireNonBlank(String value, String fieldName, int maxLen) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        String trimmed = value.trim();
        if (trimmed.length() > maxLen) {
            throw new IllegalArgumentException(fieldName + " exceeds max length " + maxLen);
        }
        return trimmed;
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String truncate(String value, int maxLen) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen);
    }
}
