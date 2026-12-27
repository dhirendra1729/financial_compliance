package com.kfs.packs;

import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

/**
 * Deterministic golden-fixture verifier for signed .kfs-pack manifests (Phase 1f / BC3).
 * Executes every fixture against strict RuleNode ASTs and Draft 2020-12 FactSchemas.
 */
@Component
public class PackFixtureVerifier {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};
    private static final TypeReference<List<String>> LIST_STRING_TYPE = new TypeReference<>() {};

    public record FixtureContext(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            String countryCode,
            String subdivisionCode,
            String regulatorCode,
            String entityTier,
            String currencyCode,
            String sponsorOrgId
    ) {}

    public record GoldenFixture(
            String fixtureId,
            String targetRuleId,
            FixtureContext context,
            Map<String, Object> facts,
            String expectedVerdict,
            Boolean validateSchema
    ) {}

    public record FixtureFailure(
            String fixtureId,
            String targetRuleId,
            String expectedVerdict,
            String actualVerdict,
            String detail
    ) {}

    public record FixtureVerificationReport(
            int totalFixtures,
            int passedFixtures,
            int failedFixtures,
            double passRate,
            List<FixtureFailure> failures
    ) {
        public boolean allPassed() {
            return totalFixtures > 0 && failedFixtures == 0;
        }
    }

    private final RuleEvaluator ruleEvaluator;
    private final RuleApplicabilityEvaluator applicabilityEvaluator;
    private final FactSchemaValidator factSchemaValidator;
    private final ObjectMapper objectMapper;
    private final ObjectReader strictAstReader;

    public PackFixtureVerifier(
            RuleEvaluator ruleEvaluator,
            RuleApplicabilityEvaluator applicabilityEvaluator,
            FactSchemaValidator factSchemaValidator,
            ObjectMapper objectMapper
    ) {
        this.ruleEvaluator = ruleEvaluator;
        this.applicabilityEvaluator = applicabilityEvaluator;
        this.factSchemaValidator = factSchemaValidator;
        this.objectMapper = objectMapper;
        this.strictAstReader = objectMapper.readerFor(RuleNode.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    }

    public FixtureVerificationReport verify(
            String manifestJson,
            String factSchemaJson,
            String factSchemaSha256,
            List<GoldenFixture> fixtures
    ) {
        if (fixtures == null || fixtures.isEmpty()) {
            return new FixtureVerificationReport(0, 0, 0, 0.0, List.of());
        }
        JsonNode manifest;
        try {
            manifest = objectMapper.readTree(manifestJson);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid manifest JSON");
        }
        JsonNode rulesArray = manifest.get("rules");
        if (rulesArray == null || !rulesArray.isArray()) {
            throw new IllegalArgumentException("Manifest 'rules' array is required");
        }

        Map<String, RulePair> ruleMap = new LinkedHashMap<>();
        for (JsonNode r : rulesArray) {
            String ruleId = r.path("rule_id").asText("");
            if (ruleId.isBlank()) {
                throw new IllegalArgumentException("Manifest rule missing rule_id");
            }
            RuleNode appAst = strictAstReader.readValue(objectMapper.writeValueAsString(r.get("applicability_ast")));
            RuleNode ruleAst = strictAstReader.readValue(objectMapper.writeValueAsString(r.get("rule_ast")));
            ruleMap.put(ruleId, new RulePair(appAst, ruleAst));
        }

        int passed = 0;
        List<FixtureFailure> failures = new ArrayList<>();

        for (GoldenFixture fixture : fixtures) {
            String fid = fixture.fixtureId() != null ? fixture.fixtureId() : "unnamed";
            String rid = fixture.targetRuleId();
            String expected = fixture.expectedVerdict() != null ? fixture.expectedVerdict().trim().toUpperCase() : "";

            RulePair pair = ruleMap.get(rid);
            if (pair == null) {
                failures.add(new FixtureFailure(fid, rid, expected, "MISSING_RULE", "Target rule not found in manifest"));
                continue;
            }
            if (fixture.context() == null) {
                failures.add(new FixtureFailure(fid, rid, expected, "INVALID_FIXTURE", "Fixture context is null"));
                continue;
            }
            Map<String, Object> facts = fixture.facts() != null ? fixture.facts() : Map.of();

            boolean checkSchema = fixture.validateSchema() != null
                    ? fixture.validateSchema()
                    : ("PASS".equals(expected) || "FAIL".equals(expected));
            if (checkSchema && factSchemaJson != null && !factSchemaJson.isBlank()) {
                List<String> errors = factSchemaValidator.validatePayload(factSchemaJson, factSchemaSha256, facts);
                if (!errors.isEmpty()) {
                    failures.add(new FixtureFailure(fid, rid, expected, "SCHEMA_ERROR", String.join("; ", errors)));
                    continue;
                }
            }

            FixtureContext fc = fixture.context();
            EvaluationContext ctx = new EvaluationContext(
                    fc.companyId(),
                    fc.companyType(),
                    fc.operatingStates() != null ? fc.operatingStates() : List.of(),
                    fc.targetState(),
                    fc.asOfDate() != null ? fc.asOfDate() : LocalDate.of(2026, 6, 1),
                    facts,
                    fc.countryCode(),
                    fc.subdivisionCode(),
                    fc.regulatorCode(),
                    fc.entityTier(),
                    fc.currencyCode(),
                    fc.sponsorOrgId()
            );

            ApplicabilityDecision app = applicabilityEvaluator.checkApplicability(pair.applicabilityAst(), ctx);
            Verdict actual;
            String detail;
            if (!app.applicable()) {
                actual = app.status();
                detail = app.trace() != null ? app.trace().detail() : "Not applicable";
            } else {
                TraceNode trace = ruleEvaluator.evaluate(pair.ruleAst(), ctx);
                actual = trace.verdict();
                detail = trace.detail();
            }

            if (actual.name().equalsIgnoreCase(expected)) {
                passed++;
            } else {
                failures.add(new FixtureFailure(fid, rid, expected, actual.name(), detail));
            }
        }

        int total = fixtures.size();
        int failed = failures.size();
        double passRate = total == 0 ? 0.0 : ((double) passed) / total;
        return new FixtureVerificationReport(total, passed, failed, passRate, List.copyOf(failures));
    }

    public List<GoldenFixture> parseFixturesJson(String rawFixturesJson) {
        JsonNode root;
        try {
            root = objectMapper.readTree(rawFixturesJson);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid fixtures JSON");
        }
        JsonNode arr = root.isArray() ? root : root.get("fixtures");
        if (arr == null || !arr.isArray()) {
            throw new IllegalArgumentException("Fixtures JSON must be an array or object containing 'fixtures' array");
        }
        List<GoldenFixture> out = new ArrayList<>(arr.size());
        for (JsonNode item : arr) {
            JsonNode ctxNode = item.path("context");
            List<String> opStates = ctxNode.has("operating_states") && ctxNode.get("operating_states").isArray()
                    ? objectMapper.readValue(objectMapper.writeValueAsString(ctxNode.get("operating_states")), LIST_STRING_TYPE)
                    : List.of();
            String asOfRaw = textOrNull(ctxNode, "as_of_date");
            FixtureContext fc = new FixtureContext(
                    textOrNull(ctxNode, "company_id"),
                    textOrNull(ctxNode, "company_type"),
                    opStates,
                    textOrNull(ctxNode, "target_state"),
                    asOfRaw != null ? LocalDate.parse(asOfRaw) : null,
                    textOrNull(ctxNode, "country_code"),
                    textOrNull(ctxNode, "subdivision_code"),
                    textOrNull(ctxNode, "regulator_code"),
                    textOrNull(ctxNode, "entity_tier"),
                    textOrNull(ctxNode, "currency_code"),
                    textOrNull(ctxNode, "sponsor_org_id")
            );
            Map<String, Object> facts = item.has("facts") && item.get("facts").isObject()
                    ? objectMapper.readValue(objectMapper.writeValueAsString(item.get("facts")), MAP_TYPE)
                    : Map.of();
            Boolean valSchema = item.has("validate_schema") && item.get("validate_schema").isBoolean()
                    ? item.get("validate_schema").asBoolean()
                    : null;
            out.add(new GoldenFixture(
                    textOrNull(item, "fixture_id"),
                    textOrNull(item, "target_rule_id"),
                    fc,
                    facts,
                    textOrNull(item, "expected_verdict"),
                    valSchema
            ));
        }
        return out;
    }

    private static String textOrNull(JsonNode node, String field) {
        JsonNode child = node.get(field);
        if (child == null || child.isNull() || !child.isTextual()) {
            return null;
        }
        String t = child.asText().trim();
        return t.isEmpty() ? null : t;
    }

    private record RulePair(RuleNode applicabilityAst, RuleNode ruleAst) {}
}
