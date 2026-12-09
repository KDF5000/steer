package store

import (
	"context"
	"encoding/json"
	"time"
)

type VerificationMonitor struct {
	SuiteID     string          `json:"suiteId"`
	WorkspaceID string          `json:"-"`
	Sequence    int64           `json:"sequence"`
	Snapshot    json.RawMessage `json:"snapshot"`
	LastSeenAt  time.Time       `json:"lastSeenAt"`
}

func (s *Store) VerificationMonitors(ctx context.Context, workspace string) ([]VerificationMonitor, error) {
	rows, err := s.pool.Query(ctx, `SELECT suite_id, workspace_id, sequence, snapshot, last_seen_at FROM verification_monitors WHERE ($1='' OR workspace_id=$1)`, workspace)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []VerificationMonitor{}
	for rows.Next() {
		var m VerificationMonitor
		if err := rows.Scan(&m.SuiteID, &m.WorkspaceID, &m.Sequence, &m.Snapshot, &m.LastSeenAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
func (s *Store) RecordVerificationMonitor(ctx context.Context, m VerificationMonitor) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO verification_monitors(suite_id,workspace_id,sequence,snapshot) VALUES($1,$2,$3,$4) ON CONFLICT(suite_id) DO UPDATE SET sequence=EXCLUDED.sequence,snapshot=EXCLUDED.snapshot,last_seen_at=NOW() WHERE verification_monitors.sequence<EXCLUDED.sequence`, m.SuiteID, m.WorkspaceID, m.Sequence, m.Snapshot)
	return err
}

// Deterministic IDs make retries and multiple control-plane workers idempotent.
func (s *Store) RecordVerificationMonitorIncident(ctx context.Context, run VerificationRun) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO verification_runs(id,suite_id,workspace_id,stage,trigger_source,status,error_message,execution_json,started_at,finished_at,triage_status) VALUES($1,$2,$3,'monitor','monitor','failed',$4,$5,NOW(),NOW(),'none') ON CONFLICT(id) DO NOTHING`, run.ID, run.SuiteID, run.WorkspaceID, run.ErrorMessage, run.ExecutionJSON)
	return err
}
func (s *Store) PendingVerificationMonitorIncidents(ctx context.Context) ([]VerificationRun, error) {
	return s.verificationRunsWhere(ctx, `stage='monitor' AND triage_status='none'`, 20)
}
func (s *Store) VerificationSuiteForMonitor(ctx context.Context, id string) (VerificationSuite, error) {
	return scanVerificationSuite(s.pool.QueryRow(ctx, `SELECT `+verificationSuiteColumns+` FROM verification_suites WHERE id=$1`, id))
}
