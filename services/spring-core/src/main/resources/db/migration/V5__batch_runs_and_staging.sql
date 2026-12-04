CREATE TABLE IF NOT EXISTS customers.batch_runs (
    batch_id             UUID PRIMARY KEY,
    company_id           TEXT NOT NULL,
    company_type         TEXT NOT NULL,
    source_type          TEXT NOT NULL CHECK (source_type IN ('CSV', 'JSON_API', 'DB', 'PG18_COPY')),
    mapping_id           UUID REFERENCES customers.company_data_mappings(mapping_id),
    as_of_date           DATE NOT NULL,
    status               TEXT NOT NULL CHECK (status IN ('INGESTED', 'RUNNING', 'COMPLETED', 'FAILED')),
    total_rows           INT NOT NULL DEFAULT 0,
    valid_rows           INT NOT NULL DEFAULT 0,
    quarantined_rows     INT NOT NULL DEFAULT 0,
    verdict_counts_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at         TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS customers.mapping_quarantine_rows (
    quarantine_id  UUID PRIMARY KEY DEFAULT uuidv7(),
    batch_id       UUID NOT NULL,
    row_number     INT NOT NULL,
    reason         TEXT NOT NULL,
    raw_line       TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mapping_quarantine_batch
    ON customers.mapping_quarantine_rows (batch_id, row_number);

-- PostgreSQL 18 UNLOGGED staging table supporting COPY ... ON_ERROR 'ignore', REJECT_LIMIT, LOG_VERBOSITY 'silent'
CREATE UNLOGGED TABLE IF NOT EXISTS customers.pg18_copy_staging (
    batch_id        UUID NOT NULL,
    row_ref         TEXT,
    customer_id     TEXT,
    customer_state  TEXT,
    sanctioned_raw  TEXT,
    apr_raw         TEXT,
    disbursal_raw   TEXT,
    extra_json      TEXT
);

CREATE INDEX IF NOT EXISTS idx_record_verdicts_batch_record
    ON customers.record_verdicts (batch_id, record_id, verdict);

