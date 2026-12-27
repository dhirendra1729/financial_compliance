package com.kfs.audit;

import com.kfs.cases.ExceptionCaseService;
import com.kfs.webhooks.WebhookService;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AuditDocumentInputDto;
import com.kfs.client.PythonLlmClient.AuditExtractRequest;
import com.kfs.client.PythonLlmClient.AuditExtractResponse;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.Verdict;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Orchestrates multi-jurisdiction document compliance audits:
 * Python pre-flattening IPI scan + datamarked span extraction -> deterministic Java RuleNode evaluation
 * -> fail-closed INDETERMINATE escalation & persistence in cases.document_audits.
 */
@Service
public class DocumentAuditService {

    public record DocumentAuditResult(
            UUID auditRunId,
            String companyId,
            String companyType,
            String targetState,
            LocalDate asOfDate,
            String overallVerdict,
            String docSha256,
            List<String> ipiFlags,
            List<String> unverifiedFields,
            List<String> missingFields,
            List<RuleEvaluationResult> ruleResults
    ) {}

    private final PythonLlmClient pythonLlmClient;
    private final RuleLifecycleService ruleLifecycleService;
    private final DocumentAuditRepository auditRepository;
    private final com.kfs.privacy.AuditLedgerService auditLedgerService;
    private final ObjectMapper objectMapper;
    private final ExceptionCaseService exceptionCaseService;
    private final WebhookService webhookService;

    public DocumentAuditService(
            PythonLlmClient pythonLlmClient,
            RuleLifecycleService ruleLifecycleService,
            DocumentAuditRepository auditRepository,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper
    ) {
        this(pythonLlmClient, ruleLifecycleService, auditRepository, auditLedgerService, objectMapper,
                (ExceptionCaseService) null, (WebhookService) null);
    }

    @Autowired
    public DocumentAuditService(
            PythonLlmClient pythonLlmClient,
            RuleLifecycleService ruleLifecycleService,
            DocumentAuditRepository auditRepository,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            ObjectProvider<ExceptionCaseService> exceptionCaseServiceProvider,
            ObjectProvider<WebhookService> webhookServiceProvider
    ) {
        this(
                pythonLlmClient,
                ruleLifecycleService,
                auditRepository,
                auditLedgerService,
                objectMapper,
                exceptionCaseServiceProvider != null ? exceptionCaseServiceProvider.getIfAvailable() : null,
                webhookServiceProvider != null ? webhookServiceProvider.getIfAvailable() : null
        );
    }

    public DocumentAuditService(
            PythonLlmClient pythonLlmClient,
            RuleLifecycleService ruleLifecycleService,
            DocumentAuditRepository auditRepository,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            ExceptionCaseService exceptionCaseService
    ) {
        this(pythonLlmClient, ruleLifecycleService, auditRepository, auditLedgerService, objectMapper,
                exceptionCaseService, null);
    }

    public DocumentAuditService(
            PythonLlmClient pythonLlmClient,
            RuleLifecycleService ruleLifecycleService,
            DocumentAuditRepository auditRepository,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            ExceptionCaseService exceptionCaseService,
            WebhookService webhookService
    ) {
        this.pythonLlmClient = pythonLlmClient;
        this.ruleLifecycleService = ruleLifecycleService;
        this.auditRepository = auditRepository;
        this.auditLedgerService = auditLedgerService;
        this.objectMapper = objectMapper;
        this.exceptionCaseService = exceptionCaseService;
        this.webhookService = webhookService;
    }

    @Transactional
    public DocumentAuditResult auditDocuments(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            List<AuditDocumentInputDto> documents
    ) {
        return auditDocuments(companyId, companyType, operatingStates, targetState, asOfDate, documents, List.of(), null);
    }

    @Transactional
    public DocumentAuditResult auditDocuments(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            List<AuditDocumentInputDto> documents,
            List<String> preExtractedIpiFlags,
            String primaryDocSha256
    ) {
        AuditExtractResponse extracted = pythonLlmClient.extractDocumentFacts(
                new AuditExtractRequest(companyId, documents)
        );
        Set<String> mergedIpiFlags = new LinkedHashSet<>();
        if (preExtractedIpiFlags != null) {
            mergedIpiFlags.addAll(preExtractedIpiFlags);
        }
        if (extracted.ipiFlags() != null) {
            mergedIpiFlags.addAll(extracted.ipiFlags());
        }
        String effectiveSha = (primaryDocSha256 != null && primaryDocSha256.length() == 64)
                ? primaryDocSha256
                : extracted.docSha256();
        return evaluateAndPersist(
                companyId,
                companyType,
                operatingStates,
                targetState,
                asOfDate,
                effectiveSha,
                extracted.facts(),
                List.copyOf(mergedIpiFlags),
                extracted.unverifiedFields(),
                extracted.missingFields(),
                null
        );
    }

    @Transactional
    public DocumentAuditResult auditPreExtractedFacts(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            String docSha256,
            Map<String, Object> facts,
            List<String> ipiFlags,
            List<String> unverifiedFields,
            List<String> extractorMissingFields
    ) {
        return reEvaluateFactsAsOf(
                companyId,
                companyType,
                operatingStates,
                targetState,
                asOfDate,
                docSha256,
                facts,
                ipiFlags,
                unverifiedFields,
                extractorMissingFields,
                null
        );
    }

    @Transactional
    public DocumentAuditResult reEvaluateFactsAsOf(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            String docSha256,
            Map<String, Object> facts,
            List<String> ipiFlags,
            List<String> unverifiedFields,
            List<String> extractorMissingFields,
            UUID parentRunId
    ) {
        String effectiveSha = (docSha256 != null && docSha256.length() == 64)
                ? docSha256
                : sha256Hex(objectMapper.writeValueAsString(facts != null ? facts : Map.of()));
        return evaluateAndPersist(
                companyId,
                companyType,
                operatingStates,
                targetState,
                asOfDate,
                effectiveSha,
                facts,
                ipiFlags,
                unverifiedFields,
                extractorMissingFields,
                parentRunId
        );
    }

    public Optional<DocumentAuditRecord> getAudit(UUID auditRunId) {
        return auditRepository.findById(auditRunId);
    }

    public List<DocumentAuditRecord> listRecentAudits() {
        return auditRepository.findRecent(50);
    }

    private DocumentAuditResult evaluateAndPersist(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            String docSha256,
            Map<String, Object> rawFacts,
            List<String> rawIpiFlags,
            List<String> rawUnverified,
            List<String> rawExtractorMissing,
            UUID parentRunId
    ) {
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        Map<String, Object> facts = rawFacts != null ? rawFacts : Map.of();
        List<String> ipiFlags = rawIpiFlags != null ? rawIpiFlags : List.of();
        List<String> unverified = rawUnverified != null ? rawUnverified : List.of();
        List<String> extractorMissing = rawExtractorMissing != null ? rawExtractorMissing : List.of();

        EvaluationContext ctx = new EvaluationContext(
                companyId,
                companyType,
                operatingStates != null ? operatingStates : List.of(),
                targetState,
                effectiveDate,
                facts
        );

        List<RuleEvaluationResult> results = ruleLifecycleService.evaluateAsOf(ctx);

        Set<String> allMissing = new LinkedHashSet<>(extractorMissing);
        allMissing.addAll(unverified);
        boolean anyFail = false;
        boolean anyIndeterminate = !unverified.isEmpty() || !ipiFlags.isEmpty();
        boolean anyApplicable = false;
        boolean anyExempt = false;

        for (RuleEvaluationResult r : results) {
            if (!r.applicability().applicable()) {
                if (r.applicability().status() == Verdict.NOT_APPLICABLE_EXEMPT) {
                    anyExempt = true;
                } else if (r.applicability().status() == Verdict.INDETERMINATE) {
                    anyIndeterminate = true;
                    collectMissing(r.applicability().trace(), allMissing);
                }
                continue;
            }
            anyApplicable = true;
            Verdict v = r.trace().verdict();
            if (v == Verdict.FAIL) {
                anyFail = true;
            } else if (v == Verdict.INDETERMINATE) {
                anyIndeterminate = true;
                collectMissing(r.trace(), allMissing);
            }
        }

        String overallVerdict;
        if (anyFail) {
            overallVerdict = "FAIL";
        } else if (anyIndeterminate || !allMissing.isEmpty() && !anyApplicable) {
            overallVerdict = "INDETERMINATE";
        } else if (!anyApplicable) {
            overallVerdict = anyExempt ? "EXEMPTED" : "INDETERMINATE";
        } else {
            overallVerdict = "PASS";
        }

        List<String> missingList = List.copyOf(allMissing);
        String ipiJson = objectMapper.writeValueAsString(ipiFlags);
        String missingJson = objectMapper.writeValueAsString(missingList);
        String factsJson = objectMapper.writeValueAsString(facts);
        String traceJson = objectMapper.writeValueAsString(Map.of(
                "unverifiedFields", unverified,
                "rules", results
        ));

        UUID runId = auditRepository.insertAudit(
                companyId,
                companyType,
                targetState,
                effectiveDate,
                overallVerdict,
                docSha256,
                ipiJson,
                missingJson,
                factsJson,
                traceJson,
                parentRunId
        );

        Map<String, Object> ledgerDetails = new java.util.LinkedHashMap<>();
        ledgerDetails.put("auditRunId", runId.toString());
        ledgerDetails.put("docSha256", docSha256);
        ledgerDetails.put("ipiFlagCount", ipiFlags.size());
        ledgerDetails.put("ruleCount", results.size());
        if (parentRunId != null) {
            ledgerDetails.put("parentRunId", parentRunId.toString());
        }
        auditLedgerService.appendEvent(
                "DOC_AUDIT:" + companyId,
                "DOCUMENT_AUDIT",
                null,
                "DOCUMENT_PACK",
                null,
                targetState,
                overallVerdict,
                missingList,
                Map.of(),
                null,
                ledgerDetails
        );

        openDocumentExceptionCases(runId, companyId, docSha256, ipiFlags, results);
        if (webhookService != null && ipiFlags != null && !ipiFlags.isEmpty()) {
            webhookService.enqueueEvent("document.ipi_threat_detected", Map.of(
                    "auditRunId", runId.toString(),
                    "docSha256", docSha256,
                    "ipiFlagCount", ipiFlags.size(),
                    "severity", "CRITICAL",
                    "waivable", false
            ));
        }

        return new DocumentAuditResult(
                runId,
                companyId,
                companyType,
                targetState,
                effectiveDate,
                overallVerdict,
                docSha256,
                ipiFlags,
                unverified,
                missingList,
                results
        );
    }

    private void openDocumentExceptionCases(
            UUID runId,
            String companyId,
            String docSha256,
            List<String> ipiFlags,
            List<RuleEvaluationResult> results
    ) {
        if (exceptionCaseService == null) {
            return;
        }
        if (ipiFlags != null && !ipiFlags.isEmpty()) {
            exceptionCaseService.openOrDeduplicateCase(
                    "IPI_ALERT",
                    runId,
                    companyId,
                    "PDF_IPI_GUARD",
                    null,
                    "IPI_THREAT",
                    "Pre-flatten PDF IPI threat detected (docSha256=" + docSha256 + ")"
            );
        }
        if (results == null) {
            return;
        }
        for (RuleEvaluationResult r : results) {
            if (r == null || r.ruleId() == null || r.ruleId().isBlank()) {
                continue;
            }
            Verdict outcome = null;
            if (r.applicability() != null && !r.applicability().applicable()) {
                if (r.applicability().status() == Verdict.INDETERMINATE) {
                    outcome = Verdict.INDETERMINATE;
                }
            } else if (r.trace() != null) {
                Verdict tv = r.trace().verdict();
                if (tv == Verdict.FAIL || tv == Verdict.INDETERMINATE) {
                    outcome = tv;
                }
            }
            if (outcome != null) {
                exceptionCaseService.openOrDeduplicateCase(
                        "DOCUMENT_AUDIT",
                        runId,
                        companyId,
                        r.ruleId(),
                        r.versionNum(),
                        outcome.name(),
                        "Document audit " + outcome.name() + " on rule " + r.ruleId()
                );
            }
        }
    }

    private static void collectMissing(com.kfs.engine.ast.TraceNode trace, Set<String> out) {
        if (trace == null) return;
        if (trace.missingFields() != null) {
            out.addAll(trace.missingFields());
        }
        if (trace.children() != null) {
            for (var child : trace.children()) {
                collectMissing(child, out);
            }
        }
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

