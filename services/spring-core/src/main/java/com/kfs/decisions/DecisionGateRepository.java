package com.kfs.decisions;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * RLS-scoped repository for compliance.decision_idempotency (V16).
 * Relies on PostgreSQL FORCE ROW LEVEL SECURITY and session variable app.tenant_id.
 * Records are immutable once inserted (no UPDATE grant on kfs_app_user).
 */
@Repository
public class DecisionGateRepository {

    public record DecisionIdempotencyRow(
            UUID idempotencyRowId,
            String tenantId,
            String idempotencyKey,
            String requestSha256,
            UUID decisionId,
            UUID auditEventId,
            String overallVerdict,
            String responseJson,
            int latencyMs,
            Instant createdAt,
            Instant expiresAt
    ) {}

    private final JdbcTemplate jdbc;

    public DecisionGateRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Serializes concurrent duplicate requests for the same (tenantId, idempotencyKey) within
     * the active transaction using the 2-arg advisory lock namespace form so it never collides
     * with audit_events 1-arg chain locks.
     */
    public void acquireIdempotencyLock(String tenantId, String idempotencyKey) {
        String lockKey = tenantId + ":" + idempotencyKey;
        jdbc.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtext('kfs.decision.idem'), hashtext(?))",
                Object.class,
                lockKey
        );
    }

    public Optional<DecisionIdempotencyRow> findByIdempotencyKey(String idempotencyKey) {
        return jdbc.query("""
                SELECT idempotency_row_id, tenant_id, idempotency_key, request_sha256,
                       decision_id, audit_event_id, overall_verdict, response_json::text AS response_json,
                       latency_ms, created_at, expires_at
                FROM compliance.decision_idempotency
                WHERE idempotency_key = ?
                  AND expires_at > now()
                """,
                this::mapRow,
                idempotencyKey
        ).stream().findFirst();
    }

    /**
     * Inserts a new immutable idempotency entry under FORCE RLS.
     * Returns empty if a concurrent transaction inserted the same (tenant_id, idempotency_key) first.
     */
    public Optional<DecisionIdempotencyRow> insertIfAbsent(
            String idempotencyKey,
            String requestSha256,
            UUID decisionId,
            UUID auditEventId,
            String overallVerdict,
            String responseJson,
            int latencyMs
    ) {
        List<DecisionIdempotencyRow> inserted = jdbc.query("""
                INSERT INTO compliance.decision_idempotency (
                    idempotency_key, request_sha256, decision_id, audit_event_id,
                    overall_verdict, response_json, latency_ms
                )
                VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)
                ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
                RETURNING idempotency_row_id, tenant_id, idempotency_key, request_sha256,
                          decision_id, audit_event_id, overall_verdict, response_json::text AS response_json,
                          latency_ms, created_at, expires_at
                """,
                this::mapRow,
                idempotencyKey,
                requestSha256,
                decisionId,
                auditEventId,
                overallVerdict,
                responseJson,
                latencyMs
        );
        return inserted.stream().findFirst();
    }

    private DecisionIdempotencyRow mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new DecisionIdempotencyRow(
                rs.getObject("idempotency_row_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getString("idempotency_key"),
                rs.getString("request_sha256"),
                rs.getObject("decision_id", UUID.class),
                rs.getObject("audit_event_id", UUID.class),
                rs.getString("overall_verdict"),
                rs.getString("response_json"),
                rs.getInt("latency_ms"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("expires_at").toInstant()
        );
    }
}
