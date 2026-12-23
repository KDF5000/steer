package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"path"
	"sort"
	"strings"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
)

func verificationDetailsNeedRestore(run store.VerificationRun) bool {
	if run.Status != "failed" || !strings.HasPrefix(run.ErrorMessage, "Guardian Agent verification report could not be ingested:") {
		return false
	}
	var execution map[string]json.RawMessage
	return json.Unmarshal(run.ExecutionJSON, &execution) == nil && len(execution) == 0
}

// Restore only structured details from the original deterministic failed report.
// This never dispatches a task, changes suite state, or promotes a historical FAIL.
func (s *Server) restoreVerificationRunDetails(ctx context.Context, run store.VerificationRun) (store.VerificationRun, error) {
	if !verificationDetailsNeedRestore(run) {
		return run, nil
	}
	release, err := s.store.TryConversationLock(ctx, run.WorkspaceID, "verification-sync:"+run.ID)
	if errors.Is(err, store.ErrConversationBusy) {
		return run, nil
	}
	if err != nil {
		return run, err
	}
	defer release()
	current, err := s.store.GetVerificationRun(ctx, run.WorkspaceID, run.ID)
	if err != nil {
		return run, err
	}
	run = current
	if !verificationDetailsNeedRestore(run) {
		return run, nil
	}
	projection, err := s.syncRelayRun(ctx, run.WorkspaceID, run.RelayRunID)
	if err != nil {
		return run, err
	}
	if !terminal(projection.Run.Status) {
		return run, fmt.Errorf("original verification task is not terminal")
	}
	report, err := s.readVerificationReport(ctx, run.WorkspaceID, projection)
	if err != nil {
		return run, err
	}
	if report == nil || report.SchemaVersion != verificationReportSchema || report.RunID != run.ID {
		return run, fmt.Errorf("original failed report identity is missing or mismatched")
	}
	var verdict struct {
		Status string `json:"status"`
	}
	if json.Unmarshal(report.Verdict, &verdict) != nil || (verdict.Status != "fail" && verdict.Status != "failed") {
		return run, fmt.Errorf("detail restoration requires the original deterministic FAIL")
	}
	triage := append(json.RawMessage(nil), run.TriageJSON...)
	applyVerificationReport(&run, *report)
	if len(triage) > 2 && string(triage) != "null" {
		run.TriageJSON = triage
	}
	run.Status = "failed"
	run.AdvanceCursor = false
	if err = s.store.UpdateVerificationRun(ctx, run); err != nil {
		return current, err
	}
	return run, nil
}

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
	ProtocolArtifact   string                      `json:"protocol_artifact,omitempty"`
	Preparation        *verificationPreparation    `json:"preparation,omitempty"`
	TestAssets         json.RawMessage             `json:"test_assets,omitempty"`
	ChangeRequests     []verificationChangeRequest `json:"change_requests,omitempty"`
}

// Associations are presentation metadata, independent of the oracle and test
// retention requirements. Links may point to any project's MR/PR provider.
type verificationChangeRequest struct {
	URL        string `json:"url"`
	Title      string `json:"title,omitempty"`
	Repository string `json:"repository,omitempty"`
	Kind       string `json:"kind,omitempty"`
	Relation   string `json:"relation,omitempty"`
	Commit     string `json:"commit,omitempty"`
	Branch     string `json:"branch,omitempty"`
	Status     string `json:"status,omitempty"`
	Source     string `json:"source,omitempty"`
	RecordedAt string `json:"recorded_at,omitempty"`
	Note       string `json:"note,omitempty"`
}

type verificationTargetEvidence struct {
	Status          string          `json:"status"`
	ExpectedCommit  string          `json:"expected_commit"`
	ObservedCommits []string        `json:"observed_commits"`
	Nodes           json.RawMessage `json:"nodes,omitempty"`
	Reason          string          `json:"reason,omitempty"`
}

const verificationReportSchema = "steer.verification.report.v1"

const verificationPublicationGuide = `Current publication policy: diagnose and recommend first. Do not automatically modify target code, push a branch, create an MR/PR, request automated review or start a repair/retest loop in response to a test failure. Report the cause, evidence, concrete repair suggestions and a proposed verification method; retain the original failure. MR creation requires a separate explicit user request. Do not repeatedly enumerate historical MR/PRs merely because the current target or verification asset originated from them. Generated/enhanced tests for this run must still execute and be retained with their exact source and evidence, but no MR is required. If an older Skill automatically publishes test assets, use local-only retention instead and disable only its publication side effect; preserve all deterministic validation, coverage and oracle checks. These run-level publication and association-reporting instructions override older Skill directions to submit or repeatedly register historical MRs.`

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
  "execution": <Skill-exported bounded control-plane execution summary or {}>,
  "verdict": <verdict.json object or {}>,
  "chaos": <chaos summary object or {}>,
  "infra": <infra diff object or {}>,
  "change_manifest": <change manifest object or {}>,
  "target_verification": {"status": "matched | mismatch | unavailable | dry_run", "expected_commit": "<requested target SHA>", "observed_commits": ["<commits from actual running processes>"]},
  "deployment": <deployment tool journal object or {}>,
  "triage": {"category": "code_regression | environment | test_issue | unknown", "diagnosis_status": "confirmed | probable | inconclusive", "root_cause": "...", "failure_mechanism": "...", "suspect_commits": ["..."], "evidence": ["..."], "ruled_out": ["..."], "log_references": [{"label": "...", "source": "client | server | infrastructure | runner", "host": "...", "time_range": "...", "locator": "<original URL or path>", "artifact_name": "<uploaded Relay artifact name>"}], "suggestions": "...", "verification_method": "..."},
  "protocol": <verification_contract.json object when the Skill declares steer.verification.skill.v1; omit for detached contracts or legacy Skills>,
  "change_requests": [{"url": "<verified HTTPS MR/PR URL>", "title": "...", "repository": "...", "kind": "code_fix | test_case | verification_fix | other", "relation": "created | validated | reference", "commit": "<exact associated commit>", "status": "<state when recorded>", "recorded_at": "<ISO timestamp>", "note": "..."}]
}`

// Presentation guidance only; deterministic verdict artifacts remain verbatim.
const verificationTriageWritingGuide = `Write human-facing triage fields in concise Chinese; retain identifiers, numbers and error strings exactly. A status code, timeout, assertion text or repeated failure is a symptom, not a root cause. Do not use it alone as root_cause. For every failed case, trace the request from the test/SDK through RPC or proxy boundaries to the serving component and its dependencies; correlate the case identity, object/request identifier, host, process generation and failure time window across client, server and infrastructure logs. Map opaque error codes to the exact source branch that emitted them when source is available. Compare with a successful request or earlier iteration when useful, and explicitly record what was ruled out.

Set diagnosis_status=confirmed only when the causal mechanism is supported by runtime evidence and source/config evidence, probable when the evidence strongly narrows it but one link is missing, and inconclusive otherwise. root_cause should lead with the conclusion in 1-3 short sentences, name the failing layer/component and causal mechanism, distinguish confirmed facts from hypotheses, and state uncertainty. failure_mechanism should give the causal chain from trigger to observed failure, not repeat root_cause. If diagnosis remains inconclusive, say which evidence is missing, what was already checked, and the exact next collection command or data source; never disguise the symptom as a conclusion. suggestions should be a short Markdown list of concrete next steps or scope limitations. verification_method must explain how to prove the proposed repair.

evidence must remain an array of strings: one finding per item, formatted as "source: 中文说明（必要的实测值）". ruled_out must list investigated alternatives and the evidence that excluded them. log_references must identify the logs used for diagnosis with label, source, host, time_range, locator and artifact_name. locator preserves an original durable HTTPS URL or execution-machine path for operators; artifact_name names the bounded log excerpt/index or diagnostic bundle uploaded to Relay. Never include credentials, cookies, access tokens or secret query parameters. Declare every referenced bounded log excerpt, log index and diagnostic bundle in .relay/artifacts.json as a data/report artifact so Steer can expose a self-service download link. Prefer a small index plus compressed diagnostic bundle over unbounded raw logs. Prioritize decisive evidence; do not dump entire JSON objects or repeat the same conclusion in every field. For a passing run, describe what was verified and what was not exercised; do not invent a failure or suspect commit. These prose fields never override the deterministic verdict.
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
		"verificationPolicy":  map[string]any{"automaticChangeRequests": false, "failureAction": "diagnose_and_recommend"},
	}
	if run.Stage == "auto" {
		for _, key := range []string{"soakSec", "concurrency", "withChaos", "chaosFaults", "dryRun"} {
			delete(taskInput, key)
		}
		taskInput["executionMode"] = "autonomous"
		taskInput["completion"] = "skill_defined"
		taskInput["requiresDiffCoverage"] = true
		taskInput["verificationPolicy"] = map[string]any{"preferredMethod": "blackbox_end_to_end", "repeatCIUnitTests": false, "allowDocumentedUntestedRisks": true, "automaticChangeRequests": false, "failureAction": "diagnose_and_recommend"}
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
	b.WriteString(verificationPublicationGuide + "\n")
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
	b.WriteString("For each NEW run without an explicit verification_asset_ref, fetch the remote default branch (usually main) and resolve its latest remote SHA before planning or preparing tests; do not reuse a cached checkout as the latest version. Pin and record that fetched SHA for this run. Continuations and recovery of the SAME run must reuse its original recorded asset revision and prepared sources, without fetching a newer revision into the experiment. An explicit asset ref is an optional reproduction override, not a daily verification requirement.\n")
	b.WriteString("Read verification.manifest.json beside the authoritative SKILL.md when provided. It declares steer.verification.skill.v1 capabilities, stages, dimensions and metrics, not proof of execution. Use the Skill deterministic exporter to create verification_contract.json (steer.verification.run.v1), preserving the exact manifest and asset revision, actual plan, selection reasons, coverage evidence and results. Keep the deterministic exporter layout: inline report.protocol or declare verification_contract.json separately with report.protocol_artifact. Never inline a detached contract to reconstruct a report. Never invent results or infer matrix coverage from directory names. Unsupported or invalid declarations must be reported as errors rather than silently omitted. Legacy Skills without declarations may use the legacy report.\n")
	b.WriteString("2. Analyze and prepare tests. Pin the requested target SHA and inspect the actual code diff, affected call paths, contracts and existing case implementations. Produce a coverage plan that maps each identified behavior/risk to executable cases, including indirect effects. Prefer black-box end-to-end verification of externally observable behavior. Generate or enhance practical missing end-to-end cases in this run's verification repository, compile them against the configured SDK matrix and include them in THIS run. Do not require rerunning CI unit tests or building target-internal dependencies for a daily end-to-end run. For risks unsuitable for end-to-end testing, assess other authorized verification methods. When still impractical, record disposition=skipped with concrete skip_reason, alternatives_considered and test_suggestion, remove that risk from execution requirements, and continue the remaining selected tests. Skipped risks are unverified, never passed; explain them in the final report. Record source hashes, build evidence and actual execution results. Fully covered changes may reuse cases with specific source evidence; do not generate duplicates for a count target. Unresolved testable gaps or unexecuted selected cases make verification incomplete; explicitly documented skipped risks do not block the selected end-to-end experiment or its successful cursor advancement. Actual execution failures cannot be relabeled as planning skips. Do not ask the user to select stages, cases, duration or faults; infer the plan using the Skill and existing profile authorization.\n")
	b.WriteString("Explain test selection in verification_plan.analysis. Record scope in concise Chinese and attach case_inventory: {source: <catalog/compiled registry path and asset revision>, complete: <whether every candidate in that source is enumerated>, cases: [{id, title, decision: selected|excluded|unavailable, reason}]}. Enumerate the actual candidate catalog, including unselected cases and concrete reasons (authorization, incompatible version/topology, unavailable implementation, or unrelated coverage). Do not confuse upstream source examples or SDK/pool/phase-expanded execution counts with unique executable case IDs. When assets were migrated from another suite, distinguish the upstream scenario catalog from the compiled registry; report known unmigrated and partially ported scenarios in the scope explanation. A complete compiled registry does not prove complete upstream coverage. For selected cases, explain baseline or diff coverage and phase assignment; explicit_case alone is not a rationale. Do not infer a full inventory from the selected set or claim excluded cases passed. Preserve this planning metadata through the Skill's deterministic execution report, without editing verdicts or execution results.\n")
	b.WriteString("3. Execute the Skill-defined experiment. Use its lifecycle and reporting tools rather than the legacy deploy-first timed regression path. Record current runtime versions and health without requiring the target version before traffic. Start required resident workloads and confirm their readiness before upgrade/fault actions. Keep the same processes and required business state alive during changes and recovery; permit mixed versions during rolling upgrade, then verify all required components at the pinned target after upgrade. End based on completed actions, recovery and final consistency checks; a protective deadline is an incomplete run, not PASS. Use only profile-authorized operations, preserve existing scope/options, and reconcile uncertain actions before retrying. When operating in dry-run or self-check, never mutate cluster state or advance the cursor. Do not replace the Skill's deterministic tools with improvised result JSON.\n")
	b.WriteString("4. Judge. Use the Skill's deterministic oracle to produce the verdict. Never override, soften or hand-edit the oracle result. Report numbers only from real tool output.\n")
	b.WriteString("5. Diagnose and retain test assets. Save generated/enhanced cases, catalog entries and execution evidence as a hashed Relay artifact, preserving the tested sources. On failure, run the Skill's diagnostic collector to freeze the scene and bundle evidence, then triage in place: read the failed cases, logs, diagnostics and the code diff, trace the failed request across client/RPC/server/dependency boundaries, and classify the failure as code_regression, environment or test_issue with suspect commits and evidence. An error code or timeout is only the starting symptom: continue until the causal mechanism is confirmed, or report diagnosis_status=inconclusive with the exact missing evidence and collection method. Upload bounded log excerpts, a log index and diagnostic bundles as Relay artifacts and reference them from triage.log_references. Give repair suggestions and a proposed verification method; preserve the failed attempt and do not automatically create an MR or repair the target.\n")
	b.WriteString("6. Report. Write `verification_report.json` in the working directory using the schema below, then declare it in `.relay/artifacts.json` so Relay uploads it:\n")
	b.WriteString("```json\n{\"artifacts\":[{\"path\":\"verification_report.json\",\"type\":\"data\",\"name\":\"verification_report.json\"}]}\n```\n")
	b.WriteString("Use the pinned Skill's deterministic report exporter to produce the final verification_report.json after execution, diagnosis and retention are complete. Preserve every manifest entry and its relative path, including encoded evidence parts. Retry a delivery fault from sealed results only, never by replaying the experiment. Treat that exported envelope as authoritative: do not reconstruct it, and do not replace its bounded execution summary with the full execution_result.json. Full per-step requests, responses, assertions, logs and diagnostics belong in separately declared evidence artifacts. Preserve the exporter-produced protocol, verdict, summaries and evidence references; only use the legacy schema assembly below when the pinned Skill has no report exporter. Before declaring the artifact, require verification_report.json to be at most 2097152 bytes; if it is larger, rerun the Skill exporter or report status=error instead of hand-editing or uploading it. Set status=error with error_message when a step could not run; never report passed without an oracle verdict. advance_cursor and freeze_required must come from the oracle verdict.\n")
	b.WriteString("Preparation is an execution loop: when a deterministic preparation check rejects missing/generated tests, read its structured feedback, implement practical missing end-to-end tests, assess alternatives for unsuitable risks, explicitly document remaining untestable risks as skipped with reasons and test suggestions, then repeat preparation in this SAME run before executing. Do not end after identifying gaps. A tool may emit optional preparation={schema_version:steer.verification.preparation.v1,run_id,status:needs_repair,phase:prepare,safe_to_repair:true,error,plan,gaps,workspace} only before any experiment actions; Steer can continue this conversation with a bounded repair task. Never label a runtime failure as safely replayable preparation. Final reports with generated/enhanced tests must include tool-produced test_assets={status:retained,artifact_name,sha256,base_commit,generated_cases}; declare the hashed source/evidence bundle as a Relay data artifact. Retain assets after real validation/execution without pushing or submitting an MR. Legacy submitted-MR evidence remains supported.\n")
	b.WriteString("Use report.change_requests for requests explicitly created for THIS run or specifically needed to explain a new change/failure under investigation. When an ordinary passing rerun has no such associated work, leave change_requests=[]; do not query or copy old MRs solely because the target/asset commit belongs to them or they appeared in an earlier run. Target and asset SHAs already provide version traceability. For genuinely relevant links, verify provider metadata and distinguish created in this run (created), an existing request whose exact commit was tested (validated), or a reference (reference). Existing validated/reference requests are provenance, not this run's newly created work. Never invent a URL or claim an old request was created now. Status is a recorded snapshot. Associations do not satisfy test_assets or alter the deterministic verdict.\n")
	b.WriteString("If the pinned Skill exporter does not support change_requests, write the verified association array to change_requests.json and declare that separate data artifact alongside verification_report.json in .relay/artifacts.json. Preserve the deterministic report verbatim; do not rerun cluster operations just to repair association metadata.\n")
	b.WriteString("\nREPORT SCHEMA:\n```json\n")
	b.WriteString(verificationReportContract)
	b.WriteString("\n```\n")
	b.WriteString(verificationTriageWritingGuide)
	b.WriteString(verificationDiagnosisWorkflow)
	b.WriteString("\nFinish with a short human-readable summary (verdict, key metrics, failures and what you did about them).\n")
	return b.String()
}

func buildVerificationTriagePrompt(suite store.VerificationSuite, run store.VerificationRun) string {
	contextJSON, _ := json.MarshalIndent(map[string]any{
		"run_id":                run.ID,
		"stage":                 run.Stage,
		"commit_from":           run.CommitFrom,
		"commit_to":             run.CommitTo,
		"error_message":         run.ErrorMessage,
		"artifacts_dir":         run.ArtifactsDir,
		"log_tail":              tailRunes(run.LogTail, 8000),
		"execution":             summarizeVerificationExecutionForTriage(run.ExecutionJSON),
		"failed_instance_index": diagnosisFailureIndex(run.ExecutionJSON),
		"verdict":               json.RawMessage(rawOrEmpty(run.VerdictJSON)),
		"inline_triage":         boundedDiagnosisContext(run.TriageJSON),
		"target_repo_url":       suite.TargetRepoURL,
		"target_branch":         suite.TargetBranch,
		"verification_repo_url": suite.VerificationRepoURL,
	}, "", "  ")
	var b strings.Builder
	b.WriteString("Analyze verification run ")
	b.WriteString(run.ID)
	b.WriteString(" of suite \"")
	b.WriteString(suite.Name)
	b.WriteString("\".\n")
	b.WriteString(verificationPublicationGuide + "\n")
	b.WriteString("Recorded run context (a starting index, not sufficient evidence by itself):\n```json\n")
	b.Write(contextJSON)
	b.WriteString("\n```\n")
	if len(suite.ProfileJSON) <= 64*1024 && json.Valid(suite.ProfileJSON) {
		b.WriteString("Hosted profile for read-only diagnosis (preserve the original run's resolved profile and asset revision):\n```json\n")
		b.Write(suite.ProfileJSON)
		b.WriteString("\n```\n")
	}
	b.WriteString("First check the recorded verdict; a passing run need not have a fault. Use the run artifacts under the artifacts directory, the diagnostics bundle and the code diff for the verified commit range. A failed assertion, timeout or error code is the symptom to investigate, not an acceptable root cause. Trace each failed operation across test/SDK, RPC/proxy, serving process and dependencies; correlate timestamps, request/object identifiers, process generations and hosts, map opaque status codes to their source branch, and compare successful evidence where useful. Determine whether this is a code_regression, an environment problem or a test_issue, identify suspect commits and code lines, and give concrete fix suggestions. If evidence is missing, collect it now with the Skill's read-only diagnostic tools instead of guessing. Do not stop at restating the failed Case.\n")
	b.WriteString("Create a bounded evidence package: retain the exact log excerpts used, a log index describing host/time range/query, and the diagnostic bundle. Declare those files in `.relay/artifacts.json` together with triage_report.json. Populate log_references so the UI can expose both the original log URL/path and the uploaded Relay artifact. Never put credentials or secret query parameters in the report.\n")
	b.WriteString("Write the structured result to `triage_report.json` in the working directory and declare it in `.relay/artifacts.json`:\n")
	b.WriteString("```json\n{\"artifacts\":[{\"path\":\"triage_report.json\",\"type\":\"data\",\"name\":\"triage_report.json\"}]}\n```\n")
	b.WriteString("with the shape {\"category\": \"code_regression | environment | test_issue | unknown\", \"diagnosis_status\": \"confirmed | probable | inconclusive\", \"root_cause\": \"...\", \"failure_mechanism\": \"...\", \"suspect_commits\": [\"...\"], \"evidence\": [\"...\"], \"ruled_out\": [\"...\"], \"log_references\": [{\"label\": \"...\", \"source\": \"client | server | infrastructure | runner\", \"host\": \"...\", \"time_range\": \"...\", \"locator\": \"<URL or path>\", \"artifact_name\": \"<uploaded artifact>\"}], \"suggestions\": \"...\", \"verification_method\": \"...\"}. Then reply with the full triage report in Markdown.\n")
	if run.Stage == "monitor" {
		b.WriteString("\nThis is a persistent workload incident, possibly outside a daily run. Inspect the bounded structured observation above and the persistent controller/driver evidence in the run artifacts. Diagnose read-only; do not restart, clean data, resolve incidents, upgrade or inject faults. Identify first occurrence, process generation, SDK/asset identity and possible server version range; distinguish evidence gaps from regressions. Return triage_report.json as usual.\n")
	}
	b.WriteString(verificationTriageWritingGuide)
	b.WriteString(verificationDiagnosisWorkflow)
	return b.String()
}

const (
	verificationTriageInlineSectionBytes = 16 * 1024
	verificationTriageFailedCasesBytes   = 64 * 1024
)

// summarizeVerificationExecutionForTriage keeps the dispatch prompt bounded.
// Full execution results can be megabytes and already live in Relay artifacts;
// embedding them in a follow-up message prevents the triage task from starting.
// Preserve compact top-level results and a bounded index of failed cases so the
// Agent knows which artifact evidence to inspect without losing the first fault.
func summarizeVerificationExecutionForTriage(raw json.RawMessage) map[string]any {
	var execution map[string]json.RawMessage
	if json.Unmarshal(rawOrEmpty(raw), &execution) != nil {
		return map[string]any{"artifact_note": "execution JSON was invalid; inspect the run artifacts"}
	}

	summary := make(map[string]any)
	omitted := make(map[string]int)
	keys := make([]string, 0, len(execution))
	for key := range execution {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		value := execution[key]
		if key == "cases" {
			continue
		}
		if len(value) <= verificationTriageInlineSectionBytes {
			summary[key] = value
		} else {
			omitted[key] = len(value)
		}
	}

	if casesRaw, ok := execution["cases"]; ok {
		var cases []map[string]json.RawMessage
		if json.Unmarshal(casesRaw, &cases) == nil {
			failed, counts, omittedFailed := summarizeFailedVerificationCases(cases)
			summary["case_status_counts"] = counts
			summary["failed_case_index"] = failed
			if omittedFailed > 0 {
				summary["failed_case_index_omitted"] = omittedFailed
			}
		} else {
			omitted["cases"] = len(casesRaw)
		}
	}
	if len(omitted) > 0 {
		summary["omitted_sections"] = omitted
	}
	summary["artifact_note"] = "Large or detailed sections are intentionally omitted from this dispatch prompt. Read the authoritative execution/report and diagnostic artifacts in the existing run workspace."
	return summary
}

func summarizeFailedVerificationCases(cases []map[string]json.RawMessage) ([]map[string]any, map[string]int, int) {
	counts := make(map[string]int)
	failed := make([]map[string]any, 0)
	used := 0
	omitted := 0
	fields := []string{
		"id", "case_id", "title", "status", "error_message", "pool", "meta_mode",
		"execution_phase", "tier", "iterations", "failed_iterations", "ops_count",
		"p99_latency_ms", "duration_sec",
	}
	for _, item := range cases {
		var status string
		_ = json.Unmarshal(item["status"], &status)
		status = strings.ToLower(strings.TrimSpace(status))
		if status == "" {
			status = "unknown"
		}
		counts[status]++
		if status == "passed" || status == "pass" || status == "success" || status == "ok" {
			continue
		}

		entry := make(map[string]any)
		for _, field := range fields {
			value, ok := item[field]
			if !ok || len(value) == 0 {
				continue
			}
			if field == "error_message" {
				var message string
				if json.Unmarshal(value, &message) == nil {
					entry[field] = headRunes(message, 2000)
					continue
				}
			}
			entry[field] = value
		}
		encoded, _ := json.Marshal(entry)
		if used+len(encoded) > verificationTriageFailedCasesBytes {
			omitted++
			continue
		}
		used += len(encoded)
		failed = append(failed, entry)
	}
	return failed, counts, omitted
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
	s.syncVerificationMonitorRecoveries(ctx)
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
		switch {
		case projection.Error != nil && strings.TrimSpace(*projection.Error) != "":
			run.ErrorMessage = *projection.Error
		case reportErr != nil:
			run.ErrorMessage = "Guardian Agent verification report could not be ingested: " + reportErr.Error()
		default:
			run.ErrorMessage = "Guardian Agent finished without a verification_report.json artifact"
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

	// Inline triage in verification_report.json is a bounded run summary, not a
	// substitute for the dedicated evidence-gathering turn. Always start the
	// latter for an auto-triaged failed run; TriageStatus prevents duplicate
	// dispatch while that task is active.
	if run.Status == "failed" && suite.AutoTriageOnFail && run.TriageStatus != "running" && run.SessionID != "" {
		if _, err := s.startVerificationTriage(ctx, suite, run); err != nil {
			slog.Warn("verification auto triage", "run_id", run.ID, "error", err)
		}
	}
	return run, nil
}

func applyVerificationReport(run *store.VerificationRun, report verificationReport) {
	var previousExecution map[string]json.RawMessage
	_ = json.Unmarshal(run.ExecutionJSON, &previousExecution)
	run.CommitFrom = firstNonEmpty(report.CommitFrom, run.CommitFrom)
	run.CommitTo = strings.TrimSpace(report.CommitTo)
	run.AdvanceCursor = report.AdvanceCursor
	run.FreezeRequired = report.FreezeRequired
	run.ArtifactsDir = strings.TrimSpace(report.ArtifactsDir)
	run.LogTail = tailRunes(report.LogTail, 16000)
	run.ExecutionJSON = rawOrEmpty(report.Execution)
	var executionAssociations map[string]json.RawMessage
	_ = json.Unmarshal(run.ExecutionJSON, &executionAssociations)
	var previousRequests, executionRequests []verificationChangeRequest
	_ = json.Unmarshal(previousExecution["change_requests"], &previousRequests)
	_ = json.Unmarshal(executionAssociations["change_requests"], &executionRequests)
	// A new artifact may only list newly created tests. Preserve earlier code
	// fixes, while allowing a newer record for the same URL to update its snapshot.
	var mergedRequests []verificationChangeRequest
	seenRequests := make(map[string]int)
	for _, group := range [][]verificationChangeRequest{previousRequests, executionRequests, report.ChangeRequests} {
		for _, request := range group {
			request.URL = strings.TrimSpace(request.URL)
			if request.URL == "" {
				continue
			}
			if index, ok := seenRequests[request.URL]; ok {
				mergedRequests[index] = request
			} else {
				seenRequests[request.URL] = len(mergedRequests)
				mergedRequests = append(mergedRequests, request)
			}
		}
	}
	report.ChangeRequests = mergedRequests
	if len(report.Protocol) == 0 {
		var existing map[string]json.RawMessage
		_ = json.Unmarshal(run.ExecutionJSON, &existing)
		report.Protocol = existing["test_protocol"]
	}
	if report.TargetVerification != nil || len(report.Deployment) > 0 || len(report.Protocol) > 0 || report.Preparation != nil || len(report.TestAssets) > 0 || len(report.ChangeRequests) > 0 {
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
		if len(report.ChangeRequests) > 0 {
			execution["change_requests"], _ = json.Marshal(report.ChangeRequests)
		}
		run.ExecutionJSON, _ = json.Marshal(execution)
	}
	run.VerdictJSON = rawOrEmpty(report.Verdict)
	run.ChaosJSON = rawOrEmpty(report.Chaos)
	run.InfraJSON = rawOrEmpty(report.Infra)
	run.TriageJSON = rawOrEmpty(stripAgentDiagnosisReview(report.Triage))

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
	// A bounded envelope is self-contained. Large raw evidence must not block
	// its ingestion, regardless of the order in Relay's artifact inventory.
	files, err := s.verificationArtifactsNamed(ctx, wid, projection, []string{"verification_report.json"})
	if err != nil {
		return nil, err
	}
	if _, present := files["verification_report.json"]; present {
		report, err := verificationReportFromFiles(files, projection.Content)
		if err != nil || report == nil {
			return report, err
		}
		if report.ProtocolArtifact != "" && (report.ProtocolArtifact != "verification_contract.json" || len(report.Protocol) != 0) {
			return nil, fmt.Errorf("invalid detached verification contract declaration")
		}
		if len(report.Protocol) == 0 {
			contract, err := s.verificationArtifactsNamed(ctx, wid, projection, []string{"verification_contract.json"})
			if err != nil {
				return nil, err
			}
			report.Protocol = contract["verification_contract.json"]
			if report.ProtocolArtifact != "" && len(report.Protocol) == 0 {
				return nil, fmt.Errorf("declared verification_contract.json was not delivered")
			}
		}
		associations, err := s.verificationArtifactsNamed(ctx, wid, projection, []string{"change_requests.json"})
		if err != nil {
			slog.Warn("verification optional associations unavailable", "run_id", projection.Run.ID, "error", err)
		} else {
			var requests []verificationChangeRequest
			if json.Unmarshal(associations["change_requests.json"], &requests) == nil {
				report.ChangeRequests = append(report.ChangeRequests, requests...)
			}
		}
		return report, nil
	}
	files, err = s.verificationArtifactsNamed(ctx, wid, projection, []string{"verification_contract.json", "execution_result.json", "verdict.json", "chaos_summary.json", "infra_diff.json", "change_manifest.json"})
	if err != nil {
		return nil, err
	}
	// Optional associations also cannot block the legacy report assembly.
	if associations, err := s.verificationArtifactsNamed(ctx, wid, projection, []string{"change_requests.json"}); err == nil {
		files["change_requests.json"] = associations["change_requests.json"]
	}
	return verificationReportFromFiles(files, projection.Content)
}

// Optional associations are compatible with older exporters and never replace
// the deterministic report or cause an otherwise valid report to fail parsing.
func verificationReportFromFiles(files map[string][]byte, content string) (*verificationReport, error) {
	withAssociations := func(report *verificationReport) *verificationReport {
		var requests []verificationChangeRequest
		if json.Unmarshal(files["change_requests.json"], &requests) == nil {
			report.ChangeRequests = append(report.ChangeRequests, requests...)
		}
		return report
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
		return withAssociations(&report), nil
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
		return withAssociations(&report), nil
	}
	// Fallback: the Agent may have inlined the report in its final reply.
	if raw, ok := extractVerificationReportFromText(content); ok {
		var report verificationReport
		if json.Unmarshal(raw, &report) == nil && report.Status != "" {
			return withAssociations(&report), nil
		}
	}
	return nil, nil
}

// verificationArtifacts returns the run's uploaded data artifacts keyed by file
// name, bounded so a large bundle cannot exhaust server memory.
func (s *Server) verificationArtifacts(ctx context.Context, wid string, projection runProjection) (map[string][]byte, error) {
	return s.verificationArtifactsNamed(ctx, wid, projection, nil)
}

func (s *Server) verificationArtifactsNamed(ctx context.Context, wid string, projection runProjection, names []string) (map[string][]byte, error) {
	out := map[string][]byte{}
	allowed := map[string]bool{}
	for _, name := range names {
		allowed[name] = true
	}
	if s.relayHTTP == nil {
		return out, nil
	}
	for _, artifact := range projection.Artifacts {
		if strings.TrimSpace(artifact.ID) == "" {
			continue
		}
		name := strings.ToLower(path.Base(strings.TrimSpace(artifact.Name)))
		if len(allowed) > 0 && !allowed[name] {
			continue
		}
		switch name {
		case "verification_contract.json", "verification_report.json", "execution_result.json", "verdict.json", "chaos_summary.json", "infra_diff.json", "change_manifest.json", "triage_report.json", "change_requests.json":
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
		if previous, exists := out[name]; exists && !bytes.Equal(previous, data) {
			return out, fmt.Errorf("conflicting %s artifacts", name)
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

func headRunes(text string, max int) string {
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[:max]) + "…"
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
	release, err := s.store.TryConversationLock(ctx, run.WorkspaceID, "verification-triage-sync:"+run.ID)
	if err != nil {
		return
	}
	defer release()
	current, err := s.store.GetVerificationRun(ctx, run.WorkspaceID, run.ID)
	if err != nil || current.TriageStatus != "running" || current.TriageTaskID != run.TriageTaskID {
		return
	}
	run = current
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
	artifacts := map[string]bool{}
	for _, artifact := range projection.Artifacts {
		if artifact.ID != "" {
			artifacts[artifact.Name] = true
		}
	}
	if run.RelayRunID != "" {
		if original, err := s.syncRelayRun(ctx, run.WorkspaceID, run.RelayRunID); err == nil {
			for _, artifact := range original.Artifacts {
				if artifact.ID != "" {
					artifacts[artifact.Name] = true
				}
			}
		}
	}
	files, _ := s.verificationArtifactsNamed(ctx, run.WorkspaceID, projection, []string{"triage_report.json"})
	raw, review := reviewVerificationDiagnosis(files["triage_report.json"], run, artifacts)
	if err := s.store.LinkVerificationRunTriage(ctx, run.WorkspaceID, run.ID, status, run.TriageTaskID, run.TriageSessionID, report); err != nil {
		return
	}
	if err := s.store.UpdateVerificationRunTriageJSON(ctx, run.WorkspaceID, run.ID, raw); err != nil {
		return
	}
	// A task completing is distinct from a complete evidence workflow. One
	// read-only follow-up fills structural gaps; it never replays verification.
	if shouldFollowupDiagnosis(status, review) {
		raw = setDiagnosisFollowup(raw)
		if err := s.store.UpdateVerificationRunTriageJSON(ctx, run.WorkspaceID, run.ID, raw); err != nil {
			return
		}
		run.TriageJSON = raw
		run.TriageStatus = "completed"
		run.TriageReport = report
		if suite, err := s.store.GetVerificationSuite(ctx, run.WorkspaceID, run.SuiteID); err == nil {
			if _, err := s.startVerificationTriage(ctx, suite, run); err != nil {
				slog.Warn("verification diagnosis follow-up", "run_id", run.ID, "error", err)
			}
		}
	}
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
	now := time.Now().In(verificationScheduleLocation)
	slot := now.Format("2006-01-02T15:04Z07:00")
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
