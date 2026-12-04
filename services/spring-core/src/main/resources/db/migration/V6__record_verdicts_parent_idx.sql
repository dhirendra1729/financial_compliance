-- Index self-referencing FK so row deletes/cleanups on record_verdicts never trigger O(N^2) seq scans.
CREATE INDEX IF NOT EXISTS idx_record_verdicts_parent
    ON customers.record_verdicts (parent_verdict_id)
    WHERE parent_verdict_id IS NOT NULL;

