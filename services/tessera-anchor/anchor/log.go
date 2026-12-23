package anchor

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/transparency-dev/merkle/proof"
	"github.com/transparency-dev/merkle/rfc6962"
	"github.com/transparency-dev/tessera"
	"github.com/transparency-dev/tessera/client"
	"github.com/transparency-dev/tessera/storage/posix"
	"golang.org/x/mod/sumdb/note"
)

const (
	DefaultOrigin     = "kfs.audit.log"
	AuthHeaderName    = "X-Tessera-Token"
	maxEntryBodyBytes = int64(64 << 10) // 64 KiB cap for leaf metadata payloads
)

// LeafRecord is the canonical, PII-free metadata anchored into Tessera.
type LeafRecord struct {
	ChainID   string `json:"chainId"`
	Seq       int64  `json:"seq"`
	EventID   string `json:"eventId"`
	EntryHash string `json:"entryHash"`
}

// AnchorReceipt is returned after synchronous publication into a signed C2SP checkpoint.
type AnchorReceipt struct {
	LeafIndex      uint64 `json:"leafIndex"`
	TreeSize       uint64 `json:"treeSize"`
	RootHashHex    string `json:"rootHashHex"`
	LeafHashHex    string `json:"leafHashHex"`
	CheckpointText string `json:"checkpointText"`
}

// CheckpointSnapshot summarizes the latest signed log checkpoint.
type CheckpointSnapshot struct {
	Origin         string `json:"origin"`
	TreeSize       uint64 `json:"treeSize"`
	RootHashHex    string `json:"rootHashHex"`
	CheckpointText string `json:"checkpointText"`
	VerifierKey    string `json:"verifierKey"`
}

// InclusionProofResult bundles the cryptographic tlog-tiles inclusion proof and verification status.
type InclusionProofResult struct {
	Verified       bool     `json:"verified"`
	LeafIndex      uint64   `json:"leafIndex"`
	TreeSize       uint64   `json:"treeSize"`
	RootHashHex    string   `json:"rootHashHex"`
	LeafHashHex    string   `json:"leafHashHex"`
	ProofHashesHex []string `json:"proofHashesHex"`
	CheckpointText string   `json:"checkpointText"`
}

// Service manages a POSIX-backed Tessera v1.0 transparency log and C2SP checkpoint signer.
type Service struct {
	origin         string
	verifierKey    string
	verifier       note.Verifier
	appender       *tessera.Appender
	reader         tessera.LogReader
	awaiter        *tessera.PublicationAwaiter
	shutdownFn     func(context.Context) error
	addMu          sync.Mutex
	authToken      string
	allowDevNoAuth bool
}

// SetAuth configures shared-secret authentication for privileged write endpoints.
// When token is empty, requests fail closed unless allowDevNoAuth is explicitly true.
func (s *Service) SetAuth(token string, allowDevNoAuth bool) {
	s.authToken = strings.TrimSpace(token)
	s.allowDevNoAuth = allowDevNoAuth
}

// Open initializes (or reopens) the POSIX Tessera log and Ed25519 note signer at dataDir.
func Open(ctx context.Context, dataDir, origin, signerKeyEnv, verifierKeyEnv string) (*Service, error) {
	if dataDir == "" {
		return nil, errors.New("dataDir must not be empty")
	}
	if origin == "" {
		origin = DefaultOrigin
	}
	if err := os.MkdirAll(dataDir, 0o750); err != nil {
		return nil, fmt.Errorf("create dataDir: %w", err)
	}

	skey, vkey, err := loadOrCreateKeys(dataDir, origin, signerKeyEnv, verifierKeyEnv)
	if err != nil {
		return nil, err
	}
	signer, err := note.NewSigner(skey)
	if err != nil {
		return nil, fmt.Errorf("init note signer: %w", err)
	}
	verifier, err := note.NewVerifier(vkey)
	if err != nil {
		return nil, fmt.Errorf("init note verifier: %w", err)
	}

	driver, err := posix.New(ctx, posix.Config{Path: dataDir})
	if err != nil {
		return nil, fmt.Errorf("init tessera posix driver: %w", err)
	}

	opts := tessera.NewAppendOptions().
		WithCheckpointSigner(signer).
		WithCheckpointInterval(150 * time.Millisecond).
		WithBatching(32, 20*time.Millisecond)

	appender, shutdown, reader, err := tessera.NewAppender(ctx, driver, opts)
	if err != nil {
		return nil, fmt.Errorf("init tessera appender: %w", err)
	}

	awaiter := tessera.NewPublicationAwaiter(ctx, reader.ReadCheckpoint, 25*time.Millisecond)

	return &Service{
		origin:      origin,
		verifierKey: vkey,
		verifier:    verifier,
		appender:    appender,
		reader:      reader,
		awaiter:     awaiter,
		shutdownFn:  shutdown,
	}, nil
}

func loadOrCreateKeys(dataDir, origin, skeyEnv, vkeyEnv string) (string, string, error) {
	if skeyEnv != "" && vkeyEnv != "" {
		return strings.TrimSpace(skeyEnv), strings.TrimSpace(vkeyEnv), nil
	}
	sPath := filepath.Join(dataDir, "tessera_signer.key")
	vPath := filepath.Join(dataDir, "tessera_verifier.pub")

	if info, lstatErr := os.Lstat(sPath); lstatErr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return "", "", errors.New("refusing symlink signer key file")
		}
		if !info.Mode().IsRegular() {
			return "", "", errors.New("signer key path must be a regular file")
		}
		if info.Mode().Perm()&0o077 != 0 {
			if chmodErr := os.Chmod(sPath, 0o600); chmodErr != nil {
				return "", "", fmt.Errorf("enforce 0600 permissions on signer key: %w", chmodErr)
			}
		}
		if sb, err := os.ReadFile(sPath); err == nil {
			if vb, errV := os.ReadFile(vPath); errV == nil {
				return strings.TrimSpace(string(sb)), strings.TrimSpace(string(vb)), nil
			}
		}
	}

	skey, vkey, err := note.GenerateKey(rand.Reader, origin)
	if err != nil {
		return "", "", fmt.Errorf("generate note keypair: %w", err)
	}
	if err := os.WriteFile(sPath, []byte(skey+"\n"), 0o600); err != nil {
		return "", "", fmt.Errorf("write signer key: %w", err)
	}
	if err := os.WriteFile(vPath, []byte(vkey+"\n"), 0o644); err != nil {
		return "", "", fmt.Errorf("write verifier key: %w", err)
	}
	return skey, vkey, nil
}

func (s *Service) Close(ctx context.Context) error {
	if s.shutdownFn != nil {
		return s.shutdownFn(ctx)
	}
	return nil
}

func (s *Service) Origin() string {
	return s.origin
}

func (s *Service) VerifierKey() string {
	return s.verifierKey
}

// AppendAndPublish submits leaf metadata into Tessera and blocks until integrated into a signed checkpoint.
func (s *Service) AppendAndPublish(ctx context.Context, leaf LeafRecord) (*AnchorReceipt, error) {
	if strings.TrimSpace(leaf.EntryHash) == "" || strings.TrimSpace(leaf.EventID) == "" {
		return nil, errors.New("eventId and entryHash are required")
	}
	rawBytes, err := json.Marshal(leaf)
	if err != nil {
		return nil, fmt.Errorf("marshal leaf: %w", err)
	}

	s.addMu.Lock()
	defer s.addMu.Unlock()

	idx, rawCP, err := s.awaiter.Await(ctx, s.appender.Add(ctx, tessera.NewEntry(rawBytes)))
	if err != nil {
		return nil, fmt.Errorf("await tessera publication: %w", err)
	}

	cp, _, _, err := client.FetchCheckpoint(
		ctx,
		func(context.Context) ([]byte, error) { return rawCP, nil },
		s.verifier,
		s.origin,
	)
	if err != nil {
		return nil, fmt.Errorf("verify emitted checkpoint: %w", err)
	}

	leafHash := rfc6962.DefaultHasher.HashLeaf(rawBytes)
	return &AnchorReceipt{
		LeafIndex:      idx.Index,
		TreeSize:       cp.Size,
		RootHashHex:    hex.EncodeToString(cp.Hash),
		LeafHashHex:    hex.EncodeToString(leafHash),
		CheckpointText: string(rawCP),
	}, nil
}

// LatestCheckpoint reads and verifies the current C2SP signed checkpoint.
func (s *Service) LatestCheckpoint(ctx context.Context) (*CheckpointSnapshot, error) {
	cp, rawCP, _, err := client.FetchCheckpoint(ctx, s.reader.ReadCheckpoint, s.verifier, s.origin)
	if err != nil {
		return nil, err
	}
	return &CheckpointSnapshot{
		Origin:         s.origin,
		TreeSize:       cp.Size,
		RootHashHex:    hex.EncodeToString(cp.Hash),
		CheckpointText: string(rawCP),
		VerifierKey:    s.verifierKey,
	}, nil
}

// ProveInclusion builds a tile-based Merkle inclusion proof for leafIndex and verifies it against the checkpoint root.
func (s *Service) ProveInclusion(ctx context.Context, leafIndex uint64, overrideLeafData []byte) (*InclusionProofResult, error) {
	cp, rawCP, _, err := client.FetchCheckpoint(ctx, s.reader.ReadCheckpoint, s.verifier, s.origin)
	if err != nil {
		return nil, fmt.Errorf("read checkpoint: %w", err)
	}
	if leafIndex >= cp.Size {
		return nil, fmt.Errorf("leafIndex %d out of range for treeSize %d", leafIndex, cp.Size)
	}

	pb, err := client.NewProofBuilder(ctx, cp.Size, s.reader.ReadTile)
	if err != nil {
		return nil, fmt.Errorf("create proof builder: %w", err)
	}
	hashes, err := pb.InclusionProof(ctx, leafIndex)
	if err != nil {
		return nil, fmt.Errorf("build inclusion proof: %w", err)
	}

	leafBytes := overrideLeafData
	if leafBytes == nil {
		bundleIdx := leafIndex / 256
		bundle, err := client.GetEntryBundle(ctx, s.reader.ReadEntryBundle, bundleIdx, cp.Size)
		if err != nil {
			return nil, fmt.Errorf("read entry bundle: %w", err)
		}
		offset := int(leafIndex % 256)
		if offset >= len(bundle.Entries) {
			return nil, fmt.Errorf("entry offset %d out of bounds in bundle", offset)
		}
		leafBytes = bundle.Entries[offset]
	}

	leafHash := rfc6962.DefaultHasher.HashLeaf(leafBytes)
	verified := proof.VerifyInclusion(rfc6962.DefaultHasher, leafIndex, cp.Size, leafHash, hashes, cp.Hash) == nil

	hexProof := make([]string, len(hashes))
	for i, h := range hashes {
		hexProof[i] = hex.EncodeToString(h)
	}

	return &InclusionProofResult{
		Verified:       verified,
		LeafIndex:      leafIndex,
		TreeSize:       cp.Size,
		RootHashHex:    hex.EncodeToString(cp.Hash),
		LeafHashHex:    hex.EncodeToString(leafHash),
		ProofHashesHex: hexProof,
		CheckpointText: string(rawCP),
	}, nil
}

// RegisterRoutes attaches JSON API and standard tlog-tiles endpoints onto mux.
func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":      "ok",
			"service":     "tessera-anchor",
			"origin":      s.origin,
			"verifierKey": s.verifierKey,
		})
	})

	mux.HandleFunc("POST /v1/entries", s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, maxEntryBodyBytes)
		var leaf LeafRecord
		if err := json.NewDecoder(r.Body).Decode(&leaf); err != nil {
			var maxBytesErr *http.MaxBytesError
			if errors.As(err, &maxBytesErr) {
				writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "request body too large"})
				return
			}
			log.Printf("tessera-anchor: invalid entry payload: %v", err)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request payload"})
			return
		}
		receipt, err := s.AppendAndPublish(r.Context(), leaf)
		if err != nil {
			log.Printf("tessera-anchor: append entry failed: %v", err)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to append entry"})
			return
		}
		writeJSON(w, http.StatusCreated, receipt)
	}))

	mux.HandleFunc("GET /v1/checkpoint", func(w http.ResponseWriter, r *http.Request) {
		snap, err := s.LatestCheckpoint(r.Context())
		if err != nil {
			log.Printf("tessera-anchor: read checkpoint failed: %v", err)
			status := http.StatusNotFound
			msg := "checkpoint not found"
			if !errors.Is(err, os.ErrNotExist) {
				status = http.StatusInternalServerError
				msg = "failed to read checkpoint"
			}
			writeJSON(w, status, map[string]string{"error": msg})
			return
		}
		writeJSON(w, http.StatusOK, snap)
	})

	mux.HandleFunc("GET /v1/proofs/inclusion", func(w http.ResponseWriter, r *http.Request) {
		idxStr := r.URL.Query().Get("index")
		idx, err := strconv.ParseUint(idxStr, 10, 64)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid index query parameter"})
			return
		}
		res, err := s.ProveInclusion(r.Context(), idx, nil)
		if err != nil {
			log.Printf("tessera-anchor: inclusion proof failed for index=%d: %v", idx, err)
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "inclusion proof not found"})
			return
		}
		writeJSON(w, http.StatusOK, res)
	})

	// Raw C2SP tlog-tiles checkpoint endpoint
	mux.HandleFunc("GET /checkpoint", func(w http.ResponseWriter, r *http.Request) {
		raw, err := s.reader.ReadCheckpoint(r.Context())
		if err != nil {
			log.Printf("tessera-anchor: read raw checkpoint failed: %v", err)
			http.Error(w, "checkpoint not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write(raw)
	})
}

func (s *Service) isAuthorized(r *http.Request) bool {
	if s.authToken == "" {
		return s.allowDevNoAuth
	}
	candidate := strings.TrimSpace(r.Header.Get(AuthHeaderName))
	if candidate == "" {
		authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
		if len(authHeader) > 7 && strings.EqualFold(authHeader[:7], "Bearer ") {
			candidate = strings.TrimSpace(authHeader[7:])
		}
	}
	if candidate == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(s.authToken)) == 1
}

func (s *Service) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.isAuthorized(r) {
			w.Header().Set("WWW-Authenticate", `Bearer realm="tessera-anchor"`)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
