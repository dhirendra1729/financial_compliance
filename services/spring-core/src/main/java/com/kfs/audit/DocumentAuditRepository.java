package com.kfs.audit;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class DocumentAuditRepository {

    private final JdbcTemplate jdbc;

    public DocumentAuditRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public UUID insertAudit(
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
            UUID parentRunId
    ) {
        return jdbc.queryForObject("""
                INSERT INTO cases.document_audits (
                    company_id, company_type, target_state, as_of_date,
                    overall_verdict, doc_sha256, ipi_flags_jsonb, missing_fields_jsonb,
                    facts_jsonb, trace_jsonb, parent_run_id
                )
                VALUES (?, ?, ?, ?::date, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?::jsonb, ?)
                RETURNING audit_run_id
                """,
                UUID.class,
                companyId,
                companyType,
                targetState,
                java.sql.Date.valueOf(asOfDate),
                overallVerdict,
                docSha256,
                ipiFlagsJson != null ? ipiFlagsJson : "[]",
                missingFieldsJson != null ? missingFieldsJson : "[]",
                factsJson != null ? factsJson : "{}",
                traceJson,
                parentRunId
        );
    }

    public Optional<DocumentAuditRecord> findById(UUID auditRunId) {
        return jdbc.query("""
                SELECT * FROM cases.document_audits WHERE audit_run_id = ?
                """, this::mapRow, auditRunId).stream().findFirst();
    }

    public java.util.List<DocumentAuditRecord> findRecent(int limit) {
        int lim = Math.max(1, Math.min(limit, 100));
        return jdbc.query("""
                SELECT * FROM cases.document_audits
                ORDER BY created_at DESC, audit_run_id DESC
                LIMIT ?
                """, this::mapRow, lim);
    }

    public java.util.List<DocumentAuditRecord> findRootAuditsAsOf(String companyId) {
        if (companyId != null && !companyId.isBlank()) {
            return jdbc.query("""
                    SELECT * FROM cases.document_audits
                    WHERE company_id = ? AND parent_run_id IS NULL
                    ORDER BY created_at ASC, audit_run_id ASC
                    """, this::mapRow, companyId);
        }
        return jdbc.query("""
                SELECT * FROM cases.document_audits
                WHERE parent_run_id IS NULL
                ORDER BY created_at ASC, audit_run_id ASC
                """, this::mapRow);
    }

    private DocumentAuditRecord mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new DocumentAuditRecord(
                rs.getObject("audit_run_id", UUID.class),
                rs.getString("company_id"),
                rs.getString("company_type"),
                rs.getString("target_state"),
                rs.getDate("as_of_date").toLocalDate(),
                rs.getString("overall_verdict"),
                rs.getString("doc_sha256"),
                rs.getString("ipi_flags_jsonb"),
                rs.getString("missing_fields_jsonb"),
                rs.getString("facts_jsonb"),
                rs.getString("trace_jsonb"),
                rs.getObject("parent_run_id", UUID.class),
                rs.getTimestamp("created_at").toInstant()
        );
    }
}

