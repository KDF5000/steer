package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
	channeltypes "github.com/larksuite/oapi-sdk-go/v3/channel/types"
)

type sandboxChallenge struct {
	ID              string
	Kind            string // "approval" | "url"
	Provider        string
	Title           string
	Summary         string
	AuthURL         string
	InitiatorOpenID string
	ConversationID  string
	Status          string // "pending" | "approved" | "rejected" | "expired"
	DecidedBy       string
	Reason          string
	ExpiresAt       time.Time
	done            chan struct{}
}

type sandboxChallengeHub struct {
	mu          sync.Mutex
	items       map[string]*sandboxChallenge
	autoApprove map[string]time.Time
}

func newSandboxChallengeHub() *sandboxChallengeHub {
	return &sandboxChallengeHub{
		items:       map[string]*sandboxChallenge{},
		autoApprove: map[string]time.Time{},
	}
}

func autoApproveKey(openID, conversationID string) string {
	openID = strings.TrimSpace(openID)
	conversationID = strings.TrimSpace(conversationID)
	if openID == "" || conversationID == "" {
		return ""
	}
	return openID + "\x00" + conversationID
}

func (h *sandboxChallengeHub) GrantAutoApprove(openID, conversationID string, ttl time.Duration) {
	key := autoApproveKey(openID, conversationID)
	if key == "" {
		return
	}
	if ttl <= 0 {
		ttl = 24 * time.Hour
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	for k, exp := range h.autoApprove {
		if now.After(exp) {
			delete(h.autoApprove, k)
		}
	}
	h.autoApprove[key] = now.Add(ttl)
}

func (h *sandboxChallengeHub) HasAutoApprove(openID, conversationID string) bool {
	key := autoApproveKey(openID, conversationID)
	if key == "" {
		return false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	exp, ok := h.autoApprove[key]
	if !ok {
		return false
	}
	if time.Now().After(exp) {
		delete(h.autoApprove, key)
		return false
	}
	return true
}

func (h *sandboxChallengeHub) Create(ch *sandboxChallenge) {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	for id, existing := range h.items {
		if now.After(existing.ExpiresAt.Add(10 * time.Minute)) {
			delete(h.items, id)
		}
	}
	ch.done = make(chan struct{})
	h.items[ch.ID] = ch
}

func (h *sandboxChallengeHub) Get(id string) (*sandboxChallenge, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch, ok := h.items[id]
	if !ok {
		return nil, false
	}
	if ch.Status == "pending" && time.Now().After(ch.ExpiresAt) {
		ch.Status = "expired"
		ch.Reason = "approval timed out"
		select {
		case <-ch.done:
		default:
			close(ch.done)
		}
	}
	return ch, true
}

func (h *sandboxChallengeHub) Resolve(id string, approved bool, decidedBy string) (*sandboxChallenge, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch, ok := h.items[id]
	if !ok {
		return nil, errors.New("授权请求不存在或已过期")
	}
	if ch.Status != "pending" {
		return ch, fmt.Errorf("授权请求已处理（状态：%s）", ch.Status)
	}
	if time.Now().After(ch.ExpiresAt) {
		ch.Status = "expired"
		ch.Reason = "approval timed out"
		close(ch.done)
		return ch, errors.New("授权请求已超时")
	}
	if approved {
		ch.Status = "approved"
	} else {
		ch.Status = "rejected"
		ch.Reason = "rejected by initiator"
	}
	ch.DecidedBy = decidedBy
	close(ch.done)
	return ch, nil
}

type sandboxRunTokenClaims struct {
	OpenID         string `json:"open_id"`
	RunID          string `json:"run_id"`
	ConversationID string `json:"conversation_id,omitempty"`
	Exp            int64  `json:"exp"`
}

func (s *Server) verifySandboxRunToken(ctx context.Context, rawToken string) (sandboxRunTokenClaims, error) {
	secret, err := s.resolveSteerProxyHMACSecret(ctx)
	if err != nil || strings.TrimSpace(secret) == "" {
		return sandboxRunTokenClaims{}, errors.New("sandbox hmac secret not configured")
	}
	payload, sigStr, ok := strings.Cut(strings.TrimSpace(rawToken), ".")
	if !ok || payload == "" || sigStr == "" {
		return sandboxRunTokenClaims{}, errors.New("malformed run token")
	}
	gotSig, err := base64.RawURLEncoding.DecodeString(sigStr)
	if err != nil {
		return sandboxRunTokenClaims{}, errors.New("invalid run token signature")
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(payload))
	if !hmac.Equal(gotSig, mac.Sum(nil)) {
		return sandboxRunTokenClaims{}, errors.New("invalid run token signature")
	}
	rawJSON, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return sandboxRunTokenClaims{}, errors.New("invalid run token payload")
	}
	var claims sandboxRunTokenClaims
	if err := json.Unmarshal(rawJSON, &claims); err != nil {
		return sandboxRunTokenClaims{}, errors.New("invalid run token json")
	}
	if strings.TrimSpace(claims.OpenID) == "" {
		return sandboxRunTokenClaims{}, errors.New("missing open_id in run token")
	}
	if claims.Exp > 0 && time.Now().Unix() > claims.Exp {
		return sandboxRunTokenClaims{}, errors.New("run token expired")
	}
	if claims.ConversationID == "" {
		claims.ConversationID = claims.RunID
	}
	return claims, nil
}

func (s *Server) createSandboxChallenge(w http.ResponseWriter, r *http.Request) {
	claims, err := s.verifySandboxRunToken(r.Context(), r.Header.Get("X-Relay-Run-Token"))
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": err.Error()})
		return
	}
	var in struct {
		Kind       string `json:"kind"`
		Provider   string `json:"provider"`
		Title      string `json:"title"`
		Summary    string `json:"summary"`
		AuthURL    string `json:"auth_url"`
		TimeoutSec int    `json:"timeout_sec"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.Summary) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "summary is required"})
		return
	}
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = "approval"
	}
	if kind != "approval" && kind != "url" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "kind must be approval or url"})
		return
	}
	if kind == "url" && strings.TrimSpace(in.AuthURL) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "auth_url is required for url challenge"})
		return
	}
	timeout := time.Duration(in.TimeoutSec) * time.Second
	if timeout <= 0 || timeout > 10*time.Minute {
		timeout = 2 * time.Minute
	}
	title := strings.TrimSpace(in.Title)
	if title == "" {
		if kind == "url" {
			title = "需要身份授权"
		} else {
			title = "高危操作审批"
		}
	}

	if kind == "approval" && s.challenges.HasAutoApprove(claims.OpenID, claims.ConversationID) {
		writeJSON(w, http.StatusOK, map[string]any{
			"id":         uuid.NewString(),
			"status":     "approved",
			"decided_by": claims.OpenID,
			"reason":     "auto-approved for session",
		})
		return
	}

	ch := &sandboxChallenge{
		ID:              uuid.NewString(),
		Kind:            kind,
		Provider:        strings.TrimSpace(in.Provider),
		Title:           title,
		Summary:         strings.TrimSpace(in.Summary),
		AuthURL:         strings.TrimSpace(in.AuthURL),
		InitiatorOpenID: claims.OpenID,
		ConversationID:  claims.ConversationID,
		Status:          "pending",
		ExpiresAt:       time.Now().Add(timeout),
	}
	s.challenges.Create(ch)

	if err := s.integrations.sendFeishuChallengeCard(r.Context(), ch); err != nil {
		_, _ = s.challenges.Resolve(ch.ID, false, "system")
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": fmt.Sprintf("could not deliver feishu challenge card: %v", err)})
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":     ch.ID,
		"status": ch.Status,
	})
}

func (s *Server) getSandboxChallenge(w http.ResponseWriter, r *http.Request) {
	claims, err := s.verifySandboxRunToken(r.Context(), r.Header.Get("X-Relay-Run-Token"))
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": err.Error()})
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	ch, ok := s.challenges.Get(id)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "challenge not found"})
		return
	}
	if ch.InitiatorOpenID != claims.OpenID || (ch.ConversationID != "" && claims.ConversationID != "" && ch.ConversationID != claims.ConversationID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "challenge does not match run token"})
		return
	}

	waitSec, _ := strconv.Atoi(r.URL.Query().Get("wait"))
	if waitSec > 30 {
		waitSec = 30
	}
	if waitSec > 0 && ch.Status == "pending" {
		timer := time.NewTimer(time.Duration(waitSec) * time.Second)
		defer timer.Stop()
		select {
		case <-ch.done:
		case <-timer.C:
		case <-r.Context().Done():
			return
		}
		ch, _ = s.challenges.Get(id)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"id":         ch.ID,
		"status":     ch.Status,
		"decided_by": ch.DecidedBy,
		"reason":     ch.Reason,
	})
}

func (m *integrationManager) sendFeishuChallengeCard(ctx context.Context, ch *sandboxChallenge) error {
	if strings.TrimSpace(ch.ConversationID) == "" {
		return errors.New("conversation_id is missing in run token")
	}
	conv, err := m.server.store.IntegrationConversationByConversationID(ctx, ch.ConversationID)
	if err != nil {
		return fmt.Errorf("lookup feishu conversation %s: %w", ch.ConversationID, err)
	}
	m.mu.Lock()
	running := m.connections[conv.IntegrationID]
	m.mu.Unlock()
	if running == nil || running.channel == nil {
		return fmt.Errorf("feishu integration %s is not connected", conv.IntegrationID)
	}

	snapshot, _ := json.Marshal(feishuCardContext{
		ConversationID:    ch.ConversationID,
		ChallengeID:       ch.ID,
		InitiatorOpenID:   ch.InitiatorOpenID,
		ChallengeKind:     ch.Kind,
		ChallengeTitle:    ch.Title,
		ChallengeProvider: ch.Provider,
		ChallengeSummary:  ch.Summary,
		ChallengeAuthURL:  ch.AuthURL,
	})
	card, err := m.server.store.CreateIntegrationCard(ctx, store.IntegrationCard{
		IntegrationID: conv.IntegrationID,
		ChatID:        conv.ChatID,
		ThreadKey:     conv.ThreadKey,
		Kind:          "challenge",
		Context:       snapshot,
	})
	if err != nil {
		return err
	}
	content := feishuChallengeCard(card.ID, ch.Kind, ch.Title, ch.Provider, ch.Summary, ch.AuthURL, ch.InitiatorOpenID, "pending", "")
	var result *channeltypes.SendResult
	if replyTarget := m.feishuChallengeReplyTarget(ctx, running.integration, conv); replyTarget != "" && running.client != nil {
		replyMsg := &channeltypes.NormalizedMessage{
			MessageID: replyTarget,
			ChatID:    conv.ChatID,
			ChatType:  "group",
		}
		result, err = m.sendFeishuReply(ctx, running.integration, running.client, running.channel, replyMsg, conv.ThreadKey, &channeltypes.SendInput{
			ChatID:         conv.ChatID,
			ReplyMessageID: replyTarget,
			Card:           content,
		})
	} else {
		result, err = running.channel.Send(ctx, &channeltypes.SendInput{
			ChatID: conv.ChatID,
			Card:   content,
		})
	}
	if err != nil {
		return err
	}
	return m.server.store.BindIntegrationCardMessage(ctx, card.ID, result.MessageID)
}

func (m *integrationManager) feishuChallengeReplyTarget(ctx context.Context, integration store.WorkspaceIntegration, conv store.IntegrationConversation) string {
	threadKey := strings.TrimSpace(conv.ThreadKey)
	if threadKey == "" || threadKey == "p2p" {
		return ""
	}
	if strings.HasPrefix(threadKey, "thread:") {
		candidate := strings.TrimSpace(strings.TrimPrefix(threadKey, "thread:"))
		if strings.HasPrefix(candidate, "om_") {
			return candidate
		}
	}
	if conv.ActiveTaskID != nil && integration.WorkspaceID != "" && m.server != nil && m.server.store != nil {
		if task, err := m.server.store.Task(ctx, integration.WorkspaceID, *conv.ActiveTaskID); err == nil && len(task.Metadata) > 0 {
			var meta struct {
				MessageID string `json:"messageId"`
			}
			if json.Unmarshal(task.Metadata, &meta) == nil && strings.TrimSpace(meta.MessageID) != "" {
				return strings.TrimSpace(meta.MessageID)
			}
		}
	}
	return ""
}
