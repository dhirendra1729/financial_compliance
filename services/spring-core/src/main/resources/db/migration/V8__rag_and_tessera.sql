CREATE TABLE IF NOT EXISTS audit.tessera_anchors (
    anchor_id        UUID PRIMARY KEY DEFAULT uuidv7(),
    audit_event_id   UUID NOT NULL REFERENCES audit.audit_events(event_id),
    chain_id         TEXT NOT NULL,
    entry_hash       CHAR(64) NOT NULL,
    leaf_index       BIGINT NOT NULL,
    tree_size        BIGINT NOT NULL,
    root_hash        CHAR(64) NOT NULL,
    checkpoint_text  TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tessera_anchor_event
    ON audit.tessera_anchors (audit_event_id);

CREATE INDEX IF NOT EXISTS idx_rag_chunks_rule_status
    ON rag.knowledge_chunks (rule_id, rule_status)
    WHERE rule_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rag_chunks_tenant_kind
    ON rag.knowledge_chunks (tenant_id, source_kind, rule_status);

