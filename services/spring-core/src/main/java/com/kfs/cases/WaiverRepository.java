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
 * FORCE-RLS-scoped repository for cases.waiver_requests (V17).
 */
@Repository
public class WaiverRepository {

    private final JdbcTemplate jdbc;

    public WaiverRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public WaiverRequestRecord insertRequest(
            UUID caseId,
            String ruleId,
            String scopeKey,
            String justification,
            String compensatingControl,
            String requestedBy,
            Instant expiresAt,
            Instant nowUtc
    ) {
        return jdbc.queryForObject("""
                INSERT INTO cases.waiver_requests (
                    case_id, rule_id, scope_key, justification, compensating_control,
                    requested_by, status, created_at, expires_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
                RETURNING *
                """,
                (rs, rowNum) -> mapRow(rs),
                caseId,
                ruleId,
                scopeKey,
                justification,
                compensatingControl,
                requestedBy,
                Timestamp.from(nowUtc),
                Timestamp.from(expiresAt)
        );
    }

    public Optional<WaiverRequestRecord> findById(UUID waiverId) {
        return jdbc.query(
                "SELECT * FROM cases.waiver_requests WHERE waiver_id = ?",
                (rs, rowNum) -> mapRow(rs),
                waiverId
        ).stream().findFirst();
    }

    public List<WaiverRequestRecord> listByCase(UUID caseId) {
        return jdbc.query(
                "SELECT * FROM cases.waiver_requests WHERE case_id = ? ORDER BY created_at DESC",
                (rs, rowNum) -> mapRow(rs),
                caseId
        );
    }

    public List<WaiverRequestRecord> listWaivers(String status, String ruleId, int limit, int offset) {
        StringBuilder sql = new StringBuilder("SELECT * FROM cases.waiver_requests WHERE 1=1");
        List<Object> params = new ArrayList<>();
        if (status != null && !status.isBlank()) {
            sql.append(" AND status = ?");
            params.add(status.trim());
        }
        if (ruleId != null && !ruleId.isBlank()) {
            sql.append(" AND rule_id = ?");
            params.add(ruleId.trim());
        }
        sql.append(" ORDER BY created_at DESC LIMIT ? OFFSET ?");
        params.add(limit);
        params.add(offset);
        return jdbc.query(sql.toString(), (rs, rowNum) -> mapRow(rs), params.toArray());
    }

    public Optional<WaiverRequestRecord> transitionStatusAtomic(
            UUID waiverId,
            String expectedStatus,
            String nextStatus,
            String approverSubject,
            String reviewNotes,
            Instant decidedAt
    ) {
        List<WaiverRequestRecord> rows = jdbc.query("""
                UPDATE cases.waiver_requests
                SET status = ?,
                    approver_subject = COALESCE(?, approver_subject),
                    review_notes = COALESCE(?, review_notes),
                    decided_at = ?
                WHERE waiver_id = ?
                  AND status = ?
                RETURNING *
                """,
                (rs, rowNum) -> mapRow(rs),
                nextStatus,
                approverSubject,
                reviewNotes,
                Timestamp.from(decidedAt),
                waiverId,
                expectedStatus
        );
        return rows.stream().findFirst();
    }

    public Optional<WaiverRequestRecord> findActiveApprovedWaiver(
            String ruleId,
            String companyId,
            Instant nowUtc
    ) {
        String effectiveCompany = (companyId == null || companyId.isBlank()) ? "*" : companyId.trim();
        return jdbc.query("""
                SELECT *
                FROM cases.waiver_requests
                WHERE status = 'APPROVED'
                  AND rule_id = ?
                  AND (scope_key = ? OR scope_key = '*')
                  AND expires_at > ?
                ORDER BY CASE WHEN scope_key = '*' THEN 1 ELSE 0 END ASC, expires_at DESC
                LIMIT 1
                """,
                (rs, rowNum) -> mapRow(rs),
                ruleId,
                effectiveCompany,
                Timestamp.from(nowUtc)
        ).stream().findFirst();
    }

    public List<WaiverRequestRecord> expireOverdueApprovedWaivers(Instant nowUtc) {
        Timestamp ts = Timestamp.from(nowUtc);
        return jdbc.query("""
                UPDATE cases.waiver_requests
                SET status = 'EXPIRED',
                    decided_at = COALESCE(decided_at, ?)
                WHERE status = 'APPROVED'
                  AND expires_at <= ?
                RETURNING *
                """,
                (rs, rowNum) -> mapRow(rs),
                ts,
                ts
        );
    }

    private static WaiverRequestRecord mapRow(ResultSet rs) throws SQLException {
        Timestamp decided = rs.getTimestamp("decided_at");
        return new WaiverRequestRecord(
                rs.getObject("waiver_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getObject("case_id", UUID.class),
                rs.getString("rule_id"),
                rs.getString("scope_key"),
                rs.getString("justification"),
                rs.getString("compensating_control"),
                rs.getString("requested_by"),
                rs.getString("approver_subject"),
                rs.getString("review_notes"),
                rs.getString("status"),
                rs.getTimestamp("created_at").toInstant(),
                decided != null ? decided.toInstant() : null,
                rs.getTimestamp("expires_at").toInstant()
        );
    }
}

