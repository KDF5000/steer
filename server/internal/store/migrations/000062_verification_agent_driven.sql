-- Agent-driven verification: Steer only stores suite metadata and dispatches the
-- run to a Guardian Agent through Relay. Local runner paths are removed.
ALTER TABLE verification_suites
    ADD COLUMN IF NOT EXISTS agent_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS skill_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS project_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS target_repo_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS verification_repo_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS auto_triage_on_fail BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS created_by TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS last_cron_slot TEXT NOT NULL DEFAULT '';

ALTER TABLE verification_suites
    DROP COLUMN IF EXISTS repo_path,
    DROP COLUMN IF EXISTS runner_command,
    DROP COLUMN IF EXISTS profile_path;

ALTER TABLE verification_runs
    ADD COLUMN IF NOT EXISTS task_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS session_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS relay_run_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS triggered_by TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS agent_summary TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS triage_status TEXT NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS triage_task_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS triage_session_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS triage_report TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_verification_runs_status
    ON verification_runs(status, created_at DESC);
