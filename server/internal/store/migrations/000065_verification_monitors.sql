CREATE TABLE IF NOT EXISTS verification_monitors (
    suite_id TEXT PRIMARY KEY REFERENCES verification_suites(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sequence BIGINT NOT NULL DEFAULT 0,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS verification_monitors_workspace ON verification_monitors(workspace_id);
