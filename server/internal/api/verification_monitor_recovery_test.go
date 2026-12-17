package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func monitorRecoveryFixture(t *testing.T) (store.VerificationMonitorRecovery, monitorRecoveryReport, monitorRecoveryEvidence, store.VerificationMonitor) {
	t.Helper()
	now := time.Now().UTC()
	baseline := jsonRaw(`{"schema_version":"steer.verification.observation.v1","controller":"controller","cohorts":[{"id":"driver","generation":"old","live":{"cases":[{"id":"read"},{"id":"write"}]},"incidents":[{"id":"failure"}]}]}`)
	r := store.VerificationMonitorRecovery{ID: "recovery", SuiteID: "suite", CohortID: "driver", PreviousGeneration: "old", BaselineSequence: 10, BaselineSnapshot: baseline, CreatedAt: now.Add(-time.Minute)}
	var report monitorRecoveryReport
	_ = json.Unmarshal(jsonRaw(`{"schema_version":"steer.verification.monitor-recovery.v1","recovery_id":"recovery","cohort_id":"driver","previous_generation":"old","new_generation":"new","status":"recovered","checks":[{"name":"preserved_evidence","status":"passed"},{"name":"preserved_data","status":"passed"},{"name":"workload_ready","status":"passed"},{"name":"workload_progress","status":"passed"},{"name":"monitor_delivery","status":"passed"}]}`), &report)
	data := map[string]any{"schema_version": "steer.verification.monitor-recovery-evidence.v1", "recovery_id": "recovery", "cohort_id": "driver", "previous_generation": "old", "new_generation": "new", "old_evidence": []string{"preserved/old-state.json"}, "data_checks": []map[string]string{{"name": "retained data bytes", "status": "passed"}}, "samples": []map[string]any{
		{"observed_at": now.Add(-35 * time.Second).Unix(), "generation": "new", "cases": []recoveryCase{{ID: "read", Ops: 100, Running: true}, {ID: "write", Ops: 100, Running: true}}},
		{"observed_at": now.Add(-15 * time.Second).Unix(), "generation": "new", "cases": []recoveryCase{{ID: "read", Ops: 120, Running: true}, {ID: "write", Ops: 130, Running: true}}},
	}}
	raw, _ := json.Marshal(data)
	var evidence monitorRecoveryEvidence
	_ = json.Unmarshal(raw, &evidence)
	live := map[string]any{"schema_version": "steer.verification.observation.v1", "status": "healthy", "observed_at": now.Unix(), "controller": "controller", "cohorts": []map[string]any{{"id": "driver", "generation": "new", "started_at": now.Add(-50 * time.Second).Unix(), "status": "healthy", "live": map[string]any{"cases": []recoveryCase{{ID: "read", Ops: 140, Running: true}, {ID: "write", Ops: 150, Running: true}}}}}, "incidents": []map[string]any{{"id": "failure", "message": "original failure", "resolved_at": now.Unix()}}}
	snapshot, _ := json.Marshal(live)
	return r, report, evidence, store.VerificationMonitor{SuiteID: "suite", Sequence: 11, Snapshot: snapshot, LastSeenAt: now}
}
func TestMonitorRecoveryRequiresIndependentLiveEvidence(t *testing.T) {
	cases := []struct {
		name   string
		change func(*store.VerificationMonitorRecovery, *monitorRecoveryReport, *monitorRecoveryEvidence, *store.VerificationMonitor)
	}{
		{"valid", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
		}},
		{"wrong recovery", func(_ *store.VerificationMonitorRecovery, p *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			p.RecoveryID = "other"
		}},
		{"unchanged generation", func(_ *store.VerificationMonitorRecovery, p *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			p.NewGeneration = "old"
		}},
		{"missing check", func(_ *store.VerificationMonitorRecovery, p *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			p.Checks = p.Checks[:4]
		}},
		{"duplicate check", func(_ *store.VerificationMonitorRecovery, p *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			p.Checks[1] = p.Checks[0]
		}},
		{"missing old evidence", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.OldEvidence = nil
		}},
		{"data failed", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.DataChecks[0].Status = "failed"
		}},
		{"stale heartbeat", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, m *store.VerificationMonitor) {
			m.LastSeenAt = time.Now().Add(-3 * time.Minute)
		}},
		{"old sequence", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, m *store.VerificationMonitor) {
			m.Sequence = 10
		}},
		{"cross suite", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, m *store.VerificationMonitor) {
			m.SuiteID = "other"
		}},
		{"missing case", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[1].Cases = e.Samples[1].Cases[:1]
		}},
		{"failed case", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[1].Cases[0].Failures = 1
		}},
		{"stalled case", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[1].Cases[0].Ops = 100
		}},
		{"invented progress", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[1].Cases[0].Ops = 999
		}},
		{"short observation", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[1].ObservedAt = e.Samples[0].ObservedAt + 1
		}},
		{"historical samples", func(r *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[0].ObservedAt = float64(r.CreatedAt.Add(-time.Minute).Unix())
		}},
		{"future samples", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, e *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			e.Samples[1].ObservedAt = float64(time.Now().Add(time.Minute).Unix())
		}},
		{"another task restarted", func(r *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			var v map[string]any
			_ = json.Unmarshal(r.BaselineSnapshot, &v)
			v["cohorts"] = append(v["cohorts"].([]any), map[string]string{"id": "peer", "generation": "preserved"})
			r.BaselineSnapshot, _ = json.Marshal(v)
		}},
		{"original incident unresolved", func(_ *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, m *store.VerificationMonitor) {
			var v map[string]any
			_ = json.Unmarshal(m.Snapshot, &v)
			v["incidents"] = []map[string]string{{"id": "failure", "message": "original failure"}}
			m.Snapshot, _ = json.Marshal(v)
		}},
		{"original case removed", func(r *store.VerificationMonitorRecovery, _ *monitorRecoveryReport, _ *monitorRecoveryEvidence, _ *store.VerificationMonitor) {
			r.BaselineSnapshot = jsonRaw(`{"cohorts":[{"id":"driver","live":{"cases":[{"id":"removed"}]}}]}`)
		}},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			r, p, e, m := monitorRecoveryFixture(t)
			tt.change(&r, &p, &e, &m)
			err := validateMonitorRecovery(r, p, e, m, time.Now())
			if (err == nil) != (tt.name == "valid") {
				t.Fatalf("validation: %v", err)
			}
		})
	}
}
func TestMonitorRecoveryPromptScope(t *testing.T) {
	r, _, _, _ := monitorRecoveryFixture(t)
	prompt := buildMonitorRecoveryPrompt(store.VerificationSuite{ID: "suite", ProfileJSON: jsonRaw(`{}`), VerificationRepoURL: "git@example:test.git"}, r)
	for _, need := range []string{"只恢复选中的 cohort", "其他 cohort", "不修改被测产品", "保留原始 FAIL", "monitor_recovery_report.json", "monitor_recovery_evidence.json", "15 秒", "previous_generation", "git@example:test.git"} {
		if !strings.Contains(prompt, need) {
			t.Fatalf("missing recovery instruction %s", need)
		}
	}
	for _, business := range []string{"bytestore", "horus", "rs2", "ms2"} {
		if strings.Contains(strings.ToLower(prompt), business) {
			t.Fatalf("domain-specific recovery instruction: %s", business)
		}
	}
}

func TestMonitorRecoveryArtifactBounds(t *testing.T) {
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/large") {
			_, _ = w.Write([]byte(strings.Repeat("x", (256<<10)+1)))
			return
		}
		_, _ = w.Write([]byte("{}"))
	}))
	defer fake.Close()
	s := New(nil, fake.URL, "", fake.URL, "test", nil)
	for _, tt := range []struct {
		name      string
		artifacts []relay.Artifact
		wantError bool
	}{
		{"bounded", []relay.Artifact{{ID: "small", Name: "monitor_recovery_report.json"}}, false},
		{"oversized", []relay.Artifact{{ID: "large", Name: "monitor_recovery_report.json"}}, true},
		{"ambiguous", []relay.Artifact{{ID: "small", Name: "monitor_recovery_report.json"}, {ID: "other", Name: "monitor_recovery_report.json"}}, true},
		{"unrelated large logs", []relay.Artifact{{ID: "large", Name: "diagnostics.log"}}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := s.monitorRecoveryArtifacts(context.Background(), runProjection{Artifacts: tt.artifacts})
			if (err != nil) != tt.wantError {
				t.Fatalf("artifact bounds: %v", err)
			}
		})
	}
}
func TestMonitorRecoveryHTTPDispatchIsolation(t *testing.T) {
	db := os.Getenv("STEER_TEST_DATABASE_URL")
	if db == "" {
		t.Skip("set STEER_TEST_DATABASE_URL")
	}
	ctx := context.Background()
	st, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err = st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	wid := "monitor-recovery-" + uuid.NewString()
	if err = st.EnsureWorkspace(ctx, wid, "Recovery test"); err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Recovery", RuntimeProvider: "test"})
	if err != nil {
		t.Fatal(err)
	}
	dispatched := 0
	var fakeMu sync.Mutex
	runStatus := "queued"
	artifacts := []relay.Artifact{}
	contents := map[string][]byte{}
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fakeMu.Lock()
		defer fakeMu.Unlock()
		switch {
		case r.Method == "POST" && r.URL.Path == "/v1/runs":
			var request relay.Request
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Error(err)
			}
			dispatched++
			writeJSON(w, 202, map[string]any{"id": uuid.NewString(), "status": "queued"})
		case r.URL.Path == "/v1/nodes":
			writeJSON(w, 200, []map[string]any{{"id": "node", "runtimes": []map[string]any{{"id": "node/test", "provider": "test"}}}})
		case strings.HasSuffix(r.URL.Path, "/artifacts"):
			writeJSON(w, 200, artifacts)
		case strings.HasPrefix(r.URL.Path, "/v1/artifacts/"):
			raw, ok := contents[strings.TrimPrefix(r.URL.Path, "/v1/artifacts/")]
			if !ok {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(raw)
		case strings.HasSuffix(r.URL.Path, "/events"):
			writeJSON(w, 200, []any{})
		case strings.HasPrefix(r.URL.Path, "/v1/runs/"):
			writeJSON(w, 200, map[string]string{"id": strings.TrimPrefix(r.URL.Path, "/v1/runs/"), "status": runStatus})
		default:
			http.NotFound(w, r)
		}
	}))
	defer fake.Close()
	t.Setenv("STEER_PUBLIC_URL", "https://steer.example")
	t.Setenv("STEER_VERIFICATION_MONITOR_SECRET", strings.Repeat("x", 32))
	s := New(st, fake.URL, "", fake.URL, wid, nil)
	suite, err := st.CreateVerificationSuite(ctx, store.VerificationSuite{WorkspaceID: wid, Name: "persistent", AgentID: agent.ID, ProfileJSON: jsonRaw(`{"long_running":{"enabled":true}}`), Status: "passed", LastVerifiedCommit: "preserved"})
	if err != nil {
		t.Fatal(err)
	}
	snapshot := jsonRaw(`{"schema_version":"steer.verification.observation.v1","status":"failed","controller":"controller","cohorts":[{"id":"driver","status":"failed","generation":"old"}],"incidents":[]}`)
	if err = st.RecordVerificationMonitor(ctx, store.VerificationMonitor{SuiteID: suite.ID, WorkspaceID: wid, Sequence: 10, Snapshot: snapshot}); err != nil {
		t.Fatal(err)
	}
	send := func(body string, want int) store.VerificationMonitorRecovery {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/v1/verification/suites/"+suite.ID+"/monitor-recoveries", strings.NewReader(body))
		res := httptest.NewRecorder()
		s.Handler().ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("HTTP %d: %s", res.Code, res.Body.String())
		}
		var r store.VerificationMonitorRecovery
		_ = json.Unmarshal(res.Body.Bytes(), &r)
		return r
	}
	send(`{"cohortId":"driver","generation":"stale"}`, 409)
	first := send(`{"cohortId":"driver","generation":"old","reason":"inspect retained failure"}`, 202)
	second := send(`{"cohortId":"driver","generation":"old"}`, 202)
	fakeMu.Lock()
	count := dispatched
	fakeMu.Unlock()
	if first.ID == "" || first.ID != second.ID || first.TaskID == "" || first.SessionID == "" || count != 1 {
		t.Fatalf("duplicate or unlinked recovery: %+v %+v %d", first, second, count)
	}
	send(`{"cohortId":"another","generation":"old"}`, 409)
	for _, method := range []string{"PUT", "DELETE"} {
		req := httptest.NewRequest(method, "/api/v1/verification/suites/"+suite.ID, strings.NewReader("{}"))
		res := httptest.NewRecorder()
		s.Handler().ServeHTTP(res, req)
		if res.Code != 409 {
			t.Fatalf("suite mutation overlapped recovery: %s %d", method, res.Code)
		}
	}
	if _, _, err = s.startVerificationRun(ctx, wid, suite.ID, strings.NewReader(`{}`), "manual", ""); err == nil {
		t.Fatal("daily run overlapped recovery")
	}
	rows, err := st.VerificationMonitorRecoveries(ctx, "another-workspace", suite.ID, false)
	if err != nil || len(rows) != 0 {
		t.Fatal("cross-workspace recovery leak")
	}
	current, err := st.GetVerificationSuite(ctx, wid, suite.ID)
	if err != nil || current.Status != "passed" || current.LastVerifiedCommit != "preserved" {
		t.Fatalf("recovery changed daily state: %+v %v", current, err)
	}
	// Backdate only this isolated test record to model a completed observation
	// window without sleeping; production timestamps are database-owned.
	connection, err := pgx.Connect(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close(ctx)
	_, err = connection.Exec(ctx, "UPDATE verification_monitor_recoveries SET created_at=NOW()-INTERVAL '1 minute' WHERE id=$1", first.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, report, evidence, monitor := monitorRecoveryFixture(t)
	report.RecoveryID = first.ID
	report.Summary = "已恢复：原数据校验通过，新代次持续推进。"
	evidence.RecoveryID = first.ID
	monitor.SuiteID = suite.ID
	monitor.WorkspaceID = wid
	if err = st.RecordVerificationMonitor(ctx, monitor); err != nil {
		t.Fatal(err)
	}
	reportRaw, _ := json.Marshal(report)
	evidenceRaw, _ := json.Marshal(evidence)
	reportID, evidenceID := uuid.NewString(), uuid.NewString()
	fakeMu.Lock()
	contents[reportID] = reportRaw
	contents[evidenceID] = evidenceRaw
	artifacts = []relay.Artifact{{ID: reportID, Name: "monitor_recovery_report.json", Type: "data"}, {ID: evidenceID, Name: "monitor_recovery_evidence.json", Type: "data"}}
	runStatus = "succeeded"
	fakeMu.Unlock()
	first.WorkspaceID = wid // Workspace scope is intentionally omitted from the HTTP record.
	if err = s.syncVerificationMonitorRecovery(ctx, first); err != nil {
		t.Fatal(err)
	}
	completed, err := st.GetVerificationMonitorRecovery(ctx, wid, first.ID)
	if err != nil || completed.Status != "succeeded" || completed.FinishedAt == nil || completed.Summary != report.Summary {
		t.Fatalf("did not finalize verified recovery: %+v %v", completed, err)
	}
	current, err = st.GetVerificationSuite(ctx, wid, suite.ID)
	if err != nil || current.Status != "passed" || current.LastVerifiedCommit != "preserved" {
		t.Fatal("completed recovery changed daily state")
	}
	// A diagnosed failure can be reported before a new generation or progress
	// samples exist; retain its actual reason instead of hiding it as missing data.
	var unhealthy map[string]any
	_ = json.Unmarshal(monitor.Snapshot, &unhealthy)
	unhealthy["status"] = "failed"
	unhealthy["cohorts"].([]any)[0].(map[string]any)["status"] = "failed"
	monitor.Snapshot, _ = json.Marshal(unhealthy)
	monitor.Sequence = 12
	if err = st.RecordVerificationMonitor(ctx, monitor); err != nil {
		t.Fatal(err)
	}
	failed := send(`{"cohortId":"driver","generation":"new","reason":"diagnose recovery failure"}`, 202)
	failed.WorkspaceID = wid
	failedReport := monitorRecoveryReport{Schema: "steer.verification.monitor-recovery.v1", RecoveryID: failed.ID, CohortID: "driver", PreviousGeneration: "new", Status: "failed", Summary: "无法取得旧对象的独立校验，已保留现场。"}
	failedRaw, _ := json.Marshal(failedReport)
	failedArtifactID := uuid.NewString()
	fakeMu.Lock()
	contents[failedArtifactID] = failedRaw
	artifacts = []relay.Artifact{{ID: failedArtifactID, Name: "monitor_recovery_report.json", Type: "data"}}
	fakeMu.Unlock()
	if err = s.syncVerificationMonitorRecovery(ctx, failed); err != nil {
		t.Fatal(err)
	}
	failed, err = st.GetVerificationMonitorRecovery(ctx, wid, failed.ID)
	if err != nil || failed.Status != "failed" || failed.ErrorMessage != failedReport.Summary {
		t.Fatalf("lost recovery failure diagnosis: %+v %v", failed, err)
	}
}
