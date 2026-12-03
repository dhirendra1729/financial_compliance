package com.kfs.engine.ast;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

public record EvaluationContext(
        String companyId,
        String companyType,
        List<String> operatingStates,
        String targetState,
        LocalDate asOfDate,
        Map<String, Object> facts
) {
}

