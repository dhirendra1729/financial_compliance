package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.Verdict;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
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
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

@Tag("integration")
@SpringBootTest
class RuleLifecycleIntegrationTest {

    @Autowired
    private RuleLifecycleService lifecycleService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void cleanupTestRules() {
        TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ADMIN", "itest-admin"));
        jdbcTemplate.update(
                "DELETE FROM compliance.change_diff_runs WHERE rule_id LIKE 'ITEST_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'ITEST_%'");
        jdbcTemplate.update(
                "DELETE FROM compliance.rules WHERE rule_id LIKE 'ITEST_%'");
    }

    @AfterEach
    void clearTenantContext() {
        try {
            jdbcTemplate.update(
                    "DELETE FROM compliance.change_diff_runs WHERE rule_id LIKE 'ITEST_%'");
            jdbcTemplate.update(
                    "DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'ITEST_%'");
            jdbcTemplate.update(
                    "DELETE FROM compliance.rules WHERE rule_id LIKE 'ITEST_%'");
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void testZeroRedeployRuleActivation_BitemporalTimeTravel_AndFailClosedHumanGate() {
        String appJson = """
                {
                  "op": "EXCEPTION_GUARD",
                  "nodeId": "mh-app",
                  "applicableCondition": {
                    "op": "IN_SET",
                    "nodeId": "state-mh",
                    "fieldPath": "target_state",
                    "allowedValues": ["MH"],
                    "negate": false
                  },
                  "unlessException": {
                    "op": "IN_SET",
                    "nodeId": "rbi-exempt",
                    "fieldPath": "company_type",
                    "allowedValues": ["RBI_NBFC"],
                    "negate": false
                  },
                  "effectOnException": "NOT_APPLICABLE_EXEMPT",
                  "complianceCondition": {
                    "op": "IN_SET",
                    "nodeId": "state-lender",
                    "fieldPath": "company_type",
                    "allowedValues": ["STATE_LENDER"],
                    "negate": false
                  }
                }
                """;
        String v1RuleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "cap-24",
                  "leftFieldPath": "interest_rate_pct",
                  "operator": "LTE",
                  "rightLiteral": 24.0
                }
                """;

        // 1. Draft goes to REVIEW_PENDING (never auto-activated)
        RuleVersionRecord v1Draft = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                "ITEST_MH_MLA_CAP",
                "Govt of Maharashtra",
                "MH",
                "STATE_MONEY_LENDING",
                "Maharashtra Money-Lending Rate Ceiling",
                "MH_MLA_2014 Sec 31",
                LocalDate.of(2026, 1, 1),
                null,
                "ORIGINAL",
                null,
                "Maximum interest rate shall not exceed 24% per annum.",
                appJson,
                v1RuleJson,
                "[]",
                "{\"schemaValidRate\":1.0}"
        ));
        assertEquals("REVIEW_PENDING", v1Draft.status());

        // Cannot skip directly from REVIEW_PENDING to ACTIVE
        assertThrows(IllegalStateException.class, () ->
                lifecycleService.activateVersion(v1Draft.ruleVersionId(), "reviewer-1", "skip"));

        // Before approval/activation, case evaluation must not include ITEST_MH_MLA_CAP
        List<RuleEvaluationResult> beforeActivation = lifecycleService.evaluateAsOf(new EvaluationContext(
                "L-1", "STATE_LENDER", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of("interest_rate_pct", 21.0)
        ));
        assertTrue(beforeActivation.stream().noneMatch(r -> "ITEST_MH_MLA_CAP".equals(r.ruleId())));

        // 2. Approve and activate v1 -> executes immediately without redeploy
        RuleVersionRecord v1Approved = lifecycleService.approveVersion(
                v1Draft.ruleVersionId(), "compliance-officer-1", "Verified against Gazette");
        assertEquals("APPROVED", v1Approved.status());

        RuleVersionRecord v1Active = lifecycleService.activateVersion(
                v1Draft.ruleVersionId(), "compliance-officer-1", "Activated for production");
        assertEquals("ACTIVE", v1Active.status());

        // TEST-103 multi-jurisdiction check via live PG-loaded RuleNodes:
        // STATE_LENDER at 21% passes under v1 (cap 24%)
        RuleEvaluationResult lender21 = findResult(
                lifecycleService.evaluateAsOf(new EvaluationContext(
                        "L-1", "STATE_LENDER", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                        Map.of("interest_rate_pct", 21.0)
                )),
                "ITEST_MH_MLA_CAP"
        );
        assertTrue(lender21.applicability().applicable());
        assertEquals(Verdict.PASS, lender21.trace().verdict());

        // RBI_NBFC in MH -> NOT_APPLICABLE_EXEMPT
        RuleEvaluationResult nbfc = findResult(
                lifecycleService.evaluateAsOf(new EvaluationContext(
                        "NBFC-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                        Map.of("interest_rate_pct", 29.0)
                )),
                "ITEST_MH_MLA_CAP"
        );
        assertFalse(nbfc.applicability().applicable());
        assertEquals(Verdict.NOT_APPLICABLE_EXEMPT, nbfc.applicability().status());

        // STATE_LENDER evaluated in KA -> NOT_APPLICABLE_OUT_OF_SCOPE
        RuleEvaluationResult ka = findResult(
                lifecycleService.evaluateAsOf(new EvaluationContext(
                        "L-1", "STATE_LENDER", List.of("KA"), "KA", LocalDate.of(2026, 4, 1),
                        Map.of("interest_rate_pct", 21.0)
                )),
                "ITEST_MH_MLA_CAP"
        );
        assertFalse(ka.applicability().applicable());
        assertEquals(Verdict.NOT_APPLICABLE_OUT_OF_SCOPE, ka.applicability().status());

        // 3. Zero-redeploy amendment: tighten cap from 24% to 18% effective 2026-06-01
        String v2RuleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "cap-18",
                  "leftFieldPath": "interest_rate_pct",
                  "operator": "LTE",
                  "rightLiteral": 18.0
                }
                """;
        RuleVersionRecord v2Draft = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                "ITEST_MH_MLA_CAP",
                "Govt of Maharashtra",
                "MH",
                "STATE_MONEY_LENDING",
                "Maharashtra Money-Lending Rate Ceiling",
                "MH_MLA_2014 Sec 31 (Amended)",
                LocalDate.of(2026, 6, 1),
                null,
                "SUBSTITUTION",
                v1Active.ruleVersionId(),
                "Maximum interest rate reduced to 18% effective 2026-06-01.",
                appJson,
                v2RuleJson,
                "[]",
                "{\"schemaValidRate\":1.0}"
        ));
        lifecycleService.approveVersion(v2Draft.ruleVersionId(), "compliance-officer-2", "Tightened to 18%");
        RuleVersionRecord v2Active = lifecycleService.activateVersion(
                v2Draft.ruleVersionId(), "compliance-officer-2", "Live cutover 2026-06-01");
        assertEquals("ACTIVE", v2Active.status());
        assertEquals(2, v2Active.versionNum());

        // Bitemporal time-travel check: 21% still PASSES as-of 2026-05-15 (v1) and FAILS as-of 2026-06-15 (v2)!
        RuleEvaluationResult historical = findResult(
                lifecycleService.evaluateAsOf(new EvaluationContext(
                        "L-1", "STATE_LENDER", List.of("MH"), "MH", LocalDate.of(2026, 5, 15),
                        Map.of("interest_rate_pct", 21.0)
                )),
                "ITEST_MH_MLA_CAP"
        );
        assertEquals(1, historical.versionNum());
        assertEquals(Verdict.PASS, historical.trace().verdict());

        RuleEvaluationResult postCutover = findResult(
                lifecycleService.evaluateAsOf(new EvaluationContext(
                        "L-1", "STATE_LENDER", List.of("MH"), "MH", LocalDate.of(2026, 6, 15),
                        Map.of("interest_rate_pct", 21.0)
                )),
                "ITEST_MH_MLA_CAP"
        );
        assertEquals(2, postCutover.versionNum());
        assertEquals(Verdict.FAIL, postCutover.trace().verdict());
    }

    @Test
    void testExcludeUsingGistRejectsOverlappingActiveRuleWithoutSuperseding() {
        String simpleAst = """
                {"op":"PRESENT","nodeId":"p1","fieldPath":"kfs_delivered"}
                """;
        RuleVersionRecord r1 = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                "ITEST_GIST_OVERLAP", "RBI", "IN_FEDERAL", "RBI_RETAIL_LENDING", "KFS Rule",
                "Para 4", LocalDate.of(2026, 1, 1), null, "ORIGINAL", null, "Src 1",
                simpleAst, simpleAst, "[]", "{}"
        ));
        lifecycleService.approveVersion(r1.ruleVersionId(), "officer", "ok");
        lifecycleService.activateVersion(r1.ruleVersionId(), "officer", "active");

        RuleVersionRecord r2 = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                "ITEST_GIST_OVERLAP", "RBI", "IN_FEDERAL", "RBI_RETAIL_LENDING", "KFS Rule",
                "Para 4", LocalDate.of(2026, 3, 1), null, "INSERTION", null, "Src 2",
                simpleAst, simpleAst, "[]", "{}"
        ));
        lifecycleService.approveVersion(r2.ruleVersionId(), "officer", "ok");

        assertThrows(DataAccessException.class, () ->
                lifecycleService.activateVersion(r2.ruleVersionId(), "officer", "overlap must fail"));
    }

    @Test
    void testAuditEventsWormTriggerForbidsUpdateAndDelete() {
        String chain = "itest-chain-" + UUID.randomUUID();
        String hash = (UUID.randomUUID().toString() + UUID.randomUUID().toString()).replace("-", "");
        String zeroPrev = "0".repeat(64);
        UUID eventId = jdbcTemplate.queryForObject("""
                INSERT INTO audit.audit_events (
                    chain_id, event_type, canonical_jcs_json, prev_hash, entry_hash
                ) VALUES (?, 'RULE_TEST', '{}', ?, ?)
                RETURNING event_id
                """, UUID.class, chain, zeroPrev, hash);

        assertNotEquals(null, eventId);
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE audit.audit_events SET event_type = 'TAMPERED' WHERE event_id = ?", eventId));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("DELETE FROM audit.audit_events WHERE event_id = ?", eventId));
    }

    private static RuleEvaluationResult findResult(List<RuleEvaluationResult> list, String ruleId) {
        return list.stream()
                .filter(r -> ruleId.equals(r.ruleId()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Expected rule result for " + ruleId));
    }
}
