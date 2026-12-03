CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS privacy;

CREATE TABLE IF NOT EXISTS audit.audit_events (
    seq                       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id                  UUID NOT NULL UNIQUE DEFAULT uuidv7(),
    chain_id                  TEXT NOT NULL DEFAULT 'default',
    event_type                TEXT NOT NULL,
    customer_pseudonym_token  TEXT,
    rule_id                   TEXT,
    rule_version_num          INT,
    jurisdiction              TEXT,
    verdict                   TEXT,
    missing_fields_jsonb      JSONB NOT NULL DEFAULT '[]'::jsonb,
    field_hmacs_jsonb         JSONB NOT NULL DEFAULT '{}'::jsonb,
    canonical_jcs_json        TEXT NOT NULL,
    prev_hash                 CHAR(64) NOT NULL,
    entry_hash                CHAR(64) NOT NULL UNIQUE,
    legal_retention_until     DATE,
    occurred_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_audit_chain_prev UNIQUE (chain_id, prev_hash)
);

CREATE OR REPLACE FUNCTION audit.forbid_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit.audit_events is append-only and tamper-evident; % is forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_update_delete ON audit.audit_events;
CREATE TRIGGER trg_audit_no_update_delete
    BEFORE UPDATE OR DELETE ON audit.audit_events
    FOR EACH ROW EXECUTE FUNCTION audit.forbid_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_truncate ON audit.audit_events;
CREATE TRIGGER trg_audit_no_truncate
    BEFORE TRUNCATE ON audit.audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION audit.forbid_mutation();

CREATE TABLE IF NOT EXISTS privacy.customer_identity_vault (
    customer_pseudonym_token  TEXT PRIMARY KEY,
    company_id                TEXT NOT NULL,
    encrypted_pii_blob        BYTEA NOT NULL,
    customer_salt             BYTEA NOT NULL,
    wrapped_dek               BYTEA NOT NULL,
    legal_retention_until     DATE NOT NULL,
    erased_at                 TIMESTAMPTZ,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

