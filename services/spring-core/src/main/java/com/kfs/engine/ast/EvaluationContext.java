package com.kfs.engine.ast;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * 6-dimensional global evaluation context (preserving backward compatibility with the original 6-arg constructor).
 */
public record EvaluationContext(
        String companyId,
        String companyType,
        List<String> operatingStates,
        String targetState,
        LocalDate asOfDate,
        Map<String, Object> facts,
        String countryCode,
        String subdivisionCode,
        String regulatorCode,
        String entityTier,
        String currencyCode,
        String sponsorOrgId
) {
    public EvaluationContext(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            Map<String, Object> facts
    ) {
        this(
                companyId,
                companyType,
                operatingStates,
                targetState,
                asOfDate,
                facts,
                null,
                null,
                null,
                null,
                null,
                null
        );
    }

    public EvaluationContext withAsOfDate(LocalDate effectiveDate) {
        return new EvaluationContext(
                companyId,
                companyType,
                operatingStates,
                targetState,
                effectiveDate,
                facts,
                countryCode,
                subdivisionCode,
                regulatorCode,
                entityTier,
                currencyCode,
                sponsorOrgId
        );
    }
}
