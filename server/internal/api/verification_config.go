package api

import (
	"encoding/json"
	"fmt"
	"io"

	"github.com/KDF5000/steer/server/internal/store"
)

// Pointer fields distinguish omitted settings from explicit zero (single pass
// for soakSec, or one worker per case for concurrency).
func resolveVerificationRunPayload(body io.Reader, profile json.RawMessage) (triggerVerificationRunPayload, error) {
	var in struct {
		Stage       string `json:"stage"`
		DryRun      bool   `json:"dryRun"`
		WithChaos   bool   `json:"withChaos"`
		ChaosFaults string `json:"chaosFaults"`
		SoakSec     *int   `json:"soakSec"`
		Concurrency *int   `json:"concurrency"`
	}
	if body != nil {
		if err := json.NewDecoder(body).Decode(&in); err != nil && err != io.EOF {
			return triggerVerificationRunPayload{}, fmt.Errorf("invalid run options: %w", err)
		}
	}
	if in.Stage != "stage1" && in.Stage != "stage2" && in.Stage != "full" {
		in.Stage = "auto"
	}
	if in.Stage == "auto" {
		if (in.SoakSec != nil && *in.SoakSec < 0) || (in.Concurrency != nil && *in.Concurrency < 0) {
			return triggerVerificationRunPayload{}, fmt.Errorf("run options must be non-negative")
		}
		return triggerVerificationRunPayload{Stage: "auto"}, nil
	}
	type defaults struct {
		SoakSec     *int `json:"soak_sec"`
		Concurrency *int `json:"concurrency"`
	}
	var cfg struct {
		Runner struct {
			defaults
			StageDefaults map[string]defaults `json:"stage_defaults"`
		} `json:"runner"`
	}
	if len(profile) > 0 {
		if err := json.Unmarshal(profile, &cfg); err != nil {
			return triggerVerificationRunPayload{}, fmt.Errorf("invalid profile runner settings: %w", err)
		}
	}
	fallbackSoak := 1200
	if in.Stage == "stage1" {
		fallbackSoak = 0
	}
	if in.Stage == "stage2" {
		fallbackSoak = 7200
	}
	selectValue := func(explicit, stage, common *int, fallback int) int {
		for _, value := range []*int{explicit, stage, common} {
			if value != nil {
				return *value
			}
		}
		return fallback
	}
	stage := cfg.Runner.StageDefaults[in.Stage]
	out := triggerVerificationRunPayload{
		Stage: in.Stage, DryRun: in.DryRun, WithChaos: in.WithChaos && !in.DryRun, ChaosFaults: in.ChaosFaults,
		SoakSec:     selectValue(in.SoakSec, stage.SoakSec, cfg.Runner.SoakSec, fallbackSoak),
		Concurrency: selectValue(in.Concurrency, stage.Concurrency, cfg.Runner.Concurrency, 16),
	}
	if out.SoakSec < 0 || out.Concurrency < 0 {
		return out, fmt.Errorf("run durations and concurrency must be non-negative")
	}
	return out, nil
}

// Oracle results remain untouched; acceptance additionally requires a real run
// and deterministic evidence that the tested environment matches the commit.
func verificationCursorAllowed(run store.VerificationRun) bool {
	return !run.DryRun && run.Status == "passed" && run.AdvanceCursor && run.CommitTo != ""
}

func enforceVerificationTarget(run *store.VerificationRun, suite store.VerificationSuite, report verificationReport) {
	if run.DryRun {
		run.AdvanceCursor = false
		run.FreezeRequired = false
		return
	}
	if suite.TargetRepoURL == "" {
		return
	}
	target := report.TargetVerification
	matched := target != nil && target.Status == "matched" && target.ExpectedCommit == run.CommitTo && len(target.ObservedCommits) > 0
	if matched {
		for _, commit := range target.ObservedCommits {
			if commit != target.ExpectedCommit {
				matched = false
			}
		}
	}
	if !matched {
		run.Status = "failed"
		run.AdvanceCursor = false
		if run.ErrorMessage == "" {
			run.ErrorMessage = "Target version verification is missing or does not match the requested commit"
		}
	}
}
