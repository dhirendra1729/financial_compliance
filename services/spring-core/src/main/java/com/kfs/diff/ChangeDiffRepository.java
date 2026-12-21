package com.kfs.diff;

import com.kfs.batch.BatchComplianceRepository;
import java.io.StringReader;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import javax.sql.DataSource;
import org.postgresql.PGConnection;
import org.postgresql.copy.CopyManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceUtils;
import org.springframework.stereotype.Repository;

@Repository
public class ChangeDiffRepository {

    public record ChangeDiffRunRow(
            UUID diffId,
            String ruleId,
            int fromVersion,
            int toVersion,
            LocalDate asOfDate,
            int totalDocDiffs,
            int totalBatchDiffs,
            int changedCount,
            Instant createdAt
    ) {}

    public record ChangeDiffItemRow(
            UUID itemId,
            UUID diffId,
            String surface,
            UUID sourceRefId,
            UUID newRefId,
            String ruleId,
            String oldVerdict,
            String newVerdict,
            boolean changed,
            String deltaSummary,
            Instant createdAt
    ) {}

    public record PriorBatchVerdictRow(
            UUID verdictId,
            UUID batchId,
            UUID recordId,
            String companyId,
            String companyType,
            String customerPseudonymToken,
            String customerState,
            LocalDate originalAsOfDate,
            String canonicalPayloadJson,
            String oldVerdict
    ) {}

    public record DiffItemInsert(
            UUID diffId,
            String surface,
            UUID sourceRefId,
            UUID newRefId,
            String ruleId,
            String oldVerdict,
            String newVerdict,
            boolean changed,
            String deltaSummary
    ) {}

    private final JdbcTemplate jdbc;
    private final DataSource dataSource;

    public ChangeDiffRepository(JdbcTemplate jdbc, DataSource dataSource) {
        this.jdbc = jdbc;
        this.dataSource = dataSource;
    }

    public UUID insertDiffRun(String ruleId, int fromVersion, int toVersion, LocalDate asOfDate) {
        return jdbc.queryForObject("""
                INSERT INTO compliance.change_diff_runs (rule_id, from_version, to_version, as_of_date)
                VALUES (?, ?, ?, ?::date)
                RETURNING diff_id
                """,
                UUID.class,
                ruleId,
                fromVersion,
                toVersion,
                java.sql.Date.valueOf(asOfDate)
        );
    }

    public void updateDiffCounts(UUID diffId, int totalDocDiffs, int totalBatchDiffs, int changedCount) {
        jdbc.update("""
                UPDATE compliance.change_diff_runs
                SET total_doc_diffs = ?,
                    total_batch_diffs = ?,
                    changed_count = ?
                WHERE diff_id = ?
                """, totalDocDiffs, totalBatchDiffs, changedCount, diffId);
    }

    public void insertDiffItems(List<DiffItemInsert> items) {
        if (items == null || items.isEmpty()) {
            return;
        }
        jdbc.batchUpdate("""
                INSERT INTO compliance.change_diff_items (
                    diff_id, surface, source_ref_id, new_ref_id, rule_id,
                    old_verdict, new_verdict, changed, delta_summary
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                items,
                500,
                (ps, item) -> {
                    ps.setObject(1, item.diffId());
                    ps.setString(2, item.surface());
                    ps.setObject(3, item.sourceRefId());
                    ps.setObject(4, item.newRefId());
                    ps.setString(5, item.ruleId());
                    ps.setString(6, item.oldVerdict());
                    ps.setString(7, item.newVerdict());
                    ps.setBoolean(8, item.changed());
                    ps.setString(9, item.deltaSummary());
                }
        );
    }

    public Optional<ChangeDiffRunRow> findDiffRun(UUID diffId) {
        return jdbc.query("""
                SELECT * FROM compliance.change_diff_runs WHERE diff_id = ?
                """, this::mapRunRow, diffId).stream().findFirst();
    }

    public List<ChangeDiffRunRow> findRecentDiffRuns(int limit) {
        int lim = Math.max(1, Math.min(limit, 100));
        return jdbc.query("""
                SELECT * FROM compliance.change_diff_runs
                ORDER BY created_at DESC
                LIMIT ?
                """, this::mapRunRow, lim);
    }

    public List<ChangeDiffItemRow> findDiffItems(UUID diffId) {
        return jdbc.query("""
                SELECT * FROM compliance.change_diff_items
                WHERE diff_id = ?
                ORDER BY surface ASC, changed DESC, created_at ASC, item_id ASC
                """, this::mapItemRow, diffId);
    }

    /**
     * Keyset seek pagination over historical rule_version_num rows without SQL OFFSET.
     */
    public List<PriorBatchVerdictRow> fetchPriorVerdictsKeysetChunk(
            String ruleId,
            int fromVersion,
            String companyId,
            UUID lastVerdictId,
            int limit
    ) {
        UUID cursor = lastVerdictId != null ? lastVerdictId : BatchComplianceRepository.ZERO_UUID;
        if (companyId != null && !companyId.isBlank()) {
            return jdbc.query("""
                    SELECT rv.verdict_id, rv.batch_id, rv.record_id, cr.company_id,
                           br.company_type, rv.customer_pseudonym_token, cr.customer_state,
                           cr.as_of_date, cr.canonical_payload::text AS canonical_payload,
                           rv.verdict AS old_verdict
                    FROM customers.record_verdicts rv
                    JOIN customers.canonical_records cr ON cr.record_id = rv.record_id
                    JOIN customers.batch_runs br ON br.batch_id = rv.batch_id
                    WHERE rv.rule_id = ?
                      AND rv.rule_version_num = ?
                      AND br.company_id = ?
                      AND rv.verdict_id > ?
                    ORDER BY rv.verdict_id ASC
                    LIMIT ?
                    """, this::mapPriorVerdictRow, ruleId, fromVersion, companyId, cursor, limit);
        }
        return jdbc.query("""
                SELECT rv.verdict_id, rv.batch_id, rv.record_id, cr.company_id,
                       br.company_type, rv.customer_pseudonym_token, cr.customer_state,
                       cr.as_of_date, cr.canonical_payload::text AS canonical_payload,
                       rv.verdict AS old_verdict
                FROM customers.record_verdicts rv
                JOIN customers.canonical_records cr ON cr.record_id = rv.record_id
                JOIN customers.batch_runs br ON br.batch_id = rv.batch_id
                WHERE rv.rule_id = ?
                  AND rv.rule_version_num = ?
                  AND rv.verdict_id > ?
                ORDER BY rv.verdict_id ASC
                LIMIT ?
                """, this::mapPriorVerdictRow, ruleId, fromVersion, cursor, limit);
    }

    public long copyReEvaluatedVerdictsFromCsv(String csvRowsWithoutHeader) {
        if (csvRowsWithoutHeader == null || csvRowsWithoutHeader.isEmpty()) {
            return 0L;
        }
        String tempTable = "tmp_diff_verdicts_" + UUID.randomUUID().toString().replace("-", "");
        String cols = """
                verdict_id, batch_id, record_id, customer_pseudonym_token,
                rule_id, rule_version_num, jurisdiction, verdict,
                quoted_rule, missing_fields_jsonb, parent_verdict_id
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
            throw new IllegalStateException("CopyManager diff verdict copyIn failed: " + ex.getMessage(), ex);
        } finally {
            if (managedLocalTx) {
                try {
                    conn.setAutoCommit(true);
                } catch (SQLException ignored) {}
            }
            DataSourceUtils.releaseConnection(conn, dataSource);
        }
    }

    private ChangeDiffRunRow mapRunRow(ResultSet rs, int rowNum) throws SQLException {
        return new ChangeDiffRunRow(
                rs.getObject("diff_id", UUID.class),
                rs.getString("rule_id"),
                rs.getInt("from_version"),
                rs.getInt("to_version"),
                rs.getDate("as_of_date").toLocalDate(),
                rs.getInt("total_doc_diffs"),
                rs.getInt("total_batch_diffs"),
                rs.getInt("changed_count"),
                rs.getTimestamp("created_at").toInstant()
        );
    }

    private ChangeDiffItemRow mapItemRow(ResultSet rs, int rowNum) throws SQLException {
        return new ChangeDiffItemRow(
                rs.getObject("item_id", UUID.class),
                rs.getObject("diff_id", UUID.class),
                rs.getString("surface"),
                rs.getObject("source_ref_id", UUID.class),
                rs.getObject("new_ref_id", UUID.class),
                rs.getString("rule_id"),
                rs.getString("old_verdict"),
                rs.getString("new_verdict"),
                rs.getBoolean("changed"),
                rs.getString("delta_summary"),
                rs.getTimestamp("created_at").toInstant()
        );
    }

    private PriorBatchVerdictRow mapPriorVerdictRow(ResultSet rs, int rowNum) throws SQLException {
        return new PriorBatchVerdictRow(
                rs.getObject("verdict_id", UUID.class),
                rs.getObject("batch_id", UUID.class),
                rs.getObject("record_id", UUID.class),
                rs.getString("company_id"),
                rs.getString("company_type"),
                rs.getString("customer_pseudonym_token"),
                rs.getString("customer_state"),
                rs.getDate("as_of_date").toLocalDate(),
                rs.getString("canonical_payload"),
                rs.getString("old_verdict")
        );
    }
}

