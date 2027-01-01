package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/relay/controlplane"
	"github.com/KDF5000/steer/server/internal/store"
)

type verificationSuitePayload struct {
	Name                string                   `json:"name"`
	Description         string                   `json:"description"`
	AgentID             string                   `json:"agentId"`
	Model               *string                  `json:"model"`
	SkillIDs            []string                 `json:"skillIds"`
	ProjectID           string                   `json:"projectId"`
	TargetRepoURL       string                   `json:"targetRepoUrl"`
	TargetBranch        string                   `json:"targetBranch"`
	VerificationRepoURL string                   `json:"verificationRepoUrl"`
	ProfileJSON         json.RawMessage          `json:"profileJson"`
	Slots               []store.VerificationSlot `json:"slots"`
	ScheduleCron        string                   `json:"scheduleCron"`
	Enabled             *bool                    `json:"enabled"`
	AutoTriageOnFail    *bool                    `json:"autoTriageOnFail"`
	LastVerifiedCommit  string                   `json:"lastVerifiedCommit"`
}

type triggerVerificationRunPayload struct {
	Stage       string `json:"stage"` // "stage1" | "stage2" | "full"
	WithChaos   bool   `json:"withChaos"`
	DryRun      bool   `json:"dryRun"`
	SoakSec     int    `json:"soakSec"`
	Concurrency int    `json:"concurrency"`
	ChaosFaults string `json:"chaosFaults"`
}

func writeVerificationError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *Server) listVerificationSuites(w http.ResponseWriter, r *http.Request) {
	suites, err := s.store.ListVerificationSuites(r.Context(), s.workspace(r))
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"suites": suites})
}

func (s *Server) getVerificationSuite(w http.ResponseWriter, r *http.Request) {
	suite, err := s.store.GetVerificationSuite(r.Context(), s.workspace(r), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeVerificationError(w, http.StatusNotFound, "verification suite not found")
		return
	}
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, suite)
}

func (s *Server) createVerificationSuite(w http.ResponseWriter, r *http.Request) {
	var body verificationSuitePayload
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeVerificationError(w, http.StatusBadRequest, "invalid json payload")
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		writeVerificationError(w, http.StatusBadRequest, "name is required")
		return
	}
	if strings.TrimSpace(body.AgentID) == "" {
		writeVerificationError(w, http.StatusBadRequest, "agentId is required: pick the Guardian Agent that executes this suite")
		return
	}
	if _, err := s.store.Agent(r.Context(), s.workspace(r), strings.TrimSpace(body.AgentID)); err != nil {
		writeVerificationError(w, http.StatusBadRequest, "agent not found: "+strings.TrimSpace(body.AgentID))
		return
	}
	model, err := verificationModel(body.Model)
	if err != nil {
		writeVerificationError(w, http.StatusBadRequest, err.Error())
		return
	}
	if cron := strings.TrimSpace(body.ScheduleCron); cron != "" {
		if _, err := parseVerificationCron(cron); err != nil {
			writeVerificationError(w, http.StatusBadRequest, "invalid scheduleCron: "+err.Error())
			return
		}
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	autoTriage := true
	if body.AutoTriageOnFail != nil {
		autoTriage = *body.AutoTriageOnFail
	}
	suite, err := s.store.CreateVerificationSuite(r.Context(), store.VerificationSuite{
		WorkspaceID:         s.workspace(r),
		Name:                name,
		Description:         strings.TrimSpace(body.Description),
		AgentID:             strings.TrimSpace(body.AgentID),
		Model:               model,
		SkillIDs:            body.SkillIDs,
		ProjectID:           strings.TrimSpace(body.ProjectID),
		TargetRepoURL:       strings.TrimSpace(body.TargetRepoURL),
		TargetBranch:        strings.TrimSpace(body.TargetBranch),
		VerificationRepoURL: strings.TrimSpace(body.VerificationRepoURL),
		ProfileJSON:         body.ProfileJSON,
		Slots:               body.Slots,
		ScheduleCron:        strings.TrimSpace(body.ScheduleCron),
		Enabled:             enabled,
		AutoTriageOnFail:    autoTriage,
		CreatedBy:           userFromContext(r.Context()).ID,
		LastVerifiedCommit:  strings.TrimSpace(body.LastVerifiedCommit),
		Status:              "idle",
	})
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, suite)
}

func (s *Server) updateVerificationSuite(w http.ResponseWriter, r *http.Request) {
	release, ok := s.lockVerificationSuiteChange(w, r)
	if !ok {
		return
	}
	defer release()
	ws := s.workspace(r)
	id := r.PathValue("id")
	existing, err := s.store.GetVerificationSuite(r.Context(), ws, id)
	if errors.Is(err, store.ErrNotFound) {
		writeVerificationError(w, http.StatusNotFound, "verification suite not found")
		return
	}
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body verificationSuitePayload
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeVerificationError(w, http.StatusBadRequest, "invalid json payload")
		return
	}
	if strings.TrimSpace(body.Name) != "" {
		existing.Name = strings.TrimSpace(body.Name)
	}
	existing.Description = strings.TrimSpace(body.Description)
	previousAgentID := existing.AgentID
	if strings.TrimSpace(body.AgentID) != "" {
		if _, err := s.store.Agent(r.Context(), ws, strings.TrimSpace(body.AgentID)); err != nil {
			writeVerificationError(w, http.StatusBadRequest, "agent not found: "+strings.TrimSpace(body.AgentID))
			return
		}
		existing.AgentID = strings.TrimSpace(body.AgentID)
	}
	if body.Model != nil {
		model, err := verificationModel(body.Model)
		if err != nil {
			writeVerificationError(w, http.StatusBadRequest, err.Error())
			return
		}
		existing.Model = model
	} else if strings.TrimSpace(body.AgentID) != "" && strings.TrimSpace(body.AgentID) != previousAgentID {
		existing.Model = ""
	}
	if body.SkillIDs != nil {
		existing.SkillIDs = body.SkillIDs
	}
	existing.ProjectID = strings.TrimSpace(body.ProjectID)
	existing.TargetRepoURL = strings.TrimSpace(body.TargetRepoURL)
	if strings.TrimSpace(body.TargetBranch) != "" {
		existing.TargetBranch = strings.TrimSpace(body.TargetBranch)
	}
	existing.VerificationRepoURL = strings.TrimSpace(body.VerificationRepoURL)
	if len(bytesTrimmed(body.ProfileJSON)) > 0 {
		existing.ProfileJSON = body.ProfileJSON
	}
	if len(body.Slots) > 0 {
		existing.Slots = body.Slots
	}
	existing.ScheduleCron = strings.TrimSpace(body.ScheduleCron)
	if existing.ScheduleCron != "" {
		if _, err := parseVerificationCron(existing.ScheduleCron); err != nil {
			writeVerificationError(w, http.StatusBadRequest, "invalid scheduleCron: "+err.Error())
			return
		}
	}
	if body.Enabled != nil {
		existing.Enabled = *body.Enabled
	}
	if body.AutoTriageOnFail != nil {
		existing.AutoTriageOnFail = *body.AutoTriageOnFail
	}
	if strings.TrimSpace(body.LastVerifiedCommit) != "" {
		existing.LastVerifiedCommit = strings.TrimSpace(body.LastVerifiedCommit)
	}

	updated, err := s.store.UpdateVerificationSuite(r.Context(), existing)
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func bytesTrimmed(raw json.RawMessage) []byte {
	return []byte(strings.TrimSpace(string(raw)))
}

func (s *Server) deleteVerificationSuite(w http.ResponseWriter, r *http.Request) {
	release, ok := s.lockVerificationSuiteChange(w, r)
	if !ok {
		return
	}
	defer release()
	err := s.store.DeleteVerificationSuite(r.Context(), s.workspace(r), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeVerificationError(w, http.StatusNotFound, "verification suite not found")
		return
	}
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (s *Server) unfreezeVerificationSuite(w http.ResponseWriter, r *http.Request) {
	ws := s.workspace(r)
	id := r.PathValue("id")
	if err := s.store.UpdateVerificationSuiteStatus(r.Context(), ws, id, "idle", ""); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeVerificationError(w, http.StatusNotFound, "verification suite not found")
			return
		}
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	suite, err := s.store.GetVerificationSuite(r.Context(), ws, id)
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, suite)
}

func (s *Server) listVerificationRuns(w http.ResponseWriter, r *http.Request) {
	limit := 30
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	runs, err := s.store.ListVerificationRuns(r.Context(), s.workspace(r), r.PathValue("id"), limit)
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"runs": runs})
}

func (s *Server) getVerificationRun(w http.ResponseWriter, r *http.Request) {
	run, err := s.store.GetVerificationRun(r.Context(), s.workspace(r), r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeVerificationError(w, http.StatusNotFound, "verification run not found")
		return
	}
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Refresh an in-flight run from Relay so the detail view is live without
	// waiting for the background worker tick.
	if run.Status == "queued" || run.Status == "running" {
		if synced, syncErr := s.syncVerificationRun(r.Context(), run); syncErr == nil {
			run = synced
		}
	}
	if verificationDetailsNeedRestore(run) {
		if restored, restoreErr := s.restoreVerificationRunDetails(r.Context(), run); restoreErr == nil {
			run = restored
		}
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) triggerVerificationRun(w http.ResponseWriter, r *http.Request) {
	suite, run, err := s.startVerificationRun(r.Context(), s.workspace(r), r.PathValue("id"), r.Body, "manual", userFromContext(r.Context()).ID)
	if err != nil {
		var requestErr taskRequestError
		if errors.As(err, &requestErr) {
			writeVerificationError(w, requestErr.Status, requestErr.Message)
			return
		}
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	_ = suite
	writeJSON(w, http.StatusAccepted, run)
}

// startVerificationRun validates the suite, persists a queued run and hands it
// to the Guardian Agent. A dispatch failure is stored on the run and returned
// as a normal result so manual and scheduled triggers surface the same state.
func (s *Server) startVerificationRun(ctx context.Context, ws, suiteID string, body io.Reader, trigger, triggeredBy string) (store.VerificationSuite, store.VerificationRun, error) {
	release, lockErr := s.store.TryConversationLock(ctx, ws, "verification-operation:"+suiteID)
	if lockErr != nil {
		return store.VerificationSuite{}, store.VerificationRun{}, taskRequestError{Status: http.StatusConflict, Message: "verification operation is being submitted; retry shortly"}
	}
	defer release()
	suite, err := s.store.GetVerificationSuite(ctx, ws, suiteID)
	if errors.Is(err, store.ErrNotFound) {
		return suite, store.VerificationRun{}, taskRequestError{Status: http.StatusNotFound, Message: "verification suite not found"}
	}
	if err != nil {
		return suite, store.VerificationRun{}, err
	}
	recoveries, err := s.store.VerificationMonitorRecoveries(ctx, ws, suiteID, true)
	if err != nil {
		return suite, store.VerificationRun{}, err
	}
	if len(recoveries) > 0 {
		return suite, store.VerificationRun{}, taskRequestError{Status: http.StatusConflict, Message: "persistent task recovery is in progress; wait before starting verification"}
	}
	if suite.Status == "frozen" {
		return suite, store.VerificationRun{}, taskRequestError{Status: http.StatusConflict, Message: "suite is frozen after a previous failure; unfreeze before triggering a new run"}
	}
	if suite.Status == "running" {
		return suite, store.VerificationRun{}, taskRequestError{Status: http.StatusConflict, Message: "suite already has a run in progress"}
	}
	if strings.TrimSpace(suite.AgentID) == "" {
		return suite, store.VerificationRun{}, taskRequestError{Status: http.StatusBadRequest, Message: "suite has no Guardian Agent; assign one in the Skill adapter tab"}
	}

	req, err := resolveVerificationRunPayload(body, suite.ProfileJSON)
	if err != nil {
		return suite, store.VerificationRun{}, taskRequestError{Status: http.StatusBadRequest, Message: err.Error()}
	}

	now := time.Now().UTC()
	run, err := s.store.CreateVerificationRun(ctx, store.VerificationRun{
		SuiteID:       suite.ID,
		WorkspaceID:   ws,
		Stage:         req.Stage,
		TriggerSource: trigger,
		TriggeredBy:   triggeredBy,
		Status:        "queued",
		WithChaos:     req.WithChaos,
		DryRun:        req.DryRun,
		SoakSec:       req.SoakSec,
		CommitFrom:    suite.LastVerifiedCommit,
		StartedAt:     &now,
	})
	if err != nil {
		return suite, run, err
	}
	_ = s.store.UpdateVerificationSuiteStatus(ctx, ws, suite.ID, "running", "")

	run, dispatchErr := s.dispatchVerificationRun(ctx, suite, run, req)
	if dispatchErr != nil {
		s.failVerificationRun(ctx, suite, run, dispatchErr.Error())
		return suite, run, nil
	}
	return suite, run, nil
}

// dispatchVerificationRun submits the Guardian Agent task through the regular
// conversation path, so the run is visible as a Steer conversation the user can
// open, watch and continue (e.g. follow-up triage questions).
func (s *Server) dispatchVerificationRun(ctx context.Context, suite store.VerificationSuite, run store.VerificationRun, req triggerVerificationRunPayload) (store.VerificationRun, error) {
	meta, _ := json.Marshal(map[string]any{
		"source":       "verification",
		"suiteId":      suite.ID,
		"suiteName":    suite.Name,
		"runId":        run.ID,
		"stage":        run.Stage,
		"trigger":      run.TriggerSource,
		"triggeredBy":  run.TriggeredBy,
		"withChaos":    run.WithChaos,
		"dryRun":       run.DryRun,
		"soakSec":      run.SoakSec,
		"concurrency":  req.Concurrency,
		"chaosFaults":  strings.TrimSpace(req.ChaosFaults),
		"lastVerified": suite.LastVerifiedCommit,
		"targetRepo":   suite.TargetRepoURL,
		"targetBranch": suite.TargetBranch,
		"verifyRepo":   suite.VerificationRepoURL,
		"commitFrom":   run.CommitFrom,
	})
	monitorPrompt, err := s.monitorInstructions(suite)
	if err != nil {
		return run, err
	}
	in := chatRequest{
		AgentID:        suite.AgentID,
		Model:          &suite.Model,
		SkillIDs:       suite.SkillIDs,
		ProjectID:      optionalTrimmed(suite.ProjectID),
		Prompt:         buildVerificationPrompt(suite, run, req) + monitorPrompt,
		Metadata:       meta,
		IdempotencyKey: "verification:" + run.ID,
	}
	result, _, err := s.submitConversationTask(ctx, suite.WorkspaceID, in, nil, "verification")
	if err != nil {
		return run, fmt.Errorf("dispatch Guardian Agent task: %w", err)
	}
	if err := s.store.LinkVerificationRunTask(ctx, suite.WorkspaceID, run.ID, result.Task.ID, result.Task.ConversationID, result.Task.RelayRunID); err != nil {
		return run, err
	}
	run.TaskID = result.Task.ID
	run.SessionID = result.Task.ConversationID
	run.RelayRunID = result.Task.RelayRunID
	if result.Task.Status != "" && result.Task.Status != string(relay.RunQueued) {
		run.Status = "running"
		_ = s.store.UpdateVerificationRun(ctx, run)
	}
	return run, nil
}

func (s *Server) cancelVerificationRun(w http.ResponseWriter, r *http.Request) {
	ws := s.workspace(r)
	runID := r.PathValue("id")
	release, lockErr := s.store.TryConversationLock(r.Context(), ws, "verification-sync:"+runID)
	if lockErr != nil {
		writeVerificationError(w, http.StatusConflict, "verification run is being synchronized; retry cancellation")
		return
	}
	defer release()
	run, err := s.store.GetVerificationRun(r.Context(), ws, runID)
	if errors.Is(err, store.ErrNotFound) {
		writeVerificationError(w, http.StatusNotFound, "verification run not found")
		return
	}
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if run.Status != "queued" && run.Status != "running" {
		writeJSON(w, http.StatusOK, map[string]any{"cancelled": false, "status": run.Status, "runId": runID})
		return
	}
	if run.RelayRunID != "" && s.relay != nil {
		if _, err := s.relay.CancelRun(r.Context(), run.RelayRunID, controlplane.CancelRequest{
			Reason:      "Cancelled from Steer Verification",
			RequestedBy: "steer-verification",
		}); err != nil {
			writeVerificationError(w, http.StatusBadGateway, "cancel Relay run: "+err.Error())
			return
		}
	}
	now := time.Now().UTC()
	run.Status = "cancelled"
	run.FinishedAt = &now
	_ = s.store.UpdateVerificationRun(r.Context(), run)
	_ = s.store.UpdateVerificationSuiteStatus(r.Context(), ws, run.SuiteID, "idle", "")
	writeJSON(w, http.StatusOK, map[string]any{"cancelled": true, "status": run.Status, "runId": runID})
}

// triageVerificationRun starts an AI triage turn in the run's conversation. The
// Guardian Agent already holds the execution context there, so it only needs the
// instruction to investigate and report.
func (s *Server) triageVerificationRun(w http.ResponseWriter, r *http.Request) {
	ws := s.workspace(r)
	run, err := s.store.GetVerificationRun(r.Context(), ws, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeVerificationError(w, http.StatusNotFound, "verification run not found")
		return
	}
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if run.Status == "queued" || run.Status == "running" {
		writeVerificationError(w, http.StatusConflict, "wait for the run to finish before starting triage")
		return
	}
	if run.TriageStatus == "running" {
		writeJSON(w, http.StatusAccepted, run)
		return
	}
	suite, err := s.store.GetVerificationSuite(r.Context(), ws, run.SuiteID)
	if err != nil {
		writeVerificationError(w, http.StatusInternalServerError, err.Error())
		return
	}
	updated, err := s.startVerificationTriage(r.Context(), suite, run)
	if err != nil {
		writeVerificationError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, updated)
}

func (s *Server) startVerificationTriage(ctx context.Context, suite store.VerificationSuite, run store.VerificationRun) (store.VerificationRun, error) {
	sessionID := run.SessionID
	if sessionID == "" && run.Stage != "monitor" {
		return run, errors.New("run has no Agent conversation to triage in")
	}
	meta, _ := json.Marshal(map[string]any{
		"source":  "verification",
		"kind":    "triage",
		"suiteId": suite.ID,
		"runId":   run.ID,
	})
	key := "verification-triage:" + run.ID + ":" + strconv.FormatInt(time.Now().UnixNano(), 10)
	if run.Stage == "monitor" {
		key = "verification-monitor-triage:" + run.ID
	}
	result, _, err := s.submitConversationTask(ctx, suite.WorkspaceID, chatRequest{
		AgentID:        suite.AgentID,
		Model:          &suite.Model,
		SkillIDs:       suite.SkillIDs,
		ProjectID:      optionalTrimmed(suite.ProjectID),
		SessionID:      optionalTrimmed(sessionID),
		Prompt:         buildVerificationTriagePrompt(suite, run),
		Metadata:       meta,
		IdempotencyKey: key,
	}, nil, "verification")
	if err != nil {
		return run, fmt.Errorf("dispatch triage task: %w", err)
	}
	if err := s.store.LinkVerificationRunTriage(ctx, suite.WorkspaceID, run.ID, "running", result.Task.ID, result.Task.ConversationID, run.TriageReport); err != nil {
		return run, err
	}
	run.TriageStatus = "running"
	run.TriageTaskID = result.Task.ID
	run.TriageSessionID = result.Task.ConversationID
	return run, nil
}

func (s *Server) failVerificationRun(ctx context.Context, suite store.VerificationSuite, run store.VerificationRun, errMsg string) {
	now := time.Now().UTC()
	run.Status = "failed"
	run.ErrorMessage = errMsg
	run.FinishedAt = &now
	_ = s.store.UpdateVerificationRun(ctx, run)
	_ = s.store.UpdateVerificationSuiteStatus(ctx, suite.WorkspaceID, suite.ID, "failed", "")
}

// An empty selection explicitly follows the Agent default instead of retaining
// a previous session override. The runtime validates model availability.
func verificationModel(requested *string) (string, error) {
	model := strings.TrimSpace(value(requested))
	if len(model) > 256 || strings.ContainsAny(model, "\r\n\x00") {
		return "", errors.New("Invalid model name")
	}
	return model, nil
}
