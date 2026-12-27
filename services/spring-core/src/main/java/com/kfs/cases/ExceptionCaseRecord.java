package com.kfs.cases;

import java.time.Instant;
import java.util.UUID;

public record ExceptionCaseRecord(
        UUID caseId,
        String tenantId,
        String originType,
        UUID originRefId,
        String dedupKey,
        String companyId,
        String ruleId,
        Integer ruleVersionNum,
        String verdictOutcome,
        String severity,
        boolean waivable,
        String status,
        Instant slaDueAt,
        Instant slaBreachedAt,
        String assigneeSubject,
        int occurrenceCount,
        String summaryText,
        String z3RemediationJson,
        String remediationEvidenceJson,
        String externalTicketRefsJson,
        UUID verifiedReAuditRefId,
        String closedBy,
        Instant closedAt,
        Instant createdAt,
        Instant updatedAt,
        Instant lastSeenAt
) {}

