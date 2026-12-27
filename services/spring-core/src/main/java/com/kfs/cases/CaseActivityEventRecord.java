package com.kfs.cases;

import java.time.Instant;
import java.util.UUID;

public record CaseActivityEventRecord(
        UUID activityId,
        String tenantId,
        UUID caseId,
        String eventType,
        String actorSubject,
        String detailsJson,
        Instant createdAt
) {}

