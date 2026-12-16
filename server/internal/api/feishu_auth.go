package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/KDF5000/steer/server/internal/store"
	lark "github.com/larksuite/oapi-sdk-go/v3"
	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	larkws "github.com/larksuite/oapi-sdk-go/v3/ws"
)

const feishuKeylessBaseURL = "https://fsopen.bytedance.net"

func (s *Server) feishuIntegrationCredentials(input *integrationInput, existing *store.WorkspaceIntegration) ([]byte, error) {
	method := strings.TrimSpace(input.AuthMethod)
	if method == "" && existing != nil {
		method = existing.AuthMethod
	}
	if method == "" {
		method = store.FeishuAuthAppSecret
	}
	input.AuthMethod = method

	switch method {
	case store.FeishuAuthClientAssertion:
		if input.AppSecret != "" {
			return nil, taskRequestError{Status: http.StatusBadRequest, Message: "App Secret cannot be used with Client Assertion."}
		}
		enabled := existing == nil || existing.Enabled
		if input.Enabled != nil {
			enabled = *input.Enabled
		}
		if enabled {
			if _, err := configuredFeishuAssertionProvider(); err != nil {
				return nil, taskRequestError{Status: http.StatusServiceUnavailable, Message: err.Error()}
			}
		}
		return []byte{}, nil
	case store.FeishuAuthAppSecret:
		if input.AppSecret != "" {
			return s.encryptCredential(input.AppSecret)
		}
		if existing != nil && strings.EqualFold(existing.ExternalAppID, input.AppID) && len(existing.EncryptedCredentials) > 0 {
			return existing.EncryptedCredentials, nil
		}
		return nil, taskRequestError{Status: http.StatusBadRequest, Message: "appSecret is required"}
	default:
		return nil, taskRequestError{Status: http.StatusBadRequest, Message: "Invalid Feishu authentication method."}
	}
}

// The deployment supplies the TSP adapter so the public server can build
// without depending on an internal module. No part of the command comes from
// the bot configuration or a Feishu message.
type feishuAssertionProvider struct {
	executable string
}

func configuredFeishuAssertionProvider() (*feishuAssertionProvider, error) {
	path := strings.TrimSpace(os.Getenv("STEER_FEISHU_ASSERTION_PROVIDER"))
	if !filepath.IsAbs(path) {
		return nil, errors.New("Feishu Client Assertion provider is not configured; set STEER_FEISHU_ASSERTION_PROVIDER on steer-server")
	}
	executable, err := exec.LookPath(path)
	if err != nil {
		return nil, errors.New("Feishu Client Assertion provider is not executable")
	}
	return &feishuAssertionProvider{executable: executable}, nil
}

func (p *feishuAssertionProvider) RetrieveToken(ctx context.Context, audience string) (*larkcore.Token, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, p.executable, audience)
	cmd.WaitDelay = time.Second
	output, err := cmd.Output()
	if err != nil {
		return nil, errors.New("Feishu Client Assertion provider could not issue a token")
	}
	var token larkcore.Token
	if err := json.Unmarshal(output, &token); err != nil || strings.TrimSpace(token.Value) == "" {
		return nil, errors.New("Feishu Client Assertion provider returned an invalid token response")
	}
	return &token, nil
}

func (s *Server) feishuClients(item store.WorkspaceIntegration) (*lark.Client, *larkws.Client, error) {
	switch item.AuthMethod {
	case store.FeishuAuthClientAssertion:
		provider, err := configuredFeishuAssertionProvider()
		if err != nil {
			return nil, nil, err
		}
		return lark.NewClient(item.ExternalAppID, "",
				lark.WithLogLevel(larkcore.LogLevelWarn),
				lark.WithOpenBaseUrl(feishuKeylessBaseURL),
				lark.WithOAuthBaseUrl(feishuKeylessBaseURL),
				lark.WithClientAssertionProvider(provider),
			), newFeishuWSClient(item.ExternalAppID, "",
				larkws.WithDomain(feishuKeylessBaseURL),
				larkws.WithClientAssertionProvider(provider),
			), nil
	case "", store.FeishuAuthAppSecret:
		secret, err := s.decryptCredential(item.EncryptedCredentials)
		if err != nil {
			return nil, nil, err
		}
		return lark.NewClient(item.ExternalAppID, secret, lark.WithLogLevel(larkcore.LogLevelWarn)),
			newFeishuWSClient(item.ExternalAppID, secret), nil
	default:
		return nil, nil, errors.New("invalid Feishu authentication method")
	}
}
