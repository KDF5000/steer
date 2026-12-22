package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
	lark "github.com/larksuite/oapi-sdk-go/v3"
	channeltypes "github.com/larksuite/oapi-sdk-go/v3/channel/types"
)

func TestFeishuRuntimeApprovalCard(t *testing.T) {
	snapshot := feishuCardContext{
		InitiatorOpenID: "ou_sender",
		ChallengeKind:   "runtime_approval",
		ChallengeSummary: feishuRuntimeApprovalSummary(relay.Interaction{
			Prompt: "Allow command",
			Data:   json.RawMessage(`{"command":"cat /workspace/README.md","cwd":"/workspace"}`),
		}),
	}
	card := feishuRuntimeApprovalCard("card_id", snapshot, "pending")
	for _, value := range []string{"批准本次", "本次会话始终允许", "拒绝", "cat /workspace/README.md", "ou_sender"} {
		if !strings.Contains(card, value) {
			t.Errorf("approval card is missing %q", value)
		}
	}
	snapshot.ChallengeKind = "runtime_reject_only"
	if strings.Contains(feishuRuntimeApprovalCard("card_id", snapshot, "pending"), "approve_challenge") {
		t.Error("an approval without an allow-once option offers approval")
	}
}

func TestFeishuRuntimeApprovalMustBelongToActiveAttempt(t *testing.T) {
	run := relay.Run{ID: "run", Status: relay.RunRunning, Attempt: relay.Attempt{ID: "live"}}
	item := relay.Interaction{RunID: "run", AttemptID: "old", Kind: relay.InteractionApproval, State: "pending"}
	if isLiveFeishuApproval(run, item) {
		t.Fatal("accepted an approval from a previous attempt")
	}
	item.AttemptID = "live"
	if !isLiveFeishuApproval(run, item) {
		t.Fatal("did not recognize the active approval")
	}
	now := time.Now()
	run.CancelRequestedAt = &now
	if isLiveFeishuApproval(run, item) {
		t.Fatal("accepted an approval after cancellation")
	}
}

func TestFeishuRuntimeApprovalRoundTrip(t *testing.T) {
	databaseURL := os.Getenv("STEER_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("set STEER_TEST_DATABASE_URL for integration tests")
	}
	ctx := context.Background()
	st, err := store.Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	wid, sessionID, runID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if err := st.EnsureWorkspace(ctx, wid, "Runtime approval test"); err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Agent", RuntimeProvider: "trae"})
	if err != nil {
		t.Fatal(err)
	}
	integration, err := st.CreateWorkspaceIntegration(ctx, store.WorkspaceIntegration{
		WorkspaceID: wid, Provider: "feishu", Name: "Bot", ExternalAppID: uuid.NewString(),
		AgentID: agent.ID, Status: "disabled", EncryptedCredentials: []byte("test"),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.EnsureSession(ctx, wid, sessionID, "Session", agent.ID, nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	_, _, task, err := st.SaveTaskRun(ctx, wid, sessionID, agent.ID, "Test", runID, "running", store.Task{Source: "feishu"})
	if err != nil {
		t.Fatal(err)
	}
	run := relay.Run{ID: runID, Status: relay.RunRunning, Attempt: relay.Attempt{ID: "attempt"}}
	item := relay.Interaction{
		ID: "interaction", RunID: runID, AttemptID: "attempt", State: "pending", Kind: relay.InteractionApproval,
		Prompt: "Allow command", Data: json.RawMessage(`{"command":"pwd","options":[{"kind":"allow_once","optionId":"accept"}]}`),
	}
	replies, resolves := 0, 0
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1/runs/"+runID:
			writeJSON(w, 200, run)
		case r.URL.Path == "/v1/runs/"+runID+"/interactions":
			writeJSON(w, 200, []relay.Interaction{item})
		case r.URL.Path == "/v1/interactions/"+item.ID+"/resolve":
			var input struct{ Response json.RawMessage }
			if err := json.NewDecoder(r.Body).Decode(&input); err != nil || string(input.Response) != `{"approved":true,"optionId":"accept"}` {
				t.Errorf("approval response=%s, err=%v", input.Response, err)
			}
			resolves++
			item.State = "resolved"
			writeJSON(w, 200, item)
		case strings.Contains(r.URL.Path, "/auth/"):
			writeJSON(w, 200, map[string]any{"code": 0, "tenant_access_token": "test-token", "expire": 7200})
		case strings.HasSuffix(r.URL.Path, "/om_source/reply"):
			var reply struct {
				InThread bool `json:"reply_in_thread"`
				Content  string
			}
			if err := json.NewDecoder(r.Body).Decode(&reply); err != nil || !reply.InThread || !strings.Contains(reply.Content, "pwd") {
				t.Errorf("approval was not sent to the original topic: %+v, err=%v", reply, err)
			}
			replies++
			writeJSON(w, 200, map[string]any{"code": 0, "data": map[string]string{"message_id": "om_approval"}})
		case r.Method == http.MethodPatch:
			writeJSON(w, 200, map[string]any{"code": 0})
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer backend.Close()
	m := New(st, backend.URL, "", "", wid, nil).integrations
	client := lark.NewClient("test-app", "test-secret", lark.WithOpenBaseUrl(backend.URL))
	msg := &channeltypes.NormalizedMessage{ChatID: "oc_test", MessageID: "om_source", UserID: "ou_sender", ChatType: "group"}
	data, _ := json.Marshal(item)
	projection := runProjection{Run: run, Events: []relay.Event{{AttemptID: run.Attempt.ID, Type: "interaction.requested", Data: data}}}
	for range 2 {
		err := m.sendFeishuRuntimeApprovals(ctx, integration, client, nil, msg, task, "thread:om_source", projection, map[string]bool{})
		if err != nil {
			t.Fatal(err)
		}
	}
	cardID := uuid.NewSHA1(uuid.NameSpaceURL, []byte("runtime-approval:"+integration.ID+":"+item.ID)).String()
	event := &channeltypes.CardActionEvent{
		ChatID: msg.ChatID, MessageID: "om_approval", Operator: channeltypes.CardActionOperator{OpenID: "ou_other"},
		Action: channeltypes.CardActionPayload{Value: map[string]any{"card_id": cardID, "action": "approve_challenge_all"}},
	}
	if err := m.handleFeishuCardAction(ctx, integration, client, event); err == nil {
		t.Fatal("another chat member was allowed to approve")
	}
	event.Operator.OpenID = msg.UserID
	if err := m.handleFeishuCardAction(ctx, integration, client, event); err != nil {
		t.Fatal(err)
	}
	if err := m.handleFeishuCardAction(ctx, integration, client, event); err == nil {
		t.Fatal("a consumed approval card was accepted again")
	}
	for _, scope := range []struct {
		integration, conversation, sender string
		want                              bool
	}{
		{integration.ID, sessionID, msg.UserID, true},
		{integration.ID, sessionID, "ou_other", false},
		{integration.ID, uuid.NewString(), msg.UserID, false},
		{uuid.NewString(), sessionID, msg.UserID, false},
	} {
		granted, err := st.HasFeishuRuntimeApproval(ctx, scope.integration, scope.conversation, scope.sender)
		if err != nil || granted != scope.want {
			t.Fatalf("session approval grant = %v, err = %v, want %v", granted, err, scope.want)
		}
	}
	item.State = "pending"
	item.ID = "interaction-next"
	data, _ = json.Marshal(item)
	projection.Events = []relay.Event{{AttemptID: run.Attempt.ID, Type: "interaction.requested", Data: data}}
	if err := m.sendFeishuRuntimeApprovals(ctx, integration, client, nil, msg, task, "thread:om_source", projection, map[string]bool{}); err != nil {
		t.Fatal(err)
	}
	if replies != 1 || resolves != 2 {
		t.Fatalf("replies=%d resolves=%d", replies, resolves)
	}
}
