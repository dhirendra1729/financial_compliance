# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues, pull requests, or discussions.

Instead, report vulnerabilities privately using **GitHub Private Vulnerability Reporting** on this repository (*Security → Advisories → Report a vulnerability* once enabled by the repository owner).

When submitting a report, please include:
- Affected component (`spring-core`, `python-llm`, `tessera-anchor` / `kfs-verify`, `web-dashboard`, `rule-packs`, or `docker-compose.yml`)
- Exact commit SHA or branch
- Reproduction steps, proof-of-concept payload, or failing test
- Potential impact (e.g., tenant isolation bypass, IPI bypass, AST escape, cryptographic verification flaw, secret leak)

## Supported Scope

| Version / Branch | Security Support Status |
| :--- | :--- |
| `main` / latest `orchestrator/*` release branch (Phase 0–1c) | Active development — fixes prioritized on latest tip |
| Older commits & feature spikes (`spikes/`, `evals/`) | Best-effort / unsupported for production |

## Security Model & Core Invariants

Code-as-Auditor relies on the following architectural invariants; violations are treated as security issues:

1. **Zero LLM Verdicts in Production**: LLM outputs may only stage `REVIEW_PENDING` rule drafts or quote-verified facts. They must never bypass Maker-Checker approval or directly emit `PASS` decisions.
2. **Fail-Closed Evaluation**: Missing, malformed, or unverified facts must yield `INDETERMINATE` (never silent `PASS`).
3. **Strict Tenant & Role Isolation**: All tenant-scoped tables under PostgreSQL 18 use `FORCE ROW LEVEL SECURITY` with `NOBYPASSRLS` application/RAG roles and composite cache keys.
4. **AST Sandboxing & Exact Math**: `RuleNode` deserialization rejects unknown types/properties (`FAIL_ON_UNKNOWN_PROPERTIES`). Monetary and APR calculations use pure `BigDecimal` math kernels (no binary floating-point shortcuts).
5. **Pre-Flatten IPI Defense**: PDFs undergo `pypdfium2` inspection for hidden/white/tiny/`Tr 3`/off-page text and active `/JavaScript` / `/OpenAction` elements before text extraction, followed by randomized datamarking and verbatim quote substring checking.
6. **Air-Gap Integrity**: With `COMPLIANCE_LLM_MODE=AIRGAPPED` and `COMPLIANCE_ALLOW_BYOK_OVERRIDE=false`, outbound cloud BYOK requests are hard-blocked and internal containers attach to `airgap_net` (`internal: true`).
7. **Cryptographic Verification**: `.kfsproof.v1` bundles verified by `kfs-verify` require pinned Ed25519 verifier keys unless `--trust-embedded-key` is explicitly passed (which emits an unsafe warning).

## Development vs. Production Configuration Warning

The default `docker-compose.yml` and `.env.example` settings are intended **strictly for local development and evaluation**:
- `KFS_AUTH_MODE=dev` enables a local HS256 dev-token endpoint (`/api/v1/auth/dev-token`). **Production must use `oidc`** with an external identity provider.
- `KFS_VAULT_ALLOW_DEV_FALLBACK=true` allows a local fallback KEK. **Production must set this to `false`** and inject KMS/HSM-backed keys.
- Placeholder tokens (`dev-internal-token-change-me`, `dev-tessera-token-change-me`, `kfs_dev_password_change_me`) must be replaced with strong, rotated secrets.
- `ollama/ollama:latest` in `docker-compose.yml` should be pinned by digest before air-gapped production deployment.
- Third-party GitHub Actions and `semgrep` in `.github/workflows/ci.yml` currently have pending `# TODO` pinning notes.

## Out of Scope / Known Non-Findings

- **Synthetic `sk-` test strings** in `services/python-llm/tests/` and `services/spring-core/src/test/` (e.g., `sk-test-*`, `sk-alpha-*`, `sk-super-secret-value-999`) are intentionally fake fixtures used to verify secret redaction, air-gap blocking, and vault masking. They are not live credentials.
- **Uncompleted external audits**: SOC 2 Type I/II, ISO/IEC 27001:2022, and CERT-In VAPT are planned future milestones and not currently claimed.
- **Unlicensed pre-release status**: See `README.md` regarding pending `LICENSE` selection.
- Findings requiring `--trust-embedded-key` or `--allow-partial` flags in `kfs-verify` when the CLI explicitly warns that verification is unpinned or partial.
