CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS compliance;

CREATE TABLE IF NOT EXISTS compliance.rules (
    rule_id       TEXT PRIMARY KEY,
    issuer        TEXT NOT NULL,
    jurisdiction  TEXT NOT NULL,
    domain_pack   TEXT NOT NULL,
    title         TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS compliance.rule_versions (
    rule_version_id       UUID PRIMARY KEY DEFAULT uuidv7(),
    rule_id               TEXT NOT NULL REFERENCES compliance.rules(rule_id),
    version_num           INT NOT NULL CHECK (version_num >= 1),
    status                TEXT NOT NULL CHECK (
        status IN ('DRAFT', 'REVIEW_PENDING', 'APPROVED', 'ACTIVE', 'SUPERSEDED', 'REPEALED')
    ),
    valid_period          DATERANGE NOT NULL,
    recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    supersedes_version_id UUID REFERENCES compliance.rule_versions(rule_version_id),
    amendment_type        TEXT NOT NULL DEFAULT 'ORIGINAL' CHECK (
        amendment_type IN (
            'ORIGINAL', 'REPEAL', 'SUBSTITUTION', 'INSERTION',
            'REPLACEMENT', 'RENUMBERING', 'SPLIT', 'JOIN'
        )
    ),
    citation_ref          TEXT NOT NULL,
    source_text           TEXT NOT NULL,
    applicability_ast     JSONB NOT NULL,
    rule_ast              JSONB NOT NULL,
    ast_sha256            CHAR(64) NOT NULL,
    deo_gen_fixtures_jsonb JSONB NOT NULL DEFAULT '[]'::jsonb,
    compile_metrics_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
    approved_by           TEXT,
    approved_at           TIMESTAMPTZ,
    review_notes          TEXT,
    UNIQUE (rule_id, version_num),
    EXCLUDE USING gist (rule_id WITH =, valid_period WITH &&) WHERE (status = 'ACTIVE')
);

CREATE INDEX IF NOT EXISTS idx_rule_versions_active_app
    ON compliance.rule_versions USING GIN (applicability_ast jsonb_path_ops)
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_rule_versions_status_period
    ON compliance.rule_versions USING GIST (valid_period)
    WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS compliance.rule_citation_edges (
    edge_id               UUID PRIMARY KEY DEFAULT uuidv7(),
    from_rule_version_id  UUID NOT NULL REFERENCES compliance.rule_versions(rule_version_id) ON DELETE CASCADE,
    edge_type             TEXT NOT NULL CHECK (
        edge_type IN ('PART_OF', 'REFERENCES', 'DELEGATES_TO', 'SPECIFIES', 'DEFINES', 'REQUIRES_FORM')
    ),
    target_ref            TEXT NOT NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

