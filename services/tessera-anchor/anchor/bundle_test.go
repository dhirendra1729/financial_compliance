package anchor

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"go/parser"
	"go/token"
	"strings"
	"testing"
	"time"

	"golang.org/x/mod/sumdb/note"
)

func buildLiveTestBundle(t *testing.T) (*ProofBundle, string) {
	t.Helper()
	return buildLiveTestBundleWithSeqs(t, "OFFLINE_VERIFY_CHAIN_1", []int64{1, 2, 3})
}

func buildLiveTestBundleWithSeqs(t *testing.T, chainID string, seqs []int64) (*ProofBundle, string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	svc, err := Open(ctx, t.TempDir(), DefaultOrigin, "", "")
	if err != nil {
		t.Fatalf("Open tessera log: %v", err)
	}
	t.Cleanup(func() { _ = svc.Close(context.Background()) })

	type spec struct {
		seq        int64
		eventID    string
		occurredAt string
		verdict    string
	}
	verdicts := []string{"PASS", "PASS", "REVIEW"}
	specs := make([]spec, 0, len(seqs))
	for i, seq := range seqs {
		ts := time.Date(2026, 6, 15, 10, 20, 30+i, (i*500%1000)*1_000_000, time.UTC)
		if i == 2 {
			ts = time.Date(2026, 6, 15, 10, 20, 32, 345_000_000, time.UTC)
		}
		specs = append(specs, spec{
			seq:        seq,
			eventID:    fmt.Sprintf("01950000-0000-7000-8000-%012d", i+1),
			occurredAt: FormatJavaISOInstantMillis(ts),
			verdict:    verdicts[i%len(verdicts)],
		})
	}

	type staged struct {
		seq        int64
		eventID    string
		prevHash   string
		entryHash  string
		occurredAt string
		jcs        string
		leafIndex  uint64
		leafData   string
	}

	prevHash := GenesisPrevHash
	items := make([]staged, 0, len(specs))
	for _, s := range specs {
		ts, err := time.Parse(time.RFC3339Nano, s.occurredAt)
		if err != nil {
			t.Fatalf("parse ts %q: %v", s.occurredAt, err)
		}
		jcs := fmt.Sprintf(`{"chainId":%q,"eventId":%q,"verdict":%q}`, chainID, s.eventID, s.verdict)
		entryHash := ComputeEntryHash(chainID, prevHash, ts, jcs)
		leaf := LeafRecord{
			ChainID:   chainID,
			Seq:       s.seq,
			EventID:   s.eventID,
			EntryHash: entryHash,
		}
		leafBytes, err := json.Marshal(leaf)
		if err != nil {
			t.Fatalf("marshal leaf: %v", err)
		}
		receipt, err := svc.AppendAndPublish(ctx, leaf)
		if err != nil {
			t.Fatalf("AppendAndPublish seq=%d: %v", s.seq, err)
		}
		items = append(items, staged{
			seq:        s.seq,
			eventID:    s.eventID,
			prevHash:   prevHash,
			entryHash:  entryHash,
			occurredAt: FormatJavaISOInstantMillis(ts),
			jcs:        jcs,
			leafIndex:  receipt.LeafIndex,
			leafData:   string(leafBytes),
		})
		prevHash = entryHash
	}

	snap, err := svc.LatestCheckpoint(ctx)
	if err != nil {
		t.Fatalf("LatestCheckpoint: %v", err)
	}

	events := make([]BundleEvent, 0, len(items))
	for _, it := range items {
		p, err := svc.ProveInclusion(ctx, it.leafIndex, nil)
		if err != nil {
			t.Fatalf("ProveInclusion(%d): %v", it.leafIndex, err)
		}
		if !p.Verified {
			t.Fatalf("expected live proof to verify for leafIndex=%d", it.leafIndex)
		}
		events = append(events, BundleEvent{
			Seq:              it.seq,
			EventID:          it.eventID,
			PrevHash:         it.prevHash,
			EntryHash:        it.entryHash,
			OccurredAt:       it.occurredAt,
			CanonicalJcsJson: it.jcs,
			LeafIndex:        it.leafIndex,
			LeafHashHex:      p.LeafHashHex,
			ProofHashesHex:   p.ProofHashesHex,
			LeafDataJson:     it.leafData,
		})
	}

	bundle := &ProofBundle{
		FormatVersion:  ProofBundleFormatVersion,
		ExportedAt:     "2026-06-15T10:21:00Z",
		ChainID:        chainID,
		Origin:         snap.Origin,
		VerifierKey:    snap.VerifierKey,
		CheckpointText: snap.CheckpointText,
		TreeSize:       snap.TreeSize,
		RootHashHex:    snap.RootHashHex,
		Events:         events,
	}
	return bundle, snap.VerifierKey
}

func cloneBundle(t *testing.T, src *ProofBundle) *ProofBundle {
	t.Helper()
	raw, err := json.Marshal(src)
	if err != nil {
		t.Fatalf("marshal bundle: %v", err)
	}
	var dst ProofBundle
	if err := json.Unmarshal(raw, &dst); err != nil {
		t.Fatalf("unmarshal bundle: %v", err)
	}
	return &dst
}

func flipHexLastChar(h string) string {
	last := h[len(h)-1]
	if last == '0' {
		return h[:len(h)-1] + "1"
	}
	return h[:len(h)-1] + "0"
}

func TestJavaISOInstantAndEntryHashInteropVectors(t *testing.T) {
	// Vectors computed directly with OpenJDK 27 DateTimeFormatter.ISO_INSTANT + MessageDigest SHA-256.
	chainID := "CHAIN_INTEROP_1"
	vectors := []struct {
		rawTs   string
		wantISO string
		wantHex string
	}{
		{"2026-06-15T10:20:30.000Z", "2026-06-15T10:20:30Z", "0a59c2f7f5a6ff279d487cb8c03c71ad5fec08f11b4fa60ed40131d5b13f20a8"},
		{"2026-06-15T10:20:30.500Z", "2026-06-15T10:20:30.500Z", "3e0b6c4623e0653a130695cf97fd0724897abea721f800cc9a26ae64199646b9"},
		{"2026-06-15T10:20:30.340Z", "2026-06-15T10:20:30.340Z", "936da118476377e2ec60034d4b15498df399f83aa645ebfaf3da35ad032b016b"},
		{"2026-06-15T10:20:30.345Z", "2026-06-15T10:20:30.345Z", "6ef85f36f82c4e2741514a7de4d2cc7b407cfe41ec037c51e4c5aa188b11b668"},
	}

	prev := GenesisPrevHash
	for _, v := range vectors {
		ts, err := time.Parse(time.RFC3339Nano, v.rawTs)
		if err != nil {
			t.Fatalf("parse %q: %v", v.rawTs, err)
		}
		if gotISO := FormatJavaISOInstantMillis(ts); gotISO != v.wantISO {
			t.Fatalf("FormatJavaISOInstantMillis(%q) = %q, want %q", v.rawTs, gotISO, v.wantISO)
		}
		jcs := fmt.Sprintf(`{"chainId":"%s","ts":"%s"}`, chainID, v.rawTs)
		gotHash := ComputeEntryHash(chainID, prev, ts, jcs)
		if gotHash != v.wantHex {
			t.Fatalf("ComputeEntryHash(%q) = %s, want %s", v.rawTs, gotHash, v.wantHex)
		}
		prev = gotHash
	}
}

func TestVerifyProofBundleValidAndTamperMatrix(t *testing.T) {
	baseBundle, verifierKey := buildLiveTestBundle(t)

	// Happy path (pinned verifier key + genesis verified)
	okReport := VerifyProofBundle(baseBundle, verifierKey, DefaultOrigin)
	if !okReport.Valid {
		t.Fatalf("expected valid report, got error=%q failingSeq=%v", okReport.Error, okReport.FailingSeq)
	}
	if okReport.EventsVerified != 3 {
		t.Fatalf("expected 3 verified events, got %d", okReport.EventsVerified)
	}
	if !okReport.KeyPinned {
		t.Fatalf("expected KeyPinned=true when verifierKeyOverride is supplied")
	}
	if !okReport.GenesisVerified {
		t.Fatalf("expected GenesisVerified=true when first event links to genesis")
	}
	if okReport.Warning != "" {
		t.Fatalf("expected empty warning for pinned genesis-verified bundle, got %q", okReport.Warning)
	}

	// Happy path with explicit verifierKeyOverride and omitted optional leafDataJson
	noLeafData := cloneBundle(t, baseBundle)
	noLeafData.VerifierKey = ""
	for i := range noLeafData.Events {
		noLeafData.Events[i].LeafDataJson = ""
	}
	if rep := VerifyProofBundle(noLeafData, verifierKey, DefaultOrigin); !rep.Valid || rep.EventsVerified != 3 || !rep.KeyPinned || !rep.GenesisVerified {
		t.Fatalf("expected valid report with override key and empty leafDataJson, got: %+v", rep)
	}

	// Generate an alternate verifier key for wrong-override test
	_, wrongVKey, err := note.GenerateKey(rand.Reader, DefaultOrigin)
	if err != nil {
		t.Fatalf("generate wrong key: %v", err)
	}

	tests := []struct {
		name           string
		overrideKey    string
		expectedOrigin string
		mutate         func(*ProofBundle)
		wantErrSubstr  string
		wantFailSeq    *int64
	}{
		{
			name: "1_tampered_checkpoint_signature",
			mutate: func(b *ProofBundle) {
				b.CheckpointText = strings.Replace(b.CheckpointText, "A", "B", 1)
				if b.CheckpointText == baseBundle.CheckpointText {
					b.CheckpointText = b.CheckpointText[:len(b.CheckpointText)-3] + "XX\n"
				}
			},
			wantErrSubstr: "signature",
		},
		{
			name:          "2_wrong_verifier_key_override",
			overrideKey:   wrongVKey,
			mutate:        func(b *ProofBundle) {},
			wantErrSubstr: "signature",
		},
		{
			name: "3_tampered_entry_hash",
			mutate: func(b *ProofBundle) {
				b.Events[1].EntryHash = flipHexLastChar(b.Events[1].EntryHash)
			},
			wantErrSubstr: "entryHash",
			wantFailSeq:   int64Ptr(2),
		},
		{
			name: "4_tampered_prev_hash_broken_chain",
			mutate: func(b *ProofBundle) {
				b.Events[2].PrevHash = flipHexLastChar(b.Events[2].PrevHash)
			},
			wantErrSubstr: "broken hash chain",
			wantFailSeq:   int64Ptr(3),
		},
		{
			name: "5_tampered_canonical_jcs_json",
			mutate: func(b *ProofBundle) {
				b.Events[0].CanonicalJcsJson = strings.Replace(b.Events[0].CanonicalJcsJson, "PASS", "FAIL", 1)
			},
			wantErrSubstr: "entryHash",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "6_tampered_leaf_data_json",
			mutate: func(b *ProofBundle) {
				b.Events[1].LeafDataJson = strings.Replace(b.Events[1].LeafDataJson, `"seq":2`, `"seq":9`, 1)
			},
			wantErrSubstr: "leafDataJson",
			wantFailSeq:   int64Ptr(2),
		},
		{
			name: "7_tampered_leaf_hash_hex",
			mutate: func(b *ProofBundle) {
				b.Events[0].LeafHashHex = flipHexLastChar(b.Events[0].LeafHashHex)
			},
			wantErrSubstr: "leafHashHex",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "8_tampered_inclusion_proof_hash",
			mutate: func(b *ProofBundle) {
				if len(b.Events[0].ProofHashesHex) == 0 {
					t.Fatal("expected non-empty inclusion proof for 3-leaf tree")
				}
				b.Events[0].ProofHashesHex[0] = flipHexLastChar(b.Events[0].ProofHashesHex[0])
			},
			wantErrSubstr: "inclusion proof",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "9_wrong_format_version",
			mutate: func(b *ProofBundle) {
				b.FormatVersion = "kfsproof.v0"
			},
			wantErrSubstr: "formatVersion",
		},
		{
			name: "10_non_genesis_prev_hash_on_seq_1",
			mutate: func(b *ProofBundle) {
				b.Events[0].PrevHash = flipHexLastChar(GenesisPrevHash)
			},
			wantErrSubstr: "non-genesis prevHash",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "11a_duplicate_seq",
			mutate: func(b *ProofBundle) {
				b.Events[1].Seq = 1
			},
			wantErrSubstr: "non-increasing seq",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "11b_decreasing_seq",
			mutate: func(b *ProofBundle) {
				b.Events[2].Seq = 1
			},
			wantErrSubstr: "non-increasing seq",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name:           "expected_origin_mismatch",
			expectedOrigin: "other.audit.log",
			mutate:         func(b *ProofBundle) {},
			wantErrSubstr:  "origin mismatch",
		},
		{
			name: "leaf_index_out_of_range",
			mutate: func(b *ProofBundle) {
				b.Events[0].LeafIndex = b.TreeSize
			},
			wantErrSubstr: "out of range",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "canonical_jcs_not_json_object",
			mutate: func(b *ProofBundle) {
				b.Events[0].CanonicalJcsJson = `["not","an","object"]`
			},
			wantErrSubstr: "JSON object",
			wantFailSeq:   int64Ptr(1),
		},
		{
			name: "empty_events",
			mutate: func(b *ProofBundle) {
				b.Events = nil
			},
			wantErrSubstr: "no events",
		},
		{
			name: "root_hash_mismatch_with_checkpoint",
			mutate: func(b *ProofBundle) {
				b.RootHashHex = flipHexLastChar(b.RootHashHex)
			},
			wantErrSubstr: "root hash",
		},
		{
			name: "tree_size_mismatch_with_checkpoint",
			mutate: func(b *ProofBundle) {
				b.TreeSize++
			},
			wantErrSubstr: "treeSize mismatch",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mutated := cloneBundle(t, baseBundle)
			tc.mutate(mutated)
			key := tc.overrideKey
			if key == "" {
				key = verifierKey
			}
			rep := VerifyProofBundle(mutated, key, tc.expectedOrigin)
			if rep.Valid {
				t.Fatalf("expected invalid report for %s, got valid: %+v", tc.name, rep)
			}
			if !strings.Contains(strings.ToLower(rep.Error), strings.ToLower(tc.wantErrSubstr)) {
				t.Fatalf("expected error containing %q, got %q", tc.wantErrSubstr, rep.Error)
			}
			if tc.wantFailSeq != nil {
				if rep.FailingSeq == nil || *rep.FailingSeq != *tc.wantFailSeq {
					t.Fatalf("expected failingSeq=%d, got %v", *tc.wantFailSeq, rep.FailingSeq)
				}
			}
		})
	}
}

func TestHigh1InterleavedGappedSeqPasses(t *testing.T) {
	bundle, verifierKey := buildLiveTestBundleWithSeqs(t, "INTERLEAVED_TENANT_CHAIN", []int64{10, 14, 27})
	rep := VerifyProofBundle(bundle, verifierKey, DefaultOrigin)
	if !rep.Valid {
		t.Fatalf("expected interleaved gapped seq [10,14,27] to pass, got error=%q failingSeq=%v", rep.Error, rep.FailingSeq)
	}
	if rep.EventsVerified != 3 || !rep.KeyPinned || !rep.GenesisVerified {
		t.Fatalf("unexpected report: %+v", rep)
	}
}

func TestMedium1KeyPinningFailClosedAndTrustEmbeddedKey(t *testing.T) {
	bundle, _ := buildLiveTestBundle(t)

	// Default VerifyProofBundle without override fails closed
	rep := VerifyProofBundle(bundle, "", DefaultOrigin)
	if rep.Valid {
		t.Fatalf("expected unpinned VerifyProofBundle call to fail closed, got valid: %+v", rep)
	}
	if rep.KeyPinned {
		t.Fatalf("expected KeyPinned=false when no override provided")
	}

	// Explicit TrustEmbeddedKey: false fails closed
	repFalse := VerifyProofBundleWithOptions(bundle, VerifyOptions{
		ExpectedOrigin:   DefaultOrigin,
		TrustEmbeddedKey: false,
	})
	if repFalse.Valid || repFalse.KeyPinned {
		t.Fatalf("expected TrustEmbeddedKey=false to fail closed, got %+v", repFalse)
	}

	// Explicit TrustEmbeddedKey: true succeeds with KeyPinned=false and warning
	repTrue := VerifyProofBundleWithOptions(bundle, VerifyOptions{
		ExpectedOrigin:   DefaultOrigin,
		TrustEmbeddedKey: true,
	})
	if !repTrue.Valid {
		t.Fatalf("expected TrustEmbeddedKey=true to pass, got error=%q", repTrue.Error)
	}
	if repTrue.KeyPinned {
		t.Fatalf("expected KeyPinned=false when trusting embedded key")
	}
	if !repTrue.GenesisVerified {
		t.Fatalf("expected GenesisVerified=true")
	}
	if repTrue.Warning == "" {
		t.Fatalf("expected non-empty warning when trusting embedded key")
	}
}

func TestMedium2PartialChainRejectedByDefaultAndAllowedExplicitly(t *testing.T) {
	bundle, verifierKey := buildLiveTestBundle(t)
	partial := cloneBundle(t, bundle)
	partial.Events = partial.Events[1:] // drop event seq=1; first event now has non-genesis prevHash

	// Default fails closed
	repDefault := VerifyProofBundle(partial, verifierKey, DefaultOrigin)
	if repDefault.Valid {
		t.Fatalf("expected prefix-truncated bundle to fail by default, got valid: %+v", repDefault)
	}
	if !strings.Contains(strings.ToLower(repDefault.Error), "non-genesis prevhash") {
		t.Fatalf("expected non-genesis prevHash error, got %q", repDefault.Error)
	}

	// Explicit AllowPartial: true succeeds with GenesisVerified=false and warning
	repPartial := VerifyProofBundleWithOptions(partial, VerifyOptions{
		VerifierKeyOverride: verifierKey,
		ExpectedOrigin:      DefaultOrigin,
		AllowPartial:        true,
	})
	if !repPartial.Valid {
		t.Fatalf("expected AllowPartial=true to pass, got error=%q", repPartial.Error)
	}
	if repPartial.GenesisVerified {
		t.Fatalf("expected GenesisVerified=false for partial chain")
	}
	if !repPartial.KeyPinned {
		t.Fatalf("expected KeyPinned=true when override provided")
	}
	if repPartial.EventsVerified != 2 {
		t.Fatalf("expected 2 events verified, got %d", repPartial.EventsVerified)
	}
	if repPartial.Warning == "" {
		t.Fatalf("expected non-empty warning for partial chain")
	}
}

func TestLow2CheckpointStrictTreeSizeAndBase64(t *testing.T) {
	sKey, vKey, err := note.GenerateKey(rand.Reader, DefaultOrigin)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	signer, err := note.NewSigner(sKey)
	if err != nil {
		t.Fatalf("new signer: %v", err)
	}
	root := make([]byte, sha256BytesLen)
	for i := range root {
		root[i] = byte(i + 1)
	}
	validB64 := base64.StdEncoding.EncodeToString(root)

	// 1. Leading zero on treeSize ("03") must be rejected
	leadingZeroBody := fmt.Sprintf("%s\n03\n%s\n", DefaultOrigin, validB64)
	signedLeadingZero, err := note.Sign(&note.Note{Text: leadingZeroBody}, signer)
	if err != nil {
		t.Fatalf("sign leading-zero checkpoint: %v", err)
	}
	if err := verifyC2SPCheckpoint(string(signedLeadingZero), vKey, DefaultOrigin, 3, root); err == nil {
		t.Fatalf("expected leading zero treeSize '03' to be rejected")
	} else if !strings.Contains(err.Error(), "leading zeros") {
		t.Fatalf("unexpected error for leading zero treeSize: %v", err)
	}

	// 2. Non-strict base64 padding bits (32 bytes = 44 chars ending in '='; modify the char before '=' padding bits)
	// For 32 bytes, the last 2 bytes produce 3 base64 chars + '=', leaving 2 unused trailing bits in char index 42.
	rawB64 := []byte(validB64)
	if rawB64[43] != '=' {
		t.Fatalf("expected '=' padding on 32-byte base64, got %q", validB64)
	}
	// Flip unused low bit of base64 char at index 42 using standard alphabet lookup.
	alphabet := "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	idx := strings.IndexByte(alphabet, rawB64[42])
	if idx < 0 {
		t.Fatalf("unexpected base64 char %q", rawB64[42])
	}
	rawB64[42] = alphabet[idx^1]
	nonStrictB64 := string(rawB64)
	if nonStrictB64 == validB64 {
		t.Fatalf("failed to mutate base64 padding bits")
	}
	// Sanity-check that non-strict DecodeString would have accepted it
	if decoded, err := base64.StdEncoding.DecodeString(nonStrictB64); err != nil || hex.EncodeToString(decoded) != hex.EncodeToString(root) {
		t.Fatalf("expected non-strict base64 to decode identically: err=%v", err)
	}
	nonStrictBody := fmt.Sprintf("%s\n3\n%s\n", DefaultOrigin, nonStrictB64)
	signedNonStrict, err := note.Sign(&note.Note{Text: nonStrictBody}, signer)
	if err != nil {
		t.Fatalf("sign non-strict base64 checkpoint: %v", err)
	}
	if err := verifyC2SPCheckpoint(string(signedNonStrict), vKey, DefaultOrigin, 3, root); err == nil {
		t.Fatalf("expected non-strict base64 padding to be rejected")
	} else if !strings.Contains(err.Error(), "base64") {
		t.Fatalf("unexpected error for non-strict base64: %v", err)
	}
}

func TestZeroNetworkImports(t *testing.T) {
	files := []string{
		"bundle.go",
		"../cmd/kfs-verify/main.go",
	}
	fset := token.NewFileSet()
	for _, path := range files {
		f, err := parser.ParseFile(fset, path, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatalf("parse imports of %s: %v", path, err)
		}
		for _, imp := range f.Imports {
			p := strings.Trim(imp.Path.Value, `"`)
			if p == "net" || strings.HasPrefix(p, "net/") {
				t.Fatalf("forbidden network import %q in %s", p, path)
			}
		}
	}
}

func int64Ptr(v int64) *int64 {
	return &v
}
