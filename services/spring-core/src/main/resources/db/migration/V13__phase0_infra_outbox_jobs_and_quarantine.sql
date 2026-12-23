-- ============================================================================
-- V13: Phase 0 Part B Infrastructure Hardening
--      1. audit.tessera_outbox (GAP-08 continuous automated Tessera anchoring)
--      2. jobs schema & jobs.async_jobs (GAP-11 durable PG SKIP LOCKED queue)
--      3. customers.mapping_quarantine_rows PII redaction & TTL metadata (GAP-10)
--      4. Dedicated runtime LOGIN NOBYPASSRLS role readiness verification
--
-- PostgreSQL 18.7 notes:
--   - Uses native uuidv7() primary keys (matching V3/V5/V8).
--   - Wraps current_setting('app.tenant_id', true) in (SELECT ...) InitPlans
--     for fail-closed, high-performance FORCE ROW LEVEL SECURITY (matching V11/V12).
--   - No static passwords are embedded in migrations.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Runtime Role Readiness Check (No Static Passwords in Migrations)
-- ----------------------------------------------------------------------------
-- kfs_app_user intentionally remains NOLOGIN NOBYPASSRLS so existing tests
-- executing `SET ROLE kfs_app_user` continue to work unchanged.
-- For production/Compose deployments, provision a dedicated LOGIN role
-- (NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS) via POSTGRES_INITDB_ARGS /
-- init script using an injected secret, then execute:
--   GRANT kfs_app_user TO <runtime_login_role>;
-- Do NOT embed a static password via ALTER ROLE kfs_app_user LOGIN PASSWORD ...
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
-- 1. audit.tessera_outbox (GAP-08: Continuous Automated Tessera Anchoring)
-- ----------------------------------------------------------------------------
-- NOTE: Unlike audit.audit_events and audit.tessera_anchors (which are WORM
-- append-only tables with forbid_mutation() triggers), audit.tessera_outbox is
-- a mutable operational delivery queue supporting retries, leases, and status
-- transitions via FOR UPDATE SKIP LOCKED.
-- A hard FK to audit.audit_events(event_id) is intentionally omitted here so
-- anchoring outbox records remain decoupled under RLS and retry lifecycles;
-- idempotency per tenant/event is enforced via UNIQUE (tenant_id, event_id).
CREATE TABLE IF NOT EXISTS audit.tessera_outbox (
    outbox_id        UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id        VARCHAR(64) NOT NULL
                     DEFAULT NULLIF(current_setting('app.tenant_id', true), ''),
    chain_id         VARCHAR(128) NOT NULL,
    event_id         UUID NOT NULL,
    payload_sha256   CHAR(64) NOT NULL,
    status           VARCHAR(24) NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING', 'PROCESSING', 'ANCHORED', 'FAILED')),
    attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts     INTEGER NOT NULL DEFAULT 10 CHECK (max_attempts > 0),
    last_error       TEXT,
    next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    anchored_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_tessera_outbox_tenant_event UNIQUE (tenant_id, event_id)
);

COMMENT ON TABLE audit.tessera_outbox IS
    'Transactional outbox for continuous automated Tessera Merkle anchoring (GAP-08). Mutable queue, not WORM.';

-- Partial polling index for FOR UPDATE SKIP LOCKED workers
CREATE INDEX IF NOT EXISTS idx_tessera_outbox_poll
    ON audit.tessera_outbox (next_attempt_at, created_at)
    WHERE status IN ('PENDING', 'FAILED');

-- Tenant-leading composite index for RLS-scoped status queries and dashboards
CREATE INDEX IF NOT EXISTS idx_tessera_outbox_tenant_status_next
    ON audit.tessera_outbox (tenant_id, status, next_attempt_at, created_at);

ALTER TABLE audit.tessera_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.tessera_outbox FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tessera_outbox_tenant_isolation ON audit.tessera_outbox;
CREATE POLICY tessera_outbox_tenant_isolation ON audit.tessera_outbox
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

GRANT SELECT, INSERT, UPDATE, DELETE ON audit.tessera_outbox TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 2. jobs Schema & jobs.async_jobs (GAP-11: Durable PG SKIP LOCKED Job Queue)
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS jobs;

CREATE TABLE IF NOT EXISTS jobs.async_jobs (
    job_id         UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id      VARCHAR(64) NOT NULL
                   DEFAULT NULLIF(current_setting('app.tenant_id', true), ''),
    job_type       VARCHAR(64) NOT NULL
                   CHECK (job_type IN ('BATCH_AUDIT', 'CHANGE_DIFF', 'RULE_COMPILE', 'DOCUMENT_AUDIT')),
    status         VARCHAR(24) NOT NULL DEFAULT 'QUEUED'
                   CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
    payload_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
    result_json    JSONB,
    error_code     VARCHAR(64),
    error_message  TEXT,
    requested_by   VARCHAR(128),
    attempts       INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts   INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
    locked_by      VARCHAR(128),
    locked_at      TIMESTAMPTZ,
    run_after      TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at     TIMESTAMPTZ,
    finished_at    TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE jobs.async_jobs IS
    'Durable PostgreSQL async job queue using FOR UPDATE SKIP LOCKED (GAP-11).';

-- Partial dequeue index for FOR UPDATE SKIP LOCKED workers
CREATE INDEX IF NOT EXISTS idx_async_jobs_dequeue
    ON jobs.async_jobs (run_after, created_at)
    WHERE status = 'QUEUED';

-- Tenant-leading history index for per-tenant job status listings
CREATE INDEX IF NOT EXISTS idx_async_jobs_tenant_created
    ON jobs.async_jobs (tenant_id, created_at DESC);

-- Partial lease-reaper index for recovering stale RUNNING jobs
CREATE INDEX IF NOT EXISTS idx_async_jobs_running_locked_at
    ON jobs.async_jobs (locked_at)
    WHERE status = 'RUNNING';

ALTER TABLE jobs.async_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs.async_jobs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS async_jobs_tenant_isolation ON jobs.async_jobs;
CREATE POLICY async_jobs_tenant_isolation ON jobs.async_jobs
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

GRANT USAGE ON SCHEMA jobs TO kfs_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON jobs.async_jobs TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 3. Quarantine PII Redaction & TTL Metadata (GAP-10)
-- ----------------------------------------------------------------------------
-- Backward compatibility: raw_line stays TEXT NOT NULL so existing INSERT/SELECT
-- code (CustomerMappingRepository) and tests continue working unmodified.
-- Setting DEFAULT '[REDACTED]' supports new writers that omit raw_line.
-- Application code MUST store redacted placeholders (e.g. '[REDACTED]') in
-- raw_line and non-PII diagnostic metadata in redacted_summary; any optional
-- encrypted raw payload MUST be stored in raw_line_encrypted with
-- raw_line_kek_version.
ALTER TABLE customers.mapping_quarantine_rows
    ALTER COLUMN raw_line SET DEFAULT '[REDACTED]';

ALTER TABLE customers.mapping_quarantine_rows
    ADD COLUMN IF NOT EXISTS redacted_summary     JSONB,
    ADD COLUMN IF NOT EXISTS pii_redacted         BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS raw_line_encrypted   BYTEA,
    ADD COLUMN IF NOT EXISTS raw_line_kek_version VARCHAR(32),
    ADD COLUMN IF NOT EXISTS expires_at           TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days');

COMMENT ON COLUMN customers.mapping_quarantine_rows.raw_line IS
    'Legacy/redacted-only field. Do NOT store plaintext PII here; application writes MUST store redacted placeholders (e.g. ''[REDACTED]'') plus structured non-PII metadata in redacted_summary. Retained as NOT NULL (default ''[REDACTED]'') for backward compatibility.';

COMMENT ON COLUMN customers.mapping_quarantine_rows.redacted_summary IS
    'Non-PII structured error/drift summary (e.g. column names, error code, field count) for debugging quarantined rows.';

COMMENT ON COLUMN customers.mapping_quarantine_rows.pii_redacted IS
    'Indicates whether raw_line has been scrubbed of plaintext PII. Defaults to true for new redacted writes.';

COMMENT ON COLUMN customers.mapping_quarantine_rows.raw_line_encrypted IS
    'Optional envelope-encrypted raw row bytes when regulated retention is explicitly enabled.';

COMMENT ON COLUMN customers.mapping_quarantine_rows.raw_line_kek_version IS
    'Key-encryption-key version used to wrap raw_line_encrypted.';

COMMENT ON COLUMN customers.mapping_quarantine_rows.expires_at IS
    'Retention TTL timestamp for automated purge of quarantined rows (default: now() + 30 days).';

-- Partial cleanup index (immutable predicate required by PostgreSQL; cannot use now())
CREATE INDEX IF NOT EXISTS idx_mapping_quarantine_expires_at
    ON customers.mapping_quarantine_rows (expires_at)
    WHERE expires_at IS NOT NULL;
