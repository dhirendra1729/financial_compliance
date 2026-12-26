# GitHub Visibility, Pre-Publish Hygiene & Launch Playbook

Actionable checklist covering repository metadata, social preview direction, open-source positioning, distribution channels, and pre-publish security/hygiene items discovered on branch `orchestrator/readme-and-repo-visibility`.

---

## 1. Repository Slug Decision

| Option | Pros | Trade-offs |
| :--- | :--- | :--- |
| **`financial_compliance`** *(current)* | Already referenced in existing CI badge URLs and local clones; zero broken links; plain-English search intent for "financial compliance engine". | Generic category slug; does not reinforce the product brand name. |
| **`code-as-auditor`** *(rename candidate)* | Distinctive, memorable brand; aligns H1, docs, and technical posts (`Show HN`); avoids generic underscore naming. | Requires updating remote URLs, CI badge URLs, and GitHub redirects (GitHub redirects old URLs until someone claims the old slug). |

**Recommendation**: Keep `financial_compliance` during Phase 1 design-partner outreach to avoid churn, or rename cleanly to `code-as-auditor` **before** public launch (and immediately update the CI badge URL in `README.md`).

---

## 2. Copy-Paste GitHub Repository Metadata

### About Description (247 chars / 350 max)

> Deterministic, air-gapped financial compliance engine. Zero LLM verdicts in production: closed RuleNode ASTs, BigDecimal math kernels (RBI/Reg Z/CCD2/Sharia), Z3 SMT checks, PostgreSQL 18 FORCE RLS, Tessera C2SP proofs, and offline kfs-verify CLI.

*(Check character count before saving in the GitHub UI if you edit this string.)*

### Ranked GitHub Topics (20 Exact Tags)

| # | Topic | Why It Ranks |
| :--- | :--- | :--- |
| 1 | `regtech` | Primary vertical buyer/builder search term |
| 2 | `fintech` | Broad financial engineering discovery |
| 3 | `compliance` | Core problem domain |
| 4 | `compliance-as-code` | Technical category positioning |
| 5 | `rule-engine` | High-intent architecture search |
| 6 | `ast` | Appeals to compiler/systems engineers |
| 7 | `z3` | Differentiator (formal verification community) |
| 8 | `formal-verification` | High-signal technical audience |
| 9 | `transparency-log` | Connects to `transparency-dev/tessera` / Sigstore users |
| 10 | `c2sp` | Niche cryptographic verification community |
| 11 | `postgresql` | Core runtime stack |
| 12 | `pgvector` | Hybrid RAG & vector search ecosystem |
| 13 | `row-level-security` | Multi-tenant security search term |
| 14 | `air-gapped` | Sovereign / regulated buyer differentiator |
| 15 | `prompt-injection` | Differentiates `pypdfium2` pre-flatten IPI defense |
| 16 | `rbi` | India-first regulatory wedge |
| 17 | `digital-lending` | Exact RBI KFS / lending buyer persona |
| 18 | `java` | Core engine ecosystem (`Java 25+` / Spring Boot `4.2`) |
| 19 | `go` | `tessera-anchor` & standalone `kfs-verify` CLI |
| 20 | `python` | FastAPI ingestion, Docling & Z3 solver |

---

## 3. Social Preview Card Brief (1280 × 640 PNG)

Design a single clean Institutional Fintech card matching the workbench UI tokens (zero clutter, zero fake logos or certification badges):

- **Dimensions**: `1280 × 640` px (safe margin `64 px` on all sides).
- **Canvas**: Ice-Slate `#F8FAFC` with a subtle zenith blue radial tint (`rgba(219, 234, 254, 0.72)`) and crisp `1px` `#E2E8F0` frame card.
- **Left Column (text)**:
  - Eyebrow chip (Cobalt `#1D4ED8` text on `#EFF6FF` pill): `ZERO LLM VERDICTS IN PRODUCTION`
  - Headline (`Outfit` Bold, `#0F172A`): **Code-as-Auditor**
  - Subhead (`Public Sans`, `#475569`): *Deterministic financial compliance ASTs, exact BigDecimal math kernels, Z3 SMT verification & offline `.kfsproof.v1` proofs.*
  - Bottom micro-badges (`JetBrains Mono`, semantic verdict colors): `PASS` (Emerald `#ECFDF5` / `#065F46`) · `FAIL` (Rose `#FEF2F2` / `#991B1B`) · `INDETERMINATE` (Amber `#FFFBEB` / `#92400E`).
- **Right Column (visual)**: Cropped, lightly tilted frame of [`apps/web-dashboard/public/plates/workbench-preview.png`](../apps/web-dashboard/public/plates/workbench-preview.png) with soft slate shadow (`rgba(15, 23, 42, 0.11)`).

---

## 4. Authentic Messaging, ICP & Open-Core Boundary

### Anti-Slop Rules ("Say This / Avoid This")

| Say This | Avoid This |
| :--- | :--- |
| "Zero LLM verdicts in production—LLMs only draft ASTs and extract quote-verified spans." | "Revolutionary AI-powered compliance agent that autonomously enforces global law." |
| "`qwen2.5:7b` scored `0.3889` on boundary fixtures, which is why Maker-Checker + Z3 are mandatory." | "100% accurate AI rule compilation out of the box." |
| "Phase 0–1c are implemented and tested; Phases 2–3 (connectors, GA global packs, certifications) are planned." | "SOC 2 Type II, ISO 27001, and CERT-In ready enterprise platform" (not yet audited). |
| "Exact `BigDecimal` math kernels (`RBI_NOMINAL_IRR`, `US_REG_Z_ACTUARIAL`, `EU_CCD_EFFECTIVE_APR`, `SHARIA_PROFIT_RATE`)." | "Supports every global lending law automatically." |
| "Offline zero-network verification via `kfs-verify` exit codes `0` / `1` / `2`." | "Blockchain-immutable AI trust fabric." |

### Target Personas & ICP

1. **Primary (India Wedge)**: Head of Compliance, CTO, or Principal Backend Engineer at **RBI-regulated NBFCs, Digital Lending Apps / LSPs, and Payment Aggregators** facing KFS APR audits, state money-lending caps, and DPDP retention-vs-erasure conflicts.
2. **Secondary (Design-Partner Technical Validators)**: Risk/Platform Engineers at **US BaaS Sponsor Banks**, **EU consumer lenders (CCD2/AI Act)**, and **MENA Islamic finance FinTechs** evaluating deterministic rule engines and offline proof verification.
3. **OSS Contributors & Security Engineers**: Engineers interested in `RuleNode` ASTs, Z3 SMT policy checking, `transparency-dev/tessera` C2SP logs, `pypdfium2` PDF prompt-injection defenses, and PostgreSQL 18 `FORCE RLS`.

### Recommended Open-Core Boundary

| Open-Source Core (Apache-2.0 / MIT candidate) | Commercial / Source-Available Layer (BSL-1.1 / Proprietary) |
| :--- | :--- |
| `RuleNode` AST evaluator, `MathKernelRegistry`, `LocalePackNormalizer`, `kfs-verify` offline CLI, `.kfsproof.v1` schema, `pypdfium2` IPI scanner, alpha catalog manifests, local Docker Compose stack. | Lawyer-reviewed signed GA Jurisdiction Packs (continuous regulatory horizon updates), `BC2` horizon feed scraper, BaaS Sponsor→Program hierarchy console, enterprise SSO/SCIM, managed KMS/HSM VPC Terraform modules, Regulator Clean Room Portal, SLA support & audit packages. |

---

## 5. Ranked Distribution Channels

1. **Direct Design-Partner Outreach (Highest ROI)**: Short Loom/demo + live `kfs-verify` CLI test sent to 15–25 Indian NBFC/LSP/PA CTOs and compliance leads.
2. **Show HN (`news.ycombinator.com`)**: Technical title highlighting the concrete engineering constraint (e.g., *"Show HN: Code-as-Auditor – Deterministic compliance ASTs, Z3 SMT, and offline C2SP proofs (zero LLM verdicts)"*), leading with the `0.3889` benchmark honesty hook.
3. **Technical Deep-Dive Blog Posts (4 High-Signal Topics)**:
   - *Why our local 7B model scored 0.3889 on regulatory boundary math—and how Z3 + Maker-Checker fixed the architecture.*
   - *Stopping indirect prompt injection before OCR: inspecting PDF fill colors, `<2.5pt` text, and `Tr 3` with `pypdfium2`.*
   - *Offline-verifiable regulatory audits using RFC 8785 JCS, `transparency-dev/tessera`, and a zero-network Go CLI.*
   - *Implementing DPDP §12 crypto-shredding without breaking an append-only hash-chained audit ledger.*
4. **Indian FinTech & Systems Engineering Communities**: Local engineering meetups, FinTech Discord/Slack groups, and developer-led RBI KFS / DPDP discussions.
5. **Targeted Reddit**: `r/programming`, `r/fintech`, `r/netsec` (IPI post), `r/PostgreSQL` (bitemporal `DATERANGE` + `FORCE RLS` post)—post technical write-ups, not product pitches.
6. **LinkedIn Founder Posts**: Short diagram + benchmark takeaways aimed at CROs, Heads of Compliance, and CTOs in India/EU/US lending.
7. **`awesome-*` Lists**: PRs only after a `LICENSE` file is added (e.g., `awesome-fintech`, `awesome-regtech`, `awesome-z3`, `awesome-compliance-as-code`).
8. **Conferences / CFPs**: FinTech Devcon, Global Fintech Fest (Mumbai), Nullcon (IPI talk), KubeCon / OSS Summit (C2SP/Tessera talk).

---

## 6. 30-Day Post-README Launch Action Plan

| Window | Action Items |
| :--- | :--- |
| **Days 1–5 (Pre-Flip)** | Choose and commit `LICENSE`; clean the 12 local links in `docs/commercial/*.md`; decide whether `docs/commercial/` stays public or moves private; remove/ignore `docs.zip`; sync `main` branch; upload 1280×640 social preview & GitHub About/Topics. |
| **Days 6–12 (Soft Launch)** | Publish Blog Post #1 (`0.3889` honesty + Z3/Maker-Checker) and send targeted outreach to first 15 Indian NBFC/LSP/PA design-partner candidates; cut a tagged GitHub Release with `kfs-verify` binaries and SHA-256 checksums. |
| **Days 13–20 (Public Spike)** | Launch `Show HN` mid-week morning (PT) with active author replies on architecture/benchmarks; cross-post Blog Post #2 (`pypdfium2` IPI) to `r/netsec` and LinkedIn. |
| **Days 21–30 (Compound)** | Publish Blog Post #3 (`kfs-verify` + Tessera) & submit PRs to curated `awesome-*` lists; triage issues/PRs via `.github/ISSUE_TEMPLATE/`; convert top 3–5 engaged technical leads into scoped 30-day shadow-mode pilots. |

---

## 7. Pre-Publish Hygiene & Security Audit Findings

Complete these items **before** flipping repository visibility to public:

### A. Missing `LICENSE` Decision Matrix

No `LICENSE` file exists yet, so all rights are reserved by default and `README.md` omits a license badge. Choose one:

| License | Best Fit | Considerations |
| :--- | :--- | :--- |
| **Apache-2.0** | Open-core engine + commercial packs/VPC/support | Enterprise-friendly, includes explicit patent grant, clean contributor acceptance. |
| **MIT** | Maximum adoption / minimal friction | Simple, permissive, no explicit patent clause; competitors can wrap & resell code directly. |
| **BSL-1.1** *(source-available)* | Protect managed SaaS revenue while allowing inspection | Not OSI-approved open source; excludes repo from many `awesome-*` lists and stricter OSS buyers. |

### B. Local Machine Links in `docs/commercial/*.md` (12 Links Across 5 Lines)

Replace all 12 absolute local-machine `file://` URLs with relative repo paths (or remove links to gitignored internal files):

| File & Line | Count | Target Paths (Redacted) | Action |
| :--- | ---: | :--- | :--- |
| `docs/commercial/ENTERPRISE_ARCHITECTURE_BLUEPRINT.md:6` | 3 | `docs/commercial/MARKET_REQUIREMENTS.md`, `docs/commercial/COMMERCIAL_PRODUCT_SCOPE.md`, `.orchestrator/wave2_codebase_gap_audit.md` *(gitignored)* | Convert 2 to relative links; remove link to gitignored audit file. |
| `docs/commercial/ENTERPRISE_ARCHITECTURE_BLUEPRINT.md:326` | 1 | `docs/commercial/MARKET_REQUIREMENTS.md` | Convert to relative link. |
| `docs/commercial/EXECUTION_ROADMAP_AND_PITCH.md:6` | 4 | `MARKET_REQUIREMENTS.md`, `COMMERCIAL_PRODUCT_SCOPE.md`, `ENTERPRISE_ARCHITECTURE_BLUEPRINT.md`, `.orchestrator/wave2_codebase_gap_audit.md` *(gitignored)* | Convert 3 to relative links; remove link to gitignored audit file. |
| `docs/commercial/COMMERCIAL_PRODUCT_SCOPE.md:6` | 3 | `PRODUCT.md` *(gitignored)*, `docs/commercial/MARKET_REQUIREMENTS.md`, `.orchestrator/wave2_codebase_gap_audit.md` *(gitignored)* | Convert 1 to relative link; remove 2 links to gitignored files. |
| `docs/commercial/MARKET_REQUIREMENTS.md:299` | 1 | `PRODUCT.md` *(gitignored)* | Remove broken local link or note internal baseline without URL. |

*(5 of the 12 links point to gitignored `PRODUCT.md` or `.orchestrator/wave2_codebase_gap_audit.md`.)*

### C. Additional Repository Hygiene Items

- **Untracked `docs.zip`**: Currently sits untracked in the repo root and is not listed in `.gitignore`. Delete, archive externally, or add `docs.zip` to `.gitignore` so it is never accidentally committed.
- **Commercial Pricing & GTM Exposure Review**: `docs/commercial/*.md` contains internal ACV tiers, revenue targets, seed/Series A team headcount, pitch narrative, and competitive teardowns. Decide intentionally whether to keep those public for transparency or move internal pitch/pricing docs to a private repository before opening this repo.
- **Synthetic `sk-` Test Fixtures (Secret-Scanner False Positives)**: Automated grep finds 18 lines matching `sk-[A-Za-z0-9_-]{8,}` across unit/integration test files (7+ distinct synthetic dummy strings in `test_phase0_part_b.py`, `test_health.py`, `test_byok_dispatcher.py`, `test_phase0_security.py`, `LlmSettingsVaultServiceTest.java`, `LlmSettingsControllerTest.java`, `Phase0TenancyAndRlsIntegrationTest.java`). None are live keys, but consider refactoring prefixes or documenting allowlist entries for Gitleaks/Trivy/GitHub Secret Scanning.
- **Dev Defaults in `docker-compose.yml` & `.env.example`**: Placeholder dev credentials (`KFS_AUTH_MODE=dev`, `KFS_VAULT_ALLOW_DEV_FALLBACK=true`, dev tokens) are acceptable strictly for local development—keep warning prominently in `README.md` and `SECURITY.md`, and verify no real secrets exist anywhere in git history.
- **CI & Container Pinning `# TODO`s**:
  - `.github/workflows/ci.yml`: pin all `uses: ...@<tag>` third-party GitHub Actions to full commit SHAs and pin `semgrep==X.Y.Z` (verify Python 3.14 compatibility).
  - `docker-compose.yml`: pin `ollama/ollama:latest` to an explicit release tag + digest for air-gap deployments.
- **Branch Synchronization**: Merge/fast-forward `orchestrator/phase1c-gate-and-kfsproof` and `orchestrator/readme-and-repo-visibility` into `main` so the default branch and CI badge reflect the full Phase 0–1c implementation and updated `README.md`.

### D. Owner-Only MANUAL GitHub UI & Security Settings Checklist

These actions cannot be completed from git commits and must be performed manually by the repository owner in GitHub Settings:

- [ ] **MANUAL**: Run `gitleaks` / history scan across all commits and branches before changing visibility to public.
- [ ] **MANUAL**: Configure **Branch Protection Rules** on `main` (require PR reviews, require all CI checks passing, block force-pushes & deletions).
- [ ] **MANUAL**: Enable **Secret Scanning** and **Push Protection** under *Settings → Code security*.
- [ ] **MANUAL**: Enable **Dependabot alerts** and **Dependabot security updates** (Maven, pip, Go, npm, GitHub Actions).
- [ ] **MANUAL**: Enable **Private Vulnerability Reporting** under *Settings → Code security* (referenced by `SECURITY.md`).
- [ ] **MANUAL**: Enable **GitHub Discussions** under *Settings → General → Features* (referenced by `.github/ISSUE_TEMPLATE/config.yml`).
- [ ] **MANUAL**: Paste the **About description** and **20 Topics** from Section 2 above.
- [ ] **MANUAL**: Upload the **1280 × 640 social preview PNG** under *Settings → General → Social preview*.
- [ ] **MANUAL**: Publish initial tagged release binaries for `kfs-verify` (Linux/macOS/Windows) accompanied by a `SHA256SUMS` file (and optional Cosign signatures).
