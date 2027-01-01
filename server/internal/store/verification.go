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

type VerificationSlot struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Script  string `json:"script"`
	Status  string `json:"status"` // "configured" | "missing" | "optional"
	Summary string `json:"summary,omitempty"`
}

// VerificationSuite is a control-plane record only. Steer never runs the
// verification tools itself: the suite names a Guardian Agent, and every run is
// dispatched to that Agent through Relay together with the hosted Profile JSON.
type VerificationSuite struct {
	ID                  string             `json:"id"`
	WorkspaceID         string             `json:"workspaceId"`
	Name                string             `json:"name"`
	Description         string             `json:"description"`
	AgentID             string             `json:"agentId"`
	Model               string             `json:"model"`
	SkillIDs            []string           `json:"skillIds"`
	ProjectID           string             `json:"projectId"`
	TargetRepoURL       string             `json:"targetRepoUrl"`
	TargetBranch        string             `json:"targetBranch"`
	VerificationRepoURL string             `json:"verificationRepoUrl"`
	ProfileJSON         json.RawMessage    `json:"profileJson"`
	Slots               []VerificationSlot `json:"slots"`
	ScheduleCron        string             `json:"scheduleCron"`
	Enabled             bool               `json:"enabled"`
	AutoTriageOnFail    bool               `json:"autoTriageOnFail"`
	CreatedBy           string             `json:"createdBy"`
	LastCronSlot        string             `json:"-"`
	LastVerifiedCommit  string             `json:"lastVerifiedCommit"`
	Status              string             `json:"status"` // "idle" | "running" | "passed" | "failed" | "frozen"
	CreatedAt           time.Time          `json:"createdAt"`
	UpdatedAt           time.Time          `json:"updatedAt"`
}

type VerificationRun struct {
	ID                  string          `json:"id"`
	SuiteID             string          `json:"suiteId"`
	WorkspaceID         string          `json:"workspaceId"`
	Stage               string          `json:"stage"`
	TriggerSource       string          `json:"triggerSource"`
	TriggeredBy         string          `json:"triggeredBy"`
	Status              string          `json:"status"` // "queued" | "running" | "passed" | "failed" | "cancelled"
	WithChaos           bool            `json:"withChaos"`
	DryRun              bool            `json:"dryRun"`
	SoakSec             int             `json:"soakSec"`
	CommitFrom          string          `json:"commitFrom"`
	CommitTo            string          `json:"commitTo"`
	TotalCases          int             `json:"totalCases"`
	FailedCases         int             `json:"failedCases"`
	TotalOps            int64           `json:"totalOps"`
	P99LatencyMs        float64         `json:"p99LatencyMs"`
	CoreDumps           int             `json:"coreDumps"`
	AsanErrors          int             `json:"asanErrors"`
	RSSGrowthPctPerHour float64         `json:"rssGrowthPctPerHour"`
	AdvanceCursor       bool            `json:"advanceCursor"`
	FreezeRequired      bool            `json:"freezeRequired"`
	VerdictJSON         json.RawMessage `json:"verdictJson"`
	ExecutionJSON       json.RawMessage `json:"executionJson"`
	ChaosJSON           json.RawMessage `json:"chaosJson"`
	InfraJSON           json.RawMessage `json:"infraJson"`
	TriageJSON          json.RawMessage `json:"triageJson"`
	LogTail             string          `json:"logTail"`
	ArtifactsDir        string          `json:"artifactsDir"`
	ErrorMessage        string          `json:"errorMessage"`
	// Links to the Guardian Agent conversation that executed this run.
	TaskID       string `json:"taskId"`
	SessionID    string `json:"sessionId"`
	RelayRunID   string `json:"relayRunId"`
	AgentSummary string `json:"agentSummary"`
	// AI triage started after a failed run: "none" | "running" | "completed" | "failed"
	TriageStatus    string     `json:"triageStatus"`
	TriageTaskID    string     `json:"triageTaskId"`
	TriageSessionID string     `json:"triageSessionId"`
	TriageReport    string     `json:"triageReport"`
	StartedAt       *time.Time `json:"startedAt"`
	FinishedAt      *time.Time `json:"finishedAt"`
	CreatedAt       time.Time  `json:"createdAt"`
}

func normalizeJSONObject(raw json.RawMessage) []byte {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || !json.Valid([]byte(trimmed)) {
		return []byte("{}")
	}
	return []byte(trimmed)
}

const verificationSuiteColumns = `id, workspace_id, name, description, agent_id, skill_ids, project_id,
       target_repo_url, target_branch, verification_repo_url, profile_json, slots_json,
       schedule_cron, enabled, auto_triage_on_fail, created_by, last_cron_slot,
       last_verified_commit, status, created_at, updated_at, model`

const verificationRunColumns = `id, suite_id, workspace_id, stage, trigger_source, triggered_by, status,
       with_chaos, dry_run, soak_sec, commit_from, commit_to,
       total_cases, failed_cases, total_ops, p99_latency_ms,
       core_dumps, asan_errors, rss_growth_pct_per_hour,
       advance_cursor, freeze_required,
       verdict_json, execution_json, chaos_json, infra_json, triage_json,
       log_tail, artifacts_dir, error_message,
       task_id, session_id, relay_run_id, agent_summary,
       triage_status, triage_task_id, triage_session_id, triage_report,
       started_at, finished_at, created_at`

func (s *Store) ListVerificationSuites(ctx context.Context, workspaceID string) ([]VerificationSuite, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+verificationSuiteColumns+`
		FROM verification_suites WHERE workspace_id = $1
		ORDER BY updated_at DESC, created_at DESC`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []VerificationSuite
	for rows.Next() {
		item, err := scanVerificationSuite(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	if out == nil {
		out = []VerificationSuite{}
	}
	return out, rows.Err()
}

// ScheduledVerificationSuites returns every enabled suite with a cron spec so
// the background scheduler can evaluate due runs across all workspaces.
func (s *Store) ScheduledVerificationSuites(ctx context.Context) ([]VerificationSuite, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+verificationSuiteColumns+`
		FROM verification_suites WHERE enabled AND schedule_cron <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []VerificationSuite
	for rows.Next() {
		item, err := scanVerificationSuite(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) GetVerificationSuite(ctx context.Context, workspaceID, id string) (VerificationSuite, error) {
	row := s.pool.QueryRow(ctx, `SELECT `+verificationSuiteColumns+`
		FROM verification_suites WHERE workspace_id = $1 AND id = $2`, workspaceID, id)
	item, err := scanVerificationSuite(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return VerificationSuite{}, ErrNotFound
	}
	return item, err
}

func (s *Store) CreateVerificationSuite(ctx context.Context, suite VerificationSuite) (VerificationSuite, error) {
	if suite.ID == "" {
		suite.ID = "vsuite_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	}
	if suite.Status == "" {
		suite.Status = "idle"
	}
	if suite.TargetBranch == "" {
		suite.TargetBranch = "main"
	}
	if len(suite.Slots) == 0 {
		suite.Slots = []VerificationSlot{}
	}
	slotsBytes, err := json.Marshal(suite.Slots)
	if err != nil {
		return VerificationSuite{}, err
	}
	skillBytes, err := json.Marshal(suite.SkillIDs)
	if err != nil {
		return VerificationSuite{}, err
	}
	row := s.pool.QueryRow(ctx, `
		INSERT INTO verification_suites (
			id, workspace_id, name, description, agent_id, skill_ids, project_id,
			target_repo_url, target_branch, verification_repo_url, profile_json, slots_json,
			schedule_cron, enabled, auto_triage_on_fail, created_by, last_verified_commit, status, model
		)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
		RETURNING `+verificationSuiteColumns,
		suite.ID, suite.WorkspaceID, suite.Name, suite.Description, suite.AgentID, skillBytes, suite.ProjectID,
		suite.TargetRepoURL, suite.TargetBranch, suite.VerificationRepoURL, normalizeJSONObject(suite.ProfileJSON), slotsBytes,
		suite.ScheduleCron, suite.Enabled, suite.AutoTriageOnFail, suite.CreatedBy, suite.LastVerifiedCommit, suite.Status, suite.Model)
	return scanVerificationSuite(row)
}

func (s *Store) UpdateVerificationSuite(ctx context.Context, suite VerificationSuite) (VerificationSuite, error) {
	if len(suite.Slots) == 0 {
		suite.Slots = []VerificationSlot{}
	}
	slotsBytes, err := json.Marshal(suite.Slots)
	if err != nil {
		return VerificationSuite{}, err
	}
	skillBytes, err := json.Marshal(suite.SkillIDs)
	if err != nil {
		return VerificationSuite{}, err
	}
	row := s.pool.QueryRow(ctx, `
		UPDATE verification_suites
		SET name = $3,
		    description = $4,
		    agent_id = $5,
		    skill_ids = $6,
		    project_id = $7,
		    target_repo_url = $8,
		    target_branch = $9,
		    verification_repo_url = $10,
		    profile_json = $11,
		    slots_json = $12,
		    schedule_cron = $13,
		    enabled = $14,
		    auto_triage_on_fail = $15,
		    last_verified_commit = $16,
		    status = $17,
		    model = $18,
		    updated_at = NOW()
		WHERE workspace_id = $1 AND id = $2
		RETURNING `+verificationSuiteColumns,
		suite.WorkspaceID, suite.ID, suite.Name, suite.Description, suite.AgentID, skillBytes, suite.ProjectID,
		suite.TargetRepoURL, suite.TargetBranch, suite.VerificationRepoURL, normalizeJSONObject(suite.ProfileJSON), slotsBytes,
		suite.ScheduleCron, suite.Enabled, suite.AutoTriageOnFail, suite.LastVerifiedCommit, suite.Status, suite.Model)
	item, err := scanVerificationSuite(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return VerificationSuite{}, ErrNotFound
	}
	return item, err
}

func (s *Store) UpdateVerificationSuiteStatus(ctx context.Context, workspaceID, id, status, lastVerifiedCommit string) error {
	var tag interface{ RowsAffected() int64 }
	var err error
	if lastVerifiedCommit != "" {
		tag, err = s.pool.Exec(ctx, `
			UPDATE verification_suites
			SET status = $3, last_verified_commit = $4, updated_at = NOW()
			WHERE workspace_id = $1 AND id = $2
		`, workspaceID, id, status, lastVerifiedCommit)
	} else {
		tag, err = s.pool.Exec(ctx, `
			UPDATE verification_suites
			SET status = $3, updated_at = NOW()
			WHERE workspace_id = $1 AND id = $2
		`, workspaceID, id, status)
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// ClaimVerificationSuiteCronSlot records the cron minute a scheduler is about
// to run. It returns false when another scheduler instance claimed the slot.
func (s *Store) ClaimVerificationSuiteCronSlot(ctx context.Context, workspaceID, id, slot string) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		UPDATE verification_suites
		SET last_cron_slot = $3
		WHERE workspace_id = $1 AND id = $2 AND last_cron_slot <> $3
	`, workspaceID, id, slot)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (s *Store) DeleteVerificationSuite(ctx context.Context, workspaceID, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM verification_suites WHERE workspace_id = $1 AND id = $2`, workspaceID, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) CreateVerificationRun(ctx context.Context, run VerificationRun) (VerificationRun, error) {
	if run.ID == "" {
		run.ID = "vrun_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	}
	if run.Status == "" {
		run.Status = "queued"
	}
	if run.TriageStatus == "" {
		run.TriageStatus = "none"
	}
	row := s.pool.QueryRow(ctx, `
		INSERT INTO verification_runs (
			id, suite_id, workspace_id, stage, trigger_source, triggered_by, status,
			with_chaos, dry_run, soak_sec, commit_from, commit_to, triage_status, started_at
		)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		RETURNING `+verificationRunColumns,
		run.ID, run.SuiteID, run.WorkspaceID, run.Stage, run.TriggerSource, run.TriggeredBy, run.Status,
		run.WithChaos, run.DryRun, run.SoakSec, run.CommitFrom, run.CommitTo, run.TriageStatus, run.StartedAt)
	return scanVerificationRun(row)
}

// UpdateVerificationRun persists the mutable result fields of a run. Task and
// session links are written separately when the Agent task is submitted.
func (s *Store) UpdateVerificationRun(ctx context.Context, run VerificationRun) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE verification_runs
		SET status = $3,
		    commit_from = $4,
		    commit_to = $5,
		    total_cases = $6,
		    failed_cases = $7,
		    total_ops = $8,
		    p99_latency_ms = $9,
		    core_dumps = $10,
		    asan_errors = $11,
		    rss_growth_pct_per_hour = $12,
		    advance_cursor = $13,
		    freeze_required = $14,
		    verdict_json = $15,
		    execution_json = $16,
		    chaos_json = $17,
		    infra_json = $18,
		    triage_json = $19,
		    log_tail = $20,
		    artifacts_dir = $21,
		    error_message = $22,
		    agent_summary = $23,
		    finished_at = $24
		WHERE workspace_id = $1 AND id = $2
	`, run.WorkspaceID, run.ID, run.Status, run.CommitFrom, run.CommitTo,
		run.TotalCases, run.FailedCases, run.TotalOps, run.P99LatencyMs,
		run.CoreDumps, run.AsanErrors, run.RSSGrowthPctPerHour,
		run.AdvanceCursor, run.FreezeRequired,
		normalizeJSONObject(run.VerdictJSON), normalizeJSONObject(run.ExecutionJSON),
		normalizeJSONObject(run.ChaosJSON), normalizeJSONObject(run.InfraJSON), normalizeJSONObject(run.TriageJSON),
		run.LogTail, run.ArtifactsDir, run.ErrorMessage, run.AgentSummary, run.FinishedAt)
	return err
}

func (s *Store) LinkVerificationRunTask(ctx context.Context, workspaceID, runID, taskID, sessionID, relayRunID string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE verification_runs
		SET task_id = $3, session_id = $4, relay_run_id = $5
		WHERE workspace_id = $1 AND id = $2
	`, workspaceID, runID, taskID, sessionID, relayRunID)
	return err
}

func (s *Store) LinkVerificationRunTriage(ctx context.Context, workspaceID, runID, status, taskID, sessionID, report string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE verification_runs
		SET triage_status = $3, triage_task_id = $4, triage_session_id = $5, triage_report = $6
		WHERE workspace_id = $1 AND id = $2
	`, workspaceID, runID, status, taskID, sessionID, report)
	return err
}

func (s *Store) UpdateVerificationRunTriageJSON(ctx context.Context, workspaceID, runID string, triage json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE verification_runs SET triage_json = $3 WHERE workspace_id = $1 AND id = $2
	`, workspaceID, runID, normalizeJSONObject(triage))
	return err
}

func (s *Store) ListVerificationRuns(ctx context.Context, workspaceID, suiteID string, limit int) ([]VerificationRun, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	rows, err := s.pool.Query(ctx, `SELECT `+verificationRunColumns+`
		FROM verification_runs
		WHERE workspace_id = $1 AND suite_id = $2
		ORDER BY created_at DESC
		LIMIT $3`, workspaceID, suiteID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []VerificationRun
	for rows.Next() {
		item, err := scanVerificationRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	if out == nil {
		out = []VerificationRun{}
	}
	return out, rows.Err()
}

func (s *Store) GetVerificationRun(ctx context.Context, workspaceID, id string) (VerificationRun, error) {
	row := s.pool.QueryRow(ctx, `SELECT `+verificationRunColumns+`
		FROM verification_runs WHERE workspace_id = $1 AND id = $2`, workspaceID, id)
	item, err := scanVerificationRun(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return VerificationRun{}, ErrNotFound
	}
	return item, err
}

// ActiveVerificationRuns returns non-terminal runs that were dispatched to an
// Agent, across all workspaces, so the background worker can sync them.
func (s *Store) ActiveVerificationRuns(ctx context.Context, limit int) ([]VerificationRun, error) {
	return s.verificationRunsWhere(ctx, `status IN ('queued','running') AND task_id <> ''`, limit)
}

// VerificationRunsPendingTriage returns runs whose AI triage task is in flight.
func (s *Store) VerificationRunsPendingTriage(ctx context.Context, limit int) ([]VerificationRun, error) {
	return s.verificationRunsWhere(ctx, `triage_status = 'running' AND triage_task_id <> ''`, limit)
}

func (s *Store) verificationRunsWhere(ctx context.Context, where string, limit int) ([]VerificationRun, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+verificationRunColumns+`
		FROM verification_runs
		WHERE `+where+`
		ORDER BY created_at DESC
		LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []VerificationRun
	for rows.Next() {
		item, err := scanVerificationRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

type verificationScanner interface {
	Scan(dest ...any) error
}

func scanVerificationSuite(sc verificationScanner) (VerificationSuite, error) {
	var item VerificationSuite
	var profileRaw, slotsRaw, skillRaw []byte
	err := sc.Scan(
		&item.ID, &item.WorkspaceID, &item.Name, &item.Description, &item.AgentID, &skillRaw, &item.ProjectID,
		&item.TargetRepoURL, &item.TargetBranch, &item.VerificationRepoURL, &profileRaw, &slotsRaw,
		&item.ScheduleCron, &item.Enabled, &item.AutoTriageOnFail, &item.CreatedBy, &item.LastCronSlot,
		&item.LastVerifiedCommit, &item.Status, &item.CreatedAt, &item.UpdatedAt, &item.Model,
	)
	if err != nil {
		return VerificationSuite{}, err
	}
	if len(profileRaw) == 0 {
		profileRaw = []byte("{}")
	}
	item.ProfileJSON = json.RawMessage(profileRaw)
	if len(slotsRaw) > 0 {
		_ = json.Unmarshal(slotsRaw, &item.Slots)
	}
	if len(item.Slots) == 0 {
		item.Slots = []VerificationSlot{}
	}
	item.SkillIDs = []string{}
	if len(skillRaw) > 0 {
		_ = json.Unmarshal(skillRaw, &item.SkillIDs)
	}
	return item, nil
}

func scanVerificationRun(sc verificationScanner) (VerificationRun, error) {
	var r VerificationRun
	var verdictRaw, execRaw, chaosRaw, infraRaw, triageRaw []byte
	err := sc.Scan(
		&r.ID, &r.SuiteID, &r.WorkspaceID, &r.Stage, &r.TriggerSource, &r.TriggeredBy, &r.Status,
		&r.WithChaos, &r.DryRun, &r.SoakSec, &r.CommitFrom, &r.CommitTo,
		&r.TotalCases, &r.FailedCases, &r.TotalOps, &r.P99LatencyMs,
		&r.CoreDumps, &r.AsanErrors, &r.RSSGrowthPctPerHour,
		&r.AdvanceCursor, &r.FreezeRequired,
		&verdictRaw, &execRaw, &chaosRaw, &infraRaw, &triageRaw,
		&r.LogTail, &r.ArtifactsDir, &r.ErrorMessage,
		&r.TaskID, &r.SessionID, &r.RelayRunID, &r.AgentSummary,
		&r.TriageStatus, &r.TriageTaskID, &r.TriageSessionID, &r.TriageReport,
		&r.StartedAt, &r.FinishedAt, &r.CreatedAt,
	)
	if err != nil {
		return VerificationRun{}, err
	}
	r.VerdictJSON = json.RawMessage(verdictRaw)
	r.ExecutionJSON = json.RawMessage(execRaw)
	r.ChaosJSON = json.RawMessage(chaosRaw)
	r.InfraJSON = json.RawMessage(infraRaw)
	r.TriageJSON = json.RawMessage(triageRaw)
	return r, nil
}
