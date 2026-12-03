CREATE SCHEMA IF NOT EXISTS rag;

CREATE TABLE IF NOT EXISTS rag.knowledge_chunks (
    chunk_id      UUID PRIMARY KEY DEFAULT uuidv7(),
    source_kind   TEXT NOT NULL CHECK (source_kind IN ('REGULATION', 'COMPANY_POLICY')),
    tenant_id     TEXT NOT NULL DEFAULT 'GLOBAL',
    role_acl      TEXT[] NOT NULL DEFAULT ARRAY['ALL'],
    rule_id       TEXT,
    rule_status   TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
        rule_status IN ('DRAFT', 'REVIEW_PENDING', 'APPROVED', 'ACTIVE', 'SUPERSEDED', 'REPEALED')
    ),
    valid_period  DATERANGE NOT NULL DEFAULT daterange(CURRENT_DATE, NULL, '[)'),
    section_title TEXT NOT NULL DEFAULT '',
    content       TEXT NOT NULL,
    fts           TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(section_title, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(content, '')), 'B')
    ) STORED,
    embedding     vector(768),
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rag_chunks_fts ON rag.knowledge_chunks USING GIN (fts);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_hnsw ON rag.knowledge_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_rag_chunks_valid ON rag.knowledge_chunks USING GIST (valid_period);

ALTER TABLE rag.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE rag.knowledge_chunks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rag_tenant_isolation ON rag.knowledge_chunks;
CREATE POLICY rag_tenant_isolation ON rag.knowledge_chunks
    USING (
        (
            source_kind = 'REGULATION'
            AND rule_status <> 'DRAFT'
        )
        OR (
            source_kind = 'COMPANY_POLICY'
            AND tenant_id = coalesce(current_setting('app.tenant_id', true), 'GLOBAL')
        )
        OR coalesce(current_setting('app.bypass_rls', true), 'false') = 'true'
    );

