package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
)

func TestVerificationPreparationContinuesDurablyInSameConversation(t *testing.T) {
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
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	wid := "preparation-" + uuid.NewString()
	if err := st.EnsureWorkspace(ctx, wid, "Preparation test"); err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Guardian", RuntimeProvider: "test"})
	if err != nil {
		t.Fatal(err)
	}
	dispatched := 0
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/v1/runs":
			var request relay.Request
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Error(err)
			}
			if request.Runtime.Model != "verification-model" {
				t.Errorf("Relay got model %q", request.Runtime.Model)
			}
			dispatched++
			writeJSON(w, http.StatusAccepted, map[string]any{"id": uuid.NewString(), "status": "succeeded"})
		case r.URL.Path == "/v1/nodes":
			writeJSON(w, http.StatusOK, []map[string]any{{"id": "test-node", "runtimes": []map[string]any{{"id": "test-node/test", "provider": "test"}}}})
		case strings.HasSuffix(r.URL.Path, "/events") || strings.HasSuffix(r.URL.Path, "/artifacts"):
			writeJSON(w, http.StatusOK, []any{})
		case strings.HasPrefix(r.URL.Path, "/v1/runs/"):
			writeJSON(w, http.StatusOK, map[string]any{"id": strings.TrimPrefix(r.URL.Path, "/v1/runs/"), "status": "succeeded"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer fake.Close()
	s := New(st, fake.URL, "", fake.URL, wid, nil)
	suite, err := st.CreateVerificationSuite(ctx, store.VerificationSuite{WorkspaceID: wid, Name: "verify", AgentID: agent.ID, Model: "verification-model", ProfileJSON: jsonRaw(`{}`), Status: "running", LastVerifiedCommit: "base"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := st.CreateVerificationRun(ctx, store.VerificationRun{WorkspaceID: wid, SuiteID: suite.ID, Stage: "auto", Status: "running", CommitFrom: "base"})
	if err != nil {
		t.Fatal(err)
	}
	run, err = s.dispatchVerificationRun(ctx, suite, run, triggerVerificationRunPayload{Stage: "auto"})
	if err != nil {
		t.Fatal(err)
	}
	persistedConfig, err := st.GetVerificationSuite(ctx, wid, suite.ID)
	if err != nil || persistedConfig.Model != "verification-model" {
		t.Fatalf("model not persisted: %+v %v", persistedConfig, err)
	}
	originalSession := run.SessionID
	report := verificationReport{SchemaVersion: verificationReportSchema, RunID: run.ID, Status: "error", ErrorMessage: "missing generated tests",
		Preparation: &verificationPreparation{SchemaVersion: "steer.verification.preparation.v1", RunID: run.ID, Status: "needs_repair", Phase: "prepare", SafeToRepair: true, Error: "missing generated tests"}}
	for attempt := 1; attempt <= maxVerificationPreparationRepairs; attempt++ {
		previous := run
		continued, handled, err := s.continueVerificationPreparation(ctx, suite, run, report)
		if err != nil || !handled {
			t.Fatalf("attempt %d: %v handled=%v", attempt, err, handled)
		}
		if continued.Status != "running" || continued.FinishedAt != nil || continued.SessionID != originalSession || continued.TaskID == previous.TaskID {
			t.Fatalf("lost run/session continuity: %+v", continued)
		}
		// Reproduce a crash/stale caller retaining the previous task link. The
		// durable task key returns the same follow-up rather than dispatching twice.
		recovered, handled, err := s.continueVerificationPreparation(ctx, suite, previous, report)
		if err != nil || !handled || recovered.TaskID != continued.TaskID {
			t.Fatalf("idempotent recovery failed: %+v %v", recovered, err)
		}
		run = continued
	}
	_, handled, err := s.continueVerificationPreparation(ctx, suite, run, report)
	if err != nil || handled || dispatched != 4 {
		t.Fatalf("repair budget bypassed: dispatched=%d handled=%v err=%v", dispatched, handled, err)
	}
	persisted, err := st.GetVerificationRun(ctx, wid, run.ID)
	if err != nil || persisted.TaskID != run.TaskID || persisted.FinishedAt != nil || persisted.Status != "running" {
		t.Fatalf("continuation not durable: %+v %v", persisted, err)
	}
	persistedSuite, err := st.GetVerificationSuite(ctx, wid, suite.ID)
	if err != nil || persistedSuite.Status != "running" || persistedSuite.LastVerifiedCommit != "base" {
		t.Fatalf("preparation promoted cursor or froze suite: %+v %v", persistedSuite, err)
	}
	// Omitted model preserves configuration; empty model returns to the default.
	// Changing the Agent must not carry a previous Agent's selection.
	other, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Other", RuntimeProvider: "test"})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		payload, want string
		status        int
	}{
		{`{"name":"renamed"}`, "verification-model", http.StatusOK},
		{`{"model":""}`, "", http.StatusOK},
		{`{"model":"verification-model"}`, "verification-model", http.StatusOK},
		{`{"agentId":"` + other.ID + `"}`, "", http.StatusOK},
		{`{"model":"bad\nmodel"}`, "", http.StatusBadRequest},
	} {
		req := httptest.NewRequest(http.MethodPut, "/", strings.NewReader(tc.payload))
		req.SetPathValue("id", suite.ID)
		rec := httptest.NewRecorder()
		s.updateVerificationSuite(rec, req)
		if rec.Code != tc.status {
			t.Fatalf("update %s: %d %s", tc.payload, rec.Code, rec.Body.String())
		}
		got, err := st.GetVerificationSuite(ctx, wid, suite.ID)
		if err != nil || got.Model != tc.want {
			t.Fatalf("update %s model=%q err=%v", tc.payload, got.Model, err)
		}
	}

}
