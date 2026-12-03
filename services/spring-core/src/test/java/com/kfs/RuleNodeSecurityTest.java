package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

class RuleNodeSecurityTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final ObjectReader strictReader = objectMapper.readerFor(RuleNode.class)
            .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    private final RuleEvaluator ruleEvaluator = new RuleEvaluator(new CelLeafEvaluator(), 32, true);

    @Test
    void testUnlistedOpRejectedByClosedJacksonSubTypes() {
        String maliciousJson = """
                {
                  "op": "SPEL_EXEC",
                  "nodeId": "pwn",
                  "expression": "T(java.lang.Runtime).getRuntime().exec('id')"
                }
                """;
        assertThrows(Exception.class, () -> strictReader.readValue(maliciousJson));
    }

    @Test
    void testJacksonPolymorphicClassGadgetRejected() {
        String gadgetJson = """
                {
                  "@class": "javax.naming.InitialContext",
                  "op": "ALL_OF",
                  "nodeId": "gadget",
                  "children": []
                }
                """;
        assertThrows(Exception.class, () -> strictReader.readValue(gadgetJson));
    }

    @Test
    void testDepthBombRejectedBeyondMaxDepth32() {
        RuleNode node = new RuleNode.PresenceCheck("leaf", "sanctioned_amount");
        for (int i = 0; i < 35; i++) {
            node = new RuleNode.Not("not-" + i, node);
        }
        RuleNode deepRoot = node;
        EvaluationContext ctx = new EvaluationContext(
                "C1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of("sanctioned_amount", 1000)
        );
        assertThrows(IllegalArgumentException.class, () -> ruleEvaluator.evaluate(deepRoot, ctx));
    }

    @Test
    void testExtremeBigDecimalPrecisionRejectedSafely() {
        String cmpJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "scale-bomb",
                  "leftFieldPath": "amount",
                  "operator": "GT",
                  "rightLiteral": 1
                }
                """;
        RuleNode node = objectMapper.readValue(cmpJson, RuleNode.class);
        EvaluationContext ctx = new EvaluationContext(
                "C1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of("amount", "1e1000000")
        );
        assertThrows(IllegalArgumentException.class, () -> ruleEvaluator.evaluate(node, ctx));
    }

    @Test
    void testMaliciousCelMethodCallReturnsIndeterminateInsteadOfRce() {
        RuleNode cel = new RuleNode.CelLeaf(
                "bad-cel",
                "facts.getClass().forName('java.lang.Runtime').getRuntime().exec('id')"
        );
        EvaluationContext ctx = new EvaluationContext(
                "C1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of("x", 1)
        );
        TraceNode trace = ruleEvaluator.evaluate(cel, ctx);
        assertEquals(Verdict.INDETERMINATE, trace.verdict());
    }
}
