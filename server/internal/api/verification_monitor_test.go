package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestVerificationMonitorCredentialIsolation(t *testing.T) {
	a := monitorToken("secret", "workspace", "suite")
	if a == monitorToken("secret", "other", "suite") || a == monitorToken("secret", "workspace", "other") || a == monitorToken("other", "workspace", "suite") {
		t.Fatal("monitor credentials cross scope")
	}
}
func TestVerificationMonitorSchema(t *testing.T) {
	now := time.Now()
	value := map[string]any{"schema_version": "steer.verification.observation.v1", "status": "healthy", "observed_at": now.Unix(), "controller": "host", "cohorts": []any{map[string]string{"id": "one", "status": "healthy"}}, "incidents": []any{}}
	raw, _ := json.Marshal(value)
	if _, err := validateMonitorSnapshot(raw, now); err != nil {
		t.Fatal(err)
	}
	value["observed_at"] = now.Add(-10 * time.Minute).Unix()
	raw, _ = json.Marshal(value)
	if _, err := validateMonitorSnapshot(raw, now); err == nil {
		t.Fatal("accepted stale heartbeat")
	}
	value["observed_at"] = now.Unix()
	value["incidents"] = []any{map[string]string{"id": "a", "message": "failed"}, map[string]string{"id": "a", "message": "again"}}
	raw, _ = json.Marshal(value)
	if _, err := validateMonitorSnapshot(raw, now); err == nil {
		t.Fatal("accepted duplicate incident")
	}
}
func TestVerificationPersistentConfig(t *testing.T) {
	for _, tt := range []struct {
		raw  string
		want bool
	}{{`{}`, false}, {`{"long_running":{"enabled":true}}`, true}, {`{"long_running":{"enabled":false}}`, false}} {
		if persistentVerificationEnabled(json.RawMessage(tt.raw)) != tt.want {
			t.Fatal(tt.raw)
		}
	}
}

func TestVerificationMonitorRejectsIncompleteCohorts(t *testing.T) {
	now := time.Now()
	for _, cohorts := range []string{`[{"id":"a","status":"failed"}]`, `[{"id":"a","status":"healthy"},{"id":"a","status":"healthy"}]`, `[{}]`} {
		raw := json.RawMessage(fmt.Sprintf(`{"schema_version":"steer.verification.observation.v1","status":"healthy","observed_at":%d,"controller":"test","cohorts":%s}`, now.Unix(), cohorts))
		if _, err := validateMonitorSnapshot(raw, now); err == nil {
			t.Fatal("accepted incomplete inventory", cohorts)
		}
	}
}

// This test uses an isolated PostgreSQL database supplied by the test runner.
func TestVerificationMonitorHTTPPersistence(t *testing.T) {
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
	_, ws, _, err := st.CreateUser(ctx, uuid.NewString()+"@example.com", "Monitor test", "unused", "")
	if err != nil {
		t.Fatal(err)
	}
	suite, err := st.CreateVerificationSuite(ctx, store.VerificationSuite{WorkspaceID: ws.ID, Name: "monitor test", ProfileJSON: json.RawMessage(`{"long_running":{"enabled":true}}`)})
	if err != nil {
		t.Fatal(err)
	}
	secret := "monitor-test-only-secret-32-characters"
	t.Setenv("STEER_VERIFICATION_MONITOR_SECRET", secret)
	s := New(st, "http://127.0.0.1:1", "", "", ws.ID, nil, WithAuthentication(time.Hour))
	send := func(sequence int, token, status string, incidents []any, want int) {
		t.Helper()
		snapshot := map[string]any{"schema_version": "steer.verification.observation.v1", "status": status, "observed_at": time.Now().Unix(), "controller": "test", "cohorts": []any{map[string]any{"id": "driver", "status": status}}, "incidents": incidents}
		body, _ := json.Marshal(map[string]any{"sequence": sequence, "snapshot": snapshot})
		req := httptest.NewRequest("POST", "/api/v1/verification/monitor-ingest/"+suite.ID, bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		s.Handler().ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("got %d want %d: %s", res.Code, want, res.Body.String())
		}
	}
	token := monitorToken(secret, ws.ID, suite.ID)
	send(1, "wrong", "healthy", nil, 401)
	send(1, token, "healthy", nil, 200)
	send(1, token, "failed", nil, 200) // Out-of-order heartbeat cannot replace accepted evidence.
	rows, err := st.VerificationMonitors(ctx, ws.ID)
	if err != nil || len(rows) != 1 || !bytes.Contains(rows[0].Snapshot, []byte(`"healthy"`)) {
		t.Fatalf("snapshot %v %v", rows, err)
	}
	incident := []any{map[string]any{"id": "stable-event", "message": "checksum mismatch", "timestamp": time.Now().Unix()}}
	send(2, token, "failed", incident, 200)
	send(2, token, "failed", incident, 200)
	runs, err := st.ListVerificationRuns(ctx, ws.ID, suite.ID, 20)
	if err != nil || len(runs) != 1 || runs[0].Stage != "monitor" {
		t.Fatalf("incident duplication %v %v", runs, err)
	}
	pending, err := st.PendingVerificationMonitorIncidents(ctx)
	if err != nil || len(pending) != 1 {
		t.Fatalf("pending triage %v %v", pending, err)
	}
	run := store.VerificationRun{Status: "passed", AdvanceCursor: true, ExecutionJSON: json.RawMessage(`{"persistent_observation":{"status":"healthy","continuous":true}}`)}
	s.enforceVerificationMonitor(ctx, &run, suite)
	if run.Status != "failed" || run.AdvanceCursor || !run.FreezeRequired {
		t.Fatal("accepted open monitor failure")
	}
	daily := store.VerificationRun{Stage: "full", Status: "passed", AdvanceCursor: true,
		ExecutionJSON: json.RawMessage(`{"persistent_observation":{"schema_version":"steer.verification.observation.v1","status":"failed","continuous":false,"blocking":false,"retest_policy":"daily_fresh_execution"}}`),
		VerdictJSON:   json.RawMessage(`{"checks":[{"name":"persistent_observation","status":"observe","blocking":false}]}`)}
	s.enforceVerificationMonitor(ctx, &daily, suite)
	if daily.Status != "passed" || !daily.AdvanceCursor {
		t.Fatal("history blocked fresh daily experiment")
	}
	failed := daily
	failed.Status = "failed"
	failed.AdvanceCursor = false
	failed.ErrorMessage = "current checksum mismatch"
	s.enforceVerificationMonitor(ctx, &failed, suite)
	if failed.Status != "failed" || failed.AdvanceCursor || failed.ErrorMessage != "current checksum mismatch" {
		t.Fatal("daily policy erased current failure")
	}
	strict := daily
	strict.VerdictJSON = json.RawMessage(`{"checks":[{"name":"persistent_observation","status":"observe","blocking":true}]}`)
	s.enforceVerificationMonitor(ctx, &strict, suite)
	if strict.Status != "failed" {
		t.Fatal("blocking check bypassed")
	}
	missingSuite := suite
	missingSuite.ID = "missing"
	missing := daily
	s.enforceVerificationMonitor(ctx, &missing, missingSuite)
	if missing.Status != "failed" {
		t.Fatal("accepted missing heartbeat")
	}
	for i, status := range []string{"unknown", "starting"} {
		send(3+i, token, status, incident, 200)
		unknown := daily
		s.enforceVerificationMonitor(ctx, &unknown, suite)
		if unknown.Status != "failed" {
			t.Fatal("accepted unknown heartbeat")
		}
	}
	stale, _ := json.Marshal(map[string]any{"schema_version": "steer.verification.observation.v1", "status": "failed", "observed_at": time.Now().Add(-10 * time.Minute).Unix(), "controller": "test", "cohorts": []any{map[string]string{"id": "driver", "status": "failed"}}})
	if err := st.RecordVerificationMonitor(ctx, store.VerificationMonitor{SuiteID: suite.ID, WorkspaceID: ws.ID, Sequence: 5, Snapshot: stale}); err != nil {
		t.Fatal(err)
	}
	expired := daily
	s.enforceVerificationMonitor(ctx, &expired, suite)
	if expired.Status != "failed" {
		t.Fatal("accepted stale observation")
	}
	incident[0].(map[string]any)["resolved_at"] = time.Now().Unix()
	send(6, token, "healthy", incident, 200)
	run.Status = "passed"
	run.AdvanceCursor = true
	run.FreezeRequired = false
	s.enforceVerificationMonitor(ctx, &run, suite)
	if run.Status != "passed" || !run.AdvanceCursor {
		t.Fatal("recovered healthy observation rejected")
	}
	runs, _ = st.ListVerificationRuns(ctx, ws.ID, suite.ID, 20)
	if len(runs) != 1 || runs[0].Status != "failed" {
		t.Fatal("recovery erased historical failure")
	}
}

func TestNonBlockingPersistentCheck(t *testing.T) {
	for _, tt := range []struct {
		raw  string
		want bool
	}{
		{`{"checks":[{"name":"persistent_observation","status":"observe","blocking":false}]}`, true},
		{`{}`, false},
		{`{"checks":[{"name":"persistent_observation","status":"observe"}]}`, false},
		{`{"checks":[{"name":"persistent_observation","status":"fail","blocking":false}]}`, false},
		{`{"checks":[{"name":"persistent_observation","status":"observe","blocking":true}]}`, false},
		{`{"checks":[{"name":"persistent_observation","status":"observe","blocking":false},{"name":"persistent_observation","status":"observe","blocking":true}]}`, false},
		{`{"checks":[{"name":"persistent_observation","status":"observe","blocking":false},{"name":"persistent_observation","status":"observe","blocking":false}]}`, false},
	} {
		if got := nonBlockingPersistentCheck(json.RawMessage(tt.raw)); got != tt.want {
			t.Fatalf("%s: got %v", tt.raw, got)
		}
	}
}
