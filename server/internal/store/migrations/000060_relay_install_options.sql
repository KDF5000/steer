-- Keep installation addresses with the short-lived enrollment, not in the command.
ALTER TABLE relay_node_enrollments ADD COLUMN install_options jsonb NOT NULL DEFAULT '{}'::jsonb;
