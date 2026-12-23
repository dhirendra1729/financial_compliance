package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/kfs/tessera-anchor/anchor"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	port := envOrDefault("TESSERA_PORT", "8090")
	dataDir := envOrDefault("TESSERA_DATA_DIR", "./data/tessera-log")
	origin := envOrDefault("TESSERA_ORIGIN", anchor.DefaultOrigin)
	skey := os.Getenv("TESSERA_NOTE_SIGNER_KEY")
	vkey := os.Getenv("TESSERA_NOTE_VERIFIER_KEY")
	authToken := strings.TrimSpace(os.Getenv("TESSERA_AUTH_TOKEN"))
	allowDevNoAuth := strings.EqualFold(strings.TrimSpace(os.Getenv("TESSERA_ALLOW_DEV_NO_AUTH")), "true") ||
		strings.EqualFold(strings.TrimSpace(os.Getenv("TESSERA_ENV")), "dev")

	if authToken == "" && !allowDevNoAuth {
		log.Fatal("TESSERA_AUTH_TOKEN is required (set TESSERA_ALLOW_DEV_NO_AUTH=true or TESSERA_ENV=dev only for local development)")
	}

	svc, err := anchor.Open(ctx, dataDir, origin, skey, vkey)
	if err != nil {
		log.Fatalf("failed to open tessera log: %v", err)
	}
	svc.SetAuth(authToken, allowDevNoAuth)
	defer func() {
		shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancelShutdown()
		_ = svc.Close(shutdownCtx)
	}()

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancelShutdown()
		_ = srv.Shutdown(shutdownCtx)
	}()

	log.Printf("tessera-anchor listening on :%s (origin=%s dataDir=%s authEnabled=%t)", port, origin, dataDir, authToken != "")
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("http server error: %v", err)
	}
}

func envOrDefault(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}

