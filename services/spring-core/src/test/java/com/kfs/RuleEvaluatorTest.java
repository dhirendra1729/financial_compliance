package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.engine.math.AprCalculator;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class RuleEvaluatorTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final CelLeafEvaluator celLeafEvaluator = new CelLeafEvaluator();
    private final RuleEvaluator ruleEvaluator = new RuleEvaluator(celLeafEvaluator, 32, true);
    private final RuleApplicabilityEvaluator applicabilityEvaluator =
            new RuleApplicabilityEvaluator(ruleEvaluator);

    @Test
    void testRbiKfsAnnexB_AprIrr1707PercentAndDisclosuresPass() {
        BigDecimal apr = AprCalculator.computeMonthlyIrrAprPercent(
                new BigDecimal("20000"),
                new BigDecimal("400"),
                BigDecimal.ZERO,
                new BigDecimal("970"),
                24
        );
        assertEquals(new BigDecimal("17.10"), apr);

        String ruleJson = """
                {
                  "op": "ALL_OF",
                  "nodeId": "rbi-kfs-root",
                  "children": [
                    {
                      "op": "APR_IRR_CHECK",
                      "nodeId": "kfs-apr",
                      "sanctionedAmountField": "sanctioned_amount",
                      "feesToReField": "fees_to_re",
                      "feesThirdPartyViaReField": "fees_third_party_via_re",
                      "epiAmountField": "epi_amount",
                      "tenureMonthsField": "tenure_months",
                      "statedAprField": "stated_apr_pct",
                      "tolerancePercent": 0.10
                    },
                    {
                      "op": "SET_DIFF_EMPTY",
                      "nodeId": "kfs-charges-no-surprise",
                      "sourceSetField": "sanction_fees_set",
                      "baselineSetField": "kfs_fees_set",
                      "explicitConsentField": "explicit_borrower_consent"
                    },
                    {
                      "op": "CEL_LEAF",
                      "nodeId": "kfs-cooling-off",
                      "expression": "has(facts.cooling_off_days) && double(facts.cooling_off_days) >= 3.0"
                    }
                  ]
                }
                """;

        RuleNode ast = objectMapper.readValue(ruleJson, RuleNode.class);
        EvaluationContext ctx = new EvaluationContext(
                "RE-001",
                "RBI_NBFC",
                List.of("MH", "KA"),
                "MH",
                LocalDate.of(2026, 4, 1),
                Map.of(
                        "sanctioned_amount", 20000,
                        "fees_to_re", 400,
                        "fees_third_party_via_re", 0,
                        "epi_amount", 970,
                        "tenure_months", 24,
                        "stated_apr_pct", 17.10,
                        "sanction_fees_set", List.of("processing_fee"),
                        "kfs_fees_set", List.of("processing_fee"),
                        "explicit_borrower_consent", true,
                        "cooling_off_days", 5
                )
        );

        TraceNode trace = ruleEvaluator.evaluate(ast, ctx);
        assertEquals(Verdict.PASS, trace.verdict());
    }

    @Test
    void testMissingEvidenceNeverReturnsPassOrFail_ReturnsIndeterminateWithMissingFields() {
        String ruleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "check-apr-max",
                  "leftFieldPath": "stated_apr_pct",
                  "operator": "LTE",
                  "rightLiteral": 24.0
                }
                """;
        RuleNode ast = objectMapper.readValue(ruleJson, RuleNode.class);
        EvaluationContext ctx = new EvaluationContext(
                "RE-002", "STATE_LENDER", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), Map.of()
        );

        TraceNode trace = ruleEvaluator.evaluate(ast, ctx);
        assertEquals(Verdict.INDETERMINATE, trace.verdict());
        assertTrue(trace.missingFields().contains("stated_apr_pct"));
    }

    @Test
    void testMhMla2014Applicability_RbiNbfcExempt_StateLenderInScope_KarnatakaOutOfScope() {
        String applicabilityJson = """
                {
                  "op": "EXCEPTION_GUARD",
                  "nodeId": "mh-mla-scope",
                  "applicableCondition": {
                    "op": "IN_SET",
                    "nodeId": "mh-state-check",
                    "fieldPath": "target_state",
                    "allowedValues": ["MH"],
                    "negate": false
                  },
                  "unlessException": {
                    "op": "IN_SET",
                    "nodeId": "rbi-nbfc-carveout",
                    "fieldPath": "company_type",
                    "allowedValues": ["RBI_NBFC", "RBI_SCHEDULED_BANK"],
                    "negate": false
                  },
                  "effectOnException": "NOT_APPLICABLE_EXEMPT",
                  "complianceCondition": {
                    "op": "IN_SET",
                    "nodeId": "non-bank-lender",
                    "fieldPath": "company_type",
                    "allowedValues": ["STATE_LENDER", "PROPRIETORSHIP_LENDER", "MICROFINANCE_NGO"],
                    "negate": false
                  }
                }
                """;
        RuleNode appAst = objectMapper.readValue(applicabilityJson, RuleNode.class);

        // 1. RBI_NBFC operating in MH -> EXEMPT (NOT_APPLICABLE_EXEMPT)
        ApplicabilityDecision nbfcDecision = applicabilityEvaluator.checkApplicability(
                appAst,
                new EvaluationContext("RE-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), Map.of())
        );
        assertFalse(nbfcDecision.applicable());
        assertEquals(Verdict.NOT_APPLICABLE_EXEMPT, nbfcDecision.status());

        // 2. STATE_LENDER operating in MH -> APPLICABLE (PASS)
        ApplicabilityDecision lenderDecision = applicabilityEvaluator.checkApplicability(
                appAst,
                new EvaluationContext("SL-1", "STATE_LENDER", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), Map.of())
        );
        assertTrue(lenderDecision.applicable());
        assertEquals(Verdict.PASS, lenderDecision.status());

        // 3. STATE_LENDER evaluated for KA -> NOT_APPLICABLE_OUT_OF_SCOPE
        ApplicabilityDecision kaDecision = applicabilityEvaluator.checkApplicability(
                appAst,
                new EvaluationContext("SL-1", "STATE_LENDER", List.of("KA"), "KA", LocalDate.of(2026, 4, 1), Map.of())
        );
        assertFalse(kaDecision.applicable());
        assertEquals(Verdict.NOT_APPLICABLE_OUT_OF_SCOPE, kaDecision.status());
    }

    @Test
    void testDateWithinDaysPassAndFail() {
        String dateRuleJson = """
                {
                  "op": "DATE_WITHIN_DAYS",
                  "nodeId": "register-within-30d",
                  "laterFieldPath": "application_date",
                  "earlierFieldPath": "branch_opening_date",
                  "minDays": 0,
                  "maxDays": 30
                }
                """;
        RuleNode ast = objectMapper.readValue(dateRuleJson, RuleNode.class);

        TraceNode passTrace = ruleEvaluator.evaluate(ast, new EvaluationContext(
                "C1", "COMMERCIAL_ESTABLISHMENT", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of("branch_opening_date", "2026-03-01", "application_date", "2026-03-20")
        ));
        assertEquals(Verdict.PASS, passTrace.verdict());

        TraceNode failTrace = ruleEvaluator.evaluate(ast, new EvaluationContext(
                "C1", "COMMERCIAL_ESTABLISHMENT", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of("branch_opening_date", "2026-01-01", "application_date", "2026-03-20")
        ));
        assertEquals(Verdict.FAIL, failTrace.verdict());
    }
}
