package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/KDF5000/relay/controlplane"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
)

func TestFeishuPoolModelCatalogUsesAllSelectedRuntimes(t *testing.T) {
	low := controlplane.ReasoningEffortOption{Effort: "low"}
	high := controlplane.ReasoningEffortOption{Effort: "high"}
	a := controlplane.Runtime{ID: "pool-a", Provider: "trae", DefaultModel: "a", SupportsReasoningEffort: true, ModelCatalog: []controlplane.RuntimeModel{{ID: "shared", SupportedReasoningEfforts: []controlplane.ReasoningEffortOption{low, high}}}}
	b := controlplane.Runtime{ID: "pool-b", Provider: "trae", DefaultModel: "b", SupportsReasoningEffort: true, ModelCatalog: []controlplane.RuntimeModel{{ID: "shared", SupportedReasoningEfforts: []controlplane.ReasoningEffortOption{high}}}}
	nodes := []controlplane.Node{
		{NodeRegistration: controlplane.NodeRegistration{Runtimes: []controlplane.Runtime{a}}},
		{NodeRegistration: controlplane.NodeRegistration{Runtimes: []controlplane.Runtime{b}}, State: controlplane.NodeOffline},
		{NodeRegistration: controlplane.NodeRegistration{Runtimes: []controlplane.Runtime{{ID: "agent-runtime", Provider: "trae", Models: []string{"only-agent"}}}}},
	}
	pool, err := feishuPoolModelRuntime(nodes, "trae", []string{a.ID, b.ID})
	if err != nil || pool.DefaultModel != "" || len(pool.ModelCatalog) != 1 || pool.ModelCatalog[0].ID != "shared" {
		t.Fatalf("pool catalog = %+v; error = %v", pool, err)
	}
	if validateRuntimeEffort(pool, "shared", "high") != nil || validateRuntimeEffort(pool, "shared", "low") == nil || len(a.ModelCatalog[0].SupportedReasoningEfforts) != 2 {
		t.Fatalf("effort intersection = %+v", pool.ModelCatalog)
	}
	missing, err := feishuPoolModelRuntime(nodes, "trae", []string{a.ID, "missing"})
	if err != nil || len(feishuModelOptions(missing)) != 0 {
		t.Fatalf("missing catalog must not widen selection: %+v, %v", missing, err)
	}
}

func TestFeishuBotDefaultModelPrecedence(t *testing.T) {
	agentDefault, botDefault, override, follow := "agent", "bot", "conversation", ""
	agent := store.Agent{ID: "agent-id", Model: &agentDefault}
	session := store.Session{AgentID: agent.ID, ModelOverride: &override}
	cases := []struct {
		name, botDefault string
		requested        *string
		want             string
	}{
		{"preserve session selection", botDefault, nil, override},
		{"explicit selection", botDefault, &override, override},
		{"follow bot default", botDefault, &follow, botDefault},
		{"follow Agent default", "", &follow, agentDefault},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, got := conversationModel(session, feishuAgentWithDefaultModel(agent, tc.botDefault), tc.requested, false)
			if got != tc.want || value(agent.Model) != agentDefault {
				t.Fatalf("model=%q, want=%q, original Agent model=%q", got, tc.want, value(agent.Model))
			}
		})
	}
}

func TestFeishuPoolModelPickerIgnoresFixedAgentRuntime(t *testing.T) {
	db := os.Getenv("STEER_TEST_DATABASE_URL")
	if db == "" {
		t.Skip("set STEER_TEST_DATABASE_URL")
	}
	ctx := context.Background()
	st, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	wid, sessionID := uuid.NewString(), uuid.NewString()
	if err := st.EnsureWorkspace(ctx, wid, "Pool model picker"); err != nil {
		t.Fatal(err)
	}
	fixedID, poolID, secondPoolID := "fixed/trae", "pool/trae", "backup/trae"
	agent, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Template", RuntimeProvider: "trae", RuntimeID: &fixedID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.EnsureSession(ctx, wid, sessionID, "Feishu DM", agent.ID, nil, &poolID, nil, nil); err != nil {
		t.Fatal(err)
	}
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/nodes" {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, http.StatusOK, []controlplane.Node{
			{NodeRegistration: controlplane.NodeRegistration{ID: "fixed", Runtimes: []controlplane.Runtime{{ID: fixedID, Provider: "trae", Models: []string{"only-template"}}}}},
			{NodeRegistration: controlplane.NodeRegistration{ID: "pool", Runtimes: []controlplane.Runtime{{ID: poolID, Provider: "trae", Models: []string{"shared", "only-pool"}}}}},
			{NodeRegistration: controlplane.NodeRegistration{ID: "backup", Runtimes: []controlplane.Runtime{{ID: secondPoolID, Provider: "trae", Models: []string{"shared"}}}}},
		})
	}))
	defer remote.Close()
	s := New(st, remote.URL, "", remote.URL, wid, nil)
	config := store.WorkspaceIntegration{WorkspaceID: wid, AgentID: agent.ID, ExecutionMode: "pool", AllowedRuntimeIDs: []string{poolID, secondPoolID}, DefaultModel: "shared", Provider: "feishu", Name: "Bot", ExternalAppID: uuid.NewString(), Status: "disabled", EncryptedCredentials: []byte("test")}
	config, err = st.CreateWorkspaceIntegration(ctx, config)
	if err != nil || config.DefaultModel != "shared" {
		t.Fatalf("saved default=%q, error=%v", config.DefaultModel, err)
	}
	runtime, effectiveAgent, session, err := s.integrations.feishuModelRuntime(ctx, config, feishuCardContext{ConversationID: sessionID})
	if err != nil || session.ID != sessionID || value(session.ExecutionRuntimeID) != poolID || !feishuRuntimeHasModel(runtime, "shared") || feishuRuntimeHasModel(runtime, "only-template") || value(effectiveAgent.Model) != "shared" {
		t.Fatalf("runtime=%+v session=%+v model=%q error=%v", runtime, session, value(effectiveAgent.Model), err)
	}
	request := httptest.NewRequest(http.MethodPut, "/api/v1/integrations/"+config.ID, nil)
	input := integrationInput{Name: config.Name, AppID: config.ExternalAppID, AgentID: agent.ID, ExecutionMode: "pool", AllowedRuntimeIDs: config.AllowedRuntimeIDs}
	if _, err := s.validateIntegrationInput(request, &input, &config); err != nil || value(input.DefaultModel) != "shared" {
		t.Fatalf("omitted default should be preserved: %q, %v", value(input.DefaultModel), err)
	}
	unsupported := "only-pool"
	input.DefaultModel = &unsupported
	var reqErr taskRequestError
	if _, err := s.validateIntegrationInput(request, &input, &config); !errors.As(err, &reqErr) || reqErr.Status != http.StatusBadRequest {
		t.Fatalf("accepted incompatible pool default: %v", err)
	}
	config.DefaultModel = ""
	updated, err := st.UpdateWorkspaceIntegration(ctx, config)
	if err != nil || updated.DefaultModel != "" {
		t.Fatalf("cleared default=%q, error=%v", updated.DefaultModel, err)
	}
}
