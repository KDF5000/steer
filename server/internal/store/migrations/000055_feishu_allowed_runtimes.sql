ALTER TABLE workspace_integrations
  ADD COLUMN IF NOT EXISTS allowed_runtime_ids TEXT[] NOT NULL DEFAULT '{}';
