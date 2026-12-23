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
)

func TestVerificationEnvelopeIgnoresLargeEvidence(t *testing.T) {
	envelope := `{"schema_version":"steer.verification.report.v1","status":"failed","execution":{"total_cases":3,"failed_cases":1},"verdict":{"status":"fail"},"protocol":{"schema_version":"steer.verification.protocol.v1"}}`
	for _, tt := range []struct {
		name      string
		files     map[string]string
		artifacts []relay.Artifact
		wantError bool
	}{
		{"raw first", map[string]string{"report": envelope, "large": strings.Repeat("x", maxReviewJSONBytes+1)}, []relay.Artifact{{ID: "large", Name: "execution_result.json"}, {ID: "report", Name: "verification_report.json"}}, false},
		{"raw last", map[string]string{"report": envelope, "large": strings.Repeat("x", maxReviewJSONBytes+1)}, []relay.Artifact{{ID: "report", Name: "verification_report.json"}, {ID: "large", Name: "execution_result.json"}}, false},
		{"large unused contract", map[string]string{"report": envelope, "large": strings.Repeat("x", maxReviewJSONBytes+1)}, []relay.Artifact{{ID: "large", Name: "verification_contract.json"}, {ID: "report", Name: "verification_report.json"}}, false},
		{"optional associations", map[string]string{"report": envelope, "large": strings.Repeat("x", maxReviewJSONBytes+1)}, []relay.Artifact{{ID: "large", Name: "change_requests.json"}, {ID: "report", Name: "verification_report.json"}}, false},
		{"required envelope oversized", map[string]string{"report": strings.Repeat("x", maxReviewJSONBytes+1), "raw": "{}"}, []relay.Artifact{{ID: "raw", Name: "execution_result.json"}, {ID: "report", Name: "verification_report.json"}}, true},
		{"missing declared contract", map[string]string{"report": `{"status":"passed","protocol_artifact":"verification_contract.json"}`}, []relay.Artifact{{ID: "report", Name: "verification_report.json"}}, true},
		{"unsupported declared contract", map[string]string{"report": `{"status":"passed","protocol_artifact":"other.json"}`}, []relay.Artifact{{ID: "report", Name: "verification_report.json"}}, true},
		{"invalid envelope", map[string]string{"report": "invalid", "raw": "{}"}, []relay.Artifact{{ID: "raw", Name: "execution_result.json"}, {ID: "report", Name: "verification_report.json"}}, true},
		{"legacy required raw oversized", map[string]string{"large": strings.Repeat("x", maxReviewJSONBytes+1)}, []relay.Artifact{{ID: "large", Name: "execution_result.json"}}, true},
		{"conflicting envelope", map[string]string{"report": envelope, "other": `{"status":"passed"}`}, []relay.Artifact{{ID: "report", Name: "verification_report.json"}, {ID: "other", Name: "verification_report.json"}}, true},
		{"same envelope twice", map[string]string{"report": envelope, "other": envelope}, []relay.Artifact{{ID: "report", Name: "verification_report.json"}, {ID: "other", Name: "verification_report.json"}}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var mu sync.Mutex
			reads := map[string]int{}
			fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				id := strings.TrimPrefix(r.URL.Path, "/v1/artifacts/")
				mu.Lock()
				reads[id]++
				mu.Unlock()
				raw, ok := tt.files[id]
				if !ok {
					http.NotFound(w, r)
					return
				}
				_, _ = w.Write([]byte(raw))
			}))
			defer fake.Close()
			s := New(nil, fake.URL, "", fake.URL, "test", nil)
			report, err := s.readVerificationReport(context.Background(), "test", runProjection{Artifacts: tt.artifacts})
			if (err != nil) != tt.wantError {
				t.Fatalf("read envelope: %v", err)
			}
			if !tt.wantError && (report == nil || report.Status != "failed" || !strings.Contains(string(report.Execution), `"failed_cases":1`)) {
				t.Fatalf("lost deterministic report: %+v", report)
			}
			if tt.name == "raw first" || tt.name == "raw last" || tt.name == "large unused contract" {
				mu.Lock()
				largeReads := reads["large"]
				mu.Unlock()
				if largeReads != 0 {
					t.Fatal("downloaded unnecessary large evidence")
				}
			}
		})
	}
}

func TestVerificationEnvelopeLoadsMissingContract(t *testing.T) {
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/artifacts/report":
			_, _ = w.Write([]byte(`{"schema_version":"steer.verification.report.v1","status":"failed","verdict":{"status":"fail"}}`))
		case "/v1/artifacts/contract":
			_, _ = w.Write([]byte(`{"marker":"required contract"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer fake.Close()
	s := New(nil, fake.URL, "", fake.URL, "test", nil)
	r, err := s.readVerificationReport(context.Background(), "test", runProjection{Artifacts: []relay.Artifact{{ID: "report", Name: "verification_report.json"}, {ID: "contract", Name: "verification_contract.json"}}})
	if err != nil || r == nil || !strings.Contains(string(r.Protocol), "required contract") {
		t.Fatalf("missing contract: %+v %v", r, err)
	}
}

func TestVerificationFailedDetailsRestoreFromOriginalArtifact(t *testing.T) {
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
	wid := "report-restore-" + uuid.NewString()
	if err = st.EnsureWorkspace(ctx, wid, "Report restoration"); err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Guardian", RuntimeProvider: "test"})
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	reportJSON := ""
	dispatched, largeReads := 0, 0
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case r.Method == "POST" && r.URL.Path == "/v1/runs":
			dispatched++
			writeJSON(w, 202, map[string]string{"id": uuid.NewString(), "status": "queued"})
		case r.URL.Path == "/v1/nodes":
			writeJSON(w, 200, []map[string]any{{"id": "node", "runtimes": []map[string]string{{"id": "node/test", "provider": "test"}}}})
		case strings.HasSuffix(r.URL.Path, "/artifacts"):
			writeJSON(w, 200, []relay.Artifact{{ID: "large", Name: "execution_result.json", Type: "data"}, {ID: "report", Name: "verification_report.json", Type: "data"}})
		case r.URL.Path == "/v1/artifacts/report":
			_, _ = w.Write([]byte(reportJSON))
		case r.URL.Path == "/v1/artifacts/large":
			largeReads++
			_, _ = w.Write([]byte(strings.Repeat("x", maxReviewJSONBytes+1)))
		case strings.HasSuffix(r.URL.Path, "/events"):
			writeJSON(w, 200, []any{})
		case strings.HasPrefix(r.URL.Path, "/v1/runs/"):
			writeJSON(w, 200, map[string]string{"id": strings.TrimPrefix(r.URL.Path, "/v1/runs/"), "status": "succeeded"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer fake.Close()
	s := New(st, fake.URL, "", fake.URL, wid, nil)
	suite, err := st.CreateVerificationSuite(ctx, store.VerificationSuite{WorkspaceID: wid, Name: "verify", AgentID: agent.ID, ProfileJSON: jsonRaw(`{}`), Status: "passed", LastVerifiedCommit: "cursor"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	run, err := st.CreateVerificationRun(ctx, store.VerificationRun{SuiteID: suite.ID, WorkspaceID: wid, Stage: "auto", Status: "failed", StartedAt: &now})
	if err != nil {
		t.Fatal(err)
	}
	run, err = s.dispatchVerificationRun(ctx, suite, run, triggerVerificationRunPayload{Stage: "auto"})
	if err != nil {
		t.Fatal(err)
	}
	run.Status = "failed"
	run.ExecutionJSON = jsonRaw(`{}`)
	run.VerdictJSON = jsonRaw(`{}`)
	run.ErrorMessage = "Guardian Agent verification report could not be ingested: artifact execution_result.json exceeds 2097152 bytes"
	run.TriageJSON = jsonRaw(`{"root_cause":"later deep diagnosis"}`)
	run.FinishedAt = &now
	if err = st.UpdateVerificationRun(ctx, run); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]any{"schema_version": verificationReportSchema, "run_id": run.ID, "status": "failed", "commit_to": "target", "execution": map[string]any{"total_cases": 3, "failed_cases": 1, "total_ops": 42, "cases": []map[string]string{{"id": "one", "status": "passed"}, {"id": "two", "status": "passed"}, {"id": "three", "status": "failed"}}}, "verdict": map[string]any{"status": "fail", "advance_cursor": false, "freeze_required": true, "failed_checks": []string{"failed_cases"}}, "triage": map[string]string{"root_cause": "older inline diagnosis"}})
	mu.Lock()
	reportJSON = string(raw)
	mu.Unlock()
	for i := 0; i < 2; i++ {
		req := httptest.NewRequest("GET", "/api/v1/verification/runs/"+run.ID, nil)
		res := httptest.NewRecorder()
		s.Handler().ServeHTTP(res, req)
		if res.Code != 200 {
			t.Fatalf("detail GET: %d %s", res.Code, res.Body.String())
		}
		var restored store.VerificationRun
		_ = json.Unmarshal(res.Body.Bytes(), &restored)
		if restored.Status != "failed" || restored.AdvanceCursor || restored.TotalCases != 3 || restored.FailedCases != 1 || restored.TotalOps != 42 || restored.FinishedAt == nil || !restored.FinishedAt.Equal(now) || !strings.Contains(string(restored.TriageJSON), "later deep diagnosis") || strings.Contains(restored.ErrorMessage, "exceeds") {
			t.Fatalf("invalid restoration: %+v", restored)
		}
	}
	mu.Lock()
	count, big := dispatched, largeReads
	mu.Unlock()
	if count != 1 || big != 0 {
		t.Fatalf("restoration reran the task or read large evidence: %d %d", count, big)
	}
	current, err := st.GetVerificationSuite(ctx, wid, suite.ID)
	if err != nil || current.LastVerifiedCommit != "cursor" || current.Status != "passed" {
		t.Fatalf("restoration changed current suite: %+v %v", current, err)
	}
}
