package api

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

type verificationDefinition struct {
	Scope       string `json:"scope,omitempty"`
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
	Unit        string `json:"unit,omitempty"`
}
type verificationCoordinate struct {
	CaseID     string            `json:"case_id"`
	StageID    string            `json:"stage_id"`
	Dimensions map[string]string `json:"dimensions"`
}

func (r verificationCoordinate) key() string {
	data, _ := json.Marshal(r) // String maps have deterministic key order.
	return string(data)
}

type verificationProtocol struct {
	SchemaVersion string `json:"schema_version"`
	Manifest      struct {
		SchemaVersion   string                   `json:"schema_version"`
		ID              string                   `json:"id"`
		Name            string                   `json:"name"`
		Version         string                   `json:"version"`
		Description     string                   `json:"description"`
		Capabilities    []verificationDefinition `json:"capabilities"`
		Stages          []verificationDefinition `json:"stages"`
		Dimensions      []verificationDefinition `json:"dimensions"`
		Metrics         []verificationDefinition `json:"metrics"`
		MatrixDimension string                   `json:"matrix_dimension,omitempty"`
	} `json:"manifest"`
	AssetRevision string `json:"asset_revision"`
	Plan          struct {
		Summary         string                   `json:"summary"`
		ExpectedResults []verificationCoordinate `json:"expected_results,omitempty"`
		Stages          []struct {
			ID            string   `json:"id"`
			Reason        string   `json:"reason"`
			CaseIDs       []string `json:"case_ids"`
			CapabilityIDs []string `json:"capability_ids"`
		} `json:"stages"`
		Selection []struct {
			CaseID   string `json:"case_id"`
			Title    string `json:"title,omitempty"`
			Decision string `json:"decision"`
			Reason   string `json:"reason"`
		} `json:"selection"`
		Inventory struct {
			Source   string `json:"source"`
			Complete *bool  `json:"complete"`
		} `json:"inventory"`
		Coverage struct {
			Status        string                    `json:"status"`
			Errors        []string                  `json:"errors"`
			ScopeComplete *bool                     `json:"scope_complete,omitempty"`
			Skipped       []verificationSkippedRisk `json:"skipped,omitempty"`
		} `json:"coverage"`
	} `json:"plan"`
	Results []struct {
		verificationCoordinate
		ID      string              `json:"id"`
		Title   string              `json:"title"`
		Status  string              `json:"status"`
		Metrics map[string]*float64 `json:"metrics"`
		Error   string              `json:"error,omitempty"`
	} `json:"results"`
	Metrics map[string]*float64 `json:"metrics"`
}

var verificationDefinitionID = regexp.MustCompile(`^[a-z][a-z0-9_.-]{0,63}$`)

type verificationSkippedRisk struct {
	ID                     string   `json:"id"`
	Behavior               string   `json:"behavior"`
	ChangedFiles           []string `json:"changed_files,omitempty"`
	SkipReason             string   `json:"skip_reason"`
	TestSuggestion         string   `json:"test_suggestion"`
	AlternativesConsidered []string `json:"alternatives_considered"`
}

func parseVerificationProtocol(raw json.RawMessage) (*verificationProtocol, error) {
	var p verificationProtocol
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid verification protocol: %w", err)
	}
	bad := func(reason string) (*verificationProtocol, error) {
		return nil, fmt.Errorf("invalid verification protocol: %s", reason)
	}
	nonempty := func(s string) bool { return strings.TrimSpace(s) != "" }
	if p.SchemaVersion != "steer.verification.run.v1" || p.Manifest.SchemaVersion != "steer.verification.skill.v1" {
		return bad("unsupported version")
	}
	m := p.Manifest
	if !nonempty(m.ID) || !nonempty(m.Name) || !nonempty(m.Version) || !nonempty(m.Description) || !nonempty(p.AssetRevision) {
		return bad("missing asset identity")
	}
	definitions := func(items []verificationDefinition) (map[string]bool, error) {
		ids := map[string]bool{}
		if items == nil || len(items) > 128 {
			return nil, fmt.Errorf("definitions must be arrays with at most 128 entries")
		}
		for _, item := range items {
			if !verificationDefinitionID.MatchString(item.ID) || !nonempty(item.Label) || ids[item.ID] {
				return nil, fmt.Errorf("invalid or duplicate definition %q", item.ID)
			}
			ids[item.ID] = true
		}
		return ids, nil
	}
	caps, err := definitions(m.Capabilities)
	if err != nil {
		return bad(err.Error())
	}
	stages, err := definitions(m.Stages)
	if err != nil || len(stages) == 0 {
		return bad("invalid stages")
	}
	dims, err := definitions(m.Dimensions)
	if err != nil {
		return bad(err.Error())
	}
	for _, metric := range m.Metrics {
		switch metric.Scope {
		case "", "summary", "result", "both":
		default:
			return bad("invalid metric scope")
		}
	}
	metrics, err := definitions(m.Metrics)
	if err != nil {
		return bad(err.Error())
	}
	if m.MatrixDimension != "" && !dims[m.MatrixDimension] {
		return bad("unknown matrix dimension")
	}
	validMetrics := func(values map[string]*float64) bool {
		if values == nil {
			return false
		}
		for id := range values {
			if !metrics[id] {
				return false
			}
		}
		return true
	}
	if !validMetrics(p.Metrics) || p.Results == nil || p.Plan.Stages == nil || p.Plan.Selection == nil || !nonempty(p.Plan.Inventory.Source) || p.Plan.Inventory.Complete == nil || p.Plan.Coverage.Errors == nil {
		return bad("missing plan, results or metrics")
	}
	switch p.Plan.Coverage.Status {
	case "pass", "fail", "incomplete":
	default:
		return bad("invalid coverage status")
	}
	if len(p.Plan.Coverage.Skipped) > 0 && p.Plan.Coverage.ScopeComplete != nil && *p.Plan.Coverage.ScopeComplete {
		return bad("skipped risks cannot be claimed as complete scope")
	}
	for _, risk := range p.Plan.Coverage.Skipped {
		if !nonempty(risk.ID) || !nonempty(risk.Behavior) || !nonempty(risk.SkipReason) || !nonempty(risk.TestSuggestion) || len(risk.AlternativesConsidered) == 0 {
			return bad("skipped risk requires reason, alternatives and test suggestion")
		}
		for _, alternative := range risk.AlternativesConsidered {
			if !nonempty(alternative) {
				return bad("empty skipped risk alternative")
			}
		}
	}
	selected := map[string]bool{}
	seen := map[string]bool{}
	for _, s := range p.Plan.Selection {
		if !nonempty(s.CaseID) || seen[s.CaseID] || !nonempty(s.Reason) {
			return bad("invalid or duplicate case selection")
		}
		seen[s.CaseID] = true
		switch s.Decision {
		case "selected":
			selected[s.CaseID] = true
		case "excluded", "unavailable":
		default:
			return bad("invalid decision")
		}
	}
	planned := map[string]map[string]bool{}
	for _, s := range p.Plan.Stages {
		if !stages[s.ID] || planned[s.ID] != nil || !nonempty(s.Reason) || s.CaseIDs == nil || s.CapabilityIDs == nil {
			return bad("invalid planned stage")
		}
		planned[s.ID] = map[string]bool{}
		for _, id := range s.CaseIDs {
			if !selected[id] || planned[s.ID][id] {
				return bad("unknown or duplicate planned case")
			}
			planned[s.ID][id] = true
		}
		used := map[string]bool{}
		for _, id := range s.CapabilityIDs {
			if !caps[id] || used[id] {
				return bad("unknown or duplicate capability")
			}
			used[id] = true
		}
	}
	seen = map[string]bool{}
	for _, r := range p.Plan.ExpectedResults {
		key := r.key()
		if !planned[r.StageID][r.CaseID] || r.Dimensions == nil || seen[key] {
			return bad("invalid or duplicate expected execution")
		}
		for id := range r.Dimensions {
			if !dims[id] {
				return bad("undeclared expected dimension")
			}
		}
		seen[key] = true
	}
	seen = map[string]bool{}
	for _, r := range p.Results {
		if !nonempty(r.ID) || seen[r.ID] || !nonempty(r.Title) || !planned[r.StageID][r.CaseID] || r.Dimensions == nil || !validMetrics(r.Metrics) {
			return bad("invalid result identity, stage or metrics")
		}
		seen[r.ID] = true
		for id := range r.Dimensions {
			if !dims[id] {
				return bad("undeclared result dimension")
			}
		}
		switch r.Status {
		case "passed", "failed", "error", "skipped", "cancelled", "running":
		default:
			return bad("invalid result status")
		}
	}
	return &p, nil
}

// A structural contract never replaces the oracle. These checks only prevent
// PASS with contradictory or missing execution evidence.
func (p *verificationProtocol) completionError() string {
	if p.Plan.Coverage.Status != "pass" || len(p.Plan.Coverage.Errors) > 0 {
		return "Skill coverage verification did not pass"
	}
	if len(p.Results) == 0 {
		return "Skill report contains no actual executions"
	}
	executed := map[string]bool{}
	cases := map[string]bool{}
	expected := map[string]bool{}
	for _, r := range p.Plan.ExpectedResults {
		expected[r.key()] = true
	}
	for _, r := range p.Results {
		if r.Status != "passed" {
			return "Skill report contains non-passing executions"
		}
		if p.Plan.ExpectedResults != nil {
			key := r.key()
			if !expected[key] {
				return "Skill report contains an unplanned or duplicate execution combination"
			}
			delete(expected, key)
		}
		executed[r.StageID+"\x00"+r.CaseID] = true
		cases[r.CaseID] = true
	}
	if len(expected) != 0 {
		return "Skill report is missing expected execution combinations"
	}
	for _, s := range p.Plan.Selection {
		if s.Decision == "selected" && !cases[s.CaseID] {
			return "Selected case has no execution evidence"
		}
	}
	for _, s := range p.Plan.Stages {
		for _, id := range s.CaseIDs {
			if !executed[s.ID+"\x00"+id] {
				return "Planned stage/case has no execution evidence"
			}
		}
	}
	return ""
}
