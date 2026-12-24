package anchor

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/transparency-dev/merkle/proof"
	"github.com/transparency-dev/merkle/rfc6962"
	"golang.org/x/mod/sumdb/note"
)

const (
	// ProofBundleFormatVersion is the canonical offline attestation bundle format identifier.
	ProofBundleFormatVersion = "kfsproof.v1"

	// GenesisPrevHash is the expected prevHash for event seq == 1.
	GenesisPrevHash = "0000000000000000000000000000000000000000000000000000000000000000"

	auditDomainPrefix = "kfs.audit.v1"
	maxProofHashes    = 64
	sha256BytesLen    = 32
	sha256HexLen      = 64
)

// ProofBundle matches the Java KfsProofBundleService.KfsProofBundle (.kfsproof.v1) JSON wire contract.
type ProofBundle struct {
	FormatVersion  string        `json:"formatVersion"`
	ExportedAt     string        `json:"exportedAt,omitempty"`
	ChainID        string        `json:"chainId"`
	Origin         string        `json:"origin"`
	VerifierKey    string        `json:"verifierKey"`
	CheckpointText string        `json:"checkpointText"`
	TreeSize       uint64        `json:"treeSize"`
	RootHashHex    string        `json:"rootHashHex"`
	Events         []BundleEvent `json:"events"`
}

// BundleEvent matches the Java KfsProofBundleService.BundleEvent JSON wire contract.
type BundleEvent struct {
	Seq              int64    `json:"seq"`
	EventID          string   `json:"eventId"`
	PrevHash         string   `json:"prevHash"`
	EntryHash        string   `json:"entryHash"`
	OccurredAt       string   `json:"occurredAt"`
	CanonicalJcsJson string   `json:"canonicalJcsJson"`
	LeafIndex        uint64   `json:"leafIndex"`
	LeafHashHex      string   `json:"leafHashHex"`
	ProofHashesHex   []string `json:"proofHashesHex"`
	LeafDataJson     string   `json:"leafDataJson,omitempty"`
}

// VerifyOptions controls trust-anchoring and partial-chain verification behavior.
type VerifyOptions struct {
	VerifierKeyOverride string
	ExpectedOrigin      string
	TrustEmbeddedKey    bool
	AllowPartial        bool
}

// VerificationReport summarizes the offline cryptographic verification outcome.
type VerificationReport struct {
	Valid           bool   `json:"valid"`
	FormatVersion   string `json:"formatVersion"`
	ChainID         string `json:"chainId"`
	Origin          string `json:"origin"`
	TreeSize        uint64 `json:"treeSize"`
	RootHashHex     string `json:"rootHashHex"`
	EventsVerified  int    `json:"eventsVerified"`
	KeyPinned       bool   `json:"keyPinned"`
	GenesisVerified bool   `json:"genesisVerified"`
	Warning         string `json:"warning,omitempty"`
	FailingSeq      *int64 `json:"failingSeq,omitempty"`
	Error           string `json:"error,omitempty"`
}

// FormatJavaISOInstantMillis formats t in UTC truncated to milliseconds to match Java's
// DateTimeFormatter.ISO_INSTANT.format(occurredAt.truncatedTo(ChronoUnit.MILLIS)):
//   - When milliseconds == 0: "2006-01-02T15:04:05Z"
//   - Otherwise:              "2006-01-02T15:04:05.000Z" (exact 3 fractional digits)
func FormatJavaISOInstantMillis(t time.Time) string {
	trunc := t.UTC().Truncate(time.Millisecond)
	if trunc.Nanosecond() == 0 {
		return trunc.Format("2006-01-02T15:04:05Z")
	}
	return trunc.Format("2006-01-02T15:04:05.000Z")
}

// ComputeEntryHash computes the lowercase SHA-256 hex digest matching Java's
// AuditLedgerService.computeEntryHash("kfs.audit.v1|" + chainId + "|" + prevHash + "|" + isoTs + "|" + canonicalJcsJson).
func ComputeEntryHash(chainID, prevHash string, occurredAt time.Time, canonicalJcsJson string) string {
	isoTs := FormatJavaISOInstantMillis(occurredAt)
	material := auditDomainPrefix + "|" + chainID + "|" + prevHash + "|" + isoTs + "|" + canonicalJcsJson
	sum := sha256.Sum256([]byte(material))
	return hex.EncodeToString(sum[:])
}

// VerifyProofBundle performs zero-network cryptographic verification of a kfsproof.v1 bundle
// using fail-closed defaults: verifierKeyOverride is required and the first event must link to genesis.
func VerifyProofBundle(bundle *ProofBundle, verifierKeyOverride string, expectedOrigin string) *VerificationReport {
	return VerifyProofBundleWithOptions(bundle, VerifyOptions{
		VerifierKeyOverride: verifierKeyOverride,
		ExpectedOrigin:      expectedOrigin,
		TrustEmbeddedKey:    false,
		AllowPartial:        false,
	})
}

// VerifyProofBundleWithOptions performs zero-network cryptographic verification of a kfsproof.v1 bundle:
//  1. Envelope, origin, and key-pinning validation
//  2. C2SP signed checkpoint verification via Ed25519 note verifier (strict integer & base64 parsing)
//  3. Per-event genesis link, strictly increasing seq (multi-tenant safe), hash-chain continuity,
//     kfs.audit.v1 entryHash recomputation, leaf JSON check, RFC 6962 leaf hash check, and Merkle
//     inclusion proof verification against the checkpoint root
func VerifyProofBundleWithOptions(bundle *ProofBundle, opts VerifyOptions) *VerificationReport {
	report := &VerificationReport{}
	if bundle == nil {
		report.Error = "proof bundle is nil"
		return report
	}

	report.FormatVersion = bundle.FormatVersion
	report.ChainID = bundle.ChainID
	report.Origin = bundle.Origin
	report.TreeSize = bundle.TreeSize
	report.RootHashHex = bundle.RootHashHex

	// 1. Envelope validation
	if bundle.FormatVersion != ProofBundleFormatVersion {
		report.Error = fmt.Sprintf("unsupported formatVersion %q (expected %q)", bundle.FormatVersion, ProofBundleFormatVersion)
		return report
	}
	if strings.TrimSpace(bundle.ChainID) == "" {
		report.Error = "chainId must not be empty"
		return report
	}
	if strings.TrimSpace(bundle.Origin) == "" {
		report.Error = "origin must not be empty"
		return report
	}
	if opts.ExpectedOrigin != "" && bundle.Origin != opts.ExpectedOrigin {
		report.Error = fmt.Sprintf("origin mismatch: bundle has %q, expected %q", bundle.Origin, opts.ExpectedOrigin)
		return report
	}

	var warnings []string
	overrideKey := strings.TrimSpace(opts.VerifierKeyOverride)
	var effectiveVerifierKey string
	if overrideKey != "" {
		effectiveVerifierKey = overrideKey
		report.KeyPinned = true
	} else if opts.TrustEmbeddedKey {
		effectiveVerifierKey = strings.TrimSpace(bundle.VerifierKey)
		if effectiveVerifierKey == "" {
			report.Error = "verifierKey must not be empty"
			return report
		}
		report.KeyPinned = false
		warnings = append(warnings, "using unpinned verifier key embedded in bundle (--trust-embedded-key)")
		report.Warning = strings.Join(warnings, "; ")
	} else {
		report.Error = "verifierKeyOverride is required unless TrustEmbeddedKey is enabled (refusing unpinned embedded key)"
		return report
	}

	if bundle.CheckpointText == "" {
		report.Error = "checkpointText must not be empty"
		return report
	}
	rootHashBytes, err := decodeLowerHex32(bundle.RootHashHex)
	if err != nil {
		report.Error = fmt.Sprintf("invalid rootHashHex: %v", err)
		return report
	}
	if bundle.TreeSize == 0 {
		report.Error = "treeSize must be greater than zero"
		return report
	}
	if len(bundle.Events) == 0 {
		report.Error = "bundle contains no events"
		return report
	}

	// 2. C2SP checkpoint signature and body verification (zero network)
	if err := verifyC2SPCheckpoint(bundle.CheckpointText, effectiveVerifierKey, bundle.Origin, bundle.TreeSize, rootHashBytes); err != nil {
		report.Error = err.Error()
		return report
	}

	// 3. Per-event cryptographic chain and RFC 6962 inclusion proof verification
	for i, ev := range bundle.Events {
		failEvent := func(msg string) *VerificationReport {
			seq := ev.Seq
			report.FailingSeq = &seq
			report.Error = msg
			return report
		}

		if ev.Seq < 1 {
			return failEvent(fmt.Sprintf("event at index %d has invalid seq %d (must be >= 1)", i, ev.Seq))
		}
		if strings.TrimSpace(ev.EventID) == "" {
			return failEvent(fmt.Sprintf("event seq=%d has empty eventId", ev.Seq))
		}
		if _, err := decodeLowerHex32(ev.PrevHash); err != nil {
			return failEvent(fmt.Sprintf("event seq=%d has invalid prevHash: %v", ev.Seq, err))
		}
		if _, err := decodeLowerHex32(ev.EntryHash); err != nil {
			return failEvent(fmt.Sprintf("event seq=%d has invalid entryHash: %v", ev.Seq, err))
		}

		if i == 0 {
			if constantTimeEqualStr(ev.PrevHash, GenesisPrevHash) {
				report.GenesisVerified = true
			} else if !opts.AllowPartial {
				return failEvent("first event has non-genesis prevHash (use AllowPartial/--allow-partial for partial chains)")
			} else {
				report.GenesisVerified = false
				warnings = append(warnings, "genesis link not verified (--allow-partial)")
				report.Warning = strings.Join(warnings, "; ")
			}
		} else {
			prev := bundle.Events[i-1]
			if ev.Seq <= prev.Seq {
				return failEvent(fmt.Sprintf("non-increasing seq: expected > %d, got %d", prev.Seq, ev.Seq))
			}
			if !constantTimeEqualStr(ev.PrevHash, prev.EntryHash) {
				return failEvent(fmt.Sprintf("broken hash chain at seq=%d: prevHash does not match seq=%d entryHash", ev.Seq, prev.Seq))
			}
		}

		if !isValidJSONObject(ev.CanonicalJcsJson) {
			return failEvent(fmt.Sprintf("event seq=%d has invalid canonicalJcsJson (must be a valid JSON object)", ev.Seq))
		}

		occurredAt, err := time.Parse(time.RFC3339Nano, ev.OccurredAt)
		if err != nil {
			return failEvent(fmt.Sprintf("event seq=%d has invalid occurredAt %q: %v", ev.Seq, ev.OccurredAt, err))
		}

		expectedEntryHash := ComputeEntryHash(bundle.ChainID, ev.PrevHash, occurredAt, ev.CanonicalJcsJson)
		if !constantTimeEqualStr(expectedEntryHash, ev.EntryHash) {
			return failEvent(fmt.Sprintf("event seq=%d entryHash mismatch", ev.Seq))
		}

		expectedLeaf := LeafRecord{
			ChainID:   bundle.ChainID,
			Seq:       ev.Seq,
			EventID:   ev.EventID,
			EntryHash: ev.EntryHash,
		}
		expectedLeafBytes, err := json.Marshal(expectedLeaf)
		if err != nil {
			return failEvent(fmt.Sprintf("event seq=%d failed to marshal expected leaf record: %v", ev.Seq, err))
		}
		if ev.LeafDataJson != "" && subtle.ConstantTimeCompare([]byte(ev.LeafDataJson), expectedLeafBytes) != 1 {
			return failEvent(fmt.Sprintf("event seq=%d leafDataJson mismatch", ev.Seq))
		}

		leafHash := rfc6962.DefaultHasher.HashLeaf(expectedLeafBytes)
		declaredLeafHash, err := decodeLowerHex32(ev.LeafHashHex)
		if err != nil {
			return failEvent(fmt.Sprintf("event seq=%d has invalid leafHashHex: %v", ev.Seq, err))
		}
		if subtle.ConstantTimeCompare(leafHash, declaredLeafHash) != 1 {
			return failEvent(fmt.Sprintf("event seq=%d leafHashHex mismatch", ev.Seq))
		}

		if ev.LeafIndex >= bundle.TreeSize {
			return failEvent(fmt.Sprintf("event seq=%d leafIndex %d out of range for treeSize %d", ev.Seq, ev.LeafIndex, bundle.TreeSize))
		}
		if len(ev.ProofHashesHex) > maxProofHashes {
			return failEvent(fmt.Sprintf("event seq=%d inclusion proof too long (%d > %d)", ev.Seq, len(ev.ProofHashesHex), maxProofHashes))
		}

		proofHashes := make([][]byte, len(ev.ProofHashesHex))
		for j, hexHash := range ev.ProofHashesHex {
			h, err := decodeLowerHex32(hexHash)
			if err != nil {
				return failEvent(fmt.Sprintf("event seq=%d has invalid proofHashesHex[%d]: %v", ev.Seq, j, err))
			}
			proofHashes[j] = h
		}

		if err := proof.VerifyInclusion(rfc6962.DefaultHasher, ev.LeafIndex, bundle.TreeSize, leafHash, proofHashes, rootHashBytes); err != nil {
			return failEvent(fmt.Sprintf("event seq=%d inclusion proof verification failed: %v", ev.Seq, err))
		}

		report.EventsVerified++
	}

	report.Valid = true
	return report
}

func verifyC2SPCheckpoint(checkpointText, verifierKey, expectedOrigin string, expectedTreeSize uint64, expectedRoot []byte) error {
	verifier, err := note.NewVerifier(verifierKey)
	if err != nil {
		return fmt.Errorf("invalid verifierKey: %w", err)
	}
	n, err := note.Open([]byte(checkpointText), note.VerifierList(verifier))
	if err != nil {
		return fmt.Errorf("checkpoint signature verification failed: %w", err)
	}

	if !strings.HasSuffix(n.Text, "\n") {
		return errors.New("checkpoint body must end with newline")
	}
	lines := strings.Split(n.Text, "\n")
	if len(lines) < 4 {
		return errors.New("checkpoint body has fewer than 3 lines")
	}

	cpOrigin := lines[0]
	if cpOrigin != expectedOrigin {
		return fmt.Errorf("checkpoint origin mismatch: signed %q, bundle %q", cpOrigin, expectedOrigin)
	}

	if lines[1] == "" || (len(lines[1]) > 1 && lines[1][0] == '0') {
		return fmt.Errorf("checkpoint treeSize %q must not have leading zeros", lines[1])
	}
	cpTreeSize, err := strconv.ParseUint(lines[1], 10, 64)
	if err != nil {
		return fmt.Errorf("checkpoint treeSize parse failed: %w", err)
	}
	if cpTreeSize != expectedTreeSize {
		return fmt.Errorf("checkpoint treeSize mismatch: signed %d, bundle %d", cpTreeSize, expectedTreeSize)
	}

	cpRoot, err := base64.StdEncoding.Strict().DecodeString(lines[2])
	if err != nil {
		return fmt.Errorf("checkpoint root hash base64 decode failed: %w", err)
	}
	if len(cpRoot) != sha256BytesLen {
		return fmt.Errorf("checkpoint root hash length %d != %d", len(cpRoot), sha256BytesLen)
	}
	if subtle.ConstantTimeCompare(cpRoot, expectedRoot) != 1 {
		return errors.New("checkpoint root hash does not match bundle rootHashHex")
	}
	return nil
}

func decodeLowerHex32(s string) ([]byte, error) {
	if len(s) != sha256HexLen {
		return nil, fmt.Errorf("expected %d lowercase hex characters, got %d", sha256HexLen, len(s))
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		isLowerHex := (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')
		if !isLowerHex {
			return nil, fmt.Errorf("non-lowercase-hex character at offset %d", i)
		}
	}
	b, err := hex.DecodeString(s)
	if err != nil {
		return nil, err
	}
	if len(b) != sha256BytesLen {
		return nil, fmt.Errorf("expected %d bytes, got %d", sha256BytesLen, len(b))
	}
	return b, nil
}

func isValidJSONObject(s string) bool {
	trimmed := strings.TrimSpace(s)
	if len(trimmed) < 2 || trimmed[0] != '{' || trimmed[len(trimmed)-1] != '}' {
		return false
	}
	return json.Valid([]byte(trimmed))
}

func constantTimeEqualStr(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
