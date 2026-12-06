package com.kfs.assistant;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class KnowledgeBaseRepository {

    public record KnowledgeChunkRow(
            UUID chunkId,
            String sourceKind,
            String tenantId,
            List<String> roleAcl,
            String ruleId,
            String ruleStatus,
            LocalDate validFrom,
            LocalDate validTo,
            String sectionTitle,
            String content,
            String metadataJson,
            double rrfScore
    ) {}

    private final JdbcTemplate jdbc;

    public KnowledgeBaseRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public UUID upsertRegulationChunk(
            UUID ruleVersionId,
            String ruleId,
            int versionNum,
            String ruleStatus,
            LocalDate validFrom,
            LocalDate validTo,
            String sectionTitle,
            String content,
            String metadataJson,
            String vectorLiteral
    ) {
        jdbc.queryForObject("SELECT set_config('app.bypass_rls', 'true', true)", String.class);
        String daterangeExpr = buildDaterangeLiteral(validFrom, validTo);

        Optional<UUID> existing = jdbc.query("""
                SELECT chunk_id FROM rag.knowledge_chunks
                WHERE source_kind = 'REGULATION'
                  AND metadata->>'ruleVersionId' = ?
                LIMIT 1
                """,
                (rs, rn) -> rs.getObject("chunk_id", UUID.class),
                ruleVersionId.toString()
        ).stream().findFirst();

        if (existing.isPresent()) {
            UUID chunkId = existing.get();
            jdbc.update("""
                    UPDATE rag.knowledge_chunks
                    SET rule_status = ?,
                        valid_period = ?::daterange,
                        section_title = ?,
                        content = ?,
                        embedding = ?::vector,
                        metadata = ?::jsonb
                    WHERE chunk_id = ?
                    """,
                    ruleStatus, daterangeExpr, sectionTitle, content, vectorLiteral, metadataJson, chunkId
            );
            return chunkId;
        }

        return jdbc.queryForObject("""
                INSERT INTO rag.knowledge_chunks (
                    source_kind, tenant_id, role_acl, rule_id, rule_status,
                    valid_period, section_title, content, embedding, metadata
                )
                VALUES ('REGULATION', 'GLOBAL', ARRAY['ALL'], ?, ?, ?::daterange, ?, ?, ?::vector, ?::jsonb)
                RETURNING chunk_id
                """,
                UUID.class,
                ruleId, ruleStatus, daterangeExpr, sectionTitle, content, vectorLiteral, metadataJson
        );
    }

    /**
     * Inserts a tenant-scoped company policy chunk under FORCE ROW LEVEL SECURITY
     * (without bypass_rls) using transaction-local app.tenant_id.
     */
    @Transactional
    public UUID insertCompanyPolicyChunk(
            String tenantId,
            List<String> roleAcl,
            LocalDate validFrom,
            LocalDate validTo,
            String sectionTitle,
            String content,
            String metadataJson,
            String vectorLiteral
    ) {
        jdbc.execute("SET LOCAL ROLE kfs_rag_user");
        jdbc.queryForObject("SELECT set_config('app.bypass_rls', 'false', true)", String.class);
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)", String.class, tenantId);

        String daterangeExpr = buildDaterangeLiteral(validFrom, validTo);
        List<String> effectiveRoles = (roleAcl == null || roleAcl.isEmpty()) ? List.of("ALL") : roleAcl;

        return jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    INSERT INTO rag.knowledge_chunks (
                        source_kind, tenant_id, role_acl, rule_id, rule_status,
                        valid_period, section_title, content, embedding, metadata
                    )
                    VALUES ('COMPANY_POLICY', ?, ?, NULL, 'ACTIVE', ?::daterange, ?, ?, ?::vector, ?::jsonb)
                    RETURNING chunk_id
                    """);
            ps.setString(1, tenantId);
            ps.setArray(2, con.createArrayOf("text", effectiveRoles.toArray(String[]::new)));
            ps.setString(3, daterangeExpr);
            ps.setString(4, sectionTitle != null ? sectionTitle : "");
            ps.setString(5, content);
            ps.setString(6, vectorLiteral);
            ps.setString(7, metadataJson != null ? metadataJson : "{}");
            return ps;
        }, rs -> {
            if (!rs.next()) {
                throw new IllegalStateException("Insert company policy chunk returned no ID");
            }
            return rs.getObject(1, UUID.class);
        });
    }

    /**
     * Hybrid pgvector 0.8+ HNSW (iterative_scan = relaxed_order) + GIN tsvector Reciprocal Rank Fusion (RRF)
     * executed under PostgreSQL FORCE ROW LEVEL SECURITY.
     */
    @Transactional(readOnly = true)
    public List<KnowledgeChunkRow> searchHybridRrf(
            String tenantId,
            String role,
            String queryText,
            String queryVectorLiteral,
            LocalDate asOfDate,
            boolean includeHistory,
            int limit
    ) {
        String effectiveTenant = (tenantId == null || tenantId.isBlank()) ? "GLOBAL" : tenantId.trim();
        String effectiveRole = (role == null || role.isBlank()) ? "ALL" : role.trim();
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        int topK = Math.max(1, Math.min(limit, 25));

        jdbc.execute("SET LOCAL ROLE kfs_rag_user");
        jdbc.queryForObject("SELECT set_config('app.bypass_rls', 'false', true)", String.class);
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)", String.class, effectiveTenant);
        jdbc.queryForObject("SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true)", String.class);

        String[] allowedStatuses = includeHistory
                ? new String[]{"ACTIVE", "SUPERSEDED", "REPEALED"}
                : new String[]{"ACTIVE"};
        java.sql.Date sqlDate = java.sql.Date.valueOf(effectiveDate);

        return jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    WITH vec_ranked AS (
                        SELECT chunk_id,
                               ROW_NUMBER() OVER (ORDER BY embedding <=> ?::vector) AS v_rank
                        FROM rag.knowledge_chunks
                        WHERE valid_period @> ?::date
                          AND rule_status = ANY(?)
                          AND (? = 'ADMIN' OR 'ALL' = ANY(role_acl) OR ? = ANY(role_acl))
                          AND embedding IS NOT NULL
                        ORDER BY embedding <=> ?::vector
                        LIMIT 40
                    ),
                    fts_ranked AS (
                        SELECT chunk_id,
                               ROW_NUMBER() OVER (
                                   ORDER BY ts_rank_cd(fts, websearch_to_tsquery('english', ?)) DESC
                               ) AS f_rank
                        FROM rag.knowledge_chunks
                        WHERE valid_period @> ?::date
                          AND rule_status = ANY(?)
                          AND (? = 'ADMIN' OR 'ALL' = ANY(role_acl) OR ? = ANY(role_acl))
                          AND fts @@ websearch_to_tsquery('english', ?)
                        LIMIT 40
                    )
                    SELECT kc.chunk_id,
                           kc.source_kind,
                           kc.tenant_id,
                           kc.role_acl,
                           kc.rule_id,
                           kc.rule_status,
                           lower(kc.valid_period) AS valid_from,
                           upper(kc.valid_period) AS valid_to,
                           kc.section_title,
                           kc.content,
                           kc.metadata::text AS metadata_json,
                           (COALESCE(1.0 / (60.0 + v.v_rank), 0.0) + COALESCE(1.0 / (60.0 + f.f_rank), 0.0)) AS rrf_score
                    FROM rag.knowledge_chunks kc
                    LEFT JOIN vec_ranked v ON v.chunk_id = kc.chunk_id
                    LEFT JOIN fts_ranked f ON f.chunk_id = kc.chunk_id
                    WHERE v.chunk_id IS NOT NULL OR f.chunk_id IS NOT NULL
                    ORDER BY rrf_score DESC, kc.chunk_id ASC
                    LIMIT ?
                    """);
            Array statusArray = con.createArrayOf("text", allowedStatuses);
            ps.setString(1, queryVectorLiteral);
            ps.setDate(2, sqlDate);
            ps.setArray(3, statusArray);
            ps.setString(4, effectiveRole);
            ps.setString(5, effectiveRole);
            ps.setString(6, queryVectorLiteral);

            ps.setString(7, queryText);
            ps.setDate(8, sqlDate);
            ps.setArray(9, statusArray);
            ps.setString(10, effectiveRole);
            ps.setString(11, effectiveRole);
            ps.setString(12, queryText);

            ps.setInt(13, topK);
            return ps;
        }, this::mapRow);
    }

    @Transactional(readOnly = true)
    public List<KnowledgeChunkRow> listVisibleChunks(String tenantId, LocalDate asOfDate, boolean includeHistory) {
        String effectiveTenant = (tenantId == null || tenantId.isBlank()) ? "GLOBAL" : tenantId.trim();
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        jdbc.execute("SET LOCAL ROLE kfs_rag_user");
        jdbc.queryForObject("SELECT set_config('app.bypass_rls', 'false', true)", String.class);
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)", String.class, effectiveTenant);

        String[] allowedStatuses = includeHistory
                ? new String[]{"ACTIVE", "SUPERSEDED", "REPEALED"}
                : new String[]{"ACTIVE"};
        java.sql.Date sqlDate = java.sql.Date.valueOf(effectiveDate);

        return jdbc.query(con -> {
            var ps = con.prepareStatement("""
                    SELECT chunk_id, source_kind, tenant_id, role_acl, rule_id, rule_status,
                           lower(valid_period) AS valid_from,
                           upper(valid_period) AS valid_to,
                           section_title, content, metadata::text AS metadata_json,
                           0.0 AS rrf_score
                    FROM rag.knowledge_chunks
                    WHERE valid_period @> ?::date
                      AND rule_status = ANY(?)
                    ORDER BY created_at DESC, chunk_id ASC
                    LIMIT 100
                    """);
            ps.setDate(1, sqlDate);
            ps.setArray(2, con.createArrayOf("text", allowedStatuses));
            return ps;
        }, this::mapRow);
    }

    private KnowledgeChunkRow mapRow(ResultSet rs, int rowNum) throws SQLException {
        Array roleArr = rs.getArray("role_acl");
        List<String> roles = roleArr != null
                ? Arrays.asList((String[]) roleArr.getArray())
                : List.of("ALL");
        java.sql.Date vf = rs.getDate("valid_from");
        java.sql.Date vt = rs.getDate("valid_to");
        return new KnowledgeChunkRow(
                rs.getObject("chunk_id", UUID.class),
                rs.getString("source_kind"),
                rs.getString("tenant_id"),
                roles,
                rs.getString("rule_id"),
                rs.getString("rule_status"),
                vf != null ? vf.toLocalDate() : null,
                vt != null ? vt.toLocalDate() : null,
                rs.getString("section_title"),
                rs.getString("content"),
                rs.getString("metadata_json"),
                rs.getDouble("rrf_score")
        );
    }

    private static String buildDaterangeLiteral(LocalDate from, LocalDate to) {
        String lo = from != null ? from.toString() : LocalDate.now().toString();
        String hi = to != null ? to.toString() : "";
        return "[" + lo + "," + hi + ")";
    }
}

