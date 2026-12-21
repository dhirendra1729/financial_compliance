# Commercial Product Scope & Domain Model: Code-as-Auditor

**Document Status:** Final (Wave 3 Domain Modeling & Commercial Product Scope)  
**Target Platform:** Code-as-Auditor — Deterministic, Proof-Carrying RegTech Compliance Platform  
**Strategic Architecture:** *Global Core, Local Jurisdiction Packs — India-First Depth, Global-Ready Engine*  
**Grounded In:** [PRODUCT.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/PRODUCT.md), [MARKET_REQUIREMENTS.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/docs/commercial/MARKET_REQUIREMENTS.md), and [wave2_codebase_gap_audit.md](file:///home/dhiru/Documents/startup_stuff/financial_compliance/.orchestrator/wave2_codebase_gap_audit.md)  
**Date:** December 2026  

---

## 1. Product Vision & MVP-to-Commercial Evolution

### 1.1 Commercial Product Vision
**Code-as-Auditor** is a deterministic, proof-carrying compliance execution platform built for regulated financial institutions across India and Tier-1 global hubs (US, EU, UK, Singapore, UAE, Saudi Arabia). Rather than acting as a static GRC checklist or a probabilistic LLM wrapper, Code-as-Auditor collapses three historically broken compliance silos—*regulatory horizon monitoring*, *rule implementation*, and *audit verification*—into one verifiable execution plane:

1. **Deterministic Verification Over Plausibility:** LLMs are strictly confined to *draft rule compilation*, *structured fact extraction*, and *citation-grounded Q&A synthesis*. Production compliance decisions execute deterministically on database-stored, cryptographically signed `RuleNode` Abstract Syntax Trees (ASTs) using exact arbitrary-precision `BigDecimal` math and Z3 SMT formal verification.
2. **Fail Closed by Construction:** Missing data fields, unverified document quotes, PDF Indirect Prompt Injection (IPI) anomalies, or ungrounded policy citations never silently pass. They deterministically route to `INDETERMINATE` and open tracked exception workflows.
3. **Global Core, Local Jurisdiction Packs:** A single, hardened, jurisdiction-agnostic verification engine serves India-first depth (RBI Digital Lending & KFS 2025, Consolidated PA-PG, DPDP Rules 2025, SEBI CSCRF, State Money-Lending/Shops Acts, IRDAI, IFSCA) and Global Tier-1 regimes (US TILA/Reg Z/UDAAP/BaaS, EU DORA/AI Act/CCD2/GDPR, UK FCA Consumer Duty, Singapore MAS TRM/FEAT, UAE ADGM/CBUAE, Saudi SAMA) through declarative, Ed25519-signed **Jurisdiction Packs** and pluggable **Locale Packs**—requiring zero core engine forks.
4. **Zero-PII Cryptographic Accountability:** Every compliance decision, approval, and waiver is canonicalized via RFC 8785 JCS and continuously anchored into `transparency-dev/tessera` C2SP Merkle transparency logs, while all customer PII remains isolated in a regional crypto-shredding Privacy Vault honoring DPDP §12, GDPR Art. 17, and RBI/PMLA statutory retention holds.

### 1.2 Side-by-Side Evolution: Current 6-View Prototype vs. Commercial Platform

| Capability Dimension | Current MVP Prototype (Verified in Wave 2 Audit) | Commercial Platform Target Scope (Global Core + Local Packs) | Audit Gaps Closed |
|---|---|---|---|
| **Identity, Tenancy & Governance** | Unauthenticated localhost workbench; no Spring Security; caller-supplied `tenantId`, `role`, and `approvedBy`; `FORCE RLS` on 1 of 15 tables (`rag.knowledge_chunks`); global singleton LLM settings row (`id = 1`). | Enterprise OIDC/SAML 2.0 SSO, SCIM, RBAC/ABAC, tenant-scoped API keys & mTLS; **Org -> Workspace -> BaaS Sponsor/Program hierarchy**; `FORCE RLS` (`NOBYPASSRLS`) across 100% of tenant tables; cryptographic 4-eyes Maker-Checker (`author != approver != activator`) with immutable transition history. | `GAP-01`, `GAP-02`, `GAP-03`, `GAP-04` |
| **Regulatory Ingestion & Horizon** | Manual upload of local circular PDFs or static YAML files (`3` files, `7` rules in `rule-packs/`); arbitrary filesystem path read via `yamlPath`/`file_path`. | Automated Regulatory Horizon monitors across Indian (RBI, SEBI, MeitY, IRDAI, IFSCA) and global (CFPB, OCC, Fed, EBA, FCA, MAS, ADGM, SAMA) feeds; circular change detection, impact triage, and auto-staged `DRAFT` AST diffs; zero filesystem path APIs. | `GAP-07`, `GAP-17` |
| **Rule Engine & Pack Registry** | Java 25 sealed `RuleNode` AST (11 ops) + sandboxed CEL leaf; bitemporal GiST exclusion; hardcoded 27-field Indian schema & 5-state allowlist (`MH, KA, DL, TN, GJ`); `qwen2.5:7b` compile boundary accuracy `38.89%`. | **Signed Jurisdiction Pack Registry** (Ed25519-signed versioned packs); data-driven JSON Schema Draft 2020-12 Fact Schemas per pack; Visual + AST + plain-English Rule Authoring Studio; Z3 conflict/overlap/equivalence verification with explicit `EXACT` vs. `OVER_APPROXIMATED` coverage reporting. | `GAP-13`, `GAP-16`, `GAP-17`, `GAP-18` |
| **Real-Time Decisioning & Math** | Synchronous `/api/v1/rules/evaluate` without auth/idempotency/SLA; `AprCalculator` uses IEEE-754 `double` bisection assuming equal monthly nominal IRR (`r * 12`) only. | Low-latency **Pre-Disbursal & Transaction Gate** (<50 ms engine core / <150 ms p99 API, idempotency keys, SDKs, signed webhooks); pluggable arbitrary-precision `BigDecimal` math kernels (RBI Nominal IRR, US Reg Z Appendix J Actuarial APR, EU CCD Effective Compound APR, Sharia Murabaha/Tawarruq profit rates). | `GAP-11`, `GAP-14`, `GAP-17` |
| **Document & Disclosure Auditing** | Single-document text/PDF audit with pre-flatten `pypdfium2` IPI guard and span verification, but broken `/tmp` path passing in Docker, 12,000-char truncation, and hardcoded 23-field Indian extractor. | **Omnichannel Document & Marketing Disclosure Auditing** (KFS, Loan Agreements, Schumer Boxes, SECCI, Privacy Notices, App Screens, Ads); multi-document packet cross-checking; sliding-window long-document chunking; object-store streaming upload; dynamic pack-driven extraction; sovereign/BYOK LLM gateway with strict air-gap lock. | `GAP-06`, `GAP-09`, `GAP-13`, `GAP-15` |
| **Portfolio & Ledger Batch Engine** | Keyset + `CopyManager` batch runner (32,771 verdicts/sec in 81 MiB heap) + CWE-1236 CSV export, but synchronous Tomcat execution, heap-buffered CSV import/export, and raw unencrypted PII written to `mapping_quarantine_rows`. | Durable async batch pipelines (S3/GCS/Azure Blob, SFTP, Snowflake/BigQuery, Kafka, LOS/LMS adapters); streaming CSV ingest/export; encrypted/redacted quarantine with TTL; scheduled drift detection, automated Change-Diff regression replay, and counterfactual 1M-loan draft-circular simulation. | `GAP-10`, `GAP-11`, `GAP-17`, `GAP-18` |
| **Exception & Remediation Workflow** | Immutable `cases.document_audits` and `record_verdicts` records only; no case assignment, SLAs, waivers, or ticketing integrations. | Full **Exception Case Management**: every `FAIL`/`INDETERMINATE` opens a trackable Case with assignee, severity, SLA timer, Z3 minimal remediation suggestions, time-bounded dual-approved **Waivers / Compensating Controls**, and bi-directional Jira/ServiceNow/Slack/Webhook escalation. | `GAP-17` |
| **Privacy Vault & Data Residency** | AES-256-GCM PII vault with crypto-shredding concept, but unconditional hardcoded dev KEK fallback, unauthenticated PII decryption, caller-spoofable `asOfDate` retention bypass, no GCM AAD or `kek_version`. | Regional sovereign PII Vaults (India/EU/UK/SG/UAE/US); Cloud KMS/HSM envelope encryption (BYOK/HYOK) with GCM AAD & key rotation; server-clock statutory retention-vs-erasure precedence (DPDP §12 vs. PMLA/RBI 5-yr hold, GDPR Art. 17); audited break-glass DPO reveal only. | `GAP-05`, `GAP-10` |
| **Audit Ledger & Regulator Proof** | WORM triggers on `audit_events` + RFC 8785 JCS + local POSIX Tessera C2SP sidecar, but unauthenticated port `8090`, plaintext Ed25519 key on disk, manual anchoring only, no offline verification bundle. | Authenticated KMS/HSM-backed Tessera anchoring over WORM Object Lock storage + external C2SP witness co-signing; automated outbox continuous anchoring; WORM triggers on anchor tables; one-click **Offline `.kfsproof` Attestation Bundle + Verification CLI**; time-boxed **Regulator Clean Room Portal**. | `GAP-08`, `GAP-17`, `GAP-18` |
| **Policy Q&A & Commercial Control** | Bitemporal hybrid RAG with ASCII feature-hashing embedder, English FTS, hardcoded Indian rule regex, and turn-2+ uncited follow-up bypass; zero metering, billing, CI/CD, or K8s packaging. | Multilingual semantic + lexical hybrid RAG with JWT-derived RLS (`role_acl` in SQL), dynamic tenant rule matching, and mandatory citations on every turn; **Commercial Control Plane** (metering, pack entitlements, plan quotas, billing hooks, deployment-mode enforcement: SaaS / Dedicated Region / Customer VPC / Sovereign Air-Gap). | `GAP-03`, `GAP-06`, `GAP-12`, `GAP-15`, `GAP-17` |

---

## 2. Ubiquitous Language & Commercial Glossary

Following Domain-Driven Design discipline, every bounded context, API contract, database table, and UI surface MUST use the exact canonical terms below. Overloaded informal terms (such as "account", "company", "audit", "rule", or "log") are retired in favor of unambiguous domain concepts.

### 2.1 Core Commercial Glossary

- **Organization (Tenant)**: The top-level legal and billing entity contracting with Code-as-Auditor (e.g., an NBFC, Payment Aggregator, BaaS Sponsor Bank, or multinational FinTech group). Owns identity provider bindings, data residency region pinning, commercial subscription entitlements, and cryptographic KMS root configuration.
- **Workspace**: An isolated operational boundary within an Organization representing a business unit, subsidiary legal entity, deployment environment (`PRODUCTION`, `STAGING`, `SANDBOX`), or regulatory perimeter (e.g., `India NBFC Lending — Production` vs. `GIFT City IFSCA — Production`).
- **Program (Sub-Tenant)**: A child Workspace managed under a parent Organization in a **BaaS Sponsor Bank -> FinTech Partner** or **Co-Lending RE -> LSP** hierarchy. A Program inherits mandatory non-overridable baseline rules (*Sponsor Master Rules*) from its Parent Organization while maintaining strict data isolation so sibling Programs can never observe one another's documents, portfolios, or exceptions.
- **Jurisdiction Pack**: A versioned, Ed25519-signed, immutable regulatory bundle targeting a specific regulator, statute, or vertical (e.g., `IN-RBI-DIGITAL-LENDING-2025@2.4.0`, `US-CFPB-TILA-REGZ@1.2.0`, `EU-AI-ACT-CREDIT@1.0.0`). Contains a signed Manifest, Applicability Taxonomy, Fact Schema Registry, declarative `RuleNode` ASTs, Math Kernel bindings, Crosswalk Equivalence edges, and a deterministic Regression Fixture Suite.
- **Locale Pack**: A pluggable regional formatting and computation module bound to one or more Jurisdiction Packs. Defines ISO 4217 currency normalization, date/calendar conventions, national/tax identifier validators, day-count conventions, financial math calculators, and multilingual text tokenization/embedding profiles.
- **Fact Schema**: A versioned JSON Schema (Draft 2020-12) specification attached to a Jurisdiction Pack defining the canonical typed fields (decimals, currencies, ISO dates, enums, schedules, document clauses) required to evaluate rules in that pack without hardcoding field names in engine source code.
- **Rule Catalog**: The durable, tenant-visible registry of logical compliance obligations (`rule_id`, regulatory authority, statutory citation, applicability scope, severity, ownership) independent of point-in-time wording changes.
- **Rule Version**: An immutable, bitemporal snapshot of a specific Rule Catalog entry (`rule_id + version_number + valid_period + ast_json + status`). A Rule Version progresses strictly through `DRAFT -> REVIEW_PENDING -> APPROVED -> ACTIVE -> SUPERSEDED | REPEALED`. Only one `ACTIVE` Rule Version per `(workspace_id, rule_id)` may occupy any instant in `valid_period`.
- **Evidence Envelope**: The tamper-evident, normalized input artifact evaluated by the deterministic engine. For real-time or batch evaluations, it contains normalized canonical facts, Fact Schema version, and pseudonymized subject reference; for document/omnichannel audits, it additionally carries document SHA-256 hashes, pre-flatten IPI clearance results, and verbatim character-offset source spans.
- **Compliance Decision**: The deterministic, immutable verdict produced by evaluating an Evidence Envelope against a resolved set of `ACTIVE` Rule Versions at an explicit `effective_date` and `EvaluationContext`. Every Compliance Decision carries one of two execution modes—**Pre-Disbursal Gate** (synchronous preventive control executed before funds disburse, an account opens, or a disclosure publishes) or **Post-Hoc Audit** (asynchronous detective control executed over documents, portfolios, or historical replays)—and resolves to exactly one outcome per rule: `PASS`, `FAIL`, `INDETERMINATE`, `NOT_APPLICABLE_EXEMPT`, or `NOT_APPLICABLE_OUT_OF_SCOPE`.
- **Exception Case**: A mutable, auditable operational work item automatically opened whenever a Compliance Decision yields `FAIL` or `INDETERMINATE` (or when a pre-flatten IPI threat is detected). Tracks severity, owner, root cause, Z3 minimal remediation suggestions, external ticket links, remediation evidence, and SLA countdown until lawful closure.
- **Waiver (Compensating Control)**: A formally justified, time-bounded, dual-approved temporary exception allowing a specific Exception Case (or narrow Rule/Workspace scope) to proceed despite a non-critical `FAIL` or `INDETERMINATE`, conditioned on documented mitigating controls and an explicit hard `expires_at` timestamp after which the Exception Case automatically re-opens. Waivers are prohibited on non-waivable statutory hard-stops (e.g., IPI attack detection, unverified sanction/usury hard caps where flagged `waivable = false`).
- **Remediation SLA**: A policy-defined, severity-indexed countdown timer attached to an Exception Case (e.g., `CRITICAL`: 4 hours, `HIGH`: 24 hours, `MEDIUM`: 5 business days, `LOW`: 15 business days) that triggers automated escalation (CCO, CRO, Sponsor Bank Officer, Slack/PagerDuty/ServiceNow) upon warning or breach.
- **Statutory Retention Hold**: A server-clock-enforced legal lock (`retain_until_utc`) attached to a vaulted PII record derived from mandatory statutory record-keeping rules (e.g., 5 years under PMLA/RBI Master Directions) that lawfully overrides and blocks premature erasure requests under DPDP §12 or GDPR Art. 17 until expiration.
- **Crypto-Shredding Erasure**: The irreversible destruction of a subject's per-record Data Encryption Key (DEK) inside the regional Privacy Vault once no active Statutory Retention Hold applies—rendering encrypted PII permanently unrecoverable while leaving zero-PII Compliance Decisions, JCS hash chains, and Tessera Merkle proofs mathematically intact.
- **Proof Receipt**: The compact cryptographic record binding a Compliance Decision, Rule Activation, Waiver, or Erasure Event to its RFC 8785 JCS canonical hash, preceding hash-chain link, Tessera C2SP signed tree head (checkpoint), and RFC 6962 Merkle inclusion proof.
- **Attestation Bundle (`.kfsproof` / Audit Pack)**: A self-contained, regulator-ready archive exported for an audit window, batch, loan packet, or BaaS Program. Bundles zero-PII Evidence Envelopes, pinned Rule Version ASTs & statutory citations, Compliance Decisions, Exception/Waiver resolutions, Proof Receipts, and signer verification keys so an external examiner can verify integrity completely offline via an open-source Verification CLI.

### 2.2 Precision Guardrails (Retired Ambiguities)
- **Do NOT call a Compliance Decision an "Audit Log"**: A *Compliance Decision* is a domain verdict produced by the engine; an *Audit Event* is the immutable cryptographic ledger entry recording that a decision, approval, reveal, or erasure occurred.
- **Do NOT confuse `tenant_id` with `company_id`**: `organization_id` identifies the contracting tenant; `workspace_id` identifies the operational/program boundary; `program_id` is a specialization of Workspace under a Sponsor Bank. Free-text `company_id` strings are eliminated in favor of authenticated UUIDs bound to JWT claims and RLS.
- **Do NOT confuse `effective_date` with `recorded_at`**: `effective_date` is the *valid-time* date determining which historical or active Rule Version governed a transaction (e.g., a loan originated on `2025-06-15`); `recorded_at` is the immutable *transaction-time* UTC server timestamp when the system recorded the event.
- **Do NOT confuse a Rule Catalog entry with a Jurisdiction Pack**: A *Jurisdiction Pack* is a signed vendor/regulatory distribution artifact; installing a Pack populates or proposes versioned updates into a Workspace's *Rule Catalog* subject to local Maker-Checker activation.

---

## 3. Domain Model & Bounded Contexts

### 3.1 Strategic Context Map (10 Commercial Bounded Contexts)

```mermaid
flowchart LR
    BC1["BC1: Identity, Tenancy & BaaS Hierarchy"]
    BC2["BC2: Regulatory Horizon & Feed Intelligence"]
    BC3["BC3: Signed Jurisdiction Pack Registry & Rule Studio"]
    BC4["BC4: Real-Time Pre-Disbursal & Tx Decisioning Gate"]
    BC5["BC5: Omnichannel Document & Disclosure Auditing"]
    BC6["BC6: Continuous Portfolio & Ledger Batch Monitoring"]
    BC7["BC7: Exception Case, Waivers & Remediation"]
    BC8["BC8: Privacy Vault & Cross-Border Residency"]
    BC9["BC9: Cryptographic Audit Ledger & Regulator Clean Room"]
    BC10["BC10: Grounded Policy Intelligence & Control Plane"]

    BC1 -->|"OHS/JWT Claims & RLS Scope"| BC3
    BC1 -->|"OHS/AuthN, Program Hierarchy"| BC4
    BC1 -->|"OHS/AuthN & Policy ACL"| BC10
    BC1 -->|"OHS/Break-Glass DPO AuthZ"| BC8
    BC1 -->|"OHS/Time-Boxed Examiner Grants"| BC9

    BC2 -->|"Customer-Supplier: Circular Diffs & Staged Drafts"| BC3
    BC2 -->|"Published Language: Verified Reg Corpus"| BC10

    BC3 -->|"Published Language: Active Signed ASTs & Schemas"| BC4
    BC3 -->|"Published Language: Pack Extraction Schemas & ASTs"| BC5
    BC3 -->|"Published Language: Active ASTs & Change-Diff Specs"| BC6
    BC3 -->|"Published Language: Retention Rules"| BC8
    BC3 -->|"Published Language: Approved Reg & Policy Graph"| BC10

    BC4 -->|"Domain Events: Gate FAIL / INDETERMINATE"| BC7
    BC5 -->|"Domain Events: Doc/IPI FAIL / INDETERMINATE"| BC7
    BC6 -->|"Domain Events: Batch Drift & Regression Exceptions"| BC7

    BC4 -->|"ACL: Pseudonymize Subject PII"| BC8
    BC5 -->|"ACL: Vault Extracted PII"| BC8
    BC6 -->|"ACL: Vault Batch & Quarantine PII"| BC8

    BC3 -->|"Event Stream: Lifecycle & Pack Events"| BC9
    BC4 -->|"Event Stream: Zero-PII Gate Verdicts"| BC9
    BC5 -->|"Event Stream: Zero-PII Doc Verdicts"| BC9
    BC6 -->|"Event Stream: Batch & Diff Summaries"| BC9
    BC7 -->|"Event Stream: Case, Waiver & Closure Proofs"| BC9
    BC8 -->|"Event Stream: Vault Access & Crypto-Shred Receipts"| BC9

    BC4 -->|"Metering Events"| BC10
    BC5 -->|"Metering Events"| BC10
    BC6 -->|"Metering Events"| BC10
    BC10 -->|"Entitlement & Deployment Mode Guards"| BC3
    BC10 -->|"Entitlement & Air-Gap Enforcement"| BC5
```

**Context Integration Patterns:**
- **Open Host Service (OHS) + Published Language (PL):** `BC1` (signed JWT/mTLS identity tokens carrying immutable `org_id`, `workspace_id`, `parent_org_id`, `roles[]`) and `BC3` (immutable versioned `RuleNode` ASTs + Fact Schemas) serve all downstream contexts via strictly versioned contracts.
- **Anti-Corruption Layer (ACL):** `BC4`, `BC5`, and `BC6` interact with `BC8` (Privacy Vault) strictly through an ACL that converts raw customer identifiers into opaque vault tokens (`vault_tok_*`) and HMAC pseudonyms before any Compliance Decision or Audit Event is persisted—enforcing the zero-PII boundary across contexts.
- **Event-Driven Outbox to `BC9` (Audit Ledger):** All state-changing contexts write zero-PII canonical domain events into transactional outboxes consumed by `BC9` for hash-chaining and asynchronous Tessera C2SP anchoring, eliminating synchronous latency coupling on the <50 ms decision path.

---

### 3.2 Detailed Specification of the 10 Commercial Bounded Contexts

#### BC1: Identity, Tenancy & BaaS Hierarchy
- **Commercial Purpose:** Establishes cryptographic trust boundaries across multi-tenant SaaS, Dedicated Cloud, Customer VPC, and BaaS Sponsor Bank -> FinTech Partner hierarchies (`GAP-01`, `GAP-02`, `GAP-03`, `GAP-04`).
- **Core Aggregates:**
  - `Organization` (root): `org_id`, `residency_region`, `deployment_mode`, `idp_config` (OIDC/SAML 2.0/SCIM), `kms_key_ref`, `status`.
  - `Workspace` (root): `workspace_id`, `org_id`, `parent_workspace_id` (nullable; non-null for BaaS Program sub-tenants), `environment`, `active_jurisdictions[]`, `sponsor_inheritance_mode`.
  - `Principal` (root): `principal_id`, `org_id`, `type` (`HUMAN_USER`, `SERVICE_API_KEY`, `MTLS_CLIENT`, `EXTERNAL_EXAMINER`), `role_bindings[]`, `abac_attributes` (jurisdiction, business line, clearance), `mfa_verified`.
  - `ApprovalPolicy` (root): Maker-checker rules specifying required distinct roles and quorum (e.g., `1 RULE_AUTHOR + 1 LEGAL_APPROVER + 1 COMPLIANCE_ACTIVATOR` or 2-of-3 quorum for high-severity waivers).
- **Domain Invariants:**
  1. Every database query executes under a `NOBYPASSRLS` application role with transaction-local `app.org_id`, `app.workspace_id`, and `app.principal_roles` set exclusively from a verified JWT or mTLS certificate—never from client request bodies or query parameters.
  2. A BaaS Program Workspace (`parent_workspace_id != null`) may read inherited *Sponsor Master Rules* marked `inheritable = true` but may NEVER weaken, repeal, or bypass them, nor read any sibling Program's data.
  3. Maker-Checker separation is cryptographically enforced: `created_by`, `approved_by`, and `activated_by` are immutable columns populated from JWT `sub`, with invariant `approved_by != created_by` (and optionally `activated_by != approved_by` in strict 3-eyes mode).
  4. External Examiner principals MUST have an explicit `expires_at` timestamp, read-only permissions, and scope pinned to specific `workspace_id`(s) and audit windows.
- **State Machine (`Workspace` / `BaaS Program` Lifecycle):**
  `PROVISIONING -> ACTIVE -> SUSPENDED_COMPLIANCE_HOLD -> OFFBOARDING -> ARCHIVED` (where `SUSPENDED_COMPLIANCE_HOLD` immediately rejects Pre-Disbursal Gate approvals while preserving read-only audit access).
- **Published Events:** `WorkspaceProvisioned`, `ProgramLinkedToSponsor`, `PrincipalRoleChanged`, `ApiKeyRotated`, `ExaminerGrantIssued`.

#### BC2: Regulatory Horizon & Feed Intelligence
- **Commercial Purpose:** Eliminates manual regulatory PDF watching by continuously monitoring official central, sectoral, and state regulators globally, computing clause-level diffs, and triaging impact before effective dates arrive (`GAP-17`).
- **Core Aggregates:**
  - `RegulatorFeedSource` (root): `source_id`, `regulator_code` (RBI, SEBI, IRDAI, IFSCA, MeitY, CFPB, OCC, Fed, EBA, FCA, MAS, ADGM, DFSA, CBUAE, SAMA), `feed_type` (Gazette RSS, official portal scraper, licensed horizon feed), `poll_schedule`, `verification_hash`.
  - `RegulatoryInstrument` (root): `instrument_id`, `regulator_code`, `circular_ref`, `jurisdiction_code`, `published_at`, `effective_from`, `consultation_deadline`, `raw_artifact_sha256`, `clauses[]` (structured section hierarchy).
  - `HorizonImpactAlert` (root): `alert_id`, `instrument_id`, `affected_pack_ids[]`, `affected_rule_ids[]`, `change_classification` (`NEW_OBLIGATION`, `AMENDMENT`, `CLARIFICATION`, `REPEAL`, `CONSULTATION_DRAFT`), `triage_status`, `assignee_id`.
- **Domain Invariants:**
  1. Every ingested circular is content-addressed (`SHA-256`) and immutable; amendments create a linked successor `RegulatoryInstrument` with explicit `amends_instrument_id` lineage rather than mutating the original text.
  2. Horizon ingestion NEVER auto-activates production rules; it may only generate `HorizonImpactAlert`s and stage `DRAFT` candidate amendments in `BC3`.
  3. In `SOVEREIGN_AIRGAP` deployment mode, live internet scrapers are hard-disabled; `RegulatoryInstrument` updates enter exclusively via cryptographically signed offline bundle import.
- **State Machine (`HorizonImpactAlert`):**
  `DETECTED -> TRIAGING -> IMPACT_ASSESSED -> DRAFT_STAGED -> RESOLVED` (or `DISMISSED_NOT_APPLICABLE` with mandatory written rationale).
- **Published Events:** `CircularIngested`, `ClauseDiffComputed`, `ImpactAlertRaised`, `DraftRuleAmendmentRequested`.

#### BC3: Signed Jurisdiction Pack Registry & Rule Authoring Studio
- **Commercial Purpose:** Serves as the single source of truth for declarative, signed Jurisdiction Packs, pack-specific Fact Schemas, visual/AST/plain-English rule authoring, Z3 formal verification, and bitemporal rule lifecycle management (`GAP-04`, `GAP-07`, `GAP-13`, `GAP-16`, `GAP-17`).
- **Core Aggregates:**
  - `JurisdictionPack` (root): `pack_id`, `version` (SemVer), `jurisdiction_taxonomy` (`country_code`, `subdivision_code`, `regulator_code`, `entity_tiers[]`), `locale_pack_id`, `fact_schema_id`, `ed25519_signature`, `signer_key_id`, `rule_templates[]`, `regression_fixtures[]`.
  - `FactSchema` (root): `schema_id`, `version`, `json_schema_2020_12`, `pii_field_paths[]` (drives automatic vaulting in `BC8`), `math_field_bindings[]`.
  - `RuleCatalogEntry` (root): `workspace_id`, `rule_id`, `pack_origin_id`, `statutory_citations[]`, `applicability_predicate`, `severity`, `waivable` (boolean), `is_sponsor_mandatory` (boolean), `versions[]`.
  - `RuleVersion` (entity within `RuleCatalogEntry`): `version_id`, `ast_json` (validated closed `RuleNode` AST + bounded CEL leaf), `valid_period` (`daterange`), `z3_verification_report` (`CONSISTENT`, `CONFLICT_DETECTED`, `REGRESSION_FOUND`, plus `EXACT` vs. `OVER_APPROXIMATED` coverage tag), `status`, `created_by`, `approved_by`, `activated_by`.
- **Domain Invariants:**
  1. No Jurisdiction Pack can be imported or installed unless its Ed25519 cryptographic signature verifies against a pinned trusted publisher key and 100% of its bundled `regression_fixtures[]` pass deterministically.
  2. Non-overlapping active intervals: PostgreSQL GiST exclusion constraint guarantees at most one `ACTIVE` `RuleVersion` per `(workspace_id, rule_id)` for any overlapping `valid_period`.
  3. Every `RuleVersion` must pass static AST schema/depth validation (`maxAstDepth <= 32`, closed operator set, `BigDecimal` precision/scale guards) and Z3 consistency check against co-active rules in the workspace before entering `APPROVED`. Unresolved Z3 `UNSAT` conflicts block activation unless an explicit statutory precedence rule (e.g., `PMLA_5YR overrides DPDP_ERASURE`) is declared and dual-approved.
  4. `approved_by != created_by` is mandatory for transitioning `REVIEW_PENDING -> APPROVED`; LLM-compiled drafts always enter `DRAFT` or `REVIEW_PENDING` and can never enter `ACTIVE` directly.
- **State Machine (`RuleVersion`):**

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Manual Author / LLM Draft / Horizon Stage
    DRAFT --> REVIEW_PENDING: Submit + Static AST & Z3 Check Pass
    REVIEW_PENDING --> DRAFT: Reject with Review Notes
    REVIEW_PENDING --> APPROVED: Legal Approver Sign-Off (approver != author)
    APPROVED --> ACTIVE: Compliance Activation (Cache Evict + Audit Anchor)
    ACTIVE --> SUPERSEDED: New Version Activated for Subsequent Period
    ACTIVE --> REPEALED: Statutory Repeal (Dual Sign-Off)
    SUPERSEDED --> [*]
    REPEALED --> [*]
```

- **Published Events:** `JurisdictionPackInstalled`, `RuleVersionSubmitted`, `RuleVersionApproved`, `RuleVersionActivated`, `RuleVersionRepealed`, `Z3ConflictDetected`.

#### BC4: Real-Time Pre-Disbursal & Transaction Decisioning Gate
- **Commercial Purpose:** Provides sub-50 ms deterministic engine evaluation (<150 ms end-to-end API p99) so LOS/LMS, Payment Switches, Checkout UIs, and BaaS Core Ledgers prevent non-compliant loans, fees, or transactions *before* execution rather than discovering breaches months later (`GAP-11`, `GAP-14`, `GAP-17`).
- **Core Aggregates:**
  - `GateDecision` (root): `decision_id`, `idempotency_key`, `workspace_id`, `program_id`, `effective_date`, `evaluation_context` (`country_code`, `subdivision_code`, `regulator_code`, `entity_tier`, `currency_code`, `product_type`), `evidence_envelope_hash`, `subject_pseudonym`, `gate_action` (`ALLOW`, `BLOCK`, `HOLD_FOR_REVIEW`), `rule_verdicts[]`, `math_trace` (recomputed APR/profit rate/tolerance delta), `latency_ms`.
  - `MathKernelRegistry` (value/service boundary): Deterministic arbitrary-precision `BigDecimal` calculators selectable by Jurisdiction/Locale Pack (`RBI_NOMINAL_IRR`, `US_REG_Z_ACTUARIAL`, `EU_CCD_EFFECTIVE_APR`, `SHARIA_PROFIT_RATE`, `PENAL_CHARGE_CAP`, `DLG_PORTFOLIO_CAP`).
- **Domain Invariants:**
  1. **Zero LLM Calls on the Critical Path:** `BC4` NEVER invokes an LLM or external network dependency during `evaluate()`. It executes strictly against in-memory Caffeine-cached `(workspace_id, effective_date)` signed ASTs and `BigDecimal` math kernels.
  2. **Deterministic Idempotency:** Identical `(workspace_id, idempotency_key)` requests return the exact cached `GateDecision` without duplicate evaluation or duplicate Exception Case creation.
  3. **Fail-Closed Gate Policy:** If any applicable mandatory rule returns `FAIL` or `INDETERMINATE` (missing required field, unknown jurisdiction tier, unparseable currency/date), `gate_action` resolves to `BLOCK` or `HOLD_FOR_REVIEW`—never `ALLOW`—unless an active, unexpired `Waiver` from `BC7` explicitly covers that exact rule and scope.
  4. **Exact Arithmetic Precision:** All monetary, rate, and schedule calculations use `BigDecimal` with explicit day-count conventions (`ACT/365`, `ACT/360`, `30/360`) and regulatory rounding rules; IEEE-754 `double` is forbidden in financial math loops (`GAP-14`).
- **State Machine (`GateDecision`):** Immutable single-state creation (`RECORDED`) with optional async webhook delivery state (`WEBHOOK_PENDING -> WEBHOOK_DELIVERED | WEBHOOK_DEAD_LETTERED`).
- **Published Events:** `GateDecisionRecorded`, `GateBlockedTransaction`, `GateIndeterminateHold`, `GateMeteringEvent`.

#### BC5: Omnichannel Document & Marketing Disclosure Auditing
- **Commercial Purpose:** Audits customer-facing disclosures across PDFs, DOCX, HTML, mobile app screens, ads, and multi-document loan packets (e.g., cross-checking KFS against Sanction Letter and Loan Agreement) with zero silent hallucinations and pre-flatten prompt-injection immunity (`GAP-06`, `GAP-09`, `GAP-13`, `GAP-15`).
- **Core Aggregates:**
  - `DocumentPacket` (root): `packet_id`, `workspace_id`, `packet_type` (`LOAN_DISBURSAL_PACKET`, `MERCHANT_ONBOARDING_KIT`, `MARKETING_CAMPAIGN`, `PRIVACY_DISCLOSURE_SET`, `VENDOR_TPRM_CONTRACT`), `documents[]` (object-store encrypted refs + `SHA-256`), `pack_ids[]`, `effective_date`, `job_status`.
  - `DocumentAuditResult` (entity): `audit_id`, `document_id`, `ipi_security_report` (pre-flatten `pypdfium2` scan: JS/OpenAction, invisible `Tr 3` text, white-on-white, `<2.5pt` micro-text, off-page boxes), `extracted_facts[]` (dynamically driven by pack `FactSchema` with verbatim character offsets & page coordinates), `cross_document_discrepancies[]`, `rule_verdicts[]`, `overall_status`.
- **Domain Invariants:**
  1. **Pre-Flatten IPI Gate:** Every PDF/document undergoes pre-flattening security inspection before OCR/LLM extraction. Any detected IPI payload immediately flags `IPI_THREAT_DETECTED`, fails closed (`FAIL`/`INDETERMINATE`), and opens a `CRITICAL` non-waivable Exception Case.
  2. **Verbatim Span Grounding:** Every LLM-extracted fact MUST match a verified substring span in the datamarked document text. Ungrounded extractions are discarded and treated as missing fields (`INDETERMINATE`), never passed to AST evaluation as truth.
  3. **No Silent Truncation:** Documents exceeding model context windows are processed via section-aware sliding-window chunking with cross-chunk fact reconciliation—eliminating the 12,000-character truncation ceiling (`GAP-15`).
  4. **Sovereign Air-Gap Lock:** When `Organization.deployment_mode == SOVEREIGN_AIRGAP`, outbound BYOK/cloud LLM dispatch is hard-rejected at both API gateway and inference worker boundaries (`GAP-06`).
  5. **Zero Local Filesystem Paths:** Documents enter strictly via streaming upload or tenant-scoped encrypted object storage keys (`GAP-07`, `GAP-09`).
- **State Machine (`DocumentPacket` Async Job):**
  `UPLOADED -> IPI_SCANNING -> EXTRACTING_CHUNKS -> VERIFYING_SPANS -> EVALUATING_AST -> COMPLETED | FAILED_SYSTEM_ERROR` (with `IPI_QUARANTINED` terminal flag if malicious PDF payloads are found).
- **Published Events:** `DocumentPacketAudited`, `IpiThreatDetected`, `CrossDocumentMismatchFound`, `DocumentAuditMeteringEvent`.

#### BC6: Continuous Portfolio & Ledger Batch Monitoring
- **Commercial Purpose:** Replaces 1% manual Excel sampling with 100% population auditing across loan portfolios, PA escrow ledgers, BaaS FBO subledgers, and historical Change-Diff / counterfactual simulations (`GAP-10`, `GAP-11`, `GAP-17`, `GAP-18`).
- **Core Aggregates:**
  - `DataConnector` (root): `connector_id`, `workspace_id`, `source_type` (`CSV_STREAM`, `S3_GCS_AZURE_BLOB`, `SFTP`, `SNOWFLAKE`, `BIGQUERY`, `KAFKA_TOPIC`, `LOS_LMS_API`), `mapping_spec_id` (bounded JSONata mapping validated against pack `FactSchema`), `schedule_cron`, `credential_vault_ref`.
  - `BatchAuditJob` (root): `batch_id`, `workspace_id`, `connector_id`, `pack_versions[]`, `effective_date`, `execution_mode` (`LIVE_AUDIT`, `CHANGE_DIFF_REPLAY`, `COUNTERFACTUAL_SIMULATION`), `total_records`, `pass_count`, `fail_count`, `indeterminate_count`, `quarantined_count`, `drift_metrics`.
  - `ChangeDiffRun` (root): `diff_run_id`, `workspace_id`, `baseline_rule_version_id`, `candidate_rule_version_id`, `parent_batch_id`, `status_transitions_summary` (`PASS->FAIL`, `FAIL->PASS`, `PASS->INDETERMINATE`), `revenue_impact_estimate`.
- **Domain Invariants:**
  1. **Zero Raw PII in Staging or Quarantine:** All PII columns defined by `FactSchema.pii_field_paths[]` are vaulted via `BC8` before canonical record persistence. Malformed rows written to quarantine store ONLY row index, schema error code, and an encrypted vault reference with a strict TTL—never raw plaintext CSV lines (`GAP-10`).
  2. **Bounded Memory & Async Execution:** All batch ingestions, Keyset evaluations, Change-Diff replays, and CWE-1236-safe CSV/Parquet exports execute asynchronously via durable job workers using constant-memory streaming (`InputStream` / `StreamingResponseBody` / Keyset cursors)—never buffered in web-request heap (`GAP-11`).
  3. **Immutable Lineage:** Every `ChangeDiffRun` pins exact `(baseline_version_id, candidate_version_id, parent_batch_id)` so counterfactual and `v1 -> v2` amendment impacts are 100% reproducible.
- **State Machine (`BatchAuditJob`):**
  `QUEUED -> INGESTING_MAPPING -> EVALUATING_KEYSET -> AGGREGATING_EXCEPTIONS -> COMPLETED | COMPLETED_WITH_QUARANTINE | FAILED`.
- **Published Events:** `BatchJobCompleted`, `PortfolioDriftAlertRaised`, `ChangeDiffCompleted`, `BatchMeteringEvent`.

#### BC7: Exception Case Management, Waivers & Remediation Workflows
- **Commercial Purpose:** Turns passive red/amber audit findings into closed-loop, regulator-defensible operational remediation with enforced SLAs, dual-approved time-bounded waivers, Z3 fix guidance, and enterprise ticketing sync (`GAP-17`).
- **Core Aggregates:**
  - `ExceptionCase` (root): `case_id`, `workspace_id`, `program_id`, `origin_type` (`GATE_DECISION`, `DOCUMENT_AUDIT`, `BATCH_RECORD`, `IPI_ALERT`, `PORTFOLIO_DRIFT`), `origin_ref_id`, `rule_id`, `rule_version_id`, `verdict_outcome` (`FAIL` | `INDETERMINATE`), `severity` (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), `sla_due_at`, `assignee_id`, `z3_remediation_suggestions[]` (minimal concrete field adjustments respecting `immutableFields`), `external_ticket_refs[]` (Jira/ServiceNow), `remediation_evidence_refs[]`, `status`.
  - `WaiverRequest` (root): `waiver_id`, `case_id`, `workspace_id`, `rule_id`, `justification`, `compensating_control_description`, `requested_by`, `approvers[]` (quorum of distinct `COMPLIANCE_OFFICER` / `CRO` / `SPONSOR_RISK_OFFICER`), `expires_at`, `status`.
- **Domain Invariants:**
  1. **Zero Silent Failures:** Every `FAIL`, `INDETERMINATE`, or `IPI_THREAT_DETECTED` verdict in `PRODUCTION` automatically creates or links to an `ExceptionCase` (grouped via configurable deduplication policy for high-volume batch findings so 50,000 identical KFS template bugs open 1 root-cause campaign case with 50,000 linked records rather than flooding queues).
  2. **Non-Waivable Hard Stops:** Rules flagged `waivable = false` (e.g., IPI payload attacks, statutory usury caps, zero penal-charge capitalization mandates) CANNOT have a `WaiverRequest` approved.
  3. **Mandatory Waiver Expiration & Dual Control:** Every `WaiverRequest` must have `expires_at <= now + max_waiver_days` (default 90 days), `approver != requester`, and documented compensating controls. Upon reaching `expires_at`, the waiver automatically transitions to `EXPIRED` and re-opens the linked `ExceptionCase` if unresolved.
  4. **Verified Remediation Closure:** Transitioning an `ExceptionCase` to `REMEDIATED_CLOSED` requires either a linked passing re-evaluation (`GateDecision` / `DocumentAuditResult` / `BatchAuditJob`) or verified remediation evidence signed off by an authorized reviewer.
- **State Machine (`ExceptionCase` & `WaiverRequest`):**

```mermaid
stateDiagram-v2
    [*] --> OPEN: FAIL / INDETERMINATE / IPI Verdict
    OPEN --> IN_TRIAGE: Assign Owner / Sync Jira-ServiceNow
    IN_TRIAGE --> REMEDIATION_IN_PROGRESS: Apply Z3 Guidance / Fix Source
    IN_TRIAGE --> WAIVER_PENDING: Request Compensating Control Waiver
    WAIVER_PENDING --> WAIVED_ACTIVE: Dual Sign-Off (waivable=true & expires_at set)
    WAIVER_PENDING --> IN_TRIAGE: Waiver Rejected
    WAIVED_ACTIVE --> OPEN: Waiver Expired Before Remediation
    REMEDIATION_IN_PROGRESS --> VERIFICATION_PENDING: Submit Re-Audit / Evidence
    VERIFICATION_PENDING --> REMEDIATED_CLOSED: Re-Evaluation PASS Verified
    VERIFICATION_PENDING --> REMEDIATION_IN_PROGRESS: Re-Evaluation Still FAIL/INDETERMINATE
    REMEDIATED_CLOSED --> [*]
```

- **Published Events:** `ExceptionCaseOpened`, `SlaWarningTriggered`, `SlaBreached`, `WaiverApproved`, `WaiverExpired`, `ExceptionCaseClosed`.

#### BC8: Privacy Vault & Cross-Border Data Residency
- **Commercial Purpose:** Guarantees zero raw PII leakage into audit chains, analytics, or cross-border transfers while reconciling right-to-erasure laws (India DPDP §12, EU GDPR Art. 17, CCPA/CPRA) against statutory financial retention mandates (RBI/PMLA 5-year rules) (`GAP-05`, `GAP-10`).
- **Core Aggregates:**
  - `VaultedIdentityRecord` (root): `vault_token` (opaque UUIDv7), `workspace_id`, `residency_region`, `subject_pseudonym` (tenant-scoped KMS-backed HMAC), `encrypted_payload` (AES-256-GCM with AAD `org_id|workspace_id|vault_token|kek_version`), `wrapped_dek`, `kek_version`, `kms_key_uri`, `erasure_state` (`ACTIVE`, `RETENTION_LOCKED`, `CRYPTO_SHREDDED`).
  - `RetentionHold` (entity): `hold_id`, `vault_token`, `governing_rule_id` (e.g., `IN-PMLA-RETENTION-5YR`), `statutory_basis`, `retain_until_utc`, `litigation_hold_flag`.
  - `ErasureRequest` (root): `erasure_request_id`, `workspace_id`, `vault_token`, `regulatory_regime` (`DPDP_S12`, `GDPR_ART17`, `CCPA`), `requested_at_utc`, `decision` (`EXECUTED_CRYPTO_SHRED`, `DEFERRED_STATUTORY_HOLD`), `earliest_eligible_utc`.
- **Domain Invariants:**
  1. **Zero Hardcoded Keys / Mandatory KMS/HSM:** Production startup fails closed if a Cloud KMS / HSM / BYOK KEK provider is not configured; static dev KEK fallbacks are strictly impossible outside explicit local unit-test harnesses (`GAP-05`).
  2. **Server-Clock Retention Enforcement:** All retention-hold evaluations compare `retain_until_utc` strictly against the NTP-synchronized UTC server clock—never a client-supplied `asOfDate` (`GAP-05`).
  3. **Region Pinning:** A `VaultedIdentityRecord` is persisted exclusively inside the database/KMS shard mapped to `Organization.residency_region` (`ap-south-1`, `eu-central-1`, `uk-south`, `ap-southeast-1`, `me-central-1`, `us-east-1`) and never replicated across borders.
  4. **Audited Break-Glass Reveal:** Decrypting raw PII (`GET /vault/{token}`) requires an explicit `DPO_BREAK_GLASS` role, a mandatory reason code, MFA step-up, and synchronously writes an immutable `PiiVaultRevealed` event to `BC9` before returning plaintext.
  5. **Irreversible Crypto-Shredding:** Executing `CRYPTO_SHREDDED` permanently zeroes `wrapped_dek` and `encrypted_payload` while preserving `vault_token` and `subject_pseudonym` linkage metadata so `BC9` Merkle proofs remain verifiable forever.
- **State Machine (`VaultedIdentityRecord`):**
  `ACTIVE -> RETENTION_LOCKED` (on erasure request while `retain_until_utc > server_utc` or `litigation_hold_flag = true`) `-> CRYPTO_SHREDDED` (automatically by scheduled sweeper or explicit request once all holds expire).
- **Published Events:** `IdentityVaulted`, `PiiVaultRevealed`, `RetentionHoldDeferredErasure`, `IdentityCryptoShredded`, `KekRotated`.

#### BC9: Cryptographic Audit Ledger, Proof Bundles & Regulator Clean Room
- **Commercial Purpose:** Provides court- and regulator-admissible tamper evidence (RBI, SEBI, CERT-In, Fed/OCC, EU DORA/AI Act Art. 12) without exposing raw customer PII, paired with offline-verifiable `.kfsproof` bundles and a time-boxed Regulator Clean Room (`GAP-08`, `GAP-17`, `GAP-18`).
- **Core Aggregates:**
  - `AuditChain` (root): `chain_id`, `workspace_id`, `program_id`, `head_sequence`, `head_hash`, `events[]` (RFC 8785 JCS canonical zero-PII payloads; PostgreSQL WORM triggers forbidding `UPDATE`/`DELETE`/`TRUNCATE`).
  - `TesseraAnchorBatch` (root): `anchor_id`, `workspace_id`, `tree_size`, `root_hash`, `c2sp_checkpoint_signed` (KMS/HSM Ed25519 signature + optional external C2SP witness co-signatures), `anchored_event_range`, `worm_storage_uri` (S3/GCS/MinIO Object Lock).
  - `AttestationBundle` (root): `bundle_id`, `workspace_id`, `scope` (date range / batch / program / loan packet), `included_proof_receipts[]`, `pinned_rule_asts[]`, `verifier_public_keys[]`, `bundle_sha256`, `format` (`.kfsproof` ZIP/JSON + PDF executive certificate).
  - `CleanRoomSession` (root): `session_id`, `workspace_id`, `examiner_principal_id`, `regulator_name`, `allowed_bundle_ids[]`, `valid_from_utc`, `expires_at_utc`, `access_log[]`.
- **Domain Invariants:**
  1. **Strict WORM Immutability:** Both `audit.audit_events` AND `audit.tessera_anchors` enforce database-level `BEFORE UPDATE OR DELETE OR TRUNCATE` immutability triggers, backed by WORM Object Lock storage for Tessera tiles (`GAP-08`).
  2. **Zero-PII Guarantee:** Schema validation rejects any Audit Event payload containing unredacted PII keys; only `subject_pseudonym`, `vault_token`, hashes, rule IDs, and deterministic verdicts enter the chain.
  3. **Authenticated Continuous Anchoring:** Tessera write endpoints require mTLS + service authentication and are never exposed on public interfaces; a transactional outbox worker continuously batches and anchors events within a bounded SLA (e.g., <= 5 seconds) using a KMS/HSM-backed signer key (`GAP-08`).
  4. **Offline Independent Verification:** Every exported `.kfsproof` Attestation Bundle can be verified by an open-source standalone CLI without network connectivity or access to Code-as-Auditor servers.
- **State Machine (`AttestationBundle`):**
  `REQUESTED -> ASSEMBLING_PROOFS -> SIGNING_MANIFEST -> READY_FOR_DOWNLOAD -> EXPIRED_LINK` (bundle hash remains permanently recorded in `AuditChain`).
- **Published Events:** `AuditEventAppended`, `TesseraCheckpointAnchored`, `AttestationBundleGenerated`, `CleanRoomAccessed`.

#### BC10: Grounded Policy Intelligence & Commercial Control Plane
- **Commercial Purpose:** Combines (a) the internal **Employee & Officer Bitemporal Policy Q&A Assistant** (grounded strictly in approved regulations and tenant-scoped `COMPANY_POLICY` documents with mandatory citations on every turn) and (b) the **Commercial Control Plane** governing usage metering, Jurisdiction Pack entitlements, plan quotas, billing webhooks, and Deployment Mode enforcement (`GAP-03`, `GAP-06`, `GAP-12`, `GAP-15`, `GAP-17`).
- **Core Aggregates:**
  - `KnowledgeCorpusChunk` (root): `chunk_id`, `workspace_id`, `doc_type` (`REGULATION`, `COMPANY_POLICY`), `status` (`ACTIVE`, `SUPERSEDED`; `DRAFT` strictly excluded from employee retrieval), `valid_period`, `role_acl[]` (enforced inside PostgreSQL RLS), `multilingual_embedding`, `language_code`, `source_citation`.
  - `GroundedQaSession` (root): `session_id`, `workspace_id`, `principal_id`, `as_of_date`, `turns[]` (every turn stores retrieved chunk IDs, verified inline citations, and grounding verdict: `GROUNDED` vs. `INSUFFICIENT_EVIDENCE`).
  - `TenantSubscription` (root): `org_id`, `tier` (`GROWTH`, `SCALE`, `ENTERPRISE_BAAS`, `SOVEREIGN_AIRGAP`), `licensed_pack_ids[]`, `program_limit`, `included_evaluations_quota`, `deployment_mode`, `billing_external_id`.
  - `UsageMeterLedger` (root): Append-only tenant-scoped metering of `GATE_EVALUATIONS`, `DOCUMENT_AUDITS`, `BATCH_ROWS`, `QA_QUERIES`, and `ACTIVE_BAAS_PROGRAMS` for quota enforcement and Stripe/enterprise ERP billing reconciliation.
- **Domain Invariants:**
  1. **Zero Uncited Compliance Claims (All Turns):** Multi-turn follow-up queries MUST pass full citation verification against retrieved chunks on turn 1 AND turn $N$; `allow_uncited_followup` bypass is permanently removed (`GAP-15`).
  2. **Database-Enforced `role_acl` + `DRAFT` Exclusion:** Both `workspace_id` isolation AND `role_acl` filtering are enforced inside PostgreSQL `FORCE RLS` policies, never bypassed by caller-supplied strings (`GAP-03`).
  3. **Entitlement & Air-Gap Governance:** Installing a Jurisdiction Pack or calling a metered endpoint validates `TenantSubscription.licensed_pack_ids[]` and `deployment_mode` invariants (hard-blocking cloud egress in `SOVEREIGN_AIRGAP` mode).
- **State Machine (`GroundedQaSession` Turn):**
  `QUERY_RECEIVED -> RLS_BITEMPORAL_RETRIEVAL -> SYNTHESIS -> CITATION_VERIFICATION -> DELIVERED_GROUNDED | REFUSED_INSUFFICIENT_EVIDENCE`.
- **Published Events:** `PolicyQaAnswered`, `PolicyQaRefusedUngrounded`, `QuotaThresholdReached`, `SubscriptionEntitlementUpdated`.

---

## 4. Global + India Jurisdiction Pack Architecture

### 4.1 Anatomy of a Declarative, Signed Jurisdiction Pack
To achieve **100% engine parity** across India and Tier-1 global hubs without code forks (`GAP-13`, `GAP-14`), every regulatory regime is packaged as a self-contained, immutable **Jurisdiction Pack** artifact verified by `BC3`:

```text
<pack-id>@<semver>.kfs-pack/
├── manifest.json             # Pack metadata, jurisdiction taxonomy, regulator refs, semver, dependencies
├── manifest.sig              # Ed25519 detached signature (+ Sigstore/Rekor transparency proof optional)
├── locale-binding.json       # Bound Locale Pack ID (currency, dates, ID validators, math kernel, embeddings)
├── fact-schema.json          # JSON Schema Draft 2020-12 canonical fields + pii_field_paths[] + extraction hints
├── rules/
│   ├── <rule-id>.yaml        # Declarative RuleNode ASTs, valid_period, statutory spans, severity, waivable flag
│   └── ...
├── crosswalks/
│   └── equivalence.yaml      # Z3 equivalence & statutory precedence edges (e.g., PMLA overrides DPDP; SEBI <-> RBI)
└── fixtures/
    ├── golden-pass.json      # Mandatory deterministic PASS boundary test cases
    ├── golden-fail.json      # Mandatory deterministic FAIL boundary test cases
    └── golden-indet.json     # Mandatory fail-closed INDETERMINATE missing-field test cases
```

**Extended Global `EvaluationContext` (Replacing Flat Indian `targetState`):**
Every evaluation resolves applicability across a standardized 6-dimensional tuple:
1. `country_code` (ISO 3166-1 alpha-2: `IN`, `US`, `DE`, `FR`, `GB`, `SG`, `AE`, `SA`)
2. `subdivision_code` (ISO 3166-2: `IN-MH`, `IN-KA`, `US-CA`, `US-NY`, `AE-AZ` for ADGM, `AE-DU` for DIFC)
3. `regulator_code` (`RBI`, `SEBI`, `IRDAI`, `IFSCA`, `MEITY`, `CFPB`, `OCC`, `FDIC`, `FED`, `EBA`, `FCA`, `MAS`, `ADGM_FSRA`, `DFSA`, `CBUAE`, `SAMA`)
4. `entity_tier` (e.g., `NBFC_BL`, `NBFC_ML`, `NBFC_UL`, `PA_O`, `PA_P`, `PA_CB`, `SEBI_QUALIFIED_RE`, `US_SPONSOR_BANK`, `EU_HIGH_RISK_AI_DEPLOYER`)
5. `product_category` (`DIGITAL_LOAN`, `CO_LENDING`, `MERCHANT_ESCROW`, `FBO_DEPOSIT`, `RETAIL_CREDIT_SCORING`, `OPEN_BANKING_CONSENT`, `SHARIA_MURABAHA`)
6. `currency_code` (ISO 4217: `INR`, `USD`, `EUR`, `GBP`, `SGD`, `AED`, `SAR`)

### 4.2 India-First Pack Suite & Global Tier-1 Pack Parity Matrix

| Pack Family & ID | Target Regulators & Statutes | Deterministic AST Rules & Math Kernels | Z3 Formal Verification & Crosswalk Value |
|---|---|---|---|
| **India: Digital Lending & KFS (`IN-RBI-DL-KFS-2025`)** | RBI Digital Lending Directions 2025 (`RBI/2025-26/36`), KFS Harmonization, Penal Charges | `BigDecimal` RBI Nominal IRR recomputation vs. disclosed APR; zero penal-charge capitalization check; cooling-off window exit fee verification; DLG 5% portfolio cap & 120-day invocation rules; unbiased multi-lender LSP offer display; CIMS DLA registration check. | Proves central RBI rules vs. state usury ceilings; computes exact fee/rate remediation deltas on `v1 -> v2` circular changes. |
| **India: State Lending & Labor (`IN-STATE-MLA-SHOPS`)** | `MH_MLA_2014`, `MH_SHOPS_2017`, plus KA, TN, DL, GJ, UP state money-lending & recovery statutes | License validity checks by ISO 3166-2 state; statutory interest-rate ceilings by secured/unsecured loan type; recovery-agent calling-hour windows; workplace registration & hour limits. | Multi-state overlap resolution; deterministic `NOT_APPLICABLE_OUT_OF_SCOPE` / `NOT_APPLICABLE_EXEMPT` filtering by borrower/branch state. |
| **India: PA/PG & Co-Lending (`IN-RBI-PAPG-COLEND`)** | Consolidated Master Direction on Payment Aggregators (PA-O/PA-P/PA-CB), RBI Co-Lending Guidelines, IT Outsourcing | Permitted escrow debit/credit rule checks; merchant KYC/PMLA packet completeness (fail-closed `INDETERMINATE`); co-lending 80:20 blended interest rate & escrow settlement checks; mandatory third-party "Right-to-Audit" vendor clause verification. | Cross-checks merchant onboarding packet consistency across KYC, bank account, and settlement schedules; validates IT outsourcing contract completeness. |
| **India: DPDP Privacy (`IN-MEITY-DPDP-2025`)** | DPDP Act 2023 & DPDP Rules 2025 (Phases 1–3 through May 2027), CERT-In 6h breach rule | Granular consent notice clause checks (zero bundled consent); 72h DPBI + 6h CERT-In breach SLA timers; verifiable parental consent checks; §12 crypto-shredding trigger orchestration. | **Formal precedence proof:** Z3 encodes `PMLA/RBI 5-yr statutory retention OVERRIDES DPDP §12 erasure` so `BC8` automatically defers unlawful premature deletion with proof. |
| **India: SEBI CSCRF (`IN-SEBI-CSCRF`)** | SEBI CSCRF (`CIR/2024/113`, `CIR/2025/119`) | Entity tier classification (MII / Qualified / Mid / Small / Self-Certification); RTO (2h) / RPO (15m) & M-SOC onboarding rule checks; half-yearly CERT-In audit & ATR deadline tracking; SBOM/VAPT evidence verification. | Encodes `CIR/2025/119` **SEBI-RBI Equivalence/Exclusivity** crosswalk so dual-regulated REs eliminate duplicate audits. |
| **India: IRDAI & IFSCA (`IN-IRDAI-IFSCA`)** | IRDAI Master Circular on Policyholders' Interests (2024), Bima Sugam; IFSCA GIFT City FinTech/Sandbox | Free-look & surrender-value math verification; policyholder grievance SLA tracking; offshore vs. domestic client eligibility & cross-border remittance rule checks. | Dual domestic (`IRDAI`/`RBI`) vs. offshore (`IFSCA`) applicability boundary isolation within a single Organization. |
| **US: Lending, UDAAP & BaaS (`US-CFPB-BAAS`)** | TILA / Reg Z (12 CFR 1026), CFPA UDAAP (§1036), Interagency TPRM, Proposed FDIC FBO Ledger Rules | `US_REG_Z_ACTUARIAL` Appendix J `BigDecimal` APR calculation (irregular first periods, weekly/bi-weekly/daily schedules, 1/8% vs. 1/4% tolerance); Schumer Box fee disclosure audit; UDAAP marketing/FDIC pass-through claim checks; daily FBO omnibus-vs-subledger exception rules. | Sponsor Bank inherits baseline federal rules across N FinTech Programs while isolating program-level state usury checks (`US-CA`, `US-NY`, `US-TX`). |
| **EU: DORA, AI Act & CCD2 (`EU-DORA-AIACT-CCD2`)** | EU DORA, EU AI Act Annex III Point 5b (Credit Scoring Arts. 9–15 + Omnibus `2026/1744`), CCD2, GDPR Arts. 17 & 22 | `EU_CCD_EFFECTIVE_APR` compound effective APR `(1 + r)^12 - 1` verification on SECCI disclosures; AI Act Art. 12 automated logging, Art. 13 explainability trace, Art. 14 human-in-the-loop approval proof; DORA ICT incident classification & CTPP contract clause checks. | Unified **DORA + AI Act Audit Vault**; Z3 crosswalk mapping EU GDPR Art. 17 erasure exceptions to national AML retention statutes. |
| **UK: FCA Consumer Duty (`GB-FCA-DUTY-OPSRES`)** | FCA Consumer Duty (4 Retail Outcomes), Operational Resilience (PS21/3), EMI/PI Safeguarding | Price-and-value fee transparency & FX markup verification; vulnerable-customer forbearance pathway checks; Important Business Service (IBS) impact-tolerance & cloud exit-plan evidence checks; daily safeguarding reconciliation ASTs. | Proves alignment of retail fee disclosures across web checkout, mobile app screens, and loan contracts (`BC5` packet cross-check). |
| **Singapore: MAS (`SG-MAS-TRM-AI`)** | MAS TRM Guidelines, FEAT Principles & Project Veritas, MAS Guidelines on AI Risk Management (2027/2028) | AI materiality tier classification; deterministic fairness/disparate-impact threshold checks on batch portfolios; 3rd-party AI inventory & change-management evidence verification; TRM recovery & access-control rule checks. | Cross-border equivalence mapping (`SG MAS TRM <-> EU DORA`) for APAC-EU regional FinTechs. |
| **UAE & KSA: MENA (`MENA-ADGM-CBUAE-SAMA`)** | ADGM FSRA, DIFC DFSA, CBUAE Open Finance, SAMA Open Banking, Sharia Finance Standards | Open Finance / Open Banking consent trail & biometric auth policy checks (post-SMS OTP phase-out); UBO/CDD/TFS document completeness; `SHARIA_PROFIT_RATE` Murabaha/Tawarruq flat/reducing profit disclosure & zero-riba/compounding verification. | Strict regional data residency enforcement (`me-central-1` / KSA local cloud) with Arabic + English bilingual document auditing & Q&A. |

### 4.3 Pluggable Locale Pack Specification
Every Jurisdiction Pack binds to a **Locale Pack** (`LOCALE-IN`, `LOCALE-US`, `LOCALE-EU`, `LOCALE-GB`, `LOCALE-SG`, `LOCALE-AE`, `LOCALE-SA`), removing all regional hardcoding from Java/Python services:

| Locale Dimension | India (`LOCALE-IN`) | US (`LOCALE-US`) | EU (`LOCALE-EU`) | UK (`LOCALE-GB`) | UAE / KSA (`LOCALE-AE`/`SA`) |
|---|---|---|---|---|---|
| **Currency & Decimal Normalization** | `INR`, `₹`, `Rs.`, lakhs/crores (`1,00,000.00`) | `USD`, `US$` (`100,000.00`) | `EUR`, `€` (period/comma decimal variants `100.000,00`) | `GBP`, `£` (`100,000.00`) | `AED`, `SAR`, `د.إ`, `ر.س` (Arabic-Indic numerals normalized) |
| **Date & Fiscal Conventions** | `dd/MM/yyyy`, ISO 8601, FY Apr 1 – Mar 31 | `MM/dd/yyyy`, ISO 8601, calendar/custom FY | `dd.MM.yyyy` / `dd/MM/yyyy`, ISO 8601 | `dd/MM/yyyy`, ISO 8601 | Gregorian + Hijri (`UmAlQura`) date conversion |
| **Entity & Tax ID Validators** | PAN, GSTIN, CIN, IFSC, CIMS DLA ID (token-vaulted) | EIN, NMLS ID, ABA Routing, LEI | LEI, VAT ID, IBAN, BIC | FCA FRN, Companies House, Sort Code | Trade License, IBAN, SAMA/ADGM Permit ID |
| **Financial Math Kernels (`BigDecimal`)** | `RBI_NOMINAL_IRR`, Penal Charge Non-Capitalization, DLG 5% Cap | `US_REG_Z_ACTUARIAL` (Appendix J, irregular periods, 1/8%–1/4% tolerance) | `EU_CCD_EFFECTIVE_APR` (compound `(1+r)^12 - 1`, `ACT/365`) | `UK_CONC_APR` (FCA CONC App 1.2) | `SHARIA_PROFIT_RATE` (Murabaha/Tawarruq non-compounding profit math) |
| **Multilingual OCR & RAG Embeddings** | English + Hindi/Marathi/Tamil/regional vernacular (`bge-m3` / regional BYOK) | English + Spanish (CFPB bilingual disclosures) | Multilingual EU (EN/DE/FR/ES/IT/NL) | English + Welsh | Bilingual Arabic + English (RTL-aware OCR & FTS) |

---

## 5. Persona-to-Workflow Matrix & Commercial UX Scope

### 5.1 End-to-End Persona-to-Workflow Matrix

| Buyer / User Persona | Primary Daily / Periodic Workflows | Bounded Contexts Used | Success Metrics & Tangible Output |
|---|---|---|---|
| **1. Chief Compliance Officer (CCO) / Principal Officer** | Morning Exception & SLA Dashboard triage; reviewing incoming RBI/SEBI/FCA/CFPB Horizon Impact Alerts; activating Legal-approved Rule Versions; signing off time-bounded Waivers; exporting one-click `.kfsproof` Attestation Bundles for Board/Audit Committee and granting Regulator Clean Room access. | `BC1`, `BC2`, `BC3`, `BC7`, `BC9`, `BC10` | <5-day circular-to-live-control cycle; 100% population audit coverage; zero overdue `CRITICAL` SLAs; instant examiner-ready proof packs. |
| **2. Legal / Policy Counsel (Rule Gatekeeper)** | Inspecting LLM-drafted or Pack-updated Rule Versions side-by-side against verbatim statutory PDF spans; resolving Z3 conflict proofs (e.g., Central vs. State or DPDP vs. PMLA); exercising independent 4-eyes Maker-Checker approval (`REVIEW_PENDING -> APPROVED`); managing corporate policy uploads for Employee Q&A. | `BC2`, `BC3`, `BC7`, `BC10` | 1:1 traceability from statutory clause to executable AST; zero unapproved rules in production; defensible legal provenance in show-cause responses. |
| **3. Credit / Product Risk Lead (CRO / Head of MRM)** | Running counterfactual portfolio simulations (`v1 -> v2` Change-Diff) on 100K–1M historical loans before launching a new pricing tier or during regulatory consultation windows; reviewing Z3 minimal remediation suggestions for failing product parameters; validating deterministic math traces for SR 11-7 / MAS AI / EU AI Act MRM sign-off. | `BC3`, `BC4`, `BC6`, `BC7`, `BC9` | Zero surprise disbursal halts; quantified revenue/portfolio impact before circular effective dates; mathematically reproducible MRM documentation. |
| **4. Engineering / LOS Integrator (CTO / Platform Eng)** | Integrating the sub-50 ms Pre-Disbursal Gate REST/gRPC API & SDKs into LOS/LMS/Payment Switch; configuring S3/Snowflake/Kafka batch connectors and bounded JSONata mappings against pack Fact Schemas; wiring CI/CD PR compliance gates; managing Customer VPC / Sovereign Air-Gap deployment, KMS BYOK, and webhooks. | `BC1`, `BC4`, `BC6`, `BC8`, `BC10` | Zero code deploys when regulations change; <150 ms p99 gate latency; zero PII egress; automated CI/CD prevention of non-compliant fee releases. |
| **5. BaaS Sponsor Bank Risk Officer** | Provisioning isolated FinTech Partner Program Workspaces under the Bank Organization; publishing mandatory non-overridable Sponsor Master Rules (TILA, UDAAP, FBO reconciliation); monitoring cross-program compliance heatmaps & SLA breaches; gating new FinTech partner marketing/disclosure launches; suspending non-compliant programs instantly. | `BC1`, `BC3`, `BC5`, `BC6`, `BC7`, `BC9` | Single-pane oversight across 5–50 partner fintechs; zero cross-partner data leakage; continuous consent-order evidence for Fed/OCC/FDIC/RBI. |
| **6. External Auditor / Regulator Examiner** | Logging into a time-boxed, read-only **Regulator Clean Room Portal** (or downloading `.kfsproof` bundles); verifying RFC 8785 JCS hashes and C2SP Merkle inclusion proofs offline via the standalone Verification CLI; inspecting bitemporal rule history ("what exact AST governed Loan X on `2025-06-15`?") and closed Exception/Waiver audit trails—with zero exposure of raw borrower PII. | `BC1` (Examiner Grant), `BC9` | Independent mathematical verification without trusting vendor databases; audit fieldwork compressed from weeks to hours. |

### 5.2 Commercial Console Navigation Architecture (Evolution Beyond the 6 Prototype Views)
The commercial web console evolves the prototype's 6 hash-routed tabs (`#rules`, `#docs`, `#batches`, `#diff`, `#qa`, `#trust`) into a role-scoped, WCAG 2.2 AA-compliant enterprise workspace shell with Organization/Workspace/Program switcher:

1. **Command Overview & Risk Posture** *(New — CCO / Sponsor Bank)*: Real-time Pre-Disbursal Gate pass/block rates, open Exception SLA countdowns, portfolio drift heatmaps, and BaaS cross-program scorecard.
2. **Regulatory Horizon & Packs** *(New — CCO / Legal)*: Live regulator circular feed, clause diffs, Impact Alert triage queue, and Signed Jurisdiction Pack Registry with one-click upgrade & fixture verification.
3. **Rule Studio & Approval Queue** *(Evolved from `#rules`)*: Visual + AST + plain-English editor, Fact Schema browser, Z3 consistency proofs, and cryptographically enforced 4-eyes Maker-Checker queue.
4. **Pre-Disbursal Gate & Decision Explorer** *(New — Eng / Risk)*: Live API decision logs (zero-PII), `BigDecimal` math recomputation traces, idempotency inspector, and sandbox payload simulator.
5. **Omnichannel Document & Disclosure Audits** *(Evolved from `#docs`)*: Multi-document packet upload, pre-flatten IPI security badge, side-by-side PDF span highlighter, and cross-document mismatch explorer.
6. **Portfolio Batches & Impact Simulator** *(Evolved from `#batches` & `#diff`)*: Connector & JSONata mapping manager, streaming batch progress, encrypted quarantine triage, `v1 -> v2` Change-Diff, and counterfactual simulation.
7. **Exceptions, Waivers & Remediation** *(New — CCO / Legal / Risk)*: Filterable Exception Case inbox, SLA timers, Z3 minimal fix proposals, dual-control Waiver workflows, and Jira/ServiceNow sync status.
8. **Policy Intelligence Q&A** *(Evolved from `#qa`)*: Role-scoped bitemporal employee & analyst assistant with inline verified citations across all turns and explicit `as_of_date` selector.
9. **Privacy Vault, Trust Ledger & Clean Room** *(Evolved from `#trust`)*: Regional PII Vault status, DPDP/GDPR erasure vs. retention-hold queue, continuous Tessera C2SP checkpoints, `.kfsproof` Attestation Bundle generator, and Regulator Clean Room grant manager.
10. **Admin, Security & Control Plane** *(New — CTO / CISO)*: SSO/SAML/SCIM setup, RBAC/ABAC policies, BaaS Program provisioning, KMS/BYOK/Air-Gap LLM gateway settings, API keys, webhooks, and usage/entitlement metering.

---

## 6. Explicit Non-Goals & Scope Guardrails

To preserve razor-sharp product focus, deterministic verification rigor, and fast enterprise sales cycles, Code-as-Auditor explicitly declares the following **non-goals**. In every case, the platform integrates cleanly via APIs, webhooks, or batch connectors rather than competing head-on with specialized incumbents:

| Explicit Non-Goal | Why Code-as-Auditor Does NOT Build This | Clean Integration Boundary (How We Work Together) |
|---|---|---|
| **1. Real-Time AML Transaction Monitoring, Fraud Detection & Sanctions Screening** *(e.g., Sardine, ComplyAdvantage, Feedzai, Hawk AI)* | Financial crime detection relies on graph analytics, device telemetry, velocity ML models, and live PEP/OFAC watchlist feeds—a distinct buyer workflow (MLRO/Fraud Ops) and probabilistic ML domain. | Code-as-Auditor consumes AML/sanctions screening outcomes as canonical facts in an `EvidenceEnvelope` (e.g., verifying that a mandatory sanctions check passed before disbursal or merchant activation) without running watchlist matching itself. |
| **2. Digital KYC, Aadhaar/CKYC, Video KYC & Identity Document Biometrics** *(e.g., Signzy, HyperVerge, Perfios, Persona, Alloy)* | Identity verification requires liveness biometrics, government registry integrations (UIDAI/NSDL/CKYC), and bank-statement underwriting parsers. | Code-as-Auditor verifies *regulatory completeness and statutory compliance* of onboarding packets and KYC policies (failing closed to `INDETERMINATE` if mandatory proofs are missing) using outputs ingested from KYC/underwriting vendors. |
| **3. Core LOS, LMS, Core Banking Ledger or Payment Switch** *(e.g., Lentra, Mambu, Finacle, Razorpay, Cashfree)* | Regulated institutions already run mission-critical origination, servicing, and settlement cores and will not rip-and-replace them for a compliance tool. | Code-as-Auditor embeds as a **zero-redeploy compliance sidecar**: synchronous `<50 ms` Pre-Disbursal Gate API (`BC4`) before disbursement/settlement plus continuous async batch reconciliation (`BC6`) over core exports. |
| **4. Cloud Infrastructure CSPM, Vulnerability Scanning & SOC 2 IT Checklists** *(e.g., Vanta, Drata, Scrut, Sprinto, Wiz)* | Cloud posture monitoring (AWS IAM drift, GitHub branch protection, laptop MDM agents) is a saturated InfoSec GRC category with low financial-regulation depth. | Code-as-Auditor ingests VAPT/SBOM/RTO-RPO attestation artifacts from InfoSec tools (e.g., for SEBI CSCRF or EU DORA compliance rules) and focuses on statutory financial product, disclosure, AI governance, and cryptographic audit verification. |
| **5. Managed Corporate Secretarial, Tax & Labor-Law Filing Services** *(e.g., TeamLease RegTech, Komrisk, Cleartax)* | Filing GST/TDS returns, MCA forms, or factory-act physical registers is a calendar-and-managed-services workflow rather than an algorithmic verification problem. | Code-as-Auditor automates deterministic verification of financial product rules, disclosures, and multi-state statutory caps (e.g., `MH_MLA_2014`, `MH_SHOPS_2017`), while exposing webhooks to notify external corporate-secretarial trackers when statutory breaches occur. |
| **6. Autonomous Unsupervised Legal Advice or Black-Box LLM Compliance Verdicts** *(e.g., autonomous legal agents / unverified RAG wrappers)* | Unsupervised probabilistic legal opinions fail Model Risk Management (SR 11-7), EU AI Act Art. 14 human oversight, and bank procurement liability standards. | Code-as-Auditor is strictly a **Human-in-the-Loop Deterministic Verification Engine**: LLMs draft and extract under verbatim span grounding, qualified humans approve via cryptographic Maker-Checker gates, and production verdicts execute 100% deterministically on signed ASTs. |

