package api

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func diagnosisFixture() (map[string]any, store.VerificationRun, map[string]bool) {
	steps := []map[string]any{}
	for _, id := range []string{"locate_failure", "collect_evidence", "trace_mechanism", "verify_timing", "assess_conclusion"} {
		steps = append(steps, map[string]any{"id": id, "status": "completed", "observations": []string{"observed condition"}, "evidence_refs": []string{"evidence.txt"}, "source_refs": []string{"repo@sha:source.cc:10"}})
	}
	report := map[string]any{"schema_version": "steer.verification.triage.v2", "run_id": "run-one", "diagnosis_status": "probable", "root_cause": "lease guard delayed serving", "failure_mechanism": "guard -> redirect -> retry exhaustion",
		"investigations": []map[string]any{{"case_ids": []string{"append@sdk1:resident"}, "steps": steps, "timeline": []map[string]any{{"timestamp": "2026-12-22T21:30:33+08:00", "event": "redirect", "artifact_name": "evidence.txt"}}, "timing_analysis": []map[string]any{{"operation": "append", "configured_timeout_ms": 3000, "observed_elapsed_ms": 55.4, "attempts": 3, "conclusion": "actual elapsed did not span failover"}}}}}
	run := store.VerificationRun{ID: "run-one", Status: "failed", ExecutionJSON: json.RawMessage(`{"cases":[{"id":"append@sdk1:resident","status":"failed"},{"id":"read@sdk2:after","status":"passed"}]}`), VerdictJSON: json.RawMessage(`{"status":"fail"}`)}
	return report, run, map[string]bool{"evidence.txt": true}
}
func reviewDiagnosisFixture(report map[string]any, run store.VerificationRun, artifacts map[string]bool) (json.RawMessage, diagnosisReview) {
	raw, _ := json.Marshal(report)
	return reviewVerificationDiagnosis(raw, run, artifacts)
}
func TestDiagnosisWorkflowAcceptsEvidenceAndPreservesOriginalVerdict(t *testing.T) {
	report, run, artifacts := diagnosisFixture()
	before := string(run.VerdictJSON)
	raw, review := reviewDiagnosisFixture(report, run, artifacts)
	if !review.Complete || !strings.Contains(string(raw), "lease guard") || string(run.VerdictJSON) != before {
		t.Fatalf("unexpected review %+v", review)
	}
}
func TestDiagnosisRejectsPrematureConclusionAndMissingCoverage(t *testing.T) {
	report, run, artifacts := diagnosisFixture()
	investigations := report["investigations"].([]map[string]any)
	investigations[0]["steps"] = []map[string]any{{"id": "locate_failure", "status": "completed", "observations": []string{"status=-6"}, "evidence_refs": []string{"missing.txt"}}}
	run.ExecutionJSON = json.RawMessage(`{"cases":[{"id":"append@sdk1:resident","status":"failed"},{"id":"other@sdk2:after","status":"failed"}]}`)
	report["run_id"] = "another-run"
	_, review := reviewDiagnosisFixture(report, run, artifacts)
	for _, want := range []string{"run_id", "trace_mechanism", "missing.txt", "other@sdk2:after"} {
		if !strings.Contains(strings.Join(review.Issues, "\n"), want) {
			t.Fatalf("missing issue %s: %+v", want, review)
		}
	}
	if review.Complete {
		t.Fatal("incomplete diagnosis passed")
	}
}
func TestDiagnosisUnavailableEvidenceCanBeHonestInconclusive(t *testing.T) {
	report, run, artifacts := diagnosisFixture()
	report["diagnosis_status"] = "inconclusive"
	steps := report["investigations"].([]map[string]any)[0]["steps"].([]map[string]any)
	steps[2] = map[string]any{"id": "trace_mechanism", "status": "unavailable", "observations": []string{"exact binary revision source not available"}, "reason": "repository does not contain deployed SHA", "commands": []string{"git cat-file -e SHA"}}
	_, review := reviewDiagnosisFixture(report, run, artifacts)
	if !review.Complete {
		t.Fatalf("honest evidence gap rejected %+v", review)
	}
	report["diagnosis_status"] = "confirmed"
	_, review = reviewDiagnosisFixture(report, run, artifacts)
	if review.Complete {
		t.Fatal("unsupported confirmed cause accepted")
	}
}
func TestDiagnosisRequiresMeasuredTimingAndSourceTrace(t *testing.T) {
	report, run, artifacts := diagnosisFixture()
	investigation := report["investigations"].([]map[string]any)[0]
	delete(investigation, "timing_analysis")
	steps := investigation["steps"].([]map[string]any)
	delete(steps[2], "source_refs")
	_, review := reviewDiagnosisFixture(report, run, artifacts)
	issues := strings.Join(review.Issues, "\n")
	if review.Complete || !strings.Contains(issues, "源码") || !strings.Contains(issues, "耗时") {
		t.Fatalf("missing depth checks %+v", review)
	}
}
func TestDiagnosisFollowupCounterIsServerOwnedAndBounded(t *testing.T) {
	report, run, artifacts := diagnosisFixture()
	report["diagnostic_review"] = map[string]any{"complete": true, "followup_count": 99}
	raw, review := reviewDiagnosisFixture(report, run, artifacts)
	if review.FollowupCount != 0 {
		t.Fatal("agent forged review counter")
	}
	run.TriageJSON = setDiagnosisFollowup(raw)
	_, review = reviewDiagnosisFixture(report, run, artifacts)
	if review.FollowupCount != 1 {
		t.Fatal("lost follow-up limit")
	}
	raw = json.RawMessage(`{"root_cause":"legacy report"}`)
	_, review = reviewVerificationDiagnosis(raw, run, artifacts)
	if review.Complete || review.FollowupCount != 1 {
		t.Fatalf("legacy or counter handling %+v", review)
	}
}
func TestDiagnosisPromptBoundsPreviousInvestigations(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{"root_cause": "original diagnosis", "investigations": strings.Repeat("details", 200000)})
	prompt := buildVerificationTriagePrompt(store.VerificationSuite{Name: "suite"}, store.VerificationRun{ID: "run", TriageJSON: raw})
	if len([]rune(prompt)) > 1048576 || !strings.Contains(prompt, "DIAGNOSIS WORKFLOW") || !strings.Contains(prompt, "original diagnosis") || strings.Contains(prompt, strings.Repeat("details", 100)) {
		t.Fatal("diagnosis prompt is incomplete or unbounded")
	}
}

func TestDiagnosisFollowupDoesNotLoopOrTreatTaskFailureAsEvidenceGap(t *testing.T) {
	for _, tc := range []struct {
		status   string
		complete bool
		count    int
		want     bool
	}{
		{"completed", false, 0, true}, {"completed", false, 1, false}, {"completed", true, 0, false}, {"failed", false, 0, false}, {"running", false, 0, false},
	} {
		if got := shouldFollowupDiagnosis(tc.status, diagnosisReview{Complete: tc.complete, FollowupCount: tc.count}); got != tc.want {
			t.Fatalf("unexpected follow-up decision %+v", tc)
		}
	}
}
func TestDiagnosisInlineAgentCannotForgeServerReview(t *testing.T) {
	run := store.VerificationRun{}
	applyVerificationReport(&run, verificationReport{Triage: jsonRaw(`{"root_cause":"symptom","diagnostic_review":{"complete":true,"followup_count":99}}`)})
	if strings.Contains(string(run.TriageJSON), "diagnostic_review") || !strings.Contains(string(run.TriageJSON), "symptom") {
		t.Fatal("forged inline review accepted or prose discarded")
	}
}

func TestDiagnosisCoversRPCProtocolFailuresAndBoundsIndex(t *testing.T) {
	ids := failedDiagnosisIDs(jsonRaw(`{"cases":[{"id":"sdk-case","status":"passed"}],"test_protocol":{"results":[{"id":"rpc-case@ms","status":"failed"}]}}`))
	if len(ids) != 1 || !ids["rpc-case@ms"] {
		t.Fatalf("missing RPC failure %+v", ids)
	}
	rows := []map[string]string{}
	for i := 0; i < 300; i++ {
		rows = append(rows, map[string]string{"id": strings.Repeat("x", i+1), "status": "failed"})
	}
	raw, _ := json.Marshal(map[string]any{"cases": rows})
	index := diagnosisFailureIndex(raw)
	if len(index["ids"].([]string)) != 128 || index["omitted"].(int) != 172 {
		t.Fatalf("unbounded index %+v", index)
	}
}
