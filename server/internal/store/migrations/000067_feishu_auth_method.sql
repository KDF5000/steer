ALTER TABLE workspace_integrations
  ADD COLUMN auth_method text NOT NULL DEFAULT 'app_secret'
  CHECK (auth_method IN ('app_secret', 'client_assertion'));
