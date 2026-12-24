-- ============================================================================
-- V16: Pre-Disbursal Decision Idempotency Cache (Phase 1 Part C: GAP-17 core)
--
-- PostgreSQL 18 notes:
--   - Uses native uuidv7() surrogate primary key (matching V1/V3/V5/V8/V13-V15).
--   - Uses TEXT for tenant_id (matching V11/V14/V15).
--   - Wraps current_setting('app.tenant_id', true) in (SELECT ...) InitPlans
--     for fail-closed, InitPlan-cached FORCE ROW LEVEL SECURITY.
--   - Omits a cross-schema FK to audit.audit_events(event_id) to avoid PG RI
--     checks bypassing RLS across schemas/tenants.
--   - Records are immutable once stored: kfs_app_user receives SELECT, INSERT,
--     and DELETE (for TTL expiry cleanup under FORCE RLS), with NO UPDATE.
--   - Fully idempotent: safe to re-run against an already-migrated schema.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Runtime Role Readiness Check (matching V13-V15; no static passwords)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_rolbypassrls BOOLEAN;
    v_rolsuper     BOOLEAN;
BEGIN
    SELECT rolbypassrls, rolsuper
    INTO v_rolbypassrls, v_rolsuper
    FROM pg_roles
    WHERE rolname = 'kfs_app_user';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Required role kfs_app_user does not exist (expected from V11 migration)';
    END IF;

    IF v_rolbypassrls OR v_rolsuper THEN
        RAISE EXCEPTION 'Security invariant violated: kfs_app_user must remain NOSUPERUSER and NOBYPASSRLS';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. compliance.decision_idempotency (GAP-17: Pre-Disbursal Decision Replay)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS compliance.decision_idempotency (
    idempotency_row_id UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id          TEXT NOT NULL
                       DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                       CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    idempotency_key    TEXT NOT NULL
                       CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{1,128}$'),
    request_sha256     CHAR(64) NOT NULL
                       CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
    decision_id        UUID NOT NULL,
    audit_event_id     UUID,
    overall_verdict    TEXT NOT NULL
                       CHECK (overall_verdict IN (
                           'PASS', 'FAIL', 'INDETERMINATE', 'HOLD_FOR_REVIEW', 'NOT_APPLICABLE'
                       )),
    response_json      JSONB NOT NULL
                       CHECK (jsonb_typeof(response_json) = 'object'),
    latency_ms         INTEGER NOT NULL
                       CHECK (latency_ms >= 0),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at         TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
    CONSTRAINT chk_decision_idempotency_expires_after_created CHECK (expires_at > created_at),
    CONSTRAINT uq_decision_idempotency_tenant_key UNIQUE (tenant_id, idempotency_key)
);

COMMENT ON TABLE compliance.decision_idempotency IS
    'Immutable per-tenant idempotency cache for pre-disbursal compliance decisions (GAP-17). Protected by FORCE ROW LEVEL SECURITY; kfs_app_user has SELECT, INSERT, and DELETE (TTL purge) only.';

COMMENT ON COLUMN compliance.decision_idempotency.audit_event_id IS
    'Optional link to audit.audit_events(event_id). Cross-schema FK intentionally omitted because PG RI checks bypass RLS.';

COMMENT ON COLUMN compliance.decision_idempotency.expires_at IS
    'TTL expiry timestamp for automated purge of cached idempotency responses (default: now() + 7 days).';

-- TTL expiry cleanup index
CREATE INDEX IF NOT EXISTS idx_decision_idempotency_expires_at
    ON compliance.decision_idempotency (expires_at);

-- Tenant-leading history index for per-tenant listing/diagnostics
CREATE INDEX IF NOT EXISTS idx_decision_idempotency_tenant_created
    ON compliance.decision_idempotency (tenant_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. FORCE Row-Level Security & Least-Privilege Grants
-- ----------------------------------------------------------------------------
ALTER TABLE compliance.decision_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.decision_idempotency FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS decision_idempotency_tenant_isolation ON compliance.decision_idempotency;
CREATE POLICY decision_idempotency_tenant_isolation ON compliance.decision_idempotency
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

-- Immutable once stored: NO UPDATE grant; DELETE allows TTL purge under FORCE RLS.
REVOKE ALL ON TABLE compliance.decision_idempotency FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT, DELETE ON TABLE compliance.decision_idempotency TO kfs_app_user;
