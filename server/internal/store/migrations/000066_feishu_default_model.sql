ALTER TABLE workspace_integrations
    ADD COLUMN IF NOT EXISTS default_model text NOT NULL DEFAULT '';
