package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.audit.DocumentAuditRecord;
import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.engine.ast.Verdict;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

@Tag("integration")
@SpringBootTest
class RulePackAndAuditIntegrationTest {

    @Autowired
    private RulePackLoaderService rulePackLoaderService;

    @Autowired
    private DocumentAuditService documentAuditService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void cleanPackTables() {
        TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ADMIN", "itest-admin"));
        jdbcTemplate.update("DELETE FROM cases.document_audits WHERE company_id LIKE 'M2_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.change_diff_runs WHERE rule_id LIKE 'KFS-RULE-%' OR rule_id LIKE 'MH_MLA_%' OR rule_id LIKE 'MH_SHOPS_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'KFS-RULE-%' OR rule_id LIKE 'MH_MLA_%' OR rule_id LIKE 'MH_SHOPS_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.rules WHERE rule_id LIKE 'KFS-RULE-%' OR rule_id LIKE 'MH_MLA_%' OR rule_id LIKE 'MH_SHOPS_%'");
    }

    @AfterEach
    void clearTenantContext() {
        TenantContext.clear();
    }

    @Test
    void testMilestone2RulePacks_MultiJurisdictionExemptions_IpiAndMissingEscalation() throws IOException {
        // 1. Loading without human approval puts pack rules into REVIEW_PENDING (never auto-activated)
        List<RuleVersionRecord> pendingKfs = rulePackLoaderService.loadPack(
                Path.of("rule-packs/central/rbi_kfs_2025.yaml"),
                false,
                null,
                "Initial ingest"
        );
        assertEquals(5, pendingKfs.size());
        assertTrue(pendingKfs.stream().allMatch(r -> "REVIEW_PENDING".equals(r.status())));

        // Clean and load all 3 packs with explicit human reviewer approval
        cleanPackTables();
        List<RuleVersionRecord> kfs = rulePackLoaderService.loadPack(
                Path.of("rule-packs/central/rbi_kfs_2025.yaml"),
                true,
                "officer-m2",
                "Verified against Nov 2025 RBI Master Directions"
        );
        List<RuleVersionRecord> mla = rulePackLoaderService.loadPack(
                Path.of("rule-packs/states/mh_mla_2014.yaml"),
                true,
                "officer-m2",
                "Verified MH_MLA_2014 s.2(14) & s.31"
        );
        List<RuleVersionRecord> shops = rulePackLoaderService.loadPack(
                Path.of("rule-packs/states/mh_shops_2017.yaml"),
                true,
                "officer-m2",
                "Verified MH_SHOPS_2017 s.6 & s.12"
        );
        assertEquals(5, kfs.size());
        assertEquals(1, mla.size());
        assertEquals(1, shops.size());

        // 2. TEST-103: Compliant RBI_NBFC operating in MH -> KFS PASS, MH_MLA NOT_APPLICABLE_EXEMPT, MH_SHOPS PASS
        Map<String, Object> compliantNbfcFacts = Map.ofEntries(
                Map.entry("sanctioned_amount", 20000),
                Map.entry("fees_to_re", 240),
                Map.entry("fees_third_party_via_re", 160),
                Map.entry("epi_amount", 970),
                Map.entry("tenure_months", 24),
                Map.entry("stated_apr_pct", 17.07),
                Map.entry("sanction_fees_set", List.of("processing_fee", "insurance")),
                Map.entry("kfs_fees_set", List.of("processing_fee", "insurance")),
                Map.entry("explicit_borrower_consent", false),
                Map.entry("prepayment_penalty_pct", 0.0),
                Map.entry("penal_capitalization_absent", "true"),
                Map.entry("website_only_penal_ref", "false"),
                Map.entry("cooling_off_days", 3),
                Map.entry("kfs_validity_days", 3),
                Map.entry("nodal_grievance_officer_contact", "nodal@example-nbfc.in"),
                Map.entry("recovery_clause_disclosed", "Clause 14.2"),
                Map.entry("securitisation_disclosure_present", "Yes per RBI Transfer Directions"),
                Map.entry("adult_worker_count", 15),
                Map.entry("commencement_date", "2026-01-01"),
                Map.entry("registration_application_date", "2026-01-20"),
                Map.entry("daily_work_hours", 8.5)
        );
        DocumentAuditResult nbfcAudit = documentAuditService.auditPreExtractedFacts(
                "M2_NBFC_OK",
                "RBI_NBFC",
                List.of("MH", "KA"),
                "MH",
                LocalDate.of(2026, 4, 1),
                null,
                compliantNbfcFacts,
                List.of(),
                List.of(),
                List.of()
        );
        assertEquals("PASS", nbfcAudit.overallVerdict());
        RuleEvaluationResult mlaForNbfc = findRule(nbfcAudit, "MH_MLA_2014_S2_14_S31");
        assertFalse(mlaForNbfc.applicability().applicable());
        assertEquals(Verdict.NOT_APPLICABLE_EXEMPT, mlaForNbfc.applicability().status());
        assertEquals(Verdict.PASS, findRule(nbfcAudit, "KFS-RULE-01").trace().verdict());
        assertEquals(Verdict.PASS, findRule(nbfcAudit, "MH_SHOPS_2017_REG_HOURS").trace().verdict());

        DocumentAuditRecord stored = documentAuditService.getAudit(nbfcAudit.auditRunId()).orElseThrow();
        assertEquals("PASS", stored.overallVerdict());

        // 3. TEST-108: IPI flag + unverified span prevents silent PASS -> routes to INDETERMINATE
        DocumentAuditResult ipiAudit = documentAuditService.auditPreExtractedFacts(
                "M2_NBFC_IPI",
                "RBI_NBFC",
                List.of("MH"),
                "MH",
                LocalDate.of(2026, 4, 1),
                null,
                compliantNbfcFacts,
                List.of("LOAN_AGREEMENT:page_1:white_or_transparent_text"),
                List.of("prepayment_penalty_pct"),
                List.of()
        );
        assertEquals("INDETERMINATE", ipiAudit.overallVerdict());
        assertTrue(ipiAudit.ipiFlags().contains("LOAN_AGREEMENT:page_1:white_or_transparent_text"));
        assertTrue(ipiAudit.missingFields().contains("prepayment_penalty_pct"));

        // 4. TEST-103: STATE_LENDER in MH charging 21.5% (> 18% cap) -> FAIL on MH_MLA_2014_S2_14_S31
        DocumentAuditResult stateLenderFail = documentAuditService.auditPreExtractedFacts(
                "M2_STATE_LENDER_FAIL",
                "STATE_LENDER",
                List.of("MH"),
                "MH",
                LocalDate.of(2026, 4, 1),
                null,
                Map.of(
                        "mh_licence_valid", "true",
                        "compound_interest_charged", "false",
                        "stated_apr_pct", 21.5,
                        "adult_worker_count", 4
                ),
                List.of(),
                List.of(),
                List.of()
        );
        assertEquals("FAIL", stateLenderFail.overallVerdict());
        RuleEvaluationResult mlaForStateLender = findRule(stateLenderFail, "MH_MLA_2014_S2_14_S31");
        assertTrue(mlaForStateLender.applicability().applicable());
        assertEquals(Verdict.FAIL, mlaForStateLender.trace().verdict());
    }

    private static RuleEvaluationResult findRule(DocumentAuditResult audit, String ruleId) {
        return audit.ruleResults().stream()
                .filter(r -> ruleId.equals(r.ruleId()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Missing rule in audit: " + ruleId));
    }
}

