package api

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func TestRelayInstallScriptQuotesArgumentsAndStopsOnFailedDownload(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("requires sh")
	}
	dir := t.TempDir()
	installer := filepath.Join(dir, "fixture.sh")
	if err := os.WriteFile(installer, []byte("#!/bin/sh\nset -eu\nprintf '%s\\n' \"$@\" >\"$INSTALL_ARGS\"\nprintf '%s' \"$RELAY_NODE_TOKEN\" >\"$INSTALL_TOKEN\"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "curl"), []byte("#!/bin/sh\nset -eu\n[ \"${FAIL_DOWNLOAD:-0}\" != 1 ] || exit 22\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = -o ]; then cp \"$FAKE_INSTALLER\" \"$2\"; exit; fi\n  shift\ndone\nexit 2\n"), 0700); err != nil {
		t.Fatal(err)
	}
	options := store.RelayNodeInstallOptions{RelayServerURL: "https://relay.example.test/path'$(touch injected)", SteerServerURL: "https://steer.example.test/api/v1"}
	script := relayInstallationScript(options, "steer_enr_test'$(touch injected)", "node_test", "relay_node_v1.test'$(touch injected)")
	syntax := exec.Command("sh", "-n")
	syntax.Stdin = strings.NewReader(script)
	if output, err := syntax.CombinedOutput(); err != nil {
		t.Fatalf("invalid script: %v %s", err, output)
	}
	for _, failed := range []bool{false, true} {
		t.Run(map[bool]string{false: "success", true: "download-failure"}[failed], func(t *testing.T) {
			argsPath := filepath.Join(dir, "args")
			tokenPath := filepath.Join(dir, "token")
			_ = os.Remove(argsPath)
			command := exec.Command("sh")
			command.Dir = dir
			command.Stdin = strings.NewReader(script)
			command.Env = append(os.Environ(), "PATH="+dir+":"+os.Getenv("PATH"), "TMPDIR="+dir, "FAKE_INSTALLER="+installer, "INSTALL_ARGS="+argsPath, "INSTALL_TOKEN="+tokenPath)
			if failed {
				command.Env = append(command.Env, "FAIL_DOWNLOAD=1")
			}
			output, err := command.CombinedOutput()
			if failed {
				if err == nil {
					t.Fatal("failed download succeeded")
				}
				if _, err := os.Stat(argsPath); !os.IsNotExist(err) {
					t.Fatal("executed installer after download failure")
				}
			} else {
				if err != nil {
					t.Fatalf("script: %v %s", err, output)
				}
				args, err := os.ReadFile(argsPath)
				if err != nil {
					t.Fatal(err)
				}
				if string(args) != "--server\n"+options.RelayServerURL+"\n--steer-server\n"+options.SteerServerURL+"\n--enrollment-token\nsteer_enr_test'$(touch injected)\n--node-id\nnode_test\n--force\n--install-service\n" {
					t.Fatalf("arguments changed: %s", args)
				}
				token, err := os.ReadFile(tokenPath)
				if err != nil || string(token) != "relay_node_v1.test'$(touch injected)" {
					t.Fatal("Node token changed")
				}
			}
			if _, err := os.Stat(filepath.Join(dir, "injected")); !os.IsNotExist(err) {
				t.Fatal("shell injection")
			}
			leftovers, _ := filepath.Glob(filepath.Join(dir, "steer-relay-install.*"))
			if len(leftovers) != 0 {
				t.Fatal("installation temporary files were retained")
			}
		})
	}
}

func TestRelayInstallURLValidation(t *testing.T) {
	for _, value := range []string{"file:///tmp/install", "https://user:password@steer.test", "https://steer.test/?token=secret", "https://steer.test/#fragment", "https://steer.test/\ninjected", "https://"} {
		if _, err := installBaseURL(value); err == nil {
			t.Fatalf("accepted %q", value)
		}
	}
	if value, err := installBaseURL("http://10.37.127.105:8787/"); err != nil || value != "http://10.37.127.105:8787" {
		t.Fatalf("private address: %s %v", value, err)
	}
}

func TestRelayInstallRequestLogsRedactCredentials(t *testing.T) {
	var log bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	server := &Server{}
	handler := server.logRequests(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		request := httptest.NewRequest(method, "/api/v1/relay-node-enrollments/steer_enr_secret/install.sh", nil).WithContext(context.Background())
		handler.ServeHTTP(httptest.NewRecorder(), request)
	}
	if strings.Contains(log.String(), "steer_enr_secret") || !strings.Contains(log.String(), "[redacted]") {
		t.Fatalf("credential appeared in request log: %s", log.String())
	}
}
