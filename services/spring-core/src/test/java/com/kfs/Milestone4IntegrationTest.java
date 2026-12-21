package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.audit.DocumentAuditRecord;
import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.batch.BatchComplianceRunner;
import com.kfs.batch.BatchComplianceRunner.BatchRunSummary;
import com.kfs.customers.MappingService;
import com.kfs.customers.MappingService.IngestionResult;
import com.kfs.customers.MappingService.RegisterMappingCommand;
import com.kfs.diff.ChangeDiffService;
import com.kfs.diff.ChangeDiffService.ChangeDiffSummary;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.AuditLedgerService.ChainVerificationResult;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.CustomerIdentityVaultService.DecryptedIdentity;
import com.kfs.privacy.CustomerIdentityVaultService.VaultedIdentityReceipt;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

@Tag("integration")
@SpringBootTest
class Milestone4IntegrationTest {

    @Autowired
    private AuditLedgerService auditLedgerService;

    @Autowired
    private CustomerIdentityVaultService identityVaultService;

    @Autowired
    private RuleLifecycleService ruleLifecycleService;

    @Autowired
    private RuleCacheService ruleCacheService;

    @Autowired
    private DocumentAuditService documentAuditService;

    @Autowired
    private MappingService mappingService;

    @Autowired
    private BatchComplianceRunner batchRunner;

    @Autowired
    private ChangeDiffService changeDiffService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void setupM4TenantAndCleanup() {
        TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ADMIN", "itest-admin"));
        cleanupM4TestArtifacts();
    }

    @AfterEach
    void teardownM4TenantAndCleanup() {
        try {
            TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ADMIN", "itest-admin"));
            cleanupM4TestArtifacts();
        } finally {
            TenantContext.clear();
        }
    }

    private void cleanupM4TestArtifacts() {
        jdbcTemplate.update("DELETE FROM compliance.change_diff_runs WHERE rule_id LIKE 'M4_ITEST_%'");
        jdbcTemplate.update("DELETE FROM customers.record_verdicts WHERE rule_id LIKE 'M4_ITEST_%'");
        jdbcTemplate.update(
                "DELETE FROM customers.canonical_records WHERE company_id LIKE 'M4_CO_%'");
        jdbcTemplate.update(
                "DELETE FROM customers.batch_runs WHERE company_id LIKE 'M4_CO_%'");
        jdbcTemplate.update(
                "DELETE FROM customers.company_data_mappings WHERE company_id LIKE 'M4_CO_%'");
        jdbcTemplate.update("DELETE FROM cases.document_audits WHERE company_id LIKE 'M4_CO_%' AND parent_run_id IS NOT NULL");
        jdbcTemplate.update("DELETE FROM cases.document_audits WHERE company_id LIKE 'M4_CO_%'");
        jdbcTemplate.update("DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'M4_ITEST_%'");
        jdbcTemplate.update("DELETE FROM compliance.rules WHERE rule_id LIKE 'M4_ITEST_%'");
        jdbcTemplate.update("DELETE FROM privacy.customer_identity_vault WHERE company_id LIKE 'M4_CO_%'");
        ruleCacheService.invalidateAll();
    }

    @Test
    void testConcurrentWormAuditLedgerAndAdvisoryLocking() throws Exception {
        String chainId = "M4_CONCURRENT_" + UUID.randomUUID();

        List<Future<AuditEventRow>> futures = new ArrayList<>();
        try (ExecutorService vt = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 20; i++) {
                final int idx = i;
                futures.add(vt.submit(() -> TenantContext.runAs("TENANT_ALPHA", "ADMIN", "itest-admin", () ->
                        auditLedgerService.appendEvent(
                                chainId,
                                "CUSTOMER_EVALUATION",
                                "ptok_test_" + idx,
                                "M4_ITEST_CONC",
                                1,
                                "MH",
                                idx % 2 == 0 ? "PASS" : "FAIL",
                                List.of(),
                                Map.of("rate_hmac", "h" + idx),
                                LocalDate.of(2031, 1, 1),
                                Map.of("idx", idx)
                        ))));
            }
            for (Future<AuditEventRow> f : futures) {
                assertNotNull(f.get().entryHash());
            }
        }

        ChainVerificationResult verified = auditLedgerService.verifyChain(chainId);
        assertTrue(verified.valid(), () -> "Chain broken: " + verified.detail());
        assertEquals(20, verified.totalEvents());

        // WORM triggers must reject UPDATE, DELETE, and TRUNCATE on audit.audit_events
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE audit.audit_events SET verdict = 'TAMPERED' WHERE chain_id = ?", chainId));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("DELETE FROM audit.audit_events WHERE chain_id = ?", chainId));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.execute("TRUNCATE TABLE audit.audit_events"));
    }

    @Test
    void testP3IdentityVaultSeparationAndPostRetentionCryptoShredding() {
        String chainId = "M4_P3_" + UUID.randomUUID();
        LocalDate futureRetention = LocalDate.now(ZoneOffset.UTC).plusDays(30);

        VaultedIdentityReceipt receipt = identityVaultService.vaultIdentity(
                "M4_CO_P3",
                "CUST-RAW-991",
                "{\"fullName\":\"Priya Sharma\",\"pan\":\"ABCDE1234F\",\"accountNo\":\"9988776655\"}",
                futureRetention,
                Map.of("pan", "ABCDE1234F", "accountNo", "9988776655")
        );
        assertTrue(receipt.customerPseudonymToken().startsWith("ptok_"));
        assertEquals(2, receipt.fieldHmacs().size());

        AuditEventRow logged = auditLedgerService.appendEvent(
                chainId,
                "DOCUMENT_AUDIT",
                receipt.customerPseudonymToken(),
                "RBI_KFS_2025",
                1,
                "CENTRAL",
                "PASS",
                List.of(),
                receipt.fieldHmacs(),
                futureRetention,
                Map.of("docSha256", "a".repeat(64))
        );

        // Zero raw PII in audit ledger payload
        assertFalse(logged.canonicalJcsJson().contains("Priya Sharma"));
        assertFalse(logged.canonicalJcsJson().contains("ABCDE1234F"));
        assertFalse(logged.canonicalJcsJson().contains("9988776655"));
        assertTrue(logged.canonicalJcsJson().contains(receipt.customerPseudonymToken()));

        // Resolvable while retention is active
        DecryptedIdentity decrypted = identityVaultService.resolveIdentity(receipt.customerPseudonymToken());
        assertTrue(decrypted.piiJson().contains("Priya Sharma"));

        // Statutory retention hold enforces server UTC clock even if caller passes a far-future date
        assertThrows(IllegalStateException.class, () ->
                identityVaultService.erasePostRetention(receipt.customerPseudonymToken(), LocalDate.of(2099, 1, 1)));

        // Once retention expires (in past relative to server UTC clock), erasure crypto-shreds PII while audit hash-chain stays valid
        LocalDate expiredRetention = LocalDate.now(ZoneOffset.UTC).minusDays(1);
        identityVaultService.vaultIdentity(
                "M4_CO_P3",
                "CUST-RAW-991",
                "{\"fullName\":\"Priya Sharma\",\"pan\":\"ABCDE1234F\",\"accountNo\":\"9988776655\"}",
                expiredRetention,
                Map.of("pan", "ABCDE1234F", "accountNo", "9988776655")
        );
        identityVaultService.erasePostRetention(receipt.customerPseudonymToken(), LocalDate.of(2026, 6, 2));
        assertThrows(IllegalStateException.class, () ->
                identityVaultService.resolveIdentity(receipt.customerPseudonymToken()));

        ChainVerificationResult verification = auditLedgerService.verifyChain(chainId);
        assertTrue(verification.valid());
        assertEquals(1, verification.totalEvents());
    }

    @Test
    void testCrossSurfaceChangeDiff_V1PassToV2Fail_PreservesHistoryAndLinksParents() throws Exception {
        String appJson = """
                {
                  "op": "IN_SET",
                  "nodeId": "app-mh",
                  "fieldPath": "target_state",
                  "allowedValues": ["MH"],
                  "negate": false
                }
                """;
        String v1RuleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "cap-18",
                  "leftFieldPath": "stated_apr_pct",
                  "operator": "LTE",
                  "rightLiteral": 18.0
                }
                """;
        String v2RuleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "cap-15",
                  "leftFieldPath": "stated_apr_pct",
                  "operator": "LTE",
                  "rightLiteral": 15.0
                }
                """;

        // 1. Activate v1 (18% cap) in an isolated temporal window [1995-01-01, infinity)
        RuleVersionRecord v1Draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                "M4_ITEST_RATE_CAP",
                "Govt of MH",
                "MH",
                "STATE_MONEY_LENDING",
                "M4 Test MH Interest Cap",
                "MH_MLA Sec 31 (v1)",
                LocalDate.of(1995, 1, 1),
                null,
                "ORIGINAL",
                null,
                "Maximum interest rate 18% per annum.",
                appJson,
                v1RuleJson,
                "[]",
                "{}"
        ));
        ruleLifecycleService.approveVersion(v1Draft.ruleVersionId(), "officer-m4", "approve v1");
        ruleLifecycleService.activateVersion(v1Draft.ruleVersionId(), "officer-m4", "activate v1");

        LocalDate t1Date = LocalDate.of(1995, 6, 1);

        // 2. Run Surface 1 (Document audit at 16.5% -> PASS on v1)
        DocumentAuditResult v1Doc = documentAuditService.auditPreExtractedFacts(
                "M4_CO_DIFF",
                "STATE_LENDER",
                List.of("MH"),
                "MH",
                t1Date,
                "b".repeat(64),
                Map.of("stated_apr_pct", 16.5),
                List.of(),
                List.of(),
                List.of()
        );
        assertEquals("PASS", v1Doc.overallVerdict());

        // 3. Run Surface 2 (Batch ingestion & execution on v1: 16.5% PASS, 14.0% PASS, KA out-of-scope)
        mappingService.registerMapping(new RegisterMappingCommand(
                "M4_CO_DIFF",
                "CSV",
                Map.of(
                        "Cust_ID", "customer_id",
                        "State", "customer_state",
                        "Rate_Pct", "stated_apr_pct"
                ),
                "dd/MM/yyyy",
                null
        ));
        String csv = "Cust_ID,State,Rate_Pct\n"
                + "M4-C1,MH,16.50%\n"
                + "M4-C2,MH,14.00%\n"
                + "M4-C3,KA,20.00%\n";
        IngestionResult ingest = mappingService.ingestCsv("M4_CO_DIFF", "STATE_LENDER", t1Date, csv);
        BatchRunSummary batchSummary = batchRunner.runBatch(ingest.batchId());
        assertEquals(3, batchSummary.evaluatedRecords());

        UUID v1VerdictC1 = jdbcTemplate.queryForObject("""
                SELECT rv.verdict_id FROM customers.record_verdicts rv
                JOIN customers.canonical_records cr ON cr.record_id = rv.record_id
                WHERE rv.batch_id = ? AND rv.rule_id = 'M4_ITEST_RATE_CAP' AND cr.customer_state = 'MH'
                  AND (cr.canonical_payload->>'stated_apr_pct')::numeric = 16.5
                """, UUID.class, ingest.batchId());

        // 4. Supersede v1 with v2 (15% cap) effective 1996-01-01 and activate v2
        LocalDate cutover = LocalDate.of(1996, 1, 1);
        RuleVersionRecord v2Draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                "M4_ITEST_RATE_CAP",
                "Govt of MH",
                "MH",
                "STATE_MONEY_LENDING",
                "M4 Test MH Interest Cap",
                "MH_MLA Sec 31 (v2)",
                cutover,
                null,
                "SUBSTITUTION",
                v1Draft.ruleVersionId(),
                "Reduced maximum interest rate cap from 18% to 15%.",
                appJson,
                v2RuleJson,
                "[]",
                "{}"
        ));
        ruleLifecycleService.approveVersion(v2Draft.ruleVersionId(), "officer-m4", "approve v2");
        ruleLifecycleService.activateVersion(v2Draft.ruleVersionId(), "officer-m4", "activate v2");

        // 5. Run Cross-Surface Change-Diff as of 1996-02-01
        ChangeDiffSummary diff = changeDiffService.runCrossSurfaceDiff(
                "M4_ITEST_RATE_CAP", 1, 2, LocalDate.of(1996, 2, 1), "M4_CO_DIFF");

        assertEquals(1, diff.totalDocDiffs());
        assertEquals(3, diff.totalBatchDiffs());
        // Document (16.5%: PASS -> FAIL) + Batch M4-C1 (16.5%: PASS -> FAIL)
        assertEquals(2, diff.changedCount());

        // Historical v1 document audit MUST stay PASS; new v2 child MUST be FAIL with parent_run_id = v1Doc.auditRunId()
        DocumentAuditRecord v1DocStored = documentAuditService.getAudit(v1Doc.auditRunId()).orElseThrow();
        assertEquals("PASS", v1DocStored.overallVerdict());

        var docDiffItem = diff.items().stream()
                .filter(i -> "DOCUMENT".equals(i.surface()))
                .findFirst().orElseThrow();
        assertEquals("PASS", docDiffItem.oldVerdict());
        assertEquals("FAIL", docDiffItem.newVerdict());
        assertTrue(docDiffItem.changed());

        DocumentAuditRecord v2DocStored = documentAuditService.getAudit(docDiffItem.newRefId()).orElseThrow();
        assertEquals(v1Doc.auditRunId(), v2DocStored.parentRunId());
        assertEquals("FAIL", v2DocStored.overallVerdict());

        // Historical v1 batch verdict MUST stay PASS; new v2 verdict MUST have parent_verdict_id = v1VerdictC1
        String v1BatchVerdictStillPass = jdbcTemplate.queryForObject(
                "SELECT verdict FROM customers.record_verdicts WHERE verdict_id = ?",
                String.class, v1VerdictC1);
        assertEquals("PASS", v1BatchVerdictStillPass);

        UUID newVerdictC1 = jdbcTemplate.queryForObject(
                "SELECT verdict_id FROM customers.record_verdicts WHERE parent_verdict_id = ?",
                UUID.class, v1VerdictC1);
        assertNotEquals(v1VerdictC1, newVerdictC1);
        String newVerdictC1Status = jdbcTemplate.queryForObject(
                "SELECT verdict FROM customers.record_verdicts WHERE verdict_id = ?",
                String.class, newVerdictC1);
        assertEquals("FAIL", newVerdictC1Status);

        // Hash chain for change-diff event must verify intact
        ChainVerificationResult diffChain = auditLedgerService.verifyChain("CHANGE_DIFF:M4_ITEST_RATE_CAP");
        assertTrue(diffChain.valid());
        assertTrue(diffChain.totalEvents() >= 1);
    }
}
