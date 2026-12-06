package com.kfs.privacy;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class AuditLedgerRepository {

    public record AuditEventRow(
            long seq,
            UUID eventId,
            String chainId,
            String eventType,
            String customerPseudonymToken,
            String ruleId,
            Integer ruleVersionNum,
            String jurisdiction,
            String verdict,
            String missingFieldsJson,
            String fieldHmacsJson,
            String canonicalJcsJson,
            String prevHash,
            String entryHash,
            LocalDate legalRetentionUntil,
            Instant occurredAt
    ) {}

    private final JdbcTemplate jdbc;

    public AuditLedgerRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void acquireChainLock(String chainId) {
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtext(?))", Object.class, chainId);
    }

    public Optional<String> findLatestEntryHash(String chainId) {
        return jdbc.query("""
                SELECT entry_hash FROM audit.audit_events
                WHERE chain_id = ?
                ORDER BY seq DESC
                LIMIT 1
                """,
                (rs, rn) -> rs.getString("entry_hash"),
                chainId
        ).stream().findFirst();
    }

    public AuditEventRow insertEvent(
            UUID eventId,
            String chainId,
            String eventType,
            String customerPseudonymToken,
            String ruleId,
            Integer ruleVersionNum,
            String jurisdiction,
            String verdict,
            String missingFieldsJson,
            String fieldHmacsJson,
            String canonicalJcsJson,
            String prevHash,
            String entryHash,
            LocalDate legalRetentionUntil,
            Instant occurredAt
    ) {
        return jdbc.queryForObject("""
                INSERT INTO audit.audit_events (
                    event_id, chain_id, event_type, customer_pseudonym_token,
                    rule_id, rule_version_num, jurisdiction, verdict,
                    missing_fields_jsonb, field_hmacs_jsonb, canonical_jcs_json,
                    prev_hash, entry_hash, legal_retention_until, occurred_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?)
                RETURNING *
                """,
                this::mapRow,
                eventId,
                chainId,
                eventType,
                customerPseudonymToken,
                ruleId,
                ruleVersionNum,
                jurisdiction,
                verdict,
                missingFieldsJson != null ? missingFieldsJson : "[]",
                fieldHmacsJson != null ? fieldHmacsJson : "{}",
                canonicalJcsJson,
                prevHash,
                entryHash,
                legalRetentionUntil != null ? java.sql.Date.valueOf(legalRetentionUntil) : null,
                java.sql.Timestamp.from(occurredAt)
        );
    }

    public List<AuditEventRow> findChainEvents(String chainId) {
        return jdbc.query("""
                SELECT * FROM audit.audit_events
                WHERE chain_id = ?
                ORDER BY seq ASC
                """, this::mapRow, chainId);
    }

    public record ChainSummaryRow(
            String chainId,
            long eventCount,
            long latestSeq,
            String latestEntryHash,
            Instant lastOccurredAt
    ) {}

    public List<ChainSummaryRow> listChainSummaries() {
        return jdbc.query("""
                SELECT DISTINCT ON (chain_id)
                       chain_id,
                       COUNT(*) OVER (PARTITION BY chain_id) AS event_count,
                       seq AS latest_seq,
                       entry_hash AS latest_entry_hash,
                       occurred_at AS last_occurred_at
                FROM audit.audit_events
                ORDER BY chain_id ASC, seq DESC
                """,
                (rs, rn) -> new ChainSummaryRow(
                        rs.getString("chain_id"),
                        rs.getLong("event_count"),
                        rs.getLong("latest_seq"),
                        rs.getString("latest_entry_hash"),
                        rs.getTimestamp("last_occurred_at").toInstant()
                )
        );
    }

    private AuditEventRow mapRow(ResultSet rs, int rowNum) throws SQLException {
        java.sql.Date ret = rs.getDate("legal_retention_until");
        Integer rver = rs.getObject("rule_version_num") != null ? rs.getInt("rule_version_num") : null;
        return new AuditEventRow(
                rs.getLong("seq"),
                rs.getObject("event_id", UUID.class),
                rs.getString("chain_id"),
                rs.getString("event_type"),
                rs.getString("customer_pseudonym_token"),
                rs.getString("rule_id"),
                rver,
                rs.getString("jurisdiction"),
                rs.getString("verdict"),
                rs.getString("missing_fields_jsonb"),
                rs.getString("field_hmacs_jsonb"),
                rs.getString("canonical_jcs_json"),
                rs.getString("prev_hash"),
                rs.getString("entry_hash"),
                ret != null ? ret.toLocalDate() : null,
                rs.getTimestamp("occurred_at").toInstant()
        );
    }
}

