package com.kfs.diff;

import com.kfs.audit.DocumentAuditRecord;
import com.kfs.audit.DocumentAuditRepository;
import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.batch.BatchComplianceRepository;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.SolverRemediateRequest;
import com.kfs.client.PythonLlmClient.SolverRemediateResponse;
import com.kfs.client.PythonLlmClient.SolverRuleAstInput;
import com.kfs.client.PythonLlmClient.SolverVerifyRequest;
import com.kfs.client.PythonLlmClient.SolverVerifyResponse;
import com.kfs.diff.ChangeDiffRepository.ChangeDiffItemRow;
import com.kfs.diff.ChangeDiffRepository.ChangeDiffRunRow;
import com.kfs.diff.ChangeDiffRepository.DiffItemInsert;
import com.kfs.diff.ChangeDiffRepository.PriorBatchVerdictRow;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.ruleset.RuleRepository;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Cross-surface v1 -> v2 Change-Diff engine spanning document audits (cases.document_audits)
 * and Keyset batch records (customers.record_verdicts) without mutating historical rows.
 */
@Service
public class ChangeDiffService {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};
    private static final TypeReference<List<String>> LIST_STRING_TYPE = new TypeReference<>() {};

    public record ChangeDiffSummary(
            UUID diffId,
            String ruleId,
            int fromVersion,
            int toVersion,
            LocalDate asOfDate,
            int totalDocDiffs,
            int totalBatchDiffs,
            int changedCount,
            List<ChangeDiffItemRow> items
    ) {}

    public record DiffDetailResponse(
            ChangeDiffRunRow run,
            List<ChangeDiffItemRow> items
    ) {}

    private final ChangeDiffRepository diffRepository;
    private final RuleRepository ruleRepository;
    private final DocumentAuditRepository documentAuditRepository;
    private final DocumentAuditService documentAuditService;
    private final RuleApplicabilityEvaluator applicabilityEvaluator;
    private final RuleEvaluator ruleEvaluator;
    private final AuditLedgerService auditLedgerService;
    private final PythonLlmClient pythonLlmClient;
    private final ObjectMapper objectMapper;
    private final int chunkSize;
    private final int maxConcurrency;

    public ChangeDiffService(
            ChangeDiffRepository diffRepository,
            RuleRepository ruleRepository,
            DocumentAuditRepository documentAuditRepository,
            DocumentAuditService documentAuditService,
            RuleApplicabilityEvaluator applicabilityEvaluator,
            RuleEvaluator ruleEvaluator,
            AuditLedgerService auditLedgerService,
            PythonLlmClient pythonLlmClient,
            ObjectMapper objectMapper,
            @Value("${kfs.batch.chunk-size:1000}") int chunkSize,
            @Value("${kfs.batch.max-concurrency:8}") int maxConcurrency
    ) {
        this.diffRepository = diffRepository;
        this.ruleRepository = ruleRepository;
        this.documentAuditRepository = documentAuditRepository;
        this.documentAuditService = documentAuditService;
        this.applicabilityEvaluator = applicabilityEvaluator;
        this.ruleEvaluator = ruleEvaluator;
        this.auditLedgerService = auditLedgerService;
        this.pythonLlmClient = pythonLlmClient;
        this.objectMapper = objectMapper;
        this.chunkSize = Math.max(100, chunkSize);
        this.maxConcurrency = Math.max(1, maxConcurrency);
    }

    public ChangeDiffSummary runCrossSurfaceDiff(
            String ruleId,
            int fromVersion,
            int toVersion,
            LocalDate asOfDate,
            String companyId
    ) {
        RuleVersionRecord fromRec = ruleRepository.findVersionByRuleAndVersion(ruleId, fromVersion)
                .orElseThrow(() -> new IllegalArgumentException(
                        "Rule version not found: " + ruleId + " v" + fromVersion));
        RuleVersionRecord toRec = ruleRepository.findVersionByRuleAndVersion(ruleId, toVersion)
                .orElseThrow(() -> new IllegalArgumentException(
                        "Rule version not found: " + ruleId + " v" + toVersion));

        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        RuleNode toApplicability = toRec.applicabilityAstJson() != null
                ? objectMapper.readValue(toRec.applicabilityAstJson(), RuleNode.class)
                : null;
        RuleNode toRuleAst = objectMapper.readValue(toRec.ruleAstJson(), RuleNode.class);

        UUID diffId = diffRepository.insertDiffRun(ruleId, fromVersion, toVersion, effectiveDate);
        List<DiffItemInsert> allItems = new ArrayList<>();

        // Surface 1: Document Audits (pinned facts_jsonb -> new row linked by parent_run_id)
        int docCount = 0;
        List<DocumentAuditRecord> rootDocs = documentAuditRepository.findRootAuditsAsOf(companyId);
        for (DocumentAuditRecord doc : rootDocs) {
            Map<String, Object> facts = readFacts(doc.factsJson());
            if (facts.isEmpty()) {
                continue;
            }
            List<String> ipiFlags = readStringList(doc.ipiFlagsJson());
            List<String> unverified = extractUnverifiedFields(doc.traceJson());

            DocumentAuditResult reRun = documentAuditService.reEvaluateFactsAsOf(
                    doc.companyId(),
                    doc.companyType(),
                    List.of(doc.targetState()),
                    doc.targetState(),
                    effectiveDate,
                    doc.docSha256(),
                    facts,
                    ipiFlags,
                    unverified,
                    List.of(),
                    doc.auditRunId()
            );

            boolean changed = !doc.overallVerdict().equals(reRun.overallVerdict());
            docCount++;
            allItems.add(new DiffItemInsert(
                    diffId,
                    "DOCUMENT",
                    doc.auditRunId(),
                    reRun.auditRunId(),
                    ruleId,
                    doc.overallVerdict(),
                    reRun.overallVerdict(),
                    changed,
                    doc.overallVerdict() + " -> " + reRun.overallVerdict()
                            + " (v" + fromRec.versionNum() + " -> v" + toRec.versionNum() + ")"
            ));
        }

        // Surface 2: Keyset Virtual-Thread Batch Re-evaluation (COPY with parent_verdict_id)
        int batchCount = 0;
        UUID lastVerdictId = BatchComplianceRepository.ZERO_UUID;
        Semaphore gate = new Semaphore(maxConcurrency);
        String quotedRule = toRec.citationRef() + ": " + truncate(toRec.sourceText(), 220);
        TenantContext.TenantScope callerScope = TenantContext.current();

        try (ExecutorService vt = Executors.newVirtualThreadPerTaskExecutor()) {
            while (true) {
                List<PriorBatchVerdictRow> chunk = diffRepository.fetchPriorVerdictsKeysetChunk(
                        ruleId, fromVersion, companyId, lastVerdictId, chunkSize);
                if (chunk.isEmpty()) {
                    break;
                }
                lastVerdictId = chunk.getLast().verdictId();

                List<Future<BatchDiffEval>> futures = new ArrayList<>(chunk.size());
                for (PriorBatchVerdictRow prior : chunk) {
                    futures.add(vt.submit(() -> {
                        gate.acquire();
                        try {
                            if (callerScope != null) {
                                return TenantContext.runAs(
                                        callerScope.tenantId(),
                                        callerScope.role(),
                                        callerScope.subject(),
                                        () -> evaluatePriorBatchRow(
                                                prior, toRec, toApplicability, toRuleAst, effectiveDate, quotedRule)
                                );
                            }
                            return evaluatePriorBatchRow(prior, toRec, toApplicability, toRuleAst, effectiveDate, quotedRule);
                        } finally {
                            gate.release();
                        }
                    }));
                }

                StringBuilder copyBuf = new StringBuilder(chunk.size() * 160);
                List<DiffItemInsert> chunkItems = new ArrayList<>(chunk.size());
                for (Future<BatchDiffEval> fut : futures) {
                    BatchDiffEval eval = fut.get();
                    batchCount++;
                    appendCopyRow(copyBuf, eval.csvCols());
                    chunkItems.add(new DiffItemInsert(
                            diffId,
                            "BATCH",
                            eval.oldVerdictId(),
                            eval.newVerdictId(),
                            ruleId,
                            eval.oldVerdict(),
                            eval.newVerdict(),
                            eval.changed(),
                            eval.oldVerdict() + " -> " + eval.newVerdict()
                                    + " (v" + fromVersion + " -> v" + toVersion + ")"
                    ));
                }
                diffRepository.copyReEvaluatedVerdictsFromCsv(copyBuf.toString());
                diffRepository.insertDiffItems(chunkItems);
                allItems.addAll(chunkItems);
            }
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Change-diff interrupted", ie);
        } catch (ExecutionException ex) {
            throw new IllegalStateException("Change-diff batch evaluation failed: " + ex.getMessage(), ex);
        }

        // Persist document diff items (batch chunk items already persisted per chunk)
        List<DiffItemInsert> docOnlyItems = allItems.stream()
                .filter(i -> "DOCUMENT".equals(i.surface()))
                .toList();
        diffRepository.insertDiffItems(docOnlyItems);

        int changedCount = (int) allItems.stream().filter(DiffItemInsert::changed).count();
        diffRepository.updateDiffCounts(diffId, docCount, batchCount, changedCount);

        auditLedgerService.appendEvent(
                "CHANGE_DIFF:" + ruleId,
                "CHANGE_DIFF_RUN",
                null,
                ruleId,
                toVersion,
                toRec.jurisdiction(),
                changedCount > 0 ? "DRIFT_DETECTED" : "NO_DRIFT",
                List.of(),
                Map.of(),
                null,
                Map.of(
                        "diffId", diffId.toString(),
                        "fromVersion", fromVersion,
                        "toVersion", toVersion,
                        "docDiffs", docCount,
                        "batchDiffs", batchCount,
                        "changedCount", changedCount
                )
        );

        return new ChangeDiffSummary(
                diffId,
                ruleId,
                fromVersion,
                toVersion,
                effectiveDate,
                docCount,
                batchCount,
                changedCount,
                diffRepository.findDiffItems(diffId)
        );
    }

    public DiffDetailResponse getDiff(UUID diffId) {
        ChangeDiffRunRow run = diffRepository.findDiffRun(diffId)
                .orElseThrow(() -> new IllegalArgumentException("Change-diff not found: " + diffId));
        return new DiffDetailResponse(run, diffRepository.findDiffItems(diffId));
    }

    public List<ChangeDiffRunRow> listRecentDiffs() {
        return diffRepository.findRecentDiffRuns(50);
    }

    public SolverVerifyResponse analyzeRuleVersions(String ruleId, int fromVersion, int toVersion) {
        RuleVersionRecord toRec = ruleRepository.findVersionByRuleAndVersion(ruleId, toVersion)
                .orElseThrow(() -> new IllegalArgumentException("Rule version not found: " + ruleId + " v" + toVersion));
        List<SolverRuleAstInput> candidate = List.of(toSolverInput(toRec));
        List<SolverRuleAstInput> baseline = null;
        if (fromVersion > 0) {
            RuleVersionRecord fromRec = ruleRepository.findVersionByRuleAndVersion(ruleId, fromVersion)
                    .orElseThrow(() -> new IllegalArgumentException(
                            "Rule version not found: " + ruleId + " v" + fromVersion));
            baseline = List.of(toSolverInput(fromRec));
        }
        return pythonLlmClient.verifyRulesConsistency(new SolverVerifyRequest(candidate, baseline, true));
    }

    public SolverRemediateResponse remediateNonCompliance(
            UUID ruleVersionId,
            Map<String, Object> currentFacts,
            List<String> immutableFields
    ) {
        RuleVersionRecord rec = ruleRepository.findVersionById(ruleVersionId)
                .orElseThrow(() -> new IllegalArgumentException("Rule version not found: " + ruleVersionId));
        return pythonLlmClient.remediateFacts(new SolverRemediateRequest(
                List.of(toSolverInput(rec)),
                currentFacts != null ? currentFacts : Map.of(),
                immutableFields != null ? immutableFields : List.of()
        ));
    }

    private BatchDiffEval evaluatePriorBatchRow(
            PriorBatchVerdictRow prior,
            RuleVersionRecord toRec,
            RuleNode toApplicability,
            RuleNode toRuleAst,
            LocalDate effectiveDate,
            String quotedRule
    ) {
        Map<String, Object> facts = objectMapper.readValue(prior.canonicalPayloadJson(), MAP_TYPE);
        EvaluationContext ctx = new EvaluationContext(
                prior.companyId(),
                prior.companyType(),
                List.of(prior.customerState()),
                prior.customerState(),
                effectiveDate,
                facts
        );

        ApplicabilityDecision app = applicabilityEvaluator.checkApplicability(toApplicability, ctx);
        Verdict finalVerdict;
        Set<String> missing = new LinkedHashSet<>();
        if (!app.applicable()) {
            finalVerdict = app.status();
            collectMissing(app.trace(), missing);
        } else {
            TraceNode trace = ruleEvaluator.evaluate(toRuleAst, ctx);
            finalVerdict = trace.verdict();
            collectMissing(trace, missing);
        }

        UUID newVerdictId = UUID.randomUUID();
        String missingJson = objectMapper.writeValueAsString(missing);
        String newVerdictStr = finalVerdict.name();
        boolean changed = !prior.oldVerdict().equals(newVerdictStr);

        String[] cols = new String[]{
                newVerdictId.toString(),
                prior.batchId().toString(),
                prior.recordId().toString(),
                prior.customerPseudonymToken(),
                toRec.ruleId(),
                String.valueOf(toRec.versionNum()),
                toRec.jurisdiction(),
                newVerdictStr,
                quotedRule,
                missingJson,
                prior.verdictId().toString()
        };
        return new BatchDiffEval(prior.verdictId(), newVerdictId, prior.oldVerdict(), newVerdictStr, changed, cols);
    }

    private SolverRuleAstInput toSolverInput(RuleVersionRecord rec) {
        Map<String, Object> appAst = rec.applicabilityAstJson() != null
                ? objectMapper.readValue(rec.applicabilityAstJson(), MAP_TYPE)
                : null;
        Map<String, Object> rAst = objectMapper.readValue(rec.ruleAstJson(), MAP_TYPE);
        return new SolverRuleAstInput(rec.ruleId(), rec.versionNum(), rec.jurisdiction(), appAst, rAst);
    }

    private Map<String, Object> readFacts(String factsJson) {
        if (factsJson == null || factsJson.isBlank()) {
            return Map.of();
        }
        return objectMapper.readValue(factsJson, MAP_TYPE);
    }

    private List<String> readStringList(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        return objectMapper.readValue(json, LIST_STRING_TYPE);
    }

    @SuppressWarnings("unchecked")
    private List<String> extractUnverifiedFields(String traceJson) {
        if (traceJson == null || traceJson.isBlank()) {
            return List.of();
        }
        Map<String, Object> parsed = objectMapper.readValue(traceJson, MAP_TYPE);
        Object uv = parsed.get("unverifiedFields");
        if (uv instanceof List<?> list) {
            return list.stream().map(String::valueOf).toList();
        }
        return List.of();
    }

    private static void collectMissing(TraceNode trace, Set<String> out) {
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

    private static void appendCopyRow(StringBuilder sb, String[] cols) {
        for (int i = 0; i < cols.length; i++) {
            if (i > 0) sb.append(',');
            String val = cols[i] != null ? cols[i] : "";
            sb.append('"').append(val.replace("\"", "\"\"")).append('"');
        }
        sb.append('\n');
    }

    private static String truncate(String s, int maxLen) {
        if (s == null) return "";
        return s.length() <= maxLen ? s : s.substring(0, maxLen) + "...";
    }

    private record BatchDiffEval(
            UUID oldVerdictId,
            UUID newVerdictId,
            String oldVerdict,
            String newVerdict,
            boolean changed,
            String[] csvCols
    ) {}
}
