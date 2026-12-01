package api

import (
	"strings"
	"testing"
	"time"

	"github.com/KDF5000/relay"
)

func TestFeishuTranscriptKeepsMessagesAndGroupsInterveningTools(t *testing.T) {
	message := "我先检查接入逻辑。\n\n" + strings.Repeat("保留 Agent 原本的过程消息。", 14)
	process := feishuProcess{Items: []*feishuActivity{
		{ID: "message", Type: "agentmessage", Text: message},
		{ID: "command1", Tool: true, Type: "commandexecution", Title: "rg feishu server", Status: "completed"},
		{ID: "command2", Tool: true, Type: "commandexecution", Title: "cat server/go.mod", Status: "completed"},
		{ID: "thinking", Type: "reasoning", Text: "Inspecting files in the directory"},
		{ID: "command3", Tool: true, Type: "commandexecution", Title: "go test", Status: "completed"},
		{ID: "file", Tool: true, Type: "filechange", Text: `[{"path":"server/feishu.go"}]`, Status: "completed"},
		{ID: "active", Tool: true, Type: "commandexecution", Title: "go vet", Status: "running"},
	}}
	items := feishuProcessTranscript(process)
	if len(items) != 5 {
		t.Fatalf("transcript has %d blocks, want 5: %v", len(items), items)
	}
	if items[0]["tag"] != "markdown" || items[0]["content"] != message {
		t.Fatal("Agent message was rewritten, prefixed or flattened")
	}
	group := items[1]
	if group["tag"] != "collapsible_panel" || group["expanded"] != false || feishuRecord(feishuRecord(group["header"])["title"])["content"] != "执行了 2 条命令" {
		t.Fatalf("tool block should collapse into command count: %v", group)
	}
	if strings.Contains(feishuRecord(feishuRecord(group["header"])["title"])["content"].(string), "rg") {
		t.Fatal("tool details leaked into group heading")
	}
	if items[2]["content"] != "<font color='grey'>正在查看相关文件与目录…</font>" {
		t.Fatalf("reasoning differs from Web status: %v", items[2])
	}
	if feishuRecord(feishuRecord(items[3]["header"])["title"])["content"] != "执行了 1 条命令 · 修改了文件" {
		t.Fatalf("second action group = %v", items[3])
	}
	if !strings.Contains(items[4]["content"].(string), "go vet") || !strings.Contains(items[4]["content"].(string), "正在执行命令") {
		t.Fatal("active tool should remain visible outside completed group")
	}
}

func TestFeishuToolGroupStaysStableAsActionsFinish(t *testing.T) {
	first := &feishuActivity{ID: "command1", Type: "commandexecution", Tool: true, Title: "pwd", Status: "completed"}
	before := feishuProcessTranscript(feishuProcess{Items: []*feishuActivity{first}})
	after := feishuProcessTranscript(feishuProcess{Items: []*feishuActivity{first, {ID: "command2", Type: "toolcall", Tool: true, Title: "Bash", Text: `{"command":"ls"}`, Status: "completed"}}})
	if before[0]["element_id"] != after[0]["element_id"] {
		t.Fatal("group identity changed as new tools completed")
	}
	if feishuRecord(feishuRecord(after[0]["header"])["title"])["content"] != "执行了 2 条命令" {
		t.Fatal("raw Bash tool should count as command")
	}
}

func TestFeishuReasoningDescriptionMatchesWebCategories(t *testing.T) {
	for _, test := range []struct{ input, want string }{
		{"Ready to provide a final answer", "正在整理最终回复…"},
		{"Inspect the build and test results", "正在检查构建与测试状态…"},
		{"Check relay events", "正在分析 Relay 执行链路与事件流…"},
		{"Inspect PostgreSQL migration", "正在追踪数据流与存储层…"},
		{"Inspect frontend components", "正在查看前端界面实现…"},
		{"Review the repository architecture", "正在了解项目结构与关键文件…"},
	} {
		if got := feishuReasoningDescription(test.input); got != test.want {
			t.Fatalf("%q: got %q, want %q", test.input, got, test.want)
		}
	}
}

func TestFeishuToolDetailsUseCompactSingleLineWithoutCompletionNoise(t *testing.T) {
	row := feishuToolDetailElement(&feishuActivity{Type: "commandexecution", Tool: true, Title: "go test ./...", Status: "completed"})
	if row["content"] != "<font color='grey'>✓ 运行测试 · go test ./...</font>" {
		t.Fatalf("tool row = %v", row)
	}
	row = feishuToolDetailElement(&feishuActivity{Type: "commandexecution", Tool: true, Title: "go test ./...", Status: "failed", Output: "setup logs\nerror: test assertion failed\nstack trace"})
	if got := row["content"].(string); !strings.Contains(got, "错误：error:") || strings.Contains(got, "stack trace") {
		t.Fatalf("error row = %s", got)
	}
}

func TestFeishuToolDetailsIgnoreFalsePositiveFailuresAndCompactCommands(t *testing.T) {
	// 1. JSON success payload with non-zero exit code (e.g. bytedcli horus) must not be marked failed.
	row := feishuToolDetailElement(&feishuActivity{
		Type:   "commandexecution",
		Tool:   true,
		Title:  "bytedcli --json horus --base-url https://horus.byted.org cluster config --id 2450",
		Status: "failed",
		Output: `{"status":"success","data":{"data":{"cluster":"bs_krypton"}},"error":null,"context":{"status_code":200}}`,
	})
	got := row["content"].(string)
	if !strings.Contains(got, "✓ 查询 Horus · cluster config --id 2450") || strings.Contains(got, "失败") || strings.Contains(got, "错误：") {
		t.Fatalf("expected JSON success to render as clean completed Horus query, got: %s", got)
	}

	// 2. Skill cache hash paths should collapse cleanly without exposing 64-char hashes or 'cat'.
	row = feishuToolDetailElement(&feishuActivity{
		Type:   "commandexecution",
		Tool:   true,
		Title:  "cat /data00/kongdefei/.cache/relay/skills/6505d3a13b5f13373e4a8a8916dbef0011223344556677889900aabbccddeeff/bytedance-horus/SKILL.md",
		Status: "completed",
	})
	got = row["content"].(string)
	if !strings.Contains(got, "✓ 读取技能 · bytedance-horus/SKILL.md") || strings.Contains(got, "6505d3a1") || strings.Contains(got, "cat ") {
		t.Fatalf("expected clean skill read line, got: %s", got)
	}

	// 3. Environment check command should render cleanly.
	row = feishuToolDetailElement(&feishuActivity{
		Type:   "commandexecution",
		Tool:   true,
		Title:  "command -v bytedcli codebase lark-cli git",
		Status: "completed",
	})
	if got := row["content"].(string); !strings.Contains(got, "✓ 检查环境 · bytedcli, codebase, lark-cli, git") {
		t.Fatalf("expected clean env check line, got: %s", got)
	}

	// 4. Multi-line command error should indicate multi-line count and pick the real trailing error,
	//    not "plugins, and exceptions" from earlier help text.
	row = feishuToolDetailElement(&feishuActivity{
		Type:   "commandexecution",
		Tool:   true,
		Title:  "bytedcli --help\nrelay-shim --help",
		Status: "failed",
		Output: "Usage: bytedcli [options]\n  plugins, and exceptions\ntool \"--help\" is not allowed\n",
	})
	got = row["content"].(string)
	if !strings.Contains(got, "等 2 条") {
		t.Fatalf("expected multi-line indicator, got: %s", got)
	}
	if !strings.Contains(got, `错误：tool "--help" is not allowed`) || strings.Contains(got, "plugins, and exceptions") {
		t.Fatalf("expected trailing real error, got: %s", got)
	}

	// 5. rg exit code 1 with empty output is "no matches", not failure.
	events := []relay.Event{{
		Sequence: 1,
		Type:     "runtime.trae.item.completed",
		Data:     []byte(`{"item":{"id":"cmd1","type":"commandExecution","command":"rg -n 'missing' .","status":"failed","exitCode":1,"aggregatedOutput":""}}`),
	}}
	proc := feishuRuntimeProcess(events)
	if len(proc.Items) != 1 || proc.Items[0].Status != "completed" {
		t.Fatalf("expected empty-output rg exit 1 to normalize to completed, got: %+v", proc.Items)
	}
}

func TestFeishuFormatAndCardDuration(t *testing.T) {
	if got := feishuFormatDuration(0); got != "" {
		t.Fatalf("0s -> %q", got)
	}
	if got := feishuFormatDuration(400 * time.Millisecond); got != "<1s" {
		t.Fatalf("400ms -> %q", got)
	}
	if got := feishuFormatDuration(12 * time.Second); got != "12s" {
		t.Fatalf("12s -> %q", got)
	}
	if got := feishuFormatDuration(83 * time.Second); got != "1m 23s" {
		t.Fatalf("83s -> %q", got)
	}
	if got := feishuFormatDuration(120 * time.Second); got != "2m" {
		t.Fatalf("120s -> %q", got)
	}

	start := time.Date(2026, 12, 1, 14, 0, 0, 0, time.UTC)
	end := start.Add(83 * time.Second)
	run := relay.Run{Status: relay.RunSucceeded, StartedAt: &start, CompletedAt: &end}
	if d := feishuRunDuration(run, end.Add(10*time.Second)); d != 83*time.Second {
		t.Fatalf("completed duration = %v, want 83s", d)
	}
	card := feishuExecutionCardWithDuration("succeeded", nil, "done", "tok", "", 83*time.Second)
	if !strings.Contains(card, "任务已完成 · 1m 23s") {
		t.Fatalf("expected card header with duration, got: %s", card)
	}
}
