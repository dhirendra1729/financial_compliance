package com.kfs.demo;

import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Deterministic explainer for RuleNode AST back-translation and human-readable
 * failing-clause / missing-field diagnostics.
 */
public final class RuleTraceExplainer {

    private RuleTraceExplainer() {}

    public record FailingClauseDiagnostic(
            String nodeId,
            String op,
            String verdict,
            String title,
            String detail,
            String observedSummary,
            String expectedSummary,
            List<String> missingFields,
            String hint
    ) {}

    public static String toTemplateEnglish(RuleNode node) {
        if (node == null) {
            return "";
        }
        return switch (node) {
            case RuleNode.AllOf all -> "ALL OF: [" + all.children().stream()
                    .map(RuleTraceExplainer::toTemplateEnglish)
                    .collect(Collectors.joining(" AND ")) + "]";
            case RuleNode.AnyOf any -> "ANY OF: [" + any.children().stream()
                    .map(RuleTraceExplainer::toTemplateEnglish)
                    .collect(Collectors.joining(" OR ")) + "]";
            case RuleNode.Not not -> "NOT (" + toTemplateEnglish(not.child()) + ")";
            case RuleNode.ExceptionGuard g -> {
                StringBuilder sb = new StringBuilder();
                if (g.applicableCondition() != null) {
                    sb.append("WHEN (").append(toTemplateEnglish(g.applicableCondition())).append(") ");
                }
                sb.append("REQUIRE (").append(toTemplateEnglish(g.complianceCondition())).append(")");
                if (g.unlessException() != null) {
                    sb.append(" UNLESS (").append(toTemplateEnglish(g.unlessException())).append(")");
                }
                yield sb.toString();
            }
            case RuleNode.PresenceCheck p -> "Field '" + p.fieldPath() + "' must be present";
            case RuleNode.DecimalCompare d -> {
                String rhs = d.rightLiteral() != null
                        ? stripTrailingZero(d.rightLiteral())
                        : ("field '" + d.rightFieldPath() + "'");
                String tol = d.tolerance() != null && d.tolerance().compareTo(BigDecimal.ZERO) > 0
                        ? " (±" + stripTrailingZero(d.tolerance()) + ")"
                        : "";
                yield d.leftFieldPath() + " " + symbolFor(d.operator()) + " " + rhs + tol;
            }
            case RuleNode.StringInSet s -> s.fieldPath()
                    + (s.negate() ? " NOT IN " : " IN ")
                    + (s.allowedValues() == null ? "[]" : s.allowedValues());
            case RuleNode.DateWithinDays dw -> "(" + dw.laterFieldPath() + " - " + dw.earlierFieldPath()
                    + ") within [" + dw.minDays() + ", " + dw.maxDays() + "] days";
            case RuleNode.AprIrrCheck apr -> "APR IRR check(" + apr.statedAprField()
                    + " vs IRR(" + apr.sanctionedAmountField() + ", " + apr.epiAmountField()
                    + ", " + apr.tenureMonthsField() + "))";
            case RuleNode.SetDiffEmpty sd -> "No undisclosed entries in '" + sd.sourceSetField()
                    + "' relative to '" + sd.baselineSetField() + "'";
            case RuleNode.CelLeaf ignored ->
                    throw new IllegalArgumentException("CEL_LEAF is forbidden in interactive demo AST back-translation");
        };
    }

    public static List<FailingClauseDiagnostic> extractDiagnostics(TraceNode root) {
        if (root == null) {
            return List.of();
        }
        List<FailingClauseDiagnostic> out = new ArrayList<>();
        collectDiagnostics(root, out);
        return out;
    }

    public static List<String> collectAllMissingFields(TraceNode root) {
        if (root == null) {
            return List.of();
        }
        Set<String> fields = new LinkedHashSet<>();
        collectMissing(root, fields);
        return List.copyOf(fields);
    }

    private static void collectMissing(TraceNode node, Set<String> out) {
        if (node.missingFields() != null) {
            out.addAll(node.missingFields());
        }
        if (node.children() != null) {
            for (TraceNode child : node.children()) {
                collectMissing(child, out);
            }
        }
    }

    private static void collectDiagnostics(TraceNode node, List<FailingClauseDiagnostic> out) {
        if (node.verdict() != Verdict.FAIL && node.verdict() != Verdict.INDETERMINATE) {
            return;
        }
        if ("NOT".equalsIgnoreCase(node.op())) {
            out.add(buildDiagnostic(node));
            return;
        }
        boolean hasFailingChild = false;
        if (node.children() != null) {
            for (TraceNode child : node.children()) {
                if (child.verdict() == Verdict.FAIL || child.verdict() == Verdict.INDETERMINATE) {
                    hasFailingChild = true;
                    collectDiagnostics(child, out);
                }
            }
        }
        if (!hasFailingChild) {
            out.add(buildDiagnostic(node));
        }
    }

    private static FailingClauseDiagnostic buildDiagnostic(TraceNode node) {
        Map<String, Object> obs = node.observedValues() == null ? Map.of() : node.observedValues();
        List<String> missing = node.missingFields() == null ? List.of() : node.missingFields();

        String title = switch (node.op()) {
            case "DECIMAL_CMP" -> "Numeric threshold check failed";
            case "PRESENT" -> "Required disclosure field missing";
            case "IN_SET" -> "Allowed value / status check failed";
            case "DATE_WITHIN_DAYS" -> "Timeline window violation";
            case "APR_IRR_CHECK" -> "Disclosed APR diverges from computed IRR";
            case "SET_DIFF_EMPTY" -> "Undisclosed fee or item detected";
            case "NOT" -> "Prohibited condition triggered";
            default -> "Compliance condition failed";
        };

        String observedSummary = formatObserved(obs, missing);
        String expectedSummary = formatExpected(node, obs, missing);
        String hint = buildHint(node, missing, obs);

        return new FailingClauseDiagnostic(
                node.nodeId(),
                node.op(),
                node.verdict().name(),
                title,
                node.detail(),
                observedSummary,
                expectedSummary,
                missing,
                hint
        );
    }

    private static String formatObserved(Map<String, Object> obs, List<String> missing) {
        if (!missing.isEmpty()) {
            return "Missing field(s): " + String.join(", ", missing);
        }
        if (obs.isEmpty()) {
            return "Condition evaluated negatively";
        }
        return obs.entrySet().stream()
                .filter(e -> !"expected".equals(e.getKey()))
                .map(e -> e.getKey() + " = " + e.getValue())
                .collect(Collectors.joining(", "));
    }

    private static String formatExpected(TraceNode node, Map<String, Object> obs, List<String> missing) {
        if (!missing.isEmpty()) {
            return "Provide non-empty value for: " + String.join(", ", missing);
        }
        if (obs.containsKey("expected")) {
            return "Expected target: " + obs.get("expected") + " (" + node.detail() + ")";
        }
        return node.detail();
    }

    private static String buildHint(TraceNode node, List<String> missing, Map<String, Object> obs) {
        if (!missing.isEmpty()) {
            return "Supply " + String.join(", ", missing) + " in the scenario facts so the evaluator can verify compliance.";
        }
        if ("DECIMAL_CMP".equals(node.op())) {
            return "Adjust the numeric input to satisfy " + node.detail() + ".";
        }
        if ("SET_DIFF_EMPTY".equals(node.op())) {
            return "Remove undisclosed fee items from the schedule or capture explicit borrower consent.";
        }
        if ("DATE_WITHIN_DAYS".equals(node.op())) {
            return "Adjust the event dates so the interval stays inside the permitted statutory window.";
        }
        if ("APR_IRR_CHECK".equals(node.op())) {
            return "Recompute stated APR to match reducing-balance IRR within tolerance (" + obs.getOrDefault("recomputedApr", "") + "%).";
        }
        return "Modify the violating condition so the rule check passes.";
    }

    private static String symbolFor(String operator) {
        if (operator == null) return "?";
        return switch (operator.toUpperCase()) {
            case "EQ" -> "==";
            case "NEQ" -> "!=";
            case "GT" -> ">";
            case "GTE" -> ">=";
            case "LT" -> "<";
            case "LTE" -> "<=";
            default -> operator;
        };
    }

    private static String stripTrailingZero(BigDecimal bd) {
        return bd.stripTrailingZeros().toPlainString();
    }
}

