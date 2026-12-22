package api

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/KDF5000/steer/server/internal/store"
)

const verificationDiagnosisWorkflow = `DIAGNOSIS WORKFLOW v1 (read-only; independent of the deterministic test verdict):
1. locate_failure: enumerate every failed execution instance using its exact id (SDK/pool/phase included). Separate the first causal error from downstream failures and artifact delivery errors. Record object/request IDs, execution host, runtime/source revision and failure time window. For a run-level failure without failed case rows use case_ids=["run"]. Group cases only when evidence establishes the same mechanism; list every covered id.
2. collect_evidence: inspect the original report and full evidence files, not only the dispatch summary or log tail. Search the failure time window and request/object identifiers on client, proxies, serving nodes and dependencies. Preserve bounded excerpts and an index with original durable locators. If a generic collector returned partial data, missing files or a tail outside the failure window, perform targeted read-only collection now. Record commands, outcomes and remaining gaps; do not rerun writes, upgrades, faults or tests to obtain evidence.
3. trace_mechanism: read the EXACT deployed SDK/server/runner source and follow the emitting condition and its callees until the relevant state/guard is explained. A log saying elected/started/ready is not proof of serviceability: inspect lease, fencing, routing, forwarding limits and dependency checks where applicable. An error wrapper is not the originating error. Record source_refs as repository@revision:path:line and cite uploaded source/log excerpts. Compare plausible hypotheses and record supported, ruled_out and unresolved findings without assuming any one cause.
4. verify_timing: reconstruct actual request attempts and state transitions from timestamps. Distinguish configured timeout upper bounds, observed elapsed time, retry counts and waiting/backoff; do not sum timeout limits as actual elapsed time. Compare the observed recovery span with the configured/expected failover or recovery window. Each interface owns its budget; do not invent a case deadline. If timing is irrelevant, explicitly mark this step not_applicable with a concrete reason.
5. assess_conclusion: explain trigger -> originating failure -> retry/recovery behavior -> case/oracle consequence. State confirmed facts, alternatives excluded and remaining unknowns separately. confirmed requires both runtime and exact source/config evidence with no unresolved causal gap. probable/inconclusive are valid outcomes when read-only collection is exhausted: specify the missing evidence, collection attempts/outcomes and exact next safe method. Give a scoped repair recommendation and how to verify it; do not repair the target or change the original verdict.

Retain the usual triage fields and add schema_version="steer.verification.triage.v2", run_id=<this run>, investigations=[{case_ids:[<exact execution ids>], steps:[{id:"locate_failure|collect_evidence|trace_mechanism|verify_timing|assess_conclusion", status:"completed|unavailable|not_applicable", observations:["..."], evidence_refs:[<uploaded artifact names>], source_refs:[<repository@revision:path:line>], commands:[<actual read-only commands attempted>], reason:<specific gap or non-applicability reason>}], timeline:[{timestamp:"...", event:"...", artifact_name:"..."}], timing_analysis:[{operation:"...", configured_timeout_ms:0, observed_elapsed_ms:0, attempts:1, conclusion:"..."}]}]. All five steps are required for each investigation. Completed steps need observations and evidence_refs; trace_mechanism also needs source_refs. unavailable needs observations, reason and actual attempted commands; never claim a command was run without executing it. Only verify_timing may be not_applicable. Timed investigations need a sourced timeline and measured timing_analysis. A completed workflow does not mean the root cause is confirmed.

Steer checks report identity, failed-instance coverage, step completeness and uploaded artifact references; these checks establish evidence structure, not the truth of prose. An incomplete report may receive ONE bounded read-only follow-up with explicit gaps. Use the recorded diagnostic_review issues to complete missing work; do not repeat execution or fabricate certainty. Preserve previous evidence and declare referenced artifacts in the follow-up as needed. Before finishing, run the authoritative Skill's final artifact preflight after adding diagnosis evidence. Never write diagnostic_review yourself; Steer supplies that metadata.`

type diagnosisStep struct {
	ID           string   `json:"id"`
	Status       string   `json:"status"`
	Observations []string `json:"observations"`
	EvidenceRefs []string `json:"evidence_refs"`
	SourceRefs   []string `json:"source_refs"`
	Commands     []string `json:"commands"`
	Reason       string   `json:"reason"`
}
type diagnosisInvestigation struct {
	CaseIDs  []string        `json:"case_ids"`
	Steps    []diagnosisStep `json:"steps"`
	Timeline []struct {
		Timestamp    string `json:"timestamp"`
		Event        string `json:"event"`
		ArtifactName string `json:"artifact_name"`
	} `json:"timeline"`
	Timing []struct {
		Operation  string  `json:"operation"`
		Configured float64 `json:"configured_timeout_ms"`
		Observed   float64 `json:"observed_elapsed_ms"`
		Attempts   int     `json:"attempts"`
		Conclusion string  `json:"conclusion"`
	} `json:"timing_analysis"`
}
type diagnosisReview struct {
	Complete      bool     `json:"complete"`
	Issues        []string `json:"issues"`
	FollowupCount int      `json:"followup_count"`
}

func priorDiagnosisReview(raw json.RawMessage) diagnosisReview {
	var value struct {
		Review diagnosisReview `json:"diagnostic_review"`
	}
	_ = json.Unmarshal(raw, &value)
	return value.Review
}
func nonemptyDiagnosisValues(values []string) bool {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return true
		}
	}
	return false
}
func failedDiagnosisIDs(raw json.RawMessage) map[string]bool {
	type result struct {
		ID     string `json:"id"`
		CaseID string `json:"case_id"`
		Status string `json:"status"`
		Failed int    `json:"failed_iterations"`
	}
	var execution struct {
		Cases    []result `json:"cases"`
		Protocol struct {
			Results []result `json:"results"`
		} `json:"test_protocol"`
		RPC struct {
			Results []result `json:"results"`
		} `json:"meta_rpc"`
	}
	_ = json.Unmarshal(raw, &execution)
	rows := append(execution.Cases, execution.Protocol.Results...)
	if len(execution.Protocol.Results) == 0 {
		rows = append(rows, execution.RPC.Results...)
	}
	expected := map[string]bool{}
	for _, row := range rows {
		if row.Status == "failed" || row.Status == "error" || row.Failed > 0 {
			id := row.ID
			if id == "" {
				id = row.CaseID
			}
			if id != "" {
				expected[id] = true
			}
		}
	}
	if len(expected) == 0 {
		expected["run"] = true
	}
	return expected
}
func diagnosisFailureIndex(raw json.RawMessage) map[string]any {
	ids := []string{}
	for id := range failedDiagnosisIDs(raw) {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	total := len(ids)
	if total > 128 {
		ids = ids[:128]
	}
	return map[string]any{"ids": ids, "total": total, "omitted": total - len(ids)}
}

func reviewVerificationDiagnosis(raw json.RawMessage, run store.VerificationRun, artifacts map[string]bool) (json.RawMessage, diagnosisReview) {
	review := diagnosisReview{Issues: []string{}, FollowupCount: priorDiagnosisReview(run.TriageJSON).FollowupCount}
	issue := func(s string) {
		if len(review.Issues) < 40 {
			if len([]rune(s)) > 256 {
				s = string([]rune(s)[:256]) + "…"
			}
			review.Issues = append(review.Issues, s)
		}
	}
	var report struct {
		Schema         string                   `json:"schema_version"`
		RunID          string                   `json:"run_id"`
		Diagnosis      string                   `json:"diagnosis_status"`
		Root           string                   `json:"root_cause"`
		Mechanism      string                   `json:"failure_mechanism"`
		Investigations []diagnosisInvestigation `json:"investigations"`
	}
	var envelope map[string]json.RawMessage
	if json.Unmarshal(raw, &envelope) != nil || envelope == nil || json.Unmarshal(raw, &report) != nil {
		issue("排障报告必须是有效 JSON 对象")
		envelope = map[string]json.RawMessage{"root_cause": json.RawMessage(`"未收到有效的结构化排障报告"`)}
	} else {
		if report.Schema != "steer.verification.triage.v2" {
			issue("缺少 v2 排障流程记录")
		}
		if report.RunID != run.ID {
			issue("排障报告 run_id 与本轮不一致")
			if report.RunID != "" {
				// Never present another run's cause as this run's diagnosis.
				envelope = map[string]json.RawMessage{"root_cause": json.RawMessage(`"排障报告归属不匹配，需重新采集本轮证据"`)}
			}
		}
		if strings.TrimSpace(report.Root) == "" || strings.TrimSpace(report.Mechanism) == "" {
			issue("缺少原因或故障传播链说明")
		}
		if report.Diagnosis != "confirmed" && report.Diagnosis != "probable" && report.Diagnosis != "inconclusive" {
			issue("缺少有效的诊断置信状态")
		}
		expected := failedDiagnosisIDs(run.ExecutionJSON)
		covered := map[string]bool{}
		for index, investigation := range report.Investigations {
			prefix := fmt.Sprintf("调查 %d：", index+1)
			if !nonemptyDiagnosisValues(investigation.CaseIDs) {
				issue(prefix + "缺少失败实例 id")
			}
			for _, id := range investigation.CaseIDs {
				if !expected[id] {
					issue(prefix + "未知失败实例 " + id)
				}
				covered[id] = true
			}
			steps := map[string]diagnosisStep{}
			for _, step := range investigation.Steps {
				if _, exists := steps[step.ID]; exists {
					issue(prefix + "重复步骤 " + step.ID)
				}
				steps[step.ID] = step
			}
			for _, id := range []string{"locate_failure", "collect_evidence", "trace_mechanism", "verify_timing", "assess_conclusion"} {
				step, exists := steps[id]
				if !exists {
					issue(prefix + "缺少步骤 " + id)
					continue
				}
				if !nonemptyDiagnosisValues(step.Observations) {
					issue(prefix + id + " 缺少实际观察")
				}
				switch step.Status {
				case "completed":
					if !nonemptyDiagnosisValues(step.EvidenceRefs) {
						issue(prefix + id + " 缺少证据引用")
					}
					if id == "trace_mechanism" && !nonemptyDiagnosisValues(step.SourceRefs) {
						issue(prefix + "缺少实际版本源码判断条件")
					}
				case "unavailable":
					if strings.TrimSpace(step.Reason) == "" || !nonemptyDiagnosisValues(step.Commands) {
						issue(prefix + id + " 缺少证据缺口或实际采集尝试")
					}
					if report.Diagnosis == "confirmed" {
						issue(prefix + "证据不可用时不能声明根因已确认")
					}
				case "not_applicable":
					if id != "verify_timing" || strings.TrimSpace(step.Reason) == "" {
						issue(prefix + id + " 不能省略或缺少不适用原因")
					}
				default:
					issue(prefix + id + " 状态无效")
				}
				for _, name := range step.EvidenceRefs {
					if !artifacts[name] {
						issue(prefix + "证据未上传：" + name)
					}
				}
			}
			if steps["verify_timing"].Status == "completed" {
				if len(investigation.Timeline) == 0 || len(investigation.Timing) == 0 {
					issue(prefix + "缺少实际时间线或耗时分析")
				}
				for _, event := range investigation.Timeline {
					if event.Timestamp == "" || event.Event == "" || !artifacts[event.ArtifactName] {
						issue(prefix + "时间线缺少时间、事件或已上传证据")
					}
				}
				for _, timing := range investigation.Timing {
					if timing.Operation == "" || timing.Observed < 0 || timing.Configured < 0 || timing.Attempts < 1 || timing.Conclusion == "" {
						issue(prefix + "耗时分析字段不完整")
					}
				}
			}
		}
		for id := range expected {
			if !covered[id] {
				issue("未调查失败实例：" + id)
			}
		}
	}
	review.Complete = len(review.Issues) == 0
	envelope["diagnostic_review"], _ = json.Marshal(review)
	updated, _ := json.Marshal(envelope)
	return updated, review
}
func setDiagnosisFollowup(raw json.RawMessage) json.RawMessage {
	var envelope map[string]json.RawMessage
	_ = json.Unmarshal(raw, &envelope)
	review := priorDiagnosisReview(raw)
	review.FollowupCount++
	envelope["diagnostic_review"], _ = json.Marshal(review)
	updated, _ := json.Marshal(envelope)
	return updated
}
func boundedDiagnosisContext(raw json.RawMessage) map[string]json.RawMessage {
	var values map[string]json.RawMessage
	_ = json.Unmarshal(raw, &values)
	out := map[string]json.RawMessage{}
	for _, key := range []string{"root_cause", "failure_mechanism", "diagnosis_status", "diagnostic_review", "investigations"} {
		if value := values[key]; len(value) <= verificationTriageInlineSectionBytes {
			out[key] = value
		}
	}
	if review := priorDiagnosisReview(raw); len(review.Issues) > 0 {
		if len(review.Issues) > 12 {
			review.Issues = review.Issues[:12]
		}
		out["diagnostic_review"], _ = json.Marshal(review)
	}
	return out
}

func shouldFollowupDiagnosis(taskStatus string, review diagnosisReview) bool {
	return taskStatus == "completed" && !review.Complete && review.FollowupCount == 0
}

func stripAgentDiagnosisReview(raw json.RawMessage) json.RawMessage {
	var envelope map[string]json.RawMessage
	if json.Unmarshal(raw, &envelope) != nil || envelope == nil {
		return raw
	}
	if _, ok := envelope["diagnostic_review"]; !ok {
		return raw
	}
	delete(envelope, "diagnostic_review")
	updated, _ := json.Marshal(envelope)
	return updated
}
