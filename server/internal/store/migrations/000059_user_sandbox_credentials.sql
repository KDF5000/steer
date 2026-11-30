CREATE TABLE IF NOT EXISTS user_sandbox_credentials (
    open_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    ciphertext BYTEA NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (open_id, provider)
);
