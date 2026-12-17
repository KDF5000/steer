package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Recovery is separate from daily runs and never updates their cursor or verdict.
type VerificationMonitorRecovery struct {
	ID                 string          `json:"id"`
	SuiteID            string          `json:"suiteId"`
	WorkspaceID        string          `json:"-"`
	CohortID           string          `json:"cohortId"`
	PreviousGeneration string          `json:"previousGeneration"`
	BaselineSequence   int64           `json:"-"`
	BaselineSnapshot   json.RawMessage `json:"-"`
	Reason             string          `json:"reason"`
	TriggeredBy        string          `json:"triggeredBy"`
	Status             string          `json:"status"`
	TaskID             string          `json:"taskId"`
	SessionID          string          `json:"sessionId"`
	RelayRunID         string          `json:"relayRunId"`
	ReportJSON         json.RawMessage `json:"reportJson"`
	Summary            string          `json:"summary"`
	ErrorMessage       string          `json:"errorMessage"`
	CreatedAt          time.Time       `json:"createdAt"`
	FinishedAt         *time.Time      `json:"finishedAt"`
}

const monitorRecoveryColumns = `id,suite_id,workspace_id,cohort_id,previous_generation,baseline_sequence,baseline_snapshot,reason,triggered_by,status,task_id,session_id,relay_run_id,report_json,summary,error_message,created_at,finished_at`

func scanMonitorRecovery(row verificationScanner) (VerificationMonitorRecovery, error) {
	var r VerificationMonitorRecovery
	err := row.Scan(&r.ID, &r.SuiteID, &r.WorkspaceID, &r.CohortID, &r.PreviousGeneration, &r.BaselineSequence, &r.BaselineSnapshot, &r.Reason, &r.TriggeredBy, &r.Status, &r.TaskID, &r.SessionID, &r.RelayRunID, &r.ReportJSON, &r.Summary, &r.ErrorMessage, &r.CreatedAt, &r.FinishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNotFound
	}
	return r, err
}

func (s *Store) CreateVerificationMonitorRecovery(ctx context.Context, r VerificationMonitorRecovery) (VerificationMonitorRecovery, error) {
	r.ID = "vmrec_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	return scanMonitorRecovery(s.pool.QueryRow(ctx, `INSERT INTO verification_monitor_recoveries(id,suite_id,workspace_id,cohort_id,previous_generation,baseline_sequence,baseline_snapshot,reason,triggered_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING `+monitorRecoveryColumns, r.ID, r.SuiteID, r.WorkspaceID, r.CohortID, r.PreviousGeneration, r.BaselineSequence, r.BaselineSnapshot, r.Reason, r.TriggeredBy))
}

func (s *Store) GetVerificationMonitorRecovery(ctx context.Context, ws, id string) (VerificationMonitorRecovery, error) {
	return scanMonitorRecovery(s.pool.QueryRow(ctx, `SELECT `+monitorRecoveryColumns+` FROM verification_monitor_recoveries WHERE workspace_id=$1 AND id=$2`, ws, id))
}

func (s *Store) VerificationMonitorRecoveries(ctx context.Context, ws, suite string, active bool) ([]VerificationMonitorRecovery, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+monitorRecoveryColumns+` FROM verification_monitor_recoveries WHERE ($1='' OR workspace_id=$1) AND ($2='' OR suite_id=$2) AND (NOT $3 OR status IN ('queued','running')) ORDER BY created_at DESC LIMIT 50`, ws, suite, active)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []VerificationMonitorRecovery{}
	for rows.Next() {
		r, err := scanMonitorRecovery(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) UpdateVerificationMonitorRecovery(ctx context.Context, r VerificationMonitorRecovery) error {
	_, err := s.pool.Exec(ctx, `UPDATE verification_monitor_recoveries SET status=$3,task_id=$4,session_id=$5,relay_run_id=$6,report_json=$7,summary=$8,error_message=$9,finished_at=$10 WHERE workspace_id=$1 AND id=$2 AND status IN ('queued','running')`, r.WorkspaceID, r.ID, r.Status, r.TaskID, r.SessionID, r.RelayRunID, normalizeJSONObject(r.ReportJSON), r.Summary, r.ErrorMessage, r.FinishedAt)
	return err
}
