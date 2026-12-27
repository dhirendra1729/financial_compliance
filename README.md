# Code-as-Auditor

**Global Core, Local Jurisdiction Packs — India-First Depth, Global-Ready Engine.** A deterministic, air-gapped financial compliance engine that uses LLMs strictly to draft structured rules and extract cited document spans, then executes every production verdict through closed `RuleNode` ASTs, pure `BigDecimal` math kernels, Z3 SMT verification, and offline-verifiable `.kfsproof.v1` cryptographic proofs.

[![CI](https://github.com/dhirendra1729/financial_compliance/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dhirendra1729/financial_compliance/actions/workflows/ci.yml)
![Java 25+](https://img.shields.io/badge/Java-25%2B-0F172A?logo=openjdk&logoColor=white)
![Python 3.14](https://img.shields.io/badge/Python-3.14-1D4ED8?logo=python&logoColor=white)
![Go 1.27](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)
![PostgreSQL 18 + pgvector](https://img.shields.io/badge/PostgreSQL-18%20%2B%20pgvector-336791?logo=postgresql&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-2563EB?logo=react&logoColor=white)
![Status](https://img.shields.io/badge/Status-Phase%200%E2%80%931c%20Implemented%20%C2%B7%20Phases%202%E2%80%933%20Planned-065F46)
![License](https://img.shields.io/badge/License-Apache--2.0%20%2F%20MIT%20%2B%20BSL--1.1-334155)

![Code-as-Auditor Compliance Workbench showing deterministic rule evaluation, document audit evidence, and trust ledger panels](apps/web-dashboard/public/plates/workbench-preview.png)

## Why Code-as-Auditor?

Regulated lenders, payment aggregators, and sponsor banks cannot stake disbursal decisions or regulatory exams on probabilistic LLM answers. In Code-as-Auditor, zero LLM verdicts ever run in production decision paths: local or BYOK models only propose draft rules (gated behind mandatory Maker-Checker sign-off) and extract quote-verified facts, while Java `BigDecimal` kernels, closed ASTs, PostgreSQL `FORCE RLS`, and C2SP Merkle checkpoints produce reproducible, fail-closed `PASS` / `FAIL` / `INDETERMINATE` verdicts.

| Capability | Probabilistic LLM Wrappers | Static GRC Checklists | Blank-Canvas BRMS | **Code-as-Auditor** |
| :--- | :--- | :--- | :--- | :--- |
| Production verdict determinism | Non-deterministic | Manual / subjective | Deterministic | **Deterministic `RuleNode` AST + `BigDecimal` kernels** |
| Missing or unverified facts | Risk of hallucinated pass | Manual follow-up | Ad-hoc null handling | **Fail-closed `INDETERMINATE` + `missing_fields[]`** |
| Financial math parity (APR/IRR) | Unreliable arithmetic | Spreadsheets | Hand-coded scripts | **Exact `RBI_NOMINAL_IRR`, `US_REG_Z_ACTUARIAL`, `EU_CCD_EFFECTIVE_APR`, `SHARIA_PROFIT_RATE`** |
| Rule change governance | Prompt edits | Email / wiki sign-off | Custom workflows | **Bitemporal PostgreSQL `DATERANGE` + DB Maker-Checker + Z3 consistency** |
| Indirect prompt injection (IPI) | Exposed to hidden PDF text | N/A | N/A | **Pre-flatten `pypdfium2` inspection + randomized datamarking + verbatim quote match** |
| Independent audit verification | Logs only | Screenshots / PDFs | DB exports | **RFC 8785 JCS + `transparency-dev/tessera` C2SP + zero-network `kfs-verify` CLI** |
| Sovereign air-gap operation | Cloud-only by default | SaaS | Self-hosted | **Single codebase: 16 GB Ollama air-gap laptop or BYOK hybrid** |

---

## Architecture at a Glance

```mermaid
flowchart LR
    subgraph DRAFT["Draft & Extraction Plane (Non-Authoritative)"]
        direction LR
        PDF["PDF / Circular Input"] --> IPI["pypdfium2 Pre-Flatten IPI Scan"]
        IPI --> DOC["Docling Subprocess Extraction"]
        DOC --> LLM["Local Ollama (qwen2.5:7b) or BYOK LLM"]
        LLM --> QUOTE["Verbatim Quote Substring Check"]
        QUOTE --> PENDING["REVIEW_PENDING Draft / Facts"]
    end

    subgraph EXEC["Deterministic Execution & Proof Plane (Authoritative)"]
        direction LR
        PACK["Signed Jurisdiction Packs + Z3/MaxSMT + Maker-Checker"] --> AST["RuleNode AST + Pure BigDecimal Kernels"]
        AST --> GATE["Pre-Disbursal Gate (v2) & Keyset Batch Engine"]
        GATE --> VAULT["RFC 8785 JCS Ledger + AES-256-GCM Privacy Vault"]
        VAULT --> TESS["Tessera C2SP Transparency Log"]
        TESS --> CLI["Offline kfs-verify CLI (.kfsproof.v1)"]
    end

    PENDING -->|"Human approval or verified facts"| PACK
    PENDING -->|"Verified spans only"| GATE
```

Core technical guarantees verified in code:

- **Closed Non-Turing-Complete AST (`RuleNode`)**: 11 typed operators (`ALL_OF`, `ANY_OF`, `NOT`, `EXCEPTION_GUARD`, `PRESENT`, `DECIMAL_CMP`, `IN_SET`, `DATE_WITHIN_DAYS`, `APR_IRR_CHECK`, `SET_DIFF_EMPTY`, sandboxed `CEL_LEAF`) with strict Jackson `FAIL_ON_UNKNOWN_PROPERTIES` and `LISTEN`/`NOTIFY` Caffeine cache invalidation.
- **Database-Enforced Isolation & Bitemporality**: PostgreSQL 18 (`pgvector/pgvector:pg18`) migrations `V1`–`V16` enforce `EXCLUDE USING gist` non-overlapping `valid_period DATERANGE`, append-only WORM audit triggers, DB-level Maker-Checker (`approved_by != created_by`), and `FORCE ROW LEVEL SECURITY` under `NOBYPASSRLS` roles.
- **Sequenced 16 GB Air-Gap Profile**: `COMPLIANCE_DEV_PROFILE=LAPTOP_16GB` isolates Docling OCR inside `ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1)` so PyTorch/OCR allocations exit before Ollama (`qwen2.5:7b`, `OLLAMA_KEEP_ALIVE=0`) loads, while decoupling `LOCAL_INFERENCE_SEMAPHORE` from `BYOK_INFERENCE_SEMAPHORE`.

---

## Full Commercial Product Scope: Implemented vs. Planned

This repository houses both the **implemented Phase 0–1c platform** (working code, Flyway `V1`–`V16`, tests, CI, and benchmarks) and the **full commercial architecture blueprint** for Phases 2–3 in [`docs/commercial/`](docs/commercial/COMMERCIAL_PRODUCT_SCOPE.md). The matrix below separates what runs today from what is planned so engineers and evaluators have zero ambiguity.

| Commercial Domain (Bounded Contexts) | Implemented & Verified in Repo (Phases 0–1c) | Planned Roadmap (Phases 2–3) |
| :--- | :--- | :--- |
| **Identity, RBAC, Tenancy & 4-Eyes Governance** (`BC1`) | Dual-mode Auth (`dev` HS256 JWT + Spring OAuth2 Resource Server `oidc` mode); 7 roles (`VIEWER`, `ANALYST`, `COMPLIANCE_OFFICER`, `APPROVER`, `ADMIN`, `AUDITOR`, `DPO`); universal PostgreSQL `FORCE RLS` (`V11`, `V12`) + composite tenant cache keys; DB-enforced Maker-Checker (`approved_by != created_by`) & immutable rule state transitions; encrypted per-workspace LLM key vault (`V10`). | WorkOS/Keycloak SAML & SCIM enterprise SSO provisioning; hashed tenant-scoped machine API keys & mTLS onboarding; Parent-Child **BaaS Sponsor Bank → FinTech Program** inheritance hierarchy & cross-program SLA heatmap. |
| **Regulatory Ingestion, Horizon Monitoring & Pack Ecosystem** (`BC2`, `BC3`) | Ed25519 `.kfs-pack` verifier & registry (`/api/v1/packs/**`, `V14`); Draft 2020-12 `FactSchema` validation; tenant pack subscriptions; 6D evaluation context fields; curated YAML packs (`rbi_kfs_2025.yaml`, `mh_mla_2014.yaml`, `mh_shops_2017.yaml`); catalog manifests for `IN_RBI_DL_KFS_2025` (`1.0.0`), `US_CFPB_BAAS_ALPHA` (`0.1.0-alpha`), and `EU_CCD2_ALPHA` (`0.1.0-alpha`); pluggable `LocalePackNormalizer` (`LOCALE-IN`, `LOCALE-US`, `LOCALE-EU`, `LOCALE-GB`). | Automated **`BC2` Regulatory Horizon Feed** monitoring RBI, SEBI, MeitY, CFPB, FCA & EUR-Lex (staging `DRAFT` AST diffs within 24h); lawyer-reviewed GA packs for **`IN-STATE-MLA-SHOPS` (KA/TN/DL/GJ/UP)**, **`IN-RBI-PAPG-COLEND`**, **`IN-MEITY-DPDP-2025`**, **`IN-SEBI-CSCRF`**, **`IN-IRDAI-IFSCA`**, **`US-CFPB-BAAS`**, **`EU-DORA-AIACT-CCD2`**, **`GB-FCA-DUTY-OPSRES`**, **`SG-MAS-TRM-AI`**, **`MENA-ADGM-CBUAE-SAMA`**; `LOCALE-SG`/`AE`/`SA`, `UK_CONC_APR`, and Partner/Law-Firm Pack Authoring SDK. |
| **Deterministic Rule Engine, Math Kernels & Formal Verification** (`BC3`, `BC4`) | Closed 11-op `RuleNode` AST + sandboxed `CEL_LEAF`; pure `BigDecimal` `MathKernelRegistry` (`RBI_NOMINAL_IRR`, `US_REG_Z_ACTUARIAL`, `EU_CCD_EFFECTIVE_APR`, `SHARIA_PROFIT_RATE`); offline Python `z3-solver` consistency (`SAT` / unsat cores / regression witnesses) & `Optimize()` MaxSMT minimal remediation with `EXACT` / `OVER_APPROXIMATED` coverage tags and solver timeouts (`V15`). | Cross-regulator Z3 equivalence graphs (DPDP ↔ GDPR, SEBI ↔ RBI `CIR/2025/119`, MAS TRM ↔ EU DORA); distributed 1M-loan counterfactual draft-circular revenue simulator; `kfs-ci-gate` PR check for pricing/disclosure configs. |
| **Document Audit, IPI Defense & Multilingual RAG** (`BC5`, `BC10`) | Pre-flatten `pypdfium2` IPI scanner (white/transparent text, `<2.5pt`, `Tr 3`, off-page, `/JavaScript`/`/OpenAction`); isolated Docling subprocess extraction; randomized spotlighting/datamarking; verbatim quote substring check; section-aware sliding-window chunking; `pgvector` `hnsw.iterative_scan` + dual `english`/`simple` `tsvector` 3-leg hybrid RRF search under `kfs_rag_user` (`NOBYPASSRLS`, `V15`); fail-closed citation checking. | Production multilingual `bge-m3` / regional OCR pipelines for Indic vernaculars (Hindi/Marathi/Tamil) & Arabic RTL; omnichannel web/mobile/marketing disclosure cross-checking; encrypted Object Storage upload backend replacing ephemeral temp files. |
| **Pre-Disbursal Gate, Batch Scale, Diff & Cases** (`BC4`, `BC6`, `BC7`) | Real-time **`POST /api/v2/decisions/evaluate`** + `GET /api/v2/decisions/idempotency/{idempotencyKey}` backed by Flyway `V16` `FORCE RLS` idempotency table & `X-Idempotency-Replayed`; `FastCSV` + bounded `JSONata` ingestion with quarantine (`V13`); Keyset-paginated (`0` `OFFSET`) Virtual-Thread batch evaluation + PostgreSQL `CopyManager.copyIn`; `CWE-1236`-safe CSV export; `v1 -> v2` Change-Diff across document audits & batch verdicts; async job queue (`V13` `/api/v1/jobs`). | **Exception Case Management (`BC7`)** with SLA timers, ownership & dual-approved expiring waivers (non-waivable hard stops); Java/TS/Python SDKs; signed outbound webhooks; **S3/GCS/Azure Blob, SFTP, Snowflake/BigQuery, Kafka & LOS/LMS (Lentra/Mambu/Finacle)** connectors; Jira/ServiceNow/Slack/PagerDuty remediation sync; idempotency TTL purge job; k6-verified 1,000 RPS `<150 ms` p99 SLA. |
| **Trust Layer, Privacy Vault & Offline Proofs** (`BC8`, `BC9`) | RFC 8785 JCS canonical envelopes serialized via `pg_advisory_xact_lock` with domain-separated SHA-256 hash chains (`"kfs.audit.v1\|..."`) on WORM `audit.audit_events`; AES-256-GCM DEK/KEK envelope encryption + salted HMACs + UTC-clock retention enforcement for DPDP §12 crypto-shredding; `services/tessera-anchor` (`transparency-dev/tessera` v1.0.4) C2SP `tlog-tiles` anchoring & RFC 6962 inclusion proofs; outbox lease fencing (`V15`); **`.kfsproof.v1`** exporter & zero-network Go **`kfs-verify`** CLI. | Time-boxed read-only **Regulator Clean Room Portal (`BC9`)**; multi-region Cloud KMS / PKCS#11 HSM key custody (removing dev fallback completely); S3/MinIO Object Lock immutable backing store for Tessera tiles; multi-witness checkpoint co-signatures; full 10-module enterprise console. |
| **Deployment Tiers, Compliance & Supply Chain** (`BC10`) | 16 GB laptop air-gap profile (`LAPTOP_16GB`); Docker Compose (`pgvector/pgvector:pg18` pinned by digest, `airgap_net internal: true`, `no-new-privileges`, `ulimits.core: 0`); GitHub Actions CI (Python, Java, Go, Web, PG18 integration, Compose validate, Semgrep, Trivy, CycloneDX SBOM). | Production **Helm + Terraform** AWS/Azure/GCP Customer VPC modules (`<45 min` provisioning); multi-region data planes (`ap-south-1`, `eu-central-1`, `us-east-1`, `ap-southeast-1`, `me-central-1`); Sovereign Air-Gap L40S vLLM appliance; usage metering + Stripe/Lago billing; **CERT-In VAPT**, **SOC 2 Type I/II**, **ISO/IEC 27001:2022** audits (not yet obtained). |

---

## Measured Benchmarks (Verified in `docs/benchmarks/`)

All numbers below are taken directly from committed benchmark reports—no synthetic projections or unverified throughput claims:

| Benchmark | Key Measured Results | Report |
| :--- | :--- | :--- |
| **10,000-Record Multi-State Batch Scale** (`PG 18.7`, `-Xmx512m`) | CSV ingest: **1,100 ms** (`~9,090 rows/s`) · Keyset + Virtual-Thread eval + `CopyManager.copyIn`: **2,136 ms** (`~32,771 verdicts/s`, **70,000 verdicts**) · Live JVM heap: **81 MiB** · Exact distribution: `PASS=54,860`, `FAIL=100`, `INDETERMINATE=40`, `NOT_APPLICABLE_EXEMPT=5,000`, `NOT_APPLICABLE_OUT_OF_SCOPE=10,000` | [`batch_scale_baseline.md`](docs/benchmarks/batch_scale_baseline.md) |
| **50-Case Multi-Jurisdiction Document Audit** (`RBI` + `MH_MLA_2014` + `MH_SHOPS_2017` + IPI) | Exact verdict accuracy: **49/50 (98.0%)** · Silent false approvals (`PASS` on bad/incomplete/IPI): **0/50 (0.0%)** · Pre-flatten `pypdfium2` IPI detection: **10/10 (100.0%)** · Live `qwen2.5:7b` datamarked subset: **15/15 zero false flips** (`avg_latency=42.28s`) | [`multi_jurisdiction_doc_bench.md`](docs/benchmarks/multi_jurisdiction_doc_bench.md) |
| **`qwen2.5:7b` Single-Field Extraction Baseline** (`20` cases, local Ollama) | JSON schema parse rate: **100.0% (20/20)** · Verbatim quote match: **70.0% (14/20)** · Accuracy (presence + value): **75.0% (15/20)** · Latency `p50 / p95`: **3.792s / 4.842s** · Throughput: **26.0 tok/s** | [`qwen25_7b_baseline.md`](docs/benchmarks/qwen25_7b_baseline.md) |
| **Multi-Law Compile Accuracy & 16 GB Choreography** (`6` clauses, `qwen2.5:7b` + Docling subprocess) | `schema_valid_rate`: **1.0000** · `ast_round_trip_rate`: **1.0000** · `citation_groundedness_rate`: **1.0000** · `boundary_fixture_pass_rate`: **0.3889** · Docling phase: **6.20s** · Peak host RAM: **14,048 MiB** · Peak GPU VRAM: **5,400 MiB** | [`compile_accuracy_baseline.md`](docs/benchmarks/compile_accuracy_baseline.md) |

> **Why we publish the `0.3889` boundary fixture pass rate:** Local 7B models reliably produce schema-valid, citation-grounded AST drafts (`1.0000`), but fail subtle boundary math and edge conditions on their own (`0.3889` vs. `>= 0.70` floor). That empirical failure is why Code-as-Auditor enforces **mandatory `REVIEW_PENDING` Maker-Checker sign-off**, **Z3 SMT/MaxSMT verification**, and **zero LLM verdicts in production execution**.

---

## Jurisdiction Packs & Math Kernels

### Implemented Packs & Catalog Manifests

| Artifact | Pack ID / Version | Scope & Regulator | Math Kernel & Day Count | Status |
| :--- | :--- | :--- | :--- | :--- |
| [`rule-packs/central/rbi_kfs_2025.yaml`](rule-packs/central/rbi_kfs_2025.yaml) | `RBI_KFS_2025` | India Federal · RBI KFS & Digital Lending | `RBI_NOMINAL_IRR` | Curated YAML pack |
| [`rule-packs/states/mh_mla_2014.yaml`](rule-packs/states/mh_mla_2014.yaml) | `MH_MLA_2014` | Maharashtra · Money-Lending Act (`RBI_NBFC` exemption + 18% cap) | `DECIMAL_CMP` / AST | Curated YAML pack |
| [`rule-packs/states/mh_shops_2017.yaml`](rule-packs/states/mh_shops_2017.yaml) | `MH_SHOPS_2017` | Maharashtra · Shops & Establishments Act (60-day reg, 9h limit) | `DECIMAL_CMP` / AST | Curated YAML pack |
| [`rule-packs/catalog/in_rbi_dl_kfs_2025.manifest.json`](rule-packs/catalog/in_rbi_dl_kfs_2025.manifest.json) | `IN_RBI_DL_KFS_2025` `1.0.0` | `IN` · RBI (`INR`, `LOCALE-IN`, eff. `2025-11-28`) | `RBI_NOMINAL_IRR` · `ACT_365` | Catalog manifest + JSON Schema |
| [`rule-packs/catalog/us_cfpb_baas_alpha.manifest.json`](rule-packs/catalog/us_cfpb_baas_alpha.manifest.json) | `US_CFPB_BAAS_ALPHA` `0.1.0-alpha` | `US` · CFPB Reg Z / TILA (`USD`, `LOCALE-US`, eff. `2026-01-01`) | `US_REG_Z_ACTUARIAL` · `ACT_365` | Alpha catalog manifest + JSON Schema |
| [`rule-packs/catalog/eu_ccd2_alpha.manifest.json`](rule-packs/catalog/eu_ccd2_alpha.manifest.json) | `EU_CCD2_ALPHA` `0.1.0-alpha` | `EU` · EBA / CCD2 Annex I (`EUR`, `LOCALE-EU`, eff. `2026-11-20`) | `EU_CCD_EFFECTIVE_APR` · `ACT_ACT` | Alpha catalog manifest + JSON Schema |

### Pure `BigDecimal` Math Kernels (`MathKernelRegistry.java`)

- `RBI_NOMINAL_IRR` — RBI KFS reducing-balance nominal IRR parity on net disbursed amount.
- `US_REG_Z_ACTUARIAL` — CFPB Regulation Z (12 CFR Part 1026 Appendix J) actuarial APR (`0.125%` tolerance in alpha pack).
- `EU_CCD_EFFECTIVE_APR` — EU Consumer Credit Directive (CCD2 `EU 2023/2225` Annex I) compound effective APR.
- `SHARIA_PROFIT_RATE` — Murabaha / Islamic finance non-compounding profit-rate calculation.

*(Note: `UK_CONC_APR` and full GA legal sign-off on `US`, `EU`, `UK`, `SG`, and `MENA` packs are planned for Phases 2–3.)*

---

## Quickstart

### Prerequisites

- **Java**: OpenJDK `25+` and Maven `3.9+`
- **Python**: Python `3.12+` (`3.14` in CI) with `venv`
- **Go**: Go `1.27.3+` (for `services/tessera-anchor` and `kfs-verify`)
- **Node.js**: Node `22+` and npm (for `apps/web-dashboard`)
- **Docker**: Docker Engine + Docker Compose v2 (for PostgreSQL 18 integration tests or full stack)
- **Ollama** *(optional — only needed for live local LLM extraction/compilation)*: `ollama pull qwen2.5:7b`

### 1. Fastest Path (Zero Ollama, Zero Docker)

Run the unit suites across Java, Go (`tessera-anchor`), Python, and React, and build the standalone offline `kfs-verify` CLI binary:

```bash
# Python venv (CPU-only PyTorch, Docling, z3-solver, FastAPI, pytest)
make venv
make test-python

# Java 25+ Spring Core unit tests (excludes @Tag("integration"))
make test-java

# Go Tessera anchor + kfsproof.v1 verifier tests & standalone CLI build
make test-tessera
cd services/tessera-anchor && go build -o kfs-verify ./cmd/kfs-verify && cd ../..

# React 19 Workbench Vitest + tsc + Vite production build
cd apps/web-dashboard && npm ci && cd ../..
make test-web
```

To start the interactive Compliance Workbench UI locally (served at `http://localhost:5173`):

```bash
make dev-web
```

### 2. PostgreSQL 18 Integration Tests (No Testcontainers)

Starts the digest-pinned `pgvector/pgvector:pg18` container and runs Flyway `V1`–`V16`, RLS isolation, batch scale, Tessera sidecar, `V16` idempotency, and live `.kfsproof.v1` offline `kfs-verify` integration tests:

```bash
make test-integration
make down
```

### 3. Full Air-Gapped Stack (16 GB Laptop Profile with Docker Compose)

Copy `.env.example` to `.env`, review defaults, and start the stack:

```bash
cp .env.example .env

# Option A: Host Ollama (qwen2.5:7b already pulled on host)
make up

# Option B: Containerized Ollama air-gap profile (internal network only)
make up-airgap

# Health verification
curl -sf http://localhost:8080/actuator/health
curl -sf http://localhost:8080/api/v1/system/health
```

### 4. Standalone Zero-Network Proof Verification (`kfs-verify`)

Export a `.kfsproof.v1` bundle from `GET /api/v1/privacy/tessera/bundles/{chainId}`, then verify it offline with zero network calls:

```bash
# Production / strict mode (recommended: pin the Ed25519 note verifier key)
./services/tessera-anchor/kfs-verify \
  --bundle ./audit-chain.kfsproof.json \
  --verifier-key "<ed25519-note-verifier-key>" \
  --expected-origin "kfs.audit.log" \
  --json

# Unsafe inspection mode (trusts key embedded in bundle; prints warning to stderr)
./services/tessera-anchor/kfs-verify --bundle ./audit-chain.kfsproof.json --trust-embedded-key
```

Exact CLI flags (`services/tessera-anchor/cmd/kfs-verify/main.go`):

- `--bundle <path>` (or single positional file path; max `64 MiB` regular file)
- `--verifier-key <key>` — Ed25519 note verifier key override (required unless `--trust-embedded-key` is set)
- `--expected-origin <origin>` — Optional expected C2SP checkpoint origin
- `--trust-embedded-key` — Trust unpinned verifier key embedded in bundle (**unsafe**, logs warning)
- `--allow-partial` — Allow partial chains whose first event does not link to genesis `prevHash`
- `--json` — Emit structured `VerificationReport` JSON
- **Exit codes**: `0` = valid proof · `1` = verification failed · `2` = usage, JSON, or I/O error

---

## Core API Surface (`v1` & `v2`)

### Pre-Disbursal Decision Gate (`v2`, `spring-core :8080`)
- `POST /api/v2/decisions/evaluate` — Evaluate facts against active rules with optional `Idempotency-Key` header; emits `X-Idempotency-Replayed`
- `GET /api/v2/decisions/idempotency/{idempotencyKey}` — Replay stored decision verdict for an existing idempotency key

### Signed Jurisdiction Packs & Schemas (`spring-core :8080`)
- `POST /api/v1/packs/keys`, `GET /api/v1/packs/keys`, `POST /api/v1/packs/keys/{keyId}/revoke` — Ed25519 pack signing keys
- `POST /api/v1/packs/schemas`, `GET /api/v1/packs/schemas`, `GET /api/v1/packs/schemas/{schemaId}` — Draft 2020-12 `FactSchema` registry
- `POST /api/v1/packs/register`, `GET /api/v1/packs`, `GET /api/v1/packs/{packRowId}`, `POST /api/v1/packs/{packRowId}/status` — Signed `.kfs-pack` lifecycle
- `GET /api/v1/packs/subscriptions`, `POST /api/v1/packs/subscriptions`, `DELETE /api/v1/packs/subscriptions/{subscriptionId}` — Tenant pack subscriptions

### Ruleset Lifecycle & Evaluations (`spring-core :8080`)
- `POST /api/v1/rules/packs/load`, `POST /api/v1/rules/ingest`, `POST /api/v1/rules/draft`
- `GET /api/v1/rules/review-queue`, `GET /api/v1/rules/active`
- `POST /api/v1/rules/versions/{versionId}/approve`, `/activate`, `/repeal`
- `POST /api/v1/rules/evaluate`

### Document Audits, Batch Monitoring & Change-Diff (`spring-core :8080`)
- `POST /api/v1/audits/documents`, `POST /api/v1/audits/documents/upload` (multipart), `GET /api/v1/audits/documents`, `GET /api/v1/audits/documents/{auditRunId}`
- `POST /api/v1/customers/mappings`, `/{companyId}/ingest-csv`, `/{companyId}/ingest-csv-file`, `/{companyId}/ingest-json`, `GET /api/v1/customers/mappings/batches/{batchId}/quarantine`
- `GET /api/v1/audits/batches`, `POST /api/v1/audits/batches/{batchId}/run`, `GET /api/v1/audits/batches/{batchId}`, `GET /api/v1/audits/batches/{batchId}/export.csv`
- `POST /api/v1/diff`, `GET /api/v1/diff`, `GET /api/v1/diff/{diffId}`, `POST /api/v1/diff/analyze-rule`, `POST /api/v1/diff/remediate`
- `POST /api/v1/jobs`, `GET /api/v1/jobs`, `GET /api/v1/jobs/{jobId}` — Async execution jobs

### Privacy Vault, Audit Ledger & Tessera Proofs (`spring-core :8080`)
- `POST /api/v1/privacy/vault`, `GET /api/v1/privacy/vault/{token}`, `POST /api/v1/privacy/vault/{token}/erase`, `POST /api/v1/privacy/vault/erase`
- `GET /api/v1/audit/chains`, `GET /api/v1/audit/chains/{chainId}/events`, `GET /api/v1/audit/chains/{chainId}/verify`
- `POST /api/v1/privacy/tessera/anchor/{chainId}`, `GET /api/v1/privacy/tessera/checkpoint`, `GET /api/v1/privacy/tessera/proof/{eventId}`, `GET /api/v1/privacy/tessera/bundles/{chainId}`, `GET /api/v1/privacy/tessera/health`

### Grounded Q&A, Auth, Settings & Demo Sandbox (`spring-core :8080`)
- `POST /api/v1/assistant/query`, `POST /api/v1/assistant/chunks/policy`, `GET /api/v1/assistant/chunks`
- `GET /api/v1/auth/mode`, `POST /api/v1/auth/dev-token`, `GET /api/v1/auth/me`
- `GET /api/v1/settings/llm`, `POST /api/v1/settings/llm/keys`, `PUT /api/v1/settings/llm/keys/{keyId}`, `POST /api/v1/settings/llm/keys/{keyId}/test`, `PUT /api/v1/settings/llm/mode`, `DELETE /api/v1/settings/llm/keys/{keyId}`, `DELETE /api/v1/settings/llm/keys`
- `GET /api/v1/demo/presets`, `POST /api/v1/demo/evaluate`, `GET /api/v1/system/health`

### Internal Service Routes (`python-llm :8000`, requires `X-Internal-Service-Token`)
- `GET /v1/health`
- `POST /v1/internal/ingest-regulation`
- `POST /v1/internal/audit-extract`
- `POST /internal/v1/documents/extract-upload`
- `POST /v1/internal/solver/verify` & `POST /v1/internal/solver/remediate`
- `POST /v1/internal/assistant/synthesize`
- `POST /v1/internal/llm/test-connection`
- `POST /v1/internal/demo/parse`

---

## Repository Structure

```text
├── docker-compose.yml              # pgvector/pgvector:pg18 + python-llm + spring-core + tessera-anchor + Ollama profile
├── Makefile                        # Unified venv, test, integration, spike, benchmark, and compose commands
├── .env.example                    # Documented runtime configuration template
├── services/
│   ├── spring-core/                # Java 25+ / Spring Boot 4.2.0: RuleNode AST, MathKernelRegistry,
│   │                               #   DecisionGate v2, JurisdictionPackRegistry, Privacy Vault, Flyway V1–V16
│   ├── python-llm/                 # Python 3.14 FastAPI: IPI scanner, Docling subprocess, Z3/MaxSMT solver, RAG QA
│   └── tessera-anchor/             # Go 1.27 transparency-dev/tessera v1.0.4 C2SP sidecar + cmd/kfs-verify CLI
├── apps/
│   └── web-dashboard/              # React 19 + Vite 6 + TypeScript + Tailwind v4 Compliance Workbench & landing page
├── rule-packs/
│   ├── central/                    # rbi_kfs_2025.yaml
│   ├── states/                     # mh_mla_2014.yaml, mh_shops_2017.yaml
│   └── catalog/                    # in_rbi_dl_kfs_2025, us_cfpb_baas_alpha, eu_ccd2_alpha manifests & JSON Schemas
├── docs/
│   ├── benchmarks/                 # Measured batch, compile, extraction, and 50-case document audit reports
│   ├── commercial/                 # Market requirements, product scope, enterprise architecture blueprint, roadmap
│   └── GITHUB_VISIBILITY_PLAYBOOK.md  # Pre-publish hygiene checklist, SEO, social preview & launch plan
├── evals/                          # 50-case multi-jurisdiction document audit benchmark runner
├── spikes/                         # PDF, qwen2.5:7b schema/compile, and JMH spike harnesses
└── .github/
    ├── workflows/ci.yml            # Unit, PG18 integration, Compose validate, Semgrep, Trivy & CycloneDX SBOM
    └── ISSUE_TEMPLATE/             # Structured bug report, feature request, and Discussions/security links
```

---

## Commercial Docs & Deep Dives

- [`docs/commercial/MARKET_REQUIREMENTS.md`](docs/commercial/MARKET_REQUIREMENTS.md) — Target regulatory tailwinds, ICPs, competitive positioning, and deployment tiers.
- [`docs/commercial/COMMERCIAL_PRODUCT_SCOPE.md`](docs/commercial/COMMERCIAL_PRODUCT_SCOPE.md) — 10 bounded contexts (`BC1`–`BC10`), Jurisdiction & Locale Pack specifications, and non-goals.
- [`docs/commercial/ENTERPRISE_ARCHITECTURE_BLUEPRINT.md`](docs/commercial/ENTERPRISE_ARCHITECTURE_BLUEPRINT.md) — ADRs 001–008, gap traceability matrix (`GAP-01`–`GAP-18`), and target SLAs.
- [`docs/commercial/EXECUTION_ROADMAP_AND_PITCH.md`](docs/commercial/EXECUTION_ROADMAP_AND_PITCH.md) — Phased roadmap (Phases 0–3), team topology, and ROI model.
- [`docs/GITHUB_VISIBILITY_PLAYBOOK.md`](docs/GITHUB_VISIBILITY_PLAYBOOK.md) — Pre-publish hygiene audit, GitHub metadata/topics, messaging rules, and launch checklist.

---

## Security, Limitations & Non-Goals

- **Auth Modes (`dev` vs. `oidc`)**: `docker-compose.yml` defaults to `KFS_AUTH_MODE=dev` and `KFS_VAULT_ALLOW_DEV_FALLBACK=true` with placeholder tokens for local evaluation. Production deployments **must** switch to `oidc`, disable dev vault fallback, inject KMS-backed KEKs/secrets, and follow [`SECURITY.md`](SECURITY.md).
- **Air-Gap Enforcement**: Setting `COMPLIANCE_LLM_MODE=AIRGAPPED` with `COMPLIANCE_ALLOW_BYOK_OVERRIDE=false` rejects cloud BYOK dispatch and binds internal services to `airgap_net` (`internal: true`). Note that `ollama/ollama:latest` in Compose still carries a `# TODO` to pin an explicit version/digest for regulated air-gap deployments.
- **No External Certifications Claimed**: SOC 2 Type I/II, ISO/IEC 27001:2022, and CERT-In empanelled VAPT are **planned Phase 2–3 milestones** and have not been completed.
- **CI Supply-Chain Hardening Note**: Third-party GitHub Actions and `semgrep` install in `.github/workflows/ci.yml` contain `# TODO` comments for exact SHA/version pinning.
- **Not Legal Advice**: Code-as-Auditor is engineering compliance-verification infrastructure, not legal counsel. Every regulatory rule pack, statutory interpretation, and production activation requires review by qualified compliance/legal officers.
- **Vulnerability Reporting**: See [`SECURITY.md`](SECURITY.md).

---

## Contributing & License

- **Contributing**: See [`CONTRIBUTING.md`](CONTRIBUTING.md) for local setup, `Makefile` targets, commit style, rule-pack/math-kernel invariants (`BigDecimal` only, fail-closed `INDETERMINATE`), and good-first-issue areas.
- **License**: Code-as-Auditor uses an open-core split license (see [`LICENSE`](LICENSE) for the exact component index):
  - Core engine, AST/math kernels, `tessera-anchor`, offline `kfs-verify` CLI, web workbench, and starter rule packs (`services/`, `apps/`, `rule-packs/central/`, `rule-packs/states/`): dual-licensed under **Apache-2.0** ([`LICENSE-APACHE`](LICENSE-APACHE)) or **MIT** ([`LICENSE-MIT`](LICENSE-MIT)), at your option.
  - Commercial jurisdiction pack catalog, commercial planning docs, and future enterprise modules (`rule-packs/catalog/`, `docs/commercial/`, `enterprise/`): licensed under **BSL-1.1** ([`LICENSE-BSL`](LICENSE-BSL)), converting to Apache-2.0 on **2030-12-27**.
