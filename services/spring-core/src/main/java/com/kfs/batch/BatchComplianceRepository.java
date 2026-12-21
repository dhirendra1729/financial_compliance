package com.kfs.batch;

import java.io.StringReader;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.postgresql.PGConnection;
import org.postgresql.copy.CopyManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceUtils;
import org.springframework.stereotype.Repository;

@Repository
public class BatchComplianceRepository {

    public static final UUID ZERO_UUID = UUID.fromString("00000000-0000-0000-0000-000000000000");

    public record BatchRunRecord(
            UUID batchId,
            String companyId,
            String companyType,
            String sourceType,
            UUID mappingId,
            LocalDate asOfDate,
            String status,
            int totalRows,
            int validRows,
            int quarantinedRows,
            String verdictCountsJson,
            Instant createdAt,
            Instant completedAt
    ) {}

    public record CanonicalRecordChunkRow(
            UUID recordId,
            UUID batchId,
            String companyId,
            String customerPseudonymToken,
            String customerState,
            LocalDate asOfDate,
            String canonicalPayloadJson,
            String schemaStatus
    ) {}

    public record VerdictExportRow(
            UUID verdictId,
            UUID batchId,
            UUID recordId,
            String customerPseudonymToken,
            String ruleId,
            int ruleVersionNum,
            String jurisdiction,
            String verdict,
            String quotedRule,
            String missingFieldsJson
    ) {}

    private final JdbcTemplate jdbc;
    private final DataSource dataSource;

    public BatchComplianceRepository(JdbcTemplate jdbc, DataSource dataSource) {
        this.jdbc = jdbc;
        this.dataSource = dataSource;
    }

    public java.util.Optional<BatchRunRecord> findBatchRun(UUID batchId) {
        return jdbc.query("SELECT * FROM customers.batch_runs WHERE batch_id = ?",
                this::mapBatchRun, batchId).stream().findFirst();
    }

    public List<BatchRunRecord> findRecentBatchRuns(int limit) {
        int lim = Math.max(1, Math.min(limit, 100));
        return jdbc.query("SELECT * FROM customers.batch_runs ORDER BY created_at DESC LIMIT ?",
                this::mapBatchRun, lim);
    }

    public void updateBatchStatus(UUID batchId, String status, String verdictCountsJson) {
        jdbc.update("""
                UPDATE customers.batch_runs
                SET status = ?,
                    verdict_counts_jsonb = COALESCE(?::jsonb, verdict_counts_jsonb),
                    completed_at = CASE WHEN ? IN ('COMPLETED', 'FAILED') THEN now() ELSE completed_at END
                WHERE batch_id = ?
                """, status, verdictCountsJson, status, batchId);
    }

    /**
     * Strictly uses Keyset seek pagination (WHERE batch_id = ? AND record_id > ? ORDER BY record_id LIMIT ?).
     * Never uses SQL OFFSET.
     */
    public List<CanonicalRecordChunkRow> fetchCanonicalKeysetChunk(UUID batchId, UUID lastRecordId, int limit) {
        UUID cursor = lastRecordId != null ? lastRecordId : ZERO_UUID;
        return jdbc.query("""
                SELECT record_id, batch_id, company_id, customer_pseudonym_token,
                       customer_state, as_of_date, canonical_payload::text AS canonical_payload, schema_status
                FROM customers.canonical_records
                WHERE batch_id = ?
                  AND record_id > ?
                ORDER BY record_id ASC
                LIMIT ?
                """,
                (rs, rn) -> new CanonicalRecordChunkRow(
                        rs.getObject("record_id", UUID.class),
                        rs.getObject("batch_id", UUID.class),
                        rs.getString("company_id"),
                        rs.getString("customer_pseudonym_token"),
                        rs.getString("customer_state"),
                        rs.getDate("as_of_date").toLocalDate(),
                        rs.getString("canonical_payload"),
                        rs.getString("schema_status")
                ),
                batchId, cursor, limit
        );
    }

    /**
     * Streams verdicts into a transaction-scoped TEMP table via CopyManager COPY FROM STDIN,
     * then bulk-inserts into customers.record_verdicts so PostgreSQL 18 FORCE ROW LEVEL SECURITY
     * WITH CHECK policies are enforced at COPY speed.
     */
    public long copyVerdictsFromCsv(String csvRowsWithoutHeader) {
        if (csvRowsWithoutHeader == null || csvRowsWithoutHeader.isEmpty()) {
            return 0L;
        }
        String tempTable = "tmp_record_verdicts_" + UUID.randomUUID().toString().replace("-", "");
        String cols = """
                verdict_id, batch_id, record_id, customer_pseudonym_token,
                rule_id, rule_version_num, jurisdiction, verdict,
                quoted_rule, missing_fields_jsonb
                """;
        String copySql = "COPY " + tempTable + " (" + cols + ") FROM STDIN WITH (FORMAT csv)";
        String insertSql = "INSERT INTO customers.record_verdicts (" + cols + ") SELECT " + cols + " FROM " + tempTable;

        Connection conn = DataSourceUtils.getConnection(dataSource);
        boolean managedLocalTx = false;
        try {
            if (!DataSourceUtils.isConnectionTransactional(conn, dataSource) && conn.getAutoCommit()) {
                conn.setAutoCommit(false);
                managedLocalTx = true;
            }
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE TEMP TABLE " + tempTable
                        + " (LIKE customers.record_verdicts INCLUDING DEFAULTS) ON COMMIT DROP");
            }
            PGConnection pgConn = conn.unwrap(PGConnection.class);
            CopyManager copyManager = pgConn.getCopyAPI();
            long copied = copyManager.copyIn(copySql, new StringReader(csvRowsWithoutHeader));
            try (Statement stmt = conn.createStatement()) {
                stmt.executeUpdate(insertSql);
            }
            if (managedLocalTx) {
                conn.commit();
            }
            return copied;
        } catch (Exception ex) {
            if (managedLocalTx) {
                try {
                    conn.rollback();
                } catch (SQLException ignored) {}
            }
            throw new IllegalStateException("CopyManager verdict copyIn failed: " + ex.getMessage(), ex);
        } finally {
            if (managedLocalTx) {
                try {
                    conn.setAutoCommit(true);
                } catch (SQLException ignored) {}
            }
            DataSourceUtils.releaseConnection(conn, dataSource);
        }
    }

    public List<VerdictExportRow> fetchVerdictsKeysetChunk(UUID batchId, UUID lastVerdictId, int limit) {
        UUID cursor = lastVerdictId != null ? lastVerdictId : ZERO_UUID;
        return jdbc.query("""
                SELECT verdict_id, batch_id, record_id, customer_pseudonym_token,
                       rule_id, rule_version_num, jurisdiction, verdict,
                       quoted_rule, missing_fields_jsonb::text AS missing_fields
                FROM customers.record_verdicts
                WHERE batch_id = ?
                  AND verdict_id > ?
                ORDER BY verdict_id ASC
                LIMIT ?
                """,
                (rs, rn) -> new VerdictExportRow(
                        rs.getObject("verdict_id", UUID.class),
                        rs.getObject("batch_id", UUID.class),
                        rs.getObject("record_id", UUID.class),
                        rs.getString("customer_pseudonym_token"),
                        rs.getString("rule_id"),
                        rs.getInt("rule_version_num"),
                        rs.getString("jurisdiction"),
                        rs.getString("verdict"),
                        rs.getString("quoted_rule"),
                        rs.getString("missing_fields")
                ),
                batchId, cursor, limit
        );
    }

    private BatchRunRecord mapBatchRun(ResultSet rs, int rowNum) throws SQLException {
        java.sql.Timestamp completed = rs.getTimestamp("completed_at");
        return new BatchRunRecord(
                rs.getObject("batch_id", UUID.class),
                rs.getString("company_id"),
                rs.getString("company_type"),
                rs.getString("source_type"),
                rs.getObject("mapping_id", UUID.class),
                rs.getDate("as_of_date").toLocalDate(),
                rs.getString("status"),
                rs.getInt("total_rows"),
                rs.getInt("valid_rows"),
                rs.getInt("quarantined_rows"),
                rs.getString("verdict_counts_jsonb"),
                rs.getTimestamp("created_at").toInstant(),
                completed != null ? completed.toInstant() : null
        );
    }
}

