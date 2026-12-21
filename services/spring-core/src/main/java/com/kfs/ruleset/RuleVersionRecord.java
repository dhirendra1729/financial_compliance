package com.kfs.ruleset;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

public record RuleVersionRecord(
        UUID ruleVersionId,
        String ruleId,
        String issuer,
        String jurisdiction,
        String domainPack,
        String title,
        int versionNum,
        String status,
        LocalDate validFrom,
        LocalDate validTo,
        UUID supersedesVersionId,
        String amendmentType,
        String citationRef,
        String sourceText,
        String applicabilityAstJson,
        String ruleAstJson,
        String astSha256,
        String deoGenFixturesJson,
        String compileMetricsJson,
        String approvedBy,
        Instant approvedAt,
        String reviewNotes,
        String tenantId,
        String createdBy,
        String activatedBy
) {
}
