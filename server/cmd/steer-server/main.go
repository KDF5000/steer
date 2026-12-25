package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	steerapi "github.com/KDF5000/steer/server/internal/api"
	"github.com/KDF5000/steer/server/internal/apns"
	"github.com/KDF5000/steer/server/internal/store"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	databaseURL := env("DATABASE_URL", "postgres://steer:steer@127.0.0.1:54329/steer")
	st, err := store.Open(ctx, databaseURL)
	if err != nil {
		slog.Error("database unavailable", "error", err)
		os.Exit(1)
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		slog.Error("migration failed", "error", err)
		os.Exit(1)
	}
	workspaceID := env("STEER_DEFAULT_WORKSPACE_ID", "default")
	if err := st.EnsureWorkspace(ctx, workspaceID, env("STEER_DEFAULT_WORKSPACE_NAME", "Personal workspace")); err != nil {
		slog.Error("workspace bootstrap failed", "error", err)
		os.Exit(1)
	}
	var watchPush *apns.Client
	if os.Getenv("STEER_APNS_KEY_FILE") != "" {
		watchPush, err = apns.New(apns.Config{KeyFile: os.Getenv("STEER_APNS_KEY_FILE"), KeyID: os.Getenv("STEER_APNS_KEY_ID"), TeamID: os.Getenv("STEER_APNS_TEAM_ID"), Topic: os.Getenv("STEER_APNS_TOPIC")})
		if err != nil {
			slog.Warn("watch background notifications unavailable", "error", err)
		}
	}
	relayURL := env("RELAY_BASE_URL", "http://127.0.0.1:8787")
	apiServer := steerapi.New(st, relayURL, os.Getenv("RELAY_HOST_TOKEN"), env("RELAY_PUBLIC_URL", relayURL), workspaceID, strings.Split(env("STEER_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"), ","), steerapi.WithAuthentication(30*24*time.Hour), steerapi.WithCredentialEncryptionKey(os.Getenv("STEER_CREDENTIAL_ENCRYPTION_KEY")), steerapi.WithWatchNotifications(watchPush))
	if err := apiServer.StartIntegrations(ctx); err != nil {
		slog.Error("integration manager failed to start", "error", err)
	}
	defer apiServer.StopIntegrations()
	stopWatchNotifications := apiServer.StartWatchNotifications(ctx)
	defer stopWatchNotifications()
	stopUsageSync := apiServer.StartUsageSync(ctx)
	defer stopUsageSync()
	stopCodebaseWorkers := apiServer.StartCodebaseWorkers(ctx)
	defer stopCodebaseWorkers()
	stopVerificationWorkers := apiServer.StartVerificationWorkers(ctx)
	defer stopVerificationWorkers()
	go apiServer.RunCoordinationWorker(ctx)
	handler := apiServer.Handler()
	server := &http.Server{Addr: env("STEER_ADDR", ":8080"), Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		slog.Info("Steer server listening", "address", server.Addr, "authentication", "enabled")
		if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("server stopped", "error", err)
			os.Exit(1)
		}
	}()
	<-ctx.Done()
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	_ = server.Shutdown(shutdownCtx)
}
func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
