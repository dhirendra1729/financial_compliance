-- ============================================================================
-- V14: Jurisdiction Packs, Ed25519 Signing Keys, Fact Schemas, and Tenant
--      Pack Subscriptions (Phase 1 Part A: GAP-13 & GAP-14)
--
-- PostgreSQL 18 notes:
--   - Uses native uuidv7() primary keys (matching V1/V3/V5/V8/V13).
--   - Uses TEXT for tenant_id (matching V11 tenancy.workspaces.workspace_id and
--     compliance.rules/rule_versions/rule_citation_edges).
--   - Wraps current_setting('app.tenant_id', true) in (SELECT ...) InitPlans
--     for fail-closed, InitPlan-cached FORCE ROW LEVEL SECURITY.
--   - Global catalog rows use scope = 'GLOBAL' AND tenant_id IS NULL so they
--     are readable by any authenticated tenant (app.tenant_id non-empty) and
--     strictly immutable to kfs_app_user (even if app.tenant_id = 'GLOBAL').
--   - Tenant-scoped rows use scope = 'TENANT' AND tenant_id IS NOT NULL
--     (never 'GLOBAL') and are isolated per tenant for read and write.
--   - manifest_jcs_json is stored as TEXT (not JSONB) to preserve exact
--     RFC 8785 JCS bytes signed by Ed25519.
--   - No static passwords or superuser grants.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Runtime Role Readiness Check (matching V13; no static passwords)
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
-- 1. compliance.pack_signing_keys (Ed25519 Trust Anchor Registry)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS compliance.pack_signing_keys (
    key_id                 TEXT PRIMARY KEY
                           CHECK (btrim(key_id) <> ''),
    algorithm              TEXT NOT NULL
                           CHECK (algorithm = 'Ed25519'),
    public_key_base64      TEXT NOT NULL
                           CHECK (btrim(public_key_base64) <> ''),
    key_fingerprint_sha256 CHAR(64) NOT NULL
                           CHECK (key_fingerprint_sha256 ~ '^[0-9a-f]{64}$'),
    issuer                 TEXT NOT NULL
                           CHECK (btrim(issuer) <> ''),
    scope                  TEXT NOT NULL
                           CHECK (scope IN ('GLOBAL', 'TENANT')),
    tenant_id              TEXT,
    status                 TEXT NOT NULL DEFAULT 'ACTIVE'
                           CHECK (status IN ('ACTIVE', 'REVOKED')),
    valid_from             TIMESTAMPTZ NOT NULL DEFAULT now(),
    valid_until            TIMESTAMPTZ,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at             TIMESTAMPTZ,
    CONSTRAINT uq_pack_signing_keys_fingerprint UNIQUE (key_fingerprint_sha256),
    CONSTRAINT chk_pack_signing_keys_scope_tenant CHECK (
        (scope = 'GLOBAL' AND tenant_id IS NULL)
        OR (scope = 'TENANT' AND tenant_id IS NOT NULL AND btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL')
    ),
    CONSTRAINT chk_pack_signing_keys_validity_window CHECK (
        valid_until IS NULL OR valid_until > valid_from
    ),
    CONSTRAINT chk_pack_signing_keys_revoked_at CHECK (
        status = 'REVOKED' OR revoked_at IS NULL
    )
);

COMMENT ON TABLE compliance.pack_signing_keys IS
    'Trusted Ed25519 signing keys for .kfs-pack verification (GAP-13). Global keys (scope=GLOBAL, tenant_id IS NULL) are read-only to kfs_app_user.';

CREATE INDEX IF NOT EXISTS idx_pack_signing_keys_active_scope
    ON compliance.pack_signing_keys (scope, tenant_id, valid_from DESC)
    WHERE status = 'ACTIVE';

ALTER TABLE compliance.pack_signing_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.pack_signing_keys FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pack_signing_keys_select ON compliance.pack_signing_keys;
CREATE POLICY pack_signing_keys_select ON compliance.pack_signing_keys
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            (scope = 'GLOBAL' AND tenant_id IS NULL)
            OR (
                scope = 'TENANT'
                AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            )
        )
    );

DROP POLICY IF EXISTS pack_signing_keys_insert ON compliance.pack_signing_keys;
CREATE POLICY pack_signing_keys_insert ON compliance.pack_signing_keys
    FOR INSERT
    WITH CHECK (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS pack_signing_keys_update ON compliance.pack_signing_keys;
CREATE POLICY pack_signing_keys_update ON compliance.pack_signing_keys
    FOR UPDATE
    USING (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
    WITH CHECK (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

-- No DELETE policy (fail-closed): keys are revoked via status transition, never deleted.
REVOKE ALL ON compliance.pack_signing_keys FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT ON compliance.pack_signing_keys TO kfs_app_user;
GRANT UPDATE (status, valid_until, revoked_at) ON compliance.pack_signing_keys TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 2. compliance.fact_schemas (DB-Stored JSON Schema Draft 2020-12 Definitions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS compliance.fact_schemas (
    fact_schema_id UUID PRIMARY KEY DEFAULT uuidv7(),
    scope          TEXT NOT NULL
                   CHECK (scope IN ('GLOBAL', 'TENANT')),
    tenant_id      TEXT,
    schema_key     TEXT NOT NULL
                   CHECK (btrim(schema_key) <> ''),
    schema_version TEXT NOT NULL
                   CHECK (schema_version ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
    json_schema    JSONB NOT NULL
                   CHECK (jsonb_typeof(json_schema) = 'object'),
    locale_profile TEXT NOT NULL
                   CHECK (locale_profile ~ '^LOCALE-[A-Z0-9]+(-[A-Z0-9]+)*$'),
    currency_code  CHAR(3) NOT NULL
                   CHECK (currency_code ~ '^[A-Z]{3}$'),
    schema_sha256  CHAR(64) NOT NULL
                   CHECK (schema_sha256 ~ '^[0-9a-f]{64}$'),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_fact_schemas_scope_tenant CHECK (
        (scope = 'GLOBAL' AND tenant_id IS NULL)
        OR (scope = 'TENANT' AND tenant_id IS NOT NULL AND btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL')
    )
);

COMMENT ON TABLE compliance.fact_schemas IS
    'Immutable versioned JSON Schema Draft 2020-12 FactSchema definitions (GAP-14). Draft 2020-12 compliance is validated in the application layer.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fact_schemas_global_key_ver
    ON compliance.fact_schemas (schema_key, schema_version)
    WHERE tenant_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fact_schemas_tenant_key_ver
    ON compliance.fact_schemas (tenant_id, schema_key, schema_version)
    WHERE tenant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fact_schemas_locale_currency
    ON compliance.fact_schemas (locale_profile, currency_code, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fact_schemas_sha256
    ON compliance.fact_schemas (schema_sha256);

ALTER TABLE compliance.fact_schemas ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.fact_schemas FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fact_schemas_select ON compliance.fact_schemas;
CREATE POLICY fact_schemas_select ON compliance.fact_schemas
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            (scope = 'GLOBAL' AND tenant_id IS NULL)
            OR (
                scope = 'TENANT'
                AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            )
        )
    );

DROP POLICY IF EXISTS fact_schemas_insert ON compliance.fact_schemas;
CREATE POLICY fact_schemas_insert ON compliance.fact_schemas
    FOR INSERT
    WITH CHECK (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

-- No UPDATE or DELETE policies (fail-closed): publish a new semver instead of mutating.
REVOKE ALL ON compliance.fact_schemas FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT ON compliance.fact_schemas TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 3. compliance.jurisdiction_packs (Signed .kfs-pack Registry)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS compliance.jurisdiction_packs (
    pack_row_id          UUID PRIMARY KEY DEFAULT uuidv7(),
    pack_id              TEXT NOT NULL
                         CHECK (btrim(pack_id) <> ''),
    pack_version         TEXT NOT NULL
                         CHECK (pack_version ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
    scope                TEXT NOT NULL
                         CHECK (scope IN ('GLOBAL', 'TENANT')),
    tenant_id            TEXT,
    country_code         CHAR(2) NOT NULL
                         CHECK (country_code ~ '^[A-Z]{2}$'),
    subdivision_code     TEXT
                         CHECK (subdivision_code IS NULL OR subdivision_code ~ '^[A-Z]{2}-[A-Z0-9]{1,3}$'),
    regulator_code       TEXT NOT NULL
                         CHECK (regulator_code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
    currency_code        CHAR(3) NOT NULL
                         CHECK (currency_code ~ '^[A-Z]{3}$'),
    locale_profile       TEXT NOT NULL
                         CHECK (locale_profile ~ '^LOCALE-[A-Z0-9]+(-[A-Z0-9]+)*$'),
    math_kernel_id       TEXT NOT NULL
                         CHECK (math_kernel_id ~ '^[A-Z0-9][A-Z0-9_]{1,63}$'),
    day_count_convention TEXT NOT NULL
                         CHECK (day_count_convention IN ('ACT_365', 'ACT_360', 'THIRTY_360', 'ACT_ACT')),
    effective_date       DATE NOT NULL,
    fact_schema_id       UUID NOT NULL REFERENCES compliance.fact_schemas(fact_schema_id),
    manifest_jcs_json    TEXT NOT NULL
                         CHECK (btrim(manifest_jcs_json) <> ''),
    manifest_sha256      CHAR(64) NOT NULL
                         CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
    signature_base64     TEXT NOT NULL
                         CHECK (btrim(signature_base64) <> ''),
    signing_key_id       TEXT NOT NULL REFERENCES compliance.pack_signing_keys(key_id),
    pack_status          TEXT NOT NULL DEFAULT 'VERIFIED'
                         CHECK (pack_status IN ('VERIFIED', 'DEPRECATED', 'REVOKED')),
    rules_count          INTEGER NOT NULL DEFAULT 0
                         CHECK (rules_count >= 0),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_jurisdiction_packs_scope_tenant CHECK (
        (scope = 'GLOBAL' AND tenant_id IS NULL)
        OR (scope = 'TENANT' AND tenant_id IS NOT NULL AND btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL')
    ),
    CONSTRAINT uq_jurisdiction_packs_row_id_ver UNIQUE (pack_row_id, pack_id, pack_version)
);

COMMENT ON TABLE compliance.jurisdiction_packs IS
    'Registry of Ed25519-signed .kfs-pack manifests (GAP-13). Global packs (scope=GLOBAL, tenant_id IS NULL) are read-only to kfs_app_user.';

COMMENT ON COLUMN compliance.jurisdiction_packs.manifest_jcs_json IS
    'Exact RFC 8785 JCS canonical JSON string signed by Ed25519. Stored as TEXT (never JSONB) to preserve byte-for-byte signature integrity.';

COMMENT ON COLUMN compliance.jurisdiction_packs.signing_key_id IS
    'FK to compliance.pack_signing_keys(key_id). Note: PG RI checks bypass RLS, so application layer MUST verify key visibility under active tenant context, ACTIVE status, and validity window.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_jurisdiction_packs_global_id_ver
    ON compliance.jurisdiction_packs (pack_id, pack_version)
    WHERE tenant_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_jurisdiction_packs_tenant_id_ver
    ON compliance.jurisdiction_packs (tenant_id, pack_id, pack_version)
    WHERE tenant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jurisdiction_packs_id_status
    ON compliance.jurisdiction_packs (pack_id, pack_status);

CREATE INDEX IF NOT EXISTS idx_jurisdiction_packs_verified_country_reg
    ON compliance.jurisdiction_packs (country_code, regulator_code, effective_date DESC)
    WHERE pack_status = 'VERIFIED';

CREATE INDEX IF NOT EXISTS idx_jurisdiction_packs_tenant_status
    ON compliance.jurisdiction_packs (tenant_id, pack_status, effective_date DESC)
    WHERE tenant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jurisdiction_packs_fact_schema_id
    ON compliance.jurisdiction_packs (fact_schema_id);

CREATE INDEX IF NOT EXISTS idx_jurisdiction_packs_signing_key_id
    ON compliance.jurisdiction_packs (signing_key_id);

ALTER TABLE compliance.jurisdiction_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.jurisdiction_packs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS jurisdiction_packs_select ON compliance.jurisdiction_packs;
CREATE POLICY jurisdiction_packs_select ON compliance.jurisdiction_packs
    FOR SELECT
    USING (
        (SELECT NULLIF(current_setting('app.tenant_id', true), '')) IS NOT NULL
        AND (
            (scope = 'GLOBAL' AND tenant_id IS NULL)
            OR (
                scope = 'TENANT'
                AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
            )
        )
    );

DROP POLICY IF EXISTS jurisdiction_packs_insert ON compliance.jurisdiction_packs;
CREATE POLICY jurisdiction_packs_insert ON compliance.jurisdiction_packs
    FOR INSERT
    WITH CHECK (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

DROP POLICY IF EXISTS jurisdiction_packs_update ON compliance.jurisdiction_packs;
CREATE POLICY jurisdiction_packs_update ON compliance.jurisdiction_packs
    FOR UPDATE
    USING (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    )
    WITH CHECK (
        scope = 'TENANT'
        AND tenant_id IS NOT NULL
        AND tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), ''))
    );

-- No DELETE policy (fail-closed): transition pack_status to DEPRECATED/REVOKED instead.
-- Signed manifest columns are non-updatable via column-level UPDATE grant.
REVOKE ALL ON compliance.jurisdiction_packs FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT ON compliance.jurisdiction_packs TO kfs_app_user;
GRANT UPDATE (pack_status) ON compliance.jurisdiction_packs TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 4. compliance.tenant_pack_subscriptions (Strictly Tenant-Isolated)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS compliance.tenant_pack_subscriptions (
    subscription_id UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       TEXT NOT NULL
                    DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                    CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    pack_row_id     UUID NOT NULL,
    pack_id         TEXT NOT NULL
                    CHECK (btrim(pack_id) <> ''),
    pack_version    TEXT NOT NULL
                    CHECK (pack_version ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
    enabled         BOOLEAN NOT NULL DEFAULT true,
    subscribed_by   TEXT NOT NULL
                    CHECK (btrim(subscribed_by) <> ''),
    subscribed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_tenant_pack_subscriptions_pack
        FOREIGN KEY (pack_row_id, pack_id, pack_version)
        REFERENCES compliance.jurisdiction_packs (pack_row_id, pack_id, pack_version),
    CONSTRAINT uq_tenant_pack_subscriptions_tenant_pack_ver
        UNIQUE (tenant_id, pack_id, pack_version)
);

COMMENT ON TABLE compliance.tenant_pack_subscriptions IS
    'Per-tenant subscriptions to verified global or tenant-scoped jurisdiction packs (GAP-13). Strictly isolated by FORCE ROW LEVEL SECURITY.';

CREATE INDEX IF NOT EXISTS idx_tenant_pack_subscriptions_tenant_enabled
    ON compliance.tenant_pack_subscriptions (tenant_id, enabled, pack_id);

CREATE INDEX IF NOT EXISTS idx_tenant_pack_subscriptions_pack_fk
    ON compliance.tenant_pack_subscriptions (pack_row_id, pack_id, pack_version);

ALTER TABLE compliance.tenant_pack_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance.tenant_pack_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_pack_subscriptions_tenant_isolation ON compliance.tenant_pack_subscriptions;
CREATE POLICY tenant_pack_subscriptions_tenant_isolation ON compliance.tenant_pack_subscriptions
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON compliance.tenant_pack_subscriptions FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON compliance.tenant_pack_subscriptions TO kfs_app_user;
