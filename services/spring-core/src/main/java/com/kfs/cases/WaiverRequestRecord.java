package com.kfs.cases;

import java.time.Instant;
import java.util.UUID;

public record WaiverRequestRecord(
        UUID waiverId,
        String tenantId,
        UUID caseId,
        String ruleId,
        String scopeKey,
        String justification,
        String compensatingControl,
        String requestedBy,
        String approverSubject,
        String reviewNotes,
        String status,
        Instant createdAt,
        Instant decidedAt,
        Instant expiresAt
) {}

