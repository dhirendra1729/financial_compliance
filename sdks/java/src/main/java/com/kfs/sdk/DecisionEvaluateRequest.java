package com.kfs.sdk;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Map;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record DecisionEvaluateRequest(
        String companyId,
        String companyType,
        List<String> operatingStates,
        String targetState,
        String asOfDate,
        String countryCode,
        String subdivisionCode,
        String regulatorCode,
        String entityTier,
        String currencyCode,
        String sponsorOrgId,
        Boolean holdOnIndeterminate,
        String customerPseudonymToken,
        String chainId,
        Map<String, Object> facts
) {
    public static DecisionEvaluateRequest minimal(String companyId, String companyType, Map<String, Object> facts) {
        return new DecisionEvaluateRequest(
                companyId, companyType, List.of(), null, null,
                null, null, null, null, null, null, true, null, null,
                facts != null ? facts : Map.of()
        );
    }
}

