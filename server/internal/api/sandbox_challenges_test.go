package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestSandboxChallengeHubResolve(t *testing.T) {
	hub := newSandboxChallengeHub()
	ch := &sandboxChallenge{
		ID:              "ch-1",
		Kind:            "approval",
		Provider:        "codebase",
		Title:           "高危操作审批",
		Summary:         "codebase mr merge 42",
		InitiatorOpenID: "ou_alice",
		ConversationID:  "conv_1",
		Status:          "pending",
		ExpiresAt:       time.Now().Add(time.Minute),
	}
	hub.Create(ch)

	done := make(chan string, 1)
	go func() {
		<-ch.done
		got, _ := hub.Get("ch-1")
		done <- got.Status
	}()

	resolved, err := hub.Resolve("ch-1", true, "ou_alice")
	if err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	if resolved.Status != "approved" || resolved.DecidedBy != "ou_alice" {
		t.Fatalf("unexpected resolved state: %+v", resolved)
	}
	if status := <-done; status != "approved" {
		t.Fatalf("expected waiter to see approved, got %s", status)
	}
	// Second resolve must be rejected.
	if _, err := hub.Resolve("ch-1", false, "ou_alice"); err == nil {
		t.Fatal("expected error on duplicate resolve")
	}
}

func TestFeishuChallengeCardFormats(t *testing.T) {
	approvalJSON := feishuChallengeCard("card-1", "approval", "高危操作审批", "codebase", "codebase mr merge 42", "", "ou_alice", "pending", "")
	var parsed map[string]any
	if err := json.Unmarshal([]byte(approvalJSON), &parsed); err != nil {
		t.Fatalf("invalid approval card json: %v", err)
	}
	if !strings.Contains(approvalJSON, "approve_challenge") || !strings.Contains(approvalJSON, "reject_challenge") {
		t.Fatalf("expected approve/reject callbacks in approval card: %s", approvalJSON)
	}

	urlJSON := feishuChallengeCard("card-2", "url", "身份授权", "codebase-cli", "需要完成 Kerberos 授权", "https://auth.example.com/login", "ou_alice", "pending", "")
	if !strings.Contains(urlJSON, "open_url") || !strings.Contains(urlJSON, "https://auth.example.com/login") {
		t.Fatalf("expected open_url button in url card: %s", urlJSON)
	}

	doneJSON := feishuChallengeCard("card-1", "approval", "高危操作审批", "codebase", "codebase mr merge 42", "", "ou_alice", "approved", "ou_alice")
	if strings.Contains(doneJSON, "approve_challenge") || !strings.Contains(doneJSON, "已批准") {
		t.Fatalf("expected resolved card without action buttons: %s", doneJSON)
	}
}
