package api

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
)

func jsonRaw(s string) json.RawMessage { return json.RawMessage(s) }

func storeVerificationRun() store.VerificationRun { return store.VerificationRun{} }

func TestVerificationCronMatches(t *testing.T) {
	cases := []struct {
		spec string
		at   string
		want bool
	}{
		{"0 2 * * *", "2026-12-03T02:00", true},
		{"0 2 * * *", "2026-12-03T02:01", false},
		{"0 2 * * *", "2026-12-03T03:00", false},
		{"*/15 * * * *", "2026-12-03T10:45", true},
		{"*/15 * * * *", "2026-12-03T10:50", false},
		{"30 8 * * 1-5", "2026-11-30T08:30", true},  // Monday
		{"30 8 * * 1-5", "2026-12-05T08:30", false}, // Saturday
		{"0 0 1 * *", "2026-12-01T00:00", true},
		{"0 0 1 * *", "2026-12-02T00:00", false},
		{"0 6 * * 7", "2026-12-06T06:00", true}, // 7 == Sunday
	}
	for _, tc := range cases {
		spec, err := parseVerificationCron(tc.spec)
		if err != nil {
			t.Fatalf("%s: %v", tc.spec, err)
		}
		at, _ := time.Parse("2006-01-02T15:04", tc.at)
		if got := spec.matches(at); got != tc.want {
			t.Errorf("%s at %s = %v, want %v", tc.spec, tc.at, got, tc.want)
		}
	}
}

func TestParseVerificationCronRejectsInvalid(t *testing.T) {
	for _, spec := range []string{"", "* * *", "60 * * * *", "* 24 * * *", "a * * * *", "*/0 * * * *"} {
		if _, err := parseVerificationCron(spec); err == nil {
			t.Errorf("%q should be rejected", spec)
		}
	}
}

func TestExtractVerificationReportFromText(t *testing.T) {
	text := "done.\n```json\n{\"status\":\"failed\",\"verdict\":{\"status\":\"fail\"}}\n```\n"
	raw, ok := extractVerificationReportFromText(text)
	if !ok || string(raw) != `{"status":"failed","verdict":{"status":"fail"}}` {
		t.Fatalf("got %q ok=%v", raw, ok)
	}
	if _, ok := extractVerificationReportFromText("```json\n{\"status\":\"passed\"}\n```"); ok {
		t.Fatal("report without execution or verdict should not be accepted")
	}
}

func TestApplyVerificationReportUsesOracleVerdict(t *testing.T) {
	run := storeVerificationRun()
	applyVerificationReport(&run, verificationReport{
		Status:        "passed",
		AdvanceCursor: true,
		Execution:     jsonRaw(`{"total_cases":10,"failed_cases":1,"total_ops":99,"metrics":{"p99_latency_ms":12.5,"core_dumps":2}}`),
		Verdict:       jsonRaw(`{"status":"fail","advance_cursor":false,"freeze_required":true,"failed_checks":["core_dumps"]}`),
	})
	if run.Status != "failed" || run.AdvanceCursor || !run.FreezeRequired {
		t.Fatalf("oracle verdict must win over the summary status: %+v", run)
	}
	if run.TotalCases != 10 || run.FailedCases != 1 || run.TotalOps != 99 || run.CoreDumps != 2 {
		t.Fatalf("metrics not applied: %+v", run)
	}
	applyVerificationReport(&run, verificationReport{Status: "failed", Verdict: jsonRaw(`{"status":"fail","failed_checks":["p99_latency_ms"]}`)})
	if run.Status != "failed" || run.ErrorMessage != "Failed oracle checks: p99_latency_ms" {
		t.Fatalf("failed report: %s / %s", run.Status, run.ErrorMessage)
	}
}
