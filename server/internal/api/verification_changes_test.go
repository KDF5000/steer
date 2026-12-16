package api

import (
	"encoding/json"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func TestVerificationChangesFromSeparateArtifact(t *testing.T) {
	consolidated := []byte(`{"schema_version":"steer.verification.report.v1","status":"passed","execution":{"total_ops":42},"verdict":{"status":"pass","advance_cursor":true,"freeze_required":false},"change_requests":[{"url":"https://code.example/test/merge_requests/12","kind":"test_case"}]}`)
	associations := []byte(`[{"url":"https://code.example/server/merge_requests/634","kind":"code_fix","relation":"validated","commit":"tested"}]`)
	for _, mode := range []string{"consolidated", "raw", "inline"} {
		t.Run(mode, func(t *testing.T) {
			files := map[string][]byte{"change_requests.json": associations}
			content := ""
			switch mode {
			case "consolidated":
				files["verification_report.json"] = consolidated
			case "raw":
				files["execution_result.json"] = []byte(`{"total_ops":42}`)
				files["verdict.json"] = []byte(`{"status":"pass","advance_cursor":true,"freeze_required":false}`)
			case "inline":
				content = "```json\n" + string(consolidated) + "\n```"
			}
			report, err := verificationReportFromFiles(files, content)
			if err != nil || report == nil {
				t.Fatalf("read report: %v", err)
			}
			run := store.VerificationRun{}
			applyVerificationReport(&run, *report)
			if run.Status != "passed" || !run.AdvanceCursor || run.FreezeRequired || run.TotalOps != 42 {
				t.Fatalf("association changed verdict: %+v", run)
			}
			if got := report.ChangeRequests[len(report.ChangeRequests)-1]; got.Kind != "code_fix" || got.Commit != "tested" {
				t.Fatalf("standalone association missing: %+v", report.ChangeRequests)
			}
			files["change_requests.json"] = []byte(`{"invalid":"not an array"}`)
			report, err = verificationReportFromFiles(files, content)
			if err != nil || report == nil || report.Status == "error" {
				t.Fatalf("malformed optional metadata blocked verdict: %v", err)
			}
		})
	}
	if report, err := verificationReportFromFiles(map[string][]byte{"change_requests.json": associations}, ""); err != nil || report != nil {
		t.Fatal("associations alone cannot create a verification result")
	}
}

func TestVerificationChangesSurviveRefreshAndDoNotChangeVerdict(t *testing.T) {
	url := "https://code.example/server/merge_requests/634"
	report := verificationReport{Status: "failed", CommitTo: "tested", Execution: jsonRaw(`{"cases":[{"status":"passed"}],"total_ops":42}`), Verdict: jsonRaw(`{"status":"pass","advance_cursor":true,"freeze_required":false}`)}
	baseline := store.VerificationRun{}
	applyVerificationReport(&baseline, report)
	report.ChangeRequests = []verificationChangeRequest{{URL: url, Kind: "code_fix", Relation: "validated", Commit: "tested", Source: "verified_backfill"}}
	run := store.VerificationRun{}
	applyVerificationReport(&run, report)
	if run.Status != baseline.Status || run.AdvanceCursor != baseline.AdvanceCursor || run.FreezeRequired != baseline.FreezeRequired || run.TotalCases != baseline.TotalCases || string(run.VerdictJSON) != string(baseline.VerdictJSON) {
		t.Fatal("association metadata changed the deterministic result")
	}
	report.ChangeRequests = nil
	applyVerificationReport(&run, report)
	var execution struct {
		Requests []verificationChangeRequest `json:"change_requests"`
	}
	if err := json.Unmarshal(run.ExecutionJSON, &execution); err != nil || len(execution.Requests) != 1 || execution.Requests[0].URL != url {
		t.Fatalf("refresh lost audited associations: %v", err)
	}
	report.ChangeRequests = []verificationChangeRequest{{URL: "https://code.example/tests/merge_requests/12", Kind: "test_case", Relation: "created"}}
	applyVerificationReport(&run, report)
	_ = json.Unmarshal(run.ExecutionJSON, &execution)
	if len(execution.Requests) != 2 {
		t.Fatal("new test assets lost the earlier code fix")
	}
}

func TestVerificationCodeFixRequestDoesNotSatisfyTestRetention(t *testing.T) {
	report := verificationReport{Execution: jsonRaw(`{"verification_plan":{"generated_cases":[{"id":"new_case"}]}}`), TestAssets: jsonRaw(`{}`), ChangeRequests: []verificationChangeRequest{{URL: "https://code.example/server/merge_requests/634", Kind: "code_fix", Relation: "validated"}}}
	if verificationTestAssetsError(report) == "" {
		t.Fatal("a server fix must not substitute for a generated-test MR")
	}
}
