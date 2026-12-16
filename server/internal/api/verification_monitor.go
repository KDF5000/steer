package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
)

type monitorSnapshot struct {
	SchemaVersion string            `json:"schema_version"`
	Status        string            `json:"status"`
	ObservedAt    float64           `json:"observed_at"`
	Controller    string            `json:"controller"`
	Cohorts       []json.RawMessage `json:"cohorts"`
	Incidents     []struct {
		ID         string   `json:"id"`
		Message    string   `json:"message"`
		Timestamp  float64  `json:"timestamp"`
		ResolvedAt *float64 `json:"resolved_at"`
	} `json:"incidents"`
}

func monitorToken(secret, ws, suite string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("verification-monitor\x00" + ws + "\x00" + suite))
	return hex.EncodeToString(mac.Sum(nil))
}
func persistentVerificationEnabled(raw json.RawMessage) bool {
	var p struct {
		Schema      string `json:"schema_version"`
		LongRunning struct {
			Enabled *bool `json:"enabled"`
		} `json:"long_running"`
	}
	if json.Unmarshal(raw, &p) != nil {
		return false
	}
	if p.LongRunning.Enabled != nil {
		return *p.LongRunning.Enabled
	}
	return false
}
func (s *Server) monitorInstructions(suite store.VerificationSuite) (string, error) {
	if !persistentVerificationEnabled(suite.ProfileJSON) {
		return "", nil
	}
	base := strings.TrimRight(os.Getenv("STEER_PUBLIC_URL"), "/")
	secret := os.Getenv("STEER_VERIFICATION_MONITOR_SECRET")
	parsed, err := url.Parse(base)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || len(secret) < 32 {
		return "", fmt.Errorf("persistent verification requires STEER_PUBLIC_URL and a monitor signing secret on the control plane")
	}
	callback, _ := json.Marshal(map[string]string{"url": base + "/api/v1/verification/monitor-ingest/" + suite.ID, "token": monitorToken(secret, suite.WorkspaceID, suite.ID)})
	return "\nPERSISTENT MONITOR CREDENTIAL: write the following JSON to monitor_callback.json with file mode 0600 in the execution workspace. It is scoped only to this suite's monitoring ingress. Do not print or include the token in reports. The Skill's persistent supervisor must verify delivery and keep reporting after this Agent turn ends. Never disable monitoring to obtain PASS.\n" + string(callback) + "\n", nil
}
func validateMonitorSnapshot(raw json.RawMessage, now time.Time) (monitorSnapshot, error) {
	var p monitorSnapshot
	if json.Unmarshal(raw, &p) != nil || p.SchemaVersion != "steer.verification.observation.v1" {
		return p, fmt.Errorf("unsupported observation")
	}
	if p.Status != "healthy" && p.Status != "failed" && p.Status != "unknown" && p.Status != "starting" {
		return p, fmt.Errorf("invalid observation status")
	}
	if p.Controller == "" || len(p.Cohorts) == 0 || len(p.Cohorts) > 128 || len(p.Incidents) > 1000 {
		return p, fmt.Errorf("invalid observation inventory")
	}
	if p.ObservedAt < float64(now.Add(-5*time.Minute).Unix()) || p.ObservedAt > float64(now.Add(time.Minute).Unix()) {
		return p, fmt.Errorf("stale or future observation")
	}
	cohortIDs := map[string]bool{}
	for _, raw := range p.Cohorts {
		var cohort struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		}
		if json.Unmarshal(raw, &cohort) != nil || cohort.ID == "" || cohortIDs[cohort.ID] {
			return p, fmt.Errorf("invalid cohort identity")
		}
		cohortIDs[cohort.ID] = true
		if cohort.Status != "healthy" && cohort.Status != "failed" && cohort.Status != "unknown" && cohort.Status != "starting" && cohort.Status != "retired" {
			return p, fmt.Errorf("invalid cohort status")
		}
		if p.Status == "healthy" && cohort.Status != "healthy" {
			return p, fmt.Errorf("healthy observation contains unhealthy cohort")
		}
	}
	seen := map[string]bool{}
	for _, event := range p.Incidents {
		if event.ID == "" || len(event.ID) > 128 || seen[event.ID] || event.Message == "" || len(event.Message) > 4096 {
			return p, fmt.Errorf("invalid incident")
		}
		seen[event.ID] = true
	}
	return p, nil
}
func (s *Server) ingestVerificationMonitor(w http.ResponseWriter, r *http.Request) {
	suite, err := s.store.VerificationSuiteForMonitor(r.Context(), r.PathValue("id"))
	secret := os.Getenv("STEER_VERIFICATION_MONITOR_SECRET")
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if err != nil || !persistentVerificationEnabled(suite.ProfileJSON) || len(secret) < 32 || !hmac.Equal([]byte(token), []byte(monitorToken(secret, suite.WorkspaceID, suite.ID))) {
		writeVerificationError(w, 401, "invalid monitor credential")
		return
	}
	var body struct {
		Sequence int64           `json:"sequence"`
		Snapshot json.RawMessage `json:"snapshot"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&body) != nil || body.Sequence <= 0 {
		writeVerificationError(w, 400, "invalid monitor report")
		return
	}
	snapshot, err := validateMonitorSnapshot(body.Snapshot, time.Now())
	if err != nil {
		writeVerificationError(w, 400, err.Error())
		return
	}
	// Incident writes precede the heartbeat ACK. A retry cannot lose an event.
	for _, event := range snapshot.Incidents {
		if event.ResolvedAt != nil {
			continue
		} // Resolution never erases stored incident history.
		if err = s.recordMonitorIncident(r.Context(), suite, event.ID, event.Message, body.Snapshot); err != nil {
			writeVerificationError(w, 500, "incident storage failed")
			return
		}
	}
	err = s.store.RecordVerificationMonitor(r.Context(), store.VerificationMonitor{SuiteID: suite.ID, WorkspaceID: suite.WorkspaceID, Sequence: body.Sequence, Snapshot: body.Snapshot})
	if err != nil {
		writeVerificationError(w, 500, "monitor storage failed")
		return
	}
	writeJSON(w, 200, map[string]bool{"accepted": true})
}
func (s *Server) recordMonitorIncident(ctx context.Context, suite store.VerificationSuite, eventID, message string, evidence json.RawMessage) error {
	hash := sha256.Sum256([]byte(suite.ID + "\x00" + eventID))
	execution, _ := json.Marshal(map[string]any{"persistent_observation": json.RawMessage(evidence), "incident_id": eventID})
	return s.store.RecordVerificationMonitorIncident(ctx, store.VerificationRun{ID: "vmon_" + hex.EncodeToString(hash[:16]), SuiteID: suite.ID, WorkspaceID: suite.WorkspaceID, ErrorMessage: message, ExecutionJSON: execution})
}
func (s *Server) listVerificationMonitors(w http.ResponseWriter, r *http.Request) {
	monitors, err := s.store.VerificationMonitors(r.Context(), s.workspace(r))
	if err != nil {
		writeVerificationError(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"monitors": monitors})
}
func (s *Server) syncVerificationMonitors(ctx context.Context) {
	monitors, err := s.store.VerificationMonitors(ctx, "")
	if err != nil {
		return
	}
	for _, m := range monitors {
		if time.Since(m.LastSeenAt) < 2*time.Minute {
			continue
		}
		suite, err := s.store.GetVerificationSuite(ctx, m.WorkspaceID, m.SuiteID)
		if err != nil || !suite.Enabled || !persistentVerificationEnabled(suite.ProfileJSON) {
			continue
		}
		_ = s.recordMonitorIncident(ctx, suite, fmt.Sprintf("heartbeat-missing:%d", m.Sequence), "Persistent monitoring heartbeat missing; continuity cannot be confirmed", m.Snapshot)
	}
	incidents, err := s.store.PendingVerificationMonitorIncidents(ctx)
	if err != nil {
		return
	}
	for _, run := range incidents {
		suite, err := s.store.GetVerificationSuite(ctx, run.WorkspaceID, run.SuiteID)
		if err != nil || !suite.AutoTriageOnFail {
			continue
		}
		// New conversation; do not interrupt the daily experiment's Agent turn.
		_, _ = s.startVerificationTriage(ctx, suite, run)
	}
}

// nonBlockingPersistentCheck requires one unambiguous deterministic Oracle check.
func nonBlockingPersistentCheck(raw json.RawMessage) bool {
	var verdict struct {
		Checks []struct {
			Name     string `json:"name"`
			Status   string `json:"status"`
			Blocking *bool  `json:"blocking"`
		} `json:"checks"`
	}
	if json.Unmarshal(raw, &verdict) != nil {
		return false
	}
	count := 0
	for _, check := range verdict.Checks {
		if check.Name != "persistent_observation" {
			continue
		}
		count++
		if check.Status != "observe" || check.Blocking == nil || *check.Blocking {
			return false
		}
	}
	return count == 1
}
func (s *Server) enforceVerificationMonitor(ctx context.Context, run *store.VerificationRun, suite store.VerificationSuite) {
	if !persistentVerificationEnabled(suite.ProfileJSON) || run.DryRun {
		return
	}
	reason := "Persistent observation evidence is missing or unhealthy"
	var evidence struct {
		Observation struct {
			Schema       string `json:"schema_version"`
			Status       string `json:"status"`
			Continuous   bool   `json:"continuous"`
			Blocking     *bool  `json:"blocking"`
			RetestPolicy string `json:"retest_policy"`
		} `json:"persistent_observation"`
	}
	if json.Unmarshal(run.ExecutionJSON, &evidence) == nil {
		observation := evidence.Observation
		daily := run.Stage != "monitor" && observation.Schema == "steer.verification.observation.v1" && observation.Blocking != nil && !*observation.Blocking && observation.RetestPolicy == "daily_fresh_execution" && nonBlockingPersistentCheck(run.VerdictJSON)
		if daily || (observation.Status == "healthy" && observation.Continuous) {
			monitors, err := s.store.VerificationMonitors(ctx, suite.WorkspaceID)
			if err == nil {
				for _, m := range monitors {
					if m.SuiteID != suite.ID {
						continue
					}
					snapshot, err := validateMonitorSnapshot(m.Snapshot, time.Now())
					if err != nil || time.Since(m.LastSeenAt) > 2*time.Minute {
						break
					}
					// Daily experiments retest historical failures independently, but still
					// require a valid heartbeat received through authenticated ingress.
					if daily && (snapshot.Status == "healthy" || snapshot.Status == "failed") {
						return
					}
					if snapshot.Status != "healthy" {
						break
					}
					open := false
					for _, event := range snapshot.Incidents {
						if event.ResolvedAt == nil {
							open = true
							break
						}
					}
					if !open {
						return
					}
					reason = "Unresolved persistent verification incident"
					break
				}
			}
		}
	}
	run.Status = "failed"
	run.AdvanceCursor = false
	run.FreezeRequired = true
	run.ErrorMessage = firstNonEmpty(run.ErrorMessage, reason)
}
