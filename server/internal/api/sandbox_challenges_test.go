package api

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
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
	if !strings.Contains(approvalJSON, "approve_challenge") || !strings.Contains(approvalJSON, "approve_challenge_all") || !strings.Contains(approvalJSON, "reject_challenge") {
		t.Fatalf("expected approve/allow-all/reject callbacks in approval card: %s", approvalJSON)
	}
	if strings.Contains(approvalJSON, "```") {
		t.Fatalf("approval card should not use non-wrapping fenced code block: %s", approvalJSON)
	}

	sshSummary := "目标主机：tiger@dc0e-p0-td-n022.byted.org\n原因：命令 \"rm\" 不在只读白名单内\n命令：test -d /tmp/foo_bar && rm -r -- /tmp/*"
	formattedSSH := formatFeishuApprovalSummary(sshSummary)
	if !strings.Contains(formattedSSH, "**目标主机**：`tiger@dc0e-p0-td-n022.byted.org`") {
		t.Fatalf("expected structured host line: %s", formattedSSH)
	}
	if !strings.Contains(formattedSSH, `> test -d /tmp/foo\_bar && rm -r -- /tmp/\*`) {
		t.Fatalf("expected escaped wrapped command: %s", formattedSSH)
	}
	sshJSON := feishuChallengeCard("card-ssh", "approval", "线上主机操作审批", "ssh", sshSummary, "", "ou_alice", "pending", "")
	if strings.Contains(sshJSON, "```") {
		t.Fatalf("ssh approval card should not use fenced code block: %s", sshJSON)
	}

	urlJSON := feishuChallengeCard("card-2", "url", "身份授权", "codebase-cli", "需要完成 Kerberos 授权", "https://auth.example.com/login", "ou_alice", "pending", "")
	if !strings.Contains(urlJSON, "open_url") || !strings.Contains(urlJSON, "https://auth.example.com/login") {
		t.Fatalf("expected open_url button in url card: %s", urlJSON)
	}
	if strings.Contains(urlJSON, "approve_challenge_all") {
		t.Fatalf("url card must not show allow-all button: %s", urlJSON)
	}

	doneJSON := feishuChallengeCard("card-1", "approval", "高危操作审批", "codebase", "codebase mr merge 42", "", "ou_alice", "approved", "ou_alice")
	if strings.Contains(doneJSON, "approve_challenge") || !strings.Contains(doneJSON, "已批准") {
		t.Fatalf("expected resolved card without action buttons: %s", doneJSON)
	}

	doneAllJSON := feishuChallengeCard("card-1", "approval", "高危操作审批", "ssh", sshSummary, "", "ou_alice", "approved_all", "ou_alice")
	if strings.Contains(doneAllJSON, "approve_challenge") || !strings.Contains(doneAllJSON, "本会话后续非白名单命令将自动放行") {
		t.Fatalf("expected approved_all status text: %s", doneAllJSON)
	}

	// Long path list should collapse into concise preview + collapsible_panel.
	longPaths := "目标主机：tiger@fdbd:dc07:3:8::25\n原因：命令 \"bash\" 不在只读白名单内\n命令：bash -s -- --start 2026-12-03 --end 2026-12-03 -- " +
		"/opt/tiger/bytestore/rootserver/byterpc.log.ERROR.001 " +
		"/opt/tiger/bytestore/rootserver/byterpc.log.ERROR.002 " +
		"/opt/tiger/bytestore/rootserver/byterpc.log.ERROR.003 " +
		"/opt/tiger/bytestore/rootserver/byterpc.log.ERROR.004 " +
		"/opt/tiger/bytestore/rootserver/byterpc.log.ERROR.005"
	longCard := feishuChallengeCard("card-long", "approval", "线上主机操作审批", "ssh", longPaths, "", "ou_alice", "pending", "")
	if !strings.Contains(longCard, "等共 5 个路径") || !strings.Contains(longCard, "collapsible_panel") {
		t.Fatalf("expected collapsed path preview and collapsible_panel: %s", longCard)
	}

	// Multi-line python script should highlight first meaningful line and fold full script.
	pySummary := "目标主机：tiger@host1\n原因：命令 \"python3\" 不在只读白名单内\n命令：python3 -c '\nimport os\nimport sys\n# comment\nprint(os.listdir(\"/tmp\"))\n'"
	pyCard := feishuChallengeCard("card-py", "approval", "线上主机操作审批", "ssh", pySummary, "", "ou_alice", "pending", "")
	if !strings.Contains(pyCard, "内联脚本") || !strings.Contains(pyCard, "print(os.listdir") || !strings.Contains(pyCard, "查看完整脚本") {
		t.Fatalf("expected python script highlight and collapsible panel: %s", pyCard)
	}
}

func TestSandboxChallengeHubAutoApprove(t *testing.T) {
	hub := newSandboxChallengeHub()
	if hub.HasAutoApprove("ou_alice", "conv_1") {
		t.Fatal("expected false before grant")
	}
	hub.GrantAutoApprove("ou_alice", "conv_1", time.Minute)
	if !hub.HasAutoApprove("ou_alice", "conv_1") {
		t.Fatal("expected true after grant")
	}
	if hub.HasAutoApprove("ou_alice", "conv_2") {
		t.Fatal("grant must be scoped to conversation")
	}
	if hub.HasAutoApprove("ou_bob", "conv_1") {
		t.Fatal("grant must be scoped to initiator")
	}
}

func TestFeishuChallengeReplyTarget(t *testing.T) {
	m := newIntegrationManager(nil)
	if got := m.feishuChallengeReplyTarget(context.Background(), store.WorkspaceIntegration{}, store.IntegrationConversation{ThreadKey: "p2p"}); got != "" {
		t.Fatalf("p2p should not target a thread message, got %q", got)
	}
	if got := m.feishuChallengeReplyTarget(context.Background(), store.WorkspaceIntegration{}, store.IntegrationConversation{ThreadKey: "thread:om_root123"}); got != "om_root123" {
		t.Fatalf("expected om_root123, got %q", got)
	}
	if got := m.feishuChallengeReplyTarget(context.Background(), store.WorkspaceIntegration{}, store.IntegrationConversation{ThreadKey: "thread:omt_non_msg"}); got != "" {
		t.Fatalf("expected empty fallback without store, got %q", got)
	}
}
