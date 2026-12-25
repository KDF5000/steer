CREATE TABLE coordination_turns (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 envelope text NOT NULL, candidates jsonb NOT NULL, depth int NOT NULL,
 phase text NOT NULL DEFAULT 'decision', next_check timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coordination_turns_due ON coordination_turns(next_check) WHERE phase IN ('decision','children');
CREATE TABLE coordination_assignments (
 id text PRIMARY KEY, turn_id text NOT NULL REFERENCES coordination_turns(task_id) ON DELETE CASCADE,
 agent_id text NOT NULL DEFAULT '', session_id text NOT NULL, is_new boolean NOT NULL, title text NOT NULL, goal text NOT NULL,
 status text NOT NULL DEFAULT 'queued', result text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX coordination_assignments_turn ON coordination_assignments(turn_id);
