package anchor

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAppendCheckpointInclusionProofAndTamperRejection(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	svc, err := Open(ctx, t.TempDir(), DefaultOrigin, "", "")
	if err != nil {
		t.Fatalf("Open tessera log: %v", err)
	}
	defer func() { _ = svc.Close(context.Background()) }()

	r0, err := svc.AppendAndPublish(ctx, LeafRecord{
		ChainID:   "M4_CHAIN_1",
		Seq:       1,
		EventID:   "01950000-0000-7000-8000-000000000001",
		EntryHash: "aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff66667777888899990000",
	})
	if err != nil {
		t.Fatalf("AppendAndPublish leaf 0: %v", err)
	}
	if r0.LeafIndex != 0 || r0.TreeSize < 1 {
		t.Fatalf("unexpected receipt 0: %+v", r0)
	}

	r1, err := svc.AppendAndPublish(ctx, LeafRecord{
		ChainID:   "M4_CHAIN_1",
		Seq:       2,
		EventID:   "01950000-0000-7000-8000-000000000002",
		EntryHash: "1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff",
	})
	if err != nil {
		t.Fatalf("AppendAndPublish leaf 1: %v", err)
	}
	if r1.LeafIndex != 1 || r1.TreeSize < 2 {
		t.Fatalf("unexpected receipt 1: %+v", r1)
	}

	proofOK, err := svc.ProveInclusion(ctx, 0, nil)
	if err != nil {
		t.Fatalf("ProveInclusion(0): %v", err)
	}
	if !proofOK.Verified || len(proofOK.ProofHashesHex) == 0 {
		t.Fatalf("expected verified non-empty inclusion proof, got: %+v", proofOK)
	}

	// Tampered leaf payload must fail RFC 6962 inclusion verification against the signed root
	proofTampered, err := svc.ProveInclusion(ctx, 0, []byte(`{"entryHash":"tampered"}`))
	if err != nil {
		t.Fatalf("ProveInclusion(tampered): %v", err)
	}
	if proofTampered.Verified {
		t.Fatalf("tampered leaf should never verify against signed C2SP checkpoint root")
	}

	// HTTP routing check
	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)
	ts := httptest.NewServer(mux)
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/v1/proofs/inclusion?index=1")
	if err != nil {
		t.Fatalf("HTTP GET inclusion: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d", resp.StatusCode)
	}
	var parsed InclusionProofResult
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if !parsed.Verified {
		t.Fatalf("expected verified HTTP inclusion proof")
	}

	// Health check
	healthResp, err := http.Get(ts.URL + "/v1/health")
	if err != nil {
		t.Fatalf("HTTP GET health: %v", err)
	}
	defer healthResp.Body.Close()
	var buf bytes.Buffer
	_, _ = buf.ReadFrom(healthResp.Body)
	if healthResp.StatusCode != http.StatusOK || !bytes.Contains(buf.Bytes(), []byte(DefaultOrigin)) {
		t.Fatalf("unexpected health response: status=%d body=%s", healthResp.StatusCode, buf.String())
	}
}

