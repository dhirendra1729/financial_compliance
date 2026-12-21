-- ============================================================================
-- V11: Universal Multi-Tenancy, FORCE ROW LEVEL SECURITY, 4-Eyes Maker-Checker,
--      Privacy Vault Versioning, and Tessera WORM Immutability Hardening
--      (Phase 0 Security Remediation: GAP-02, GAP-03, GAP-04, GAP-05, GAP-08)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tenancy Schema & Anchor Directory
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS tenancy;

CREATE TABLE IF NOT EXISTS tenancy.organizations (
    org_id          TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    deployment_tier TEXT NOT NULL DEFAULT 'GROWTH'
                    CHECK (deployment_tier IN ('GROWTH', 'ENTERPRISE', 'DEDICATED', 'SOVEREIGN_AIRGAP')),
    data_region     TEXT NOT NULL DEFAULT 'IN',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenancy.workspaces (
    workspace_id         TEXT PRIMARY KEY,
    org_id               TEXT NOT NULL REFERENCES tenancy.organizations(org_id),
    parent_workspace_id  TEXT REFERENCES tenancy.workspaces(workspace_id),
    name                 TEXT NOT NULL,
    jurisdiction_default TEXT NOT NULL DEFAULT 'IN',
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tenancy_workspaces_org
    ON tenancy.workspaces (org_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_tenancy_workspaces_parent
    ON tenancy.workspaces (parent_workspace_id)
    WHERE parent_workspace_id IS NOT NULL;

INSERT INTO tenancy.organizations (org_id, name, deployment_tier, data_region)
VALUES ('ORG_DEFAULT', 'Default Organization', 'GROWTH', 'IN')
ON CONFLICT (org_id) DO NOTHING;

INSERT INTO tenancy.workspaces (workspace_id, org_id, parent_workspace_id, name, jurisdiction_default)
VALUES
    ('GLOBAL',       'ORG_DEFAULT', NULL, 'Global Statutory Rule Pack Registry', 'IN'),
    ('TENANT_ALPHA', 'ORG_DEFAULT', NULL, 'Tenant Alpha (Default Workspace)',    'IN'),
    ('TENANT_BETA',  'ORG_DEFAULT', NULL, 'Tenant Beta (Isolation Sandbox)',     'IN')
ON CONFLICT (workspace_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Shared Statutory + Tenant-Customizable Rule Catalog & 4-Eyes Maker-Checker
-- ----------------------------------------------------------------------------
-- Existing central/state packs backfill to 'GLOBAL' so all tenants can read
-- statutory rules while maintaining independent tenant-scoped overrides.
ALTER TABLE compliance.rules
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'GLOBAL';

ALTER TABLE compliance.rule_versions
    ADD COLUMN IF NOT EXISTS tenant_id    TEXT NOT NULL DEFAULT 'GLOBAL',
    ADD COLUMN IF NOT EXISTS created_by   TEXT NOT NULL DEFAULT 'SYSTEM_LEGACY',
    ADD COLUMN IF NOT EXISTS activated_by TEXT;

ALTER TABLE compliance.rule_citation_edges
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'GLOBAL';

-- After metadata backfill, default new rows to the active transaction tenant_id
-- (falling back to 'GLOBAL' only when executed without tenant context by migrations).
ALTER TABLE compliance.rules
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'GLOBAL');

ALTER TABLE compliance.rule_versions
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'GLOBAL');

ALTER TABLE compliance.rule_citation_edges
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'GLOBAL');

-- 4-Eyes Maker-Checker DB-enforced invariant (GAP-04):
-- Human authors can never self-approve their own drafted rule version.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_rule_versions_four_eyes'
          AND conrelid = 'compliance.rule_versions'::regclass
    ) THEN
        ALTER TABLE compliance.rule_versions
            ADD CONSTRAINT chk_rule_versions_four_eyes
            CHECK (
                approved_by IS NULL
                OR created_by = 'SYSTEM_LEGACY'
                OR created_by = 'SYSTEM_PACK_LOADER'
                OR approved_by <> created_by
            );
    END IF;
END $$;

-- Scope UNIQUE (rule_id, version_num) and bitemporal GiST EXCLUDE by tenant_id
-- so Tenant A and Tenant B can independently manage versions of the same rule_id.
ALTER TABLE compliance.rule_versions
    DROP CONSTRAINT IF EXISTS rule_versions_rule_id_version_num_key;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_rule_versions_tenant_rule_ver'
          AND conrelid = 'compliance.rule_versions'::regclass
    ) THEN
        ALTER TABLE compliance.rule_versions
            ADD CONSTRAINT uq_rule_versions_tenant_rule_ver
            UNIQUE (tenant_id, rule_id, version_num);
    END IF;
END $$;

ALTER TABLE compliance.rule_versions
    DROP CONSTRAINT IF EXISTS rule_versions_rule_id_valid_period_excl;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'rule_versions_tenant_rule_valid_period_excl'
          AND conrelid = 'compliance.rule_versions'::regclass
    ) THEN
        ALTER TABLE compliance.rule_versions
            ADD CONSTRAINT rule_versions_tenant_rule_valid_period_excl
            EXCLUDE USING gist (
                tenant_id WITH =,
                rule_id WITH =,
                valid_period WITH &&
            ) WHERE (status = 'ACTIVE');
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Universal tenant_id Columns on All Operational Tables
-- ----------------------------------------------------------------------------
-- compliance.* (tenant-owned diff runs & items)
ALTER TABLE compliance.change_diff_runs
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE compliance.change_diff_runs
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE compliance.change_diff_items
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE compliance.change_diff_items
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

-- cases.*
ALTER TABLE cases.document_audits
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE cases.document_audits
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

-- customers.*
ALTER TABLE customers.company_data_mappings
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE customers.company_data_mappings
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE customers.company_data_mappings
    DROP CONSTRAINT IF EXISTS company_data_mappings_company_id_version_num_key;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_company_data_mappings_tenant_company_ver'
          AND conrelid = 'customers.company_data_mappings'::regclass
    ) THEN
        ALTER TABLE customers.company_data_mappings
            ADD CONSTRAINT uq_company_data_mappings_tenant_company_ver
            UNIQUE (tenant_id, company_id, version_num);
    END IF;
END $$;

ALTER TABLE customers.batch_runs
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE customers.batch_runs
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE customers.canonical_records
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE customers.canonical_records
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE customers.mapping_quarantine_rows
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE customers.mapping_quarantine_rows
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE customers.record_verdicts
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE customers.record_verdicts
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE customers.pg18_copy_staging
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE customers.pg18_copy_staging
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

-- audit.*
ALTER TABLE audit.audit_events
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE audit.audit_events
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE audit.audit_events
    DROP CONSTRAINT IF EXISTS uq_audit_chain_prev;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_audit_chain_prev_tenant'
          AND conrelid = 'audit.audit_events'::regclass
    ) THEN
        ALTER TABLE audit.audit_events
            ADD CONSTRAINT uq_audit_chain_prev_tenant
            UNIQUE (tenant_id, chain_id, prev_hash);
    END IF;
END $$;

ALTER TABLE audit.tessera_anchors
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE audit.tessera_anchors
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

-- privacy.* (Privacy Vault hardening: GAP-05)
ALTER TABLE privacy.customer_identity_vault
    ADD COLUMN IF NOT EXISTS tenant_id   TEXT NOT NULL DEFAULT 'TENANT_ALPHA',
    ADD COLUMN IF NOT EXISTS kek_version TEXT NOT NULL DEFAULT 'v1',
    ADD COLUMN IF NOT EXISTS aad_version SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE privacy.customer_identity_vault
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

-- settings.* (Convert V10 singleton llm_runtime_state to per-tenant rows)
ALTER TABLE settings.llm_api_keys
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';
ALTER TABLE settings.llm_api_keys
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

ALTER TABLE settings.llm_runtime_state
    ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'TENANT_ALPHA';

ALTER TABLE settings.llm_runtime_state
    DROP CONSTRAINT IF EXISTS llm_runtime_state_id_check;

DO $$
DECLARE
    pk_cols TEXT;
BEGIN
    SELECT string_agg(a.attname, ',' ORDER BY k.ord)
    INTO pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = 'settings.llm_runtime_state'::regclass
      AND c.contype = 'p';

    IF pk_cols IS DISTINCT FROM 'tenant_id' THEN
        ALTER TABLE settings.llm_runtime_state
            DROP CONSTRAINT IF EXISTS llm_runtime_state_pkey;
        ALTER TABLE settings.llm_runtime_state
            ADD CONSTRAINT llm_runtime_state_pkey PRIMARY KEY (tenant_id);
    END IF;
END $$;

ALTER TABLE settings.llm_runtime_state
    DROP COLUMN IF EXISTS id;

ALTER TABLE settings.llm_runtime_state
    ALTER COLUMN tenant_id SET DEFAULT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), 'TENANT_ALPHA');

INSERT INTO settings.llm_runtime_state (tenant_id, active_mode)
VALUES
    ('TENANT_ALPHA', 'LOCAL_OLLAMA'),
    ('TENANT_BETA',  'LOCAL_OLLAMA')
ON CONFLICT (tenant_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 4. WORM Immutability Hardening on audit.tessera_anchors (GAP-08)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit.forbid_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION '%.% is append-only and tamper-evident; % is forbidden',
        TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_tessera_anchors_no_update_delete ON audit.tessera_anchors;
CREATE TRIGGER trg_tessera_anchors_no_update_delete
    BEFORE UPDATE OR DELETE ON audit.tessera_anchors
    FOR EACH ROW EXECUTE FUNCTION audit.forbid_mutation();

DROP TRIGGER IF EXISTS trg_tessera_anchors_no_truncate ON audit.tessera_anchors;
CREATE TRIGGER trg_tessera_anchors_no_truncate
    BEFORE TRUNCATE ON audit.tessera_anchors
    FOR EACH STATEMENT EXECUTE FUNCTION audit.forbid_mutation();

-- ----------------------------------------------------------------------------
-- 5. Tenant-Leading Composite B-Tree Indexes for Hot RLS Predicates
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_rules_tenant_rule
    ON compliance.rules (tenant_id, rule_id);

CREATE INDEX IF NOT EXISTS idx_rule_versions_tenant_status_recorded
    ON compliance.rule_versions (tenant_id, status, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_rule_citation_edges_tenant_from
    ON compliance.rule_citation_edges (tenant_id, from_rule_version_id);

CREATE INDEX IF NOT EXISTS idx_change_diff_runs_tenant_created
    ON compliance.change_diff_runs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_change_diff_items_tenant_diff
    ON compliance.change_diff_items (tenant_id, diff_id, surface, changed);

CREATE INDEX IF NOT EXISTS idx_document_audits_tenant_created
    ON cases.document_audits (tenant_id, created_at DESC, audit_run_id DESC);

CREATE INDEX IF NOT EXISTS idx_document_audits_tenant_company_root
    ON cases.document_audits (tenant_id, company_id, created_at ASC)
    WHERE parent_run_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_batch_runs_tenant_created
    ON customers.batch_runs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_canonical_records_tenant_batch_keyset
    ON customers.canonical_records (tenant_id, batch_id, record_id);

CREATE INDEX IF NOT EXISTS idx_mapping_quarantine_tenant_batch
    ON customers.mapping_quarantine_rows (tenant_id, batch_id, row_number);

CREATE INDEX IF NOT EXISTS idx_record_verdicts_tenant_batch_keyset
    ON customers.record_verdicts (tenant_id, batch_id, verdict_id);

CREATE INDEX IF NOT EXISTS idx_record_verdicts_tenant_rule_keyset
    ON customers.record_verdicts (tenant_id, rule_id, rule_version_num, verdict_id);

CREATE INDEX IF NOT EXISTS idx_pg18_copy_staging_tenant_batch
    ON customers.pg18_copy_staging (tenant_id, batch_id);

CREATE INDEX IF NOT EXISTS idx_audit_events_tenant_chain_seq
    ON audit.audit_events (tenant_id, chain_id, seq DESC);

CREATE INDEX IF NOT EXISTS idx_tessera_anchors_tenant_event
    ON audit.tessera_anchors (tenant_id, audit_event_id);

CREATE INDEX IF NOT EXISTS idx_privacy_vault_tenant_token
    ON privacy.customer_identity_vault (tenant_id, customer_pseudonym_token);

CREATE INDEX IF NOT EXISTS idx_llm_api_keys_tenant_created
    ON settings.llm_api_keys (tenant_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 6. Least-Privilege Non-Bypass Runtime Role (kfs_app_user)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kfs_app_user') THEN
        CREATE ROLE kfs_app_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    ELSE
        ALTER ROLE kfs_app_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END $$;

DO $$
BEGIN
    EXECUTE format('GRANT kfs_app_user TO %I', CURRENT_USER);
END $$;

GRANT USAGE ON SCHEMA tenancy, compliance, cases, customers, audit, privacy, settings, rag
    TO kfs_app_user;

-- Directory / Tenancy metadata: read-only for app runtime
GRANT SELECT ON tenancy.organizations, tenancy.workspaces TO kfs_app_user;

-- Mutable operational tables
GRANT SELECT, INSERT, UPDATE, DELETE ON
    compliance.rules,
    compliance.rule_versions,
    compliance.rule_citation_edges,
    compliance.change_diff_runs,
    compliance.change_diff_items,
    cases.document_audits,
    customers.company_data_mappings,
    customers.batch_runs,
    customers.canonical_records,
    customers.mapping_quarantine_rows,
    customers.record_verdicts,
    customers.pg18_copy_staging,
    privacy.customer_identity_vault,
    settings.llm_api_keys,
    settings.llm_runtime_state,
    rag.knowledge_chunks
    TO kfs_app_user;

-- WORM audit tables: strictly SELECT and INSERT (no UPDATE, DELETE, or TRUNCATE)
REVOKE ALL ON audit.audit_events, audit.tessera_anchors FROM kfs_app_user;
GRANT SELECT, INSERT ON audit.audit_events, audit.tessera_anchors TO kfs_app_user;

-- Sequences (including audit.audit_events.seq IDENTITY sequence)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA compliance, cases, customers, audit, privacy, settings, rag
    TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 7. Universal ENABLE + FORCE ROW LEVEL SECURITY (Fail-Closed, InitPlan-Safe)
-- ----------------------------------------------------------------------------

-- 7A. Shared Statutory ('GLOBAL') + Tenant-Scoped Rule Catalog
ALTER TABLE compliance.rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.rules FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rules_tenant_select ON compliance.rules;
CREATE POLICY rules_tenant_select ON compliance.rules
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR tenant_id = 'GLOBAL'
        )
    );

DROP POLICY IF EXISTS rules_tenant_insert ON compliance.rules;
CREATE POLICY rules_tenant_insert ON compliance.rules
    FOR INSERT
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

DROP POLICY IF EXISTS rules_tenant_update ON compliance.rules;
CREATE POLICY rules_tenant_update ON compliance.rules
    FOR UPDATE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    )
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

DROP POLICY IF EXISTS rules_tenant_delete ON compliance.rules;
CREATE POLICY rules_tenant_delete ON compliance.rules
    FOR DELETE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

ALTER TABLE compliance.rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.rule_versions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rule_versions_tenant_select ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_select ON compliance.rule_versions
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR tenant_id = 'GLOBAL'
        )
    );

DROP POLICY IF EXISTS rule_versions_tenant_insert ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_insert ON compliance.rule_versions
    FOR INSERT
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

DROP POLICY IF EXISTS rule_versions_tenant_update ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_update ON compliance.rule_versions
    FOR UPDATE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    )
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

DROP POLICY IF EXISTS rule_versions_tenant_delete ON compliance.rule_versions;
CREATE POLICY rule_versions_tenant_delete ON compliance.rule_versions
    FOR DELETE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

ALTER TABLE compliance.rule_citation_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.rule_citation_edges FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rule_citation_edges_tenant_select ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_select ON compliance.rule_citation_edges
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR tenant_id = 'GLOBAL'
        )
    );

DROP POLICY IF EXISTS rule_citation_edges_tenant_insert ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_insert ON compliance.rule_citation_edges
    FOR INSERT
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

DROP POLICY IF EXISTS rule_citation_edges_tenant_update ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_update ON compliance.rule_citation_edges
    FOR UPDATE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    )
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

DROP POLICY IF EXISTS rule_citation_edges_tenant_delete ON compliance.rule_citation_edges;
CREATE POLICY rule_citation_edges_tenant_delete ON compliance.rule_citation_edges
    FOR DELETE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

-- 7B. RAG Knowledge Chunks (GAP-03: remove app.bypass_rls backdoor & enforce role_acl in SQL RLS)
ALTER TABLE rag.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE rag.knowledge_chunks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rag_tenant_isolation ON rag.knowledge_chunks;
DROP POLICY IF EXISTS rag_chunks_select ON rag.knowledge_chunks;
DROP POLICY IF EXISTS rag_chunks_insert ON rag.knowledge_chunks;
DROP POLICY IF EXISTS rag_chunks_update ON rag.knowledge_chunks;
DROP POLICY IF EXISTS rag_chunks_delete ON rag.knowledge_chunks;

CREATE POLICY rag_chunks_select ON rag.knowledge_chunks
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            (
                source_kind = 'REGULATION'
                AND rule_status <> 'DRAFT'
                AND (
                    tenant_id = 'GLOBAL'
                    OR tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
                )
            )
            OR (
                source_kind = 'COMPANY_POLICY'
                AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
                AND (
                    'ALL' = ANY(role_acl)
                    OR (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER')
                    OR (SELECT NULLIF(current_setting('app.role', true), '')) = ANY(role_acl)
                )
            )
        )
    );

CREATE POLICY rag_chunks_insert ON rag.knowledge_chunks
    FOR INSERT
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                source_kind = 'REGULATION'
                AND tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

CREATE POLICY rag_chunks_update ON rag.knowledge_chunks
    FOR UPDATE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                source_kind = 'REGULATION'
                AND tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    )
    WITH CHECK (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                source_kind = 'REGULATION'
                AND tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

CREATE POLICY rag_chunks_delete ON rag.knowledge_chunks
    FOR DELETE
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            OR (
                source_kind = 'REGULATION'
                AND tenant_id = 'GLOBAL'
                AND (SELECT NULLIF(current_setting('app.role', true), '')) IN ('ADMIN', 'COMPLIANCE_OFFICER', 'APPROVER')
            )
        )
    );

-- 7C. Strictly Tenant-Isolated Operational Tables (14 tables)
DO $$
DECLARE
    tbl TEXT;
    strict_tables TEXT[] := ARRAY[
        'compliance.change_diff_runs',
        'compliance.change_diff_items',
        'cases.document_audits',
        'customers.company_data_mappings',
        'customers.batch_runs',
        'customers.canonical_records',
        'customers.mapping_quarantine_rows',
        'customers.record_verdicts',
        'customers.pg18_copy_staging',
        'audit.audit_events',
        'audit.tessera_anchors',
        'privacy.customer_identity_vault',
        'settings.llm_api_keys',
        'settings.llm_runtime_state'
    ];
BEGIN
    FOREACH tbl IN ARRAY strict_tables LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON %s FOR ALL '
            'USING (tenant_id = (SELECT NULLIF(current_setting(''app.tenant_id'', true), ''''))) '
            'WITH CHECK (tenant_id = (SELECT NULLIF(current_setting(''app.tenant_id'', true), '''')))',
            tbl
        );
    END LOOP;
END $$;
