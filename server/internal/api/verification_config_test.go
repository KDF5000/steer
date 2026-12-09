package api

import (
	"encoding/json"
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
