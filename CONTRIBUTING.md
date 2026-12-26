# Contributing to Code-as-Auditor

Thank you for contributing to Code-as-Auditor. This guide covers local setup, repository conventions, verification commands, and strict invariants for rule packs and financial math kernels.

> **Security issues**: Never open a public issue for a vulnerability. Follow [`SECURITY.md`](SECURITY.md).

---

## 1. Prerequisites

- **Java**: OpenJDK `25+` and Maven `3.9+`
- **Python**: Python `3.12+` (`3.14` used in CI)
- **Go**: Go `1.27.3+`
- **Node.js**: Node `22+` and npm
- **Docker**: Docker Engine + Docker Compose v2 (required only for PostgreSQL 18 integration tests or full stack)
- **Ollama** *(optional)*: Only needed for live local `qwen2.5:7b` LLM tests/benchmarks

## 2. Quick Development Setup

```bash
# 1. Python venv (CPU-only PyTorch, Docling, z3-solver, FastAPI, pytest)
make venv

# 2. Frontend dependencies
cd apps/web-dashboard && npm ci && cd ../..

# 3. Verify baseline unit tests (no Ollama, no Docker required)
make test-java
make test-tessera
make test-python
make test-web
```

### Useful `Makefile` Targets

| Target | What It Runs |
| :--- | :--- |
| `make venv` | Creates `.venv` and installs CPU PyTorch + `services/python-llm[dev]` |
| `make test-java` | Runs `mvn -B test` in `services/spring-core` (excludes `@Tag("integration")`) |
| `make test-python` | Runs `pytest -v` in `services/python-llm` |
| `make test-tessera` | Runs `go test -v ./...` in `services/tessera-anchor` |
| `make test-web` | Runs Vitest + `tsc --noEmit` + Vite production build |
| `make dev-web` | Starts React Workbench dev server on `http://localhost:5173` |
| `make test-integration` | Starts `postgres` (`pgvector/pgvector:pg18`) and runs `@Tag("integration")` tests |
| `make up` / `make up-airgap` | Starts full Docker Compose stack (host Ollama vs. containerized air-gap) |
| `make down` | Stops Docker Compose services |
| `make spike-compile` / `make bench-m2` | Runs multi-law compile accuracy / 50-case document audit benchmarks |

To build the offline proof verifier CLI:

```bash
cd services/tessera-anchor && go build -o kfs-verify ./cmd/kfs-verify
```

## 3. Branch & Commit Style

- Create a focused topic branch from `main` for each logical change.
- Write clear, concise **imperative commit messages** describing the change (e.g., `Add EU CCD2 irregular first-period math test vectors`, `Fix keyset pagination cursor check for empty batch`).
- Avoid staging untracked workspace archives or build outputs. Stage explicit file paths rather than blind `git add -A`.
- Keep changes minimal and scoped; do not mix unrelated refactors with bug fixes.

## 4. Rule-Pack & Math-Kernel Contribution Standards

Contributions touching `rule-packs/`, `services/spring-core/src/main/java/com/kfs/engine/`, or `services/spring-core/src/main/java/com/kfs/customers/` must preserve these invariants:

1. **No Floating-Point Money or Rates**: Use `BigDecimal` exclusively for monetary amounts, fees, tolerances, APR/IRR, and profit-rate calculations. Never introduce `double` or `float` into financial kernels (`MathKernelRegistry.java`).
2. **Fail-Closed `INDETERMINATE`**: If a required fact is missing, null, unparseable, or backed only by an unverified LLM quote, return `INDETERMINATE` with populated `missing_fields[]`. Never silently default to `PASS`.
3. **Closed `RuleNode` AST**: Do not weaken Jackson `FAIL_ON_UNKNOWN_PROPERTIES` or introduce dynamic code execution / SpEL into rule evaluation.
4. **Golden Fixtures Required**: Every new or modified rule pack should include deterministic test coverage for:
   - `PASS` boundary cases
   - `FAIL` boundary cases
   - `INDETERMINATE` missing-field cases
   - `NOT_APPLICABLE_EXEMPT` / `NOT_APPLICABLE_OUT_OF_SCOPE` applicability cases (where relevant)
5. **Catalog Manifests & Fact Schemas**: New packs under `rule-packs/catalog/` must pair a `.manifest.json` with a valid Draft 2020-12 `.schema.json` and matching `fact_schema_sha256`.
6. **Verified Regulatory Citations**: Cite the exact official statute, circular number, section, or annex. Mark experimental/unreviewed packs clearly as `-alpha` and **never** represent them as legal advice or GA-reviewed packs.
7. **Database Migrations**: Add new sequential Flyway migrations (`V17__*.sql`, etc.) rather than editing existing committed migrations (`V1`–`V16`). Enforce `FORCE ROW LEVEL SECURITY` on any tenant-scoped table.

## 5. Pull Request Checklist

Before opening a PR, confirm:

- [ ] Relevant test suites pass (`make test-java`, `make test-python`, `make test-tessera`, `make test-web`, and `make test-integration` if DB/RLS/Tessera code changed).
- [ ] `go vet ./...` passes if Go code changed.
- [ ] No hardcoded secrets, live API keys, or local machine paths (e.g., `file://` URLs) are introduced.
- [ ] Documentation (`README.md`, API descriptions, or rule-pack metadata) is updated if behavior, endpoints, flags, or migrations changed.
- [ ] Commit messages follow imperative style and PR explains **why** the change is needed plus test evidence.

## 6. Good-First-Issue Areas

Looking for a focused place to start?

- **Rule-Pack Test Vectors**: Expand golden pass/fail/indeterminate test fixtures for `US_CFPB_BAAS_ALPHA` (Reg Z Appendix J) and `EU_CCD2_ALPHA` (CCD2 Annex I).
- **Locale Normalizers**: Add edge-case currency/date normalization tests in `LocalePackNormalizer` (e.g., European decimal variants, leap-year `ACT/ACT` boundaries).
- **Offline Verifier (`kfs-verify`)**: Additional negative/tamper unit tests and CLI UX polish in `services/tessera-anchor/cmd/kfs-verify/`.
- **IPI Detection Fixtures**: Synthetic PDF test cases covering new hidden-text or annotation smuggling patterns for `pypdfium2`.
- **Dashboard & Accessibility**: Small UI polish, keyboard navigation, and Vitest component tests in `apps/web-dashboard/`.
- **Documentation Hygiene**: Replacing remaining local links in `docs/commercial/*.md` with relative paths and improving troubleshooting docs.

## 7. Licensing Note

A repository `LICENSE` file is pending owner selection prior to public release. Please check `README.md` for current license status before submitting substantial code contributions.
