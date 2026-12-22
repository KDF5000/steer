package store

import "context"

func (s *Store) GrantFeishuRuntimeApproval(ctx context.Context, integrationID, conversationID, initiatorOpenID string) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO feishu_runtime_approval_grants (integration_id, conversation_id, initiator_open_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, integrationID, conversationID, initiatorOpenID)
	return err
}

func (s *Store) HasFeishuRuntimeApproval(ctx context.Context, integrationID, conversationID, initiatorOpenID string) (bool, error) {
	var granted bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM feishu_runtime_approval_grants WHERE integration_id=$1 AND conversation_id=$2 AND initiator_open_id=$3)`, integrationID, conversationID, initiatorOpenID).Scan(&granted)
	return granted, err
}
