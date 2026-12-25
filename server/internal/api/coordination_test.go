package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
)

func TestCoordinationEnvelope(t *testing.T) {
	turn := store.CoordinationTurn{TaskID: "turn", Parent: "parent", Candidates: []store.CoordinationTarget{{ID: "old"}}}
	for _, target := range []string{"new", "old", "parent", "other"} {
		raw := []byte(`{"action":"steer.delegate","tasks":[{"title":"Review","goal":"Inspect evidence","sessionId":"` + target + `"}]}`)
		a, e := decodeAssignments(turn, raw)
		if (target == "new" || target == "old") != (e == nil) {
			t.Fatal(target, e)
		}
		if e == nil {
			b, _ := decodeAssignments(turn, raw)
			if a[0].ID != b[0].ID || a[0].SessionID != b[0].SessionID {
				t.Fatal("non-idempotent")
			}
		}
	}
	for _, bad := range []string{"delegate please", `{"action":"steer.delegate","tasks":[]}`, `{"action":"steer.delegate","workspace":"another"}`} {
		if _, e := decodeAssignments(turn, []byte(bad)); e == nil {
			t.Fatal(bad)
		}
	}
}

func TestCoordinationReportWithoutUserFollowup(t *testing.T) {
	url := os.Getenv("STEER_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	ctx := context.Background()
	st, err := store.Open(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err = st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	u, w, _, err := st.CreateUser(ctx, uuid.NewString()+"@test.invalid", "Owner", "unused", "")
	if err != nil {
		t.Fatal(err)
	}
	ctx = context.WithValue(ctx, userContextKey, u)
	var requests []relay.Request
	var envelope, plan, parentRun string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1/nodes":
			writeJSON(w, 200, []map[string]any{{"id": "machine-a", "runtimes": []map[string]string{{"id": "machine-a/trae", "provider": "trae"}}}})
		case r.Method == "POST" && r.URL.Path == "/v1/runs":
			var req relay.Request
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Error(err)
			}
			requests = append(requests, req)
			writeJSON(w, 202, relay.Run{ID: uuid.NewString(), Status: relay.RunRunning})
		case strings.HasPrefix(r.URL.Path, "/v1/artifacts/"):
			w.Write([]byte(plan))
		case strings.HasSuffix(r.URL.Path, "/artifacts"):
			var a []relay.Artifact
			if r.URL.Path == "/v1/runs/"+parentRun+"/artifacts" {
				a = []relay.Artifact{{ID: "plan", Type: "data", Name: envelope}}
			}
			writeJSON(w, 200, a)
		case strings.HasSuffix(r.URL.Path, "/events"):
			writeJSON(w, 200, []relay.Event{})
		default:
			writeJSON(w, 200, relay.Run{ID: strings.TrimPrefix(r.URL.Path, "/v1/runs/"), Status: relay.RunSucceeded, Result: &relay.Result{Summary: "PASS sample-17"}})
		}
	}))
	defer upstream.Close()
	s := New(st, upstream.URL, "", upstream.URL, w.ID, nil)
	node := "machine-a"
	p, err := st.CreateProject(ctx, w.ID, store.Project{Name: "Fixtures", WorkspaceKind: "local", WorkspaceSource: "/fixtures", NodeID: &node})
	if err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, w.ID, store.Agent{Name: "Primary", RuntimeProvider: "trae"})
	if err != nil {
		t.Fatal(err)
	}
	old, _, err := s.submitConversationTask(ctx, w.ID, chatRequest{AgentID: agent.ID, ProjectID: &p.ID, Prompt: "review baseline"}, nil, "test")
	if err != nil {
		t.Fatal(err)
	}
	if err = st.UpdateRun(ctx, w.ID, old.Run.ID, "succeeded", "old private history", nil, 1); err != nil {
		t.Fatal(err)
	}
	parent, _, err := s.submitConversationTask(ctx, w.ID, chatRequest{AgentID: agent.ID, ProjectID: &p.ID, Prompt: "Check compatibility"}, nil, "web")
	if err != nil {
		t.Fatal(err)
	}
	turn, err := st.NextCoordinationTurn(ctx)
	if err != nil || turn.TaskID != parent.Task.ID {
		t.Fatal(turn, err)
	}
	parentRun, envelope = turn.RunID, turn.Envelope
	plan = `{"action":"steer.delegate","tasks":[{"sessionId":"` + old.Task.ConversationID + `","title":"Review","goal":"Compare baseline"},{"sessionId":"new","title":"Verify","goal":"Verify fixture"}]}`
	if err = s.advanceCoordination(ctx, turn); err != nil {
		t.Fatal(err)
	}
	turn.Phase = "children"
	for i := 0; i < 3; i++ {
		if err = s.advanceCoordination(ctx, turn); err != nil {
			t.Fatal(err)
		}
	}
	if len(requests) != 5 {
		t.Fatalf("expected baseline, parent, 2 children and one wake; got %d", len(requests))
	}
	last := requests[4]
	if last.SessionID != parent.Task.ConversationID || !strings.Contains(last.Input.ContinuationPrompt, "PASS sample-17") || strings.Contains(last.Input.ContinuationPrompt, "old private history") {
		t.Fatal("incorrect report scope", last.Input)
	}
	oldSession, err := st.Session(ctx, w.ID, old.Task.ConversationID)
	if err != nil || oldSession.ParentConversationID != nil {
		t.Fatal("reparented reused session")
	}
	items, err := st.Assignments(ctx, turn.TaskID)
	if err != nil || len(items) != 2 {
		t.Fatal(items, err)
	}
	var owned string
	for _, a := range items {
		if a.Completed == nil || a.Status != "succeeded" {
			t.Fatal(a)
		}
		if a.New {
			child, e := st.Session(ctx, w.ID, a.SessionID)
			owned = a.SessionID
			if e != nil || !child.CoordinationOwned || value(child.ParentConversationID) != turn.Parent {
				t.Fatal(child, e)
			}
		}
	}
	messages, err := st.Messages(ctx, w.ID, turn.Parent)
	if err != nil {
		t.Fatal(err)
	}
	if err = st.CoordinationMessages(ctx, w.ID, turn.Parent, messages); err != nil {
		t.Fatal(err)
	}
	for _, m := range messages {
		if m.ID == parent.Assistant.ID && len(m.Context.Assignments) != 2 {
			t.Fatal(m)
		}
	}
	// A report can delegate a missing check back to the same child, but the
	// second report closes the goal even if the model emits another decision.
	wake, err := st.NextCoordinationTurn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	target := owned
	parentRun, envelope = wake.RunID, wake.Envelope
	plan = `{"action":"steer.delegate","tasks":[{"sessionId":"` + target + `","title":"Follow up","goal":"Check legacy fixture"}]}`
	if err = s.advanceCoordination(ctx, wake); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DeleteSession(ctx, w.ID, turn.Parent, owned); !errors.Is(err, store.ErrConversationBusy) {
		t.Fatalf("deleted waiting coordinator: %v", err)
	}
	wake.Phase = "children"
	if err = s.advanceCoordination(ctx, wake); err != nil {
		t.Fatal(err)
	}
	final, err := st.NextCoordinationTurn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if final.Depth != maxCoordinationDepth || final.Envelope != "" || len(requests) != 7 || requests[5].SessionID != target {
		t.Fatal(final, len(requests))
	}
	if err = s.advanceCoordination(ctx, final); err != nil {
		t.Fatal(err)
	}
	// A newer user turn wins even when a previous successful decision arrives late.
	in := chatRequest{AgentID: agent.ID, SessionID: &turn.Parent, ProjectID: &p.ID, Prompt: "First goal"}
	_, _, err = s.submitConversationTask(ctx, w.ID, in, nil, "web")
	if err != nil {
		t.Fatal(err)
	}
	stale, err := st.NextCoordinationTurn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	in.Prompt = "Replace the goal"
	_, _, err = s.submitConversationTask(ctx, w.ID, in, nil, "web")
	if err != nil {
		t.Fatal(err)
	}
	before := len(requests)
	if err = s.advanceCoordination(ctx, stale); err != nil || len(requests) != before {
		t.Fatal("superseded turn dispatched work", err)
	}
	latest, err := st.NextCoordinationTurn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.advanceCoordination(ctx, latest); err != nil {
		t.Fatal(err)
	}

	for _, scope := range [][]string{nil, {oldSession.ID}, {owned, oldSession.ID}} {
		if _, err := st.DeleteSession(ctx, w.ID, turn.Parent, scope...); !errors.Is(err, store.ErrDeletionScopeChanged) {
			t.Fatalf("accepted stale deletion scope: %v", err)
		}
	}
	if _, err := st.DeleteSession(ctx, w.ID, turn.Parent, owned); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{turn.Parent, owned} {
		if _, err := st.Session(ctx, w.ID, id); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("owned conversation survived: %s %v", id, err)
		}
	}
	if history, err := st.Messages(ctx, w.ID, oldSession.ID); err != nil || len(history) < 4 {
		t.Fatalf("lost reused conversation history: %v %v", history, err)
	}
}
