package com.kfs.audit;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

public record DocumentAuditRecord(
        UUID auditRunId,
        String companyId,
        String companyType,
        String targetState,
        LocalDate asOfDate,
        String overallVerdict,
        String docSha256,
        String ipiFlagsJson,
        String missingFieldsJson,
        String factsJson,
        String traceJson,
        UUID parentRunId,
        Instant createdAt
) {}

