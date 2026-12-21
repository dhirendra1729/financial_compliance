package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.batch.BatchComplianceRunner;
import com.kfs.batch.BatchComplianceRunner.BatchRunSummary;
import com.kfs.customers.CustomerMappingRepository;
import com.kfs.customers.MappingService;
import com.kfs.customers.MappingService.IngestionResult;
import com.kfs.customers.MappingService.RegisterMappingCommand;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.security.TenantContext;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

@Tag("integration")
@SpringBootTest
class BatchScaleIntegrationTest {

    @Autowired
    private RulePackLoaderService rulePackLoaderService;

    @Autowired
    private RuleCacheService ruleCacheService;

    @Autowired
    private MappingService mappingService;

    @Autowired
    private CustomerMappingRepository mappingRepository;

    @Autowired
    private BatchComplianceRunner batchRunner;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void setupCleanBatchAndPacks() throws IOException {
        TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ADMIN", "itest-admin"));
        jdbcTemplate.update("DELETE FROM customers.record_verdicts");
        jdbcTemplate.update("DELETE FROM customers.mapping_quarantine_rows");
        jdbcTemplate.update("DELETE FROM customers.canonical_records");
        jdbcTemplate.update("DELETE FROM customers.batch_runs");
        jdbcTemplate.update("DELETE FROM customers.pg18_copy_staging");
        jdbcTemplate.update("DELETE FROM customers.company_data_mappings WHERE company_id LIKE 'M3_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.change_diff_runs WHERE rule_id LIKE 'ITEST_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'ITEST_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.rules WHERE rule_id LIKE 'ITEST_%'");
        ruleCacheService.invalidateAll();

        rulePackLoaderService.loadPack(
                Path.of("rule-packs/central/rbi_kfs_2025.yaml"),
                true,
                "officer-m3",
                "Active central KFS pack for batch test"
        );
        rulePackLoaderService.loadPack(
                Path.of("rule-packs/states/mh_mla_2014.yaml"),
                true,
                "officer-m3",
                "Active MH_MLA_2014 pack for batch test"
        );
        rulePackLoaderService.loadPack(
                Path.of("rule-packs/states/mh_shops_2017.yaml"),
                true,
                "officer-m3",
                "Active MH_SHOPS_2017 pack for batch test"
        );
    }

    @AfterEach
    void clearTenantContext() {
        TenantContext.clear();
    }

    @Test
    void testDirtyCsvQuarantine_JsonataApiMapping_Pg18CopyStaging_And10kKeysetBatchRunner() throws IOException {
        // 1. Test PostgreSQL 18 UNLOGGED COPY ... ON_ERROR 'ignore', REJECT_LIMIT 1000
        UUID stagingBatch = UUID.randomUUID();
        String pg18CopyCsv = stagingBatch + ",1,CUST-1,MH,20000,17.07,2026-04-01,{}\n"
                + "NOT_A_UUID_ERROR_ROW,2,CUST-BAD,MH,bad,bad,bad,{}\n"
                + stagingBatch + ",3,CUST-2,KA,30000,18.00,2026-04-01,{}\n";
        long copiedValid = mappingRepository.copyIntoPg18StagingWithOnErrorIgnore(pg18CopyCsv, 10);
        assertEquals(2L, copiedValid);

        // 2. Register dirty CSV allowlist mapping & test FastCSV + Indian formats + Quarantine
        mappingService.registerMapping(new RegisterMappingCommand(
                "M3_STATE_LENDER",
                "CSV",
                Map.of(
                        "Cust_ID", "customer_id",
                        "State", "customer_state",
                        "Licence_OK", "mh_licence_valid",
                        "Compounding", "compound_interest_charged",
                        "APR_Pct", "stated_apr_pct",
                        "Employees", "adult_worker_count",
                        "Reg_Date", "registration_application_date",
                        "Open_Date", "commencement_date",
                        "Daily_Hrs", "daily_work_hours"
                ),
                "dd/MM/yyyy",
                null
        ));

        String dirtyCsv = "\uFEFF" // UTF-8 BOM
                + "Cust_ID,State,Licence_OK,Compounding,APR_Pct,Employees,Reg_Date,Open_Date,Daily_Hrs\n"
                + "RAW-SL-001,MH,yes,no,16.50%,12,20/01/2026,01/01/2026,8.5\n"  // PASS MH_MLA & MH_SHOPS
                + "RAW-SL-002,MH,yes,no,22.00%,12,20/01/2026,01/01/2026,8.5\n"  // FAIL MH_MLA (cap 18%)
                + "RAW-SL-003,MH,yes,no,,12,20/01/2026,01/01/2026,8.5\n"        // INDETERMINATE (missing APR)
                + ",MH,yes,no,15.00%,5,20/01/2026,01/01/2026,8.0\n"             // QUARANTINED (missing Cust_ID)
                + "RAW-SL-004,KA,no,yes,24.00%,5,not-a-date,01/01/2026,8.0\n";   // QUARANTINED (bad date)

        IngestionResult dirtyIngest = mappingService.ingestCsv(
                "M3_STATE_LENDER", "STATE_LENDER", LocalDate.of(2026, 4, 1), dirtyCsv);
        assertEquals(5, dirtyIngest.totalRows());
        assertEquals(3, dirtyIngest.validRows());
        assertEquals(2, dirtyIngest.quarantinedRows());
        assertEquals(2, mappingRepository.findQuarantinedRows(dirtyIngest.batchId()).size());

        BatchRunSummary dirtySummary = batchRunner.runBatch(dirtyIngest.batchId());
        assertEquals(3, dirtySummary.evaluatedRecords());
        assertTrue(dirtySummary.verdictCounts().getOrDefault("FAIL", 0L) >= 1L);
        assertTrue(dirtySummary.verdictCounts().getOrDefault("INDETERMINATE", 0L) >= 1L);

        // Export CSV must not leak raw RAW-SL-001 and must run safely
        String exportedCsv = batchRunner.exportSafeCsv(dirtyIngest.batchId());
        assertFalse(exportedCsv.contains("RAW-SL-001"));
        assertTrue(exportedCsv.contains("ptok_"));

        // 3. Test dashjoin/jsonata-java nested API ingestion
        mappingService.registerMapping(new RegisterMappingCommand(
                "M3_JSON_CO",
                "JSON_API",
                null,
                "dd-MM-yyyy",
                "records.{ 'customer_id': id, 'customer_state': addr.state, 'mh_licence_valid': lic, 'compound_interest_charged': comp, 'stated_apr_pct': apr }"
        ));
        IngestionResult jsonIngest = mappingService.ingestJsonApi(
                "M3_JSON_CO",
                "STATE_LENDER",
                LocalDate.of(2026, 4, 1),
                Map.of("records", List.of(
                        Map.of("id", "J-1", "addr", Map.of("state", "MH"), "lic", "true", "comp", "false", "apr", 15.0)
                ))
        );
        assertEquals(1, jsonIngest.validRows());
        BatchRunSummary jsonRun = batchRunner.runBatch(jsonIngest.batchId());
        assertEquals(1, jsonRun.evaluatedRecords());

        // 4. 10,000-record multi-state batch scale test (TEST-104)
        mappingService.registerMapping(new RegisterMappingCommand(
                "M3_NBFC_10K",
                "CSV",
                Map.ofEntries(
                        Map.entry("CustId", "customer_id"),
                        Map.entry("State", "customer_state"),
                        Map.entry("Sanctioned", "sanctioned_amount"),
                        Map.entry("FeesRE", "fees_to_re"),
                        Map.entry("FeesTP", "fees_third_party_via_re"),
                        Map.entry("EMI", "epi_amount"),
                        Map.entry("Tenor", "tenure_months"),
                        Map.entry("APR", "stated_apr_pct"),
                        Map.entry("SanctionFees", "sanction_fees_set"),
                        Map.entry("KfsFees", "kfs_fees_set"),
                        Map.entry("Consent", "explicit_borrower_consent"),
                        Map.entry("Prepay", "prepayment_penalty_pct"),
                        Map.entry("NoPenalCap", "penal_capitalization_absent"),
                        Map.entry("WebOnlyPenal", "website_only_penal_ref"),
                        Map.entry("Cooling", "cooling_off_days"),
                        Map.entry("Validity", "kfs_validity_days"),
                        Map.entry("Nodal", "nodal_grievance_officer_contact"),
                        Map.entry("Recovery", "recovery_clause_disclosed"),
                        Map.entry("Securitisation", "securitisation_disclosure_present"),
                        Map.entry("Workers", "adult_worker_count"),
                        Map.entry("CommenceDate", "commencement_date"),
                        Map.entry("RegDate", "registration_application_date"),
                        Map.entry("WorkHrs", "daily_work_hours")
                ),
                "dd/MM/yyyy",
                null
        ));

        StringBuilder csv10k = new StringBuilder(10_000 * 165);
        csv10k.append("CustId,State,Sanctioned,FeesRE,FeesTP,EMI,Tenor,APR,SanctionFees,KfsFees,Consent,Prepay,NoPenalCap,WebOnlyPenal,Cooling,Validity,Nodal,Recovery,Securitisation,Workers,CommenceDate,RegDate,WorkHrs\n");
        for (int i = 1; i <= 10_000; i++) {
            String state = (i % 2 == 0) ? "MH" : "KA";
            String apr = (i % 100 == 0) ? "25.00" : "17.07"; // 1% failing APR mismatch
            String cooling = (i % 250 == 0) ? "" : "3";      // 0.4% INDETERMINATE missing cooling_off_days
            csv10k.append("C10K-").append(i).append(',')
                    .append(state).append(',')
                    .append("\"₹20,000.00\",240,160,970,24,").append(apr).append(',')
                    .append("proc;ins,proc;ins,false,0,true,false,")
                    .append(cooling).append(",3,nodal@nbfc.in,Clause 14.2,Yes,15,01/01/2026,20/01/2026,8.0\n");
        }

        long t0 = System.nanoTime();
        IngestionResult ingest10k = mappingService.ingestCsv(
                "M3_NBFC_10K", "RBI_NBFC", LocalDate.of(2026, 4, 1), csv10k.toString());
        long ingestMs = (System.nanoTime() - t0) / 1_000_000L;
        assertEquals(10_000, ingest10k.validRows());
        assertEquals(0, ingest10k.quarantinedRows());

        int activeRulesCount = ruleCacheService.getActiveRulesAsOf(LocalDate.of(2026, 4, 1)).size();
        assertTrue(activeRulesCount >= 7, "Expected at least 7 active rules from loaded packs, found " + activeRulesCount);
        BatchRunSummary run10k = batchRunner.runBatch(ingest10k.batchId());
        assertEquals(10_000, run10k.evaluatedRecords());
        assertEquals(10_000L * activeRulesCount, run10k.totalVerdictsPersisted());
        assertTrue(run10k.verdictCounts().getOrDefault("FAIL", 0L) >= 100L);
        assertTrue(run10k.verdictCounts().getOrDefault("INDETERMINATE", 0L) >= 40L);
        assertTrue(run10k.verdictCounts().getOrDefault("NOT_APPLICABLE_EXEMPT", 0L) >= 5000L); // 5k MH RBI_NBFC exempted on MH_MLA_2014

        System.out.printf("M3 10K BENCHMARK: ingestMs=%d eval+copyMs=%d totalVerdicts=%d heapUsedMB=%d counts=%s%n",
                ingestMs,
                run10k.elapsedMs(),
                run10k.totalVerdictsPersisted(),
                (Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()) / (1024 * 1024),
                run10k.verdictCounts());
    }
}
