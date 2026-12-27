-- ============================================================================
-- V18: Signed Outbound Webhooks & Delivery Outbox (Phase 1e: BC4 / BC7 / ADR-007)
--
-- PostgreSQL 18 notes:
--   - Uses native uuidv7() surrogate primary keys (matching V1-V17).
--   - Uses TEXT tenant_id with InitPlan-cached FORCE ROW LEVEL SECURITY.
--   - Enforces strict https:// target URLs at the DB constraint layer.
--   - Stores AES-256-GCM encrypted HMAC signing secrets (never plaintext).
--   - No DELETE grant on kfs_app_user: subscriptions soft-delete via status='DELETED'
--     and deliveries retain full audit/DLQ lineage.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Runtime Role Readiness Check (matching V13-V17; no static passwords)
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
-- 1. webhooks Schema & webhooks.subscriptions
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS webhooks;

CREATE TABLE IF NOT EXISTS webhooks.subscriptions (
    subscription_id    UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id          TEXT NOT NULL
                       DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                       CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    name               TEXT NOT NULL
                       CHECK (btrim(name) <> '' AND length(name) <= 128),
    target_url         TEXT NOT NULL
                       CHECK (target_url ~ '^https://' AND length(target_url) <= 2048),
    event_types        TEXT[] NOT NULL
                       CHECK (cardinality(event_types) >= 1 AND cardinality(event_types) <= 32),
    secret_ciphertext  BYTEA NOT NULL,
    secret_iv          BYTEA NOT NULL CHECK (octet_length(secret_iv) = 12),
    secret_kek_version TEXT NOT NULL DEFAULT 'v1' CHECK (btrim(secret_kek_version) <> ''),
    secret_prefix      TEXT NOT NULL CHECK (btrim(secret_prefix) <> '' AND length(secret_prefix) <= 32),
    status             TEXT NOT NULL DEFAULT 'ACTIVE'
                       CHECK (status IN ('ACTIVE', 'PAUSED', 'DELETED')),
    created_by         TEXT NOT NULL CHECK (btrim(created_by) <> ''),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at         TIMESTAMPTZ,
    CONSTRAINT chk_webhook_sub_deleted_at CHECK (
        status <> 'DELETED' OR deleted_at IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_webhook_subs_tenant_status
    ON webhooks.subscriptions (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_webhook_subs_active_events
    ON webhooks.subscriptions USING GIN (event_types)
    WHERE status = 'ACTIVE';

ALTER TABLE webhooks.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhooks.subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS webhook_subscriptions_tenant_isolation ON webhooks.subscriptions;
CREATE POLICY webhook_subscriptions_tenant_isolation ON webhooks.subscriptions
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON TABLE webhooks.subscriptions FROM PUBLIC, kfs_app_user;
GRANT USAGE ON SCHEMA webhooks TO kfs_app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE webhooks.subscriptions TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 2. webhooks.deliveries (Durable SKIP LOCKED Outbox + DLQ)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS webhooks.deliveries (
    delivery_id      UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id        TEXT NOT NULL
                     DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                     CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    subscription_id  UUID NOT NULL REFERENCES webhooks.subscriptions(subscription_id),
    event_id         UUID NOT NULL,
    event_type       TEXT NOT NULL CHECK (btrim(event_type) <> '' AND length(event_type) <= 64),
    payload_jcs_json TEXT NOT NULL
                     CHECK (btrim(payload_jcs_json) <> '' AND octet_length(payload_jcs_json) <= 65536),
    status           TEXT NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING', 'PROCESSING', 'DELIVERED', 'RETRY_SCHEDULED', 'DEAD_LETTERED')),
    attempts         INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts     INT NOT NULL DEFAULT 8 CHECK (max_attempts BETWEEN 1 AND 16),
    next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_by        TEXT,
    locked_at        TIMESTAMPTZ,
    last_http_status INT CHECK (last_http_status IS NULL OR (last_http_status BETWEEN 100 AND 599)),
    last_error       TEXT,
    delivered_at     TIMESTAMPTZ,
    dead_lettered_at TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_webhook_delivery_tenant_sub_event UNIQUE (tenant_id, subscription_id, event_id),
    CONSTRAINT chk_webhook_delivery_delivered_at CHECK (
        status <> 'DELIVERED' OR delivered_at IS NOT NULL
    ),
    CONSTRAINT chk_webhook_delivery_dlq_at CHECK (
        status <> 'DEAD_LETTERED' OR dead_lettered_at IS NOT NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due
    ON webhooks.deliveries (tenant_id, next_attempt_at ASC, created_at ASC)
    WHERE status IN ('PENDING', 'RETRY_SCHEDULED');

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_stale_lock
    ON webhooks.deliveries (locked_at ASC)
    WHERE status = 'PROCESSING';

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_dlq
    ON webhooks.deliveries (tenant_id, dead_lettered_at DESC)
    WHERE status = 'DEAD_LETTERED';

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_tenant_sub_created
    ON webhooks.deliveries (tenant_id, subscription_id, created_at DESC);

ALTER TABLE webhooks.deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhooks.deliveries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS webhook_deliveries_tenant_isolation ON webhooks.deliveries;
CREATE POLICY webhook_deliveries_tenant_isolation ON webhooks.deliveries
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON TABLE webhooks.deliveries FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE webhooks.deliveries TO kfs_app_user;

