package anchor

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEntryAuthBodyLimitAndKeyPermissions(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	dataDir := t.TempDir()
	svc, err := Open(ctx, dataDir, DefaultOrigin, "", "")
	if err != nil {
		t.Fatalf("Open tessera log: %v", err)
	}
	defer func() { _ = svc.Close(context.Background()) }()

	// Verify signer key file permissions are strictly 0600
	info, err := os.Stat(filepath.Join(dataDir, "tessera_signer.key"))
	if err != nil {
		t.Fatalf("stat signer key: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("expected signer key perm 0600, got %o", perm)
	}

	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)
	ts := httptest.NewServer(mux)
	defer ts.Close()

	validBody := `{"chainId":"C1","seq":1,"eventId":"01950000-0000-7000-8000-000000000010","entryHash":"abcd1234"}`

	// 1. Fail closed when authToken is empty and allowDevNoAuth is false
	resp, err := http.Post(ts.URL+"/v1/entries", "application/json", strings.NewReader(validBody))
	if err != nil {
		t.Fatalf("POST fail-closed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 fail-closed, got %d", resp.StatusCode)
	}

	// 2. Configure shared secret
	const secret = "test-tessera-secret-token"
	svc.SetAuth(secret, false)

	// Missing token -> 401 JSON
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/entries", strings.NewReader(validBody))
	req.Header.Set("Content-Type", "application/json")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST missing token: %v", err)
	}
	var errPayload map[string]string
	_ = json.NewDecoder(resp.Body).Decode(&errPayload)
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized || errPayload["error"] == "" {
		t.Fatalf("expected 401 JSON error, got status=%d body=%v", resp.StatusCode, errPayload)
	}

	// Wrong token -> 401
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/v1/entries", strings.NewReader(validBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(AuthHeaderName, "wrong-token")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST wrong token: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong token, got %d", resp.StatusCode)
	}

	// Valid X-Tessera-Token -> 201 Created
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/v1/entries", strings.NewReader(validBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(AuthHeaderName, secret)
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST valid X-Tessera-Token: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for valid X-Tessera-Token, got %d", resp.StatusCode)
	}

	// Valid Bearer token -> 201 Created
	validBody2 := `{"chainId":"C1","seq":2,"eventId":"01950000-0000-7000-8000-000000000011","entryHash":"efgh5678"}`
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/v1/entries", strings.NewReader(validBody2))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+secret)
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST valid Bearer token: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for valid Bearer token, got %d", resp.StatusCode)
	}

	// Oversized request body (> 64 KiB) -> 413 Request Entity Too Large
	oversized := `{"chainId":"C1","seq":3,"eventId":"e3","entryHash":"` + strings.Repeat("a", int(maxEntryBodyBytes)+1024) + `"}`
	req, _ = http.NewRequest(http.MethodPost, ts.URL+"/v1/entries", bytes.NewBufferString(oversized))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(AuthHeaderName, secret)
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST oversized: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized payload, got %d", resp.StatusCode)
	}

	// Health endpoint remains public without auth header
	healthResp, err := http.Get(ts.URL + "/v1/health")
	if err != nil {
		t.Fatalf("GET health: %v", err)
	}
	healthResp.Body.Close()
	if healthResp.StatusCode != http.StatusOK {
		t.Fatalf("expected public health 200 OK, got %d", healthResp.StatusCode)
	}

	// Explicit dev no-auth mode allows unauthenticated POST
	svc.SetAuth("", true)
	validBody3 := `{"chainId":"C1","seq":3,"eventId":"01950000-0000-7000-8000-000000000012","entryHash":"99990000"}`
	resp, err = http.Post(ts.URL+"/v1/entries", "application/json", strings.NewReader(validBody3))
	if err != nil {
		t.Fatalf("POST dev no-auth: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 in explicit dev no-auth mode, got %d", resp.StatusCode)
	}
}

