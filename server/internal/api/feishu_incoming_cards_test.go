package api

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	lark "github.com/larksuite/oapi-sdk-go/v3"
)

func TestFeishuInteractiveMessageProjection(t *testing.T) {
	content := `{"title":"[critical] MS 无主","elements":[[{"tag":"text","text":"服务: "},{"tag":"text","text":"storage.test.alarm"}],[{"tag":"text","text":"Tags: cluster_name: test_cluster"}],[{"tag":"text","text":"Vars: count: 2; sum_leader: 0"}],[{"tag":"text","text":"报警时间: 2026-12-01 12:16:32"}],[{"tag":"a","text":"查看详情","href":"https://example.test/alarm?id=123&region=test"}],[{"tag":"hr"}],[{"tag":"text","text":"备注: 已确认"}]]}`
	text, resources := parseFeishuMessageContent("interactive", content)
	for _, expected := range []string{"[critical] MS 无主", "服务: storage.test.alarm", "cluster_name: test_cluster", "count: 2; sum_leader: 0", "2026-12-01 12:16:32", "[查看详情](https://example.test/alarm?id=123&region=test)", "备注: 已确认"} {
		if !strings.Contains(text, expected) {
			t.Fatalf("missing %q in %q", expected, text)
		}
	}
	if strings.Contains(text, "[interactive card]") || len(resources) != 0 {
		t.Fatal("card collapsed to a placeholder or triggered unrelated resource fetching")
	}
}

func TestFeishuFullCardsPreserveVisibleContentOnly(t *testing.T) {
	for _, card := range []string{
		`{"header":{"title":{"tag":"plain_text","content":"Alarm"}},"elements":[{"tag":"div","text":{"tag":"lark_md","content":"**cluster:** test"},"fields":[{"text":{"tag":"plain_text","content":"sum_leader: 0"}}]},{"tag":"action","actions":[{"tag":"button","text":{"tag":"plain_text","content":"Details"},"url":"https://example.test/alarm","value":{"token":"DO_NOT_SEND","method":"restart"}}]}]}`,
		`{"schema":"2.0","header":{"title":{"tag":"plain_text","content":"Alarm"}},"body":{"elements":[{"tag":"markdown","content":"**cluster:** test"},{"tag":"column_set","columns":[{"tag":"column","elements":[{"tag":"markdown","content":"sum_leader: 0"}]}]},{"tag":"collapsible_panel","header":{"title":{"tag":"plain_text","content":"RCA"}},"elements":[{"tag":"button","text":{"tag":"plain_text","content":"Details"},"multi_url":{"url":"https://example.test/alarm"},"value":{"token":"DO_NOT_SEND"}}]}]}}`,
	} {
		text := parseFeishuCardContent(card)
		for _, expected := range []string{"Alarm", "cluster:", "sum_leader: 0", "[Details](https://example.test/alarm)"} {
			if !strings.Contains(text, expected) {
				t.Fatalf("missing %s in %s", expected, text)
			}
		}
		if strings.Contains(text, "DO_NOT_SEND") || strings.Contains(text, "restart") {
			t.Fatal("callback payload was treated as message content")
		}
	}
	text := parseFeishuCardContent(`{"i18n_elements":{"en_us":[{"tag":"markdown","content":"English"}],"zh_cn":[{"tag":"markdown","content":"中文告警"}]}}`)
	if text != "中文告警" {
		t.Fatalf("locale projection = %s", text)
	}
	for _, card := range []string{`not json`, `{"type":"template","data":{"template_id":"id","template_variable":{"secret":"DO_NOT_SEND"}}}`} {
		if got := parseFeishuCardContent(card); got != unreadableFeishuCard {
			t.Fatalf("unsupported card = %s", got)
		}
	}
}

func TestFetchFeishuInteractiveReplyContext(t *testing.T) {
	card := `{"title":"MS 无主","elements":[[{"tag":"text","text":"cluster_name: test_cluster; count: 2; sum_leader: 0"}],[{"tag":"a","text":"详情","href":"https://example.test/alarm"}]]}`
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/open-apis/auth/v3/tenant_access_token/internal":
			writeJSON(w, 200, map[string]any{"code": 0, "tenant_access_token": "test-token", "expire": 7200})
		case "/open-apis/im/v1/messages/alarm-message":
			writeJSON(w, 200, map[string]any{"code": 0, "data": map[string]any{"items": []any{map[string]any{"message_id": "alarm-message", "msg_type": "interactive", "sender": map[string]string{"sender_name": "Alarm Bot"}, "body": map[string]string{"content": card}}}}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer remote.Close()
	client := lark.NewClient("card-context-app", uuid.NewString(), lark.WithOpenBaseUrl(remote.URL))
	parent, err := fetchFeishuMessageContext(context.Background(), client, "alarm-message")
	if err != nil {
		t.Fatal(err)
	}
	prompt := composeFeishuPrompt("为什么无主？", &parent)
	for _, expected := range []string{`sender="Alarm Bot"`, "cluster_name: test_cluster", "sum_leader: 0", "https://example.test/alarm", "为什么无主？"} {
		if !strings.Contains(prompt, expected) {
			t.Fatal(fmt.Sprintf("missing %q in reply prompt: %s", expected, prompt))
		}
	}
}
