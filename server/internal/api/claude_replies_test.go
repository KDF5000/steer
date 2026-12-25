package api

import (
	"encoding/json"
	"testing"

	"github.com/KDF5000/relay"
)

func TestClaudeRepliesPreserveMainAnswerAndFollowUps(t *testing.T) {
	// Claude may emit a new result after each background task notification.
	// A result can arrive after another assistant message has already completed.
	var history runEventHistory
	for _, event := range []relay.Event{
		{AttemptID: "old", Sequence: 100, Type: claudeResultEvent, Data: json.RawMessage(`{"subtype":"success","result":"Previous attempt"}`)},
		{Sequence: 129, Type: "assistant.message.completed", Data: json.RawMessage(`{"text":"Checking the requirements."}`)},
		{Sequence: 369, Type: "assistant.message.completed", Data: json.RawMessage(`{"text":"Full estimate."}`)},
		{Sequence: 370, Type: claudeResultEvent, Data: json.RawMessage(`{"subtype":"success","result":"Full estimate."}`)},
		{Sequence: 569, Type: "assistant.message.completed", Data: json.RawMessage(`{"text":"Single-node follow-up."}`)},
		{Sequence: 646, Type: "assistant.message.completed", Data: json.RawMessage(`{"text":"Internal agent report."}`)},
		{Sequence: 647, Type: claudeResultEvent, Data: json.RawMessage(`{"subtype":"success","result":"Internal agent report.","parent_tool_use_id":"agent-tool"}`)},
		{Sequence: 658, Type: "assistant.message.completed", Data: json.RawMessage(`{"text":"Validation timing."}`)},
		{Sequence: 659, Type: claudeResultEvent, Data: json.RawMessage(`{"subtype":"success","result":"Single-node follow-up."}`)},
		{Sequence: 660, Type: claudeResultEvent, Data: json.RawMessage(`{"subtype":"success","result":"Full estimate."}`)},
		{Sequence: 661, Type: claudeResultEvent, Data: json.RawMessage(`{"subtype":"success","result":"Validation timing."}`)},
		{Sequence: 663, Type: "assistant.final.completed", Data: json.RawMessage(`{"text":"Validation timing."}`)},
		{Sequence: 667, Type: "run.succeeded"},
	} {
		if event.AttemptID == "" {
			event.AttemptID = "current"
		}
		history.add(event)
	}
	events := history.events()
	var run relay.Run
	if err := json.Unmarshal([]byte(`{"status":"succeeded","runtime":{"provider":"claude"},"attempt":{"id":"current"}}`), &run); err != nil {
		t.Fatal(err)
	}
	projected := projectClaudeReplies(run, events)
	const want = "Full estimate.\n\nSingle-node follow-up.\n\nValidation timing."
	if content, seq := visibleAssistantContent(run.Status, projected, nil); content != want || seq != 667 {
		t.Fatalf("content=%q sequence=%d", content, seq)
	}
	for _, event := range projected {
		if event.Type != "assistant.message.completed" {
			continue
		}
		var message struct{ Phase string }
		if err := json.Unmarshal(event.Data, &message); err != nil {
			t.Fatal(err)
		}
		wantFinal := event.Sequence == 369 || event.Sequence == 569 || event.Sequence == 658
		if (message.Phase == "final_answer") != wantFinal {
			t.Errorf("sequence %d phase=%q, want final=%v", event.Sequence, message.Phase, wantFinal)
		}
	}
	if content, _ := assistantContent(events); content != "Validation timing." {
		t.Fatalf("projection mutated the original events: %q", content)
	}
	run.Status = relay.RunFailed
	if content, _ := assistantContent(projectClaudeReplies(run, events)); content != "Validation timing." {
		t.Fatalf("rewrote a failed run: %q", content)
	}
}
