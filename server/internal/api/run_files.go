package api

import (
	"context"
	"encoding/base64"
	"html"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

func linkedFilePath(href string, documentPath ...string) string {
	if strings.ContainsRune(href, 0) || strings.HasPrefix(href, "//") {
		return ""
	}
	u, err := url.Parse(href)
	if err != nil || u.Opaque != "" || u.User != nil {
		return ""
	}
	if u.Scheme != "" && u.Scheme != "file" {
		return ""
	}
	if u.Host != "" && (u.Scheme != "file" || u.Host != "localhost") {
		return ""
	}
	if u.Path == "" {
		return ""
	}
	filePath := u.Path
	if len(documentPath) > 0 && !path.IsAbs(filePath) {
		filePath = path.Join(path.Dir(documentPath[0]), filePath)
	}
	return cleanLinkedFilePath(filePath)
}

func cleanLinkedFilePath(value string) string {
	if value == "" || strings.ContainsRune(value, 0) {
		return ""
	}
	p := path.Clean(value)
	if p == "." || p == "/" || p == ".." || strings.HasPrefix(p, "../") {
		return ""
	}
	return p
}

func replyLinkedFiles(content string, documentPath ...string) map[string]bool {
	result := map[string]bool{}
	source := []byte(content)
	doc := goldmark.DefaultParser().Parse(text.NewReader(source))
	_ = ast.Walk(doc, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		var destination []byte
		switch node := n.(type) {
		case *ast.Link:
			destination = node.Destination
		case *ast.Image:
			destination = node.Destination
		case *ast.AutoLink:
			destination = node.URL(source)
		}
		if file := linkedFilePath(html.UnescapeString(string(util.UnescapePunctuations(destination))), documentPath...); file != "" {
			result[file] = true
		}
		return ast.WalkContinue, nil
	})
	return result
}

// Run access and an Agent-authored link are both required. A client cannot turn
// a run's machine into an arbitrary absolute-path file browser.
func (s *Server) runFile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	runID := r.PathValue("id")
	link, err := s.store.RunLink(r.Context(), s.workspace(r), runID)
	if err != nil {
		writeError(w, err)
		return
	}
	requested := cleanLinkedFilePath(r.URL.Query().Get("path"))
	if requested == "" {
		writeJSON(w, 400, map[string]string{"error": "A valid linked file path is required."})
		return
	}
	contents, err := s.store.AgentReplyContentsForRun(r.Context(), s.workspace(r), runID)
	if err != nil {
		writeError(w, err)
		return
	}
	if link.Summary != nil {
		contents = append(contents, *link.Summary)
	}
	allowed := false
	linked := map[string]bool{}
	for _, content := range contents {
		for file := range replyLinkedFiles(content) {
			linked[file] = true
		}
	}
	allowed = linked[requested]
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	// A delivered Markdown document may embed local images or link other files.
	// Resolve those relative to that document, and verify its content on the same
	// Node. The client cannot nominate an unrelated document as authorization.
	if !allowed {
		source := cleanLinkedFilePath(r.URL.Query().Get("sourcePath"))
		if linked[source] && strings.EqualFold(path.Ext(source), ".md") {
			parent, parentErr := s.relayHTTP.Inspect(ctx, runID, "preview-file", source)
			if parentErr == nil && parent.Encoding == "base64" {
				data, decodeErr := base64.StdEncoding.DecodeString(parent.Content)
				if decodeErr == nil && utf8.Valid(data) && !strings.ContainsRune(string(data), 0) {
					allowed = replyLinkedFiles(string(data), source)[requested]
				}
			}
		}
	}
	if !allowed {
		writeJSON(w, 403, map[string]string{"error": "This file is not linked in an Agent reply for this run."})
		return
	}
	operation := "preview-file"
	download := strings.HasSuffix(r.URL.Path, "/download")
	if download {
		operation = "download-file"
	}
	result, err := s.relayHTTP.Inspect(ctx, runID, operation, requested)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not read the file from its execution Node: " + err.Error()})
		return
	}
	data, err := base64.StdEncoding.DecodeString(result.Content)
	if err != nil || result.Encoding != "base64" {
		writeJSON(w, 502, map[string]string{"error": "Relay returned invalid file content. Update Relay Server and Node to support linked files."})
		return
	}
	contentType := http.DetectContentType(data)
	if strings.EqualFold(path.Ext(requested), ".svg") && utf8.Valid(data) {
		contentType = "image/svg+xml"
	}
	if download {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(requested)}))
		_, _ = w.Write(data)
		return
	}
	encoding := "base64"
	content := result.Content
	if utf8.Valid(data) && !strings.ContainsRune(string(data), 0) && !strings.HasPrefix(contentType, "image/") && contentType != "application/pdf" {
		encoding, content = "utf8", string(data)
	}
	writeJSON(w, 200, map[string]any{"path": requested, "name": path.Base(requested), "content": content, "encoding": encoding, "content_type": contentType, "size": len(data)})
}
