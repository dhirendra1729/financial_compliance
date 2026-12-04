package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.Verdict;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

class RulePackYamlValidationTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final ObjectReader strictReader = objectMapper.readerFor(RuleNode.class)
            .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    private final RuleEvaluator evaluator = new RuleEvaluator(new CelLeafEvaluator(), 32, true);
    private final RuleApplicabilityEvaluator appEvaluator = new RuleApplicabilityEvaluator(evaluator);

    @SuppressWarnings("unchecked")
    @Test
    void testAllRulePackYamlsDeserializeStrictlyAndEnforcePrepaymentAndRateCaps() throws Exception {
        List<Path> packs = List.of(
                Path.of("../../rule-packs/central/rbi_kfs_2025.yaml"),
                Path.of("../../rule-packs/states/mh_mla_2014.yaml"),
                Path.of("../../rule-packs/states/mh_shops_2017.yaml")
        );
        Yaml yaml = new Yaml();
        int totalRules = 0;

        for (Path packPath : packs) {
            assertTrue(Files.exists(packPath), "Missing pack: " + packPath);
            Map<String, Object> pack;
            try (InputStream in = Files.newInputStream(packPath)) {
                pack = yaml.load(in);
            }
            List<Map<String, Object>> rules = (List<Map<String, Object>>) pack.get("rules");
            for (Map<String, Object> r : rules) {
                totalRules++;
                RuleNode app = strictReader.readValue(objectMapper.writeValueAsString(r.get("applicabilityAst")));
                RuleNode rule = strictReader.readValue(objectMapper.writeValueAsString(r.get("ruleAst")));

                if ("KFS-RULE-02".equals(r.get("ruleId"))) {
                    // Para 34(8)-(9) prepayment penalty > 0 must FAIL even if no extra fees
                    var trace = evaluator.evaluate(rule, new EvaluationContext(
                            "NBFC-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                            Map.of(
                                    "sanction_fees_set", List.of("processing"),
                                    "kfs_fees_set", List.of("processing"),
                                    "explicit_borrower_consent", true,
                                    "prepayment_penalty_pct", 2.0
                            )
                    ));
                    assertEquals(Verdict.FAIL, trace.verdict());
                }

                if ("MH_MLA_2014_S2_14_S31".equals(r.get("ruleId"))) {
                    var nbfcApp = appEvaluator.checkApplicability(app, new EvaluationContext(
                            "NBFC-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), Map.of()
                    ));
                    assertEquals(Verdict.NOT_APPLICABLE_EXEMPT, nbfcApp.status());
                }
            }
        }
        assertEquals(7, totalRules);
    }
}

