CREATE TABLE IF NOT EXISTS verification_suites (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    repo_path TEXT NOT NULL DEFAULT '',
    target_branch TEXT NOT NULL DEFAULT 'main',
    runner_command TEXT NOT NULL DEFAULT '',
    profile_path TEXT NOT NULL DEFAULT '',
    profile_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    slots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    schedule_cron TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_verified_commit TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idle',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_suites_workspace
    ON verification_suites(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS verification_runs (
    id TEXT PRIMARY KEY,
    suite_id TEXT NOT NULL REFERENCES verification_suites(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    stage TEXT NOT NULL DEFAULT 'stage1',
    trigger_source TEXT NOT NULL DEFAULT 'manual',
    status TEXT NOT NULL DEFAULT 'queued',
    with_chaos BOOLEAN NOT NULL DEFAULT FALSE,
    dry_run BOOLEAN NOT NULL DEFAULT FALSE,
    soak_sec INTEGER NOT NULL DEFAULT 0,
    commit_from TEXT NOT NULL DEFAULT '',
    commit_to TEXT NOT NULL DEFAULT '',
    total_cases INTEGER NOT NULL DEFAULT 0,
    failed_cases INTEGER NOT NULL DEFAULT 0,
    total_ops BIGINT NOT NULL DEFAULT 0,
    p99_latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
    core_dumps INTEGER NOT NULL DEFAULT 0,
    asan_errors INTEGER NOT NULL DEFAULT 0,
    rss_growth_pct_per_hour DOUBLE PRECISION NOT NULL DEFAULT 0,
    advance_cursor BOOLEAN NOT NULL DEFAULT FALSE,
    freeze_required BOOLEAN NOT NULL DEFAULT FALSE,
    verdict_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    execution_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    chaos_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    infra_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    log_tail TEXT NOT NULL DEFAULT '',
    artifacts_dir TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_runs_suite
    ON verification_runs(suite_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verification_runs_workspace
    ON verification_runs(workspace_id, created_at DESC);
