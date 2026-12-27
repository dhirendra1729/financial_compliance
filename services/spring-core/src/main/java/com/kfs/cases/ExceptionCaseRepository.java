package com.kfs.cases;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * FORCE-RLS-scoped repository for cases.exception_cases and cases.case_activity_events (V17).
 */
@Repository
public class ExceptionCaseRepository {

    public record RuleGovernanceMetadata(
            String ruleId,
            String severity,
            boolean waivable
    ) {}

    public record UpsertResult(
            ExceptionCaseRecord record,
            boolean newlyCreated
    ) {}

    private final JdbcTemplate jdbc;

    public ExceptionCaseRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<RuleGovernanceMetadata> findRuleGovernanceMetadata(String ruleId) {
        return jdbc.query("""
                SELECT rule_id, severity, waivable
                FROM compliance.rules
                WHERE rule_id = ?
                """,
                (rs, rowNum) -> new RuleGovernanceMetadata(
                        rs.getString("rule_id"),
                        rs.getString("severity"),
                        rs.getBoolean("waivable")
                ),
                ruleId
        ).stream().findFirst();
    }

    public UpsertResult upsertActiveCase(
            String originType,
            UUID originRefId,
            String dedupKey,
            String companyId,
            String ruleId,
            Integer ruleVersionNum,
            String verdictOutcome,
            String severity,
            boolean waivable,
            Instant slaDueAt,
            int incrementCount,
            String summaryText,
            Instant nowUtc
    ) {
        Timestamp slaTs = Timestamp.from(slaDueAt);
        Timestamp nowTs = Timestamp.from(nowUtc);
        List<UpsertResult> rows = jdbc.query("""
                INSERT INTO cases.exception_cases (
                    origin_type, origin_ref_id, dedup_key, company_id, rule_id, rule_version_num,
                    verdict_outcome, severity, waivable, status, sla_due_at, occurrence_count,
                    summary_text, created_at, updated_at, last_seen_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?)
                ON CONFLICT (tenant_id, dedup_key) WHERE status <> 'REMEDIATED_CLOSED'
                DO UPDATE SET
                    origin_ref_id = EXCLUDED.origin_ref_id,
                    verdict_outcome = CASE
                        WHEN cases.exception_cases.verdict_outcome = 'IPI_THREAT' OR EXCLUDED.verdict_outcome = 'IPI_THREAT' THEN 'IPI_THREAT'
                        WHEN cases.exception_cases.verdict_outcome = 'FAIL' OR EXCLUDED.verdict_outcome = 'FAIL' THEN 'FAIL'
                        ELSE EXCLUDED.verdict_outcome
                    END,
                    waivable = (cases.exception_cases.waivable AND EXCLUDED.waivable),
                    occurrence_count = cases.exception_cases.occurrence_count + EXCLUDED.occurrence_count,
                    summary_text = COALESCE(EXCLUDED.summary_text, cases.exception_cases.summary_text),
                    updated_at = EXCLUDED.updated_at,
                    last_seen_at = EXCLUDED.last_seen_at
                RETURNING *, (xmax = 0) AS newly_created
                """,
                (rs, rowNum) -> new UpsertResult(mapRow(rs), rs.getBoolean("newly_created")),
                originType,
                originRefId,
                dedupKey,
                companyId,
                ruleId,
                ruleVersionNum,
                verdictOutcome,
                severity,
                waivable,
                slaTs,
                Math.max(1, incrementCount),
                summaryText,
                nowTs,
                nowTs,
                nowTs
        );
        return rows.getFirst();
    }

    public Optional<ExceptionCaseRecord> findById(UUID caseId) {
        return jdbc.query(
                "SELECT * FROM cases.exception_cases WHERE case_id = ?",
                (rs, rowNum) -> mapRow(rs),
                caseId
        ).stream().findFirst();
    }

    public List<ExceptionCaseRecord> listCases(
            String status,
            String severity,
            String ruleId,
            boolean slaBreachedOnly,
            Instant nowUtc,
            int limit,
            int offset
    ) {
        StringBuilder sql = new StringBuilder("SELECT * FROM cases.exception_cases WHERE 1=1");
        List<Object> params = new ArrayList<>();
        if (status != null && !status.isBlank()) {
            sql.append(" AND status = ?");
            params.add(status.trim());
        }
        if (severity != null && !severity.isBlank()) {
            sql.append(" AND severity = ?");
            params.add(severity.trim());
        }
        if (ruleId != null && !ruleId.isBlank()) {
            sql.append(" AND rule_id = ?");
            params.add(ruleId.trim());
        }
        if (slaBreachedOnly) {
            sql.append(" AND status <> 'REMEDIATED_CLOSED' AND (sla_breached_at IS NOT NULL OR sla_due_at < ?)");
            params.add(Timestamp.from(nowUtc));
        }
        sql.append(" ORDER BY CASE WHEN status = 'REMEDIATED_CLOSED' THEN 1 ELSE 0 END ASC, sla_due_at ASC, created_at DESC LIMIT ? OFFSET ?");
        params.add(limit);
        params.add(offset);
        return jdbc.query(sql.toString(), (rs, rowNum) -> mapRow(rs), params.toArray());
    }

    public int updateAssignmentAndTickets(
            UUID caseId,
            String assigneeSubject,
            String externalTicketsJson,
            Instant nowUtc
    ) {
        return jdbc.update("""
                UPDATE cases.exception_cases
                SET assignee_subject = COALESCE(?, assignee_subject),
                    external_ticket_refs_json = COALESCE(?::jsonb, external_ticket_refs_json),
                    status = CASE WHEN status = 'OPEN' AND ? IS NOT NULL THEN 'IN_TRIAGE' ELSE status END,
                    updated_at = ?
                WHERE case_id = ?
                  AND status <> 'REMEDIATED_CLOSED'
                """,
                assigneeSubject,
                externalTicketsJson,
                assigneeSubject,
                Timestamp.from(nowUtc),
                caseId
        );
    }

    public int updateStatus(UUID caseId, String nextStatus, Instant slaBreachedAt, Instant nowUtc) {
        return jdbc.update("""
                UPDATE cases.exception_cases
                SET status = ?,
                    sla_breached_at = COALESCE(sla_breached_at, ?),
                    updated_at = ?
                WHERE case_id = ?
                """,
                nextStatus,
                slaBreachedAt != null ? Timestamp.from(slaBreachedAt) : null,
                Timestamp.from(nowUtc),
                caseId
        );
    }

    public int updateZ3Remediation(UUID caseId, String z3RemediationJson, Instant nowUtc) {
        return jdbc.update("""
                UPDATE cases.exception_cases
                SET z3_remediation_json = ?::jsonb,
                    updated_at = ?
                WHERE case_id = ?
                """,
                z3RemediationJson,
                Timestamp.from(nowUtc),
                caseId
        );
    }

    public int updateRemediationEvidence(UUID caseId, String evidenceJson, String nextStatus, Instant nowUtc) {
        return jdbc.update("""
                UPDATE cases.exception_cases
                SET remediation_evidence_json = ?::jsonb,
                    status = COALESCE(?, status),
                    updated_at = ?
                WHERE case_id = ?
                  AND status <> 'REMEDIATED_CLOSED'
                """,
                evidenceJson,
                nextStatus,
                Timestamp.from(nowUtc),
                caseId
        );
    }

    public int markClosed(
            UUID caseId,
            UUID verifiedReAuditRefId,
            String closedBy,
            Instant nowUtc
    ) {
        Timestamp ts = Timestamp.from(nowUtc);
        return jdbc.update("""
                UPDATE cases.exception_cases
                SET status = 'REMEDIATED_CLOSED',
                    verified_re_audit_ref_id = ?,
                    closed_by = ?,
                    closed_at = ?,
                    updated_at = ?
                WHERE case_id = ?
                  AND status <> 'REMEDIATED_CLOSED'
                """,
                verifiedReAuditRefId,
                closedBy,
                ts,
                ts,
                caseId
        );
    }

    public int reopenIfWaivedActive(UUID caseId, Instant nowUtc) {
        return jdbc.update("""
                UPDATE cases.exception_cases
                SET status = 'OPEN',
                    updated_at = ?
                WHERE case_id = ?
                  AND status = 'WAIVED_ACTIVE'
                """,
                Timestamp.from(nowUtc),
                caseId
        );
    }

    public void insertActivityEvent(
            UUID caseId,
            String eventType,
            String actorSubject,
            String detailsJson,
            Instant nowUtc
    ) {
        jdbc.update("""
                INSERT INTO cases.case_activity_events (case_id, event_type, actor_subject, details_json, created_at)
                VALUES (?, ?, ?, ?::jsonb, ?)
                """,
                caseId,
                eventType,
                actorSubject,
                detailsJson != null ? detailsJson : "{}",
                Timestamp.from(nowUtc)
        );
    }

    public List<CaseActivityEventRecord> listActivityEvents(UUID caseId) {
        return jdbc.query("""
                SELECT activity_id, tenant_id, case_id, event_type, actor_subject, details_json::text AS details_json, created_at
                FROM cases.case_activity_events
                WHERE case_id = ?
                ORDER BY created_at ASC, activity_id ASC
                """,
                (rs, rowNum) -> new CaseActivityEventRecord(
                        rs.getObject("activity_id", UUID.class),
                        rs.getString("tenant_id"),
                        rs.getObject("case_id", UUID.class),
                        rs.getString("event_type"),
                        rs.getString("actor_subject"),
                        rs.getString("details_json"),
                        rs.getTimestamp("created_at").toInstant()
                ),
                caseId
        );
    }

    private static ExceptionCaseRecord mapRow(ResultSet rs) throws SQLException {
        Timestamp breached = rs.getTimestamp("sla_breached_at");
        Timestamp closed = rs.getTimestamp("closed_at");
        return new ExceptionCaseRecord(
                rs.getObject("case_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getString("origin_type"),
                rs.getObject("origin_ref_id", UUID.class),
                rs.getString("dedup_key"),
                rs.getString("company_id"),
                rs.getString("rule_id"),
                rs.getObject("rule_version_num", Integer.class),
                rs.getString("verdict_outcome"),
                rs.getString("severity"),
                rs.getBoolean("waivable"),
                rs.getString("status"),
                rs.getTimestamp("sla_due_at").toInstant(),
                breached != null ? breached.toInstant() : null,
                rs.getString("assignee_subject"),
                rs.getInt("occurrence_count"),
                rs.getString("summary_text"),
                rs.getString("z3_remediation_json"),
                rs.getString("remediation_evidence_json"),
                rs.getString("external_ticket_refs_json"),
                rs.getObject("verified_re_audit_ref_id", UUID.class),
                rs.getString("closed_by"),
                closed != null ? closed.toInstant() : null,
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                rs.getTimestamp("last_seen_at").toInstant()
        );
    }
}

