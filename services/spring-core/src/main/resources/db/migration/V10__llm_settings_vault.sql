CREATE SCHEMA IF NOT EXISTS settings;

CREATE TABLE IF NOT EXISTS settings.llm_runtime_state (
    id                       SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    active_mode              VARCHAR(24) NOT NULL DEFAULT 'LOCAL_OLLAMA'
                             CHECK (active_mode IN ('LOCAL_OLLAMA', 'BYOK_API')),
    active_key_id            UUID NULL,
    byok_consent_accepted_at TIMESTAMPTZ NULL,
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO settings.llm_runtime_state (id, active_mode)
VALUES (1, 'LOCAL_OLLAMA')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS settings.llm_api_keys (
    key_id            UUID PRIMARY KEY,
    label             VARCHAR(80) NOT NULL,
    provider_dialect  VARCHAR(32) NOT NULL
                      CHECK (provider_dialect IN ('openai', 'anthropic', 'gemini', 'openai_compatible')),
    base_url          VARCHAR(512) NOT NULL,
    model_id          VARCHAR(160) NOT NULL,
    key_hint          VARCHAR(32) NOT NULL,
    kek_version       VARCHAR(32) NOT NULL,
    encrypted_key     BYTEA NOT NULL,
    iv_bytes          BYTEA NOT NULL,
    last_probe_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
    last_probe_error  VARCHAR(256) NULL,
    last_probed_at    TIMESTAMPTZ NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

