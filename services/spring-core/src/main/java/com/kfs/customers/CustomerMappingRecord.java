package com.kfs.customers;

import java.time.Instant;
import java.util.UUID;

public record CustomerMappingRecord(
        UUID mappingId,
        String companyId,
        int versionNum,
        String sourceType,
        String headerAllowlistJson,
        String dateFormat,
        String jsonataExpr,
        String schemaVersion,
        Instant createdAt
) {}

