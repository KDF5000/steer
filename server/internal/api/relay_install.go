package api

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/KDF5000/steer/server/internal/store"
)

func installBaseURL(value string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(value))
	if err != nil || u == nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(value, "\r\n\x00") {
		return "", errors.New("Installation addresses must be HTTP or HTTPS URLs without credentials, query parameters, or fragments.")
	}
	return strings.TrimRight(u.String(), "/"), nil
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func relayInstallationScript(options store.RelayNodeInstallOptions, token, nodeID, nodeToken string) string {
	// Download completely before execution; a failed/partial download must never
	// install a partial script. Credentials are scoped to the generated Node.
	return fmt.Sprintf(`#!/bin/sh
set -eu
umask 077
install_dir=$(mktemp -d "${TMPDIR:-/tmp}/steer-relay-install.XXXXXX")
trap 'rm -rf "$install_dir"' EXIT
trap 'exit 1' HUP INT TERM
curl -fsSL --connect-timeout 15 --max-time 120 %s -o "$install_dir/install.sh"
RELAY_NODE_TOKEN=%s sh "$install_dir/install.sh" \
  --server %s --steer-server %s \
  --enrollment-token %s --node-id %s --force --install-service
`, shellQuote("https://raw.githubusercontent.com/KDF5000/relay/main/install.sh"), shellQuote(nodeToken), shellQuote(options.RelayServerURL), shellQuote(options.SteerServerURL), shellQuote(token), shellQuote(nodeID))
}

func (s *Server) relayNodeInstallScript(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	token := r.PathValue("token")
	if !strings.HasPrefix(token, "steer_enr_") || len(token) != len("steer_enr_")+43 {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Installation link is invalid, expired, or already used."})
		return
	}
	enrollment, err := s.store.ActiveRelayNodeEnrollment(r.Context(), tokenHash(token))
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Installation link is invalid, expired, or already used."})
		return
	}
	if err != nil {
		writeError(w, err)
		return
	}
	if enrollment.InstallOptions.RelayServerURL == "" || enrollment.InstallOptions.SteerServerURL == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Generate a new installation command in Steer."})
		return
	}
	nodeToken, err := s.issueRelayNodeCredential(r.Context(), enrollment.NodeID)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	w.Header().Set("Content-Type", "text/x-shellscript; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="install.sh"`)
	_, _ = w.Write([]byte(relayInstallationScript(enrollment.InstallOptions, token, enrollment.NodeID, nodeToken)))
}

func isRelayInstallRequest(r *http.Request) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/relay-node-enrollments/")
	return path != r.URL.Path && strings.HasSuffix(path, "/install.sh") && strings.Count(path, "/") == 1
}
