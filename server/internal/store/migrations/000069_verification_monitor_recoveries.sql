CREATE TABLE verification_monitor_recoveries (
    id TEXT PRIMARY KEY,
    suite_id TEXT NOT NULL REFERENCES verification_suites(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    cohort_id TEXT NOT NULL,
    previous_generation TEXT NOT NULL,
    baseline_sequence BIGINT NOT NULL,
    baseline_snapshot JSONB NOT NULL,
    reason TEXT NOT NULL,
    triggered_by TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed')),
    task_id TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    relay_run_id TEXT NOT NULL DEFAULT '',
    report_json JSONB NOT NULL DEFAULT '{}',
    summary TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX verification_monitor_recovery_active
    ON verification_monitor_recoveries(suite_id) WHERE status IN ('queued','running');
CREATE INDEX verification_monitor_recovery_history
    ON verification_monitor_recoveries(workspace_id,suite_id,created_at DESC);
