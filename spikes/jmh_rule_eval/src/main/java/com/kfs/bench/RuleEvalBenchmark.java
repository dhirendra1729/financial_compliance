package com.kfs.bench;

import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.openjdk.jmh.annotations.Benchmark;
import org.openjdk.jmh.annotations.BenchmarkMode;
import org.openjdk.jmh.annotations.Fork;
import org.openjdk.jmh.annotations.Measurement;
import org.openjdk.jmh.annotations.Mode;
import org.openjdk.jmh.annotations.OutputTimeUnit;
import org.openjdk.jmh.annotations.Scope;
import org.openjdk.jmh.annotations.Setup;
import org.openjdk.jmh.annotations.State;
import org.openjdk.jmh.annotations.Warmup;
import tools.jackson.databind.ObjectMapper;

@State(Scope.Benchmark)
@BenchmarkMode(Mode.Throughput)
@OutputTimeUnit(TimeUnit.SECONDS)
@Warmup(iterations = 2, time = 1)
@Measurement(iterations = 3, time = 1)
@Fork(value = 1, jvmArgsAppend = {"-Xms256m", "-Xmx512m"})
public class RuleEvalBenchmark {

    private RuleEvaluator ruleEvaluator;
    private CelLeafEvaluator celLeafEvaluator;
    private RuleNode astOnlyRule;
    private RuleNode fullKfsRule;
    private EvaluationContext context;
    private String celExpression;

    @Setup
    public void setup() {
        ObjectMapper objectMapper = new ObjectMapper();
        this.celLeafEvaluator = new CelLeafEvaluator();
        this.ruleEvaluator = new RuleEvaluator(celLeafEvaluator, 32, true);

        String astOnlyJson = """
                {
                  "op": "ALL_OF",
                  "nodeId": "ast-only-root",
                  "children": [
                    {
                      "op": "IN_SET",
                      "nodeId": "jurisdiction",
                      "fieldPath": "target_state",
                      "allowedValues": ["MH", "KA"],
                      "negate": false
                    },
                    {
                      "op": "DECIMAL_CMP",
                      "nodeId": "cooling-off-min",
                      "leftFieldPath": "cooling_off_days",
                      "operator": "GTE",
                      "rightLiteral": 3
                    },
                    {
                      "op": "SET_DIFF_EMPTY",
                      "nodeId": "fee-disclosure",
                      "sourceSetField": "sanction_fees_set",
                      "baselineSetField": "kfs_fees_set",
                      "explicitConsentField": "explicit_borrower_consent"
                    }
                  ]
                }
                """;
        String fullKfsJson = """
                {
                  "op": "ALL_OF",
                  "nodeId": "full-kfs-root",
                  "children": [
                    {
                      "op": "APR_IRR_CHECK",
                      "nodeId": "apr-check",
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
                      "nodeId": "fee-disclosure",
                      "sourceSetField": "sanction_fees_set",
                      "baselineSetField": "kfs_fees_set",
                      "explicitConsentField": "explicit_borrower_consent"
                    },
                    {
                      "op": "CEL_LEAF",
                      "nodeId": "cel-cooling-off",
                      "expression": "has(facts.cooling_off_days) && double(facts.cooling_off_days) >= 3.0"
                    }
                  ]
                }
                """;

        this.astOnlyRule = objectMapper.readValue(astOnlyJson, RuleNode.class);
        this.fullKfsRule = objectMapper.readValue(fullKfsJson, RuleNode.class);
        this.celExpression = "target_state in ['MH', 'KA'] && has(facts.cooling_off_days) && double(facts.cooling_off_days) >= 3.0";

        this.context = new EvaluationContext(
                "RE-BENCH-1",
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
    }

    @Benchmark
    public TraceNode evalRuleNodeAstOnly() {
        return ruleEvaluator.evaluate(astOnlyRule, context);
    }

    @Benchmark
    public TraceNode evalRuleNodeWithAprIrrAndCelLeaf() {
        return ruleEvaluator.evaluate(fullKfsRule, context);
    }

    @Benchmark
    public boolean evalPureCelExpression() throws Exception {
        return celLeafEvaluator.evaluate(celExpression, context);
    }
}
