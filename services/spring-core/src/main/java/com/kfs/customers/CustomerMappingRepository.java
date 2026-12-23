package com.kfs.customers;

import java.io.StringReader;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import javax.sql.DataSource;
import org.postgresql.PGConnection;
import org.postgresql.copy.CopyManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceUtils;
import org.springframework.stereotype.Repository;

@Repository
public class CustomerMappingRepository {

    public record CanonicalRecordRow(
            UUID recordId,
            UUID batchId,
            String companyId,
            String customerPseudonymToken,
            String customerState,
            LocalDate asOfDate,
            String canonicalPayloadJson,
            String schemaStatus
    ) {}

    public record QuarantineRow(
            int rowNumber,
            String reason,
            String rawLine,
            String redactedSummaryJson,
            boolean piiRedacted
    ) {
        public QuarantineRow(int rowNumber, String reason, String rawLine) {
            this(rowNumber, reason, rawLine, null, true);
        }
    }

    private final JdbcTemplate jdbc;
    private final DataSource dataSource;

    public CustomerMappingRepository(JdbcTemplate jdbc, DataSource dataSource) {
        this.jdbc = jdbc;
        this.dataSource = dataSource;
    }

    public int nextMappingVersion(String companyId) {
        Integer max = jdbc.queryForObject(
                "SELECT COALESCE(MAX(version_num), 0) FROM customers.company_data_mappings WHERE company_id = ?",
                Integer.class, companyId);
        return (max != null ? max : 0) + 1;
    }

    public UUID insertMapping(
            String companyId,
            int versionNum,
            String sourceType,
            String headerAllowlistJson,
            String dateFormat,
            String jsonataExpr
    ) {
        return jdbc.queryForObject("""
                INSERT INTO customers.company_data_mappings (
                    company_id, version_num, source_type, header_allowlist_map, date_format, jsonata_expr
                )
                VALUES (?, ?, ?, ?::jsonb, ?, ?)
                RETURNING mapping_id
                """,
                UUID.class,
                companyId, versionNum, sourceType, headerAllowlistJson,
                dateFormat != null ? dateFormat : "dd/MM/yyyy",
                jsonataExpr
        );
    }

    public Optional<CustomerMappingRecord> findLatestMapping(String companyId) {
        return jdbc.query("""
                SELECT * FROM customers.company_data_mappings
                WHERE company_id = ?
                ORDER BY version_num DESC
                LIMIT 1
                """, this::mapMappingRow, companyId).stream().findFirst();
    }

    public void createBatchRun(
            UUID batchId,
            String companyId,
            String companyType,
            String sourceType,
            UUID mappingId,
            LocalDate asOfDate,
            int totalRows,
            int validRows,
            int quarantinedRows
    ) {
        jdbc.update("""
                INSERT INTO customers.batch_runs (
                    batch_id, company_id, company_type, source_type, mapping_id,
                    as_of_date, status, total_rows, valid_rows, quarantined_rows
                )
                VALUES (?, ?, ?, ?, ?, ?::date, 'INGESTED', ?, ?, ?)
                """,
                batchId, companyId, companyType, sourceType, mappingId,
                java.sql.Date.valueOf(asOfDate), totalRows, validRows, quarantinedRows
        );
    }

    public void insertCanonicalRecordsBatch(List<CanonicalRecordRow> rows) {
        if (rows.isEmpty()) return;
        jdbc.batchUpdate("""
                INSERT INTO customers.canonical_records (
                    batch_id, record_id, company_id, customer_pseudonym_token,
                    customer_state, as_of_date, canonical_payload, schema_status
                )
                VALUES (?, ?, ?, ?, ?, ?::date, ?::jsonb, ?)
                """,
                rows,
                1000,
                (PreparedStatement ps, CanonicalRecordRow row) -> {
                    ps.setObject(1, row.batchId());
                    ps.setObject(2, row.recordId());
                    ps.setString(3, row.companyId());
                    ps.setString(4, row.customerPseudonymToken());
                    ps.setString(5, row.customerState());
                    ps.setDate(6, java.sql.Date.valueOf(row.asOfDate()));
                    ps.setString(7, row.canonicalPayloadJson());
                    ps.setString(8, row.schemaStatus());
                }
        );
    }

    public void insertQuarantineRows(UUID batchId, List<QuarantineRow> rows) {
        if (rows.isEmpty()) return;
        jdbc.batchUpdate("""
                INSERT INTO customers.mapping_quarantine_rows (
                    batch_id, row_number, reason, raw_line, redacted_summary, pii_redacted
                )
                VALUES (?, ?, ?, ?, ?::jsonb, ?)
                """,
                rows,
                500,
                (PreparedStatement ps, QuarantineRow row) -> {
                    ps.setObject(1, batchId);
                    ps.setInt(2, row.rowNumber());
                    ps.setString(3, row.reason());
                    ps.setString(4, row.rawLine() != null ? row.rawLine() : "[REDACTED]");
                    ps.setString(5, row.redactedSummaryJson());
                    ps.setBoolean(6, row.piiRedacted());
                }
        );
    }

    /**
     * Loads CSV via PostgreSQL 18 COPY ... ON_ERROR 'ignore', REJECT_LIMIT into a transaction-scoped
     * TEMP table, then bulk-inserts into customers.pg18_copy_staging so FORCE RLS WITH CHECK is enforced.
     */
    public long copyIntoPg18StagingWithOnErrorIgnore(String stagingCsvWithoutHeader, int rejectLimit) {
        if (stagingCsvWithoutHeader == null || stagingCsvWithoutHeader.isEmpty()) {
            return 0L;
        }
        String tempTable = "tmp_pg18_staging_" + UUID.randomUUID().toString().replace("-", "");
        String cols = """
                batch_id, row_ref, customer_id, customer_state,
                sanctioned_raw, apr_raw, disbursal_raw, extra_json
                """;
        String copySql = """
                COPY %s (%s) FROM STDIN WITH (
                    FORMAT csv,
                    ON_ERROR 'ignore',
                    REJECT_LIMIT %d,
                    LOG_VERBOSITY 'silent'
                )
                """.formatted(tempTable, cols, Math.max(1, rejectLimit));
        String insertSql = "INSERT INTO customers.pg18_copy_staging (" + cols + ") SELECT " + cols + " FROM " + tempTable;

        Connection conn = DataSourceUtils.getConnection(dataSource);
        boolean managedLocalTx = false;
        try {
            if (!DataSourceUtils.isConnectionTransactional(conn, dataSource) && conn.getAutoCommit()) {
                conn.setAutoCommit(false);
                managedLocalTx = true;
            }
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE TEMP TABLE " + tempTable
                        + " (LIKE customers.pg18_copy_staging INCLUDING DEFAULTS) ON COMMIT DROP");
            }
            PGConnection pgConn = conn.unwrap(PGConnection.class);
            CopyManager copyManager = pgConn.getCopyAPI();
            long copied = copyManager.copyIn(copySql, new StringReader(stagingCsvWithoutHeader));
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
            throw new IllegalStateException("PostgreSQL 18 COPY ON_ERROR staging failed: " + ex.getMessage(), ex);
        } finally {
            if (managedLocalTx) {
                try {
                    conn.setAutoCommit(true);
                } catch (SQLException ignored) {}
            }
            DataSourceUtils.releaseConnection(conn, dataSource);
        }
    }

    public List<Map<String, Object>> findQuarantinedRows(UUID batchId) {
        return jdbc.queryForList("""
                SELECT quarantine_id, row_number, reason, raw_line, redacted_summary,
                       pii_redacted, expires_at, created_at
                FROM customers.mapping_quarantine_rows
                WHERE batch_id = ?
                ORDER BY row_number
                """, batchId);
    }

    /**
     * Deletes expired quarantine rows for the active tenant under FORCE ROW LEVEL SECURITY.
     */
    public int deleteExpiredQuarantineRows(String tenantId, Instant nowUtc) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        Instant cutoff = nowUtc != null ? nowUtc : Instant.now();
        return jdbc.update("""
                DELETE FROM customers.mapping_quarantine_rows
                WHERE expires_at <= ?
                """, Timestamp.from(cutoff));
    }

    private CustomerMappingRecord mapMappingRow(ResultSet rs, int rowNum) throws SQLException {
        return new CustomerMappingRecord(
                rs.getObject("mapping_id", UUID.class),
                rs.getString("company_id"),
                rs.getInt("version_num"),
                rs.getString("source_type"),
                rs.getString("header_allowlist_map"),
                rs.getString("date_format"),
                rs.getString("jsonata_expr"),
                rs.getString("schema_version"),
                rs.getTimestamp("created_at").toInstant()
        );
    }
}

