package api

import (
	"encoding/json"
	"slices"
	"strings"

	"github.com/KDF5000/relay"
)

const claudeResultEvent = "runtime.claude.result"

// Older Relay nodes replace the main Claude reply when background task
// notifications produce more results in the same execution.
func projectClaudeReplies(run relay.Run, events []relay.Event) []relay.Event {
	if run.Status != relay.RunSucceeded || run.Runtime.Provider != "claude" {
		return events
	}
	finalIndex := slices.IndexFunc(events, func(event relay.Event) bool {
		return event.AttemptID == run.Attempt.ID && event.Type == "assistant.final.completed"
	})
	if finalIndex < 0 {
		return events
	}
	replies := make([]string, 0, 3)
	replyTexts := map[string]bool{}
	lastReply := ""
	for _, event := range events[:finalIndex] {
		if event.AttemptID != run.Attempt.ID || event.Type != claudeResultEvent {
			continue
		}
		var result struct {
			Text          string `json:"result"`
			Subtype       string `json:"subtype"`
			IsError       bool   `json:"is_error"`
			ParentToolUse string `json:"parent_tool_use_id"`
		}
		if json.Unmarshal(event.Data, &result) != nil || result.Subtype != "success" || result.IsError || result.ParentToolUse != "" {
			continue
		}
		lastReply = strings.TrimSpace(result.Text)
		if lastReply != "" && !replyTexts[lastReply] {
			replyTexts[lastReply] = true
			replies = append(replies, lastReply)
		}
	}
	if len(replies) < 2 {
		return events
	}
	combined := strings.Join(replies, "\n\n")
	var final map[string]any
	if json.Unmarshal(events[finalIndex].Data, &final) != nil {
		return events
	}
	text, _ := final["text"].(string)
	if text != lastReply && text != combined {
		return events
	}

	projected := slices.Clone(events)
	final["text"] = combined
	projected[finalIndex].Data, _ = json.Marshal(final)
	for i, event := range events[:finalIndex] {
		if event.AttemptID != run.Attempt.ID || event.Type != "assistant.message.completed" {
			continue
		}
		var message map[string]any
		if json.Unmarshal(event.Data, &message) != nil {
			continue
		}
		text, _ := message["text"].(string)
		if replyTexts[strings.TrimSpace(text)] {
			message["phase"] = "final_answer"
			projected[i].Data, _ = json.Marshal(message)
		}
	}
	return projected
}
