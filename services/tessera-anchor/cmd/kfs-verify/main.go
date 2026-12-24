package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/kfs/tessera-anchor/anchor"
)

const (
	exitOK           = 0
	exitVerifyFailed = 1
	exitUsageOrIO    = 2

	maxBundleBytes = int64(64 << 20) // 64 MiB safety cap
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("kfs-verify", flag.ContinueOnError)
	fs.SetOutput(stderr)

	bundlePath := fs.String("bundle", "", "path to a .kfsproof.v1 JSON bundle file")
	verifierKey := fs.String("verifier-key", "", "Ed25519 note verifier key override (required unless --trust-embedded-key is set)")
	expectedOrigin := fs.String("expected-origin", "", "optional expected C2SP checkpoint origin")
	trustEmbeddedKey := fs.Bool("trust-embedded-key", false, "trust unpinned verifier key embedded in bundle (unsafe)")
	allowPartial := fs.Bool("allow-partial", false, "allow partial chains whose first event does not link to genesis prevHash")
	jsonOut := fs.Bool("json", false, "emit VerificationReport as JSON")

	if err := fs.Parse(args); err != nil {
		return exitUsageOrIO
	}

	targetPath := strings.TrimSpace(*bundlePath)
	posArgs := fs.Args()
	if targetPath != "" && len(posArgs) > 0 {
		fmt.Fprintln(stderr, "error: specify either --bundle or a single positional file path, not both")
		return exitUsageOrIO
	}
	if targetPath == "" {
		if len(posArgs) != 1 {
			fmt.Fprintln(stderr, "usage: kfs-verify [--bundle <path> | <path>] [--verifier-key <key>] [--expected-origin <origin>] [--trust-embedded-key] [--allow-partial] [--json]")
			return exitUsageOrIO
		}
		targetPath = strings.TrimSpace(posArgs[0])
	}
	if targetPath == "" {
		fmt.Fprintln(stderr, "error: bundle path must not be empty")
		return exitUsageOrIO
	}

	data, err := readRegularBounded(targetPath, maxBundleBytes)
	if err != nil {
		fmt.Fprintf(stderr, "error: read bundle %q: %v\n", targetPath, err)
		return exitUsageOrIO
	}

	var bundle anchor.ProofBundle
	if err := json.Unmarshal(data, &bundle); err != nil {
		fmt.Fprintf(stderr, "error: parse bundle JSON: %v\n", err)
		return exitUsageOrIO
	}

	report := anchor.VerifyProofBundleWithOptions(&bundle, anchor.VerifyOptions{
		VerifierKeyOverride: *verifierKey,
		ExpectedOrigin:      *expectedOrigin,
		TrustEmbeddedKey:    *trustEmbeddedKey,
		AllowPartial:        *allowPartial,
	})
	if *jsonOut {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(report); err != nil {
			fmt.Fprintf(stderr, "error: encode JSON report: %v\n", err)
			return exitUsageOrIO
		}
	} else if report.Valid {
		if !report.KeyPinned {
			fmt.Fprintln(stderr, "WARNING: verifier key is NOT pinned (trusted embedded key from bundle)")
		}
		if !report.GenesisVerified {
			fmt.Fprintln(stderr, "WARNING: genesis link was NOT verified (partial chain allowed)")
		}
		fmt.Fprintf(stdout, "VALID chain=%s origin=%s treeSize=%d root=%s events=%d\n",
			report.ChainID, report.Origin, report.TreeSize, report.RootHashHex, report.EventsVerified)
	} else {
		if report.FailingSeq != nil {
			fmt.Fprintf(stderr, "INVALID chain=%s seq=%d error=%s\n", report.ChainID, *report.FailingSeq, report.Error)
		} else {
			fmt.Fprintf(stderr, "INVALID chain=%s error=%s\n", report.ChainID, report.Error)
		}
	}

	if report.Valid {
		return exitOK
	}
	return exitVerifyFailed
}

func readRegularBounded(path string, maxBytes int64) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return nil, errors.New("path is a directory")
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("path must be a regular file")
	}

	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("bundle exceeds maximum allowed size of %d bytes", maxBytes)
	}
	return data, nil
}
