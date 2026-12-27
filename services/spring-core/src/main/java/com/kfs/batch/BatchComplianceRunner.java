package com.kfs.batch;

import com.kfs.batch.BatchComplianceRepository.BatchRunRecord;
import com.kfs.batch.BatchComplianceRepository.CanonicalRecordChunkRow;
import com.kfs.batch.BatchComplianceRepository.VerdictExportRow;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.ExceptionCaseService.BatchRuleFailureSummary;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RuleCacheService.CompiledRuleEntry;
import com.kfs.security.TenantContext;
import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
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
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Keyset-paginated, Semaphore-gated Virtual-Thread batch evaluator.
 * Snapshots Caffeine RuleNode ASTs once per batch, resolves applicability per (companyType, customerState),
 * persists verdicts bulk via PostgreSQL CopyManager, and exports CWE-1236 safe CSV reports.
 */
@Service
public class BatchComplianceRunner {

    public record BatchRunSummary(
            UUID batchId,
            String companyId,
            String companyType,
            LocalDate asOfDate,
            int evaluatedRecords,
            long totalVerdictsPersisted,
            long elapsedMs,
            Map<String, Long> verdictCounts
    ) {}

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    private final BatchComplianceRepository batchRepository;
    private final RuleCacheService ruleCacheService;
    private final RuleApplicabilityEvaluator applicabilityEvaluator;
    private final RuleEvaluator ruleEvaluator;
    private final SafeCsvExporter safeCsvExporter;
    private final com.kfs.privacy.AuditLedgerService auditLedgerService;
    private final ObjectMapper objectMapper;
    private final ExceptionCaseService exceptionCaseService;
    private final com.kfs.webhooks.WebhookService webhookService;
    private final int chunkSize;
    private final int maxConcurrency;

    public BatchComplianceRunner(
            BatchComplianceRepository batchRepository,
            RuleCacheService ruleCacheService,
            RuleApplicabilityEvaluator applicabilityEvaluator,
            RuleEvaluator ruleEvaluator,
            SafeCsvExporter safeCsvExporter,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            @Value("${kfs.batch.chunk-size:1000}") int chunkSize,
            @Value("${kfs.batch.max-concurrency:8}") int maxConcurrency
    ) {
        this(
                batchRepository,
                ruleCacheService,
                applicabilityEvaluator,
                ruleEvaluator,
                safeCsvExporter,
                auditLedgerService,
                objectMapper,
                (ExceptionCaseService) null,
                (com.kfs.webhooks.WebhookService) null,
                chunkSize,
                maxConcurrency
        );
    }

    @Autowired
    public BatchComplianceRunner(
            BatchComplianceRepository batchRepository,
            RuleCacheService ruleCacheService,
            RuleApplicabilityEvaluator applicabilityEvaluator,
            RuleEvaluator ruleEvaluator,
            SafeCsvExporter safeCsvExporter,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            ObjectProvider<ExceptionCaseService> exceptionCaseServiceProvider,
            ObjectProvider<com.kfs.webhooks.WebhookService> webhookServiceProvider,
            @Value("${kfs.batch.chunk-size:1000}") int chunkSize,
            @Value("${kfs.batch.max-concurrency:8}") int maxConcurrency
    ) {
        this(
                batchRepository,
                ruleCacheService,
                applicabilityEvaluator,
                ruleEvaluator,
                safeCsvExporter,
                auditLedgerService,
                objectMapper,
                exceptionCaseServiceProvider != null ? exceptionCaseServiceProvider.getIfAvailable() : null,
                webhookServiceProvider != null ? webhookServiceProvider.getIfAvailable() : null,
                chunkSize,
                maxConcurrency
        );
    }

    public BatchComplianceRunner(
            BatchComplianceRepository batchRepository,
            RuleCacheService ruleCacheService,
            RuleApplicabilityEvaluator applicabilityEvaluator,
            RuleEvaluator ruleEvaluator,
            SafeCsvExporter safeCsvExporter,
            com.kfs.privacy.AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            ExceptionCaseService exceptionCaseService,
            com.kfs.webhooks.WebhookService webhookService,
            int chunkSize,
            int maxConcurrency
    ) {
        this.batchRepository = batchRepository;
        this.ruleCacheService = ruleCacheService;
        this.applicabilityEvaluator = applicabilityEvaluator;
        this.ruleEvaluator = ruleEvaluator;
        this.safeCsvExporter = safeCsvExporter;
        this.auditLedgerService = auditLedgerService;
        this.objectMapper = objectMapper;
        this.exceptionCaseService = exceptionCaseService;
        this.webhookService = webhookService;
        this.chunkSize = Math.max(100, chunkSize);
        this.maxConcurrency = Math.max(1, maxConcurrency);
    }

    public BatchRunSummary runBatch(UUID batchId) {
        long startNs = System.nanoTime();
        BatchRunRecord batch = batchRepository.findBatchRun(batchId)
                .orElseThrow(() -> new IllegalArgumentException("Batch not found: " + batchId));
        batchRepository.updateBatchStatus(batchId, "RUNNING", null);

        try {
            List<CompiledRuleEntry> activeRules = ruleCacheService.getActiveRulesAsOf(batch.asOfDate());
            Map<Verdict, Long> verdictTotals = new EnumMap<>(Verdict.class);
            for (Verdict v : Verdict.values()) {
                verdictTotals.put(v, 0L);
            }
            Map<String, int[]> batchRuleFailures = new LinkedHashMap<>();
            Map<String, Integer> batchRuleVersions = new LinkedHashMap<>();

            UUID lastRecordId = BatchComplianceRepository.ZERO_UUID;
            int evaluatedRecords = 0;
            long verdictsCopied = 0L;
            Semaphore concurrencyGate = new Semaphore(maxConcurrency);
            TenantContext.TenantScope callerScope = TenantContext.current();

            try (ExecutorService vtExecutor = Executors.newVirtualThreadPerTaskExecutor()) {
                while (true) {
                    List<CanonicalRecordChunkRow> chunk = batchRepository.fetchCanonicalKeysetChunk(
                            batchId, lastRecordId, chunkSize);
                    if (chunk.isEmpty()) {
                        break;
                    }
                    lastRecordId = chunk.getLast().recordId();

                    List<Future<List<String[]>>> futures = new ArrayList<>(chunk.size());
                    for (CanonicalRecordChunkRow row : chunk) {
                        futures.add(vtExecutor.submit(() -> {
                            concurrencyGate.acquire();
                            try {
                                if (callerScope != null) {
                                    return TenantContext.runAs(
                                            callerScope.tenantId(),
                                            callerScope.role(),
                                            callerScope.subject(),
                                            () -> evaluateSingleRecord(batch, row, activeRules)
                                    );
                                }
                                return evaluateSingleRecord(batch, row, activeRules);
                            } finally {
                                concurrencyGate.release();
                            }
                        }));
                    }

                    StringBuilder copyCsvBuffer = new StringBuilder(chunk.size() * activeRules.size() * 140);
                    for (Future<List<String[]>> fut : futures) {
                        List<String[]> csvRows = fut.get();
                        evaluatedRecords++;
                        for (String[] cols : csvRows) {
                            Verdict v = Verdict.valueOf(cols[7]);
                            verdictTotals.merge(v, 1L, Long::sum);
                            if (v == Verdict.FAIL || v == Verdict.INDETERMINATE) {
                                String rid = cols[4];
                                int[] counts = batchRuleFailures.computeIfAbsent(rid, k -> new int[2]);
                                if (v == Verdict.FAIL) counts[0]++;
                                else counts[1]++;
                                batchRuleVersions.putIfAbsent(rid, Integer.parseInt(cols[5]));
                            }
                            appendPgCopyCsvLine(copyCsvBuffer, cols);
                        }
                    }

                    verdictsCopied += batchRepository.copyVerdictsFromCsv(copyCsvBuffer.toString());
                }
            }

            Map<String, Long> countsOut = new LinkedHashMap<>();
            for (Map.Entry<Verdict, Long> e : verdictTotals.entrySet()) {
                if (e.getValue() > 0) {
                    countsOut.put(e.getKey().name(), e.getValue());
                }
            }
            batchRepository.updateBatchStatus(batchId, "COMPLETED", objectMapper.writeValueAsString(countsOut));
            auditLedgerService.appendEvent(
                    "BATCH:" + batch.companyId(),
                    "BATCH_COMPLETED",
                    null,
                    null,
                    null,
                    null,
                    "COMPLETED",
                    List.of(),
                    Map.of(),
                    null,
                    Map.of(
                            "batchId", batchId.toString(),
                            "evaluatedRecords", evaluatedRecords,
                            "verdictsCopied", verdictsCopied,
                            "verdictCounts", countsOut
                    )
            );

            if (exceptionCaseService != null && !batchRuleFailures.isEmpty()) {
                List<BatchRuleFailureSummary> summaries = new ArrayList<>(batchRuleFailures.size());
                for (Map.Entry<String, int[]> entry : batchRuleFailures.entrySet()) {
                    String rid = entry.getKey();
                    int[] fc = entry.getValue();
                    summaries.add(new BatchRuleFailureSummary(rid, batchRuleVersions.get(rid), fc[0], fc[1]));
                }
                exceptionCaseService.openBatchExceptionCases(batchId, batch.companyId(), summaries);
            }
            if (webhookService != null) {
                webhookService.enqueueEvent("batch.completed", Map.of(
                        "batchId", batchId.toString(),
                        "evaluatedRecords", evaluatedRecords,
                        "verdictsCopied", verdictsCopied,
                        "verdictCounts", countsOut
                ));
            }

            long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;
            return new BatchRunSummary(
                    batchId,
                    batch.companyId(),
                    batch.companyType(),
                    batch.asOfDate(),
                    evaluatedRecords,
                    verdictsCopied,
                    elapsedMs,
                    countsOut
            );
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            batchRepository.updateBatchStatus(batchId, "FAILED", null);
            throw new IllegalStateException("Batch execution interrupted", ie);
        } catch (ExecutionException | RuntimeException ex) {
            batchRepository.updateBatchStatus(batchId, "FAILED", null);
            throw new IllegalStateException("Batch execution failed: " + ex.getMessage(), ex);
        }
    }

    public String exportSafeCsv(UUID batchId) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(8192);
        try {
            streamSafeCsv(batchId, out);
        } catch (IOException ex) {
            throw new IllegalStateException("CSV export failed", ex);
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    /**
     * Streams CWE-1236 neutralized CSV directly to an OutputStream using keyset pagination
     * so large batches never buffer the entire export in JVM heap.
     */
    public void streamSafeCsv(UUID batchId, OutputStream out) throws IOException {
        BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(out, StandardCharsets.UTF_8), 8192);
        writer.write(safeCsvExporter.formatCsvRow(List.of(
                "verdict_id",
                "record_id",
                "customer_pseudonym_token",
                "rule_id",
                "rule_version_num",
                "jurisdiction",
                "verdict",
                "quoted_rule",
                "missing_fields_json"
        )));

        UUID lastVerdictId = BatchComplianceRepository.ZERO_UUID;
        while (true) {
            List<VerdictExportRow> chunk = batchRepository.fetchVerdictsKeysetChunk(batchId, lastVerdictId, chunkSize);
            if (chunk.isEmpty()) {
                break;
            }
            lastVerdictId = chunk.getLast().verdictId();
            for (VerdictExportRow r : chunk) {
                writer.write(safeCsvExporter.formatCsvRow(List.of(
                        r.verdictId().toString(),
                        r.recordId().toString(),
                        r.customerPseudonymToken(),
                        r.ruleId(),
                        String.valueOf(r.ruleVersionNum()),
                        r.jurisdiction(),
                        r.verdict(),
                        r.quotedRule(),
                        r.missingFieldsJson()
                )));
            }
            writer.flush();
        }
        writer.flush();
    }

    private List<String[]> evaluateSingleRecord(
            BatchRunRecord batch,
            CanonicalRecordChunkRow row,
            List<CompiledRuleEntry> activeRules
    ) {
        Map<String, Object> facts = objectMapper.readValue(row.canonicalPayloadJson(), MAP_TYPE);
        EvaluationContext ctx = new EvaluationContext(
                row.companyId(),
                batch.companyType(),
                List.of(row.customerState()),
                row.customerState(),
                row.asOfDate(),
                facts
        );

        List<String[]> out = new ArrayList<>(activeRules.size());
        for (CompiledRuleEntry entry : activeRules) {
            ApplicabilityDecision app = applicabilityEvaluator.checkApplicability(entry.applicabilityAst(), ctx);
            Verdict finalVerdict;
            Set<String> missing = new LinkedHashSet<>();

            if (!app.applicable()) {
                finalVerdict = app.status();
                collectMissing(app.trace(), missing);
            } else {
                TraceNode trace = ruleEvaluator.evaluate(entry.ruleAst(), ctx);
                finalVerdict = trace.verdict();
                collectMissing(trace, missing);
            }

            String quotedRule = entry.record().citationRef() + ": "
                    + truncateQuote(entry.record().sourceText(), 220);
            out.add(new String[]{
                    UUID.randomUUID().toString(),
                    batch.batchId().toString(),
                    row.recordId().toString(),
                    row.customerPseudonymToken(),
                    entry.record().ruleId(),
                    String.valueOf(entry.record().versionNum()),
                    entry.record().jurisdiction(),
                    finalVerdict.name(),
                    quotedRule,
                    objectMapper.writeValueAsString(missing)
            });
        }
        return out;
    }

    private static void collectMissing(TraceNode node, Set<String> out) {
        if (node == null) return;
        if (node.missingFields() != null) out.addAll(node.missingFields());
        if (node.children() != null) {
            for (TraceNode c : node.children()) collectMissing(c, out);
        }
    }

    private static String truncateQuote(String text, int maxLen) {
        if (text == null) return "";
        String singleLine = text.replace('\r', ' ').replace('\n', ' ').trim();
        return singleLine.length() <= maxLen ? singleLine : singleLine.substring(0, maxLen) + "...";
    }

    private static void appendPgCopyCsvLine(StringBuilder sb, String[] cols) {
        for (int i = 0; i < cols.length; i++) {
            if (i > 0) sb.append(',');
            String val = cols[i] != null ? cols[i] : "";
            sb.append('"').append(val.replace("\"", "\"\"")).append('"');
        }
        sb.append('\n');
    }
}

