-- ============================================================================
-- V12: Phase 0 Differential Review Hardening
--      1. Restrict GLOBAL catalog mutations in RLS policies exclusively to
--         app.tenant_id = 'GLOBAL' (preventing cross-tenant repeal/tampering
--         of shared statutory rules & RAG chunks by tenant-scoped officers).
--      2. Scope privacy.customer_identity_vault PRIMARY KEY by (tenant_id,
--         customer_pseudonym_token) to prevent cross-tenant existence oracles
--         and PK collisions on identical (company_id, customer_id) pairs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tighten Write RLS Policies on Shared Statutory Rule Catalog & RAG Chunks
--    SELECT remains (tenant_id = app.tenant_id OR tenant_id = 'GLOBAL').
--    INSERT / UPDATE / DELETE require strictly tenant_id = app.tenant_id.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rules_tenant_insert ON compliance.rules;
CREATE POLICY rules_tenant_insert ON compliance.rules
    FOR INSERT
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rules_tenant_update ON compliance.rules;
CREATE POLICY rules_tenant_update ON compliance.rules
    FOR UPDATE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rules_tenant_delete ON compliance.rules;
CREATE POLICY rules_tenant_delete ON compliance.rules
    FOR DELETE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rule_versions_tenant_insert ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_insert ON compliance.rule_versions
    FOR INSERT
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rule_versions_tenant_update ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_update ON compliance.rule_versions
    FOR UPDATE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rule_versions_tenant_delete ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_delete ON compliance.rule_versions
    FOR DELETE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rule_citation_edges_tenant_insert ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_insert ON compliance.rule_citation_edges
    FOR INSERT
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rule_citation_edges_tenant_update ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_update ON compliance.rule_citation_edges
    FOR UPDATE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rule_citation_edges_tenant_delete ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_delete ON compliance.rule_citation_edges
    FOR DELETE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rag_chunks_insert ON rag.knowledge_chunks;
CREATE POLICY rag_chunks_insert ON rag.knowledge_chunks
    FOR INSERT
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rag_chunks_update ON rag.knowledge_chunks;
CREATE POLICY rag_chunks_update ON rag.knowledge_chunks
    FOR UPDATE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
    WITH CHECK (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS rag_chunks_delete ON rag.knowledge_chunks;
CREATE POLICY rag_chunks_delete ON rag.knowledge_chunks
    FOR DELETE
    USING (
        tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

-- ----------------------------------------------------------------------------
-- 2. Tenant-Scoped Composite Primary Key on privacy.customer_identity_vault
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    pk_cols TEXT;
BEGIN
    SELECT string_agg(a.attname, ',' ORDER BY k.ord)
    INTO pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = 'privacy.customer_identity_vault'::regclass
      AND c.contype = 'p';

    IF pk_cols IS DISTINCT FROM 'tenant_id,customer_pseudonym_token' THEN
        ALTER TABLE privacy.customer_identity_vault
            DROP CONSTRAINT IF EXISTS customer_identity_vault_pkey;
        ALTER TABLE privacy.customer_identity_vault
            ADD CONSTRAINT customer_identity_vault_pkey
            PRIMARY KEY (tenant_id, customer_pseudonym_token);
    END IF;
END $$;
