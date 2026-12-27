-- ============================================================================
-- V17: Exception Cases, SLAs & Dual-Control Waivers (Phase 1d: BC7 / GAP-17)
--
-- PostgreSQL 18 notes:
--   - Uses native uuidv7() surrogate primary keys (matching V1-V16).
--   - Uses TEXT tenant_id with InitPlan-cached FORCE ROW LEVEL SECURITY.
--   - Enforces non-waivable IPI/CRITICAL hard stops, 90-day waiver max TTL,
--     and DB-level 4-eyes segregation (approver_subject <> requested_by).
--   - cases.case_activity_events is WORM append-only via trigger + NO UPDATE/DELETE.
--   - Cross-schema FKs omitted to prevent RI checks bypassing RLS.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Runtime Role Readiness Check (matching V13-V16; no static passwords)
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
-- 1. Rule Governance Metadata on compliance.rules
-- ----------------------------------------------------------------------------
ALTER TABLE compliance.rules
    ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT 'HIGH'
        CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
    ADD COLUMN IF NOT EXISTS waivable BOOLEAN NOT NULL DEFAULT TRUE;

-- ----------------------------------------------------------------------------
-- 2. cases.exception_cases (Deduplicated Remediation & SLA Tracker)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cases.exception_cases (
    case_id                   UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id                 TEXT NOT NULL
                              DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                              CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    origin_type               TEXT NOT NULL
                              CHECK (origin_type IN (
                                  'GATE_DECISION', 'DOCUMENT_AUDIT', 'BATCH_RECORD', 'IPI_ALERT', 'PORTFOLIO_DRIFT'
                              )),
    origin_ref_id             UUID NOT NULL,
    dedup_key                 TEXT NOT NULL
                              CHECK (btrim(dedup_key) <> '' AND length(dedup_key) <= 256),
    company_id                TEXT,
    rule_id                   TEXT NOT NULL
                              CHECK (btrim(rule_id) <> '' AND length(rule_id) <= 128),
    rule_version_num          INT CHECK (rule_version_num IS NULL OR rule_version_num >= 1),
    verdict_outcome           TEXT NOT NULL
                              CHECK (verdict_outcome IN ('FAIL', 'INDETERMINATE', 'IPI_THREAT')),
    severity                  TEXT NOT NULL
                              CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
    waivable                  BOOLEAN NOT NULL DEFAULT TRUE,
    status                    TEXT NOT NULL DEFAULT 'OPEN'
                              CHECK (status IN (
                                  'OPEN',
                                  'IN_TRIAGE',
                                  'REMEDIATION_IN_PROGRESS',
                                  'WAIVER_PENDING',
                                  'WAIVED_ACTIVE',
                                  'VERIFICATION_PENDING',
                                  'REMEDIATED_CLOSED'
                              )),
    sla_due_at                TIMESTAMPTZ NOT NULL,
    sla_breached_at           TIMESTAMPTZ,
    assignee_subject          TEXT,
    occurrence_count          INT NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
    summary_text              TEXT,
    z3_remediation_json       JSONB CHECK (z3_remediation_json IS NULL OR jsonb_typeof(z3_remediation_json) = 'object'),
    remediation_evidence_json JSONB NOT NULL DEFAULT '[]'::jsonb
                              CHECK (jsonb_typeof(remediation_evidence_json) = 'array'),
    external_ticket_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb
                              CHECK (jsonb_typeof(external_ticket_refs_json) = 'array'),
    verified_re_audit_ref_id  UUID,
    closed_by                 TEXT,
    closed_at                 TIMESTAMPTZ,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_exception_cases_ipi_never_waivable CHECK (
        origin_type <> 'IPI_ALERT'
        OR (waivable = FALSE AND severity = 'CRITICAL' AND verdict_outcome = 'IPI_THREAT')
    ),
    CONSTRAINT chk_exception_cases_closed_metadata CHECK (
        status <> 'REMEDIATED_CLOSED' OR (closed_by IS NOT NULL AND closed_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_exception_cases_active_dedup
    ON cases.exception_cases (tenant_id, dedup_key)
    WHERE status <> 'REMEDIATED_CLOSED';

CREATE INDEX IF NOT EXISTS idx_exception_cases_tenant_status_sla
    ON cases.exception_cases (tenant_id, status, sla_due_at ASC);

CREATE INDEX IF NOT EXISTS idx_exception_cases_tenant_rule_created
    ON cases.exception_cases (tenant_id, rule_id, created_at DESC);

ALTER TABLE cases.exception_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE cases.exception_cases FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS exception_cases_tenant_isolation ON cases.exception_cases;
CREATE POLICY exception_cases_tenant_isolation ON cases.exception_cases
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON TABLE cases.exception_cases FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE cases.exception_cases TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 3. cases.waiver_requests (Time-Bounded, Dual-Control Compensating Controls)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cases.waiver_requests (
    waiver_id            UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id            TEXT NOT NULL
                         DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                         CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    case_id              UUID NOT NULL REFERENCES cases.exception_cases(case_id),
    rule_id              TEXT NOT NULL
                         CHECK (btrim(rule_id) <> '' AND length(rule_id) <= 128),
    scope_key            TEXT NOT NULL
                         CHECK (btrim(scope_key) <> '' AND length(scope_key) <= 128),
    justification        TEXT NOT NULL
                         CHECK (length(btrim(justification)) >= 10 AND length(justification) <= 4000),
    compensating_control TEXT NOT NULL
                         CHECK (length(btrim(compensating_control)) >= 10 AND length(compensating_control) <= 4000),
    requested_by         TEXT NOT NULL CHECK (btrim(requested_by) <> ''),
    approver_subject     TEXT,
    review_notes         TEXT,
    status               TEXT NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED')),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at           TIMESTAMPTZ,
    expires_at           TIMESTAMPTZ NOT NULL,
    CONSTRAINT chk_waiver_expiry_positive CHECK (expires_at > created_at),
    CONSTRAINT chk_waiver_max_90d CHECK (expires_at <= created_at + interval '90 days'),
    CONSTRAINT chk_waiver_4eyes CHECK (approver_subject IS NULL OR lower(btrim(approver_subject)) <> lower(btrim(requested_by))),
    CONSTRAINT chk_waiver_approved_has_approver CHECK (status <> 'APPROVED' OR approver_subject IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_waivers_active_lookup
    ON cases.waiver_requests (tenant_id, rule_id, scope_key, expires_at DESC)
    WHERE status = 'APPROVED';

CREATE INDEX IF NOT EXISTS idx_waivers_tenant_case
    ON cases.waiver_requests (tenant_id, case_id, created_at DESC);

ALTER TABLE cases.waiver_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE cases.waiver_requests FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS waiver_requests_tenant_isolation ON cases.waiver_requests;
CREATE POLICY waiver_requests_tenant_isolation ON cases.waiver_requests
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON TABLE cases.waiver_requests FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE cases.waiver_requests TO kfs_app_user;

-- ----------------------------------------------------------------------------
-- 4. cases.case_activity_events (Append-Only WORM Timeline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cases.case_activity_events (
    activity_id   UUID PRIMARY KEY DEFAULT uuidv7(),
    tenant_id     TEXT NOT NULL
                  DEFAULT NULLIF(current_setting('app.tenant_id', true), '')
                  CHECK (btrim(tenant_id) <> '' AND tenant_id <> 'GLOBAL'),
    case_id       UUID NOT NULL REFERENCES cases.exception_cases(case_id),
    event_type    TEXT NOT NULL CHECK (btrim(event_type) <> ''),
    actor_subject TEXT NOT NULL CHECK (btrim(actor_subject) <> ''),
    details_json  JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details_json) = 'object'),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_case_activity_tenant_case_created
    ON cases.case_activity_events (tenant_id, case_id, created_at ASC);

CREATE OR REPLACE FUNCTION cases.forbid_case_activity_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'cases.case_activity_events is append-only; % is forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_case_activity_no_update_delete ON cases.case_activity_events;
CREATE TRIGGER trg_case_activity_no_update_delete
    BEFORE UPDATE OR DELETE ON cases.case_activity_events
    FOR EACH ROW EXECUTE FUNCTION cases.forbid_case_activity_mutation();

DROP TRIGGER IF EXISTS trg_case_activity_no_truncate ON cases.case_activity_events;
CREATE TRIGGER trg_case_activity_no_truncate
    BEFORE TRUNCATE ON cases.case_activity_events
    FOR EACH STATEMENT EXECUTE FUNCTION cases.forbid_case_activity_mutation();

ALTER TABLE cases.case_activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE cases.case_activity_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS case_activity_events_tenant_isolation ON cases.case_activity_events;
CREATE POLICY case_activity_events_tenant_isolation ON cases.case_activity_events
    FOR ALL
    USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
    WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON TABLE cases.case_activity_events FROM PUBLIC, kfs_app_user;
GRANT SELECT, INSERT ON TABLE cases.case_activity_events TO kfs_app_user;

