package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
)

func TestPreparationRepairSafetyAndTaskBudget(t *testing.T) {
	run := store.VerificationRun{ID: "vrun_test", Stage: "auto", Status: "running", SessionID: "session"}
	base := verificationReport{SchemaVersion: verificationReportSchema, RunID: run.ID, Status: "error",
		Preparation: &verificationPreparation{SchemaVersion: "steer.verification.preparation.v1", RunID: run.ID,
			Status: "needs_repair", Phase: "prepare", SafeToRepair: true, Error: "missing generated cases"}}
	if !verificationPreparationRepairable(run, base) {
		t.Fatal("safe preparation not continued")
	}
	for _, mutate := range []func(*verificationReport){
		func(r *verificationReport) { r.Preparation.SafeToRepair = false },
		func(r *verificationReport) { r.Preparation.Phase = "run" },
		func(r *verificationReport) { r.Preparation.RunID = "other" },
		func(r *verificationReport) { r.RunID = "other" },
		func(r *verificationReport) { r.Deployment = jsonRaw(`{"status":"started"}`) },
		func(r *verificationReport) { r.Verdict = jsonRaw(`{"status":"fail"}`) },
		func(r *verificationReport) { r.FreezeRequired = true },
	} {
		copy := base
		prep := *base.Preparation
		copy.Preparation = &prep
		mutate(&copy)
		if verificationPreparationRepairable(run, copy) {
			t.Fatalf("unsafe report continued: %+v", copy)
		}
	}
	now := time.Now()
	run.FinishedAt = &now
	if verificationPreparationRepairable(run, base) {
		t.Fatal("finished run restarted")
	}
	for _, tc := range []struct {
		key     string
		attempt int
	}{
		{"verification:vrun_test", 1}, {"verification-preparation:vrun_test:1", 2},
		{"verification-preparation:vrun_test:3", 4},
	} {
		n, err := verificationPreparationAttempt("vrun_test", &tc.key)
		if err != nil || n != tc.attempt {
			t.Fatalf("%s: %d %v", tc.key, n, err)
		}
	}
	for _, key := range []string{"verification:other", "verification-preparation:vrun_test:0", "verification-preparation:vrun_test:999"} {
		if _, err := verificationPreparationAttempt("vrun_test", &key); err == nil {
			t.Fatal("accepted untrusted key: " + key)
		}
	}
}

func TestGeneratedTestMRCannotOverrideMissingExecution(t *testing.T) {
	execution := jsonRaw(`{"verification_plan":{"generated_cases":[{"id":"new_case"}]},"autonomous_coverage":{"status":"pass"}}`)
	report := verificationReport{Status: "passed", Execution: execution, Verdict: jsonRaw(`{"status":"pass","advance_cursor":true}`)}
	run := store.VerificationRun{Stage: "auto"}
	applyVerificationReport(&run, report)
	if run.Status != "failed" || run.AdvanceCursor || !strings.Contains(run.ErrorMessage, "hashed artifact") {
		t.Fatalf("unretained tests passed: %+v", run)
	}
	report.TestAssets = jsonRaw(`{"status":"submitted","commit":"tested","mr_url":"https://code.byted.org/test/mr/1"}`)
	report.Verdict = nil
	applyVerificationReport(&run, report)
	if run.Status != "failed" || run.AdvanceCursor {
		t.Fatal("MR substituted for oracle")
	}
	report.Verdict = jsonRaw(`{"status":"pass","advance_cursor":true}`)
	applyVerificationReport(&run, report)
	if run.Status != "passed" || !strings.Contains(string(run.ExecutionJSON), "test_assets") {
		t.Fatalf("lost retention evidence: %+v", run)
	}
}

func TestRetainedTestAssetsNeedNoMRButStillRequireOracle(t *testing.T) {
	execution := jsonRaw(`{"verification_plan":{"generated_cases":[{"id":"new_case"}]},"autonomous_coverage":{"status":"pass"}}`)
	assets, _ := json.Marshal(map[string]string{"status": "retained", "artifact_name": "test-assets.tar.gz", "sha256": strings.Repeat("a", 64)})
	report := verificationReport{Status: "passed", Execution: execution, TestAssets: assets, Verdict: jsonRaw(`{"status":"pass","advance_cursor":true}`)}
	run := store.VerificationRun{Stage: "auto"}
	applyVerificationReport(&run, report)
	if run.Status != "passed" || !run.AdvanceCursor {
		t.Fatalf("retained test assets unexpectedly require an MR: %+v", run)
	}
	for _, invalid := range []string{`{"status":"retained","artifact_name":"tests.tar.gz"}`, `{"status":"retained","sha256":"short"}`} {
		report.TestAssets = jsonRaw(invalid)
		if verificationTestAssetsError(report) == "" {
			t.Fatal("accepted missing retention evidence")
		}
	}
	report.TestAssets, report.Verdict = assets, nil
	applyVerificationReport(&run, report)
	if run.Status != "failed" || run.AdvanceCursor {
		t.Fatal("a retained bundle substituted for deterministic execution")
	}
}

func TestPreparationPromptPreservesOriginalRun(t *testing.T) {
	feedback := verificationReport{Preparation: &verificationPreparation{Error: "missing gap", Plan: json.RawMessage(`{"head_sha":"pinned"}`)}}
	prompt := buildVerificationPreparationPrompt(store.VerificationRun{ID: "original"}, feedback, 2)
	for _, required := range []string{"SAME conversation", "2/3", "pinned", "EVERY required gap", "positive/negative", "status:retained", "Do not push or create an MR automatically", "never replay"} {
		if !strings.Contains(prompt, required) {
			t.Fatal("missing continuation requirement: " + required)
		}
	}
}
