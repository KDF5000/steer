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
	if index := strings.Index(line, "<<"); index >= 0 {
		line = strings.TrimSpace(line[:index])
	}
	words := strings.Fields(line)
	for len(words) > 0 && strings.Contains(words[0], "=") {
		words = words[1:]
	}
	if len(words) == 0 {
		return "执行命令", ""
	}
	program := path.Base(words[0])
	args := words[1:]
	suffix := ""
	if !hasHeredoc && cmdLines > 1 {
		suffix = fmt.Sprintf(" 等 %d 条", cmdLines)
	}

	switch program {
	case "cat", "head", "tail", "sed":
		targets := feishuExtractReadTargets(program, args)
		if len(targets) > 0 {
			allSkills := true
			cleaned := make([]string, 0, len(targets))
			for _, t := range targets {
				if name, ok := feishuSkillDisplayName(t); ok {
					cleaned = append(cleaned, name)
				} else {
					allSkills = false
					cleaned = append(cleaned, feishuCleanPath(t))
				}
			}
			if allSkills {
				return "读取技能", strings.Join(cleaned, "、") + suffix
			}
			return "读取", strings.Join(cleaned, "、") + suffix
		}
		return "读取文件", feishuCleanLinePaths(line) + suffix

	case "rg", "grep":
		if query := feishuExtractSearchPattern(args); query != "" {
			return "搜索", query + suffix
		}
		return "搜索代码", feishuCleanLinePaths(line) + suffix

	case "ls", "find", "pwd":
		if program == "pwd" && len(args) == 0 {
			return "查看目录", "pwd" + suffix
		}
		targets := feishuExtractPathArgs(args)
		if len(targets) > 0 {
			return "查看目录", strings.Join(targets, "、") + suffix
		}
		return "查看目录", program + suffix

	case "command", "which":
		var tools []string
		for _, a := range args {
			if strings.HasPrefix(a, "-") || strings.Contains(a, "/") || strings.HasPrefix(a, "2>") {
				continue
			}
			tools = append(tools, a)
		}
		if len(tools) > 0 {
			return "检查环境", strings.Join(tools, ", ") + suffix
		}
		return "检查环境", line + suffix

	case "bytedcli":
		return feishuBytedCLIIntent(args, suffix)

	case "curl", "wget":
		return "请求网页", feishuExtractURLOrFallback(args, line) + suffix

	case "python", "python3", "node", "bash", "sh", "zsh":
		return "运行脚本", feishuCleanLinePaths(line) + suffix

	case "git":
		return "Git", feishuGitDetail(args) + suffix

	case "go", "cargo", "npm", "pnpm", "yarn", "bun", "pytest", "jest", "vitest", "make":
		for _, word := range words {
			if word == "test" || word == "pytest" || word == "jest" || word == "vitest" {
				return "运行测试", line + suffix
			}
		}
	}
	return "执行命令", feishuCleanLinePaths(line) + suffix
}

func feishuBytedCLIIntent(args []string, suffix string) (string, string) {
	cleaned := make([]string, 0, len(args))
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--json", "-j":
			continue
		case "--base-url", "--site", "--network-profile", "--profile":
			i++
			continue
		default:
			if strings.HasPrefix(args[i], "--base-url=") || strings.HasPrefix(args[i], "--site=") {
				continue
			}
			cleaned = append(cleaned, args[i])
		}
	}
	if len(cleaned) == 0 {
		return "调用 bytedcli", "bytedcli" + suffix
	}
	sub := strings.ToLower(cleaned[0])
	rest := strings.Join(cleaned[1:], " ")
	switch sub {
	case "horus":
		return "查询 Horus", rest + suffix
	case "codebase":
		return "查询 Codebase", rest + suffix
	case "apm", "argos", "log":
		return "查询监控日志", strings.Join(cleaned, " ") + suffix
	case "auth":
		return "检查鉴权", rest + suffix
	default:
		return "调用 bytedcli", strings.Join(cleaned, " ") + suffix
	}
}

func feishuGitDetail(args []string) string {
	var repo string
	var rest []string
	for i := 0; i < len(args); i++ {
		if args[i] == "-C" && i+1 < len(args) {
			repo = feishuCleanPath(args[i+1])
			i++
			continue
		}
		rest = append(rest, args[i])
	}
	cmd := strings.Join(rest, " ")
	if repo != "" && cmd != "" {
		return repo + " · " + cmd
	}
	if repo != "" {
		return repo
	}
	return cmd
}

func feishuExtractReadTargets(program string, args []string) []string {
	var targets []string
	skipNext := false
	seenSedExpr := false
	for _, a := range args {
		if skipNext {
			skipNext = false
			continue
		}
		if a == "|" || a == "||" || a == "&&" || a == ";" {
			break
		}
		if strings.HasPrefix(a, "2>") || strings.HasPrefix(a, ">") {
			continue
		}
		if strings.HasPrefix(a, "-") {
			if a == "-n" || a == "-c" || a == "-e" || a == "-f" {
				skipNext = true
			}
			continue
		}
		if program == "sed" && !seenSedExpr {
			seenSedExpr = true
			continue
		}
		targets = append(targets, strings.Trim(a, `"'`))
	}
	return targets
}

func feishuExtractSearchPattern(args []string) string {
	skipNext := false
	for _, a := range args {
		if skipNext {
			skipNext = false
			continue
		}
		if a == "|" || a == "||" || a == "&&" || a == ";" {
			break
		}
		if strings.HasPrefix(a, "-") {
			if a == "-g" || a == "--glob" || a == "-t" || a == "--type" || a == "-m" || a == "-A" || a == "-B" || a == "-C" {
				skipNext = true
			}
			continue
		}
		return strings.Trim(a, `"'`)
	}
	return ""
}

func feishuExtractPathArgs(args []string) []string {
	var targets []string
	for _, a := range args {
		if a == "|" || a == "||" || a == "&&" || a == ";" {
			break
		}
		if strings.HasPrefix(a, "-") || strings.HasPrefix(a, "2>") || strings.HasPrefix(a, ">") {
			continue
		}
		targets = append(targets, feishuCleanPath(strings.Trim(a, `"'`)))
	}
	return targets
}

func feishuExtractURLOrFallback(args []string, fallback string) string {
	for _, a := range args {
		trimmed := strings.Trim(a, `"'`)
		if strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "https://") {
			return trimmed
		}
	}
	return fallback
}

func feishuSkillDisplayName(p string) (string, bool) {
	p = strings.TrimSpace(p)
	// Match .../.trae/skills/<name>/... or .../.agents/skills/<name>/...
	for _, marker := range []string{"/.trae/skills/", "/.agents/skills/"} {
		if idx := strings.Index(p, marker); idx >= 0 {
			rest := strings.TrimPrefix(p[idx+len(marker):], "/")
			parts := strings.Split(rest, "/")
			if len(parts) > 0 && parts[0] != "" {
				return parts[0], true
			}
		}
	}
	// Match .../.cache/relay/skills/<64-hex>/<rev-or-slug>/...
	if idx := strings.Index(p, "/.cache/relay/skills/"); idx >= 0 {
		rest := strings.TrimPrefix(p[idx+len("/.cache/relay/skills/"):], "/")
		parts := strings.Split(rest, "/")
		var meaningful []string
		for _, seg := range parts {
			if seg == "" || feishuIsLongHex(seg) {
				continue
			}
			meaningful = append(meaningful, seg)
		}
		if len(meaningful) > 0 {
			return strings.Join(meaningful, "/"), true
		}
		if len(parts) > 0 && parts[0] != "" {
			short := parts[0]
			if len(short) > 8 {
				short = short[:8]
			}
			return "skill-" + short, true
		}
	}
	return "", false
}

func feishuIsLongHex(s string) bool {
	if len(s) < 16 {
		return false
	}
	for _, r := range s {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')) {
			return false
		}
	}
	return true
}

func feishuCleanPath(p string) string {
	p = strings.TrimSpace(p)
	if name, ok := feishuSkillDisplayName(p); ok {
		return name
	}
	if idx := strings.Index(p, "/.cache/relay/runs/"); idx >= 0 {
		rest := p[idx+len("/.cache/relay/runs/"):]
		if slash := strings.Index(rest, "/"); slash >= 0 && slash+1 < len(rest) {
			return rest[slash+1:]
		}
	}
	if strings.HasPrefix(p, "/tmp/.trae/cli/memories/") {
		return strings.TrimPrefix(p, "/tmp/.trae/cli/memories/")
	}
	if strings.HasPrefix(p, "/data00/") || strings.HasPrefix(p, "/home/") {
		parts := strings.Split(strings.TrimPrefix(p, "/"), "/")
		if len(parts) > 3 {
			return strings.Join(parts[len(parts)-2:], "/")
		}
	}
	return p
}

func feishuCleanLinePaths(line string) string {
	words := strings.Fields(line)
	for i, w := range words {
		if strings.HasPrefix(w, "/") && len(w) > 28 {
			words[i] = feishuCleanPath(w)
		}
	}
	return strings.Join(words, " ")
}

func feishuIsSearchCommand(activity *feishuActivity) bool {
	if activity == nil {
		return false
	}
	label, _ := feishuActivityIntent(activity)
	return label == "搜索代码" || label == "搜索"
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
