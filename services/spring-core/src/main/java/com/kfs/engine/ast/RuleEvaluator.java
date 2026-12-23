package com.kfs.engine.ast;

import com.kfs.engine.math.DayCountConvention;
import com.kfs.engine.math.MathKernelRegistry;
import com.kfs.engine.math.MathKernelRequest;
import com.kfs.engine.math.MathKernelResult;
import com.kfs.engine.math.PaymentFrequency;
import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Exhaustive Java 25 pattern-matching interpreter over closed RuleNode ASTs.
 * Never swallows missing facts: propagates INDETERMINATE + missingFields[].
 */
@Component
public class RuleEvaluator {

    private static final MathContext MC = MathContext.DECIMAL128;

    private final CelLeafEvaluator celLeafEvaluator;
    private final MathKernelRegistry mathKernelRegistry;
    private final int maxAstDepth;
    private final boolean celEnabled;

    public RuleEvaluator(
            CelLeafEvaluator celLeafEvaluator,
            @Value("${kfs.engine.max-ast-depth:32}") int maxAstDepth,
            @Value("${kfs.engine.cel-enabled:true}") boolean celEnabled
    ) {
        this(celLeafEvaluator, new MathKernelRegistry(), maxAstDepth, celEnabled);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public RuleEvaluator(
            CelLeafEvaluator celLeafEvaluator,
            MathKernelRegistry mathKernelRegistry,
            @Value("${kfs.engine.max-ast-depth:32}") int maxAstDepth,
            @Value("${kfs.engine.cel-enabled:true}") boolean celEnabled
    ) {
        this.celLeafEvaluator = celLeafEvaluator;
        this.mathKernelRegistry = mathKernelRegistry != null ? mathKernelRegistry : new MathKernelRegistry();
        this.maxAstDepth = maxAstDepth;
        this.celEnabled = celEnabled;
    }

    public TraceNode evaluate(RuleNode node, EvaluationContext ctx) {
        return eval(node, ctx, 0);
    }

    private TraceNode eval(RuleNode node, EvaluationContext ctx, int depth) {
        if (node == null) {
            return new TraceNode("null", "NONE", Verdict.INDETERMINATE, "Null AST node", List.of(), Map.of(), List.of());
        }
        if (depth > maxAstDepth) {
            throw new IllegalArgumentException("AST depth exceeded max allowed limit of " + maxAstDepth);
        }

        return switch (node) {
            case RuleNode.AllOf allOf -> evalAllOf(allOf, ctx, depth);
            case RuleNode.AnyOf anyOf -> evalAnyOf(anyOf, ctx, depth);
            case RuleNode.Not not -> evalNot(not, ctx, depth);
            case RuleNode.ExceptionGuard guard -> evalExceptionGuard(guard, ctx, depth);
            case RuleNode.PresenceCheck pres -> evalPresence(pres, ctx);
            case RuleNode.DecimalCompare cmp -> evalDecimalCompare(cmp, ctx);
            case RuleNode.StringInSet inSet -> evalStringInSet(inSet, ctx);
            case RuleNode.DateWithinDays dw -> evalDateWithinDays(dw, ctx);
            case RuleNode.AprIrrCheck apr -> evalAprIrr(apr, ctx);
            case RuleNode.SetDiffEmpty diff -> evalSetDiff(diff, ctx);
            case RuleNode.CelLeaf cel -> evalCel(cel, ctx);
        };
    }

    private TraceNode evalAllOf(RuleNode.AllOf node, EvaluationContext ctx, int depth) {
        List<TraceNode> kids = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        boolean anyFail = false;
        boolean anyIndet = false;
        for (RuleNode child : node.children()) {
            TraceNode t = eval(child, ctx, depth + 1);
            kids.add(t);
            missing.addAll(t.missingFields());
            if (t.verdict() == Verdict.FAIL) {
                anyFail = true;
            } else if (t.verdict() == Verdict.INDETERMINATE) {
                anyIndet = true;
            }
        }
        Verdict v = anyFail ? Verdict.FAIL : (anyIndet ? Verdict.INDETERMINATE : Verdict.PASS);
        return new TraceNode(node.nodeId(), "ALL_OF", v, "Conjunction evaluated", dedup(missing), Map.of(), kids);
    }

    private TraceNode evalAnyOf(RuleNode.AnyOf node, EvaluationContext ctx, int depth) {
        List<TraceNode> kids = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        boolean anyPass = false;
        boolean anyIndet = false;
        for (RuleNode child : node.children()) {
            TraceNode t = eval(child, ctx, depth + 1);
            kids.add(t);
            missing.addAll(t.missingFields());
            if (t.verdict() == Verdict.PASS || t.verdict() == Verdict.EXEMPTED) {
                anyPass = true;
            } else if (t.verdict() == Verdict.INDETERMINATE) {
                anyIndet = true;
            }
        }
        Verdict v = anyPass ? Verdict.PASS : (anyIndet ? Verdict.INDETERMINATE : Verdict.FAIL);
        return new TraceNode(node.nodeId(), "ANY_OF", v, "Disjunction evaluated", dedup(missing), Map.of(), kids);
    }

    private TraceNode evalNot(RuleNode.Not node, EvaluationContext ctx, int depth) {
        TraceNode t = eval(node.child(), ctx, depth + 1);
        Verdict v = switch (t.verdict()) {
            case PASS -> Verdict.FAIL;
            case FAIL -> Verdict.PASS;
            default -> Verdict.INDETERMINATE;
        };
        return new TraceNode(node.nodeId(), "NOT", v, "Negation", t.missingFields(), Map.of(), List.of(t));
    }

    private TraceNode evalExceptionGuard(RuleNode.ExceptionGuard g, EvaluationContext ctx, int depth) {
        List<TraceNode> kids = new ArrayList<>();
        TraceNode app = g.applicableCondition() != null ? eval(g.applicableCondition(), ctx, depth + 1) : null;
        if (app != null) {
            kids.add(app);
            if (app.verdict() == Verdict.FAIL) {
                return new TraceNode(g.nodeId(), "EXCEPTION_GUARD", Verdict.NOT_APPLICABLE_OUT_OF_SCOPE,
                        "Guard applicableCondition false", List.of(), Map.of(), kids);
            }
            if (app.verdict() == Verdict.INDETERMINATE) {
                return new TraceNode(g.nodeId(), "EXCEPTION_GUARD", Verdict.INDETERMINATE,
                        "Guard applicableCondition indeterminate", app.missingFields(), Map.of(), kids);
            }
        }
        if (g.unlessException() != null) {
            TraceNode exc = eval(g.unlessException(), ctx, depth + 1);
            kids.add(exc);
            if (exc.verdict() == Verdict.PASS) {
                Verdict effect = g.effectOnException() != null ? g.effectOnException() : Verdict.EXEMPTED;
                return new TraceNode(g.nodeId(), "EXCEPTION_GUARD", effect,
                        "Exception condition triggered", List.of(), Map.of(), kids);
            }
            if (exc.verdict() == Verdict.INDETERMINATE) {
                return new TraceNode(g.nodeId(), "EXCEPTION_GUARD", Verdict.INDETERMINATE,
                        "Exception condition missing evidence", exc.missingFields(), Map.of(), kids);
            }
        }
        TraceNode com = eval(g.complianceCondition(), ctx, depth + 1);
        kids.add(com);
        return new TraceNode(g.nodeId(), "EXCEPTION_GUARD", com.verdict(),
                "Guard complianceCondition evaluated", com.missingFields(), com.observedValues(), kids);
    }

    private TraceNode evalPresence(RuleNode.PresenceCheck node, EvaluationContext ctx) {
        Object val = lookupFact(ctx, node.fieldPath());
        if (val == null || (val instanceof String s && s.isBlank())) {
            return new TraceNode(node.nodeId(), "PRESENT", Verdict.INDETERMINATE,
                    "Required field missing or blank: " + node.fieldPath(),
                    List.of(node.fieldPath()), Map.of(), List.of());
        }
        return new TraceNode(node.nodeId(), "PRESENT", Verdict.PASS,
                "Field present", List.of(), Map.of(node.fieldPath(), val), List.of());
    }

    private TraceNode evalDecimalCompare(RuleNode.DecimalCompare node, EvaluationContext ctx) {
        Object rawLeft = lookupFact(ctx, node.leftFieldPath());
        BigDecimal left = toBigDecimal(rawLeft);
        if (left == null) {
            return new TraceNode(node.nodeId(), "DECIMAL_CMP", Verdict.INDETERMINATE,
                    "Missing/non-numeric field: " + node.leftFieldPath(),
                    List.of(node.leftFieldPath()), Map.of(), List.of());
        }

        BigDecimal right = node.rightLiteral();
        if (right == null && node.rightFieldPath() != null) {
            right = toBigDecimal(lookupFact(ctx, node.rightFieldPath()));
            if (right == null) {
                return new TraceNode(node.nodeId(), "DECIMAL_CMP", Verdict.INDETERMINATE,
                        "Missing/non-numeric comparison field: " + node.rightFieldPath(),
                        List.of(node.rightFieldPath()), Map.of(node.leftFieldPath(), left), List.of());
            }
        }
        if (right == null) {
            return new TraceNode(node.nodeId(), "DECIMAL_CMP", Verdict.INDETERMINATE,
                    "No right-hand literal or field specified", List.of(), Map.of(), List.of());
        }

        BigDecimal tol = node.tolerance() != null ? node.tolerance() : BigDecimal.ZERO;
        int cmp = left.compareTo(right);
        boolean ok = switch (node.operator().toUpperCase()) {
            case "EQ" -> left.subtract(right, MC).abs().compareTo(tol) <= 0;
            case "NEQ" -> cmp != 0;
            case "GT" -> cmp > 0;
            case "GTE" -> cmp >= 0;
            case "LT" -> cmp < 0;
            case "LTE" -> cmp <= 0;
            default -> throw new IllegalArgumentException("Unsupported DECIMAL_CMP operator: " + node.operator());
        };
        Map<String, Object> obs = new LinkedHashMap<>();
        obs.put(node.leftFieldPath(), left.toPlainString());
        obs.put("expected", right.toPlainString());
        return new TraceNode(node.nodeId(), "DECIMAL_CMP", ok ? Verdict.PASS : Verdict.FAIL,
                left.toPlainString() + " " + node.operator() + " " + right.toPlainString(),
                List.of(), obs, List.of());
    }

    private TraceNode evalStringInSet(RuleNode.StringInSet node, EvaluationContext ctx) {
        Object raw = lookupFact(ctx, node.fieldPath());
        if (raw == null || raw.toString().isBlank()) {
            return new TraceNode(node.nodeId(), "IN_SET", Verdict.INDETERMINATE,
                    "Missing field: " + node.fieldPath(), List.of(node.fieldPath()), Map.of(), List.of());
        }
        String val = raw.toString().trim();
        boolean inSet = node.allowedValues() != null && node.allowedValues().stream()
                .anyMatch(a -> a.equalsIgnoreCase(val));
        boolean ok = node.negate() ? !inSet : inSet;
        return new TraceNode(node.nodeId(), "IN_SET", ok ? Verdict.PASS : Verdict.FAIL,
                node.fieldPath() + "=" + val + " (negate=" + node.negate() + ")",
                List.of(), Map.of(node.fieldPath(), val), List.of());
    }

    private TraceNode evalDateWithinDays(RuleNode.DateWithinDays node, EvaluationContext ctx) {
        LocalDate d1 = toLocalDate(lookupFact(ctx, node.laterFieldPath()));
        LocalDate d2 = toLocalDate(lookupFact(ctx, node.earlierFieldPath()));
        List<String> miss = new ArrayList<>();
        if (d1 == null) miss.add(node.laterFieldPath());
        if (d2 == null) miss.add(node.earlierFieldPath());
        if (!miss.isEmpty()) {
            return new TraceNode(node.nodeId(), "DATE_WITHIN_DAYS", Verdict.INDETERMINATE,
                    "Missing date field(s)", miss, Map.of(), List.of());
        }
        long days = ChronoUnit.DAYS.between(d2, d1);
        boolean ok = days >= node.minDays() && days <= node.maxDays();
        return new TraceNode(node.nodeId(), "DATE_WITHIN_DAYS", ok ? Verdict.PASS : Verdict.FAIL,
                "days=" + days + " expected=[" + node.minDays() + "," + node.maxDays() + "]",
                List.of(), Map.of("days", days), List.of());
    }

    private TraceNode evalAprIrr(RuleNode.AprIrrCheck node, EvaluationContext ctx) {
        List<String> miss = new ArrayList<>();
        BigDecimal sanctioned = toBigDecimal(lookupFact(ctx, node.sanctionedAmountField()));
        if (sanctioned == null) miss.add(node.sanctionedAmountField());
        BigDecimal epi = toBigDecimal(lookupFact(ctx, node.epiAmountField()));
        if (epi == null) miss.add(node.epiAmountField());
        BigDecimal tenure = toBigDecimal(lookupFact(ctx, node.tenureMonthsField()));
        if (tenure == null) miss.add(node.tenureMonthsField());
        BigDecimal statedApr = toBigDecimal(lookupFact(ctx, node.statedAprField()));
        if (statedApr == null) miss.add(node.statedAprField());

        BigDecimal feesRe = toBigDecimal(lookupFact(ctx, node.feesToReField()));
        BigDecimal fees3p = toBigDecimal(lookupFact(ctx, node.feesThirdPartyViaReField()));
        if (!miss.isEmpty()) {
            return new TraceNode(node.nodeId(), "APR_IRR_CHECK", Verdict.INDETERMINATE,
                    "Missing APR input field(s)", miss, Map.of(), List.of());
        }
        int tenureMonths;
        try {
            tenureMonths = tenure.intValueExact();
        } catch (ArithmeticException ex) {
            return new TraceNode(node.nodeId(), "APR_IRR_CHECK", Verdict.INDETERMINATE,
                    "Tenure must be an exact whole number of periods",
                    List.of(node.tenureMonthsField()), Map.of(), List.of());
        }
        if (tenureMonths < 1 || tenureMonths > MathKernelRegistry.MAX_NUMBER_OF_PAYMENTS) {
            return new TraceNode(node.nodeId(), "APR_IRR_CHECK", Verdict.INDETERMINATE,
                    "Tenure out of supported range",
                    List.of(node.tenureMonthsField()), Map.of(), List.of());
        }

        String kernelId = (node.kernelId() == null || node.kernelId().isBlank())
                ? MathKernelRegistry.RBI_NOMINAL_IRR
                : node.kernelId().trim().toUpperCase(java.util.Locale.ROOT);
        MathKernelResult result;
        try {
            DayCountConvention dcc = DayCountConvention.fromCode(node.dayCountConvention());
            PaymentFrequency freq = PaymentFrequency.fromCode(node.paymentFrequency());
            result = mathKernelRegistry.compute(MathKernelRequest.regularSchedule(
                    kernelId,
                    sanctioned,
                    feesRe,
                    fees3p,
                    epi,
                    tenureMonths,
                    freq,
                    dcc
            ));
        } catch (IllegalArgumentException | ArithmeticException ex) {
            return new TraceNode(node.nodeId(), "APR_IRR_CHECK", Verdict.INDETERMINATE,
                    "APR calculation failed due to invalid or out-of-range inputs",
                    List.of(), Map.of(), List.of());
        }
        BigDecimal recomputed = result.annualizedRatePercent();
        BigDecimal tol = node.tolerancePercent() != null ? node.tolerancePercent() : new BigDecimal("0.05");
        BigDecimal diff = recomputed.subtract(statedApr, MC).abs();
        boolean ok = diff.compareTo(tol) <= 0;
        Map<String, Object> obs = new LinkedHashMap<>();
        obs.put("recomputedApr", recomputed.toPlainString());
        obs.put("statedApr", statedApr.toPlainString());
        obs.put("kernelId", result.kernelId());
        obs.put("dayCountConvention", result.dayCountConvention().name());
        obs.put("paymentFrequency", result.paymentFrequency().name());
        return new TraceNode(node.nodeId(), "APR_IRR_CHECK", ok ? Verdict.PASS : Verdict.FAIL,
                "kernel=" + result.kernelId() + " recomputedApr=" + recomputed + "% vs stated=" + statedApr + "% (diff=" + diff + "%)",
                List.of(), obs, List.of());
    }

    private TraceNode evalSetDiff(RuleNode.SetDiffEmpty node, EvaluationContext ctx) {
        Object srcRaw = lookupFact(ctx, node.sourceSetField());
        Object baseRaw = lookupFact(ctx, node.baselineSetField());
        List<String> miss = new ArrayList<>();
        if (srcRaw == null) miss.add(node.sourceSetField());
        if (baseRaw == null) miss.add(node.baselineSetField());
        if (!miss.isEmpty()) {
            return new TraceNode(node.nodeId(), "SET_DIFF_EMPTY", Verdict.INDETERMINATE,
                    "Missing fee/clause collection", miss, Map.of(), List.of());
        }
        Set<String> src = toLowerSet(srcRaw);
        Set<String> base = toLowerSet(baseRaw);
        src.removeAll(base);
        if (src.isEmpty()) {
            return new TraceNode(node.nodeId(), "SET_DIFF_EMPTY", Verdict.PASS,
                    "No undisclosed items", List.of(), Map.of(), List.of());
        }
        Object consent = node.explicitConsentField() != null ? lookupFact(ctx, node.explicitConsentField()) : null;
        if (Boolean.TRUE.equals(consent) || "true".equalsIgnoreCase(String.valueOf(consent))) {
            return new TraceNode(node.nodeId(), "SET_DIFF_EMPTY", Verdict.EXEMPTED,
                    "Extra items backed by explicit borrower consent: " + src,
                    List.of(), Map.of("extraItems", src), List.of());
        }
        return new TraceNode(node.nodeId(), "SET_DIFF_EMPTY", Verdict.FAIL,
                "Undisclosed items without explicit consent: " + src,
                List.of(), Map.of("undisclosedItems", src), List.of());
    }

    private TraceNode evalCel(RuleNode.CelLeaf node, EvaluationContext ctx) {
        if (!celEnabled) {
            return new TraceNode(node.nodeId(), "CEL_LEAF", Verdict.INDETERMINATE,
                    "CEL evaluator disabled", List.of(), Map.of(), List.of());
        }
        try {
            boolean ok = celLeafEvaluator.evaluate(node.expression(), ctx);
            return new TraceNode(node.nodeId(), "CEL_LEAF", ok ? Verdict.PASS : Verdict.FAIL,
                    "CEL evaluated: " + node.expression(), List.of(), Map.of(), List.of());
        } catch (Exception ex) {
            return new TraceNode(node.nodeId(), "CEL_LEAF", Verdict.INDETERMINATE,
                    "CEL evaluation failed or missing field", List.of(), Map.of(), List.of());
        }
    }

    private static Object lookupFact(EvaluationContext ctx, String path) {
        if (path == null) return null;
        if ("company_type".equals(path)) return ctx.companyType();
        if ("target_state".equals(path)) return ctx.targetState();
        if ("company_id".equals(path)) return ctx.companyId();
        if ("operating_states".equals(path)) return ctx.operatingStates();
        if ("as_of_date".equals(path)) return ctx.asOfDate() != null ? ctx.asOfDate().toString() : null;
        if ("country_code".equals(path)) return ctx.countryCode();
        if ("subdivision_code".equals(path)) return ctx.subdivisionCode();
        if ("regulator_code".equals(path)) return ctx.regulatorCode();
        if ("entity_tier".equals(path)) return ctx.entityTier();
        if ("currency_code".equals(path)) return ctx.currencyCode();
        if ("sponsor_org_id".equals(path)) return ctx.sponsorOrgId();
        if (ctx.facts() == null) return null;
        if (ctx.facts().containsKey(path)) return ctx.facts().get(path);

        Object cur = ctx.facts();
        for (String part : path.split("\\.")) {
            if (cur instanceof Map<?, ?> m) {
                cur = m.get(part);
            } else {
                return null;
            }
        }
        return cur;
    }

    private static BigDecimal toBigDecimal(Object val) {
        if (val == null) return null;
        if (val instanceof BigDecimal bd) return checkBigDecimalBounds(bd);
        if (val instanceof Number n) {
            try {
                return checkBigDecimalBounds(new BigDecimal(n.toString()));
            } catch (NumberFormatException ex) {
                return null;
            }
        }
        String s = val.toString().replace(",", "").replace("Rs.", "").replace("₹", "").trim();
        if (s.isEmpty()) return null;
        try {
            return checkBigDecimalBounds(new BigDecimal(s));
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static BigDecimal checkBigDecimalBounds(BigDecimal bd) {
        if (bd.scale() < -20 || bd.scale() > 20 || bd.precision() > 38) {
            throw new IllegalArgumentException("Extreme BigDecimal scale/precision rejected");
        }
        return bd;
    }

    private static LocalDate toLocalDate(Object val) {
        if (val == null) return null;
        if (val instanceof LocalDate ld) return ld;
        try {
            return LocalDate.parse(val.toString().trim());
        } catch (Exception ex) {
            return null;
        }
    }

    private static Set<String> toLowerSet(Object raw) {
        Set<String> set = new LinkedHashSet<>();
        if (raw instanceof Collection<?> col) {
            for (Object item : col) {
                if (item != null && !item.toString().isBlank()) {
                    set.add(item.toString().trim().toLowerCase());
                }
            }
        }
        return set;
    }

    private static List<String> dedup(List<String> items) {
        return List.copyOf(new LinkedHashSet<>(items));
    }
}

