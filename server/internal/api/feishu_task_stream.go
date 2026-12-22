package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"time"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
	lark "github.com/larksuite/oapi-sdk-go/v3"
	channeltypes "github.com/larksuite/oapi-sdk-go/v3/channel/types"
)

type feishuLiveReply struct{ MessageID, Token, Content string }

func (m *integrationManager) startFeishuTaskCard(ctx context.Context, integration store.WorkspaceIntegration, client *lark.Client, bot channeltypes.Channel, msg *channeltypes.NormalizedMessage, task store.Task, threadKey string, projection runProjection, notice string) (*feishuLiveReply, error) {
	snapshot, _ := json.Marshal(feishuCardContext{TaskID: task.ID, ConversationID: task.ConversationID})
	card, err := m.server.store.CreateIntegrationCard(ctx, store.IntegrationCard{IntegrationID: integration.ID, ChatID: msg.ChatID, ThreadKey: threadKey, Kind: "task", Context: snapshot})
	if err != nil {
		return nil, err
	}
	content := feishuExecutionCardWithDuration(string(projection.Run.Status), projection.Events, "", card.ID, notice, feishuRunDuration(projection.Run, time.Now()))
	result, err := m.sendFeishuReply(ctx, integration, client, bot, msg, threadKey, &channeltypes.SendInput{ChatID: msg.ChatID, ReplyMessageID: msg.MessageID, Card: content})
	if err != nil {
		return nil, err
	}
	if err := m.server.store.BindIntegrationCardMessage(ctx, card.ID, result.MessageID); err != nil {
		return nil, err
	}
	return &feishuLiveReply{MessageID: result.MessageID, Token: card.ID, Content: content}, nil
}

func feishuTaskAnswer(projection runProjection) string {
	if projection.Run.Status == relay.RunSucceeded {
		if answer := strings.TrimSpace(projection.Content); answer != "" {
			return answer
		}
		return "任务已完成。"
	}
	answer := "任务" + feishuStatusText(string(projection.Run.Status))
	if projection.Error != nil {
		answer += "：" + *projection.Error
	}
	return answer
}

func (m *integrationManager) watchFeishuTask(ctx context.Context, integration store.WorkspaceIntegration, client *lark.Client, bot channeltypes.Channel, msg *channeltypes.NormalizedMessage, task store.Task, eventID, threadKey, notice string) error {
	var reply *feishuLiveReply
	cardFailed := false
	nextApprovalCheck := time.Time{}
	sentApprovals := map[string]bool{}
	var lastPatchAt time.Time
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		projection, err := m.server.syncRelayRun(ctx, integration.WorkspaceID, task.RelayRunID)
		if err != nil {
			return err
		}
		done := terminal(projection.Run.Status)
		if projection.Run.Status == relay.RunRunning && projection.Run.CancelRequestedAt == nil && time.Now().After(nextApprovalCheck) {
			if err := m.sendFeishuRuntimeApprovals(ctx, integration, client, bot, msg, task, threadKey, projection, sentApprovals); err != nil {
				nextApprovalCheck = time.Now().Add(5 * time.Second)
				slog.Warn("Could not deliver Feishu runtime approval", "task_id", task.ID, "error", err)
			}
		}
		answer := ""
		if done {
			answer = feishuTaskAnswer(projection)
		} else if integration.StreamReplies {
			answer = strings.TrimSpace(feishuFinalContent(projection.Events))
		}
		if reply == nil && !cardFailed {
			reply, err = m.startFeishuTaskCard(ctx, integration, client, bot, msg, task, threadKey, projection, notice)
			if err != nil {
				cardFailed = true
				slog.Warn("Could not create Feishu task card", "task_id", task.ID, "error", err)
			} else {
				lastPatchAt = time.Now()
			}
		}
		if reply != nil && !cardFailed {
			content := feishuExecutionCardWithDuration(string(projection.Run.Status), projection.Events, answer, reply.Token, notice, feishuRunDuration(projection.Run, time.Now()))
			if content != reply.Content && (done || time.Since(lastPatchAt) >= 3*time.Second) {
				var patchErr error
				attempts := 1
				if done {
					attempts = 4
				}
				for attempt := 0; attempt < attempts; attempt++ {
					if attempt > 0 {
						select {
						case <-ctx.Done():
							return ctx.Err()
						case <-time.After(time.Duration(attempt) * 800 * time.Millisecond):
						}
					}
					patchErr = patchFeishuCard(ctx, client, reply.MessageID, content)
					if patchErr == nil || !strings.Contains(patchErr.Error(), "230429") {
						break
					}
				}
				if patchErr != nil {
					if !done && strings.Contains(patchErr.Error(), "230429") {
						// Transient rate limit on intermediate update; keep trying on later ticks.
						lastPatchAt = time.Now()
					} else {
						cardFailed = true
						slog.Warn("Could not update Feishu task card", "task_id", task.ID, "error", patchErr)
					}
				} else {
					reply.Content = content
					lastPatchAt = time.Now()
				}
			}
		}
		if done {
			status := "succeeded"
			if projection.Run.Status != relay.RunSucceeded {
				status = "failed"
			}
			if err := m.server.store.UpdateIntegrationEvent(ctx, integration.ID, eventID, status, &task.ID, projection.Error); err != nil {
				return err
			}
			// Completion must not overwrite a newer conversation/project/model
			// choice made while a terminal Run was still being projected.
			if err := m.server.store.ClearIntegrationActiveTask(ctx, integration.ID, msg.ChatID, threadKey, task.ID); err != nil {
				return err
			}
			// Preserve complete long answers when the process card's byte budget
			// requires truncation, and fall back if card APIs are unavailable.
			if cardFailed || len(answer) > 12<<10 {
				fallbackAnswer := answer
				if cardFailed && strings.TrimSpace(notice) != "" {
					fallbackAnswer = strings.TrimSpace(notice) + "\n\n" + answer
				}
				_, err := m.sendFeishuReply(ctx, integration, client, bot, msg, threadKey, &channeltypes.SendInput{ChatID: msg.ChatID, ReplyMessageID: msg.MessageID, Markdown: fallbackAnswer})
				return err
			}
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}
