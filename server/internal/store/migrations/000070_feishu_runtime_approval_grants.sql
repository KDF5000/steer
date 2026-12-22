CREATE TABLE feishu_runtime_approval_grants (
    integration_id text NOT NULL REFERENCES workspace_integrations(id) ON DELETE CASCADE,
    conversation_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    initiator_open_id text NOT NULL CHECK (initiator_open_id <> ''),
    PRIMARY KEY (integration_id, conversation_id, initiator_open_id)
);
