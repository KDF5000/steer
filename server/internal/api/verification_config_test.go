package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func TestVerificationRunDefaultsAndExplicitZero(t *testing.T) {
	profile := jsonRaw(`{"runner":{"soak_sec":1200,"concurrency":0,"duration_sec":5,"stage_defaults":{"stage2":{"soak_sec":7200}}}}`)
	for _, tc := range []struct {
		input             string
		soak, concurrency int
	}{
		{`{"stage":"full"}`, 1200, 0},
		{`{"stage":"stage2"}`, 7200, 0},
		{`{"stage":"full","soakSec":0,"concurrency":16}`, 0, 16},
		{`{"stage":"full","soakSec":60,"concurrency":0}`, 60, 0},
	} {
		req, err := resolveVerificationRunPayload(strings.NewReader(tc.input), profile)
		if err != nil || req.SoakSec != tc.soak || req.Concurrency != tc.concurrency {
			t.Fatalf("%s: %+v %v", tc.input, req, err)
		}
	}
	for _, input := range []string{`{"soakSec":-1}`, `{"concurrency":-1}`, `invalid`} {
		if _, err := resolveVerificationRunPayload(strings.NewReader(input), profile); err == nil {
			t.Fatalf("accepted invalid input %s", input)
		}
	}
}

func TestDryRunCannotAdvanceOrFreeze(t *testing.T) {
	run := store.VerificationRun{DryRun: true}
	applyVerificationReport(&run, verificationReport{Status: "passed", CommitTo: "head", Verdict: jsonRaw(`{"status":"pass","advance_cursor":true,"freeze_required":true}`)})
	if run.Status != "passed" || run.AdvanceCursor || run.FreezeRequired || verificationCursorAllowed(run) {
		t.Fatalf("dry-run promoted to real verification: %+v", run)
	}
}

func TestVerificationOnlyDispatchesTotalRunTime(t *testing.T) {
	profile := jsonRaw(`{"runner":{"duration_sec":5,"stage_defaults":{"stage2":{"duration_sec":3600}}}}`)
	req, err := resolveVerificationRunPayload(strings.NewReader(`{"stage":"stage2","soakSec":120,"durationSec":30}`), profile)
	if err != nil || req.SoakSec != 120 {
		t.Fatalf("total window: %+v %v", req, err)
	}
	encoded, err := json.Marshal(req)
	if err != nil || strings.Contains(string(encoded), "durationSec") {
		t.Fatalf("per-case duration dispatched: %s %v", encoded, err)
	}
	prompt := buildVerificationPrompt(store.VerificationSuite{}, store.VerificationRun{SoakSec: 120}, req)
	if strings.Contains(prompt, "durationSec") || !strings.Contains(prompt, "End based on completed actions") {
		t.Fatal("prompt must delegate case lifetimes using the total window")
	}
}

func TestVerificationPromptPreservesBoundedSkillReport(t *testing.T) {
	prompt := buildVerificationPrompt(store.VerificationSuite{}, store.VerificationRun{}, triggerVerificationRunPayload{})
	for _, required := range []string{
		"deterministic report exporter",
		"do not reconstruct it",
		"do not replace its bounded execution summary with the full execution_result.json",
		"at most 2097152 bytes",
	} {
		if !strings.Contains(prompt, required) {
			t.Fatalf("missing bounded report instruction %q", required)
		}
	}
	if strings.Contains(prompt, "Copy execution_result.json") || strings.Contains(prompt, `"execution": <execution_result.json`) {
		t.Fatal("prompt still requires the raw execution result in the control-plane envelope")
	}
}

func TestVerificationTriageRequiresCausalEvidenceAndLogReferences(t *testing.T) {
	run := store.VerificationRun{
		ID:            "vrun-forceopen",
		Status:        "failed",
		ErrorMessage:  "ForceOpen status=-6",
		ArtifactsDir:  "/tmp/verification/run",
		LogTail:       "request failed",
		ExecutionJSON: jsonRaw(`{"cases":[{"case_id":"drive_empty_blob_long_open","status":"failed"}]}`),
		VerdictJSON:   jsonRaw(`{"status":"fail","failed_checks":["case_failures"]}`),
	}
	prompt := buildVerificationTriagePrompt(store.VerificationSuite{Name: "meta"}, run)
	for _, required := range []string{
		"error code is the symptom",
		"Do not stop at restating the failed Case",
		"diagnosis_status",
		"failure_mechanism",
		"log_references",
		"artifact_name",
		"ForceOpen status=-6",
		"drive_empty_blob_long_open",
	} {
		if !strings.Contains(prompt, required) {
			t.Fatalf("missing deep triage instruction or context %q", required)
		}
	}
}

func TestVerificationTriageBoundsLargeExecutionContext(t *testing.T) {
	cases := make([]map[string]any, 0, 300)
	for index := 0; index < 300; index++ {
		status := "passed"
		errorMessage := ""
		if index == 17 {
			status = "failed"
			errorMessage = "first causal failure: append status=-6"
		}
		cases = append(cases, map[string]any{
			"id":            fmt.Sprintf("case-%03d@sdk", index),
			"case_id":       fmt.Sprintf("case-%03d", index),
			"status":        status,
			"error_message": errorMessage,
			"verbose_trace": strings.Repeat("case-detail-", 800),
		})
	}
	execution, err := json.Marshal(map[string]any{
		"schema_version": "execution.v1",
		"failed_cases":   1,
		"cases":          cases,
		"test_protocol":  map[string]any{"matrix": strings.Repeat("protocol-detail-", 70000)},
		"meta_rpc":       map[string]any{"details": strings.Repeat("rpc-detail-", 40000)},
	})
	if err != nil {
		t.Fatal(err)
	}
	prompt := buildVerificationTriagePrompt(store.VerificationSuite{Name: "meta"}, store.VerificationRun{
		ID:            "vrun-large",
		Status:        "failed",
		ErrorMessage:  "Failed oracle checks: failed_cases",
		ExecutionJSON: execution,
		VerdictJSON:   jsonRaw(`{"status":"fail","failed_checks":["failed_cases"]}`),
	})
	if got := len([]rune(prompt)); got >= 1048576 {
		t.Fatalf("triage prompt still exceeds Relay limit: %d characters", got)
	}
	for _, required := range []string{"first causal failure", "case-017", "omitted_sections", "test_protocol", "meta_rpc", "artifact_note"} {
		if !strings.Contains(prompt, required) {
			t.Fatalf("bounded triage prompt lost %q", required)
		}
	}
	if strings.Contains(prompt, strings.Repeat("protocol-detail-", 100)) || strings.Contains(prompt, strings.Repeat("case-detail-", 100)) {
		t.Fatal("bounded triage prompt retained verbose execution payloads")
	}
}

func TestErrorAndMissingOracleCannotPass(t *testing.T) {
	for _, report := range []verificationReport{
		{Status: "error", ErrorMessage: "version mismatch", Verdict: jsonRaw(`{"status":"pass","advance_cursor":true}`)},
		{Status: "passed", AdvanceCursor: true},
	} {
		run := store.VerificationRun{}
		applyVerificationReport(&run, report)
		if run.Status != "failed" || run.AdvanceCursor {
			t.Fatalf("incomplete run passed: %+v", run)
		}
	}
}

func TestDeploymentEvidenceDoesNotReplaceOracle(t *testing.T) {
	deployment := jsonRaw(`{"status":"completed","version_id":123,"worksheet_id":456}`)
	run := store.VerificationRun{}
	applyVerificationReport(&run, verificationReport{Status: "passed", Deployment: deployment})
	if run.Status != "failed" || run.AdvanceCursor || !strings.Contains(string(run.ExecutionJSON), `"worksheet_id":456`) {
		t.Fatalf("deployment promoted to verification or lost evidence: %+v", run)
	}
	suite := store.VerificationSuite{ProfileJSON: jsonRaw(`{"deployment":{"enabled":true}}`)}
	prompt := buildVerificationPrompt(suite, store.VerificationRun{}, triggerVerificationRunPayload{})
	if !strings.Contains(prompt, "profile-authorized operations") || !strings.Contains(prompt, "never mutate cluster state") {
		t.Fatal("deployment authorization or dry-run boundary missing from prompt")
	}
}

func TestTargetEvidenceRequiredForTargetRepository(t *testing.T) {
	suite := store.VerificationSuite{TargetRepoURL: "git@example.com:target.git"}
	for _, tc := range []struct {
		evidence *verificationTargetEvidence
		allowed  bool
	}{
		{nil, false},
		{&verificationTargetEvidence{Status: "matched", ExpectedCommit: "head", ObservedCommits: []string{"other"}}, false},
		{&verificationTargetEvidence{Status: "matched", ExpectedCommit: "other", ObservedCommits: []string{"other"}}, false},
		{&verificationTargetEvidence{Status: "matched", ExpectedCommit: "head", ObservedCommits: []string{"head", "head"}}, true},
	} {
		run := store.VerificationRun{Status: "passed", CommitTo: "head", AdvanceCursor: true}
		enforceVerificationTarget(&run, suite, verificationReport{TargetVerification: tc.evidence})
		if verificationCursorAllowed(run) != tc.allowed {
			t.Fatalf("target evidence %+v accepted=%v", tc.evidence, verificationCursorAllowed(run))
		}
	}
}

func TestAutonomousDefaultDelegatesPlanToSkill(t *testing.T) {
	for _, input := range []string{`{}`, `{"stage":"auto","soakSec":120,"withChaos":true}`, `{"stage":"unknown"}`} {
		req, err := resolveVerificationRunPayload(strings.NewReader(input), jsonRaw(`{"runner":{"soak_sec":7200}}`))
		if err != nil || req.Stage != "auto" || req.SoakSec != 0 || req.WithChaos {
			t.Fatalf("automatic defaults: %+v %v", req, err)
		}
		prompt := buildVerificationPrompt(store.VerificationSuite{}, store.VerificationRun{Stage: "auto"}, req)
		task := strings.Split(strings.Split(prompt, "TASK (parameters for this run):\n```json\n")[1], "\n```")[0]
		var payload map[string]interface{}
		if err := json.Unmarshal([]byte(task), &payload); err != nil {
			t.Fatal(err)
		}
		for _, key := range []string{"soakSec", "concurrency", "withChaos", "dryRun", "chaosFaults"} {
			if _, ok := payload[key]; ok {
				t.Fatalf("user testing knob %s dispatched", key)
			}
		}
		if payload["requiresDiffCoverage"] != true {
			t.Fatal("missing diff coverage requirement")
		}
		policy := payload["verificationPolicy"].(map[string]interface{})
		if policy["automaticChangeRequests"] != false || policy["failureAction"] != "diagnose_and_recommend" {
			t.Fatal("automatic publication should remain disabled")
		}
	}
}

func TestAutonomousEvidenceRequiredToAdvance(t *testing.T) {
	for _, tc := range []struct {
		execution string
		allowed   bool
	}{
		{`{}`, false},
		{`{"autonomous_coverage":{"status":"pass"},"verification_plan":null}`, false},
		{`{"autonomous_coverage":{"status":"pass"},"verification_plan":{}}`, false},
		{`{"autonomous_coverage":{"status":"fail"},"verification_plan":{"coverage":[{}]}}`, false},
		{`{"autonomous_coverage":{"status":"pass"},"verification_plan":{"coverage":[{}]}}`, true},
	} {
		run := store.VerificationRun{Stage: "auto"}
		applyVerificationReport(&run, verificationReport{Status: "passed", Execution: jsonRaw(tc.execution), Verdict: jsonRaw(`{"status":"pass","advance_cursor":true}`)})
		if run.AdvanceCursor != tc.allowed {
			t.Fatalf("coverage %s: %+v", tc.execution, run)
		}
	}
}
