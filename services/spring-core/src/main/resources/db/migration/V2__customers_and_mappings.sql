CREATE SCHEMA IF NOT EXISTS cases;
CREATE SCHEMA IF NOT EXISTS customers;

CREATE TABLE IF NOT EXISTS cases.document_audits (
    audit_run_id       UUID PRIMARY KEY DEFAULT uuidv7(),
    company_id         TEXT NOT NULL,
    company_type       TEXT NOT NULL,
    target_state       TEXT NOT NULL,
    as_of_date         DATE NOT NULL,
    overall_verdict    TEXT NOT NULL CHECK (overall_verdict IN ('PASS', 'FAIL', 'INDETERMINATE', 'EXEMPTED')),
    doc_sha256         CHAR(64) NOT NULL,
    ipi_flags_jsonb    JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_fields_jsonb JSONB NOT NULL DEFAULT '[]'::jsonb,
    trace_jsonb        JSONB NOT NULL,
    parent_run_id      UUID REFERENCES cases.document_audits(audit_run_id),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers.company_data_mappings (
    mapping_id            UUID PRIMARY KEY DEFAULT uuidv7(),
    company_id            TEXT NOT NULL,
    version_num           INT NOT NULL CHECK (version_num >= 1),
    source_type           TEXT NOT NULL CHECK (source_type IN ('CSV', 'JSON_API', 'DB')),
    header_allowlist_map  JSONB NOT NULL,
    date_format           TEXT NOT NULL DEFAULT 'dd/MM/yyyy',
    jsonata_expr          TEXT,
    schema_version        TEXT NOT NULL DEFAULT '1.0.0',
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (company_id, version_num)
);

CREATE TABLE IF NOT EXISTS customers.canonical_records (
    batch_id                  UUID NOT NULL,
    record_id                 UUID PRIMARY KEY DEFAULT uuidv7(),
    company_id                TEXT NOT NULL,
    customer_pseudonym_token  TEXT NOT NULL,
    customer_state            TEXT NOT NULL,
    as_of_date                DATE NOT NULL,
    canonical_payload         JSONB NOT NULL,
    schema_status             TEXT NOT NULL DEFAULT 'VALID' CHECK (schema_status IN ('VALID', 'SCHEMA_DRIFT', 'QUARANTINED')),
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_canonical_records_batch_keyset
    ON customers.canonical_records (batch_id, record_id);

CREATE TABLE IF NOT EXISTS customers.record_verdicts (
    verdict_id                UUID PRIMARY KEY DEFAULT uuidv7(),
    batch_id                  UUID NOT NULL,
    record_id                 UUID NOT NULL REFERENCES customers.canonical_records(record_id),
    customer_pseudonym_token  TEXT NOT NULL,
    rule_id                   TEXT NOT NULL,
    rule_version_num          INT NOT NULL,
    jurisdiction              TEXT NOT NULL,
    verdict                   TEXT NOT NULL CHECK (
        verdict IN ('PASS', 'FAIL', 'INDETERMINATE', 'NOT_APPLICABLE_EXEMPT', 'NOT_APPLICABLE_OUT_OF_SCOPE')
    ),
    quoted_rule               TEXT NOT NULL,
    missing_fields_jsonb      JSONB NOT NULL DEFAULT '[]'::jsonb,
    parent_verdict_id         UUID REFERENCES customers.record_verdicts(verdict_id),
    evaluated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

