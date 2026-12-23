package com.kfs.engine.ast;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import java.math.BigDecimal;
import java.util.List;

/**
 * Closed, non-Turing-complete JSON AST loaded dynamically from PostgreSQL.
 * Explicit @JsonSubTypes prevent polymorphic gadget/RCE deserialization (ADR-002B).
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY, property = "op")
@JsonSubTypes({
    @JsonSubTypes.Type(value = RuleNode.AllOf.class, name = "ALL_OF"),
    @JsonSubTypes.Type(value = RuleNode.AnyOf.class, name = "ANY_OF"),
    @JsonSubTypes.Type(value = RuleNode.Not.class, name = "NOT"),
    @JsonSubTypes.Type(value = RuleNode.ExceptionGuard.class, name = "EXCEPTION_GUARD"),
    @JsonSubTypes.Type(value = RuleNode.PresenceCheck.class, name = "PRESENT"),
    @JsonSubTypes.Type(value = RuleNode.DecimalCompare.class, name = "DECIMAL_CMP"),
    @JsonSubTypes.Type(value = RuleNode.StringInSet.class, name = "IN_SET"),
    @JsonSubTypes.Type(value = RuleNode.DateWithinDays.class, name = "DATE_WITHIN_DAYS"),
    @JsonSubTypes.Type(value = RuleNode.AprIrrCheck.class, name = "APR_IRR_CHECK"),
    @JsonSubTypes.Type(value = RuleNode.SetDiffEmpty.class, name = "SET_DIFF_EMPTY"),
    @JsonSubTypes.Type(value = RuleNode.CelLeaf.class, name = "CEL_LEAF")
})
public sealed interface RuleNode permits
        RuleNode.AllOf,
        RuleNode.AnyOf,
        RuleNode.Not,
        RuleNode.ExceptionGuard,
        RuleNode.PresenceCheck,
        RuleNode.DecimalCompare,
        RuleNode.StringInSet,
        RuleNode.DateWithinDays,
        RuleNode.AprIrrCheck,
        RuleNode.SetDiffEmpty,
        RuleNode.CelLeaf {

    String nodeId();

    record AllOf(String nodeId, List<RuleNode> children) implements RuleNode {}

    record AnyOf(String nodeId, List<RuleNode> children) implements RuleNode {}

    record Not(String nodeId, RuleNode child) implements RuleNode {}

    record ExceptionGuard(
            String nodeId,
            RuleNode applicableCondition,
            RuleNode complianceCondition,
            RuleNode unlessException,
            Verdict effectOnException
    ) implements RuleNode {}

    record PresenceCheck(String nodeId, String fieldPath) implements RuleNode {}

    record DecimalCompare(
            String nodeId,
            String leftFieldPath,
            String operator,       // EQ, NEQ, GT, GTE, LT, LTE
            BigDecimal rightLiteral,
            String rightFieldPath, // optional if comparing two fields
            BigDecimal tolerance
    ) implements RuleNode {}

    record StringInSet(
            String nodeId,
            String fieldPath,
            List<String> allowedValues,
            boolean negate
    ) implements RuleNode {}

    record DateWithinDays(
            String nodeId,
            String laterFieldPath,
            String earlierFieldPath,
            long minDays,
            long maxDays
    ) implements RuleNode {}

    record AprIrrCheck(
            String nodeId,
            String sanctionedAmountField,
            String feesToReField,
            String feesThirdPartyViaReField,
            String epiAmountField,
            String tenureMonthsField,
            String statedAprField,
            BigDecimal tolerancePercent,
            String kernelId,
            String dayCountConvention,
            String paymentFrequency
    ) implements RuleNode {
        public AprIrrCheck(
                String nodeId,
                String sanctionedAmountField,
                String feesToReField,
                String feesThirdPartyViaReField,
                String epiAmountField,
                String tenureMonthsField,
                String statedAprField,
                BigDecimal tolerancePercent
        ) {
            this(
                    nodeId,
                    sanctionedAmountField,
                    feesToReField,
                    feesThirdPartyViaReField,
                    epiAmountField,
                    tenureMonthsField,
                    statedAprField,
                    tolerancePercent,
                    null,
                    null,
                    null
            );
        }
    }

    record SetDiffEmpty(
            String nodeId,
            String sourceSetField,
            String baselineSetField,
            String explicitConsentField
    ) implements RuleNode {}

    record CelLeaf(String nodeId, String expression) implements RuleNode {}
}

