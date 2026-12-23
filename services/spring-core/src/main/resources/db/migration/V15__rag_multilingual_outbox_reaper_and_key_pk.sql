-- ============================================================================
-- V15: Multilingual RAG FTS (GAP-15), Tessera Outbox Stale-PROCESSING Reaper
--      & Partial Poll Index (V13 backlog), and Tenant-Scoped Surrogate UUID PK
--      on compliance.pack_signing_keys (Wave 5 409 Cross-Tenant Oracle Fix)
--
-- PostgreSQL 18 notes:
--   - Uses native uuidv7() surrogate PK on compliance.pack_signing_keys.
--   - Keeps backward compatibility with existing columns (rag.knowledge_chunks.fts
--     and compliance.jurisdiction_packs.signing_key_id).
--   - Fully idempotent: safe to re-run against an already-migrated schema.
--   - Preserves FORCE ROW LEVEL SECURITY, InitPlan-safe policies, and minimal
--     column-level UPDATE grants (no static passwords, no broad grants).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Runtime Role Readiness Check (matching V13 & V14; no static passwords)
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
-- 1. rag.knowledge_chunks Multilingual FTS (GAP-15)
-- ----------------------------------------------------------------------------
-- Retain existing English fts column and idx_rag_chunks_fts for backward
-- compatibility while adding a language-agnostic 'simple' tsvector for
-- Devanagari/Hindi, Arabic, and non-English European lexemes.
ALTER TABLE rag.knowledge_chunks
    ADD COLUMN IF NOT EXISTS fts_multilingual TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce(section_title, '')), 'A') ||
        setweight(to_tsvector('simple', coalesce(content, '')), 'B')
    ) STORED;

COMMENT ON COLUMN rag.knowledge_chunks.fts_multilingual IS
    'Language-agnostic weighted tsvector using the simple dictionary for multilingual lexical retrieval (GAP-15). Coexists with English fts column.';

CREATE INDEX IF NOT EXISTS idx_rag_chunks_fts_multilingual
    ON rag.knowledge_chunks USING GIN (fts_multilingual);

-- ----------------------------------------------------------------------------
-- 2. audit.tessera_outbox Stale-PROCESSING Reaper & Partial Poll Index
-- ----------------------------------------------------------------------------
ALTER TABLE audit.tessera_outbox
    ADD COLUMN IF NOT EXISTS locked_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS lock_owner TEXT;

COMMENT ON COLUMN audit.tessera_outbox.locked_at IS
    'Lease acquisition timestamp set when transitioning a row to PROCESSING; used by stale-PROCESSING reaper.';

COMMENT ON COLUMN audit.tessera_outbox.lock_owner IS
    'Optional identifier of the worker instance holding the PROCESSING lease.';

-- Narrow V13 polling index from status IN ('PENDING', 'FAILED') to status = 'PENDING'
-- so terminal FAILED rows never bloat the hot FOR UPDATE SKIP LOCKED dequeue index.
DO $$
DECLARE
    v_indexdef TEXT;
BEGIN
    SELECT pg_get_indexdef(c.oid)
    INTO v_indexdef
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'audit'
      AND c.relname = 'idx_tessera_outbox_poll';

    IF v_indexdef IS NULL OR v_indexdef ~* 'FAILED' THEN
        DROP INDEX IF EXISTS audit.idx_tessera_outbox_poll;
        CREATE INDEX idx_tessera_outbox_poll
            ON audit.tessera_outbox (next_attempt_at, created_at)
            WHERE status = 'PENDING';
    END IF;
END $$;

-- Partial index for reclaiming stale PROCESSING leases per tenant
CREATE INDEX IF NOT EXISTS idx_tessera_outbox_stale_processing
    ON audit.tessera_outbox (tenant_id, locked_at)
    WHERE status = 'PROCESSING';

-- Confirm minimal required grants on audit.tessera_outbox and
-- customers.mapping_quarantine_rows (grant DELETE ONLY if missing).
DO $$
BEGIN
    IF NOT has_table_privilege('kfs_app_user', 'customers.mapping_quarantine_rows', 'DELETE') THEN
        GRANT DELETE ON customers.mapping_quarantine_rows TO kfs_app_user;
    END IF;

    IF NOT (
        has_table_privilege('kfs_app_user', 'audit.tessera_outbox', 'SELECT')
        AND has_table_privilege('kfs_app_user', 'audit.tessera_outbox', 'INSERT')
        AND has_table_privilege('kfs_app_user', 'audit.tessera_outbox', 'UPDATE')
        AND has_table_privilege('kfs_app_user', 'audit.tessera_outbox', 'DELETE')
    ) THEN
        RAISE EXCEPTION 'Security/operational invariant violated: kfs_app_user missing DML grants on audit.tessera_outbox (expected from V13)';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. compliance.pack_signing_keys Tenant-Scoped Surrogate UUID PK
--    Closes cross-tenant 409 Conflict key-ID & fingerprint oracle by replacing
--    the global PK(key_id) and global UNIQUE(key_fingerprint_sha256) with
--    surrogate PK(key_row_id) and scope/tenant-partitioned partial UNIQUE indexes.
-- ----------------------------------------------------------------------------

-- 3a. Add surrogate UUID column to pack_signing_keys and populate existing rows
ALTER TABLE compliance.pack_signing_keys
    ADD COLUMN IF NOT EXISTS key_row_id UUID DEFAULT uuidv7();

UPDATE compliance.pack_signing_keys
SET key_row_id = uuidv7()
WHERE key_row_id IS NULL;

ALTER TABLE compliance.pack_signing_keys
    ALTER COLUMN key_row_id SET DEFAULT uuidv7(),
    ALTER COLUMN key_row_id SET NOT NULL;

-- 3b. Add FK column signing_key_row_id to jurisdiction_packs and backfill
ALTER TABLE compliance.jurisdiction_packs
    ADD COLUMN IF NOT EXISTS signing_key_row_id UUID;

UPDATE compliance.jurisdiction_packs jp
SET signing_key_row_id = matched.key_row_id
FROM (
    SELECT DISTINCT ON (jp_inner.pack_row_id)
           jp_inner.pack_row_id,
           psk.key_row_id
    FROM compliance.jurisdiction_packs jp_inner
    JOIN compliance.pack_signing_keys psk
      ON psk.key_id = jp_inner.signing_key_id
     AND (
         psk.tenant_id IS NOT DISTINCT FROM jp_inner.tenant_id
         OR (psk.scope = 'GLOBAL' AND psk.tenant_id IS NULL)
     )
    WHERE jp_inner.signing_key_row_id IS NULL
    ORDER BY jp_inner.pack_row_id,
             CASE WHEN psk.tenant_id IS NOT DISTINCT FROM jp_inner.tenant_id THEN 0 ELSE 1 END,
             psk.created_at DESC
) matched
WHERE jp.pack_row_id = matched.pack_row_id
  AND jp.signing_key_row_id IS NULL;

-- Fallback: if an existing legacy pack row referenced a key outside the scope match above
-- (only possible on the initial V14->V15 upgrade while key_id is still globally unique).
DO $$
DECLARE
    v_pk_cols TEXT;
    v_unmatched BIGINT;
BEGIN
    SELECT string_agg(a.attname, ',' ORDER BY k.ord)
    INTO v_pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = 'compliance.pack_signing_keys'::regclass
      AND c.contype = 'p';

    IF v_pk_cols = 'key_id' THEN
        UPDATE compliance.jurisdiction_packs jp
        SET signing_key_row_id = psk.key_row_id
        FROM compliance.pack_signing_keys psk
        WHERE jp.signing_key_row_id IS NULL
          AND jp.signing_key_id = psk.key_id;
    END IF;

    SELECT count(*)
    INTO v_unmatched
    FROM compliance.jurisdiction_packs
    WHERE signing_key_row_id IS NULL;

    IF v_unmatched > 0 THEN
        RAISE EXCEPTION 'Cannot migrate compliance.jurisdiction_packs: % row(s) have unmatched signing_key_row_id', v_unmatched;
    END IF;
END $$;

-- 3c. Drop old FK on jurisdiction_packs(signing_key_id) referencing pack_signing_keys(key_id)
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN LATERAL unnest(c.confkey) AS fk(attnum) ON true
        JOIN pg_attribute a
          ON a.attrelid = c.confrelid
         AND a.attnum = fk.attnum
        WHERE c.conrelid = 'compliance.jurisdiction_packs'::regclass
          AND c.contype = 'f'
          AND c.confrelid = 'compliance.pack_signing_keys'::regclass
          AND a.attname = 'key_id'
    LOOP
        EXECUTE format('ALTER TABLE compliance.jurisdiction_packs DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

-- 3d. Drop global UNIQUE(key_fingerprint_sha256) on pack_signing_keys
ALTER TABLE compliance.pack_signing_keys
    DROP CONSTRAINT IF EXISTS uq_pack_signing_keys_fingerprint;

-- 3e. Promote key_row_id to PRIMARY KEY on pack_signing_keys
DO $$
DECLARE
    v_pk_name TEXT;
    v_pk_cols TEXT;
BEGIN
    SELECT c.conname, string_agg(a.attname, ',' ORDER BY k.ord)
    INTO v_pk_name, v_pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = 'compliance.pack_signing_keys'::regclass
      AND c.contype = 'p'
    GROUP BY c.conname;

    IF v_pk_cols IS DISTINCT FROM 'key_row_id' THEN
        IF v_pk_name IS NOT NULL THEN
            EXECUTE format('ALTER TABLE compliance.pack_signing_keys DROP CONSTRAINT %I', v_pk_name);
        END IF;
        ALTER TABLE compliance.pack_signing_keys
            ALTER COLUMN key_id SET NOT NULL;
        ALTER TABLE compliance.pack_signing_keys
            ADD CONSTRAINT pack_signing_keys_pkey PRIMARY KEY (key_row_id);
    END IF;
END $$;

-- 3f. Tenant-scoped partial UNIQUE indexes on pack_signing_keys
CREATE UNIQUE INDEX IF NOT EXISTS uq_pack_signing_keys_global_id
    ON compliance.pack_signing_keys (key_id)
    WHERE tenant_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pack_signing_keys_tenant_id
    ON compliance.pack_signing_keys (tenant_id, key_id)
    WHERE tenant_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pack_signing_keys_global_fp
    ON compliance.pack_signing_keys (key_fingerprint_sha256)
    WHERE tenant_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pack_signing_keys_tenant_fp
    ON compliance.pack_signing_keys (tenant_id, key_fingerprint_sha256)
    WHERE tenant_id IS NOT NULL;

-- 3g. Finalize signing_key_row_id NOT NULL, FK, and index on jurisdiction_packs
ALTER TABLE compliance.jurisdiction_packs
    ALTER COLUMN signing_key_row_id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'compliance.jurisdiction_packs'::regclass
          AND conname = 'fk_jurisdiction_packs_signing_key_row'
          AND contype = 'f'
    ) THEN
        ALTER TABLE compliance.jurisdiction_packs
            ADD CONSTRAINT fk_jurisdiction_packs_signing_key_row
            FOREIGN KEY (signing_key_row_id)
            REFERENCES compliance.pack_signing_keys (key_row_id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_jurisdiction_packs_signing_key_row_id
    ON compliance.jurisdiction_packs (signing_key_row_id);

-- 3h. Update documentation comments
COMMENT ON COLUMN compliance.pack_signing_keys.key_row_id IS
    'Surrogate UUIDv7 primary key allowing distinct GLOBAL and per-tenant rows to share readable key_id values without cross-tenant 409 conflict oracles.';

COMMENT ON COLUMN compliance.pack_signing_keys.key_id IS
    'Human-readable key identifier, unique within GLOBAL (tenant_id IS NULL) or within each tenant (tenant_id, key_id).';

COMMENT ON COLUMN compliance.jurisdiction_packs.signing_key_row_id IS
    'FK to compliance.pack_signing_keys(key_row_id). Note: PG RI checks bypass RLS, so application layer MUST verify key visibility under active tenant context, ACTIVE status, and validity window.';

COMMENT ON COLUMN compliance.jurisdiction_packs.signing_key_id IS
    'Denormalized human-readable key identifier retained for display/metadata alongside FK signing_key_row_id.';

-- 3i. Verify FORCE RLS and minimal column-level UPDATE grants remain intact
DO $$
DECLARE
    v_tbl TEXT;
    v_rls BOOLEAN;
    v_force BOOLEAN;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY['compliance.pack_signing_keys', 'compliance.jurisdiction_packs'] LOOP
        SELECT relrowsecurity, relforcerowsecurity
        INTO v_rls, v_force
        FROM pg_class
        WHERE oid = v_tbl::regclass;

        IF NOT (v_rls AND v_force) THEN
            RAISE EXCEPTION 'Security invariant violated: % must have ENABLE and FORCE ROW LEVEL SECURITY', v_tbl;
        END IF;
    END LOOP;

    IF NOT (
        has_table_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'SELECT')
        AND has_table_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'INSERT')
        AND has_column_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'status', 'UPDATE')
        AND has_column_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'valid_until', 'UPDATE')
        AND has_column_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'revoked_at', 'UPDATE')
        AND NOT has_column_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'key_row_id', 'UPDATE')
        AND NOT has_column_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'key_id', 'UPDATE')
        AND NOT has_column_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'tenant_id', 'UPDATE')
        AND NOT has_table_privilege('kfs_app_user', 'compliance.pack_signing_keys', 'DELETE')
    ) THEN
        RAISE EXCEPTION 'Security invariant violated: unexpected privileges for kfs_app_user on compliance.pack_signing_keys';
    END IF;

    IF NOT (
        has_table_privilege('kfs_app_user', 'compliance.jurisdiction_packs', 'SELECT')
        AND has_table_privilege('kfs_app_user', 'compliance.jurisdiction_packs', 'INSERT')
        AND has_column_privilege('kfs_app_user', 'compliance.jurisdiction_packs', 'pack_status', 'UPDATE')
        AND NOT has_column_privilege('kfs_app_user', 'compliance.jurisdiction_packs', 'signing_key_row_id', 'UPDATE')
        AND NOT has_column_privilege('kfs_app_user', 'compliance.jurisdiction_packs', 'manifest_jcs_json', 'UPDATE')
        AND NOT has_table_privilege('kfs_app_user', 'compliance.jurisdiction_packs', 'DELETE')
    ) THEN
        RAISE EXCEPTION 'Security invariant violated: unexpected privileges for kfs_app_user on compliance.jurisdiction_packs';
    END IF;
END $$;
