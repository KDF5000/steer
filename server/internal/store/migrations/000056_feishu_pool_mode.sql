ALTER TABLE workspace_integrations
  ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'fixed',
  ADD COLUMN IF NOT EXISTS preload_repos JSONB NOT NULL DEFAULT '[]'::jsonb;
