package com.kfs.ruleset;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class RuleRepository {

    private final JdbcTemplate jdbc;

    public RuleRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void upsertRuleHeader(String ruleId, String issuer, String jurisdiction, String domainPack, String title) {
        jdbc.update("""
                INSERT INTO compliance.rules (rule_id, issuer, jurisdiction, domain_pack, title)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (rule_id) DO UPDATE
                SET issuer = EXCLUDED.issuer,
                    jurisdiction = EXCLUDED.jurisdiction,
                    domain_pack = EXCLUDED.domain_pack,
                    title = EXCLUDED.title
                """, ruleId, issuer, jurisdiction, domainPack, title);
    }

    public void upsertRuleHeader(
            String ruleId,
            String issuer,
            String jurisdiction,
            String domainPack,
            String title,
            String severity,
            boolean waivable
    ) {
        String safeSeverity = switch (severity != null ? severity.trim().toUpperCase() : "HIGH") {
            case "CRITICAL", "HIGH", "MEDIUM", "LOW" -> severity.trim().toUpperCase();
            default -> throw new IllegalArgumentException("Invalid rule severity: " + severity);
        };
        jdbc.update("""
                INSERT INTO compliance.rules (rule_id, issuer, jurisdiction, domain_pack, title, severity, waivable)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (rule_id) DO UPDATE
                SET issuer = EXCLUDED.issuer,
                    jurisdiction = EXCLUDED.jurisdiction,
                    domain_pack = EXCLUDED.domain_pack,
                    title = EXCLUDED.title,
                    severity = EXCLUDED.severity,
                    waivable = EXCLUDED.waivable
                """, ruleId, issuer, jurisdiction, domainPack, title, safeSeverity, waivable);
    }

    public int nextVersionNum(String ruleId) {
        Integer max = jdbc.queryForObject(
                "SELECT COALESCE(MAX(version_num), 0) FROM compliance.rule_versions WHERE rule_id = ?",
                Integer.class, ruleId);
        return (max != null ? max : 0) + 1;
    }

    public UUID insertVersion(
            String ruleId,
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
            String createdBy
    ) {
        String daterangeExpr = buildDaterangeLiteral(validFrom, validTo);
        String effectiveCreator = (createdBy == null || createdBy.isBlank()) ? "SYSTEM_LEGACY" : createdBy.trim();
        return jdbc.queryForObject("""
                INSERT INTO compliance.rule_versions (
                    rule_id, version_num, status, valid_period, supersedes_version_id,
                    amendment_type, citation_ref, source_text,
                    applicability_ast, rule_ast, ast_sha256,
                    deo_gen_fixtures_jsonb, compile_metrics_jsonb, created_by
                )
                VALUES (?, ?, ?, ?::daterange, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?::jsonb, ?::jsonb, ?)
                RETURNING rule_version_id
                """,
                UUID.class,
                ruleId, versionNum, status, daterangeExpr, supersedesVersionId,
                amendmentType != null ? amendmentType : "ORIGINAL",
                citationRef, sourceText,
                applicabilityAstJson, ruleAstJson, astSha256,
                deoGenFixturesJson != null ? deoGenFixturesJson : "[]",
                compileMetricsJson != null ? compileMetricsJson : "{}",
                effectiveCreator);
    }

    public void insertCitationEdge(UUID fromRuleVersionId, String edgeType, String targetRef) {
        jdbc.update("""
                INSERT INTO compliance.rule_citation_edges (from_rule_version_id, edge_type, target_ref)
                VALUES (?, ?, ?)
                """, fromRuleVersionId, edgeType, targetRef);
    }

    public Optional<RuleVersionRecord> findVersionById(UUID versionId) {
        List<RuleVersionRecord> rows = jdbc.query("""
                SELECT rv.*, r.issuer, r.jurisdiction, r.domain_pack, r.title,
                       lower(rv.valid_period) AS valid_from,
                       upper(rv.valid_period) AS valid_to
                FROM compliance.rule_versions rv
                JOIN compliance.rules r ON r.rule_id = rv.rule_id
                WHERE rv.rule_version_id = ?
                """, this::mapRow, versionId);
        return rows.stream().findFirst();
    }

    public Optional<RuleVersionRecord> findVersionByRuleAndVersion(String ruleId, int versionNum) {
        List<RuleVersionRecord> rows = jdbc.query("""
                SELECT rv.*, r.issuer, r.jurisdiction, r.domain_pack, r.title,
                       lower(rv.valid_period) AS valid_from,
                       upper(rv.valid_period) AS valid_to
                FROM compliance.rule_versions rv
                JOIN compliance.rules r ON r.rule_id = rv.rule_id
                WHERE rv.rule_id = ? AND rv.version_num = ?
                """, this::mapRow, ruleId, versionNum);
        return rows.stream().findFirst();
    }

    public List<RuleVersionRecord> findReviewQueue() {
        return jdbc.query("""
                SELECT rv.*, r.issuer, r.jurisdiction, r.domain_pack, r.title,
                       lower(rv.valid_period) AS valid_from,
                       upper(rv.valid_period) AS valid_to
                FROM compliance.rule_versions rv
                JOIN compliance.rules r ON r.rule_id = rv.rule_id
                WHERE rv.status IN ('DRAFT', 'REVIEW_PENDING', 'APPROVED')
                ORDER BY rv.recorded_at DESC
                """, this::mapRow);
    }

    public List<RuleVersionRecord> findActiveRulesAsOf(LocalDate asOfDate) {
        return jdbc.query("""
                SELECT DISTINCT ON (r.rule_id)
                       rv.*, r.issuer, r.jurisdiction, r.domain_pack, r.title,
                       lower(rv.valid_period) AS valid_from,
                       upper(rv.valid_period) AS valid_to
                FROM compliance.rule_versions rv
                JOIN compliance.rules r ON r.rule_id = rv.rule_id
                WHERE rv.status IN ('ACTIVE', 'SUPERSEDED', 'REPEALED')
                  AND rv.valid_period @> ?::date
                ORDER BY r.rule_id, rv.version_num DESC
                """, this::mapRow, java.sql.Date.valueOf(asOfDate));
    }

    public Optional<RuleVersionRecord> findActiveRuleForUpdate(String ruleId) {
        List<RuleVersionRecord> rows = jdbc.query("""
                SELECT rv.*, r.issuer, r.jurisdiction, r.domain_pack, r.title,
                       lower(rv.valid_period) AS valid_from,
                       upper(rv.valid_period) AS valid_to
                FROM compliance.rule_versions rv
                JOIN compliance.rules r ON r.rule_id = rv.rule_id
                WHERE rv.rule_id = ? AND rv.status = 'ACTIVE'
                ORDER BY rv.version_num DESC
                LIMIT 1
                FOR UPDATE
                """, this::mapRow, ruleId);
        return rows.stream().findFirst();
    }

    public void supersedeVersion(UUID priorVersionId, LocalDate cutoverDate) {
        jdbc.update("""
                UPDATE compliance.rule_versions
                SET status = 'SUPERSEDED',
                    valid_period = daterange(lower(valid_period), ?::date, '[)')
                WHERE rule_version_id = ?
                """, java.sql.Date.valueOf(cutoverDate), priorVersionId);
    }

    public void approveVersion(UUID versionId, String approvedBy, String reviewNotes) {
        jdbc.update("""
                UPDATE compliance.rule_versions
                SET status = 'APPROVED',
                    approved_by = ?,
                    approved_at = now(),
                    review_notes = ?
                WHERE rule_version_id = ?
                """, approvedBy, reviewNotes, versionId);
    }

    public void activateVersion(UUID versionId, String activatedBy, String reviewNotes) {
        jdbc.update("""
                UPDATE compliance.rule_versions
                SET status = 'ACTIVE',
                    activated_by = ?,
                    review_notes = COALESCE(?, review_notes)
                WHERE rule_version_id = ?
                """, activatedBy, reviewNotes, versionId);
    }

    public void repealVersion(UUID versionId, LocalDate repealDate, String actor, String reviewNotes) {
        jdbc.update("""
                UPDATE compliance.rule_versions
                SET status = 'REPEALED',
                    valid_period = daterange(lower(valid_period), ?::date, '[)'),
                    review_notes = COALESCE(?, review_notes)
                WHERE rule_version_id = ?
                """, java.sql.Date.valueOf(repealDate), reviewNotes, versionId);
    }

    public void notifyRuleActivated(String ruleId) {
        jdbc.queryForObject("SELECT pg_notify('rule_version_activated', ?)", Object.class, ruleId);
    }

    private static String buildDaterangeLiteral(LocalDate from, LocalDate to) {
        String lo = from != null ? from.toString() : LocalDate.now().toString();
        String hi = to != null ? to.toString() : "";
        return "[" + lo + "," + hi + ")";
    }

    private RuleVersionRecord mapRow(ResultSet rs, int rowNum) throws SQLException {
        java.sql.Date vf = rs.getDate("valid_from");
        java.sql.Date vt = rs.getDate("valid_to");
        java.sql.Timestamp appAt = rs.getTimestamp("approved_at");
        return new RuleVersionRecord(
                rs.getObject("rule_version_id", UUID.class),
                rs.getString("rule_id"),
                rs.getString("issuer"),
                rs.getString("jurisdiction"),
                rs.getString("domain_pack"),
                rs.getString("title"),
                rs.getInt("version_num"),
                rs.getString("status"),
                vf != null ? vf.toLocalDate() : null,
                vt != null ? vt.toLocalDate() : null,
                rs.getObject("supersedes_version_id", UUID.class),
                rs.getString("amendment_type"),
                rs.getString("citation_ref"),
                rs.getString("source_text"),
                rs.getString("applicability_ast"),
                rs.getString("rule_ast"),
                rs.getString("ast_sha256"),
                rs.getString("deo_gen_fixtures_jsonb"),
                rs.getString("compile_metrics_jsonb"),
                rs.getString("approved_by"),
                appAt != null ? appAt.toInstant() : null,
                rs.getString("review_notes"),
                rs.getString("tenant_id"),
                rs.getString("created_by"),
                rs.getString("activated_by")
        );
    }
}
