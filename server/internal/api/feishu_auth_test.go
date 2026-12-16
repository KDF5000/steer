package api

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/KDF5000/steer/server/internal/store"
)

func TestFeishuAuthenticationSwitch(t *testing.T) {
	t.Setenv("STEER_FEISHU_ASSERTION_PROVIDER", "")
	server := &Server{}
	WithCredentialEncryptionKey("test-key")(server)
	secret, err := server.encryptCredential("old-secret")
	if err != nil {
		t.Fatal(err)
	}
	old := &store.WorkspaceIntegration{
		ExternalAppID: "cli_old", AuthMethod: store.FeishuAuthAppSecret,
		EncryptedCredentials: secret, Enabled: true,
	}
	legacyEdit := &integrationInput{AppID: "cli_old"}
	kept, err := server.feishuIntegrationCredentials(legacyEdit, old)
	if err != nil || string(kept) != string(secret) || legacyEdit.AuthMethod != store.FeishuAuthAppSecret {
		t.Fatalf("legacy edit did not preserve the saved secret: %v", err)
	}
	keyless := &integrationInput{AppID: "cli_old", AuthMethod: store.FeishuAuthClientAssertion}
	if _, err := server.feishuIntegrationCredentials(keyless, old); err == nil {
		t.Fatal("enabled keyless configuration accepted without a provider")
	}
	disabled := false
	keyless.Enabled = &disabled
	empty, err := server.feishuIntegrationCredentials(keyless, old)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("disabled keyless integration retained old secret or could not be saved: %v", err)
	}
	old.AuthMethod, old.EncryptedCredentials, old.Enabled = store.FeishuAuthClientAssertion, empty, false
	legacyEdit.AuthMethod = ""
	if _, err := server.feishuIntegrationCredentials(legacyEdit, old); err != nil || legacyEdit.AuthMethod != store.FeishuAuthClientAssertion {
		t.Fatalf("omitting authentication method did not preserve keyless mode: %v", err)
	}
	legacyEdit.AuthMethod = store.FeishuAuthAppSecret
	if _, err := server.feishuIntegrationCredentials(legacyEdit, old); err == nil {
		t.Fatal("changing from keyless to App Secret succeeded without a new secret")
	}
}

func TestFeishuAssertionProviderUsesDeploymentExecutable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "provider")
	script := "#!/bin/sh\n" +
		"[ \"$1\" = fsopen.bytedance.net ] || exit 1\n" +
		"printf '%s' '{\"value\":\"test-assertion\",\"targetInfo\":{\"targetService\":\"tsp.example\",\"targetPrefix\":\"/proxy\"}}'\n"
	if err := os.WriteFile(path, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STEER_FEISHU_ASSERTION_PROVIDER", path)
	provider, err := configuredFeishuAssertionProvider()
	if err != nil {
		t.Fatal(err)
	}
	token, err := provider.RetrieveToken(context.Background(), "fsopen.bytedance.net")
	if err != nil || token.Value != "test-assertion" || token.TargetInfo == nil || token.TargetInfo.TargetPrefix != "/proxy" {
		t.Fatalf("provider response was not passed to the Lark SDK: %v", err)
	}
	server := &Server{}
	input := &integrationInput{AppID: "cli_test", AuthMethod: store.FeishuAuthClientAssertion}
	if _, err := server.feishuIntegrationCredentials(input, nil); err != nil {
		t.Fatal(err)
	}
	apiClient, wsClient, err := server.feishuClients(store.WorkspaceIntegration{
		ExternalAppID: input.AppID, AuthMethod: input.AuthMethod,
	})
	if err != nil || apiClient == nil || wsClient == nil {
		t.Fatalf("keyless clients could not initialize without an encryption key: %v", err)
	}
}
