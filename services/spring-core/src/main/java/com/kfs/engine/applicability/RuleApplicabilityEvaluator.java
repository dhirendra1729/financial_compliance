package com.kfs.engine.applicability;

import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import org.springframework.stereotype.Component;

/**
 * Evaluates whether an ACTIVE rule version applies to (company_type, target_state, as_of_date)
 * before compliance evaluation, surfacing NOT_APPLICABLE_EXEMPT vs NOT_APPLICABLE_OUT_OF_SCOPE.
 */
@Component
public class RuleApplicabilityEvaluator {

    private final RuleEvaluator ruleEvaluator;

    public RuleApplicabilityEvaluator(RuleEvaluator ruleEvaluator) {
        this.ruleEvaluator = ruleEvaluator;
    }

    public record ApplicabilityDecision(
            boolean applicable,
            Verdict status,
            TraceNode trace
    ) {}

    public ApplicabilityDecision checkApplicability(RuleNode applicabilityAst, EvaluationContext ctx) {
        TraceNode trace = ruleEvaluator.evaluate(applicabilityAst, ctx);
        return switch (trace.verdict()) {
            case PASS -> new ApplicabilityDecision(true, Verdict.PASS, trace);
            case EXEMPTED, NOT_APPLICABLE_EXEMPT ->
                    new ApplicabilityDecision(false, Verdict.NOT_APPLICABLE_EXEMPT, trace);
            case FAIL, NOT_APPLICABLE_OUT_OF_SCOPE ->
                    new ApplicabilityDecision(false, Verdict.NOT_APPLICABLE_OUT_OF_SCOPE, trace);
            case INDETERMINATE ->
                    new ApplicabilityDecision(false, Verdict.INDETERMINATE, trace);
        };
    }
}

