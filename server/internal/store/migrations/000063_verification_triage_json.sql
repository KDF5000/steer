-- Repair the Agent-driven schema on both new databases and installations that
-- have already applied 000062. Keep existing verification records intact.
ALTER TABLE verification_runs
    ADD COLUMN IF NOT EXISTS triage_json JSONB NOT NULL DEFAULT '{}'::jsonb;
