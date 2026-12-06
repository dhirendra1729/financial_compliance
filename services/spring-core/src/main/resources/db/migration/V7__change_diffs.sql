ALTER TABLE cases.document_audits
    ADD COLUMN IF NOT EXISTS facts_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS compliance.change_diff_runs (
    diff_id          UUID PRIMARY KEY DEFAULT uuidv7(),
    rule_id          TEXT NOT NULL REFERENCES compliance.rules(rule_id),
    from_version     INT NOT NULL,
    to_version       INT NOT NULL,
    as_of_date       DATE NOT NULL,
    total_doc_diffs  INT NOT NULL DEFAULT 0,
    total_batch_diffs INT NOT NULL DEFAULT 0,
    changed_count    INT NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS compliance.change_diff_items (
    item_id        UUID PRIMARY KEY DEFAULT uuidv7(),
    diff_id        UUID NOT NULL REFERENCES compliance.change_diff_runs(diff_id) ON DELETE CASCADE,
    surface        TEXT NOT NULL CHECK (surface IN ('DOCUMENT', 'BATCH')),
    source_ref_id  UUID NOT NULL,
    new_ref_id     UUID NOT NULL,
    rule_id        TEXT NOT NULL,
    old_verdict    TEXT NOT NULL,
    new_verdict    TEXT NOT NULL,
    changed        BOOLEAN NOT NULL,
    delta_summary  TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_change_diff_items_diff
    ON compliance.change_diff_items (diff_id, surface, changed);

