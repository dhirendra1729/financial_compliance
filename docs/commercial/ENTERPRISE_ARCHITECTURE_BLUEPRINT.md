# Enterprise Architecture Blueprint: Code-as-Auditor

**Document Status:** Final (Wave 4 Architecture Blueprint & ADRs)  
**Target Platform:** Code-as-Auditor — Deterministic, Proof-Carrying RegTech Compliance Platform  
**Strategic Architecture:** *Global Core, Local Jurisdiction Packs — India-First Depth, Global-Ready Engine*  
**Grounded In:** [MARKET_REQUIREMENTS.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/docs/commercial/MARKET_REQUIREMENTS.md), [COMMERCIAL_PRODUCT_SCOPE.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/docs/commercial/COMMERCIAL_PRODUCT_SCOPE.md), and [wave2_codebase_gap_audit.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/.orchestrator/wave2_codebase_gap_audit.md)  
**Date:** December 2026  

---

## Executive Summary & Architectural Baseline

Code-as-Auditor's existing repository already implements rare, verified deterministic compliance primitives across `services/spring-core` (Java 25 sealed `RuleNode` AST + sandboxed CEL leaf + PostgreSQL bitemporal GiST exclusion + Keyset/`CopyManager` batch engine proven at 32,771 verdicts/sec in 81 MiB heap), `services/python-llm` (pre-flattening `pypdfium2` PDF Indirect Prompt Injection scanner + disposable Docling subprocess + verbatim span grounding + Z3 SMT/MaxSMT verification + OWASP SSRF Case-2 IP-pinning guard), and `services/tessera-anchor` (RFC 8785 JCS canonicalization + Go `transparency-dev/tessera` C2SP Merkle inclusion proofs).

This blueprint maps all **18 verified codebase gaps (`GAP-01`–`GAP-18`)** across the **10 commercial bounded contexts (`BC1`–`BC10`)** and existing Flyway migrations **`V1`–`V10`** (note: `V10__llm_settings_vault.sql` already exists in the repository; the commercial schema roadmap therefore continues seamlessly from **`V11`–`V17`** while remediating `V10`'s global singleton constraint) into a multi-tenant SaaS, Dedicated Residency, Customer VPC, and Sovereign Air-Gap enterprise architecture ready for SOC 2 Type II, ISO/IEC 27001:2022, CERT-In, RBI IT Governance, and EU DORA / AI Act procurement.

---

## 1. Target System Architecture

### 1.1 Control Plane & Region-Pinned Data Plane Topology

```mermaid
flowchart TB
    subgraph EDGE["Edge, Identity & Client Perimeter"]
        UI["Enterprise Web Console (React / WCAG 2.2 AA)"]
        SDK["LOS / LMS / Payment Switch SDKs & CI PR Gate"]
        CLEAN["External Regulator Clean Room & kfs-verify CLI"]
        IDP["Enterprise IdP (OIDC / SAML 2.0 / SCIM via WorkOS or Keycloak)"]
        GW["API Gateway / Envoy (TLS 1.3, mTLS, Rate Limit, WAF, IP Allowlist)"]
    end

    subgraph CP["Global / Regional Control Plane"]
        BC1_CP["BC1: Org, Workspace & BaaS Program Provisioner"]
        BC2_CP["BC2: Regulatory Horizon Feed Ingestor (Disabled in Air-Gap)"]
        BC3_CP["BC3: Signed Jurisdiction & Locale Pack Registry (Ed25519)"]
        BC10_CP["BC10: Subscriptions, Pack Entitlements & Metering Ledger"]
    end

    subgraph DP["Region-Pinned Data Plane (ap-south-1 / eu-central-1 / us-east-1 / me-central-1)"]
        subgraph CORE["Spring Core Verification Cluster (Java 25 / Virtual Threads / Non-Root)"]
            SEC["Spring Security JWT + mTLS Filter -> TenantContext + SET LOCAL"]
            GATE["BC4: Pre-Disbursal Gate (<50ms Core) + Caffeine (ws, date) Cache + BigDecimal Kernels"]
            STUDIO["BC3/BC7: Rule Studio, 4-Eyes Maker-Checker, Case & Waiver Engine"]
            BATCH["BC6: Streaming CSV/Parquet Ingest + Keyset CopyManager + Change-Diff"]
            VAULT_SVC["BC8: Privacy Vault Service (KMS Envelope + Server-Clock Retention)"]
            QA_SVC["BC10: Bitemporal Multilingual Hybrid RAG Orchestrator"]
        end

        subgraph ASYNC["Durable Async Execution Bus"]
            QUEUE["PGMQ / SKIP LOCKED Job Queue & Temporal Orchestrator"]
            OUTBOX["BC9: Transactional Audit & Webhook Outbox Worker"]
        end

        subgraph PY["Decoupled Python AI & Formal Verification Pools (Non-Root / mTLS)"]
            DOC_POOL["BC5: Docling OCR + Pre-Flatten IPI Pool (Sliding-Window Chunks)"]
            Z3_POOL["BC3/BC7: Isolated Z3 SMT & MaxSMT CPU Worker Pool"]
            LOCAL_LLM["Local GPU / vLLM Pool (VRAM Semaphore - Air-Gap & Sovereign)"]
            CLOUD_LLM["Cloud BYOK / Bedrock / Azure Pool (Bounded Async - Hard-Blocked in Air-Gap)"]
        end

        subgraph STORE["Regional Persistence, Cryptography & WORM Anchoring"]
            PG["PostgreSQL 18 HA (Primary + Sync Standby, pgvector >= 0.8, Universal FORCE RLS, NOBYPASSRLS)"]
            OBJ["Regional Object Store (S3 / GCS / MinIO SSE-KMS + Object Lock WORM)"]
            KMS["Regional Cloud KMS / HSM (BYOK / HYOK DEKs, HMAC Keys, Ed25519 Signer)"]
            TESSERA["BC9: Authenticated tessera-anchor (Internal mTLS Only, KMS Signer, WORM Tiles)"]
            WITNESS["Optional External C2SP Witness Co-Signers"]
        end
    end

    subgraph OBS["Observability & Statutory Compliance Telemetry"]
        OTEL["OpenTelemetry Collector + Prometheus + Grafana"]
        CERTIN["Immutable 180-Day Regional Log Vault (ap-south-1 WORM) + SIEM"]
        NTP["NPL / NIC NTP Clock-Drift Telemetry"]
    end

    UI --> GW
    SDK --> GW
    CLEAN --> GW
    GW <--> IDP
    GW --> BC1_CP
    GW --> BC10_CP
    GW --> SEC

    BC2_CP -->|"Staged DRAFT Diffs"| BC3_CP
    BC3_CP -->|"Signed Packs"| STUDIO
    BC1_CP -->|"Workspace & BaaS Grants"| PG
    BC10_CP -->|"Entitlements & Quotas"| GW

    SEC --> GATE
    SEC --> STUDIO
    SEC --> BATCH
    SEC --> VAULT_SVC
    SEC --> QA_SVC

    GATE -->|"Zero-PII Outbox"| OUTBOX
    GATE -->|"Vault Tokenize"| VAULT_SVC
    STUDIO -->|"Async Z3 & Compile"| QUEUE
    BATCH -->|"Async Batch & Diff"| QUEUE
    BATCH -->|"Stream Objects"| OBJ
    VAULT_SVC <--> KMS
    VAULT_SVC --> PG
    GATE --> PG
    STUDIO --> PG
    BATCH --> PG
    QA_SVC --> PG

    QUEUE --> DOC_POOL
    QUEUE --> Z3_POOL
    DOC_POOL -->|"Read Encrypted PDF"| OBJ
    DOC_POOL --> LOCAL_LLM
    DOC_POOL --> CLOUD_LLM
    QA_SVC --> LOCAL_LLM
    QA_SVC --> CLOUD_LLM

    OUTBOX -->|"mTLS Batch Append"| TESSERA
    OUTBOX -->|"Signed Webhooks"| SDK
    TESSERA <--> KMS
    TESSERA -->|"WORM Merkle Tiles"| OBJ
    TESSERA -.->|"Co-Sign Checkpoint"| WITNESS

    CORE --> OTEL
    PY --> OTEL
    TESSERA --> OTEL
    OTEL --> CERTIN
    NTP --> CERTIN
```

### 1.2 Core Architectural Separation & Zero-PII Trust Boundaries

| Boundary | Enforcement Mechanism | Invariant Preserved |
|---|---|---|
| **Control Plane vs. Data Plane** | Control Plane stores Organization metadata, subscription entitlements, signed public Jurisdiction Packs, and metered usage aggregates—**never** customer loan payloads, documents, or PII. All borrower/merchant evidence remains pinned to the customer's chosen Data Plane region (`ap-south-1`, `eu-central-1`, `us-east-1`, `me-central-1`, or Customer VPC). | Satisfies RBI data localization, DPDP Act cross-border rules, GDPR Chapter V, and SAMA/CBUAE regional residency. |
| **Zero-PII Verification Boundary (`BC8` ACL)** | Raw PII fields declared by `FactSchema.pii_field_paths[]` are intercepted at ingress (`BC4`/`BC5`/`BC6`), encrypted with a per-record DEK wrapped by regional Cloud KMS (`BC8`), and replaced with `(vault_token, subject_pseudonym)` before reaching AST evaluation, batch tables, quarantine, or `BC9` Audit Chains. | Crypto-shredding a subject's DEK satisfies DPDP §12 / GDPR Art. 17 while preserving 100% mathematical validity of historical JCS + Tessera Merkle proofs. |
| **Synchronous Decision Plane vs. Asynchronous Heavy Plane** | `BC4` Pre-Disbursal Gate executes strictly in-JVM on Caffeine-cached ASTs + `BigDecimal` math kernels with **zero LLM calls and zero synchronous Tessera network waits**. Docling OCR, LLM extraction/compilation, Z3 proofs, batch audits, Change-Diffs, and Tessera anchoring execute asynchronously via `PGMQ`/Temporal + transactional outboxes. | Guarantees `<50 ms` engine core / `<150 ms` p99 API SLA and eliminates head-of-line blocking and 120s HTTP timeouts. |
| **Sovereign Air-Gap Hard Boundary** | In `SOVEREIGN_AIRGAP` mode, `BC2` live internet scrapers, `CLOUD_LLM` egress dispatchers, and external telemetry sinks are disabled at process boot, Kubernetes `NetworkPolicy` drops all non-RFC1918 egress, and `python-llm` hard-rejects any `BYOK_API` header with HTTP `403`. | Eliminates covert data exfiltration (`GAP-06`) and satisfies Tier-1 Bank / defense-grade InfoSec sign-off. |

---

## 2. Complete Remediation Matrix for All 18 Codebase Gaps (`GAP-01`–`GAP-18`)

### 2.1 Gap-to-Architecture Traceability Matrix

| Gap ID | Sev | Bounded Contexts | Current Verified Files / Symbols / Migrations | Target Architectural Remediation | Migration / Infra Artifact | Verification Gate |
|---|---|---|---|---|---|---|
| **GAP-01** | `P0` | `BC1` | `services/spring-core/pom.xml`, `com.kfs.api.*`, `LlmSettingsController`, `apps/web-dashboard/src/lib/api.ts` | Add `spring-boot-starter-security` + `spring-boot-starter-oauth2-resource-server`; integrate OIDC/SAML 2.0/SCIM (`ADR-002`); add hashed tenant-scoped API key filter + mTLS identity extraction; enforce method-level RBAC (`@PreAuthorize`) across all controllers; wire bearer/PKCE auth in React `api.ts`. | `V11`, `SecurityConfig.java`, `TenantApiKeyFilter.java` | Integration suite asserting HTTP `401` on unauthenticated calls and HTTP `403` on cross-role escalation across 100% of endpoints. |
| **GAP-02** | `P0` | `BC1`, `BC3`, `BC5`, `BC6`, `BC8`, `BC9`, `BC10` | `V1`–`V10`, `application.yml:9` (`kfs_admin`), `RuleCacheService.java:29` | Provision non-superuser `kfs_app_user` (`NOLOGIN NOBYPASSRLS`) + Hikari connection role switching; add `org_id`/`workspace_id` + `FORCE ROW LEVEL SECURITY` to all 14 unprotected tables; refactor `settings.llm_runtime_state` & `settings.llm_api_keys` from `CHECK (id = 1)` to per-workspace rows; key `RuleCacheService` by `(workspaceId, effectiveDate)`. | `V11`, `V12`, `TenantContext.java`, `RlsTransactionInterceptor.java` | Cross-tenant IDOR test matrix proving Tenant B receives zero rows / `404` for Tenant A documents, batches, verdicts, audit chains, vault tokens, and LLM keys. |
| **GAP-03** | `P0` | `BC1`, `BC10` | `AssistantController.java:26-88`, `KnowledgeBaseRepository.java:163-254`, `V4:32-43`, `EmployeeQaView.tsx:100-101` | Delete caller-supplied `tenantId` and `role` request parameters; populate `app.workspace_id` and `app.principal_roles` strictly from verified JWT `SecurityContext`; move `role_acl` enforcement directly into PostgreSQL `FORCE RLS` policy on `rag.knowledge_chunks` (removing `"role":"ADMIN"` bypass and fixing `listVisibleChunks()`). | `V12`, `AssistantController.java`, `KnowledgeBaseRepository.java` | SQL + API tests verifying that forging JSON `tenantId`/`role` has zero effect and restricted `COMPANY_POLICY` chunks never leak to unauthorized roles. |
| **GAP-04** | `P0` | `BC1`, `BC3` | `RuleLifecycleController.java:29-118`, `RuleLifecycleService.java:224-280`, `RulePackLoaderService.java:111-114`, `RuleRepository.java:164-185`, `App.tsx:161-168` | Bind `created_by`, `approved_by`, `activated_by`, and `repealed_by` strictly from verified JWT `sub`; enforce DB constraint `CHECK (approved_by IS DISTINCT FROM created_by)` + distinct `LEGAL_APPROVER` role; remove single-call `activateWithApproval=true` bypass; preserve immutable transition history in `compliance.rule_state_transitions`. | `V13`, `RuleLifecycleService.java` | Unit + DB constraint tests proving same principal cannot self-approve or overwrite prior `approved_by` metadata. |
| **GAP-05** | `P0` | `BC8` | `CustomerIdentityVaultService.java:136-233`, `PrivacyVaultController.java:69-81`, `LlmSettingsVaultService.java:140-163`, `docker-compose.yml:96-98` | Remove unconditional static dev KEK fallback; fail Spring Boot startup if KMS/HSM KEK is absent outside explicit `local-test` profile; add Cloud KMS/HSM envelope encryption (`kek_version`, `kms_key_uri`, GCM AAD `orgId\|workspaceId\|vaultToken\|kekVer`); restrict `GET /vault/{token}` to `DPO_BREAK_GLASS` + MFA + synchronous `BC9` audit event; replace caller `asOfDate` with NTP-verified server `Clock.systemUTC()`. | `V14`, `KmsKeyProvider.java`, `CustomerIdentityVaultService.java` | Startup fail-closed test without KMS; retention test proving `{"asOfDate":"2099-01-01"}` is rejected/ignored while statutory hold is active; AAD tamper test. |
| **GAP-06** | `P0` | `BC5`, `BC10` | `services/python-llm/app/main.py:116-143`, `docker-compose.yml:70-72`, `PythonLlmClientConfig.java:57-61`, `config.py:66` | Enforce hard Air-Gap check inside `resolve_dispatch_context()`: return HTTP `403 AIRGAP_EGRESS_FORBIDDEN` if `COMPLIANCE_LLM_MODE=AIRGAPPED` and any cloud/BYOK header is sent; separate Docker/K8s air-gap manifest using `internal: true` network only; enable service-to-service mTLS; replace `!=` with `hmac.compare_digest` and fail-closed non-default service secret across all profiles. | `main.py`, `config.py`, `helm/values-airgap.yaml`, `NetworkPolicy` | Automated security test sending BYOK headers to `AIRGAPPED` container and verifying `403` + zero outbound DNS/TCP egress. |
| **GAP-07** | `P0` | `BC3`, `BC5` | `RulePackLoaderService.java:138-140`, `subprocess_docling.py:119-149`, `main.py:293-303` | Eliminate `yamlPath` and `file_path` client parameters from all HTTP/RPC APIs; load packs strictly from Ed25519-verified DB/object registry (or realpath-jailed read-only classpath bundle); enforce SnakeYAML `SafeConstructor(new LoaderOptions())` with alias/code-point limits; stream documents via tenant-scoped object-store keys. | `RulePackLoaderService.java`, `subprocess_docling.py`, `main.py` | Path-traversal regression tests (`/etc/passwd`, `../`, symlinks) and YAML billion-laughs bomb test returning HTTP `400`. |
| **GAP-08** | `P0` | `BC9` | `services/tessera-anchor/anchor/log.go:93-338`, `TesseraClient.java:77-95`, `V8__rag_and_tessera.sql`, `docker-compose.yml:116` | Remove public host port `8090`; require mTLS + scoped service auth on `POST /v1/entries`; replace local plaintext `tessera_signer.key` with Cloud KMS / PKCS#11 HSM Ed25519 signer; migrate POSIX storage to S3/GCS/MinIO Object Lock WORM backend (`ADR-005`); add WORM `forbid_mutation` trigger on `audit.tessera_anchors`; configure HTTP timeouts on `TesseraClient`; add transactional outbox batcher for automatic continuous anchoring (<=5s SLA). | `V12`, `V15`, `tessera-anchor/anchor/kms_signer.go`, `TesseraOutboxWorker.java` | Unauthenticated write rejection test; `UPDATE`/`DELETE` failure test on `tessera_anchors`; continuous anchoring E2E latency test + offline C2SP proof verification. |
| **GAP-09** | `P0` | `BC5` | `DocumentAuditController.java:65-92`, `docker-compose.yml:40-105`, `DocumentAuditView.tsx` | Replace `/tmp` local path sharing with streaming upload from `spring-core` to tenant-scoped encrypted Object Storage (`s3://bucket/{workspaceId}/docs/{uuid}`), passing signed object key + `SHA-256` to `python-llm` via async job payload; wire multipart PDF packet upload and span highlighter in `DocumentAuditView.tsx`. | `V15`, `ObjectStorageService.java`, `DocumentAuditController.java` | Multi-container Docker/K8s integration test uploading real PDFs with zero shared `/tmp` volume and verifying IPI scan + span verification. |
| **GAP-10** | `P0` | `BC6`, `BC8` | `MappingService.java:159-165`, `V5:19-26`, `application.yml:34` | Stop writing plaintext `rawRow.toString()` to `customers.mapping_quarantine_rows`; persist only `(batch_id, row_index, column_name, error_code, encrypted_vault_ref, expires_at)` with automated 30-day TTL purge; source `kfs.batch.pseudonym-secret` exclusively from KMS/Secrets Manager (fail closed if default). | `V14`, `MappingService.java` | Data-leakage test asserting zero raw PAN/email/phone strings appear in `customers.mapping_quarantine_rows` or logs after malformed CSV ingest. |
| **GAP-11** | `P0` | `BC4`, `BC5`, `BC6`, `BC3` | `main.py:37,242-481`, `PythonLlmClientConfig.java:24-32`, `BatchAuditController.java:35-38`, `BatchComplianceRunner.java:179-214`, `CustomerMappingController.java:79`, `ChangeDiffService.java:126-206`, `AuditLedgerService.java:106-133` | Replace global `INFERENCE_SEMAPHORE(1)` with dual pools (local VRAM pool vs. bounded async cloud pool); move Z3 solves to dedicated process pool off FastAPI event loop; dispatch compile, document audit, batch run, and Change-Diff to async `PGMQ`/Temporal workers returning HTTP `202 Accepted` + polling/webhook; stream CSV ingest via `InputStream`, CSV export via `StreamingResponseBody`, Change-Diff in chunked keyset pages, and audit chain verification via JDBC cursor. | `V15`, `AsyncJobDispatcher.java`, `python-llm/app/workers/` | Load test: concurrent multi-page compile + Employee Q&A + 100K-row CSV streaming export under `-Xmx512m` with zero OOM and zero 504 timeouts. |
| **GAP-12** | `P0` | Cross-Cutting | Missing `.github/`, missing Helm/Terraform, 3 root `Dockerfile`s, `application.yml:20`, `SystemHealthController.java:36-46`, `ApiExceptionHandler.java:109-116`, `CorsConfig.java` | Create GitHub Actions CI/CD (unit/integration tests, Semgrep SAST, Trivy container scan, CycloneDX SBOM, Cosign image signing); rebuild all 3 Dockerfiles with pinned SHA digests + non-root UIDs + read-only rootfs; ship Helm/Terraform VPC modules; expose `/actuator/prometheus` internally + OpenTelemetry + 180-day WORM log sink + NPL/NIC NTP monitor; add Bucket4j/Envoy rate limits + payload size caps; scrub raw exception strings + lock CORS to tenant allowlist. | `.github/workflows/`, `deploy/helm/`, `deploy/terraform/`, `ApiExceptionHandler.java` | CI pipeline gate enforcing 0 critical CVEs, signed SBOMs, non-root container checks, and error-response sanitization tests. |
| **GAP-13** | `P1` | `BC3`, `BC4`, `BC5`, `BC6` | `CanonicalCustomerSchema.java:24-90`, `span_extractor.py:28-87`, `IndianDataNormalizer.java:38-115`, `RuleEvaluator.java:317`, `rbi_kfs_2025.yaml:24` | Replace hardcoded 27-field Java schema & 23-field Python Pydantic extractor with DB-stored Jurisdiction Pack `FactSchema` (JSON Schema Draft 2020-12) dynamically compiled at runtime; generalize `IndianDataNormalizer` into pluggable `LocalePackNormalizer` (ISO 4217 currencies, US/EU/IN/Hijri dates, decimal commas/Arabic-Indic numerals); expand `EvaluationContext` to 6-dimensional global tuple (`country`, `subdivision`, `regulator`, `entityTier`, `productCategory`, `currency`). | `V13`, `DynamicFactValidator.java`, `LocaleNormalizerRegistry.java`, `dynamic_extractor.py` | Golden-fixture test running `IN-RBI-DL-KFS-2025`, `US-CFPB-BAAS`, and `EU-DORA-AIACT-CCD2` packs through identical engine binaries with zero code changes. |
| **GAP-14** | `P1` | `BC3`, `BC4` | `AprCalculator.java:39-63`, `RuleNode.java:78-87` | Eliminate IEEE-754 `double` in IRR loops; implement `MathKernelRegistry` using exact `BigDecimal` Newton-Raphson/bisection with `MathContext(34, HALF_EVEN)` supporting `RBI_NOMINAL_IRR`, `US_REG_Z_ACTUARIAL` (Appendix J irregular periods & 1/8%–1/4% tolerance), `EU_CCD_EFFECTIVE_APR` `(1+r)^12 - 1`, `UK_CONC_APR`, and `SHARIA_PROFIT_RATE`, plus explicit day-count conventions (`ACT/365`, `ACT/360`, `30/360`). | `com.kfs.engine.math.*`, `RuleNode.java` (`MATH_KERNEL_CHECK`) | Regulatory test vectors validated against official RBI KFS Annex B, CFPB Reg Z Appendix J, and EU CCD Annex I published examples to 6 decimal places. |
| **GAP-15** | `P1` | `BC5`, `BC10` | `datamarker.py:16`, `DeterministicTextEmbedder.java:20`, `qa_synthesizer.py:14,239`, `V4:18` | Replace 12,000-char truncation with section-aware sliding-window datamarked chunking + cross-chunk fact reconciliation; support pluggable multilingual embeddings (`bge-m3` locally / regional BYOK embeddings) + language-aware FTS; replace hardcoded Indian `_RULE_TOKEN_PATTERN` with dynamic lookup against workspace active `rule_id`s; delete `allow_uncited_followup` bypass so every Q&A turn enforces full citation grounding. | `V17`, `chunked_extractor.py`, `MultilingualEmbedder.java`, `qa_synthesizer.py` | 40-page loan agreement extraction test (verifying clause extraction on page 38); Hindi/Arabic/German RAG retrieval benchmark; turn-3 uncited-claim refusal test. |
| **GAP-16** | `P1` | `BC3`, `BC7` | `z3_verifier.py:154-190,320-355` | Encode linear/piecewise APR fee-cap bounds and ISO-date-to-epoch-day integer conversion in `_AstZ3Compiler`; support bounded `SET_DIFF_EMPTY` finite-domain encodings; return explicit `solverCoverage: EXACT | OVER_APPROXIMATED` and `approximatedOperators[]` metadata in every Z3 verification and MaxSMT remediation payload. | `z3_verifier.py`, `Z3VerificationReport.java` | Formal verification test suite proving APR-vs-fee contradiction detection and valid ISO-date MaxSMT remediation output. |
| **GAP-17** | `P1` | `BC1`, `BC2`, `BC3`, `BC4`, `BC6`, `BC7`, `BC9`, `BC10` | Missing commercial modules across `spring-core`, `python-llm`, `web-dashboard` | Build Signed Jurisdiction Pack Registry (`BC3`), Exception Case & Dual-Control Waiver Engine with SLAs (`BC7`), Regulatory Horizon Feed Ingestor (`BC2`), Enterprise Connectors & Signed Outbound Webhooks (`BC4`/`BC6`), `kfs-verify` Offline `.kfsproof` Bundle & CLI (`BC9`), BaaS Parent-Child Sponsor Console (`BC1`), and Usage Metering / Entitlement Ledger (`BC10`). | `V13`, `V15`, `V16`, `V17`, `cli/kfs-verify` | End-to-end acceptance tests for each commercial module mapped to Phase 1 & Phase 2 milestones. |
| **GAP-18** | `P2` | `BC3`, `BC6`, `BC9`, `BC10` | `RuleLifecycleController.java:121-133`, `compile_accuracy_baseline.md`, `App.tsx` | Ship GitHub Action / GitLab CI Compliance-as-Code PR gate; build 1M-loan counterfactual draft-circular simulator over Keyset worker shards; launch time-boxed read-only Regulator Clean Room Portal; implement Z3 Cross-Regulator Equivalence graph; position signed lawyer-reviewed packs as primary truth while upgrading drafting tier to 32B+/frontier BYOK models. | `V17`, `cli/kfs-ci-gate`, `CleanRoomController.java` | 1M-row counterfactual benchmark (<60s); offline Clean Room read-only isolation audit; cross-regime equivalence proof tests. |

---

### 2.2 Flyway Schema Evolution Roadmap (`V11`–`V17`, Extending Existing `V1`–`V10`)

The current repository contains Flyway migrations `V1` through `V10` (`V10__llm_settings_vault.sql` introduced `settings.llm_runtime_state` and `settings.llm_api_keys`). Rather than rewriting applied history, all commercial schema evolution appends cleanly from `V11` through `V17`:

| Migration | Bounded Contexts | Key DDL Changes & Invariants |
|---|---|---|
| **`V11__org_workspace_baas_hierarchy.sql`** | `BC1` | Creates `tenancy.organizations` (`org_id`, `residency_region`, `deployment_mode`, `kms_key_ref`), `tenancy.workspaces` (`workspace_id`, `org_id`, `parent_workspace_id` for BaaS Sponsor -> Program), `tenancy.principals`, `tenancy.api_keys` (SHA-256 hash + prefix + scopes), and `tenancy.examiner_grants` (`expires_at` mandatory). Provisions `kfs_app_user` (`NOLOGIN NOBYPASSRLS`) and grants least-privilege DML across all schemas. |
| **`V12__universal_force_rls_and_tenant_settings.sql`** | `BC1`, `BC3`, `BC5`, `BC6`, `BC8`, `BC9`, `BC10` | Adds `org_id` + `workspace_id` (`NOT NULL`) and `ENABLE / FORCE ROW LEVEL SECURITY` to all 14 previously unprotected tables (`compliance.*`, `cases.*`, `customers.*`, `audit.*`, `privacy.*`, `settings.*`). Upgrades `rag.knowledge_chunks` RLS policy to enforce `role_acl` directly inside PostgreSQL using `string_to_array(current_setting('app.principal_roles', true), ',')`. Drops `CHECK (id = 1)` from `V10`'s `settings.llm_runtime_state` and keys both `settings` tables by `workspace_id`. Attaches WORM `forbid_mutation` triggers to `audit.tessera_anchors`. |
| **`V13__maker_checker_and_pack_registry.sql`** | `BC3` | Adds immutable `created_by`, `approved_by`, `activated_by`, `repealed_by` UUIDs to `compliance.rule_versions` with `CHECK (approved_by IS DISTINCT FROM created_by)` and `compliance.rule_state_transitions` append-only table. Replaces V1 GiST exclusion constraint with `EXCLUDE USING gist (workspace_id WITH =, rule_id WITH =, valid_period WITH &&) WHERE (status = 'ACTIVE')`. Creates `packs.jurisdiction_packs` (Ed25519 signature), `packs.fact_schemas` (JSON Schema 2020-12), `packs.locale_packs`, and `packs.crosswalk_edges`. |
| **`V14__kms_privacy_vault_and_quarantine_hardening.sql`** | `BC8`, `BC6` | Alters `privacy.customer_identity_vault` to add `kek_version`, `kms_key_uri`, `residency_region`, `aad_version`, and `erasure_state` (`ACTIVE`, `RETENTION_LOCKED`, `CRYPTO_SHREDDED`). Creates `privacy.retention_holds` (`retain_until_utc`, `litigation_hold_flag`) and `privacy.erasure_requests`. Replaces plaintext `raw_line` in `customers.mapping_quarantine_rows` with `encrypted_vault_ref`, `error_code`, and `expires_at` TTL index. |
| **`V15__async_jobs_outbox_and_gate_idempotency.sql`** | `BC4`, `BC5`, `BC6`, `BC9` | Creates `ops.async_jobs` (durable queue with `FOR UPDATE SKIP LOCKED`, retry backoff, dead-letter state), `audit.tessera_outbox` (continuous C2SP anchoring), `decisions.gate_decisions` (`UNIQUE (workspace_id, idempotency_key)` + `evaluation_context` JSONB + `math_trace` JSONB), `connectors.data_connectors`, and `webhooks.subscriptions` + `webhooks.deliveries`. |
| **`V16__cases_waivers_and_horizon_feeds.sql`** | `BC2`, `BC7` | Creates `cases.exception_cases` (deduplication key, severity, `sla_due_at`, `z3_remediation_json`, external ticket refs), `cases.waiver_requests` (`CHECK (expires_at > created_at)`, compensating control text) + `cases.waiver_approvals` (distinct approver quorum), and `horizon.feed_sources`, `horizon.regulatory_instruments` (`raw_artifact_sha256`), and `horizon.impact_alerts`. |
| **`V17__metering_entitlements_and_clean_room.sql`** | `BC9`, `BC10` | Creates `billing.subscriptions` (tier, licensed packs, program limits), `billing.usage_meter_events` (append-only partitioned by month), `audit.attestation_bundles` (`.kfsproof` manifest hashes), and `audit.clean_room_sessions`. Upgrades `rag.knowledge_chunks` vector index and `language_code` metadata for multilingual `bge-m3`/BYOK embeddings. |

**PostgreSQL 18 vs. Managed Cloud PG 16/17 Portability Note (Resolving Wave 2 Open Question #1):**
Existing migrations rely on PostgreSQL 18 native `uuidv7()` and `pgvector >= 0.8` (`hnsw.iterative_scan`). Where a target customer cloud region (e.g., AWS RDS `ap-south-1` or `me-central-1` during early GA) offers PG 16/17 prior to PG 18 general availability, `spring-core` generates monotonic RFC 9562 UUIDv7 primary keys in Java (`UuidCreator.getTimeOrderedEpoch()`) rather than relying exclusively on DB `DEFAULT uuidv7()`, while retaining `pgvector >= 0.8` (`hnsw.iterative_scan = 'relaxed_order'`) as a verified deployment precondition in Terraform/Helm pre-flight checks.

---

## 3. Architecture Decision Records (ADRs 001–008)

### ADR-001: Universal PostgreSQL `FORCE RLS` + BaaS Parent-Child Tenant Isolation (`NOBYPASSRLS` + Composite Cache Keys)

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Wave 2 audit (`GAP-02`, `GAP-03`) proved that 14 of 15 database tables lack `tenant_id` and RLS, the application connects as PostgreSQL superuser `kfs_admin` (which silently bypasses RLS), `settings.llm_runtime_state` is a single-row global table (`CHECK (id = 1)`), `RuleCacheService` caches active ASTs solely by `LocalDate`, and `rag.knowledge_chunks` omits `role_acl` inside SQL RLS. Commercial enterprise SaaS and BaaS Sponsor Bank (`Parent Org -> N FinTech Programs`) procurement requires defense-in-depth database isolation so an application bug cannot cause cross-tenant or cross-program data disclosure.
- **Decision:**
  1. Connect all application runtime pools (`spring-core` and worker services) using a dedicated `NOLOGIN NOBYPASSRLS` role (`kfs_app_user`) entered via `SET LOCAL ROLE kfs_app_user` inside a mandatory Spring `TransactionSynchronization` / Hikari aspect, reserving `kfs_migrator` strictly for Flyway startup jobs.
  2. Enable `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` on **100% of tenant-scoped tables** across `compliance`, `cases`, `customers`, `audit`, `privacy`, `settings`, `rag`, `decisions`, `connectors`, `webhooks`, `ops`, and `billing`.
  3. Set transaction-local session variables exclusively from verified JWT/mTLS `SecurityContext`: `app.org_id`, `app.workspace_id`, `app.parent_workspace_id`, and `app.principal_roles`.
  4. Implement BaaS Parent-Child inheritance via explicit RLS predicates:
     - **Operational data (documents, batches, verdicts, cases, PII vault, audit chains):** strict equality `workspace_id = current_setting('app.workspace_id')::uuid` (plus read-only parent oversight predicate ONLY when caller holds `SPONSOR_RISK_OFFICER` on `org_id` and queries via Sponsor Oversight scope—sibling programs can never see each other).
     - **Rule Catalog (`compliance.rule_versions`):** Program workspaces read `workspace_id = current_workspace_id OR (workspace_id = parent_workspace_id AND is_sponsor_mandatory = true)`, while `UPDATE`/`INSERT` is strictly restricted to `workspace_id = current_workspace_id`.
  5. Enforce `role_acl` directly inside the `rag.knowledge_chunks` RLS policy using `('ALL' = ANY(role_acl) OR role_acl && string_to_array(current_setting('app.principal_roles', true), ','))`.
  6. Re-key `RuleCacheService` Caffeine entries to `(workspaceId, parentWorkspaceId, effectiveDate)` and include `workspaceId` in PostgreSQL `NOTIFY rule_version_activated` payloads so cache evictions remain tenant-scoped.
- **Alternatives Considered:**
  - *Database-per-tenant for all tiers:* Pros: physical isolation. Cons: prohibitive connection-pool overhead, Flyway migration fan-out complexity, and cost at Growth tier ($24K ACV) and 50-program BaaS hierarchies. Rejected for Tier 1 multi-tenant SaaS; retained as the physical isolation layer for Tier 2 Dedicated Cloud and Tier 3 Customer VPC (`ADR-006`).
  - *Schema-per-tenant inside one PostgreSQL instance:* Pros: separate tables. Cons: PostgreSQL catalog bloat above ~500 schemas, painful cross-program BaaS Sponsor Bank queries, and broken PgBouncer transaction pooling. Rejected.
  - *Application-layer `WHERE workspace_id = ?` filtering only:* Pros: simple queries. Cons: single missed predicate causes catastrophic cross-tenant IDOR (`GAP-02` already demonstrated this in `DocumentAuditRepository`). Rejected.
- **Consequences:**
  - *Positive:* Database kernel mathematically blocks cross-tenant and cross-program reads even if a controller omits a `WHERE` clause; BaaS Sponsor Banks gain zero-leak multi-program oversight out of the box.
  - *Negative / Trade-offs:* Every transaction must execute `SET LOCAL` (adds <0.3 ms overhead per transaction); requires explicit composite indexes starting with `(workspace_id, ...)` to prevent sequential scans; superuser break-glass maintenance scripts must be strictly audited.
- **Verification:** Automated CI integration suite running as `kfs_app_user` across all 15+ tables proving (a) unset `app.workspace_id` fails closed with zero rows, (b) Program A cannot read Program B, (c) Program A inherits `is_sponsor_mandatory` rules read-only, and (d) `RuleCacheService` serves isolated ASTs per workspace.

---

### ADR-002: Authentication, Enterprise SSO (OIDC/SAML/SCIM), Scoped API Keys & Cryptographic 4-Eyes Maker-Checker

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  The current application has zero authentication (`GAP-01`) and accepts caller-supplied plaintext `approvedBy` strings (`GAP-04`), allowing one actor to author, approve, and activate rules while overwriting prior approver attribution in `compliance.rule_versions`. Regulated buyers (RBI IT Governance, SEBI CSCRF, SOC 2 CC6/CC8, EU AI Act Art. 14) mandate enterprise SSO, automated deprovisioning (SCIM), non-repudiable RBAC/ABAC, and enforced separation of duties.
- **Decision:**
  1. **Human Authentication (SSO/SCIM):** Add Spring Security 7 OAuth2 Resource Server validating RS256/ES256 JWTs issued by an enterprise Identity Broker—**WorkOS** in managed Cloud SaaS (rapid Okta, Microsoft Entra ID, Google Workspace, Ping SAML 2.0/OIDC + SCIM) and **Keycloak** (self-hosted OIDC/SAML broker) in Customer VPC and Sovereign Air-Gap deployments—behind an identical OIDC JWT contract so `spring-core` remains IdP-agnostic.
  2. **Machine-to-Machine Authentication:** Support (a) tenant-scoped API keys (`kfs_live_<prefix>_<secret>`, stored as salted SHA-256 hash with fine-grained scopes such as `gate:evaluate`, `batch:ingest`, `docs:audit` and rotation overlap windows) and (b) mutual TLS (mTLS) client certificates bound to `Principal` identities for Pre-Disbursal Gate (`BC4`) and internal service-to-service hops (`spring-core <-> python-llm <-> tessera-anchor`).
  3. **Canonical Role Matrix:** `ORG_ADMIN`, `SPONSOR_RISK_OFFICER`, `RULE_AUTHOR`, `LEGAL_APPROVER`, `COMPLIANCE_ACTIVATOR`, `RISK_AUDITOR`, `DPO_BREAK_GLASS`, `API_CLIENT`, `EMPLOYEE_QA`, and `EXTERNAL_EXAMINER` (time-boxed read-only).
  4. **Cryptographic 4-Eyes Maker-Checker:**
     - `created_by`, `approved_by`, `activated_by`, and `repealed_by` are populated strictly from verified JWT `sub`—client-supplied actor strings are rejected.
     - PostgreSQL `CHECK (approved_by IS DISTINCT FROM created_by)` enforces 4-eyes at the database layer; optional workspace policy enforces 3-distinct-actors (`activated_by != approved_by != created_by`).
     - Every state transition inserts an immutable row into `compliance.rule_state_transitions` (including JWT `jti`, IP hash, and review notes) and emits a zero-PII event to `BC9`.
- **Alternatives Considered:**
  - *Custom username/password + local JWT signing in `spring-core`:* Pros: zero external dependency. Cons: unacceptable to banks requiring Okta/Entra SAML + MFA + SCIM offboarding; high security maintenance liability. Rejected.
  - *API Gateway-only auth without Spring Security inside `spring-core`:* Pros: thinner Java app. Cons: violates defense-in-depth; misconfigured internal ingress or lateral movement bypasses RBAC and maker-checker attribution. Rejected.
- **Consequences:**
  - *Positive:* Instant enterprise procurement compatibility across Okta/Entra/Google; mathematically non-spoofable maker-checker lineage satisfying EU AI Act Art. 14 and RBI/SEBI audits.
  - *Negative / Trade-offs:* Dual IdP broker packaging (WorkOS for SaaS, Keycloak Helm chart for VPC/Air-Gap) requires maintaining a strict shared JWT claim schema (`org_id`, `workspace_id`, `roles[]`, `mfa_amr`).
- **Verification:** Security test suite covering expired/tampered JWT rejection, SCIM deactivation revocation, mTLS cert pinning, and DB-level self-approval failure tests.

---

### ADR-003: Pluggable Financial Math Kernels & Schema-Driven Jurisdiction/Locale Packs (Global + India Parity)

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Wave 2 audit (`GAP-13`, `GAP-14`, `GAP-15`) identified eight India-hardcoded assumptions: static 27-field `CanonicalCustomerSchema.java`, 23-field `span_extractor.py`, INR-only `IndianDataNormalizer.java`, 5-state `rbi_kfs_2025.yaml`, IEEE-754 `double` monthly-only `AprCalculator.java`, and hardcoded Indian `_RULE_TOKEN_PATTERN`. Achieving the commercial thesis (*Global Core, Local Jurisdiction Packs*) requires onboarding India DLG/DPDP/PA-PG/SEBI and US/EU/UK/SG/MENA regimes with zero engine code forks.
- **Decision:**
  1. **Signed Jurisdiction Pack Format:** Standardize immutable `.kfs-pack` bundles (`manifest.json`, Ed25519 `manifest.sig`, `locale-binding.json`, Draft 2020-12 `fact-schema.json`, `rules/*.yaml`, `crosswalks/equivalence.yaml`, `fixtures/*.json`). `RulePackLoaderService` verifies Ed25519 signatures against pinned publisher keys, parses YAML strictly via `SafeConstructor(new LoaderOptions())` with alias/size caps, and executes 100% of bundled golden fixtures before permitting installation.
  2. **Schema-Driven Fact Validation & Extraction:** Store `FactSchema` JSON Schema Draft 2020-12 in `packs.fact_schemas`. Both `MappingService` (JSONata output validation + `pii_field_paths[]` auto-vaulting) and `python-llm` (`dynamic_extractor.py`, constructing Pydantic output models dynamically from the active pack schema) consume this schema at runtime—retiring hardcoded field enums.
  3. **6-Dimensional `EvaluationContext`:** Upgrade `EvaluationContext` from flat `targetState` to `(country_code, subdivision_code, regulator_code, entity_tier, product_category, currency_code)` with ISO 3166-1/2 and ISO 4217 validation.
  4. **Exact `BigDecimal` Pluggable Math Kernels:** Replace `double` bisection in `AprCalculator` with a `MathKernelRegistry` interface using `BigDecimal` (`MathContext(34, HALF_EVEN)`) and explicit day-count conventions (`ACT/365`, `ACT/360`, `30/360`):
     - `RBI_NOMINAL_IRR` (monthly/irregular EMI nominal annualized IRR + penal charge non-capitalization + DLG 5% portfolio cap)
     - `US_REG_Z_ACTUARIAL` (12 CFR 1026 Appendix J unit-period actuarial equation, irregular first periods, weekly/bi-weekly/daily schedules, 1/8% regular & 1/4% irregular tolerances)
     - `EU_CCD_EFFECTIVE_APR` (EU Directive 2023/2225 effective annual compound rate `(1 + r)^m - 1`)
     - `UK_CONC_APR` (FCA CONC App 1.2)
     - `SHARIA_PROFIT_RATE` (Murabaha/Tawarruq non-compounding profit disclosure math)
  5. **Pluggable Locale Normalizers:** Replace `IndianDataNormalizer` with `LocalePackNormalizer` supporting `LOCALE-IN` (`₹`/lakhs/`dd/MM/yyyy`), `LOCALE-US` (`$`/`MM/dd/yyyy`), `LOCALE-EU` (`€`/European decimal comma), `LOCALE-GB` (`£`), and `LOCALE-AE`/`SA` (`AED`/`SAR`/Arabic-Indic numerals/Hijri conversion).
- **Alternatives Considered:**
  - *Allowing arbitrary Python/WASM scripts inside Jurisdiction Packs:* Pros: maximum expressiveness. Cons: breaks non-Turing-complete RCE safety, undermines Z3 formal static analysis, and introduces untrusted code execution risk into bank VPCs. Rejected; closed `RuleNode` AST + bounded `CEL_LEAF` + audited built-in `BigDecimal` math kernels preserve determinism and Z3 analyzability.
  - *Forking the codebase per region (India repo vs. US/EU repo):* Pros: faster initial US hack. Cons: doubles maintenance, fragments security patches, and breaks multi-jurisdiction FinTechs operating across India-SG-UAE-UK corridors. Rejected.
- **Consequences:**
  - *Positive:* Adding a new regulatory regime (e.g., SEBI CSCRF, US TILA, EU CCD2, SAMA) becomes a declarative content-engineering task with cryptographic verification and zero core redeploys.
  - *Negative / Trade-offs:* Dynamic Pydantic schema generation in `python-llm` requires strict schema-size and nesting bounds to prevent prompt bloat; new math paradigms (e.g., exotic derivatives) require shipping a vetted core `MathKernel` plugin.
- **Verification:** Regulatory math test suite matching official RBI Annex B, CFPB Reg Z Appendix J, and EU CCD2 Annex I published examples to 6 decimal places; cross-jurisdiction pack installation tests with tampered-signature rejection.

---

### ADR-004: Async Execution Plane & Decoupled AI/Z3/Docling Worker Pools (Eliminating 120s Sync Timeouts & Single Semaphore)

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Wave 2 audit (`GAP-09`, `GAP-11`, `GAP-15`, `GAP-16`) uncovered severe scalability bottlenecks: a single global `INFERENCE_SEMAPHORE(1)` blocks BYOK cloud LLM calls behind local VRAM locks; Z3 runs synchronously on FastAPI's asyncio event loop; `spring-core`'s 120s sync timeout collides with 180s Docling and 55–105s/clause IRAC compilation; PDF uploads break across containers via `/tmp`; and CSV ingest/export, Change-Diff, and audit-chain verification buffer full datasets in a 512 MiB JVM heap.
- **Decision:**
  1. **Async Job Execution Plane:** Convert all long-running operations (`POST /rules/compile`, `POST /audits/documents`, `POST /audits/batches/{id}/run`, `POST /diff`, `POST /attestations`) to asynchronous `202 Accepted` workflows backed by PostgreSQL `PGMQ` / `FOR UPDATE SKIP LOCKED` job queues in Phase 0–1 (upgrading seamlessly to **Temporal** for multi-step horizon/document/batch retries and compensation in Phase 2).
  2. **Three Decoupled Python Worker Pools:** Split `python-llm` into independently scalable deployments sharing one codebase:
     - `worker-docling`: Disposable `ProcessPoolExecutor` pods reading encrypted PDFs from S3/GCS/MinIO (eliminating `/tmp` sharing), running `pypdfium2` pre-flatten IPI audit + Docling + section-aware sliding-window chunking (`GAP-15`).
     - `worker-z3`: Dedicated CPU-bound worker pool (`asyncio.to_thread` / Celery-style worker processes) executing Z3 SMT & MaxSMT solves with epoch-day date encoding, linear APR bounds, and explicit `EXACT` vs. `OVER_APPROXIMATED` coverage reporting (`GAP-16`).
     - `worker-inference`: Separate concurrency controls—`LOCAL_VRAM_SEMAPHORE(N_GPU)` strictly for local Ollama/vLLM calls vs. `CLOUD_ASYNC_SEMAPHORE(32)` per pod for regional Bedrock/Azure/BYOK cloud APIs (hard-blocked in `SOVEREIGN_AIRGAP` mode).
  3. **Constant-Memory Streaming in `spring-core`:**
     - CSV upload streams directly from `MultipartFile.getInputStream()` -> Object Storage -> streaming JSONata + `CopyManager` (zero full-file `String` allocation).
     - CSV/Parquet export streams directly via Spring `StreamingResponseBody` over Keyset cursor pages (`record_id > lastId`).
     - `ChangeDiffService` flushes `change_diff_items` per 1,000-row Keyset chunk instead of accumulating `allItems` in heap.
     - `AuditLedgerService.verifyChain()` verifies hash chains using a forward-only JDBC cursor (`fetchSize = 1000`).
- **Alternatives Considered:**
  - *Increasing HTTP timeouts to 600s and scaling Tomcat threads:* Pros: minimal code change. Cons: load balancers (ALB/Cloudflare/NGINX) still kill idle sockets; client disconnects orphan work; JVM threads stall under multi-tenant bursts. Rejected.
  - *Introducing Apache Kafka on Day 1 for all job queues:* Pros: very high throughput. Cons: heavy operational burden inside Customer VPC and Sovereign Air-Gap single-cluster installs. Rejected for core job queue (PostgreSQL `PGMQ`/`SKIP LOCKED` runs natively in every topology; Kafka remains an optional enterprise *ingestion connector* in `BC6`).
- **Consequences:**
  - *Positive:* Zero 504 timeouts on 100-page regulatory circulars; zero head-of-line blocking between Employee Q&A and batch compilation; predictable constant JVM heap (`<= 512 MiB`) at 1M+ batch rows.
  - *Negative / Trade-offs:* UI and API clients transition from synchronous response bodies to job-polling / SSE / signed webhook completion notifications (except `BC4` Pre-Disbursal Gate, which remains strictly synchronous `<150 ms` p99).
- **Verification:** Soak test executing 10 concurrent 40-page PDF audits + 50 req/sec Employee Q&A + 250K-row streaming CSV export simultaneously with zero OOM, zero event-loop stalls, and <5% p99 latency degradation on `BC4`.

---

### ADR-005: Multi-Region Cloud KMS/HSM Privacy Vault & Authenticated WORM Tessera Anchoring

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Wave 2 audit (`GAP-05`, `GAP-08`, `GAP-10`) identified catastrophic cryptographic vulnerabilities: unconditional static dev KEK fallback in `CustomerIdentityVaultService`, unauthenticated PII decryption, caller-spoofable `asOfDate` retention bypass, plaintext quarantine PII, unauthenticated `tessera-anchor` port `8090`, plaintext Ed25519 key on local disk, manual-only anchoring, missing WORM triggers on `audit.tessera_anchors`, and single-node POSIX storage (Wave 2 Open Question #2).
- **Decision:**
  1. **KMS/HSM-Backed Envelope Encryption (`BC8`):**
     - Implement a `KmsEnvelopeProvider` SPI with adapters for **AWS KMS** (`ap-south-1`, `eu-central-1`, `us-east-1`, `me-central-1`), **GCP Cloud KMS**, **Azure Key Vault**, and **PKCS#11 / HashiCorp Vault Transit** (for Sovereign Air-Gap / HYOK).
     - Fail application startup immediately if no KMS provider is configured in non-test profiles; delete hardcoded static dev KEK fallback completely.
     - Encrypt every vaulted PII payload and quarantined malformed-row payload with a unique random 256-bit DEK using AES-256-GCM with mandatory AAD `org_id|workspace_id|vault_token|kek_version`; store `kek_version` and `kms_key_uri` to enable zero-downtime key rotation.
     - Source `kfs.batch.pseudonym-secret` from KMS-wrapped per-tenant HMAC keys.
     - Enforce DPDP §12 / GDPR Art. 17 erasure vs. PMLA/RBI 5-year retention strictly against `Clock.systemUTC()` synchronized via NTP; gate `GET /vault/{token}` behind `DPO_BREAK_GLASS` + MFA + synchronous `PiiVaultRevealed` audit event.
  2. **Authenticated, HA WORM `tessera-anchor` (`BC9`):**
     - Remove public port `8090`; expose `tessera-anchor` exclusively on internal cluster network with mandatory mTLS client cert verification + constant-time bearer token check.
     - Replace local disk `tessera_signer.key` with a KMS/HSM-backed Ed25519/ECDSA C2SP note signer (`tessera/kms` or PKCS#11).
     - **Resolve Wave 2 Open Question #2 (Tessera Storage Backend):** Use **`tessera/storage/aws`** (S3 Object Lock Compliance Mode + RDS PostgreSQL/MySQL sequencer) or **`tessera/storage/gcp`** (GCS Bucket Lock + Cloud SQL/Spanner) for Cloud SaaS & Customer VPC, and **`MinIO Object Lock (WORM) + PostgreSQL HA`** for Sovereign Air-Gap—retiring single-node POSIX storage.
     - Replace manual-only anchoring with a transactional outbox worker (`audit.tessera_outbox`) that batches zero-PII JCS hashes every 250 ms (or 100 events) into Tessera, overcoming the ~6–7 appends/sec single-mutex bottleneck to sustain >500 anchored audit events/sec within a <=5s anchoring SLA.
     - Add optional external **C2SP Witness Co-Signing** (preventing split-view attacks even against a compromised operator) and attach PostgreSQL WORM `forbid_mutation` triggers to `audit.tessera_anchors`.
- **Alternatives Considered:**
  - *Public blockchain anchoring (Ethereum/Polygon):* Pros: public timestamping. Cons: gas/operational volatility, regulatory skepticism in conservative banks, impossible in Sovereign Air-Gap deployments, and unnecessary given C2SP/RFC 6962 standard transparency logs + witness co-signing. Rejected.
  - *Keeping POSIX Tessera on an EBS/PersistentVolume:* Pros: simpler Go config. Cons: single-AZ failure loses proof tiles, lacks hardware-enforced WORM Object Lock immutability against root compromise, and blocks multi-replica HA. Rejected.
- **Consequences:**
  - *Positive:* Court- and regulator-admissible tamper evidence; full BYOK/HYOK support for banks; zero raw PII outside encrypted regional vaults; automated continuous anchoring with offline `.kfsproof` verification.
  - *Negative / Trade-offs:* Cloud KMS API calls incur minor per-request latency/cost on vault writes (mitigated via short-lived in-memory wrapped data-key caching for batch ingest only, never crossing tenant boundaries).
- **Verification:** KMS failure startup test; WORM Object Lock deletion-denial test; server-clock retention bypass test; offline `kfs-verify` CLI validation of exported `.kfsproof` bundles against C2SP checkpoints.

---

### ADR-006: Four Deployment Topologies from One Codebase (Multi-Tenant SaaS, Dedicated Residency, Customer VPC, Sovereign Air-Gap)

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Commercial packaging ([MARKET_REQUIREMENTS.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/docs/commercial/MARKET_REQUIREMENTS.md) §6.2–6.3) requires serving four distinct buyer tiers ($24K Growth SaaS -> $65K Scale Dedicated Region -> $140K–$200K Customer VPC -> $220K–$350K+ Sovereign Air-Gap) without maintaining forked codebases, while resolving Wave 2 Open Question #3 (LLM inference latency/accuracy SLA across 16 GB local footprints vs. cloud SaaS).
- **Decision:**
  Package all services as **immutable, Cosign-signed OCI containers** orchestrated by a single **Helm umbrella chart + Terraform AWS/Azure/GCP VPC modules**, driven exclusively by declarative `deployment_mode` profiles:

| Topology | Target Tier | Infrastructure Isolation | IdP & KMS | LLM Inference Tier (Resolving Open Question #3) | Regulatory Horizon (`BC2`) |
|---|---|---|---|---|---|
| **1. Multi-Tenant Regional SaaS** | Tier 1 Growth ($24K) | Shared EKS/GKE cluster + shared PG 18 (`FORCE RLS`) in `ap-south-1` / `eu-central-1` / `us-east-1` | WorkOS SSO + Platform Regional KMS (per-tenant keys) | Managed regional private LLM (AWS Bedrock Mumbai/Frankfurt/US-East or Vertex regional; zero retention; `<5s` extraction SLA) | Live managed feeds |
| **2. Dedicated Residency Region** | Tier 2 Scale ($65K) | Dedicated PG 18 instance + dedicated Tessera WORM bucket per tenant in chosen region | WorkOS SSO + Customer BYOK KMS | Customer-chosen regional private endpoint (Bedrock/Azure OpenAI India/EU/UAE) or zero-retention BYOK | Live managed feeds |
| **3. Customer VPC** | Tier 3 Enterprise / BaaS ($140K–$200K) | Terraform + Helm deployed inside customer's AWS/Azure/GCP VPC; private endpoints only | Customer OIDC/SAML (or bundled Keycloak) + Customer KMS/HSM | Customer VPC Bedrock/Azure OpenAI PrivateLink OR customer GPU vLLM (`Qwen2.5-32B` / `Llama-3.3-70B`) | Optional egress proxy to signed Pack Registry |
| **4. Sovereign Air-Gap Appliance** | Tier 4 Sovereign ($220K–$350K+) | 100% air-gapped OCI registry mirror + K8s `NetworkPolicy` deny-all egress + MinIO Object Lock + PG 18 HA | Bundled Keycloak + PKCS#11 HSM / Vault Transit | On-box vLLM/Ollama (`Qwen2.5-32B` recommended for production drafting on 1x L40S/A100; validated down to 16 GB `qwen2.5:7b` for compact/edge nodes) | Signed offline `.kfs-pack` bundle import only |

  **Addressing `qwen2.5:7b` Compile Accuracy (`38.89%` boundary pass rate):** Curated, lawyer-reviewed, Ed25519-signed **Jurisdiction Packs** (`BC3`) serve as the primary commercial delivery mechanism across all 4 tiers. LLM compilation is strictly positioned as an accelerated drafting assistant (targeting 32B+/frontier private endpoints in Tiers 1–3 and L40S/A100 vLLM in Tier 4) gated by Z3 verification, fixture execution, and human 4-eyes approval.
- **Alternatives Considered:**
  - *SaaS-only deployment:* Pros: fastest ops. Cons: immediately disqualifies Tier-1 Indian Scheduled Banks, Upper-Layer NBFCs, US BaaS Sponsor Banks, and MENA sovereign institutions ($140K–$350K+ ACV segment). Rejected.
  - *Separate on-prem rewrite:* Pros: tailored footprint. Cons: untenable engineering overhead for a seed/Series A team. Rejected.
- **Consequences:**
  - *Positive:* One codebase, one CI/CD release train, and clean upgrade paths from SaaS pilot -> Customer VPC -> Sovereign Air-Gap.
  - *Negative / Trade-offs:* Strict discipline required to avoid cloud-only hard dependencies (e.g., every AWS SDK call must sit behind an SPI with a self-hosted equivalent: S3 <-> MinIO, KMS <-> Vault/PKCS#11, WorkOS <-> Keycloak, Bedrock <-> vLLM).
- **Verification:** Automated Helm `ct lint` + Kind/EKS deployment tests across all 4 `values-*.yaml` overlays, including zero-egress packet-capture verification on `values-airgap.yaml`.

---

### ADR-007: Enterprise Connectors, Real-Time Pre-Disbursal Gate (`<50ms` Core / `<150ms` p99), & Signed Outbound Webhooks

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Incumbent buyers operate mission-critical LOS/LMS/Payment Switch cores (Lentra, Finnone, Mambu, Finacle, custom microservices) and enterprise IT ticketing stacks (Jira, ServiceNow, Slack). Winning Tier 2–3 contracts requires embedding Code-as-Auditor as a zero-redeploy sidecar with strict latency SLAs (`<50 ms` engine core / `<150 ms` end-to-end API p99), idempotent evaluation, reliable batch connectors, and tamper-proof outbound webhooks (`GAP-17`).
- **Decision:**
  1. **Synchronous Pre-Disbursal Gate (`POST /api/v2/decisions/evaluate`):**
     - Requires `Idempotency-Key` header (24-hour deduplication window via `UNIQUE (workspace_id, idempotency_key)`).
     - Executes 100% in-JVM against Caffeine-cached `(workspace_id, effective_date)` ASTs + `BigDecimal` math kernels; persists decision + outbox event in a single PostgreSQL round-trip (`<15 ms`), decoupling Tessera anchoring, Exception Case creation, and Webhook dispatch asynchronously.
     - Ships thin typed SDKs (Java, TypeScript/Node, Python) with built-in retry, circuit-breaker guidance (explicit buyer-configurable fail-closed `HOLD_FOR_REVIEW` on network timeout), and local payload schema pre-validation.
  2. **Enterprise Batch & Warehouse Connectors (`BC6`):**
     - Pull/push adapters for **S3 / GCS / Azure Blob** (event-driven or cron), **SFTP**, **Snowflake / BigQuery** (keyset incremental queries), **Apache Kafka** consumer group, and **LOS/LMS JSON REST adapters** (Mambu, Lentra, Finacle templates), all mapped into pack `FactSchema` via bounded JSONata (`250ms / 64 depth`).
  3. **Signed Outbound Webhooks (`BC4`/`BC6`/`BC7`):**
     - Delivered by the outbox worker with HMAC-SHA256 signature header `X-Kfs-Signature-256: t=<epoch>,v1=<hex>`, replay protection (`±300s` window), exponential backoff (up to 24h), dead-letter queue replay API, and pre-built templates for **Jira**, **ServiceNow**, **Slack**, and **PagerDuty**.
- **Alternatives Considered:**
  - *Synchronous Tessera anchoring & Jira API calls inside `/evaluate`:* Pros: immediate anchor receipt. Cons: adds 200–1,500 ms latency and couples borrower loan disbursals to third-party Jira/network availability. Rejected; outbox anchoring delivers <=5s proof finality with <50 ms core gate latency.
  - *Building a GraphQL API for decisioning:* Pros: flexible queries. Cons: poor HTTP caching/WAF observability, complex rate-limiting, and uncommon in banking LOS/payment switch integrations. Rejected in favor of OpenAPI 3.1 REST (+ optional gRPC binding in Phase 2).
- **Consequences:**
  - *Positive:* Drops directly into existing banking disbursal pipelines without risking checkout conversion or core banking uptime; closes the operational remediation loop inside existing Jira/ServiceNow workflows.
  - *Negative / Trade-offs:* Callers needing immediate Merkle inclusion proof (e.g., to print on a final loan certificate) either receive the synchronous JCS decision hash immediately and poll/receive the C2SP anchor receipt via webhook within <=5s.
- **Verification:** k6 / Gatling load test hitting 1,000 RPS on `POST /api/v2/decisions/evaluate` asserting `<50 ms` engine p99, `<150 ms` gateway-to-gateway p99, 100% idempotency consistency, and HMAC webhook signature verification tests.

---

### ADR-008: Commercial Readiness Security Controls (SOC 2 Type II, ISO 27001:2022, CERT-In 180-Day Logging/NTP, RBI IT Governance, CI/CD + SBOM + Cosign)

- **Status:** Accepted
- **Date:** 2026-12-21
- **Context:**
  Wave 2 audit (`GAP-12`) found zero CI/CD workflows, zero SAST/DAST/SBOM/image signing, root container execution across all three Dockerfiles, raw exception message leakage, and no Prometheus/OpenTelemetry or CERT-In 180-day immutable India log sink. Passing bank procurement above $50K ACV requires verifiable security engineering controls aligned to SOC 2 Type II, ISO/IEC 27001:2022, CERT-In Directions (April 2022), RBI IT Governance & Outsourcing Directions, and EU DORA.
- **Decision:**
  1. **Hardened Supply Chain & CI/CD (`.github/workflows/`):** Every PR and release enforces unit/integration tests, **Semgrep** SAST (Java/Python/Go/TS), **CodeQL**, **Trivy** OS/dependency CVE blocking (fail on Critical/High), **CycloneDX** SBOM generation, and **Sigstore Cosign** keyless image signing with SLSA Level 2 provenance.
  2. **Container & Runtime Hardening:** All Dockerfiles pin base images by `@sha256` digest, run as non-root UID (`10001`), enforce `readOnlyRootFilesystem: true`, drop all Linux capabilities (`ALL`), and use distroless/minimal runtimes. `ApiExceptionHandler` and `SystemHealthController` return opaque correlation IDs (`trace_id`) to external clients while logging full stack traces internally with automated PII/secret redaction.
  3. **CERT-In & Statutory Telemetry Pipeline:**
     - Instrument `spring-core`, `python-llm`, and `tessera-anchor` with **OpenTelemetry** (traces, metrics, structured JSON logs).
     - Route all security, auth, admin, maker-checker, PII reveal, and API access logs to an **immutable S3/GCS Object Lock WORM log bucket pinned strictly within `ap-south-1` (Mumbai)** for >=180 days (configurable up to 5–8 years for RBI/PMLA/SEBI enterprise tiers), with automated SIEM forwarding and 6-hour incident alert runbooks.
     - Run a continuous **NPL/NIC NTP clock-drift exporter** (alerting if drift exceeds `±50 ms`), directly protecting bitemporal `valid_period`, server-clock retention locks, and CERT-In audit compliance.
  4. **Perimeter Protection:** Enforce per-tenant sliding-window rate limits (Envoy + Redis/Bucket4j), strict payload size caps (e.g., 256 KiB JSON on `/evaluate`, 50 MiB streamed PDF on `/documents`, 1 GiB streamed CSV on `/batches`), and workspace-configured CORS allowlists.
- **Alternatives Considered:**
  - *Deferring SBOM, non-root hardening, and 180-day WORM logs until after Commercial GA:* Pros: saves ~2 weeks upfront. Cons: forces expensive re-architecture during SOC 2 Type II observation window and triggers immediate security-questionnaire disqualification at Indian NBFCs/PAs and US/EU banks. Rejected.
- **Consequences:**
  - *Positive:* Unblocks SOC 2 Type I/II, ISO 27001:2022, and CERT-In empanelled VAPT audits; satisfies SEBI CSCRF SBOM requirements and RBI IT Outsourcing Right-to-Audit evidence requests out of the box.
  - *Negative / Trade-offs:* Adds ~3–5 minutes to CI build times and requires ongoing base-image digest refreshes via Dependabot/Renovate.
- **Verification:** Automated CI gates (Trivy 0 Critical, Cosign verify, CycloneDX SBOM artifact check); container runtime policy checks (Kyverno/OPA Gatekeeper blocking root pods); CERT-In log-retention & NTP drift synthetic alerts.

---

## 4. Target API Surface & Connector Contracts

All commercial APIs are versioned under `/api/v2/**` (preserving `/api/v1/**` strictly as deprecated compatibility routes during transition), documented via OpenAPI 3.1, authenticated via OIDC JWT, scoped API key, or mTLS, and enforce `workspace_id` isolation via `ADR-001`.

### 4.1 Core Commercial REST Endpoints

| Endpoint | Method | Auth / Role Scope | Latency / Execution Mode | Contract Summary (Request -> Response) |
|---|---|---|---|---|
| **`/api/v2/decisions/evaluate`** | `POST` | `API_CLIENT` / mTLS (`gate:evaluate`) | **Sync:** `<50 ms` engine / `<150 ms` p99 | **Headers:** `Idempotency-Key` (required). **Body:** `effective_date`, 6-dim `evaluation_context`, `subject_ref` (tokenized via `BC8`), `facts` JSON, `pack_ids[]`. **Returns `200`:** `decision_id`, `gate_action` (`ALLOW \| BLOCK \| HOLD_FOR_REVIEW`), `verdicts[]`, `math_trace` (`BigDecimal` strings), `missing_fields[]`, `active_waiver_id?`, `jcs_event_hash`, `proof_receipt_ref`. |
| **`/api/v2/packs`** | `GET` / `POST` | `RULE_AUTHOR`, `ORG_ADMIN` | Sync (`GET`) / Async `202` (`POST`) | Lists available/installed signed Jurisdiction Packs (`IN-RBI-DL-KFS-2025`, `US-CFPB-BAAS`, etc.). `POST /api/v2/packs/{packId}/install` verifies Ed25519 signature, runs 100% of golden fixtures, validates `TenantSubscription` entitlement, and stages `REVIEW_PENDING` rules into the workspace. |
| **`/api/v2/packs/{packId}/verify`** | `POST` | `RULE_AUTHOR`, `RISK_AUDITOR` | Sync `<200 ms` | Cryptographically validates a `.kfs-pack` bundle's Ed25519 signature, schema validity, and fixture pass rate without mutating workspace state. |
| **`/api/v2/cases`** & **`/api/v2/cases/{caseId}`** | `GET` / `PATCH` | `RISK_AUDITOR`, `LEGAL_APPROVER`, `COMPLIANCE_ACTIVATOR` | Sync `<100 ms` | Lists/filters open `ExceptionCase` records by severity, SLA breach risk, program, or rule; retrieves Z3 minimal remediation proposals; updates assignee, linked Jira/ServiceNow ticket, remediation evidence, and triggers verified re-evaluation closure. |
| **`/api/v2/waivers`** & **`/api/v2/waivers/{waiverId}/approve`** | `POST` | `RULE_AUTHOR` (request), `LEGAL_APPROVER` / `SPONSOR_RISK_OFFICER` (approve) | Sync `<100 ms` | Creates time-bounded `WaiverRequest` with mandatory `compensating_control` and `expires_at` (rejected with `422 NON_WAIVABLE_RULE` if `waivable=false`). Approval enforces distinct-principal quorum (`approver != requester`) and emits signed `BC9` audit event. |
| **`/api/v2/feeds/instruments`** & **`/api/v2/feeds/alerts`** | `GET` / `POST` | `RULE_AUTHOR`, `LEGAL_APPROVER` | Sync (`GET`) / Async `202` (stage draft) | Queries `BC2` Regulatory Horizon instruments (RBI/SEBI/MeitY/CFPB/EBA/FCA/MAS/SAMA), inspects clause-level diffs, triages `HorizonImpactAlert`s, and invokes `POST /api/v2/feeds/alerts/{alertId}/stage-draft` to queue LLM+Z3 draft AST generation. |
| **`/api/v2/auditor-sessions`** | `POST` / `DELETE` | `ORG_ADMIN`, `COMPLIANCE_ACTIVATOR` | Sync `<100 ms` | Creates/revokes a time-boxed **Regulator Clean Room** grant (`examiner_email`, `regulator_name`, `allowed_bundle_ids[]`, `expires_at_utc`, IP allowlist). Issues scoped read-only examiner credentials logged to `BC9`. |
| **`/api/v2/attestations`** | `POST` / `GET` | `RISK_AUDITOR`, `EXTERNAL_EXAMINER` | Async `202` -> Signed URL | Assembles an immutable zero-PII **`.kfsproof` Attestation Bundle** for a date range, batch, loan packet, or BaaS Program containing JCS events, pinned Rule ASTs, Tessera C2SP checkpoints, RFC 6962 inclusion proofs, and public verification keys. |
| **`/api/v2/billing/usage`** | `GET` | `ORG_ADMIN` | Sync `<100 ms` | Returns current billing-period metered counts (`gate_evaluations`, `document_audits`, `batch_rows`, `qa_queries`, `active_baas_programs`), licensed packs, quota utilization %, and projected overage breakdown. |

*(Existing document auditing, batch execution, Change-Diff, rule lifecycle, privacy vault, and Q&A endpoints migrate cleanly to `/api/v2/documents/**`, `/api/v2/batches/**`, `/api/v2/diff/**`, `/api/v2/rules/**`, `/api/v2/privacy/**`, and `/api/v2/qa/**` with `202 Accepted` async job semantics and JWT/RLS enforcement.)*

### 4.2 Signed Outbound Webhook & Enterprise Connector Contracts

- **Webhook Envelope & Verification:**
  - HTTP `POST` to tenant-registered HTTPS endpoint (verified via OWASP SSRF Case-2 IP-pinning guard).
  - Headers: `X-Kfs-Event-Id` (UUIDv7), `X-Kfs-Event-Type`, `X-Kfs-Timestamp` (UTC epoch seconds), `X-Kfs-Signature-256: t=<ts>,v1=<HMAC-SHA256(secret, ts + "." + raw_body)>`.
  - Canonical Events: `decision.blocked`, `decision.indeterminate`, `document.ipi_threat_detected`, `batch.completed`, `batch.drift_detected`, `case.opened`, `case.sla_breached`, `waiver.expired`, `horizon.alert_raised`, `attestation.ready`, `audit.checkpoint_anchored`.
  - Delivery SLA: 8 exponential retries over 24h -> Dead-Letter Queue (`GET/POST /api/v2/webhooks/dlq/{id}/replay`).
- **Batch & Warehouse Connectors (`POST /api/v2/connectors`):**
  - Declarative JSON connector config referencing KMS-encrypted credentials (`S3`, `GCS`, `AZURE_BLOB`, `SFTP`, `SNOWFLAKE`, `BIGQUERY`, `KAFKA`, `LOS_LMS_REST`), bound to a `FactSchema` ID and bounded JSONata mapping spec.

### 4.3 Standalone Offline Verification CLI (`kfs-verify`)

Distributed as an open-source, zero-dependency Go binary (compiled from the same C2SP/RFC 6962 cryptographic packages as `tessera-anchor`) so RBI/SEBI/Fed/FCA examiners or customer internal auditors can verify exported `.kfsproof` Attestation Bundles with **zero network access** and zero trust in Code-as-Auditor servers:

```bash
# Verify full .kfsproof archive: JCS canonical hashes, hash-chain continuity,
# Ed25519 C2SP checkpoint signatures, witness co-signatures, and RFC 6962 inclusion proofs
kfs-verify bundle ./audit_bundle_2026Q4.kfsproof \
  --trust-anchor ./org_public_key.pub \
  --witness-policy ./witnesses.policy \
  --output-report ./verification_certificate.json
```

- **Exit Codes:** `0` = Cryptographically Valid (100% hashes, chains, signatures, and Merkle inclusion proofs verified); `2` = Tampering / Hash Mismatch Detected; `3` = Invalid Signature / Untrusted Signer; `4` = Malformed Bundle.

---

## 5. Non-Functional SLAs, Performance Budgets & Security Certification Checklist

### 5.1 Non-Functional SLAs & Performance Budgets

| Metric / Budget | Tier 1 Growth (SaaS) | Tier 2 Scale (Dedicated) | Tier 3 Enterprise / BaaS (VPC) | Tier 4 Sovereign Air-Gap |
|---|---|---|---|---|
| **Service Availability SLA (Control + Gate API)** | 99.5% | 99.9% | 99.95% | Customer-managed HA (designed for 99.99% multi-AZ) |
| **Pre-Disbursal Gate (`BC4`) Core Engine Latency** | `<50 ms` p99 | `<50 ms` p99 | `<35 ms` p99 | `<35 ms` p99 |
| **Pre-Disbursal Gate End-to-End API Latency** | `<150 ms` p99 | `<150 ms` p99 | `<100 ms` p99 (PrivateLink) | `<80 ms` p99 (Local LAN) |
| **Keyset Batch Throughput (`BC6`)** | >=25,000 verdicts/s | >=32,000 verdicts/s | >=100,000 verdicts/s (horizontally sharded) | >=32,000 verdicts/s per node |
| **Document Audit Turnaround (`BC5`, 10-page PDF)** | `<20 s` p95 (Managed Bedrock) | `<20 s` p95 (Regional Private LLM) | `<15 s` p95 (Dedicated GPU / Bedrock) | `<25 s` p95 (L40S vLLM) / `<90 s` (16GB compact) |
| **Tessera Continuous Anchoring SLA (`BC9`)** | `<=5 s` p99 | `<=5 s` p99 | `<=2 s` p99 | `<=5 s` p99 |
| **Database RPO / RTO** | RPO `<5 min` / RTO `<2 h` | RPO `<1 min` / RTO `<30 min` | RPO `0` (sync standby) / RTO `<15 min` | RPO `0` / RTO `<15 min` (SEBI CSCRF compliant) |
| **JVM Heap Budget (`spring-core` per replica)** | `<=512 MiB` (constant streaming) | `<=1 GiB` | `<=2 GiB` | `<=512 MiB` – `2 GiB` |

### 5.2 Security & Regulatory Certification Readiness Checklist

| Compliance Standard | Control Domain | Concrete Engineering Artifact & Verification Evidence |
|---|---|---|
| **SOC 2 Type II** | **CC6 (Logical Access)** | OIDC/SAML SSO + MFA enforcement (`ADR-002`), SCIM auto-deprovisioning, `NOBYPASSRLS` universal `FORCE RLS` (`ADR-001`), KMS/HSM encryption at rest + TLS 1.3 / mTLS in transit (`ADR-005`). |
| **SOC 2 Type II** | **CC7 (System Operations)** | OpenTelemetry + Prometheus alerting, Trivy CVE blocking, Semgrep/CodeQL SAST, automated backup restore drills, PagerDuty incident response runbooks. |
| **SOC 2 Type II** | **CC8 (Change Management)** | GitHub PR approvals + signed commits, Cosign OCI image signing + CycloneDX SBOM, DB-enforced 4-eyes Maker-Checker on `compliance.rule_versions` (`ADR-002`). |
| **ISO/IEC 27001:2022** | **Annex A.5 / A.8 (InfoSec & Crypto)** | Formal KMS key-rotation policy (`kek_version`), zero hardcoded secrets (startup fail-closed), PII vault break-glass audit trail, non-root read-only containers, tenant-scoped CORS & rate limiting. |
| **India CERT-In (Apr 2022 Directions)** | **Logging, NTP, Incident & VAPT** | 180-day immutable WORM log vault strictly inside `ap-south-1` (`ADR-008`), continuous NPL/NIC NTP clock-drift monitor (`<=50 ms` alert), 6-hour security incident notification SLA playbook, annual VAPT by a CERT-In-empanelled auditor. |
| **RBI IT Governance & Outsourcing (2023–2025)** | **Localization, Auditability & Continuity** | Region-pinned Indian Data Plane (`ap-south-1`) with zero cross-border PII egress, Regulator Clean Room + offline `kfs-verify` CLI supporting statutory Right-to-Audit, RTO `<15 min` / RPO `0` DR drills. |
| **India DPDP Act 2023 & Rules 2025** | **Safeguards & §12 Erasure** | Regional KMS crypto-shredding PII Vault (`BC8`) decoupled from zero-PII Tessera logs, server-clock statutory retention-vs-erasure resolver (PMLA 5-year hold precedence), zero raw PII in quarantine or logs (`GAP-10`). |
| **EU DORA & AI Act Annex III (Arts. 9–15)** | **Logging, Oversight & ICT Resilience** | Automatic tamper-evident event logging (`BC9` Art. 12), deterministic AST + verbatim span explainability (Art. 13), cryptographic 4-eyes human oversight gate (`BC3` Art. 14), Z3 formal consistency & bias/drift checks, multi-cloud VPC exit portability (`ADR-006`). |

