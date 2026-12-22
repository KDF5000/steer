package api

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
	lark "github.com/larksuite/oapi-sdk-go/v3"
	channeltypes "github.com/larksuite/oapi-sdk-go/v3/channel/types"
)

func (m *integrationManager) sendFeishuRuntimeApprovals(ctx context.Context, integration store.WorkspaceIntegration, client *lark.Client, bot channeltypes.Channel, msg *channeltypes.NormalizedMessage, task store.Task, threadKey string, projection runProjection, sent map[string]bool) error {
	run := projection.Run
	pending := pendingRunApprovals(run, projection.Events)
	if len(pending) == 0 {
		return nil
	}
	if msg.UserID == "" {
		return fmt.Errorf("missing Feishu task initiator")
	}
	granted, err := m.server.store.HasFeishuRuntimeApproval(ctx, integration.ID, task.ConversationID, msg.UserID)
	if err != nil {
		return err
	}
	for id := range pending {
		if sent[id] && !granted {
			delete(pending, id)
		}
	}
	if len(pending) == 0 {
		return nil
	}
	items, err := m.server.relay.Interactions(ctx, run.ID)
	if err != nil {
		return err
	}
	for _, item := range items {
		if !pending[item.ID] || !isLiveFeishuApproval(run, item) {
			continue
		}
		kind := "runtime_approval"
		response, canApprove := approvalResponse(item, true)
		if granted && canApprove {
			if _, err := m.server.relay.ResolveInteraction(ctx, item.ID, response); err != nil {
				return err
			}
			continue
		}
		if sent[item.ID] {
			continue
		}
		if !canApprove {
			kind = "runtime_reject_only"
		}
		snapshot := feishuCardContext{
			TaskID: task.ID, ConversationID: task.ConversationID, InitiatorOpenID: msg.UserID,
			InteractionID: item.ID, AttemptID: item.AttemptID, ChallengeKind: kind,
			ChallengeTitle: "Runtime 操作审批", ChallengeSummary: feishuRuntimeApprovalSummary(item),
		}
		encoded, _ := json.Marshal(snapshot)
		cardID := uuid.NewSHA1(uuid.NameSpaceURL, []byte("runtime-approval:"+integration.ID+":"+item.ID)).String()
		card, err := m.server.store.CreateIntegrationCard(ctx, store.IntegrationCard{
			ID: cardID, IntegrationID: integration.ID, ChatID: msg.ChatID, ThreadKey: threadKey,
			Kind: "challenge", Context: encoded,
		})
		if err != nil {
			return err
		}
		if card.MessageID == "" && card.ConsumedAt == nil {
			content := feishuRuntimeApprovalCard(card.ID, snapshot, "pending")
			result, err := m.sendFeishuReply(ctx, integration, client, bot, msg, threadKey, &channeltypes.SendInput{
				ChatID: msg.ChatID, ReplyMessageID: msg.MessageID, Card: content,
			})
			if err != nil {
				return err
			}
			if err := m.server.store.BindIntegrationCardMessage(ctx, card.ID, result.MessageID); err != nil {
				return err
			}
		}
		sent[item.ID] = true
	}
	return nil
}

func feishuRuntimeApprovalSummary(item relay.Interaction) string {
	var details struct {
		Command  string `json:"command"`
		CWD      string `json:"cwd"`
		Details  string `json:"details"`
		ToolCall struct {
			Title string `json:"title"`
		} `json:"toolCall"`
	}
	_ = json.Unmarshal(item.Data, &details)
	summary := strings.TrimSpace(item.Prompt)
	if details.ToolCall.Title != "" && !strings.Contains(summary, details.ToolCall.Title) {
		summary += "\n" + details.ToolCall.Title
	}
	if details.CWD != "" {
		summary += "\n目录：" + details.CWD
	}
	if details.Command != "" {
		summary += "\n命令：" + details.Command
	} else if details.Details != "" {
		summary += "\n参数：" + feishuLimit(details.Details, 1000)
	}
	return summary
}

func feishuRuntimeApprovalCard(id string, snapshot feishuCardContext, status string) string {
	return feishuChallengeCard(id, snapshot.ChallengeKind, snapshot.ChallengeTitle, "", snapshot.ChallengeSummary, "", snapshot.InitiatorOpenID, status, "")
}

func isLiveFeishuApproval(run relay.Run, item relay.Interaction) bool {
	return run.Status == relay.RunRunning && run.CancelRequestedAt == nil && item.RunID == run.ID &&
		item.AttemptID == run.Attempt.ID && item.Kind == relay.InteractionApproval && item.State == "pending"
}

func (m *integrationManager) resolveFeishuRuntimeApproval(ctx context.Context, integration store.WorkspaceIntegration, client *lark.Client, event *channeltypes.CardActionEvent, card store.IntegrationCard, snapshot feishuCardContext, action string) error {
	approved := action != "reject_challenge"
	allowSession := action == "approve_challenge_all"
	if snapshot.InitiatorOpenID == "" || event.Operator.OpenID != snapshot.InitiatorOpenID {
		return fmt.Errorf("仅任务发起人本人可以操作此审批卡片")
	}
	task, err := m.server.store.Task(ctx, integration.WorkspaceID, snapshot.TaskID)
	if err != nil {
		return err
	}
	if task.Source != "feishu" || task.ConversationID != snapshot.ConversationID {
		return fmt.Errorf("任务与此审批卡片不匹配")
	}
	run, err := m.server.relay.Run(ctx, task.RelayRunID)
	if err != nil {
		return err
	}
	items, err := m.server.relay.Interactions(ctx, run.ID)
	if err != nil {
		return err
	}
	for _, item := range items {
		if item.ID != snapshot.InteractionID || item.AttemptID != snapshot.AttemptID || !isLiveFeishuApproval(run, item) {
			continue
		}
		response, ok := approvalResponse(item, approved)
		if !ok {
			return fmt.Errorf("当前操作未提供单次批准选项")
		}
		if _, err := m.server.relay.ResolveInteraction(ctx, item.ID, response); err != nil {
			return err
		}
		_, _ = m.server.store.ConsumeIntegrationCard(ctx, card.ID)
		status := "rejected"
		if approved {
			status = "approved"
		}
		var grantErr error
		if allowSession {
			grantErr = m.server.store.GrantFeishuRuntimeApproval(ctx, integration.ID, task.ConversationID, snapshot.InitiatorOpenID)
			if grantErr == nil {
				status = "approved_all"
			}
		}
		_ = patchFeishuCard(ctx, client, card.MessageID, feishuRuntimeApprovalCard(card.ID, snapshot, status))
		if grantErr != nil {
			return fmt.Errorf("本次操作已批准，会话授权保存失败：%w", grantErr)
		}
		return nil
	}
	return fmt.Errorf("此审批已处理或任务已结束")
}
