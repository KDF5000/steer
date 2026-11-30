package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/KDF5000/relay/transport/httpapi"
	"github.com/KDF5000/steer/server/internal/store"
	"github.com/google/uuid"
)

func TestReplyFileLinksUseMarkdownSemantics(t *testing.T) {
	content := "[doc](file:///home/user/report%20%23%25.md)\n![img](<file:///home/user/diagram (1).svg>)\n[reference][out]\n\n[out]: /tmp/result.pdf\n\n`[secret](/etc/passwd)`\n\n```\n[x](/etc/shadow)\n```\n[web](https://host/remote.pdf)"
	links := replyLinkedFiles(content)
	for _, p := range []string{"/home/user/report #%.md", "/home/user/diagram (1).svg", "/tmp/result.pdf"} {
		if !links[p] {
			t.Fatalf("missing %s: %+v", p, links)
		}
	}
	for _, p := range []string{"/etc/passwd", "/etc/shadow", "https://host/remote.pdf"} {
		if links[p] {
			t.Fatalf("non-link accepted: %s", p)
		}
	}
	if !replyLinkedFiles("![image](../diagram.png)", "/home/user/docs/report.md")["/home/user/diagram.png"] {
		t.Fatal("document relative image was not resolved")
	}
	if len(replyLinkedFiles("[remote](file://other-host/etc/passwd)")) != 0 {
		t.Fatal("remote file host accepted")
	}
}

func TestRunFilePreviewDownloadAndAuthorization(t *testing.T) {
	db := os.Getenv("STEER_TEST_DATABASE_URL")
	if db == "" {
		t.Skip("set STEER_TEST_DATABASE_URL")
	}
	ctx := context.Background()
	st, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	suffix := uuid.NewString()
	user, ws, _, err := st.CreateUser(ctx, "files-"+suffix+"@example.test", "File owner", "unused", "")
	if err != nil {
		t.Fatal(err)
	}
	agent, err := st.CreateAgent(ctx, ws.ID, store.Agent{Name: "Generator", RuntimeProvider: "test"})
	if err != nil {
		t.Fatal(err)
	}
	sessionID := uuid.NewString()
	if _, err := st.EnsureSession(ctx, ws.ID, sessionID, "Files", agent.ID, nil, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	runID := "original-run-" + suffix
	if _, _, err := st.SaveChatRun(ctx, ws.ID, sessionID, agent.ID, "[user secret](/etc/passwd)", runID, "running"); err != nil {
		t.Fatal(err)
	}
	if err := st.UpdateRun(ctx, ws.ID, runID, "succeeded", "[report](file:///home/user/report%20%23%25.md)\n[svg](/home/user/diagram.svg)\n[pdf](/home/user/doc.pdf)\n`[secret](/etc/shadow)`", nil, 1); err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.SaveChatRun(ctx, ws.ID, sessionID, agent.ID, "continue on another Runtime", "new-run-"+suffix, "running"); err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{"/home/user/report #%.md": []byte("# Report\n![diagram](embedded.png)\n"), "/home/user/embedded.png": []byte("\x89PNG\r\n\x1a\n\x00"), "/home/user/diagram.svg": []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), "/home/user/doc.pdf": []byte("%PDF-1.7\n\x00")}
	requests := atomic.Int64{}
	relayServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Header.Get("Authorization") != "Bearer host-only" || r.URL.Path != "/v1/runs/"+runID+"/workspace" {
			t.Error("wrong execution Run or Relay credential")
		}
		p := r.URL.Query().Get("path")
		data, ok := files[p]
		if !ok {
			t.Errorf("unapproved path reached Relay: %s", p)
			http.Error(w, "missing", 404)
			return
		}
		writeJSON(w, 200, httpapi.InspectionResult{Path: p, ContentType: http.DetectContentType(data), Encoding: "base64", Content: base64.StdEncoding.EncodeToString(data)})
	}))
	defer relayServer.Close()
	rawSession := "files-session-" + suffix
	if err := st.CreateAuthSession(ctx, user.ID, tokenHash(rawSession), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	handler := New(st, relayServer.URL, "host-only", relayServer.URL, ws.ID, nil, WithAuthentication(time.Hour)).Handler()
	call := func(file, mode, source string, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("GET", "/api/v1/runs/"+runID+"/files/"+mode+"?path="+url.QueryEscape(file)+"&sourcePath="+url.QueryEscape(source), nil)
		r.AddCookie(&http.Cookie{Name: authCookieName, Value: rawSession})
		r.Header.Set("X-Steer-Workspace", ws.ID)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("file %s = %d: %s", file, w.Code, w.Body.String())
		}
		return w
	}
	preview := call("/home/user/report #%.md", "content", "", 200)
	if !strings.Contains(preview.Body.String(), `"encoding":"utf8"`) || preview.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("text preview/caching incorrect")
	}
	download := call("/home/user/doc.pdf", "download", "", 200)
	if !bytes.Equal(download.Body.Bytes(), files["/home/user/doc.pdf"]) || !strings.Contains(download.Header().Get("Content-Disposition"), "attachment") {
		t.Fatal("binary download corrupted")
	}
	svg := call("/home/user/diagram.svg", "content", "", 200)
	if !strings.Contains(svg.Body.String(), `"content_type":"image/svg+xml"`) || !strings.Contains(svg.Body.String(), `"encoding":"base64"`) {
		t.Fatal("SVG was not placed in image context")
	}
	call("/home/user/embedded.png", "content", "/home/user/report #%.md", 200)
	before := requests.Load()
	call("/etc/passwd", "content", "", 403)
	call("/etc/shadow", "download", "", 403)
	call("/home/user/embedded.png", "content", "/etc/secret.md", 403)
	if requests.Load() != before {
		t.Fatal("denied file access reached Relay")
	}
	unauth := httptest.NewRecorder()
	handler.ServeHTTP(unauth, httptest.NewRequest("GET", "/api/v1/runs/"+runID+"/files/download?path=/home/user/doc.pdf", nil))
	if unauth.Code != 401 {
		t.Fatal("unauthenticated download accepted")
	}
	other, err := st.CreateWorkspace(ctx, user.ID, "Other workspace")
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/api/v1/runs/"+runID+"/files/download?path=/home/user/doc.pdf", nil)
	r.Header.Set("X-Steer-Workspace", other.ID)
	r.AddCookie(&http.Cookie{Name: authCookieName, Value: rawSession})
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 404 {
		t.Fatal("cross-workspace file access accepted")
	}
}
