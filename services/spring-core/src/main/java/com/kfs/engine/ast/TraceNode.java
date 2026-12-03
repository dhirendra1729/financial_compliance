package com.kfs.engine.ast;

import java.util.List;
import java.util.Map;

public record TraceNode(
        String nodeId,
        String op,
        Verdict verdict,
        String detail,
        List<String> missingFields,
        Map<String, Object> observedValues,
        List<TraceNode> children
) {
}

