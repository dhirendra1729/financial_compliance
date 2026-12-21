package com.kfs.demo;

import com.kfs.client.PythonLlmClient;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.security.KfsSecurityContext;
import com.kfs.settings.LlmSettingsVaultService;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Ephemeral read-only Interactive Rule & Condition Demo sandbox.
 * Strictly avoids persisting rules or audit events, forbids CEL_LEAF expressions,
 * never reads tenant DB data for unauthenticated callers,
 * and evaluates parsed or structured ASTs with the exact production RuleEvaluator.
 */
@Service
public class DemoSandboxService {

    private static final int MAX_AST_DEPTH = 16;
    private static final int MAX_AST_NODES = 100;
    private static final int MAX_PLAIN_RULE_CHARS = 2000;
    private static final int MAX_SCENARIO_CHARS = 4000;

    public enum DemoInputMode {
        PLAIN_ENGLISH,
        STRUCTURED
    }

    public record DemoPreset(
            String presetId,
            String title,
            String category,
            String plainRuleText,
            String plainScenarioText,
            Map<String, Object> ruleAst,
            Map<String, Object> facts,
            String expectedSummary
    ) {}

    public record DemoEvaluationRequest(
            DemoInputMode inputMode,
            String plainRuleText,
            String plainScenarioText,
            Map<String, Object> ruleAst,
            Map<String, Object> facts,
            String companyType
    ) {}

    public record DemoEvaluationResponse(
            boolean supported,
            String unsupportedReason,
            String verdict,
            String reasoningSummary,
            String backTranslation,
            Map<String, Object> ruleAst,
            Map<String, Object> evaluatedFacts,
            List<RuleTraceExplainer.FailingClauseDiagnostic> failingClauses,
            List<String> missingFields,
            TraceNode trace,
            String activeLlmMode,
            String modelUsed
    ) {}

    private final RuleEvaluator ruleEvaluator;
    private final ObjectMapper objectMapper;
    private final ObjectProvider<PythonLlmClient> pythonLlmClientProvider;
    private final ObjectProvider<LlmSettingsVaultService> vaultServiceProvider;

    public DemoSandboxService(
            RuleEvaluator ruleEvaluator,
            ObjectMapper objectMapper,
            ObjectProvider<PythonLlmClient> pythonLlmClientProvider,
            ObjectProvider<LlmSettingsVaultService> vaultServiceProvider
    ) {
        this.ruleEvaluator = ruleEvaluator;
        this.objectMapper = objectMapper;
        this.pythonLlmClientProvider = pythonLlmClientProvider;
        this.vaultServiceProvider = vaultServiceProvider;
    }

    public List<DemoPreset> getPresets() {
        return List.of(
                new DemoPreset(
                        "kfs-apr-cap",
                        "RBI KFS Interest & Processing Fee Cap",
                        "Fair Practice",
                        "Annual interest rate must not exceed 24%, processing fee must be at most 2%, and KFS disclosure status must be DELIVERED.",
                        "Microfinance term loan with annual_interest_rate_pct = 26.5, processing_fee_pct = 1.5, and kfs_status = DELIVERED.",
                        Map.of(
                                "op", "ALL_OF",
                                "nodeId", "root",
                                "children", List.of(
                                        Map.of("op", "DECIMAL_CMP", "nodeId", "c1", "leftFieldPath", "annual_interest_rate_pct", "operator", "LTE", "rightLiteral", 24),
                                        Map.of("op", "DECIMAL_CMP", "nodeId", "c2", "leftFieldPath", "processing_fee_pct", "operator", "LTE", "rightLiteral", 2),
                                        Map.of("op", "IN_SET", "nodeId", "c3", "fieldPath", "kfs_status", "allowedValues", List.of("DELIVERED"), "negate", false)
                                )
                        ),
                        new LinkedHashMap<>(Map.of(
                                "annual_interest_rate_pct", 26.5,
                                "processing_fee_pct", 1.5,
                                "kfs_status", "DELIVERED"
                        )),
                        "Fails clause c1 (26.5 > 24) while c2 and c3 pass."
                ),
                new DemoPreset(
                        "penal-charges-guard",
                        "RBI Penal Charges & Undisclosed Fee Guard",
                        "Fee Governance",
                        "Penal capitalization is prohibited, and all billed fees must match fees disclosed in the KFS unless explicit borrower consent is recorded.",
                        "penal_charges_capitalized is false, kfs_disclosed_fees = [processing_fee, stamp_duty], billed_fees = [processing_fee, stamp_duty, bounce_surcharge], explicit_fee_consent = false.",
                        Map.of(
                                "op", "ALL_OF",
                                "nodeId", "root",
                                "children", List.of(
                                        Map.of("op", "IN_SET", "nodeId", "p1", "fieldPath", "penal_charges_capitalized", "allowedValues", List.of("false", "NO"), "negate", false),
                                        Map.of("op", "SET_DIFF_EMPTY", "nodeId", "p2", "sourceSetField", "billed_fees", "baselineSetField", "kfs_disclosed_fees", "explicitConsentField", "explicit_fee_consent")
                                )
                        ),
                        new LinkedHashMap<>(Map.of(
                                "penal_charges_capitalized", "false",
                                "kfs_disclosed_fees", List.of("processing_fee", "stamp_duty"),
                                "billed_fees", List.of("processing_fee", "stamp_duty", "bounce_surcharge"),
                                "explicit_fee_consent", false
                        )),
                        "Flags 'bounce_surcharge' as an undisclosed billed fee without explicit consent."
                ),
                new DemoPreset(
                        "cooling-off-window",
                        "Digital Lending Cooling-Off Window",
                        "Timeline",
                        "Borrower lookback exit request date minus disbursal date must be within 0 to 3 days.",
                        "disbursal_date = 2026-04-01, exit_request_date = 2026-04-06.",
                        Map.of(
                                "op", "DATE_WITHIN_DAYS",
                                "nodeId", "cw1",
                                "laterFieldPath", "exit_request_date",
                                "earlierFieldPath", "disbursal_date",
                                "minDays", 0,
                                "maxDays", 3
                        ),
                        new LinkedHashMap<>(Map.of(
                                "disbursal_date", "2026-04-01",
                                "exit_request_date", "2026-04-06"
                        )),
                        "Flags timeline overrun (5 days exceeds maxDays=3)."
                ),
                new DemoPreset(
                        "missing-grievance-disclosure",
                        "Missing Grievance Officer & Cooling Disclosure",
                        "Completeness",
                        "Both grievance_officer_contact and cooling_off_days must be present and cooling_off_days must be >= 3.",
                        "cooling_off_days = 3, grievance_officer_contact is omitted.",
                        Map.of(
                                "op", "ALL_OF",
                                "nodeId", "root",
                                "children", List.of(
                                        Map.of("op", "PRESENT", "nodeId", "m1", "fieldPath", "grievance_officer_contact"),
                                        Map.of("op", "DECIMAL_CMP", "nodeId", "m2", "leftFieldPath", "cooling_off_days", "operator", "GTE", "rightLiteral", 3)
                                )
                        ),
                        new LinkedHashMap<>(Map.of(
                                "cooling_off_days", 3
                        )),
                        "Produces REVIEW NEEDED (INDETERMINATE) pinpointing missing 'grievance_officer_contact'."
                )
        );
    }

    public DemoEvaluationResponse evaluate(DemoEvaluationRequest req) {
        if (req == null) {
            throw new IllegalArgumentException("Demo evaluation payload is required.");
        }
        DemoInputMode mode = req.inputMode() != null ? req.inputMode() : DemoInputMode.STRUCTURED;
        String activeLlmMode = resolveActiveModeName();

        Map<String, Object> astMap;
        Map<String, Object> facts = new LinkedHashMap<>();
        if (req.facts() != null) {
            facts.putAll(req.facts());
        }
        String reasoningSummary = "";
        String modelUsed = "deterministic-ast";

        if (mode == DemoInputMode.PLAIN_ENGLISH) {
            String plainRule = req.plainRuleText() == null ? "" : req.plainRuleText().trim();
            if (plainRule.length() < 3) {
                throw new IllegalArgumentException("Plain-English rule text must contain at least 3 characters.");
            }
            if (plainRule.length() > MAX_PLAIN_RULE_CHARS) {
                throw new IllegalArgumentException("Plain-English rule exceeds " + MAX_PLAIN_RULE_CHARS + " character limit.");
            }
            String scenario = req.plainScenarioText() == null ? null : req.plainScenarioText().trim();
            if (scenario != null && scenario.length() > MAX_SCENARIO_CHARS) {
                throw new IllegalArgumentException("Scenario text exceeds " + MAX_SCENARIO_CHARS + " character limit.");
            }

            PythonLlmClient client = pythonLlmClientProvider.getIfAvailable();
            if (client == null) {
                throw new IllegalStateException("LLM service is unavailable for Plain-English rule parsing.");
            }
            var parsed = client.parseDemoRule(new PythonLlmClient.DemoParseRequest(plainRule, scenario));
            modelUsed = parsed.modelUsed() != null ? parsed.modelUsed() : "llm";
            reasoningSummary = parsed.reasoningSummary() != null ? parsed.reasoningSummary() : "";

            if (!parsed.supported() || parsed.ruleAst() == null) {
                return new DemoEvaluationResponse(
                        false,
                        parsed.unsupportedReason() != null
                                ? parsed.unsupportedReason()
                                : "Rule phrasing could not be compiled cleanly into structured demo checks.",
                        Verdict.INDETERMINATE.name(),
                        reasoningSummary,
                        "",
                        null,
                        facts,
                        List.of(),
                        List.of(),
                        null,
                        activeLlmMode,
                        modelUsed
                );
            }
            astMap = parsed.ruleAst();
            if (parsed.facts() != null && !parsed.facts().isEmpty()) {
                Map<String, Object> merged = new LinkedHashMap<>(parsed.facts());
                merged.putAll(facts);
                facts = merged;
            }
        } else {
            if (req.ruleAst() == null || req.ruleAst().isEmpty()) {
                throw new IllegalArgumentException("Structured ruleAst is required in STRUCTURED mode.");
            }
            astMap = req.ruleAst();
            reasoningSummary = "Evaluated directly from structured RuleNode AST without LLM guesswork.";
        }

        validateRawAstMap(astMap, 0, new int[]{0});
        RuleNode ruleNode = objectMapper.convertValue(astMap, RuleNode.class);
        assertNoCelLeaf(ruleNode);

        String backTranslation = RuleTraceExplainer.toTemplateEnglish(ruleNode);
        String companyType = (req.companyType() == null || req.companyType().isBlank())
                ? "NBFC"
                : req.companyType().trim();

        EvaluationContext ctx = new EvaluationContext(
                "DEMO_SANDBOX",
                companyType,
                List.of("IN"),
                "IN",
                LocalDate.now(),
                facts
        );

        TraceNode trace = ruleEvaluator.evaluate(ruleNode, ctx);
        List<RuleTraceExplainer.FailingClauseDiagnostic> diagnostics = RuleTraceExplainer.extractDiagnostics(trace);
        List<String> missingFields = RuleTraceExplainer.collectAllMissingFields(trace);

        return new DemoEvaluationResponse(
                true,
                null,
                trace.verdict().name(),
                reasoningSummary,
                backTranslation,
                astMap,
                facts,
                diagnostics,
                missingFields,
                trace,
                activeLlmMode,
                modelUsed
        );
    }

    private String resolveActiveModeName() {
        // Unauthenticated public demo calls MUST NOT touch tenant DB settings.
        if (!KfsSecurityContext.isAuthenticatedHttpUser()) {
            return LlmSettingsVaultService.MODE_LOCAL;
        }
        LlmSettingsVaultService vault = vaultServiceProvider.getIfAvailable();
        if (vault == null) {
            return LlmSettingsVaultService.MODE_LOCAL;
        }
        try {
            return vault.getSettingsView().activeMode();
        } catch (Exception ex) {
            return LlmSettingsVaultService.MODE_LOCAL;
        }
    }

    @SuppressWarnings("unchecked")
    private static void validateRawAstMap(Map<String, Object> node, int depth, int[] counter) {
        if (depth > MAX_AST_DEPTH) {
            throw new IllegalArgumentException("Rule AST exceeds max sandbox depth of " + MAX_AST_DEPTH);
        }
        if (++counter[0] > MAX_AST_NODES) {
            throw new IllegalArgumentException("Rule AST exceeds max sandbox node count of " + MAX_AST_NODES);
        }
        Object opObj = node.get("op");
        String op = opObj == null ? "" : opObj.toString().trim().toUpperCase(Locale.ROOT);
        if ("CEL_LEAF".equals(op)) {
            throw new IllegalArgumentException("CEL_LEAF expressions are forbidden in the interactive demo sandbox.");
        }
        Object childrenObj = node.get("children");
        if (childrenObj instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> childMap) {
                    validateRawAstMap((Map<String, Object>) childMap, depth + 1, counter);
                }
            }
        }
        for (String key : List.of("child", "applicableCondition", "complianceCondition", "unlessException")) {
            Object sub = node.get(key);
            if (sub instanceof Map<?, ?> subMap) {
                validateRawAstMap((Map<String, Object>) subMap, depth + 1, counter);
            }
        }
    }

    private static void assertNoCelLeaf(RuleNode node) {
        if (node == null) {
            return;
        }
        switch (node) {
            case RuleNode.CelLeaf ignored -> throw new IllegalArgumentException(
                    "CEL_LEAF expressions are forbidden in the interactive demo sandbox."
            );
            case RuleNode.AllOf all -> all.children().forEach(DemoSandboxService::assertNoCelLeaf);
            case RuleNode.AnyOf any -> any.children().forEach(DemoSandboxService::assertNoCelLeaf);
            case RuleNode.Not not -> assertNoCelLeaf(not.child());
            case RuleNode.ExceptionGuard g -> {
                assertNoCelLeaf(g.applicableCondition());
                assertNoCelLeaf(g.complianceCondition());
                assertNoCelLeaf(g.unlessException());
            }
            default -> {}
        }
    }
}

