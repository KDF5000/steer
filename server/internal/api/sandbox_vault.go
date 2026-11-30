package api

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/KDF5000/steer/server/internal/store"
)

var validVaultProvider = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,64}$`)

const maxSandboxVaultBytes = 4 << 20 // 4 MiB compressed credential bundle

func (s *Server) getSandboxVaultCredential(w http.ResponseWriter, r *http.Request) {
	claims, err := s.verifySandboxRunToken(r.Context(), r.Header.Get("X-Relay-Run-Token"))
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": err.Error()})
		return
	}
	provider := strings.TrimSpace(r.PathValue("provider"))
	if !validVaultProvider.MatchString(provider) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid provider name"})
		return
	}
	ciphertext, err := s.store.UserSandboxCredential(r.Context(), claims.OpenID, provider)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "credential not found"})
			return
		}
		writeError(w, err)
		return
	}
	plaintext, err := s.decryptCredential(ciphertext)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"provider": provider,
		"data":     plaintext,
	})
}

func (s *Server) putSandboxVaultCredential(w http.ResponseWriter, r *http.Request) {
	claims, err := s.verifySandboxRunToken(r.Context(), r.Header.Get("X-Relay-Run-Token"))
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": err.Error()})
		return
	}
	provider := strings.TrimSpace(r.PathValue("provider"))
	if !validVaultProvider.MatchString(provider) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid provider name"})
		return
	}
	var in struct {
		Data string `json:"data"` // base64-encoded tar.gz bundle
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, maxSandboxVaultBytes*2)).Decode(&in); err != nil || strings.TrimSpace(in.Data) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "data is required"})
		return
	}
	raw, err := base64.StdEncoding.DecodeString(in.Data)
	if err != nil || len(raw) == 0 || len(raw) > maxSandboxVaultBytes {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "data must be valid base64 within size limit"})
		return
	}
	ciphertext, err := s.encryptCredential(in.Data)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := s.store.UpsertUserSandboxCredential(r.Context(), claims.OpenID, provider, ciphertext); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "provider": provider})
}
