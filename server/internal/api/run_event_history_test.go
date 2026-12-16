package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/relay/sdk"
	"github.com/KDF5000/relay/transport/httpapi"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
)

func TestOversizedRelayEventHistoryReplaysSSE(t *testing.T) {
	large := strings.Repeat("x", 1<<20)
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/runs/run-test/events":
			// Exercise the SDK's actual 64 MiB limit, not a simulated error string.
			_, _ = io.WriteString(w, `["`)
			for range 65 {
				if _, err := io.WriteString(w, large); err != nil {
					return
				}
			}
			_, _ = io.WriteString(w, `"]`)
		case "/v1/runs/run-test/events/stream":
			if r.URL.Query().Get("after") != "0" {
				t.Errorf("unexpected cursor: %s", r.URL.RawQuery)
			}
			w.Header().Set("Content-Type", "text/event-stream")
			sendTestRunEvent(w, 1, "workspace.prepared", `{"work_dir":"/work"}`)
			sendTestRunEvent(w, 2, "interaction.requested", `{"id":"approval","kind":"approval"}`)
			sendTestRunEvent(w, 3, "interaction.resolved", `{"interaction_id":"approval"}`)
			sendTestRunEvent(w, 4, "usage.updated", `{"input_tokens":10}`)
			for seq := 5; seq < 71; seq++ {
				sendTestRunEvent(w, seq, "runtime.trae.turn.diff.updated", `{"diff":"`+large+`"}`)
			}
			sendTestRunEvent(w, 71, "assistant.final.completed", `{"text":"Final answer"}`)
			sendTestRunEvent(w, 72, "run.succeeded", `{}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer remote.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	client := sdk.New(httpapi.NewClient(remote.URL))
	events, replayed, err := readRunEventHistory(ctx, client, relay.Run{ID: "run-test", Status: relay.RunSucceeded})
	if err != nil || !replayed {
		t.Fatalf("replayed=%v error=%v", replayed, err)
	}
	var sequences []int
	for _, event := range events {
		sequences = append(sequences, event.Sequence)
	}
	if !slices.Equal(sequences, []int{1, 2, 3, 4, 70, 71, 72}) {
		t.Fatalf("unexpected event sequences: %v", sequences)
	}
	if content, seq := visibleAssistantContent(relay.RunSucceeded, events, nil); content != "Final answer" || seq != 72 {
		t.Fatalf("final projection: content=%q sequence=%d", content, seq)
	}
}

func TestLiveRelayEventHistoryReplaysAfterCursorWithoutWaitingForRun(t *testing.T) {
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("after") != "42" {
			t.Errorf("unexpected cursor: %s", r.URL.RawQuery)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		sendTestRunEvent(w, 43, "interaction.resolved", `{"interaction_id":"approval"}`)
		sendTestRunEvent(w, 44, "runtime.trae.turn.diff.updated", `{"diff":"ignored"}`)
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer remote.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	client := sdk.New(httpapi.NewClient(remote.URL))
	events, err := replayRunEventHistory(ctx, client, relay.Run{ID: "run-test", Status: relay.RunRunning}, 42, 30*time.Millisecond)
	if err != nil || len(events) != 2 {
		t.Fatalf("events=%v error=%v", events, err)
	}
	if events[0].Sequence != 43 || events[0].Type != "interaction.resolved" || events[1].Sequence != 44 || events[1].Type != "runtime.trae.turn.diff.updated" {
		t.Fatalf("unexpected retained events: %v", events)
	}
}

func TestRelayEventReplayBoundsDetailWithoutDiscardingApprovals(t *testing.T) {
	var history runEventHistory
	history.add(relay.Event{Sequence: 1, Type: "interaction.requested"})
	payload := json.RawMessage(`"` + strings.Repeat("x", 1<<20) + `"`)
	for seq := 2; seq <= 20; seq++ {
		history.add(relay.Event{Sequence: seq, Type: "runtime.trae.item.commandExecution.outputDelta", Data: payload})
	}
	history.add(relay.Event{Sequence: 21, Type: "runtime.trae.item.commandExecution.outputDelta", Data: make([]byte, runEventDetailBudget)})
	events := history.events()
	last := events[len(events)-1]
	if history.bytes > runEventDetailBudget || events[0].Sequence != 1 || events[1].Sequence <= 2 || last.Sequence != 21 || last.Type != "steer.history.cursor" {
		t.Fatalf("bytes=%d events=%d cursor=%+v", history.bytes, len(events), last)
	}
}

func TestSyncRelayRunPersistsTerminalStatusWhenHistoryUnavailable(t *testing.T) {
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
	wid, sessionID, runID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if err := st.EnsureWorkspace(ctx, wid, "Run history test"); err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, wid, store.Agent{Name: "Agent", RuntimeProvider: "test"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.EnsureSession(ctx, wid, sessionID, "Session", agent.ID, nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	_, _, task, err := st.SaveTaskRun(ctx, wid, sessionID, agent.ID, "test", runID, "running", store.Task{ID: uuid.NewString(), Source: "web", Status: "running"})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.UpdateRun(ctx, wid, runID, "running", "stored answer", nil, 5); err != nil {
		t.Fatal(err)
	}
	var recovered atomic.Bool
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/runs/" + runID:
			writeJSON(w, http.StatusOK, relay.Run{ID: runID, Status: relay.RunFailed, Error: "provider error"})
		case "/v1/runs/" + runID + "/events":
			if recovered.Load() {
				writeJSON(w, http.StatusOK, []relay.Event{{Sequence: 6, Type: "assistant.final.completed", Data: json.RawMessage(`{"text":"recovered answer"}`)}})
				return
			}
			stored, err := st.Task(r.Context(), wid, task.ID)
			if err != nil || stored.Status != "failed" || stored.CompletedAt == nil {
				t.Errorf("terminal status not saved before event read: status=%q error=%v", stored.Status, err)
			}
			http.Error(w, "history unavailable", http.StatusBadGateway)
		case "/v1/runs/" + runID + "/artifacts":
			writeJSON(w, http.StatusOK, []relay.Artifact{})
		default:
			http.NotFound(w, r)
		}
	}))
	defer remote.Close()
	s := New(st, remote.URL, "", remote.URL, wid, nil)
	projection, err := s.syncRelayRun(ctx, wid, runID)
	if err != nil || projection.Run.Status != relay.RunFailed || value(projection.Error) != "provider error" || projection.Content != "stored answer" {
		t.Fatalf("terminal projection=%+v error=%v", projection, err)
	}
	recovered.Store(true)
	projection, err = s.syncRelayRun(ctx, wid, runID)
	if err != nil || projection.Content != "recovered answer" {
		t.Fatalf("recovered projection=%+v error=%v", projection, err)
	}
	if err := st.UpdateRun(ctx, wid, runID, "running", "stale", nil, 7); err != nil {
		t.Fatal(err)
	}
	stored, err := st.Task(ctx, wid, task.ID)
	if err != nil || stored.Status != "failed" || value(stored.Result) != "recovered answer" {
		t.Fatalf("terminal task status=%q result=%q error=%v", stored.Status, value(stored.Result), err)
	}
}

func sendTestRunEvent(w io.Writer, seq int, kind, data string) {
	_, _ = fmt.Fprintf(w, "id: %d\nevent: relay.event\ndata: {\"sequence\":%d,\"type\":%q,\"data\":%s}\n\n", seq, seq, kind, data)
}
