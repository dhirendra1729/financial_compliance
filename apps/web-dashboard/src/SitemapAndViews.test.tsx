import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { setAuthToken } from "./lib/api";

const MOCK_PERSONAS = [
  {
    personaId: "officer-alpha",
    subject: "officer-alpha",
    tenantId: "TENANT_ALPHA",
    role: "COMPLIANCE_OFFICER",
    roles: ["COMPLIANCE_OFFICER"],
    displayName: "Compliance Officer (Alpha)",
    description: "Drafts rules, manages packs, webhooks, audits, and cases",
  },
  {
    personaId: "dpo-alpha",
    subject: "dpo-alpha",
    tenantId: "TENANT_ALPHA",
    role: "DPO",
    roles: ["DPO"],
    displayName: "Data Protection Officer (Alpha)",
    description: "Reveals vaulted PII and runs crypto-shredding",
  },
];

function mockDevAuth(url: string, init?: RequestInit): Response | null {
  if (url.endsWith("/api/v1/auth/mode")) {
    return new Response(
      JSON.stringify({
        mode: "dev",
        oidcConfigured: false,
        oidcIssuerUri: "",
        personas: MOCK_PERSONAS,
      }),
      { status: 200 }
    );
  }
  if (url.endsWith("/api/v1/auth/dev-token") && init?.method === "POST") {
    const body = JSON.parse(String(init.body ?? "{}")) as { personaId?: string };
    const persona =
      MOCK_PERSONAS.find((p) => p.personaId === body.personaId) ?? MOCK_PERSONAS[0];
    return new Response(
      JSON.stringify({
        token: `dev-jwt-${persona.personaId}`,
        subject: persona.subject,
        tenantId: persona.tenantId,
        roles: persona.roles,
        displayName: persona.displayName,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
      { status: 200 }
    );
  }
  return null;
}

function baseHealthResponses(url: string): Response | null {
  if (url.endsWith("/api/v1/system/health")) {
    return new Response(
      JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
      { status: 200 }
    );
  }
  if (url.endsWith("/api/v1/privacy/tessera/health")) {
    return new Response(JSON.stringify({ status: "UP", treeSize: 12 }), { status: 200 });
  }
  if (url.endsWith("/api/v1/privacy/tessera/checkpoint")) {
    return new Response(
      JSON.stringify({
        origin: "kfs.audit.log",
        treeSize: 12,
        rootHashHex: "deadbeef1234567890",
        checkpointText: "kfs.audit.log\n12\n...",
        verifierKey: "kfs.audit.log+abcd",
      }),
      { status: 200 }
    );
  }
  return null;
}

describe("Complete 15-route sitemap & Stage 1 backend-to-frontend wiring", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    setAuthToken(null);
    window.location.hash = "#rules";
  });

  it("evaluates Pre-Disbursal Decision Gate, handles 404 lookup, and deep-links to #cases and #trust", async () => {
    window.location.hash = "#gate";
    let sentIdempotencyHeader: string | null = null;
    const mockCase = {
      caseId: "case-gate-99",
      tenantId: "TENANT_ALPHA",
      originType: "GATE_DECISION",
      originRefId: "dec-99",
      dedupKey: "GATE:NBFC-GATE-DEMO:IN-RBI-KFS-APR-01",
      companyId: "NBFC-GATE-DEMO",
      ruleId: "IN-RBI-KFS-APR-01",
      ruleVersionNum: 1,
      verdictOutcome: "FAIL",
      severity: "HIGH",
      waivable: true,
      status: "OPEN",
      slaDueAt: new Date(Date.now() + 86_400_000).toISOString(),
      slaBreachedAt: null,
      assigneeSubject: null,
      occurrenceCount: 1,
      summaryText: "APR exceeds ceiling",
      z3RemediationJson: null,
      remediationEvidenceJson: "[]",
      externalTicketRefsJson: "[]",
      verifiedReAuditRefId: null,
      closedBy: null,
      closedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = mockDevAuth(url, init);
        if (auth) return auth;
        const base = baseHealthResponses(url);
        if (base) return base;

        if (url.endsWith("/api/v2/decisions/evaluate") && init?.method === "POST") {
          const headers = (init.headers ?? {}) as Record<string, string>;
          sentIdempotencyHeader = headers["Idempotency-Key"] ?? null;
          return new Response(
            JSON.stringify({
              decisionId: "dec-99",
              idempotencyKey: sentIdempotencyHeader ?? "gate-1",
              overallVerdict: "FAIL",
              replayed: false,
              latencyMs: 2,
              asOfDate: "2026-12-27",
              auditEventId: "evt-99",
              chainId: "gate-chain-99",
              rulesEvaluated: 1,
              results: [
                {
                  ruleId: "IN-RBI-KFS-APR-01",
                  ruleVersionId: "rv-1",
                  versionNum: 1,
                  jurisdiction: "IN",
                  citationRef: "RBI/2025/KFS",
                  applicability: { applicable: true, status: "APPLICABLE", trace: null },
                  trace: { nodeId: "n1", op: "DECIMAL_CMP", verdict: "FAIL", detail: "28.5 > 24.0" },
                },
              ],
              waivedRuleIds: [],
              activeWaiverIds: [],
              openedCaseIds: ["case-gate-99"],
            }),
            { status: 200, headers: { "X-Idempotency-Replayed": "false" } }
          );
        }
        if (url.includes("/api/v2/decisions/idempotency/missing-key")) {
          return new Response(JSON.stringify({ code: "NOT_FOUND", message: "Not found" }), {
            status: 404,
          });
        }
        if (url.endsWith("/api/v2/cases/case-gate-99")) {
          return new Response(JSON.stringify({ exceptionCase: mockCase, activity: [], waivers: [] }), {
            status: 200,
          });
        }
        if (url.includes("/api/v2/cases")) {
          return new Response(JSON.stringify([mockCase]), { status: 200 });
        }
        if (url.endsWith("/api/v1/audit/chains/gate-chain-99/verify")) {
          return new Response(
            JSON.stringify({
              chainId: "gate-chain-99",
              valid: true,
              totalEvents: 1,
              brokenSeq: null,
              detail: "Chain intact",
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/v1/audit/chains/gate-chain-99/events")) {
          return new Response(
            JSON.stringify([
              {
                seq: 1,
                eventId: "evt-99",
                eventType: "DECISION_GATE",
                verdict: "FAIL",
                entryHash: "abcd1234ef567890",
                occurredAt: new Date().toISOString(),
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Pre-Disbursal Decision Gate/i })).toBeInTheDocument();
    });
    const lookupTab = await screen.findByRole("tab", { name: /Lookup Receipt/i });

    // Check 404 lookup stays inline and clean
    fireEvent.click(lookupTab);
    fireEvent.change(screen.getByLabelText("Idempotency key to look up"), {
      target: { value: "missing-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Lookup Receipt/i }));
    await waitFor(() => {
      expect(screen.getByText(/No stored decision/i)).toBeInTheDocument();
    });

    // Switch back to Evaluate Disbursal tab and run evaluation with preset and custom idempotency key
    fireEvent.click(screen.getByRole("tab", { name: /Evaluate Disbursal/i }));
    fireEvent.click(screen.getByRole("button", { name: /APR Overcharge Block/i }));
    fireEvent.change(screen.getByLabelText(/Idempotency-Key/i), {
      target: { value: "idem-test-99" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Evaluate Disbursal/i }));

    await waitFor(() => {
      expect(screen.getByText(/2 ms/)).toBeInTheDocument();
      expect(screen.getByText(/IN-RBI-KFS-APR-01/)).toBeInTheDocument();
    });
    expect(sentIdempotencyHeader).toBe("idem-test-99");

    // Deep-link to #cases
    fireEvent.click(screen.getByRole("button", { name: /case-gate-99/i }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#cases");
      expect(screen.getAllByText(/APR exceeds ceiling/i).length).toBeGreaterThanOrEqual(1);
    });

    // Navigate back to #gate, re-check deep-link to #trust
    fireEvent.click(screen.getByRole("button", { name: /^Decision Gate$/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Pre-Disbursal Decision Gate/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Evaluate Disbursal/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /gate-chain-99/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /gate-chain-99/i }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#trust");
      expect(screen.getByText(/Chain intact/i)).toBeInTheDocument();
    });
  });

  it("displays bundled catalog packs in #packs, verifies golden fixtures, and installs as REVIEW_PENDING", async () => {
    window.location.hash = "#packs";
    const mockPack = {
      packRowId: "pack-row-1",
      packId: "in_rbi_dl_kfs_2025",
      packVersion: "1.0.0",
      scope: "TENANT",
      tenantId: "TENANT_ALPHA",
      countryCode: "IN",
      subdivisionCode: null,
      regulatorCode: "RBI",
      currencyCode: "INR",
      localeProfile: "en-IN",
      mathKernelId: "IN_RBI_APR_V1",
      dayCountConvention: "ACT_365_FIXED",
      effectiveDate: "2025-04-01",
      factSchemaId: "schema-1",
      manifestJcsJson: "{\"pack_id\":\"in_rbi_dl_kfs_2025\"}",
      manifestSha256: "abc123def456",
      signatureBase64: "sig==",
      signingKeyRowId: "k-row-1",
      signingKeyId: "kfs-dev-ed25519",
      packStatus: "VERIFIED",
      rulesCount: 7,
      createdAt: new Date().toISOString(),
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = mockDevAuth(url, init);
        if (auth) return auth;
        const base = baseHealthResponses(url);
        if (base) return base;

        if (url.endsWith("/api/v1/packs/catalog")) {
          return new Response(
            JSON.stringify([
              {
                stem: "in_rbi_dl_kfs_2025",
                packId: "in_rbi_dl_kfs_2025",
                packVersion: "1.0.0",
                countryCode: "IN",
                subdivisionCode: null,
                regulatorCode: "RBI",
                currencyCode: "INR",
                localeProfile: "en-IN",
                mathKernelId: "IN_RBI_APR_V1",
                dayCountConvention: "ACT_365_FIXED",
                effectiveDate: "2025-04-01",
                legalReviewStatus: "ENGINEERING_DRAFT_PENDING_COUNSEL",
                factSchemaSha256: "c6a66923d0738da8b271",
                rulesCount: 7,
                fixturesCount: 16,
                manifestJson: "{\"pack_id\":\"in_rbi_dl_kfs_2025\"}",
                schemaJson: "{\"type\":\"object\"}",
                fixturesJson: "[]",
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/v1/packs/pack-row-1/verify-fixtures") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              totalFixtures: 16,
              passedFixtures: 16,
              failedFixtures: 0,
              passRate: 1.0,
              failures: [],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/v1/packs/pack-row-1/install") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              packRowId: "pack-row-1",
              packId: "in_rbi_dl_kfs_2025",
              packVersion: "1.0.0",
              fixtureReport: {
                totalFixtures: 16,
                passedFixtures: 16,
                failedFixtures: 0,
                passRate: 1.0,
                failures: [],
              },
              stagedRuleVersionIds: ["rv-1"],
              stagedRuleIds: ["IN-RBI-KFS-APR-01"],
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/v1/packs/pack-row-1")) {
          return new Response(JSON.stringify(mockPack), { status: 200 });
        }
        if (url.includes("/api/v1/packs?") || url.endsWith("/api/v1/packs")) {
          return new Response(JSON.stringify([mockPack]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getAllByText(/in_rbi_dl_kfs_2025/).length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/Draft \(Pending Counsel\)/i)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /Verify Golden Fixtures/i }));
    await waitFor(() => {
      expect(screen.getByText("100.0%")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Install Pack \(Stage REVIEW_PENDING\)/i }));
    await waitFor(() => {
      expect(screen.getByText(/IN-RBI-KFS-APR-01/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Review Staged Rules/i }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#rules");
    });
  });

  it("handles Webhooks one-time secret reveal, clear on dismiss, DLQ replay, and Async Jobs enqueue", async () => {
    window.location.hash = "#webhooks";
    let replayed = false;
    let enqueuedJob = false;
    const mockSub = {
      subscriptionId: "sub-1",
      name: "SIEM Alerts",
      targetUrl: "https://hooks.bank.example/kfs",
      eventTypes: ["decision.blocked"],
      secretPrefix: "whsec_ab12",
      status: "ACTIVE",
      createdBy: "officer-alpha",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = mockDevAuth(url, init);
        if (auth) return auth;
        const base = baseHealthResponses(url);
        if (base) return base;

        if (url.endsWith("/api/v2/webhooks/subscriptions") && init?.method === "POST") {
          return new Response(
            JSON.stringify({ subscription: mockSub, signingSecret: "whsec_onetime_secret_XYZ" }),
            { status: 201 }
          );
        }
        if (url.includes("/api/v2/webhooks/subscriptions")) {
          return new Response(JSON.stringify([mockSub]), { status: 200 });
        }
        if (url.includes("/api/v2/webhooks/dlq/dlq-1/replay") && init?.method === "POST") {
          replayed = true;
          return new Response(
            JSON.stringify({
              deliveryId: "dlq-1",
              subscriptionId: "sub-1",
              eventId: "ev-1",
              eventType: "decision.blocked",
              payloadJcsJson: "{\"event\":\"decision.blocked\"}",
              status: "PENDING",
              attempts: 8,
              maxAttempts: 8,
              nextAttemptAt: new Date().toISOString(),
              lastHttpStatus: 503,
              lastError: "Upstream unavailable",
              deliveredAt: null,
              deadLetteredAt: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/v2/webhooks/dlq")) {
          return new Response(
            JSON.stringify(
              replayed
                ? []
                : [
                    {
                      deliveryId: "dlq-1",
                      subscriptionId: "sub-1",
                      eventId: "ev-1",
                      eventType: "decision.blocked",
                      payloadJcsJson: "{\"event\":\"decision.blocked\"}",
                      status: "DEAD_LETTERED",
                      attempts: 8,
                      maxAttempts: 8,
                      nextAttemptAt: new Date().toISOString(),
                      lastHttpStatus: 503,
                      lastError: "Upstream unavailable",
                      deliveredAt: null,
                      deadLetteredAt: new Date().toISOString(),
                      createdAt: new Date().toISOString(),
                      updatedAt: new Date().toISOString(),
                    },
                  ]
            ),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/v1/jobs") && init?.method === "POST") {
          enqueuedJob = true;
          return new Response(
            JSON.stringify({
              jobId: "job-42",
              tenantId: "TENANT_ALPHA",
              jobType: "BATCH_AUDIT",
              status: "QUEUED",
              payloadJson: "{\"batchId\":\"b-1\"}",
              resultJson: null,
              errorCode: null,
              errorMessage: null,
              requestedBy: "officer-alpha",
              attempts: 0,
              maxAttempts: 3,
              lockedBy: null,
              lockedAt: null,
              runAfter: new Date().toISOString(),
              startedAt: null,
              finishedAt: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
            { status: 202 }
          );
        }
        if (url.includes("/api/v1/jobs")) {
          return new Response(
            JSON.stringify(
              enqueuedJob
                ? [
                    {
                      jobId: "job-42",
                      tenantId: "TENANT_ALPHA",
                      jobType: "BATCH_AUDIT",
                      status: "QUEUED",
                      payloadJson: "{\"batchId\":\"b-1\"}",
                      resultJson: null,
                      errorCode: null,
                      errorMessage: null,
                      requestedBy: "officer-alpha",
                      attempts: 0,
                      maxAttempts: 3,
                      lockedBy: null,
                      lockedAt: null,
                      runAfter: new Date().toISOString(),
                      startedAt: null,
                      finishedAt: null,
                      createdAt: new Date().toISOString(),
                      updatedAt: new Date().toISOString(),
                    },
                  ]
                : []
            ),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Webhooks & Dead-Letter Queue/i })).toBeInTheDocument();
    });

    fireEvent.click(await screen.findByRole("button", { name: /New Subscription/i }));
    const createSubDialog = screen.getByRole("dialog");
    fireEvent.change(within(createSubDialog).getByLabelText(/Subscription Name/i), {
      target: { value: "SIEM Alerts" },
    });
    fireEvent.change(within(createSubDialog).getByLabelText(/HTTPS Target URL/i), {
      target: { value: "https://hooks.bank.example/kfs" },
    });
    fireEvent.click(within(createSubDialog).getByRole("button", { name: /^Select All$/i }));
    fireEvent.click(within(createSubDialog).getByRole("button", { name: /Create Subscription/i }));

    await waitFor(() => {
      expect(screen.getByText(/whsec_onetime_secret_XYZ/)).toBeInTheDocument();
    });
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.getItem("whsec_onetime_secret_XYZ")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Dismiss/i }));
    await waitFor(() => {
      expect(screen.queryByText(/whsec_onetime_secret_XYZ/)).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: /Replay Delivery/i }));
    await waitFor(() => {
      expect(replayed).toBe(true);
    });

    // Switch to Async Jobs (#jobs) and enqueue a job via SlideOverDrawer
    fireEvent.click(screen.getByRole("button", { name: /Async Jobs/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Async Background Jobs/i })).toBeInTheDocument();
    });
    fireEvent.click(await screen.findByRole("button", { name: /Enqueue Job/i }));
    const enqueueDialog = screen.getByRole("dialog");
    fireEvent.click(within(enqueueDialog).getByRole("button", { name: /Enqueue Job/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/job-42/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it("supports upgraded HealthView 10-tile grid, TrustLedger proof export & DPO reveal", async () => {
    window.location.hash = "#trust";
    const createObjectUrl = vi.fn(() => "blob:mock-kfsproof");
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = mockDevAuth(url, init);
        if (auth) return auth;
        const base = baseHealthResponses(url);
        if (base) return base;

        if (url.endsWith("/api/v1/audit/chains")) {
          return new Response(
            JSON.stringify([
              {
                chainId: "audit-chain-1",
                eventCount: 2,
                latestSeq: 2,
                latestEntryHash: "0123456789abcdef0123456789abcdef",
                lastOccurredAt: new Date().toISOString(),
              },
            ]),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/v1/privacy/tessera/bundles/audit-chain-1")) {
          return new Response(
            JSON.stringify({
              formatVersion: "kfsproof.v1",
              exportedAt: new Date().toISOString(),
              chainId: "audit-chain-1",
              origin: "kfs.audit.log",
              verifierKey: "kfs.audit.log+abcd",
              checkpointText: "kfs.audit.log\n12\n...",
              treeSize: 12,
              rootHashHex: "deadbeef",
              events: [],
            }),
            {
              status: 200,
              headers: {
                "Content-Disposition": 'attachment; filename="audit-chain-1.kfsproof.json"',
              },
            }
          );
        }
        if (url.endsWith("/api/v1/privacy/vault/tok-123")) {
          return new Response(
            JSON.stringify({
              customerPseudonymToken: "tok-123",
              companyId: "NBFC_1",
              piiJson: "{\"pan\":\"ABCDE1234F\"}",
              legalRetentionUntil: "2030-01-01",
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("audit-chain-1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Export \.kfsproof\.json/i }));
    await waitFor(() => {
      expect(screen.getByText(/kfs-verify --bundle audit-chain-1\.kfsproof\.json/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Pseudonym Token/i), {
      target: { value: "tok-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Reveal PII/i }));
    await waitFor(() => {
      expect(screen.getByText(/ABCDE1234F/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /System Health/i }));
    await waitFor(() => {
      expect(screen.getByText("Signed Packs")).toBeInTheDocument();
      expect(screen.getByText("Webhook DLQ")).toBeInTheDocument();
      expect(screen.getAllByText("Async Jobs").length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText("Open Cases").length).toBeGreaterThanOrEqual(1);
    });
  });

  it("supports IDE dark/light theme toggle, collapsible sidebar, Ctrl+K CommandPalette navigation, UnderlineTabs keyboard nav, and SlideOverDrawer Escape close", async () => {
    window.location.hash = "#gate";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = mockDevAuth(url, init);
        if (auth) return auth;
        const base = baseHealthResponses(url);
        if (base) return base;
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    const { container } = render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Pre-Disbursal Decision Gate/i })).toBeInTheDocument();
    });

    // 1. Default dark theme -> toggle to Crisp Light theme
    const shell = container.querySelector(".wb-shell");
    expect(shell).not.toBeNull();
    expect(shell).toHaveAttribute("data-wb-theme", "dark");

    const themeBtn = screen.getByRole("button", { name: /Toggle color theme/i });
    expect(themeBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(themeBtn);
    expect(shell).toHaveAttribute("data-wb-theme", "light");
    expect(themeBtn).toHaveAttribute("aria-pressed", "false");

    // 2. Collapsible sidebar toggle updates aria-expanded cleanly
    const collapseBtn = screen.getByRole("button", { name: /Collapse sidebar/i });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    expect(collapseBtn).toHaveAttribute("aria-controls", "workbench-sidebar");
    fireEvent.click(collapseBtn);
    const expandBtn = screen.getByRole("button", { name: /Expand sidebar/i });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expandBtn);
    expect(screen.getByRole("button", { name: /Collapse sidebar/i })).toHaveAttribute(
      "aria-expanded",
      "true"
    );

    // 3. UnderlineTabs keyboard navigation (ArrowRight -> Lookup Receipt, ArrowLeft -> Evaluate Disbursal)
    const evaluateTab = await screen.findByRole("tab", { name: /Evaluate Disbursal/i });
    const lookupTab = screen.getByRole("tab", { name: /Lookup Receipt/i });
    expect(evaluateTab).toHaveAttribute("aria-selected", "true");
    evaluateTab.focus();
    fireEvent.keyDown(evaluateTab, { key: "ArrowRight" });
    expect(lookupTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(lookupTab);
    fireEvent.keyDown(lookupTab, { key: "ArrowLeft" });
    expect(evaluateTab).toHaveAttribute("aria-selected", "true");

    // 4. Open CommandPalette via Ctrl+K, filter "webhooks", press Enter -> navigates to #webhooks
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const paletteDialog = await screen.findByRole("dialog", { name: /Command palette/i });
    const searchInput = within(paletteDialog).getByRole("combobox", { name: /Search commands/i });
    expect(document.activeElement).toBe(searchInput);

    fireEvent.change(searchInput, { target: { value: "webhooks" } });
    fireEvent.keyDown(window, { key: "Enter" });

    await waitFor(() => {
      expect(window.location.hash).toBe("#webhooks");
      expect(screen.queryByRole("dialog", { name: /Command palette/i })).toBeNull();
    });
    expect(
      await screen.findByRole("heading", { name: /Webhooks & Dead-Letter Queue/i })
    ).toBeInTheDocument();

    // 5. Open SlideOverDrawer (New Subscription) -> verify initial focus -> type in 2nd input -> stays focused -> press Escape -> closes & restores focus
    const newSubBtn = await screen.findByRole("button", { name: /New Subscription/i });
    newSubBtn.focus();
    fireEvent.click(newSubBtn);

    const drawer = await screen.findByRole("dialog");
    expect(drawer).toHaveAttribute("aria-modal", "true");
    expect(drawer.contains(document.activeElement)).toBe(true);

    const urlInput = within(drawer).getByLabelText(/HTTPS Target URL/i);
    urlInput.focus();
    fireEvent.change(urlInput, { target: { value: "https://hooks.bank.example/focus-test" } });
    expect(document.activeElement).toBe(urlInput);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(newSubBtn);
  });

  it("renders non-collapsible top-left dropdown menus, editor tab bar, and collapsible bottom & right panels", async () => {
    window.location.hash = "#gate";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = mockDevAuth(url, init);
        if (auth) return auth;
        const base = baseHealthResponses(url);
        if (base) return base;
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    const { container } = render(<App />);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Pre-Disbursal Decision Gate/i })
      ).toBeInTheDocument();
    });

    const shell = container.querySelector(".wb-shell");
    expect(shell).toHaveAttribute("data-theme", "dark");
    expect(shell).toHaveAttribute("data-wb-theme", "dark");

    // 1. Top Editor Tab Bar renders role="tablist" with active role="tab"
    const tabBar = screen.getByRole("tablist", { name: "Open workspace tabs" });
    expect(within(tabBar).getByRole("tab", { name: /Decision Gate/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    // 2. Top-left non-collapsible menu opens floating dropdown and navigates
    const menubar = screen.getByRole("menubar", { name: "Workbench menu" });
    const rulesMenuTrigger = within(menubar).getByRole("menuitem", { name: "Rules" });
    fireEvent.click(rulesMenuTrigger);
    const rulesMenu = await screen.findByRole("menu", { name: "Rules menu" });
    fireEvent.click(within(rulesMenu).getByRole("menuitem", { name: /Policy Q&A Chat/i }));

    await waitFor(() => {
      expect(window.location.hash).toBe("#qa");
      expect(screen.queryByRole("menu", { name: "Rules menu" })).toBeNull();
    });
    expect(within(tabBar).getByRole("tab", { name: /Policy Chat/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    // 3. Bottom Utility Panel toggles via top-right button & Ctrl+J shortcut
    const bottomToggle = screen.getByRole("button", { name: /Expand bottom panel/i });
    expect(bottomToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(bottomToggle);
    expect(
      screen.getByRole("button", { name: /Collapse bottom panel/i })
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Bottom utility panel" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Bottom utility panel" })).toBeNull();
    });

    // 4. Right Inspector Panel toggles via button & Ctrl+\ shortcut
    const rightCollapse = screen.getByRole("button", { name: /Collapse right panel/i });
    expect(rightCollapse).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(rightCollapse);
    expect(
      screen.getByRole("button", { name: /Expand right panel/i })
    ).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(window, { key: "\\", ctrlKey: true });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Collapse right panel/i })
      ).toHaveAttribute("aria-expanded", "true");
    });

    // 5. Collapse primary sidebar — top-left menu remains visible and usable
    fireEvent.click(screen.getByRole("button", { name: /Collapse sidebar/i }));
    expect(screen.queryByRole("navigation", { name: "Compliance workspaces" })).toBeNull();
    expect(screen.getByRole("menubar", { name: "Workbench menu" })).toBeInTheDocument();
  });
});
