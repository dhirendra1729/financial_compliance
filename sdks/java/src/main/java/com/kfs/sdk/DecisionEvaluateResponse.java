package com.kfs.sdk;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Map;

@JsonIgnoreProperties(ignoreUnknown = true)
public record DecisionEvaluateResponse(
        String decisionId,
        String idempotencyKey,
        String overallVerdict,
        boolean replayed,
        int latencyMs,
        String asOfDate,
        String auditEventId,
        String chainId,
        int rulesEvaluated,
        List<Map<String, Object>> results,
        List<String> waivedRuleIds,
        List<String> activeWaiverIds,
        List<String> openedCaseIds,
        Boolean fallbackTriggered
) {}

