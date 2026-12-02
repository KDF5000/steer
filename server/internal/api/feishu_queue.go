package api

import (
	"context"
	"fmt"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
	lark "github.com/larksuite/oapi-sdk-go/v3"
	channeltypes "github.com/larksuite/oapi-sdk-go/v3/channel/types"
)

type feishuQueuedTask struct {
	ctx         context.Context
	integration store.WorkspaceIntegration
	apiClient   *lark.Client
	bot         channeltypes.Channel
	msg         *channeltypes.NormalizedMessage
	eventID     string
	threadKey   string
	prompt      string
}

type feishuConvQueue struct {
	active bool
	items  []feishuQueuedTask
}

func feishuConversationQueueKey(integrationID, chatID, threadKey string) string {
	return integrationID + "\x00" + chatID + "\x00" + threadKey
}

// enqueueOrStartFeishuTask acquires the exclusive execution slot for a Feishu
// conversation. If another task is already running for the same conversation,
// item is appended to its FIFO queue and (false, position) is returned.
func (m *integrationManager) enqueueOrStartFeishuTask(key string, item feishuQueuedTask) (runNow bool, position int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.queues == nil {
		m.queues = map[string]*feishuConvQueue{}
	}
	q := m.queues[key]
	if q == nil {
		q = &feishuConvQueue{active: true}
		m.queues[key] = q
		return true, 0
	}
	if !q.active {
		q.active = true
		return true, 0
	}
	q.items = append(q.items, item)
	return false, len(q.items)
}

// popNextFeishuTask pops the next queued task for key, or releases the slot and
// deletes the queue entry when no items remain.
func (m *integrationManager) popNextFeishuTask(key string) (feishuQueuedTask, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	q := m.queues[key]
	if q == nil || len(q.items) == 0 {
		delete(m.queues, key)
		return feishuQueuedTask{}, false
	}
	next := q.items[0]
	q.items = q.items[1:]
	return next, true
}

func (m *integrationManager) runFeishuTaskQueue(key string, first feishuQueuedTask, execFn func(feishuQueuedTask)) {
	current := first
	for {
		if current.ctx == nil || current.ctx.Err() == nil {
			execFn(current)
		}
		next, ok := m.popNextFeishuTask(key)
		if !ok {
			return
		}
		current = next
	}
}

func (m *integrationManager) enqueueOrRunFeishuTask(item feishuQueuedTask) {
	key := feishuConversationQueueKey(item.integration.ID, item.msg.ChatID, item.threadKey)
	runNow, pos := m.enqueueOrStartFeishuTask(key, item)
	if !runNow {
		_, _ = m.sendFeishuReply(
			context.Background(),
			item.integration,
			item.apiClient,
			item.bot,
			item.msg,
			item.threadKey,
			&channeltypes.SendInput{
				ChatID:         item.msg.ChatID,
				ReplyMessageID: item.msg.MessageID,
				Text:           fmt.Sprintf("⏳ 当前有任务正在执行，已加入排队（第 %d 位），完成后将自动执行。", pos),
			},
		)
		return
	}
	m.runFeishuTaskQueue(key, item, m.executeFeishuTaskMessage)
}

func (m *integrationManager) waitWhileConversationBusy(ctx context.Context, pollInterval time.Duration) error {
	if pollInterval <= 0 {
		pollInterval = 2 * time.Second
	}
	timer := time.NewTimer(pollInterval)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
