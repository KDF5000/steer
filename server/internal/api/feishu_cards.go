package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/KDF5000/relay"
	"github.com/KDF5000/relay/controlplane"
	"github.com/KDF5000/steer/server/internal/store"
)

type feishuElement = map[string]any

func feishuText(text string) feishuElement {
	return feishuElement{"tag": "plain_text", "content": text}
}
func feishuMarkdown(text string) feishuElement {
	return feishuElement{"tag": "markdown", "content": text}
}
func feishuEncodeCard(title string, elements []feishuElement) string {
	card := feishuElement{"schema": "2.0", "config": feishuElement{"update_multi": true, "enable_forward_interaction": false}, "body": feishuElement{"elements": elements, "vertical_spacing": "8px"}}
	if title != "" {
		card["header"] = feishuElement{"title": feishuText(title), "template": "default"}
	}
	encoded, _ := json.Marshal(card)
	return string(encoded)
}

func feishuCallback(action, token string) []feishuElement {
	return []feishuElement{{"type": "callback", "value": feishuElement{"action": action, "card_id": token}}}
}

func feishuChallengeCard(token, kind, title, provider, summary, authURL, initiatorOpenID, status, decidedBy string) string {
	if title == "" {
		if kind == "url" {
			title = "需要身份授权"
		} else {
			title = "高危操作审批"
		}
	}
	template := "orange"
	subtitle := "需要发起人确认后才能继续执行"
	if kind == "url" {
		template = "wathet"
		subtitle = "需要发起人完成身份认证"
	}
	if status == "approved" {
		template = "green"
		subtitle = "已通过"
	} else if status == "approved_all" {
		template = "green"
		subtitle = "已通过（本会话全部放行）"
	} else if status == "rejected" {
		template = "red"
		subtitle = "已拒绝"
	} else if status == "expired" {
		template = "grey"
		subtitle = "已超时"
	}

	var elements []feishuElement
	if kind == "url" {
		elements = append(elements, feishuMarkdown(summary))
	} else {
		summaryMD, fullCmd, fullLabel := formatFeishuApprovalSummaryWithDetail(summary)
		elements = append(elements, feishuMarkdown(summaryMD))
		if fullCmd != "" {
			elements = append(elements, feishuElement{
				"tag":              "collapsible_panel",
				"element_id":       "approval_full_command",
				"expanded":         false,
				"vertical_spacing": "4px",
				"padding":          "4px 8px",
				"header": feishuElement{
					"title":               feishuText(fullLabel),
					"width":               "fill",
					"icon":                feishuElement{"tag": "standard_icon", "token": "right-small-ccm_outlined", "size": "16px 16px"},
					"icon_position":       "follow_text",
					"icon_expanded_angle": 90,
				},
				"elements": []feishuElement{
					feishuMarkdown(escapeFeishuMarkdown(feishuLimit(fullCmd, 4000))),
				},
			})
		}
	}

	var metaParts []string
	if provider != "" {
		metaParts = append(metaParts, fmt.Sprintf("提供方：`%s`", provider))
	}
	if initiatorOpenID != "" {
		metaParts = append(metaParts, fmt.Sprintf("发起人：<at id=%s></at>", initiatorOpenID))
	}
	metaParts = append(metaParts, "仅本人可操作")

	elements = append(elements, feishuMarkdown("<font color='grey'>"+strings.Join(metaParts, "  ·  ")+"</font>"))

	buttonRow := func(btns ...feishuElement) feishuElement {
		cols := make([]feishuElement, 0, len(btns))
		for _, btn := range btns {
			cols = append(cols, feishuElement{
				"tag":            "column",
				"width":          "auto",
				"vertical_align": "center",
				"elements":       []feishuElement{btn},
			})
		}
		return feishuElement{
			"tag":                "column_set",
			"flex_mode":          "none",
			"horizontal_spacing": "8px",
			"columns":            cols,
		}
	}

	switch status {
	case "approved":
		elements = append(elements, feishuElement{"tag": "hr"}, feishuMarkdown("✅ **已批准并继续执行**"))
	case "approved_all":
		text := "✅ **已批准，本会话后续非白名单命令将自动放行**"
		if kind == "runtime_approval" {
			text = "✅ **已批准，本会话中由你发起的后续 Runtime 审批将自动放行**"
		}
		elements = append(elements, feishuElement{"tag": "hr"}, feishuMarkdown(text))
	case "rejected":
		elements = append(elements, feishuElement{"tag": "hr"}, feishuMarkdown("❌ **已拒绝**"))
	case "expired":
		elements = append(elements, feishuElement{"tag": "hr"}, feishuMarkdown("⏱️ **已超时取消**"))
	default:
		elements = append(elements, feishuElement{"tag": "hr"})
		if kind == "url" && authURL != "" {
			openBtn := feishuElement{
				"tag":  "button",
				"text": feishuText("1. 前往授权"),
				"type": "primary_filled",
				"size": "medium",
				"behaviors": []feishuElement{{
					"type":        "open_url",
					"default_url": authURL,
				}},
			}
			doneBtn := feishuElement{
				"tag":       "button",
				"text":      feishuText("2. 已完成授权"),
				"type":      "primary",
				"size":      "medium",
				"behaviors": feishuCallback("approve_challenge", token),
			}
			cancelBtn := feishuElement{
				"tag":       "button",
				"text":      feishuText("取消"),
				"type":      "default",
				"size":      "medium",
				"behaviors": feishuCallback("reject_challenge", token),
			}
			elements = append(elements, buttonRow(openBtn, doneBtn, cancelBtn))
		} else {
			approveBtn := feishuElement{
				"tag":       "button",
				"text":      feishuText("批准本次"),
				"type":      "primary_filled",
				"size":      "medium",
				"behaviors": feishuCallback("approve_challenge", token),
			}
			allowAllBtn := feishuElement{
				"tag":       "button",
				"text":      feishuText("本会话全部允许"),
				"type":      "primary",
				"size":      "medium",
				"behaviors": feishuCallback("approve_challenge_all", token),
			}
			rejectBtn := feishuElement{
				"tag":       "button",
				"text":      feishuText("拒绝"),
				"type":      "danger",
				"size":      "medium",
				"behaviors": feishuCallback("reject_challenge", token),
			}
			if kind == "runtime_approval" {
				allowAllBtn["text"] = feishuText("本次会话始终允许")
			}
			if kind == "runtime_reject_only" {
				elements = append(elements, buttonRow(rejectBtn))
			} else {
				elements = append(elements, buttonRow(approveBtn, allowAllBtn, rejectBtn))
			}
		}
	}

	card := feishuElement{
		"schema": "2.0",
		"config": feishuElement{"update_multi": true, "enable_forward_interaction": false},
		"header": feishuElement{
			"title":    feishuText(title),
			"subtitle": feishuText(subtitle),
			"template": template,
		},
		"body": feishuElement{"elements": elements, "vertical_spacing": "10px"},
	}
	encoded, _ := json.Marshal(card)
	return string(encoded)
}

func escapeFeishuMarkdown(s string) string {
	r := strings.NewReplacer(
		`\`, `\\`,
		`*`, `\*`,
		`_`, `\_`,
		"`", "\\`",
		`~`, `\~`,
		`[`, `\[`,
		`]`, `\]`,
		`<`, `\<`,
		`>`, `\>`,
	)
	return r.Replace(s)
}

func formatFeishuApprovalSummary(summary string) string {
	md, _, _ := formatFeishuApprovalSummaryWithDetail(summary)
	return md
}

func formatFeishuApprovalSummaryWithDetail(summary string) (md string, fullCmd string, fullLabel string) {
	lines := strings.Split(strings.TrimSpace(summary), "\n")
	var out []string
	for i := 0; i < len(lines); i++ {
		line := strings.TrimSpace(lines[i])
		if line == "" {
			continue
		}
		key, val, ok := splitApprovalKV(line)
		if ok {
			switch key {
			case "目标主机", "Host", "Target":
				if !strings.Contains(val, "`") {
					out = append(out, fmt.Sprintf("**%s**：`%s`", escapeFeishuMarkdown(key), val))
				} else {
					out = append(out, fmt.Sprintf("**%s**：%s", escapeFeishuMarkdown(key), escapeFeishuMarkdown(val)))
				}
			case "命令", "Command":
				// Everything after "命令：" (including any remaining lines of a
				// multi-line script) belongs to the command payload.
				cmdParts := []string{val}
				if i+1 < len(lines) {
					cmdParts = append(cmdParts, lines[i+1:]...)
				}
				rawCmd := strings.TrimSpace(strings.Join(cmdParts, "\n"))
				preview, detail, label := summarizeApprovalCommand(rawCmd)
				out = append(out, fmt.Sprintf("**%s**：\n> %s", escapeFeishuMarkdown(key), escapeFeishuMarkdown(preview)))
				fullCmd = detail
				fullLabel = label
				i = len(lines) // consumed remaining lines
			default:
				out = append(out, fmt.Sprintf("**%s**：%s", escapeFeishuMarkdown(key), escapeFeishuMarkdown(val)))
			}
		} else {
			rest := strings.TrimSpace(strings.Join(lines[i:], "\n"))
			preview, detail, label := summarizeApprovalCommand(rest)
			out = append(out, "> "+escapeFeishuMarkdown(preview))
			if fullCmd == "" && detail != "" {
				fullCmd = detail
				fullLabel = label
			}
			break
		}
	}
	if len(out) == 0 {
		return escapeFeishuMarkdown(summary), "", ""
	}
	return strings.Join(out, "\n"), fullCmd, fullLabel
}

func summarizeApprovalCommand(raw string) (preview string, fullCmd string, fullLabel string) {
	cmd := strings.TrimSpace(raw)
	if cmd == "" {
		return "", "", ""
	}
	lines := strings.Split(cmd, "\n")
	lineCount := len(lines)
	runeCount := utf8.RuneCountInString(cmd)

	if lineCount == 1 && runeCount <= 180 {
		return cmd, "", ""
	}

	if lineCount > 1 {
		fullLabel = fmt.Sprintf("查看完整脚本（%d 行，%d 字符）", lineCount, runeCount)
	} else {
		fullLabel = fmt.Sprintf("查看完整命令（共 %d 字符）", runeCount)
	}

	// 1. Inline interpreter scripts (python/python3/perl/node/bash/sh -c/-e).
	lower := strings.ToLower(cmd)
	for _, prefix := range []string{"python3 -c", "python -c", "bash -c", "sh -c", "node -e", "perl -e"} {
		if strings.HasPrefix(lower, prefix) {
			snippet := extractInlineScriptHighlight(cmd[len(prefix):])
			if snippet != "" {
				preview = fmt.Sprintf("%s %s", cmd[:len(prefix)], snippet)
			} else {
				preview = fmt.Sprintf("%s <内联脚本>", cmd[:len(prefix)])
			}
			preview = truncateRunes(preview, 140)
			if lineCount > 1 {
				preview += fmt.Sprintf("（内联脚本，共 %d 行 / %d 字符）", lineCount, runeCount)
			} else {
				preview += fmt.Sprintf("（内联脚本，共 %d 字符）", runeCount)
			}
			return preview, cmd, fullLabel
		}
	}

	// 2. Single-line commands with many repeated path arguments (e.g. log file lists).
	if lineCount == 1 {
		fields := strings.Fields(cmd)
		var kept []string
		pathCount := 0
		firstPath := ""
		for _, f := range fields {
			isPath := strings.HasPrefix(f, "/") && len(f) > 12
			if isPath {
				pathCount++
				if pathCount == 1 {
					firstPath = f
					kept = append(kept, f)
				}
				continue
			}
			if pathCount == 0 {
				kept = append(kept, f)
			}
		}
		if pathCount >= 4 && firstPath != "" {
			preview = truncateRunes(strings.Join(kept, " "), 160) + fmt.Sprintf(" 等共 %d 个路径", pathCount)
			return preview, cmd, fullLabel
		}
	}

	// 3. Generic long or multi-line command: first non-empty line, bounded.
	firstLine := ""
	for _, l := range lines {
		if t := strings.TrimSpace(l); t != "" {
			firstLine = t
			break
		}
	}
	if firstLine == "" {
		firstLine = cmd
	}
	preview = truncateRunes(firstLine, 160)
	if lineCount > 1 {
		preview += fmt.Sprintf("（共 %d 行，%d 字符）", lineCount, runeCount)
	}
	return preview, cmd, fullLabel
}

func extractInlineScriptHighlight(body string) string {
	trimmed := strings.TrimSpace(body)
	trimmed = strings.Trim(trimmed, `"'`)
	for _, rawLine := range strings.Split(trimmed, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "import ") || strings.HasPrefix(line, "from ") {
			continue
		}
		return line
	}
	return strings.TrimSpace(strings.Split(trimmed, "\n")[0])
}

func truncateRunes(s string, maxRunes int) string {
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes]) + "…"
}

func splitApprovalKV(line string) (string, string, bool) {
	for _, sep := range []string{"：", ":"} {
		idx := strings.Index(line, sep)
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		val := strings.TrimSpace(line[idx+len(sep):])
		if key == "" || val == "" || strings.ContainsAny(key, " \t/\\") || utf8.RuneCountInString(key) > 12 {
			continue
		}
		return key, val, true
	}
	return "", "", false
}

func feishuButton(label, action, token string) feishuElement {
	return feishuElement{"tag": "button", "text": feishuText(label), "type": "default", "size": "small", "behaviors": feishuCallback(action, token)}
}

func feishuOption(label, id string) feishuElement {
	return feishuElement{"text": feishuText(label), "value": id}
}

const feishuDefaultOption = "__default__"

func feishuSelect(name, placeholder, selected string, options []feishuElement) feishuElement {
	selectElement := feishuElement{"tag": "select_static", "name": name, "placeholder": feishuText(placeholder), "options": options, "width": "fill"}
	if selected != "" {
		selectElement["initial_option"] = selected
	}
	return selectElement
}

func feishuFormSelect(name, placeholder, selected string, options []feishuElement) feishuElement {
	selectElement := feishuSelect(name, placeholder, selected, options)
	selectElement["required"] = true
	return selectElement
}

func feishuModelOptions(runtime controlplane.Runtime) []controlplane.RuntimeModel {
	models := append([]controlplane.RuntimeModel(nil), runtime.ModelCatalog...)
	seen := map[string]bool{}
	for _, model := range models {
		seen[model.ID] = true
	}
	for _, id := range append([]string{runtime.DefaultModel}, runtime.Models...) {
		if id != "" && !seen[id] {
			models = append(models, controlplane.RuntimeModel{ID: id})
			seen[id] = true
		}
	}
	return models
}

func feishuModelCard(token string, runtime controlplane.Runtime, agent store.Agent, model, effort string, confirm bool) string {
	defaultLabel := "跟随机器人默认模型"
	defaultModel := value(agent.Model)
	if defaultModel == "" {
		defaultModel = runtime.DefaultModel
	}
	if defaultModel != "" {
		defaultLabel += " · " + defaultModel
	}
	models := []feishuElement{feishuOption(defaultLabel, feishuDefaultOption)}
	for _, option := range feishuModelOptions(runtime) {
		label := option.ID
		if option.DisplayName != "" && option.DisplayName != option.ID {
			label = option.DisplayName + " · " + option.ID
		}
		models = append(models, feishuOption(label, option.ID))
	}
	selected := model
	if selected == "" {
		selected = feishuDefaultOption
	}
	if !confirm {
		note := "选择模型后设置 effort。更改仅作用于当前私聊或话题，保留原会话。"
		if model != "" && !feishuRuntimeHasModel(runtime, model) {
			selected = ""
			note = "当前会话的模型已不在可选列表中，请重新选择。 " + note
		}
		menu := feishuSelect("model", "选择模型", selected, models)
		menu["behaviors"] = feishuCallback("choose_model", token)
		return feishuEncodeCard("选择模型", []feishuElement{feishuMarkdown(note), menu})
	}
	effective := model
	if effective == "" {
		effective = defaultModel
	}
	efforts := []feishuElement{feishuOption("模型默认 effort", feishuDefaultOption)}
	for _, option := range runtime.ModelCatalog {
		if option.ID != effective || !runtime.SupportsReasoningEffort {
			continue
		}
		for _, choice := range option.SupportedReasoningEfforts {
			efforts = append(efforts, feishuOption(choice.Effort, choice.Effort))
		}
	}
	selectedEffort := feishuDefaultOption
	for _, option := range efforts {
		if option["value"] == effort {
			selectedEffort = effort
		}
	}
	modelLabel := effective
	if modelLabel == "" {
		modelLabel = "Runtime 默认"
	}
	if model == "" {
		modelLabel = "机器人默认 · " + modelLabel
	}
	// Include the displayed model in the submitted form. Never infer it from
	// mutable server draft state when multiple people interact with this card.
	modelField := feishuFormSelect("model", "模型", selected, []feishuElement{feishuOption(modelLabel, selected)})
	submit := feishuElement{"tag": "button", "name": "apply_model:" + token, "text": feishuText("应用模型和 effort"), "type": "primary_filled", "width": "fill", "form_action_type": "submit"}
	form := feishuElement{"tag": "form", "name": "model_settings", "elements": []feishuElement{modelField, feishuFormSelect("effort", "选择 effort", selectedEffort, efforts), submit}}
	return feishuEncodeCard("选择模型和 effort", []feishuElement{form, feishuButton("重新选择模型", "model_back", token)})
}

func feishuProjectCard(token string, projects []store.Project, selected *string) string {
	options := []feishuElement{feishuOption("解除聊天绑定，使用集成默认项目", feishuDefaultOption)}
	initial := feishuDefaultOption
	for _, project := range projects {
		if project.DeletedAt != nil {
			continue
		}
		options = append(options, feishuOption(project.Name, project.ID))
		if value(selected) == project.ID {
			initial = project.ID
		}
	}
	form := feishuElement{"tag": "form", "name": "project_settings", "elements": []feishuElement{
		feishuFormSelect("project", "选择项目", initial, options),
		{"tag": "button", "name": "apply_project:" + token, "text": feishuText("切换项目"), "type": "primary_filled", "width": "fill", "form_action_type": "submit"},
	}}
	return feishuEncodeCard("选择项目", []feishuElement{feishuMarkdown("切换后，当前话题开启新 session，后续新话题也会使用该项目。其他已开始的话题继续使用原项目。"), form})
}

type feishuActivity struct {
	ID, Type, Title, Text, Output, Status string
	Tool                                  bool
}
type feishuProcess struct {
	Items     []*feishuActivity
	ToolCount int
	Activity  string
}

func feishuString(data map[string]any, keys ...string) string {
	for _, key := range keys {
		if s, ok := data[key].(string); ok && s != "" {
			return s
		}
	}
	return ""
}
func feishuRecord(v any) map[string]any { data, _ := v.(map[string]any); return data }
func feishuValueText(v any) string {
	if v == nil {
		return ""
	}
	if text, ok := v.(string); ok {
		return text
	}
	if list, ok := v.([]any); ok {
		var parts []string
		for _, value := range list {
			if text := feishuValueText(value); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, "\n")
	}
	if data := feishuRecord(v); data != nil {
		if text := feishuString(data, "text", "thinking"); text != "" {
			return text
		}
	}
	encoded, _ := json.Marshal(v)
	return string(encoded)
}

func feishuRuntimeProcess(events []relay.Event) feishuProcess {
	process := feishuProcess{Activity: "执行中"}
	byID := map[string]*feishuActivity{}
	get := func(id, kind string) *feishuActivity {
		if item := byID[id]; item != nil {
			return item
		}
		item := &feishuActivity{ID: id, Type: kind, Status: "running"}
		byID[id] = item
		process.Items = append(process.Items, item)
		return item
	}
	for _, event := range events {
		var data map[string]any
		if json.Unmarshal(event.Data, &data) != nil {
			continue
		}
		eventType := strings.ToLower(event.Type)
		provider := strings.Split(eventType, ".")
		prefix := ""
		if len(provider) > 1 {
			prefix = provider[1] + ":"
		}
		item := feishuRecord(data["item"])
		itemID := feishuString(item, "id")
		if itemID == "" {
			itemID = feishuString(data, "itemId", "item_id", "toolCallId")
		}
		if itemID == "" {
			itemID = fmt.Sprint(event.Sequence)
		}
		id := prefix + itemID
		kind := strings.NewReplacer("_", "", "-", "").Replace(strings.ToLower(feishuString(item, "type")))
		if strings.HasSuffix(eventType, ".item.started") || strings.HasSuffix(eventType, ".item.completed") {
			if kind == "agentmessage" && (feishuString(item, "phase") != "commentary") {
				if phase := feishuString(item, "phase"); phase == "final" || phase == "final_answer" {
					process.Activity = "生成回复"
				}
				continue
			}
			tool := kind == "commandexecution" || kind == "filechange" || kind == "websearch" || kind == "mcptoolcall" || kind == "toolcall" || kind == "dynamictoolcall"
			if !tool && kind != "reasoning" && kind != "agentmessage" {
				continue
			}
			activity := get(id, kind)
			activity.Tool = tool
			if title := feishuString(item, "command", "name", "tool", "query", "path"); title != "" {
				activity.Title = title
			}
			if activity.Title == "" {
				activity.Title = map[string]string{"reasoning": "思考过程", "agentmessage": "执行说明", "filechange": "修改文件", "mcptoolcall": "工具调用"}[kind]
			}
			if activity.Title == "" {
				activity.Title = "工具调用"
			}
			if text := feishuString(item, "text"); text != "" {
				activity.Text = text
			}
			if tool {
				for _, key := range []string{"arguments", "input", "query", "changes"} {
					if text := feishuValueText(item[key]); text != "" {
						activity.Text = text
						break
					}
				}
			}
			if kind == "reasoning" && activity.Text == "" {
				activity.Text = feishuValueText(item["summary"])
				if activity.Text == "" {
					activity.Text = feishuValueText(item["content"])
				}
			}
			for _, key := range []string{"aggregatedOutput", "output", "result", "content", "changes", "error"} {
				if output := feishuValueText(item[key]); output != "" {
					activity.Output = output
					break
				}
			}
			if status := feishuString(item, "status"); status != "" {
				activity.Status = feishuToolStatus(status)
			}
			if strings.HasSuffix(eventType, ".completed") && activity.Status != "failed" && activity.Status != "cancelled" {
				activity.Status = "completed"
			}
			if kind == "reasoning" || kind == "agentmessage" {
				activity.Output = ""
			}
			exitCode := 0
			hasExitCode := false
			if code, ok := item["exitCode"].(float64); ok {
				exitCode = int(code)
				hasExitCode = true
				if exitCode != 0 {
					activity.Status = "failed"
				}
			}
			if activity.Status == "failed" {
				if feishuOutputIndicatesJSONSuccess(activity.Output) {
					activity.Status = "completed"
				} else if hasExitCode && exitCode == 1 && strings.TrimSpace(activity.Output) == "" && feishuIsSearchCommand(activity) {
					// rg/grep exit 1 with empty output means "no matches found", not a tool failure.
					activity.Status = "completed"
				}
			}
			process.Activity = feishuActivityLabel(activity)
			continue
		}
		if strings.Contains(eventType, ".item.") && (strings.HasSuffix(eventType, ".delta") || strings.HasSuffix(eventType, "textdelta") || strings.HasSuffix(eventType, "outputdelta")) {
			activity := byID[id]
			if activity == nil && strings.Contains(eventType, ".reasoning.") {
				activity = get(id, "reasoning")
				activity.Title = "思考过程"
			}
			if activity == nil {
				continue
			}
			delta := feishuString(data, "delta", "text")
			if strings.Contains(eventType, "output") {
				activity.Output += delta
			} else {
				activity.Text += delta
			}
			process.Activity = feishuActivityLabel(activity)
			continue
		}
		// Claude-style stream JSON used by Qoder/QwenWork (and Claude): retain
		// actual tool uses/results and exposed thinking blocks, not proposed edits.
		if strings.HasSuffix(eventType, ".assistant") || strings.HasSuffix(eventType, ".user") {
			message := feishuRecord(data["message"])
			blocks, _ := message["content"].([]any)
			for index, raw := range blocks {
				block := feishuRecord(raw)
				blockID := feishuString(block, "id", "tool_use_id")
				if blockID == "" {
					blockID = fmt.Sprintf("%d:%d", event.Sequence, index)
				}
				blockID = prefix + feishuString(data, "session_id") + ":" + blockID
				switch feishuString(block, "type") {
				case "tool_use":
					activity := get(blockID, "toolcall")
					activity.Tool = true
					activity.Title = feishuString(block, "name")
					activity.Text = feishuValueText(block["input"])
					process.Activity = feishuActivityLabel(activity)
				case "tool_result":
					if activity := byID[blockID]; activity != nil {
						activity.Output = feishuValueText(block["content"])
						activity.Status = "completed"
						if block["is_error"] == true {
							activity.Status = "failed"
						}
						process.Activity = feishuActivityLabel(activity)
					}
				case "thinking":
					activity := get(blockID, "reasoning")
					activity.Title = "思考过程"
					activity.Text = feishuString(block, "thinking", "text")
					process.Activity = "思考中"
				}
			}
		}
		if eventType == "runtime.opencode.tool_use" {
			part := feishuRecord(data["part"])
			state := feishuRecord(part["state"])
			key := feishuString(part, "callID", "id")
			if key == "" {
				key = fmt.Sprint(event.Sequence)
			}
			activity := get(prefix+key, "toolcall")
			activity.Tool = true
			activity.Title = feishuString(part, "tool")
			activity.Text = feishuValueText(state["input"])
			activity.Output = feishuValueText(state["output"])
			activity.Status = feishuToolStatus(feishuString(state, "status"))
			if activity.Status == "error" {
				activity.Status = "failed"
				activity.Output = feishuValueText(state["error"])
			}
			process.Activity = feishuActivityLabel(activity)
		}
		if strings.HasPrefix(eventType, "runtime.pi.tool_execution_") {
			activity := get(prefix+feishuString(data, "toolCallId"), "toolcall")
			activity.Tool = true
			if title := feishuString(data, "toolName"); title != "" {
				activity.Title = title
			}
			if text := feishuValueText(data["args"]); text != "" {
				activity.Text = text
			}
			if output := feishuValueText(data["partialResult"]); output != "" {
				activity.Output = output
			}
			if strings.HasSuffix(eventType, "_end") {
				activity.Status = "completed"
				activity.Output = feishuValueText(data["result"])
				if data["isError"] == true {
					activity.Status = "failed"
				}
			}
			process.Activity = feishuActivityLabel(activity)
		}
		if eventType == "runtime.pi.message_update" {
			update := feishuRecord(data["assistantMessageEvent"])
			if feishuString(update, "type") == "thinking_delta" {
				activity := get(prefix+"thinking:"+fmt.Sprint(update["contentIndex"]), "reasoning")
				activity.Title = "思考过程"
				activity.Text += feishuString(update, "delta")
				process.Activity = "思考中"
			}
		}
		if eventType == "workspace.preparing" {
			process.Activity = "准备工作区"
		}
		if eventType == "attempt.queued" {
			process.Activity = "等待 Runtime"
		}
		if eventType == "workspace.prepared" {
			process.Activity = "启动 Runtime"
		}
		if eventType == "attempt.started" || strings.HasSuffix(eventType, ".turn.started") {
			process.Activity = "思考中"
		}
	}
	for _, item := range process.Items {
		if item.Tool {
			process.ToolCount++
		}
	}
	// Commentary frequently arrives while a tool is still running. It must not
	// replace the tool's live status with the generic message label.
	for index := len(process.Items) - 1; index >= 0; index-- {
		item := process.Items[index]
		if item.Tool && item.Status == "running" {
			process.Activity = feishuActivityLabel(item)
			break
		}
	}
	return process
}

func feishuToolStatus(status string) string {
	switch strings.ToLower(strings.ReplaceAll(status, "_", "")) {
	case "completed", "complete", "succeeded", "success":
		return "completed"
	case "failed", "error", "errored":
		return "failed"
	case "cancelled", "canceled":
		return "cancelled"
	default:
		return "running"
	}
}

// Keep the collapsed heading bounded and independent of commands, paths,
// tool arguments and generated prose. Those remain in the expanded details.
func feishuActivityLabel(activity *feishuActivity) string {
	if activity.Tool {
		if activity.Status == "failed" {
			return "工具调用失败"
		}
		if activity.Status == "completed" || activity.Status == "succeeded" {
			return "思考中"
		}
		label, _ := feishuActivityIntent(activity)
		if label == "执行 Git 命令" {
			return "执行命令"
		}
		return label
	}
	if activity.Type == "reasoning" {
		return "思考中"
	}
	return "思考中"
}

func feishuLimit(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	text = text[:limit]
	for !utf8.ValidString(text) {
		text = text[:len(text)-1]
	}
	return text + "\n…（已截断）"
}

func feishuRunDuration(run relay.Run, now time.Time) time.Duration {
	var start time.Time
	if run.StartedAt != nil && !run.StartedAt.IsZero() {
		start = *run.StartedAt
	} else if !run.CreatedAt.IsZero() {
		start = run.CreatedAt
	} else {
		return 0
	}
	end := now
	if terminal(run.Status) {
		if run.CompletedAt != nil && !run.CompletedAt.IsZero() {
			end = *run.CompletedAt
		} else if run.CancelledAt != nil && !run.CancelledAt.IsZero() {
			end = *run.CancelledAt
		}
	}
	d := end.Sub(start)
	if d < 0 {
		return 0
	}
	return d
}

func feishuFormatDuration(d time.Duration) string {
	if d <= 0 {
		return ""
	}
	sec := int(d.Round(time.Second) / time.Second)
	if sec < 1 {
		return "0s"
	}
	if sec < 60 {
		return fmt.Sprintf("%ds", sec)
	}
	min := sec / 60
	remSec := sec % 60
	if min < 60 {
		if remSec == 0 {
			return fmt.Sprintf("%dm", min)
		}
		return fmt.Sprintf("%dm %ds", min, remSec)
	}
	hr := min / 60
	remMin := min % 60
	if remMin == 0 {
		return fmt.Sprintf("%dh", hr)
	}
	return fmt.Sprintf("%dh %dm", hr, remMin)
}

func feishuExecutionCard(status string, events []relay.Event, answer, token string, notices ...string) string {
	noticeText := ""
	if len(notices) > 0 {
		noticeText = strings.TrimSpace(notices[0])
	}
	return feishuExecutionCardWithDuration(status, events, answer, token, noticeText, 0)
}

func feishuExecutionCardWithDuration(status string, events []relay.Event, answer, token, noticeText string, elapsed time.Duration) string {
	noticeText = strings.TrimSpace(noticeText)
	process := feishuRuntimeProcess(events)
	title := feishuLimit(strings.Join(strings.Fields(process.Activity), " "), 160)
	if status == "queued" || status == "pending" {
		title = "等待 Runtime"
	}
	if terminal(relay.RunStatus(status)) {
		title = "任务" + feishuStatusText(status)
	}
	if dur := feishuFormatDuration(elapsed); dur != "" {
		title += " · " + dur
	}
	panel := feishuElement{
		"tag":              "collapsible_panel",
		"element_id":       "execution_process",
		"expanded":         false,
		"vertical_spacing": "6px",
		"padding":          "6px 8px",
		"header": feishuElement{
			"title":               feishuText(title),
			"width":               "fill",
			"icon":                feishuElement{"tag": "standard_icon", "token": "right-small-ccm_outlined", "size": "16px 16px"},
			"icon_position":       "follow_text",
			"icon_expanded_angle": 90,
		},
		"elements": feishuProcessTranscript(process),
	}
	elements := []feishuElement{panel}
	if !terminal(relay.RunStatus(status)) && token != "" {
		cancel := feishuButton("", "cancel_task", token)
		delete(cancel, "text")
		cancel["type"] = "text"
		cancel["icon"] = feishuElement{"tag": "standard_icon", "token": "stop_outlined"}
		cancel["hover_tips"] = feishuText("停止这一次任务，保留会话记录")
		// Keep the collapsible panel weighted so the stop icon stays pinned cleanly
		// at the top-right corner rather than floating mid-row when expanded.
		elements = []feishuElement{{"tag": "column_set", "flex_mode": "none", "horizontal_spacing": "8px", "horizontal_align": "left", "columns": []feishuElement{
			{"tag": "column", "width": "weighted", "weight": 1, "vertical_align": "top", "elements": []feishuElement{panel}},
			{"tag": "column", "width": "auto", "vertical_align": "top", "elements": []feishuElement{cancel}},
		}}}
	}
	if noticeText != "" {
		noticeElem := feishuMarkdown("<font color='grey'>" + noticeText + "</font>")
		noticeElem["element_id"] = "failover_notice"
		elements = append(elements, noticeElem)
	}
	if answer != "" {
		response := feishuMarkdown(feishuLimit(answer, 12<<10))
		response["element_id"] = "final_answer"
		elements = append(elements, response)
	}
	return feishuEncodeCard("", elements)
}
