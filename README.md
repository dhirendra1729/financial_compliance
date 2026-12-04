# Code-as-Auditor: Generic Multi-Jurisdiction Compliance Platform

A deterministic, air-gapped compliance verification platform for Indian regulated enterprises (**Central**: RBI Master Directions 2025 KFS / Digital Lending; **State**: Maharashtra Money-Lending Act `MH_MLA_2014`, Shops & Establishments `MH_SHOPS_2017`), engineered to run sequentially within **16 GB laptop RAM** (using **Ollama `qwen2.5:7b`**) or in full Docker Compose mode.

---

## Key Architectural Principles

1. **Zero-Redeploy Rules-as-Data (`RuleNode` AST)**:
   - Regulations compile into a closed, non-Turing-complete JSON AST (`ALL_OF`, `ANY_OF`, `NOT`, `EXCEPTION_GUARD`, `PRESENT`, `DECIMAL_CMP`, `IN_SET`, `DATE_WITHIN_DAYS`, `APR_IRR_CHECK`, `SET_DIFF_EMPTY`, sandboxed `CEL_LEAF`).
   - Strict Jackson 3 `@JsonSubTypes` + `FAIL_ON_UNKNOWN_PROPERTIES` prevents polymorphic/SpEL RCE (`TEST-107`), all currency/IRR calculations use `BigDecimal`, and missing facts propagate explicitly as `INDETERMINATE` + `missing_fields[]`.
   - PostgreSQL `LISTEN`/`NOTIFY` invalidates the Caffeine AST cache immediately on rule approval (`0` JVM restarts).
2. **Bitemporal Storage & Fail-Closed Human Gate**:
   - PostgreSQL `18` (`pgvector/pgvector:pg18`) enforces `valid_period DATERANGE` with `EXCLUDE USING gist` preventing overlapping `ACTIVE` periods (`V1`), append-only WORM audit triggers (`V3`), and Row-Level Security RAG (`V4`).
   - Compiled rules ALWAYS enter `REVIEW_PENDING` with 5 accuracy metrics and cannot activate without human sign-off.
3. **Pre-Flattening IPI Hardening & Span Verification**:
   - `pypdfium2` inspects decoded PDF character fill colors (`white_or_transparent_text`), font sizes (`< 2.5pt`), invisible render modes (`Tr 3`), off-page text, and `/JavaScript` / `/OpenAction` tokens before text extraction.
   - Untrusted text is wrapped with per-call randomized spotlighting/datamarking; LLM extractions require exact `verbatim_quote` substring verification or fail closed to `INDETERMINATE`.
4. **16 GB Laptop Sequential Profile (`COMPLIANCE_DEV_PROFILE=LAPTOP_16GB`)**:
   - Docling PDF parsing executes inside `ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1)` so PyTorch/OCR allocations exit cleanly before Ollama (`qwen2.5:7b`, `OLLAMA_KEEP_ALIVE=0`, `num_ctx=8192`) loads, gated behind `asyncio.Semaphore(1)`.

---

## Repository Structure

```text
├── docker-compose.yml               # pgvector/pgvector:pg18 + FastAPI python-llm + Spring Core + Ollama airgap profile
├── Makefile                         # Unified dev, test, spike, and benchmark commands
├── rule-packs/
│   ├── central/rbi_kfs_2025.yaml    # RBI KFS Rules 01-05 (Nov 2025 Master Directions)
│   └── states/
│       ├── mh_mla_2014.yaml         # Maharashtra Money-Lending Act (RBI_NBFC exemption + 18% cap)
│       └── mh_shops_2017.yaml       # Maharashtra Shops & Establishments Act
├── services/
│   ├── spring-core/                 # Java 25/27 + Spring Boot 4.2.0 RuleNode engine, Flyway V1-V4, REST APIs
│   └── python-llm/                  # Python 3.14 FastAPI ingestion, IPI scanner, IRAC compiler & span extractor
├── spikes/                          # Annex PDF eval, OpenJDK 27 JMH throughput, qwen2.5:7b schema/compile spikes
├── evals/                           # 50-case Multi-Jurisdiction Document Audit benchmark (TEST-108)
└── docs/benchmarks/                 # Empirical latency, accuracy, RAM/VRAM & benchmark reports
```

---

## Prerequisites

- **Java**: OpenJDK `25+` (verified on OpenJDK `27`) + Maven `3.9+`
- **Python**: Python `3.14+` virtual environment (`.venv`)
- **Docker**: Docker Engine + Docker Compose v2 (`pgvector/pgvector:pg18`)
- **Local LLM**: Ollama with **`qwen2.5:7b`** pulled locally (`ollama pull qwen2.5:7b`)

---

## Quickstart & Verification Commands

### 1. Create Python Environment (CPU PyTorch + Docling + FastAPI)
```bash
make venv
```

### 2. Run Unit & Security Tests
```bash
make test-java     # Spring Boot + RuleNode unit & RCE/security tests (excludes @Tag("integration"))
make test-python   # FastAPI air-gap, IPI scanner, datamarker, Docling worker, & DeoGen repair tests
```

### 3. Run PostgreSQL 18 Integration Tests (`@Tag("integration")`)
Uses local Docker Compose `postgres` container (no Testcontainers):
```bash
make test-integration
make down
```

### 4. Run Benchmarks & Spikes
```bash
make spike-jmh      # OpenJDK 27 JMH throughput: RuleNode AST (~4.8M ops/s) vs CEL-Java
make spike-compile  # Multi-law IRAC/AST compile accuracy benchmark (qwen2.5:7b + Docling subprocess)
make bench-m2       # 50-case KFS + MH_MLA_2014 + IPI document audit benchmark (TEST-108)
```

---

## Core API Endpoints

- **Ruleset Lifecycle (`spring-core :8080`)**:
  - `POST /api/v1/rules/ingest` — Compile PDF/HTML/text regulation via `python-llm` into `REVIEW_PENDING`
  - `POST /api/v1/rules/packs/load` — Load curated YAML rule packs into `REVIEW_PENDING` (or activate with explicit reviewer sign-off)
  - `GET /api/v1/rules/review-queue` — Inspect pending drafts & 5-metric compile scorecards
  - `POST /api/v1/rules/versions/{versionId}/approve` & `/activate` & `/repeal`
- **Document Audits (`spring-core :8080`)**:
  - `POST /api/v1/audits/documents` — Audit KFS + Loan Agreement packets (paths or text)
  - `POST /api/v1/audits/documents/upload` — Multipart PDF audit upload
  - `GET /api/v1/audits/documents/{auditRunId}` — Fetch persisted audit run & clause traces
- **Customer Mapping & Batch Compliance (`spring-core :8080`)**:
  - `POST /api/v1/customers/mappings` — Register allowlist-validated CSV / JSONata (`JSON_API`) / DB mapping specs
  - `POST /api/v1/customers/mappings/{companyId}/ingest-csv` & `/ingest-csv-file` & `/ingest-json` — Stream `FastCSV` / bounded `dashjoin/jsonata-java`, normalize Indian dates & `BigDecimal` INR, and quarantine schema drift
  - `POST /api/v1/audits/batches/{batchId}/run` — Execute Keyset-paginated (`0` `OFFSET`) Virtual-Thread batch across multi-state rules & persist via PG `CopyManager`
  - `GET /api/v1/audits/batches/{batchId}` & `/export.csv` — Batch summary & `CWE-1236`-safe CSV export
- **Internal Ingestion/Extraction (`python-llm :8000`, `X-Internal-Service-Token`)**:
  - `POST /v1/internal/ingest-regulation`
  - `POST /v1/internal/audit-extract`
  - `GET /v1/health`

