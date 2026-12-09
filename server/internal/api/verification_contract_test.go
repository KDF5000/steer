package api

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func verificationProtocolFixture(t *testing.T) map[string]any {
	t.Helper()
	data, err := os.ReadFile("../../../docs/verification/examples/browser-run.json")
	if err != nil {
		t.Fatal(err)
	}
	var p map[string]any
	if err = json.Unmarshal(data, &p); err != nil {
		t.Fatal(err)
	}
	return p
}
func TestVerificationProtocolIngestion(t *testing.T) {
	for _, tt := range []struct {
		name   string
		mutate func(map[string]any)
		fail   bool
	}{
		{"generic", func(p map[string]any) {}, false},
		{"unknown version", func(p map[string]any) { p["schema_version"] = "v999" }, true},
		{"duplicate row", func(p map[string]any) { r := p["results"].([]any); p["results"] = append(r, r[0]) }, true},
		{"unknown dimension", func(p map[string]any) {
			p["results"].([]any)[0].(map[string]any)["dimensions"].(map[string]any)["unknown"] = "value"
		}, true},
		{"missing results", func(p map[string]any) { p["results"] = []any{} }, true},
		{"missing selected case", func(p map[string]any) {
			plan := p["plan"].(map[string]any)
			plan["selection"] = append(plan["selection"].([]any), map[string]any{"case_id": "missing", "decision": "selected", "reason": "required"})
		}, true},
		{"failed result", func(p map[string]any) { p["results"].([]any)[0].(map[string]any)["status"] = "failed" }, true},
		{"skipped result", func(p map[string]any) { p["results"].([]any)[0].(map[string]any)["status"] = "skipped" }, true},
		{"coverage error", func(p map[string]any) {
			p["plan"].(map[string]any)["coverage"].(map[string]any)["errors"] = []string{"gap"}
		}, true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			p := verificationProtocolFixture(t)
			tt.mutate(p)
			raw, _ := json.Marshal(p)
			run := store.VerificationRun{Stage: "auto"}
			applyVerificationReport(&run, verificationReport{Status: "passed", Protocol: raw, Verdict: json.RawMessage(`{"status":"PASS","advance_cursor":true}`)})
			if (run.Status != "passed") != tt.fail {
				t.Fatalf("status=%s error=%s", run.Status, run.ErrorMessage)
			}
			if run.AdvanceCursor == tt.fail {
				t.Fatalf("unexpected cursor %v", run.AdvanceCursor)
			}
			var execution map[string]json.RawMessage
			_ = json.Unmarshal(run.ExecutionJSON, &execution)
			if len(execution["test_protocol"]) == 0 {
				t.Fatal("lost protocol snapshot")
			}
			if !tt.fail && run.TotalCases != 3 {
				t.Fatalf("summary count %d", run.TotalCases)
			}
		})
	}
}
func TestVerificationSkippedRiskDoesNotPassFailedExecution(t *testing.T) {
	p := verificationProtocolFixture(t)
	coverage := p["plan"].(map[string]any)["coverage"].(map[string]any)
	coverage["scope_complete"] = false
	coverage["skipped"] = []any{map[string]any{"id": "risk_lease", "behavior": "内部时序", "skip_reason": "本轮端到端无法观察", "alternatives_considered": []string{"隔离集成环境未就绪"}, "test_suggestion": "补充隔离切主测试"}}
	apply := func() store.VerificationRun {
		raw, _ := json.Marshal(p)
		run := store.VerificationRun{Stage: "auto"}
		applyVerificationReport(&run, verificationReport{Status: "passed", Protocol: raw, Verdict: json.RawMessage(`{"status":"pass","advance_cursor":true}`)})
		return run
	}
	run := apply()
	if run.Status != "passed" || !run.AdvanceCursor || run.TotalCases != 3 {
		t.Fatalf("documented skip blocked selected success or changed counts: %+v", run)
	}
	p["results"].([]any)[0].(map[string]any)["status"] = "failed"
	if run := apply(); run.Status != "failed" || run.AdvanceCursor {
		t.Fatal("skip disguised real executed failure")
	}
	p["results"].([]any)[0].(map[string]any)["status"] = "passed"
	coverage["scope_complete"] = true
	if run := apply(); run.Status != "failed" {
		t.Fatal("unverified risks claimed complete scope")
	}
}

func TestVerificationProtocolExpectedMatrix(t *testing.T) {
	for _, name := range []string{"complete", "missing", "unplanned", "duplicate result", "duplicate expectation"} {
		t.Run(name, func(t *testing.T) {
			p := verificationProtocolFixture(t)
			rows := p["results"].([]any)
			expected := make([]any, 0, len(rows))
			for _, value := range rows {
				r := value.(map[string]any)
				expected = append(expected, map[string]any{"case_id": r["case_id"], "stage_id": r["stage_id"], "dimensions": r["dimensions"]})
			}
			switch name {
			case "missing":
				p["results"] = rows[:2] // The same case and stage still have results.
			case "unplanned":
				p["results"].([]any)[2].(map[string]any)["dimensions"] = map[string]any{"browser": "WebKit", "os": "different"}
			case "duplicate result":
				r := rows[2].(map[string]any)
				r["dimensions"] = rows[1].(map[string]any)["dimensions"]
			case "duplicate expectation":
				expected = append(expected, expected[1])
			}
			p["plan"].(map[string]any)["expected_results"] = expected
			raw, _ := json.Marshal(p)
			run := store.VerificationRun{Stage: "auto"}
			applyVerificationReport(&run, verificationReport{Status: "passed", Protocol: raw, Verdict: json.RawMessage(`{"status":"PASS","advance_cursor":true}`)})
			if want := name == "complete"; (run.Status == "passed") != want || run.AdvanceCursor != want {
				t.Fatalf("status=%s cursor=%v error=%s", run.Status, run.AdvanceCursor, run.ErrorMessage)
			}
		})
	}
}

func TestVerificationProtocolCannotOverrideOracle(t *testing.T) {
	raw, _ := json.Marshal(verificationProtocolFixture(t))
	run := store.VerificationRun{}
	applyVerificationReport(&run, verificationReport{Status: "passed", Protocol: raw, Verdict: json.RawMessage(`{"status":"FAIL","advance_cursor":true,"freeze_required":true}`)})
	if run.Status != "failed" || run.AdvanceCursor || !run.FreezeRequired {
		t.Fatalf("bad outcome %+v", run)
	}
}
