package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"path"
	"strings"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
)

// verificationReport is the contract between a Guardian Agent and Steer. The
// Agent writes it as `verification_report.json` and declares it in
// `.relay/artifacts.json`; Steer never parses free-form prose for the verdict.
type verificationReport struct {
	SchemaVersion      string                      `json:"schema_version"`
	RunID              string                      `json:"run_id"`
	Status             string                      `json:"status"` // "passed" | "failed" | "error"
	CommitFrom         string                      `json:"commit_from"`
	CommitTo           string                      `json:"commit_to"`
	AdvanceCursor      bool                        `json:"advance_cursor"`
	FreezeRequired     bool                        `json:"freeze_required"`
	FailedChecks       []string                    `json:"failed_checks"`
	ErrorMessage       string                      `json:"error_message"`
	ArtifactsDir       string                      `json:"artifacts_dir"`
	LogTail            string                      `json:"log_tail"`
	Execution          json.RawMessage             `json:"execution"`
	Verdict            json.RawMessage             `json:"verdict"`
	Chaos              json.RawMessage             `json:"chaos"`
	Infra              json.RawMessage             `json:"infra"`
	ChangeManifest     json.RawMessage             `json:"change_manifest"`
	Triage             json.RawMessage             `json:"triage"`
	TargetVerification *verificationTargetEvidence `json:"target_verification"`
	Deployment         json.RawMessage             `json:"deployment"`
	Protocol           json.RawMessage             `json:"protocol"`
	Preparation        *verificationPreparation    `json:"preparation,omitempty"`
	TestAssets         json.RawMessage             `json:"test_assets,omitempty"`
}

type verificationTargetEvidence struct {
	Status          string          `json:"status"`
	ExpectedCommit  string          `json:"expected_commit"`
	ObservedCommits []string        `json:"observed_commits"`
	Nodes           json.RawMessage `json:"nodes,omitempty"`
	Reason          string          `json:"reason,omitempty"`
}

const verificationReportSchema = "steer.verification.report.v1"

const verificationReportContract = `{
  "schema_version": "steer.verification.report.v1",
  "run_id": "<runId from TASK>",
  "status": "passed | failed | error",
  "commit_from": "<first commit verified>", "commit_to": "<HEAD commit verified>",
  "advance_cursor": false, "freeze_required": false,
  "failed_checks": ["<oracle check names that failed>"],
  "error_message": "<only when status=error: why the run could not complete>",
  "artifacts_dir": "<path on this machine holding the run artifacts>",
  "log_tail": "<last ~40 lines of the runner log>",
  "execution": <execution_result.json object or {}>,
  "verdict": <verdict.json object or {}>,
  "chaos": <chaos summary object or {}>,
  "infra": <infra diff object or {}>,
  "change_manifest": <change manifest object or {}>,
  "target_verification": {"status": "matched | mismatch | unavailable | dry_run", "expected_commit": "<requested target SHA>", "observed_commits": ["<commits from actual running processes>"]},
  "deployment": <deployment tool journal object or {}>,
  "triage": {"category": "code_regression | environment | test_issue | unknown", "root_cause": "...", "suspect_commits": ["..."], "evidence": ["..."], "suggestions": "..."},
  "protocol": <verification_contract.json object when the Skill declares steer.verification.skill.v1; omit for legacy Skills>
}`

// Presentation guidance only; deterministic verdict artifacts remain verbatim.
const verificationTriageWritingGuide = `Write human-facing triage fields in concise Chinese; retain identifiers, numbers and error strings exactly. root_cause should lead with the conclusion in 1-3 short sentences, distinguish confirmed facts from hypotheses, and state uncertainty. suggestions should be a short Markdown list of concrete next steps or scope limitations. evidence must remain an array of strings: one finding per item, formatted as "source.json: 中文说明（必要的实测值）" when an artifact is the source. Prioritize decisive evidence; do not dump entire JSON objects or repeat the same conclusion in every field. For a passing run, describe what was verified and what was not exercised; do not invent a failure or suspect commit. These prose fields never override the deterministic verdict.
`

// buildVerificationPrompt is product-agnostic: it tells the Guardian Agent what
// to accomplish and how to report, and leaves every product-specific action to
// the attached verification Skill.
func buildVerificationPrompt(suite store.VerificationSuite, run store.VerificationRun, req triggerVerificationRunPayload) string {
	taskInput := map[string]any{
		"runId":               run.ID,
		"suiteId":             suite.ID,
		"suiteName":           suite.Name,
		"stage":               run.Stage,
		"soakSec":             run.SoakSec,
		"concurrency":         req.Concurrency,
		"withChaos":           run.WithChaos,
		"chaosFaults":         strings.TrimSpace(req.ChaosFaults),
		"dryRun":              run.DryRun,
		"lastVerifiedCommit":  suite.LastVerifiedCommit,
		"targetRepoUrl":       suite.TargetRepoURL,
		"targetBranch":        suite.TargetBranch,
		"verificationRepoUrl": suite.VerificationRepoURL,
	}
	if run.Stage == "auto" {
		for _, key := range []string{"soakSec", "concurrency", "withChaos", "chaosFaults", "dryRun"} {
			delete(taskInput, key)
		}
		taskInput["executionMode"] = "autonomous"
		taskInput["completion"] = "skill_defined"
		taskInput["requiresDiffCoverage"] = true
		taskInput["verificationPolicy"] = map[string]any{"preferredMethod": "blackbox_end_to_end", "repeatCIUnitTests": false, "allowDocumentedUntestedRisks": true}
	}
	task, _ := json.MarshalIndent(taskInput, "", "  ")
	profile := strings.TrimSpace(string(suite.ProfileJSON))
	if profile == "" || !json.Valid([]byte(profile)) {
		profile = "{}"
	}

	var b strings.Builder
	b.WriteString("You are the Guardian Agent for the Steer Continuous Verification suite \"")
	b.WriteString(suite.Name)
	b.WriteString("\". Drive the verification Skill's deterministic tools to verify the target system; do not reimplement or bypass them.\n")
	if strings.TrimSpace(suite.Description) != "" {
		b.WriteString("\nSuite description:\n")
		b.WriteString(suite.Description)
		b.WriteString("\n")
	}
	b.WriteString("\nTASK (parameters for this run):\n```json\n")
	b.Write(task)
	b.WriteString("\n```\n")
	b.WriteString("\nPROFILE (hosted by Steer; write it to `profile.json` in the working directory before running any tool):\n```json\n")
	b.WriteString(profile)
	b.WriteString("\n```\n")
	b.WriteString("\nSTEPS:\n")
	b.WriteString("1. Prepare. If verificationRepoUrl is set, that repository is the authoritative verification asset source: clone or update PROFILE.verification_asset_ref when explicitly configured, otherwise its remote default branch, in the working directory. Record the verification asset checkout commit and read its Skill instructions. This asset ref does not change TASK.targetBranch or the target system commit. Attached Skills may supplement tooling but must not replace the configured repository with an older package. Write PROFILE to `profile.json`. Paths in the profile refer to this execution machine.\n")
	b.WriteString("Read verification.manifest.json beside the authoritative SKILL.md when provided. It declares steer.verification.skill.v1 capabilities, stages, dimensions and metrics, not proof of execution. Use the Skill deterministic exporter to create verification_contract.json (steer.verification.run.v1), preserving the exact manifest and asset revision, actual plan, selection reasons, coverage evidence and results. Copy it verbatim into report.protocol. Never invent results or infer matrix coverage from directory names. Unsupported or invalid declarations must be reported as errors rather than silently omitted. Legacy Skills without declarations may use the legacy report.\n")
	b.WriteString("2. Analyze and prepare tests. Pin the requested target SHA and inspect the actual code diff, affected call paths, contracts and existing case implementations. Produce a coverage plan that maps each identified behavior/risk to executable cases, including indirect effects. Prefer black-box end-to-end verification of externally observable behavior. Generate or enhance practical missing end-to-end cases in this run's verification repository, compile them against the configured SDK matrix and include them in THIS run. Do not require rerunning CI unit tests or building target-internal dependencies for a daily end-to-end run. For risks unsuitable for end-to-end testing, assess other authorized verification methods. When still impractical, record disposition=skipped with concrete skip_reason, alternatives_considered and test_suggestion, remove that risk from execution requirements, and continue the remaining selected tests. Skipped risks are unverified, never passed; explain them in the final report. Record source hashes, build evidence and actual execution results. Fully covered changes may reuse cases with specific source evidence; do not generate duplicates for a count target. Unresolved testable gaps or unexecuted selected cases make verification incomplete; explicitly documented skipped risks do not block the selected end-to-end experiment or its successful cursor advancement. Actual execution failures cannot be relabeled as planning skips. Do not ask the user to select stages, cases, duration or faults; infer the plan using the Skill and existing profile authorization.\n")
	b.WriteString("Explain test selection in verification_plan.analysis. Record scope in concise Chinese and attach case_inventory: {source: <catalog/compiled registry path and asset revision>, complete: <whether every candidate in that source is enumerated>, cases: [{id, title, decision: selected|excluded|unavailable, reason}]}. Enumerate the actual candidate catalog, including unselected cases and concrete reasons (authorization, incompatible version/topology, unavailable implementation, or unrelated coverage). Do not confuse upstream source examples or SDK/pool/phase-expanded execution counts with unique executable case IDs. When assets were migrated from another suite, distinguish the upstream scenario catalog from the compiled registry; report known unmigrated and partially ported scenarios in the scope explanation. A complete compiled registry does not prove complete upstream coverage. For selected cases, explain baseline or diff coverage and phase assignment; explicit_case alone is not a rationale. Do not infer a full inventory from the selected set or claim excluded cases passed. Preserve this planning metadata through the Skill's deterministic execution report, without editing verdicts or execution results.\n")
	b.WriteString("3. Execute the Skill-defined experiment. Use its lifecycle and reporting tools rather than the legacy deploy-first timed regression path. Record current runtime versions and health without requiring the target version before traffic. Start required resident workloads and confirm their readiness before upgrade/fault actions. Keep the same processes and required business state alive during changes and recovery; permit mixed versions during rolling upgrade, then verify all required components at the pinned target after upgrade. End based on completed actions, recovery and final consistency checks; a protective deadline is an incomplete run, not PASS. Use only profile-authorized operations, preserve existing scope/options, and reconcile uncertain actions before retrying. When operating in dry-run or self-check, never mutate cluster state or advance the cursor. Do not replace the Skill's deterministic tools with improvised result JSON.\n")
	b.WriteString("4. Judge. Use the Skill's deterministic oracle to produce the verdict. Never override, soften or hand-edit the oracle result. Report numbers only from real tool output.\n")
	b.WriteString("5. Diagnose and retain test assets. Register generated/enhanced cases and propose their verification-repository MR after validation, preserving the tested asset revision; do not auto-merge. On failure, run the Skill's diagnostic collector to freeze the scene and bundle evidence, then triage in place: read the failed cases, logs, diagnostics and the code diff, and classify the failure as code_regression, environment or test_issue with suspect commits and evidence.\n")
	b.WriteString("6. Report. Write `verification_report.json` in the working directory using the schema below, then declare it in `.relay/artifacts.json` so Relay uploads it:\n")
	b.WriteString("```json\n{\"artifacts\":[{\"path\":\"verification_report.json\",\"type\":\"data\",\"name\":\"verification_report.json\"}]}\n```\n")
	b.WriteString("Copy execution_result.json, verdict.json, the chaos summary, the infra diff, the change manifest and any deployment journal into the matching fields verbatim. Set status=error with error_message when a step could not run; never report passed without an oracle verdict. advance_cursor and freeze_required must come from the oracle verdict.\n")
	b.WriteString("Preparation is an execution loop: when a deterministic preparation check rejects missing/generated tests, read its structured feedback, implement practical missing end-to-end tests, assess alternatives for unsuitable risks, explicitly document remaining untestable risks as skipped with reasons and test suggestions, then repeat preparation in this SAME run before executing. Do not end after identifying gaps. A tool may emit optional preparation={schema_version:steer.verification.preparation.v1,run_id,status:needs_repair,phase:prepare,safe_to_repair:true,error,plan,gaps,workspace} only before any experiment actions; Steer can continue this conversation with a bounded repair task. Never label a runtime failure as safely replayable preparation. Final reports with generated/enhanced tests must include tool-produced test_assets={status:submitted,commit,mr_url,generated_cases}; register and submit their MR after real validation/execution, never auto-merge.\n")
	b.WriteString("\nREPORT SCHEMA:\n```json\n")
	b.WriteString(verificationReportContract)
	b.WriteString("\n```\n")
	b.WriteString(verificationTriageWritingGuide)
	b.WriteString("\nFinish with a short human-readable summary (verdict, key metrics, failures and what you did about them).\n")
	return b.String()
}

func buildVerificationTriagePrompt(suite store.VerificationSuite, run store.VerificationRun) string {
	var b strings.Builder
	b.WriteString("Analyze verification run ")
	b.WriteString(run.ID)
	b.WriteString(" of suite \"")
	b.WriteString(suite.Name)
	b.WriteString("\".\n")
	if run.ErrorMessage != "" {
		b.WriteString("Recorded error: ")
		b.WriteString(run.ErrorMessage)
		b.WriteString("\n")
	}
	b.WriteString("First check the recorded verdict; a passing run need not have a fault. Use the run artifacts under the artifacts directory, the diagnostics bundle and the code diff for the verified commit range. Determine whether this is a code_regression, an environment problem or a test_issue, identify suspect commits and code lines, and give concrete fix suggestions. If evidence is missing, collect it now with the Skill's tools instead of guessing.\n")
	b.WriteString("Write the structured result to `triage_report.json` in the working directory and declare it in `.relay/artifacts.json`:\n")
	b.WriteString("```json\n{\"artifacts\":[{\"path\":\"triage_report.json\",\"type\":\"data\",\"name\":\"triage_report.json\"}]}\n```\n")
	b.WriteString("with the shape {\"category\": \"code_regression | environment | test_issue | unknown\", \"root_cause\": \"...\", \"suspect_commits\": [\"...\"], \"evidence\": [\"...\"], \"suggestions\": \"...\"}. Then reply with the full triage report in Markdown.\n")
	if run.Stage == "monitor" {
		b.WriteString("\nThis is a persistent workload incident, possibly outside a daily run. Inspect the structured observation below and the persistent controller/driver evidence. Diagnose read-only; do not restart, clean data, resolve incidents, upgrade or inject faults. Identify first occurrence, process generation, SDK/asset identity and possible server version range; distinguish evidence gaps from regressions. Return triage_report.json as usual.\n")
		b.Write(run.ExecutionJSON)
	}
	b.WriteString(verificationTriageWritingGuide)
	return b.String()
}

// StartVerificationWorkers keeps Agent-driven runs moving without an open
// browser: it syncs active runs from Relay, finalizes them, starts scheduled
// runs and completes pending triage turns.
func (s *Server) StartVerificationWorkers(ctx context.Context) func() {
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(5 * time.Second)
		defer tick.Stop()
		for {
			s.runVerificationWorkCycle(ctx)
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
	return func() { cancel(); <-done }
}

func (s *Server) runVerificationWorkCycle(ctx context.Context) {
	s.syncActiveVerificationRuns(ctx)
	s.scheduleVerificationRuns(ctx)
	s.syncPendingVerificationTriage(ctx)
	s.syncVerificationMonitors(ctx)
}

func (s *Server) syncActiveVerificationRuns(ctx context.Context) {
	runs, err := s.store.ActiveVerificationRuns(ctx, 50)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("verification active runs", "error", err)
		}
		return
	}
	for _, run := range runs {
		if ctx.Err() != nil {
			return
		}
		runCtx, stop := context.WithTimeout(ctx, 60*time.Second)
		if _, err := s.syncVerificationRun(runCtx, run); err != nil && ctx.Err() == nil {
			slog.Warn("verification run sync", "run_id", run.ID, "error", err)
		}
		stop()
	}
}

// syncVerificationRun refreshes the linked Relay run and, once the Agent task
// is terminal, converts its report into the structured run result.
func (s *Server) syncVerificationRun(ctx context.Context, run store.VerificationRun) (store.VerificationRun, error) {
	release, err := s.store.TryConversationLock(ctx, run.WorkspaceID, "verification-sync:"+run.ID)
	if errors.Is(err, store.ErrConversationBusy) {
		return run, nil
	}
	if err != nil {
		return run, err
	}
	defer release()
	// UI polling and workers may both carry stale links to a completed turn.
	run, err = s.store.GetVerificationRun(ctx, run.WorkspaceID, run.ID)
	if err != nil || (run.Status != "running" && run.Status != "queued") {
		return run, err
	}
	if run.RelayRunID == "" {
		return run, nil
	}
	projection, err := s.syncRelayRun(ctx, run.WorkspaceID, run.RelayRunID)
	if err != nil {
		return run, err
	}
	if !terminal(projection.Run.Status) {
		if projection.Run.Status == relay.RunRunning && run.Status == "queued" {
			run.Status = "running"
			_ = s.store.UpdateVerificationRun(ctx, run)
		}
		return run, nil
	}
	return s.finalizeVerificationRun(ctx, run, projection)
}

func (s *Server) finalizeVerificationRun(ctx context.Context, run store.VerificationRun, projection runProjection) (store.VerificationRun, error) {
	suite, err := s.store.GetVerificationSuite(ctx, run.WorkspaceID, run.SuiteID)
	if err != nil {
		return run, err
	}
	report, reportErr := s.readVerificationReport(ctx, run.WorkspaceID, projection)
	run.AgentSummary = truncateRunes(projection.Content, 16000)
	if report != nil && projection.Run.Status != relay.RunCancelled {
		if continued, handled, err := s.continueVerificationPreparation(ctx, suite, run, *report); err != nil || handled {
			return continued, err
		}
	}

	now := time.Now().UTC()
	run.FinishedAt = &now
	switch {
	case report != nil:
		applyVerificationReport(&run, *report)
		enforceVerificationTarget(&run, suite, *report)
		s.enforceVerificationMonitor(ctx, &run, suite)
	case projection.Run.Status == relay.RunCancelled:
		run.Status = "cancelled"
		run.ErrorMessage = "Run cancelled"
	default:
		run.Status = "failed"
		run.ErrorMessage = "Guardian Agent finished without a verification_report.json artifact"
		if projection.Error != nil && strings.TrimSpace(*projection.Error) != "" {
			run.ErrorMessage = *projection.Error
		}
		if reportErr != nil {
			run.ErrorMessage += " (" + reportErr.Error() + ")"
		}
	}
	_ = s.store.UpdateVerificationRun(ctx, run)

	nextSuiteStatus := "failed"
	newCursor := ""
	switch run.Status {
	case "passed":
		nextSuiteStatus = "passed"
		if verificationCursorAllowed(run) {
			newCursor = run.CommitTo
		}
	case "cancelled":
		nextSuiteStatus = "idle"
	case "failed":
		if run.FreezeRequired {
			nextSuiteStatus = "frozen"
		}
	}
	_ = s.store.UpdateVerificationSuiteStatus(ctx, suite.WorkspaceID, suite.ID, nextSuiteStatus, newCursor)

	if run.Status == "failed" && suite.AutoTriageOnFail && len(run.TriageJSON) == 0 && run.SessionID != "" {
		if _, err := s.startVerificationTriage(ctx, suite, run); err != nil {
			slog.Warn("verification auto triage", "run_id", run.ID, "error", err)
		}
	}
	return run, nil
}

func applyVerificationReport(run *store.VerificationRun, report verificationReport) {
	run.CommitFrom = firstNonEmpty(report.CommitFrom, run.CommitFrom)
	run.CommitTo = strings.TrimSpace(report.CommitTo)
	run.AdvanceCursor = report.AdvanceCursor
	run.FreezeRequired = report.FreezeRequired
	run.ArtifactsDir = strings.TrimSpace(report.ArtifactsDir)
	run.LogTail = tailRunes(report.LogTail, 16000)
	run.ExecutionJSON = rawOrEmpty(report.Execution)
	if len(report.Protocol) == 0 {
		var existing map[string]json.RawMessage
		_ = json.Unmarshal(run.ExecutionJSON, &existing)
		report.Protocol = existing["test_protocol"]
	}
	if report.TargetVerification != nil || len(report.Deployment) > 0 || len(report.Protocol) > 0 || report.Preparation != nil || len(report.TestAssets) > 0 {
		var execution map[string]json.RawMessage
		_ = json.Unmarshal(run.ExecutionJSON, &execution)
		if execution == nil {
			execution = make(map[string]json.RawMessage)
		}
		if len(report.Protocol) > 0 {
			execution["test_protocol"] = report.Protocol
		}
		if report.TargetVerification != nil {
			execution["target_verification"], _ = json.Marshal(report.TargetVerification)
		}
		if len(report.Deployment) > 0 {
			execution["deployment"] = report.Deployment
		}
		if report.Preparation != nil {
			execution["preparation"], _ = json.Marshal(report.Preparation)
		}
		if len(report.TestAssets) > 0 {
			execution["test_assets"] = report.TestAssets
		}
		run.ExecutionJSON, _ = json.Marshal(execution)
	}
	run.VerdictJSON = rawOrEmpty(report.Verdict)
	run.ChaosJSON = rawOrEmpty(report.Chaos)
	run.InfraJSON = rawOrEmpty(report.Infra)
	run.TriageJSON = rawOrEmpty(report.Triage)

	// The oracle verdict is authoritative when it disagrees with the Agent's
	// summary status.
	var verdict struct {
		Status         string   `json:"status"`
		AdvanceCursor  bool     `json:"advance_cursor"`
		FreezeRequired bool     `json:"freeze_required"`
		FailedChecks   []string `json:"failed_checks"`
	}
	hasVerdict := json.Unmarshal(run.VerdictJSON, &verdict) == nil && verdict.Status != ""
	if hasVerdict {
		run.AdvanceCursor = verdict.AdvanceCursor
		run.FreezeRequired = verdict.FreezeRequired
		if len(verdict.FailedChecks) > 0 {
			report.FailedChecks = verdict.FailedChecks
		}
		switch strings.ToLower(verdict.Status) {
		case "pass", "passed":
			if report.Status != "error" {
				report.Status = "passed"
			}
		default:
			report.Status = "failed"
		}
	}
	var protocol *verificationProtocol
	if report.Status == "passed" && run.Stage == "auto" {
		if reason := verificationTestAssetsError(report); reason != "" {
			report.Status, report.ErrorMessage, run.AdvanceCursor = "error", reason, false
		}
	}
	if len(report.Protocol) > 0 {
		var err error
		protocol, err = parseVerificationProtocol(report.Protocol)
		if err != nil {
			report.Status = "error"
			report.ErrorMessage = err.Error()
			run.AdvanceCursor = false
		} else if report.Status == "passed" {
			if reason := protocol.completionError(); reason != "" {
				report.Status = "error"
				report.ErrorMessage = reason
				run.AdvanceCursor = false
			}
		}
	}
	if run.Stage == "auto" && report.Status == "passed" && protocol == nil {
		var evidence struct {
			Coverage struct {
				Status string `json:"status"`
			} `json:"autonomous_coverage"`
			Plan map[string]json.RawMessage `json:"verification_plan"`
		}
		if json.Unmarshal(run.ExecutionJSON, &evidence) != nil || evidence.Coverage.Status != "pass" || len(evidence.Plan) == 0 {
			report.Status = "error"
			report.ErrorMessage = "Autonomous verification coverage evidence is missing"
			run.AdvanceCursor = false
		}
	}
	if !hasVerdict || report.Status == "error" {
		run.AdvanceCursor = false
		if !hasVerdict && report.Status != "error" {
			report.Status = "error"
			report.ErrorMessage = "Deterministic oracle verdict is missing"
		}
	}
	if run.DryRun {
		run.AdvanceCursor = false
		run.FreezeRequired = false
	}

	var exec struct {
		TotalCases  int   `json:"total_cases"`
		FailedCases int   `json:"failed_cases"`
		TotalOps    int64 `json:"total_ops"`
		Metrics     struct {
			P99LatencyMs        float64 `json:"p99_latency_ms"`
			CoreDumps           int     `json:"core_dumps"`
			AsanErrors          int     `json:"asan_errors"`
			RSSGrowthPctPerHour float64 `json:"rss_growth_pct_per_hour"`
		} `json:"metrics"`
	}
	_ = json.Unmarshal(run.ExecutionJSON, &exec)
	run.TotalCases = exec.TotalCases
	run.FailedCases = exec.FailedCases
	run.TotalOps = exec.TotalOps
	run.P99LatencyMs = exec.Metrics.P99LatencyMs
	run.CoreDumps = exec.Metrics.CoreDumps
	run.AsanErrors = exec.Metrics.AsanErrors
	run.RSSGrowthPctPerHour = exec.Metrics.RSSGrowthPctPerHour

	if protocol != nil {
		run.TotalCases = len(protocol.Results)
		run.FailedCases = 0
		for _, result := range protocol.Results {
			if result.Status == "failed" || result.Status == "error" {
				run.FailedCases++
			}
		}
	}
	if report.Status != "passed" && report.Status != "pass" {
		run.AdvanceCursor = false
	}
	switch strings.ToLower(strings.TrimSpace(report.Status)) {
	case "passed", "pass":
		run.Status = "passed"
		run.ErrorMessage = ""
	case "error":
		run.Status = "failed"
		run.ErrorMessage = firstNonEmpty(report.ErrorMessage, "verification run could not complete")
	default:
		run.Status = "failed"
		run.ErrorMessage = "Verification failed"
		if len(report.FailedChecks) > 0 {
			run.ErrorMessage = "Failed oracle checks: " + strings.Join(report.FailedChecks, ", ")
		}
		run.ErrorMessage = firstNonEmpty(report.ErrorMessage, run.ErrorMessage)
	}
}

// readVerificationReport loads the consolidated report artifact. When the Agent
// only uploaded the raw tool outputs, it assembles the report from those files.
func (s *Server) readVerificationReport(ctx context.Context, wid string, projection runProjection) (*verificationReport, error) {
	files, err := s.verificationArtifacts(ctx, wid, projection)
	if err != nil {
		return nil, err
	}
	if raw, ok := files["verification_report.json"]; ok {
		var report verificationReport
		if err := json.Unmarshal(raw, &report); err != nil {
			return nil, fmt.Errorf("parse verification_report.json: %w", err)
		}
		if report.Status == "" {
			return nil, nil
		}
		if len(report.Protocol) == 0 {
			report.Protocol = files["verification_contract.json"]
		}
		return &report, nil
	}
	if raw, ok := files["execution_result.json"]; ok {
		report := verificationReport{SchemaVersion: verificationReportSchema, Execution: raw}
		report.Protocol = files["verification_contract.json"]
		report.Verdict = files["verdict.json"]
		report.Chaos = files["chaos_summary.json"]
		report.Infra = files["infra_diff.json"]
		report.ChangeManifest = files["change_manifest.json"]
		var verdict struct {
			Status string `json:"status"`
		}
		if json.Unmarshal(report.Verdict, &verdict) == nil && verdict.Status != "" {
			report.Status = verdict.Status
		} else {
			report.Status = "error"
			report.ErrorMessage = "oracle verdict missing"
		}
		var manifest struct {
			FromCommit string `json:"from_commit"`
			ToCommit   string `json:"to_commit"`
			BaseSHA    string `json:"base_sha"`
			HeadSHA    string `json:"head_sha"`
		}
		if json.Unmarshal(report.ChangeManifest, &manifest) == nil {
			report.CommitFrom = firstNonEmpty(manifest.FromCommit, manifest.BaseSHA)
			report.CommitTo = firstNonEmpty(manifest.ToCommit, manifest.HeadSHA)
		}
		return &report, nil
	}
	// Fallback: the Agent may have inlined the report in its final reply.
	if raw, ok := extractVerificationReportFromText(projection.Content); ok {
		var report verificationReport
		if json.Unmarshal(raw, &report) == nil && report.Status != "" {
			return &report, nil
		}
	}
	return nil, nil
}

// verificationArtifacts returns the run's uploaded data artifacts keyed by file
// name, bounded so a large bundle cannot exhaust server memory.
func (s *Server) verificationArtifacts(ctx context.Context, wid string, projection runProjection) (map[string][]byte, error) {
	out := map[string][]byte{}
	if s.relayHTTP == nil {
		return out, nil
	}
	for _, artifact := range projection.Artifacts {
		if strings.TrimSpace(artifact.ID) == "" {
			continue
		}
		name := strings.ToLower(path.Base(strings.TrimSpace(artifact.Name)))
		switch name {
		case "verification_contract.json", "verification_report.json", "execution_result.json", "verdict.json", "chaos_summary.json", "infra_diff.json", "change_manifest.json", "triage_report.json":
		default:
			continue
		}
		reader, err := s.relayHTTP.OpenArtifact(ctx, artifact.ID)
		if err != nil {
			return out, err
		}
		data, readErr := io.ReadAll(io.LimitReader(reader, maxReviewJSONBytes+1))
		_ = reader.Close()
		if readErr != nil {
			return out, readErr
		}
		if len(data) > maxReviewJSONBytes {
			return out, fmt.Errorf("artifact %s exceeds %d bytes", name, maxReviewJSONBytes)
		}
		out[name] = data
	}
	return out, nil
}

func extractVerificationReportFromText(text string) ([]byte, bool) {
	rest := text
	for {
		start := strings.Index(rest, "```")
		if start < 0 {
			return nil, false
		}
		rest = rest[start+3:]
		nl := strings.IndexByte(rest, '\n')
		if nl < 0 {
			return nil, false
		}
		lang := strings.ToLower(strings.TrimSpace(rest[:nl]))
		rest = rest[nl+1:]
		end := strings.Index(rest, "```")
		if end < 0 {
			return nil, false
		}
		block := strings.TrimSpace(rest[:end])
		rest = rest[end+3:]
		if lang != "" && lang != "json" {
			continue
		}
		var probe struct {
			Status    string          `json:"status"`
			Execution json.RawMessage `json:"execution"`
			Verdict   json.RawMessage `json:"verdict"`
		}
		if json.Unmarshal([]byte(block), &probe) == nil && probe.Status != "" && (len(probe.Execution) > 0 || len(probe.Verdict) > 0) {
			return []byte(block), true
		}
	}
}

// tailRunes keeps the end of a log, which is where a runner prints its summary.
func tailRunes(text string, max int) string {
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[len(runes)-max:])
}

func rawOrEmpty(raw json.RawMessage) json.RawMessage {
	if len(strings.TrimSpace(string(raw))) == 0 || !json.Valid(raw) {
		return json.RawMessage("{}")
	}
	return raw
}

func (s *Server) syncPendingVerificationTriage(ctx context.Context) {
	runs, err := s.store.VerificationRunsPendingTriage(ctx, 20)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("verification pending triage", "error", err)
		}
		return
	}
	for _, run := range runs {
		if ctx.Err() != nil {
			return
		}
		runCtx, stop := context.WithTimeout(ctx, 60*time.Second)
		s.syncVerificationTriage(runCtx, run)
		stop()
	}
}

func (s *Server) syncVerificationTriage(ctx context.Context, run store.VerificationRun) {
	task, err := s.store.Task(ctx, run.WorkspaceID, run.TriageTaskID)
	if err != nil {
		return
	}
	projection, err := s.syncRelayRun(ctx, run.WorkspaceID, task.RelayRunID)
	if err != nil || !terminal(projection.Run.Status) {
		return
	}
	status := "completed"
	report := projection.Content
	if projection.Run.Status != relay.RunSucceeded {
		status = "failed"
		if projection.Error != nil {
			report = *projection.Error
		}
	}
	if files, err := s.verificationArtifacts(ctx, run.WorkspaceID, projection); err == nil {
		if raw, ok := files["triage_report.json"]; ok && json.Valid(raw) {
			_ = s.store.LinkVerificationRunTriage(ctx, run.WorkspaceID, run.ID, status, run.TriageTaskID, run.TriageSessionID, report)
			_ = s.store.UpdateVerificationRunTriageJSON(ctx, run.WorkspaceID, run.ID, raw)
			return
		}
	}
	_ = s.store.LinkVerificationRunTriage(ctx, run.WorkspaceID, run.ID, status, run.TriageTaskID, run.TriageSessionID, report)
}

// scheduleVerificationRuns triggers due cron suites. Each cron minute is
// claimed once per suite, so several Steer instances cannot double-fire.
func (s *Server) scheduleVerificationRuns(ctx context.Context) {
	suites, err := s.store.ScheduledVerificationSuites(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("verification schedule", "error", err)
		}
		return
	}
	now := time.Now().UTC()
	slot := now.Format("2006-01-02T15:04")
	for _, suite := range suites {
		if ctx.Err() != nil {
			return
		}
		if suite.Status == "running" || suite.Status == "frozen" {
			continue
		}
		spec, err := parseVerificationCron(suite.ScheduleCron)
		if err != nil || !spec.matches(now) {
			continue
		}
		claimed, err := s.store.ClaimVerificationSuiteCronSlot(ctx, suite.WorkspaceID, suite.ID, slot)
		if err != nil || !claimed {
			continue
		}
		runCtx, stop := context.WithTimeout(ctx, 60*time.Second)
		_, run, err := s.startVerificationRun(runCtx, suite.WorkspaceID, suite.ID, nil, "schedule", "cron")
		stop()
		if err != nil {
			slog.Warn("verification scheduled run", "suite_id", suite.ID, "error", err)
			continue
		}
		slog.Info("verification scheduled run started", "suite_id", suite.ID, "run_id", run.ID, "status", run.Status)
	}
}
