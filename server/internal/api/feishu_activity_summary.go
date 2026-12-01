package api

import (
	"encoding/json"
	"fmt"
	"path"
	"strings"
)

// Feishu is an activity feed: describe the action, not the file contents,
// requested patch, grep results, or full command log.
func feishuActivityIntent(activity *feishuActivity) (label, detail string) {
	var input map[string]any
	_ = json.Unmarshal([]byte(activity.Text), &input)
	name := strings.ToLower(activity.Title)
	for _, separator := range []string{"/", ".", ":"} {
		if index := strings.LastIndex(name, separator); index >= 0 {
			name = name[index+1:]
		}
	}
	file := feishuString(input, "file_path", "filePath", "path", "target_file")
	query := feishuString(input, "pattern", "query", "search_term", "searchTerm")
	command := feishuString(input, "cmd", "command")
	if command == "" && activity.Type == "commandexecution" {
		command = activity.Title
	}
	if command != "" {
		label, detail = feishuCommandIntent(command)
		if description := feishuString(input, "description"); description != "" {
			detail = description
		}
		return label, detail
	}
	if activity.Type == "filechange" {
		if file == "" {
			var changes []map[string]any
			if json.Unmarshal([]byte(activity.Text), &changes) == nil {
				var files []string
				for _, change := range changes {
					if p := feishuString(change, "path"); p != "" {
						files = append(files, p)
					}
				}
				file = strings.Join(files, "、")
			}
		}
		if file == "" && activity.Title != "修改文件" {
			file = activity.Title
		}
		return "修改文件", file
	}
	switch name {
	case "exec", "execute", "run_script":
		if feishuString(input, "code", "script") != "" {
			return "运行脚本", feishuString(input, "description")
		}
	case "grep", "rg", "search", "glob":
		if file != "" && query != "" {
			query += " · " + file
		} else if query == "" {
			query = file
		}
		return "搜索代码", query
	case "read", "readfile", "read_file":
		return "读取文件", file
	case "write", "edit", "multiedit", "write_file", "edit_file", "apply_patch":
		return "修改文件", file
	case "websearch", "web_search":
		return "搜索资料", query
	case "webfetch", "web_fetch":
		return "读取网页", feishuString(input, "url")
	}
	if activity.Type == "websearch" {
		if query == "" {
			query = activity.Text
		}
		if query == "" {
			query = activity.Title
		}
		return "搜索资料", query
	}
	// Unknown tools still identify themselves and any meaningful target. Do not
	// serialize arbitrary arguments: they may contain entire files or patches.
	detail = activity.Title
	if target := feishuString(input, "description", "path", "file_path", "query", "pattern", "url"); target != "" {
		detail += " · " + target
	}
	return "调用工具", detail
}

func feishuCommandIntent(command string) (label, detail string) {
	// A multi-command script may include a heredoc body. Only show the command
	// line itself; never treat its source code as an activity description.
	line := ""
	cmdLines := 0
	hasHeredoc := false
	for _, rawLine := range strings.Split(command, "\n") {
		candidate := strings.TrimSpace(rawLine)
		if candidate == "" || strings.HasPrefix(candidate, "#") {
			continue
		}
		if line == "" {
			line = candidate
			if strings.Contains(candidate, "<<") {
				hasHeredoc = true
			}
		}
		cmdLines++
		if hasHeredoc {
			break
		}
	}
	words := strings.Fields(line)
	for len(words) > 0 && strings.Contains(words[0], "=") {
		words = words[1:]
	}
	if len(words) == 0 {
		return "执行命令", ""
	}
	program := path.Base(words[0])
	label = "执行命令"
	switch program {
	case "rg", "grep":
		label = "搜索代码"
	case "cat", "head", "tail", "sed":
		label = "读取文件"
	case "ls", "find", "pwd":
		label = "查看目录"
	case "curl", "wget":
		label = "请求网页"
	case "python", "python3", "node", "bash", "sh", "zsh":
		label = "运行脚本"
	case "git":
		label = "执行 Git 命令"
	case "go", "cargo", "npm", "pnpm", "yarn", "bun", "pytest", "jest", "vitest", "make":
		for _, word := range words {
			if word == "test" || word == "pytest" || word == "jest" || word == "vitest" {
				label = "运行测试"
				break
			}
		}
	}
	if index := strings.Index(line, "<<"); index >= 0 {
		line = strings.TrimSpace(line[:index])
	}
	line = feishuCompactCommandDisplay(program, line)
	if !hasHeredoc && cmdLines > 1 {
		line = fmt.Sprintf("%s 等 %d 条", line, cmdLines)
	}
	return label, line
}

func feishuCompactCommandDisplay(program, line string) string {
	if program != "bytedcli" {
		return line
	}
	// Strip noisy boilerplate flags like --json and --base-url <origin> so the
	// actual subcommand fits cleanly on a single line in narrow Feishu cards.
	fields := strings.Fields(line)
	out := make([]string, 0, len(fields))
	for i := 0; i < len(fields); i++ {
		switch fields[i] {
		case "--json", "-j":
			continue
		case "--base-url":
			i++ // skip URL value
			continue
		default:
			if strings.HasPrefix(fields[i], "--base-url=") {
				continue
			}
			out = append(out, fields[i])
		}
	}
	if len(out) == 0 {
		return line
	}
	return strings.Join(out, " ")
}

func feishuIsSearchCommand(activity *feishuActivity) bool {
	if activity == nil {
		return false
	}
	label, _ := feishuActivityIntent(activity)
	return label == "搜索代码"
}

func feishuOutputIndicatesJSONSuccess(output string) bool {
	trimmed := strings.TrimSpace(output)
	if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
		return false
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(trimmed), &payload); err != nil {
		return false
	}
	if errVal, exists := payload["error"]; exists && errVal != nil {
		if s, ok := errVal.(string); !ok || strings.TrimSpace(s) != "" {
			return false
		}
	}
	if status, ok := payload["status"].(string); ok && strings.EqualFold(strings.TrimSpace(status), "success") {
		return true
	}
	if okVal, ok := payload["ok"].(bool); ok && okVal {
		return true
	}
	if succ, ok := payload["success"].(bool); ok && succ {
		return true
	}
	return false
}

func feishuActivityExcerpt(text string, maxRunes int) string {
	text = strings.Join(strings.Fields(text), " ")
	runes := []rune(text)
	if len(runes) <= maxRunes {
		return text
	}
	return string(runes[:maxRunes]) + "…"
}

func feishuErrorExcerpt(output string) string {
	trimmed := strings.TrimSpace(output)
	if trimmed == "" || feishuOutputIndicatesJSONSuccess(trimmed) {
		return ""
	}
	// If the output is a JSON error envelope, extract the structured message.
	if strings.HasPrefix(trimmed, "{") {
		var payload map[string]any
		if json.Unmarshal([]byte(trimmed), &payload) == nil {
			for _, key := range []string{"error", "message", "msg", "detail"} {
				if v, ok := payload[key]; ok && v != nil {
					if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
						return feishuActivityExcerpt(s, 80)
					}
					if m, ok := v.(map[string]any); ok {
						if msg := feishuString(m, "message", "msg", "detail", "code"); msg != "" {
							return feishuActivityExcerpt(msg, 80)
						}
					}
				}
			}
		}
	}
	// Scan from the bottom up: real failures appear near the end, avoiding false
	// matches in help text or verbose setup preambles (e.g. "plugins, and exceptions").
	lines := strings.Split(trimmed, "\n")
	lastNonEmpty := ""
	markers := []string{
		"error:", "fatal:", "panic:", "failed", "not allowed", "permission denied",
		"not found", "timed out", "timeout", "exit status", "unhandled exception",
		"exception:", "错误", "失败", "拒绝", "超时",
	}
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if line == "" {
			continue
		}
		if lastNonEmpty == "" {
			lastNonEmpty = line
		}
		lower := strings.ToLower(line)
		for _, marker := range markers {
			if strings.Contains(lower, marker) {
				return feishuActivityExcerpt(line, 80)
			}
		}
	}
	return feishuActivityExcerpt(lastNonEmpty, 80)
}

func feishuActivitySummary(activity *feishuActivity) string {
	if !activity.Tool {
		label := "进展"
		if activity.Type == "reasoning" {
			label = "思考"
		}
		if text := feishuActivityExcerpt(activity.Text, 120); text != "" {
			return "- **" + label + "**：" + text
		}
		return ""
	}
	label, detail := feishuActivityIntent(activity)
	line := "- **" + label + "**"
	if detail = feishuActivityExcerpt(detail, 120); detail != "" {
		line += " · `" + strings.ReplaceAll(detail, "`", "'") + "`"
	}
	switch activity.Status {
	case "completed", "succeeded":
		line += " · 完成"
	case "failed":
		line += " · 失败"
		if errorText := feishuErrorExcerpt(activity.Output); errorText != "" {
			line += "\n  错误：" + errorText
		}
	default:
		line += " · 执行中"
	}
	return line
}
