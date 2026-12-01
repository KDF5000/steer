package api

import (
	"encoding/json"
	"strings"
)

const unreadableFeishuCard = "[飞书卡片：未获得可读正文]"

// Message.Get returns a readable projection of interactive cards as
// {title,elements:[[text/link/...]]}. Events and other APIs can contain full
// legacy or schema 2.0 cards instead. Keep their visible content, not action
// payloads, template IDs or callback credentials.
func parseFeishuCardContent(content string) string {
	var card any
	if json.Unmarshal([]byte(content), &card) != nil {
		return unreadableFeishuCard
	}
	text := strings.TrimSpace(feishuCardText(card, 0))
	if text == "" {
		return unreadableFeishuCard
	}
	return feishuLimit(text, 32<<10)
}

func feishuCardText(value any, depth int) string {
	if depth > 32 {
		return ""
	}
	switch v := value.(type) {
	case string:
		return v
	case []any:
		parts := []string{}
		for _, item := range v {
			// The Message.Get projection uses rows of inline spans. Preserve
			// adjacency so metric names, numbers and links stay on one line.
			if row, ok := item.([]any); ok {
				var spans strings.Builder
				for _, span := range row {
					spans.WriteString(feishuCardText(span, depth+1))
				}
				if text := spans.String(); text != "" {
					parts = append(parts, text)
				}
			} else if text := feishuCardText(item, depth+1); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, "\n")
	case map[string]any:
		tag, _ := v["tag"].(string)
		if tag == "hr" {
			return "\n---\n"
		}
		if tag == "img" || tag == "image" {
			if alt := feishuCardText(v["alt"], depth+1); alt != "" {
				return "[图片：" + alt + "]"
			}
			return "[图片]"
		}
		if tag == "a" || tag == "button" {
			label := feishuCardText(v["text"], depth+1)
			address, _ := v["href"].(string)
			if address == "" {
				address, _ = v["url"].(string)
			}
			if address == "" {
				if multi, ok := v["multi_url"].(map[string]any); ok {
					address, _ = multi["url"].(string)
					if address == "" {
						address, _ = multi["pc_url"].(string)
					}
				}
			}
			if strings.HasPrefix(address, "https://") || strings.HasPrefix(address, "http://") {
				if label == "" {
					label = address
				}
				return "[" + label + "](" + address + ")"
			}
			return label
		}
		if tag == "text" || tag == "plain_text" || tag == "lark_md" || tag == "markdown" {
			if text := feishuCardText(v["content"], depth+1); text != "" {
				return text
			}
			return feishuCardText(v["text"], depth+1)
		}
		parts := []string{}
		for _, key := range []string{"header", "title", "subtitle", "text", "content", "body", "elements", "fields", "columns", "actions", "label", "placeholder", "options"} {
			// A template's data/variables and callback value are deliberately not
			// traversed: they are not the rendered message body.
			if text := feishuCardText(v[key], depth+1); text != "" {
				parts = append(parts, text)
			}
		}
		if localized, ok := v["i18n_elements"].(map[string]any); ok {
			for _, locale := range []string{"zh_cn", "en_us", "ja_jp"} {
				if text := feishuCardText(localized[locale], depth+1); text != "" {
					parts = append(parts, text)
					break
				}
			}
		}
		return strings.Join(parts, "\n")
	}
	return ""
}
