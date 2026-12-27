import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { setAuthToken } from "./lib/api";

const MOCK_DEV_PERSONAS = [
  {
    personaId: "officer-alpha",
    subject: "officer-alpha",
    tenantId: "TENANT_ALPHA",
    role: "COMPLIANCE_OFFICER",
    roles: ["COMPLIANCE_OFFICER"],
    displayName: "Compliance Officer (Alpha)",
    description: "Drafts rules, runs audits/batches, manages BYOK settings, approves peer rules",
  },
  {
    personaId: "approver-alpha",
    subject: "approver-alpha",
    tenantId: "TENANT_ALPHA",
    role: "APPROVER",
    roles: ["APPROVER"],
    displayName: "Rule Approver (Alpha)",
    description: "4-eyes independent reviewer for approving & activating drafted rules",
  },
  {
    personaId: "officer-beta",
    subject: "officer-beta",
    tenantId: "TENANT_BETA",
    role: "COMPLIANCE_OFFICER",
    roles: ["COMPLIANCE_OFFICER"],
    displayName: "Compliance Officer (Beta)",
    description: "Isolated TENANT_BETA workspace for cross-tenant RLS verification",
  },
];

function handleMockDevAuth(url: string, init?: RequestInit): Response | null {
  if (url.endsWith("/api/v1/auth/mode")) {
    return new Response(
      JSON.stringify({
        mode: "dev",
        oidcConfigured: false,
        oidcIssuerUri: "",
        personas: MOCK_DEV_PERSONAS,
      }),
      { status: 200 }
    );
  }
  if (url.endsWith("/api/v1/auth/dev-token") && init?.method === "POST") {
    const parsed = JSON.parse(String(init.body ?? "{}")) as { personaId?: string };
    const persona =
      MOCK_DEV_PERSONAS.find((p) => p.personaId === parsed.personaId) ?? MOCK_DEV_PERSONAS[0];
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

describe("Code-as-Auditor Midnight Transit Enamel Workbench", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    setAuthToken(null);
  });

  it("renders the Compliance Interchange Overview and exercises Employee Q&A citations", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authRes = handleMockDevAuth(url, init);
      if (authRes) return authRes;
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/privacy/tessera/checkpoint")) {
        return new Response(
          JSON.stringify({
            origin: "kfs.audit.log",
            treeSize: 48,
            rootHashHex: "4f9a82e1deadbeef",
            checkpointText: "kfs.audit.log\n48\n...",
            verifierKey: "kfs.audit.log+1234",
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/rules/review-queue") || url.includes("/api/v1/rules/active")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/api/v1/assistant/query") && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body ?? "{}")) as {
          question?: string;
          history?: Array<{ role: string; content: string }>;
        };
        const hasHistory = Array.isArray(parsed.history) && parsed.history.length >= 2;
        return new Response(
          JSON.stringify({
            question: parsed.question ?? "Rate cap?",
            tenantId: "TENANT_ALPHA",
            role: "ANALYST",
            asOfDate: "2026-12-06",
            includeHistory: false,
            answer: hasHistory
              ? "In plain terms, the 18% cap applies as simple annual interest without compounding [CIT:01950000-0000-7000-8000-000000000001]."
              : "Maximum simple interest cap is 18% [CIT:01950000-0000-7000-8000-000000000001].",
            grounded: true,
            refusalReason: null,
            modelUsed: "qwen2.5:7b",
            citations: [
              {
                chunkId: "01950000-0000-7000-8000-000000000001",
                ruleId: "MH_MLA_2014_S2_14_S31",
                sectionTitle: "MH_MLA_2014 Section 31",
                ruleStatus: "ACTIVE",
                validFrom: "2014-01-01",
                excerpt: "18% simple interest cap",
              },
            ],
            retrievedChunks: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/audits/documents") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            auditRunId: "01a24f3a-7361-7008-b311-f3f5d40de9d1",
            companyId: "NBFC-DEMO-1",
            companyType: "RBI_NBFC",
            targetState: "MH",
            asOfDate: "2026-12-07",
            overallVerdict: "INDETERMINATE",
            docSha256: "e4989bd92606f655792802046622ad3f906ded3a90f1627658f346cbba47cc3a",
            ipiFlags: [],
            unverifiedFields: [],
            missingFields: ["epi_amount"],
            ruleResults: [
              {
                ruleId: "ITEST_MH_MLA_CAP",
                versionNum: 2,
                jurisdiction: "MH",
                citationRef: "MH_MLA_2014 Sec 31",
                applicability: { applicable: false, status: "NOT_APPLICABLE_EXEMPT", trace: { nodeId: "mh-app", op: "EXCEPTION_GUARD", verdict: "NOT_APPLICABLE_EXEMPT", detail: "Exception condition triggered" } },
                trace: null,
              },
            ],
          }),
          { status: 201 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.scrollTo = vi.fn();
    window.location.hash = "";
    vi.stubGlobal("fetch", mockFetch);

    render(<App />);
    expect(screen.getByText(/Verify Rules\./)).toBeInTheDocument();
    expect(screen.getByText("00:00 / 00:14")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2. Audit KFS" })).toBeInTheDocument();
    expect(screen.getByText("RBI KFS 2025")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /How checks are verified/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Math over chatbot guesswork/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Start verifying in four steps/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Try a Check in Rule Demo/i }));
    expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pass Case" }));
    expect(screen.getByText(/18.40% annual rate/)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /Open Workbench/i })[0]);
    expect(screen.getByRole("heading", { name: /Rules & Approval/i })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Add Custom Rule or Regulation/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Built-in Rule Packs/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Upload Text File/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Try Example/i }));
    expect(
      (screen.getByLabelText(/Rule or Regulation Name/i) as HTMLInputElement).value
    ).toBe("State Retail Lending Cap Amendment");
    const dock = screen.getByRole("navigation", { name: "Compliance workspaces" });
    expect(dock.querySelectorAll("button")).toHaveLength(13);
    expect(screen.getByText("Decision Gate")).toBeInTheDocument();
    expect(screen.getByText("Rules & Approval")).toBeInTheDocument();
    expect(screen.getByText("Jurisdiction Packs")).toBeInTheDocument();
    expect(screen.getByText("Exceptions & Waivers")).toBeInTheDocument();
    expect(screen.getByText("Document Checks")).toBeInTheDocument();
    expect(screen.getByText("Spreadsheet Batch")).toBeInTheDocument();
    expect(screen.getByText("Rule Impact")).toBeInTheDocument();
    expect(screen.getByText("Policy Chat")).toBeInTheDocument();
    expect(screen.getByText("Logs & Privacy")).toBeInTheDocument();
    expect(screen.getByText("Webhooks & DLQ")).toBeInTheDocument();
    expect(screen.getByText("Async Jobs")).toBeInTheDocument();
    expect(screen.getByText("System Health")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Rule Demo/i })).toBeNull();

    const headerBar = screen.getByRole("region", { name: "Workspace Header Bar" });
    expect(headerBar.textContent).not.toMatch(/Flags \d+|Gate \d+|4f9a82e1de/);
    expect(screen.queryByText(/Core:UP/)).toBeNull();

    fireEvent.click(screen.getByText("System Health"));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Service Health/i })).toBeInTheDocument();
      expect(screen.getAllByText(/4f9a82e1de/).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByText("Document Checks"));
    fireEvent.click(screen.getByText("Check Document"));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Results · NBFC-DEMO-1/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/ITEST_MH_MLA_CAP v2/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("Policy Chat"));
    fireEvent.change(screen.getByLabelText("Compliance chat message"), {
      target: { value: "What is the simple interest cap?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(screen.getByText(/Maximum simple interest cap is 18%/)).toBeInTheDocument();
    });
    expect(screen.getByText(/MH_MLA_2014_S2_14_S31/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Compliance chat message"), {
      target: { value: "Explain that in simpler terms" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(screen.getByText(/18% cap applies as simple annual interest/)).toBeInTheDocument();
    });
  });

  it("prompts on API Key toggle with zero keys, renders Settings masked keys, and evaluates Rule Demo", async () => {
    window.location.hash = "#demo";

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authRes = handleMockDevAuth(url, init);
      if (authRes) return authRes;
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/settings/llm")) {
        return new Response(
          JSON.stringify({
            activeMode: "LOCAL_OLLAMA",
            activeKeyId: null,
            consentAccepted: false,
            consentAcceptedAt: null,
            defaultLocalModel: "qwen2.5:7b",
            keys: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/settings/llm/mode") && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            status: 409,
            code: "MISSING_ACTIVE_API_KEY",
            error: "Missing Active API Key",
            message: "Add an API key in Settings before switching to BYOK_API mode.",
          }),
          { status: 409 }
        );
      }
      if (url.endsWith("/api/v1/demo/presets")) {
        return new Response(
          JSON.stringify([
            {
              presetId: "kfs-apr-cap",
              title: "RBI KFS Interest & Processing Fee Cap",
              category: "Fair Practice",
              plainRuleText: "Annual interest rate <= 24%",
              plainScenarioText: "annual_interest_rate_pct = 26.5",
              ruleAst: {
                op: "ALL_OF",
                nodeId: "root",
                children: [
                  { op: "DECIMAL_CMP", nodeId: "c1", leftFieldPath: "annual_interest_rate_pct", operator: "LTE", rightLiteral: 24 },
                ],
              },
              facts: { annual_interest_rate_pct: 26.5 },
              expectedSummary: "Fails c1",
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/demo/evaluate") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            supported: true,
            unsupportedReason: null,
            verdict: "FAIL",
            reasoningSummary: "Evaluated structured AST",
            backTranslation: "ALL OF: [annual_interest_rate_pct <= 24]",
            ruleAst: { op: "ALL_OF" },
            evaluatedFacts: { annual_interest_rate_pct: 26.5 },
            failingClauses: [
              {
                nodeId: "c1",
                op: "DECIMAL_CMP",
                verdict: "FAIL",
                title: "Numeric threshold check failed",
                detail: "26.5 LTE 24",
                observedSummary: "annual_interest_rate_pct = 26.5",
                expectedSummary: "Expected target: 24 (26.5 LTE 24)",
                missingFields: [],
                hint: "Adjust the numeric input to satisfy 26.5 LTE 24.",
              },
            ],
            missingFields: [],
            trace: { nodeId: "root", op: "ALL_OF", verdict: "FAIL" },
            activeLlmMode: "LOCAL_OLLAMA",
            modelUsed: "deterministic-ast",
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    vi.stubGlobal("fetch", mockFetch);
    render(<App />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Try a Rule Check/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Safe Practice Mode")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Compliance workspaces" })).toBeNull();

    // Quick Scenario Control stays synced with Facts JSON
    const rateInput = screen.getByLabelText("annual_interest_rate_pct") as HTMLInputElement;
    expect(rateInput.value).toBe("26.5");
    fireEvent.change(rateInput, { target: { value: "21.0" } });
    expect((screen.getByLabelText(/Scenario Facts JSON/i) as HTMLTextAreaElement).value).toContain(
      "21"
    );

    // Run structured evaluation and check diagnostic card
    fireEvent.click(screen.getByRole("button", { name: /Check Rule/i }));
    await waitFor(() => {
      expect(screen.getByText("Numeric threshold check failed")).toBeInTheDocument();
    });
    expect(screen.getByText(/ALL OF: \[annual_interest_rate_pct <= 24\]/)).toBeInTheDocument();
    expect(screen.getByText("annual_interest_rate_pct = 26.5")).toBeInTheDocument();

    // Click API Key toggle with 0 keys -> MissingKeyModal opens immediately over standalone #demo
    fireEvent.click(screen.getByRole("button", { name: "API Key" }));
    await waitFor(() => {
      expect(screen.getByText("Add an API Key to Enable Cloud Mode")).toBeInTheDocument();
    });
  });

  it("renders saved masked API keys in Settings and runs connection test probe", async () => {
    window.location.hash = "#settings";

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authRes = handleMockDevAuth(url, init);
      if (authRes) return authRes;
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/settings/llm")) {
        return new Response(
          JSON.stringify({
            activeMode: "LOCAL_OLLAMA",
            activeKeyId: "k1",
            consentAccepted: true,
            consentAcceptedAt: "2026-12-17T00:00:00Z",
            defaultLocalModel: "qwen2.5:7b",
            keys: [
              {
                keyId: "k1",
                label: "Work OpenAI Key",
                providerDialect: "openai",
                baseUrl: "https://api.openai.com/v1",
                modelId: "gpt-4o-mini",
                keyHint: "sk-pro...9999",
                kekVersion: "v1",
                lastProbeStatus: "UNVERIFIED",
                lastProbeError: null,
                lastProbedAt: null,
                updatedAt: "2026-12-17T00:00:00Z",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/v1/settings/llm/keys/k1/test") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            status: "VERIFIED",
            message: "Connected to openai and listed 2 models.",
            availableModels: ["gpt-4o-mini", "gpt-4.1"],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    vi.stubGlobal("fetch", mockFetch);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Work OpenAI Key")).toBeInTheDocument();
    });
    expect(screen.getByText("sk-pro...9999")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Test Key" }));
    await waitFor(() => {
      expect(screen.getByText(/Probe VERIFIED:/)).toBeInTheDocument();
    });
    expect(screen.getByText(/gpt-4o-mini, gpt-4.1/)).toBeInTheDocument();
  });

  it("auto-authenticates in dev mode, attaches Bearer tokens, switches personas, and replaces spoofable reviewer input", async () => {
    window.location.hash = "#rules";
    const capturedAuthHeaders: Array<{ url: string; auth: string | null }> = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuthHeaders.push({ url, auth: headers.Authorization ?? null });

      const authRes = handleMockDevAuth(url, init);
      if (authRes) return authRes;
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/rules/review-queue")) {
        if (headers.Authorization === "Bearer dev-jwt-officer-beta") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              ruleVersionId: "rv-1",
              ruleId: "TENANT_ALPHA_APR_CAP",
              issuer: "RBI",
              jurisdiction: "MH",
              domainPack: "LENDING_CAP",
              title: "Alpha APR Cap Amendment",
              versionNum: 1,
              status: "REVIEW_PENDING",
              validFrom: "2026-01-01",
              validTo: null,
              citationRef: "RBI/2026/01",
              sourceText: "APR shall not exceed 18%",
              astSha256: "abc123",
              compileMetricsJson: "{}",
              approvedBy: null,
              tenantId: "TENANT_ALPHA",
              createdBy: "officer-alpha",
              activatedBy: null,
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    vi.stubGlobal("fetch", mockFetch);
    render(<App />);

    // Auto-authenticated as officer-alpha in dev mode
    await waitFor(() => {
      expect(screen.getByLabelText("Switch demo account")).toBeInTheDocument();
    });
    expect(screen.queryByLabelText(/Reviewer Name/i)).toBeNull();
    expect(screen.getByLabelText("Verified reviewer identity")).toHaveTextContent(
      /Signed in as Compliance Officer \(Alpha\) \(COMPLIANCE_OFFICER\) · TENANT_ALPHA/
    );

    // Bearer token attached on protected API calls & 4-eyes note shown for self-authored draft
    await waitFor(() => {
      expect(screen.getByText("Alpha APR Cap Amendment")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Switch to an Approver account to approve your own draft/i)
    ).toBeInTheDocument();
    expect(
      capturedAuthHeaders.some(
        (c) =>
          c.url.endsWith("/api/v1/rules/review-queue") &&
          c.auth === "Bearer dev-jwt-officer-alpha"
      )
    ).toBe(true);
    // Public auth discovery & token endpoints must NEVER attach stale Bearer headers
    expect(
      capturedAuthHeaders
        .filter((c) => c.url.endsWith("/api/v1/auth/mode") || c.url.endsWith("/api/v1/auth/dev-token"))
        .every((c) => c.auth === null)
    ).toBe(true);

    // Switch persona to Rule Approver (Alpha) -> mints new token, updates identity, clears self-authored note
    fireEvent.change(screen.getByLabelText("Switch demo account"), {
      target: { value: "approver-alpha" },
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Verified reviewer identity")).toHaveTextContent(
        /Signed in as Rule Approver \(Alpha\) \(APPROVER\) · TENANT_ALPHA/
      );
    });
    await waitFor(() => {
      expect(
        capturedAuthHeaders.some(
          (c) =>
            c.url.endsWith("/api/v1/rules/review-queue") &&
            c.auth === "Bearer dev-jwt-approver-alpha"
        )
      ).toBe(true);
    });
    expect(
      screen.queryByText(/Switch to an Approver account to approve your own draft/i)
    ).toBeNull();

    // Switch persona to Compliance Officer (Beta) -> reloads isolated TENANT_BETA view
    fireEvent.change(screen.getByLabelText("Switch demo account"), {
      target: { value: "officer-beta" },
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Verified reviewer identity")).toHaveTextContent(
        /Signed in as Compliance Officer \(Beta\) \(COMPLIANCE_OFFICER\) · TENANT_BETA/
      );
    });
    await waitFor(() => {
      expect(screen.queryByText("Alpha APR Cap Amendment")).toBeNull();
    });
  });

  it("shows Enterprise SSO Sign-In screen in OIDC mode until verified via /api/v1/auth/me", async () => {
    window.location.hash = "#rules";

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.endsWith("/api/v1/auth/mode")) {
        return new Response(
          JSON.stringify({
            mode: "oidc",
            oidcConfigured: true,
            oidcIssuerUri: "https://idp.bank.example/realms/compliance",
            personas: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/auth/me")) {
        if (headers.Authorization === "Bearer oidc-valid-jwt") {
          return new Response(
            JSON.stringify({
              subject: "sso-user-42",
              tenantId: "BANK_CORP",
              primaryRole: "APPROVER",
              roles: ["APPROVER"],
              displayName: "Priya Menon",
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ status: 401, code: "UNAUTHORIZED", message: "Invalid JWT" }),
          { status: 401 }
        );
      }
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    vi.stubGlobal("fetch", mockFetch);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Enterprise SSO Sign-In/i })).toBeInTheDocument();
    });
    expect(screen.getByText("https://idp.bank.example/realms/compliance")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Enterprise Bearer Token/i), {
      target: { value: "oidc-valid-jwt" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Sign In with SSO Token/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Rules & Approval/i })).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Verified reviewer identity")).toHaveTextContent(
      /Signed in as Priya Menon \(APPROVER\) · BANK_CORP/
    );
  });

  it("supports DocumentAuditView PDF/TXT upload mode, rejects unsupported types, and sends multipart FormData with Bearer token", async () => {
    window.location.hash = "#docs";
    const uploadReq = { url: "", init: undefined as RequestInit | undefined };

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authRes = handleMockDevAuth(url, init);
      if (authRes) return authRes;
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/audits/documents/upload") && init?.method === "POST") {
        uploadReq.url = url;
        uploadReq.init = init;
        return new Response(
          JSON.stringify({
            auditRunId: "01a24f3a-7361-7008-b311-f3f5d40de9ff",
            companyId: "NBFC-DEMO-1",
            companyType: "RBI_NBFC",
            targetState: "MH",
            asOfDate: "2026-12-23",
            overallVerdict: "PASS",
            docSha256: "abc123deadbeef",
            ipiFlags: [],
            unverifiedFields: [],
            missingFields: [],
            ruleResults: [],
          }),
          { status: 201 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    vi.stubGlobal("fetch", mockFetch);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Upload PDF \/ TXT/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Upload PDF \/ TXT/i }));
    expect(screen.getByRole("button", { name: /Upload & Check Document/i })).toBeDisabled();

    // Reject unsupported .docx extension client-side
    const kfsInput = screen.getByLabelText(/Key Fact Statement/i) as HTMLInputElement;
    const unsupportedFile = new File(["not supported"], "loan.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    fireEvent.change(kfsInput, { target: { files: [unsupportedFile] } });
    await waitFor(() => {
      expect(screen.getByText(/is not supported\. Please select a \.pdf or \.txt file/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Upload & Check Document/i })).toBeDisabled();

    // Attach valid PDF and submit multipart upload
    const validPdf = new File(["%PDF-1.4\n%%EOF\n"], "kfs_packet.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(kfsInput, { target: { files: [validPdf] } });
    expect(screen.getByText("kfs_packet.pdf")).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: /Upload & Check Document/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Results · NBFC-DEMO-1/i })).toBeInTheDocument();
    });

    expect(uploadReq.url).toContain("/api/v1/audits/documents/upload");
    expect(uploadReq.init).toBeDefined();
    expect(uploadReq.init?.body).toBeInstanceOf(FormData);
    const formData = uploadReq.init?.body as FormData;
    expect(formData.get("companyId")).toBe("NBFC-DEMO-1");
    expect(formData.get("companyType")).toBe("RBI_NBFC");
    expect(formData.get("targetState")).toBe("MH");
    expect((formData.get("kfs") as File).name).toBe("kfs_packet.pdf");

    const uploadHeaders = (uploadReq.init?.headers ?? {}) as Record<string, string>;
    expect(uploadHeaders.Authorization).toBe("Bearer dev-jwt-officer-alpha");
    expect(uploadHeaders["Content-Type"]).toBeUndefined();
  });

  it("renders Exceptions & Waivers view with non-waivable locks and dual-control waiver approval", async () => {
    window.location.hash = "#cases";
    let approved = false;
    const mockCases = [
      {
        caseId: "case-ipi-1",
        tenantId: "TENANT_ALPHA",
        originType: "IPI_ALERT",
        originRefId: "run-1",
        dedupKey: "IPI:NBFC_1:PDF_IPI_GUARD",
        companyId: "NBFC_1",
        ruleId: "PDF_IPI_GUARD",
        ruleVersionNum: null,
        verdictOutcome: "IPI_THREAT",
        severity: "CRITICAL",
        waivable: false,
        status: "OPEN",
        slaDueAt: new Date(Date.now() + 3_600_000).toISOString(),
        slaBreachedAt: null,
        assigneeSubject: null,
        occurrenceCount: 1,
        summaryText: "Hidden prompt injection detected in KFS PDF",
        z3RemediationJson: null,
        remediationEvidenceJson: "[]",
        externalTicketRefsJson: "[]",
        verifiedReAuditRefId: null,
        closedBy: null,
        closedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      },
      {
        caseId: "case-apr-2",
        tenantId: "TENANT_ALPHA",
        originType: "GATE_DECISION",
        originRefId: "dec-2",
        dedupKey: "GATE_DECISION:NBFC_1:IN-RBI-KFS-APR-01",
        companyId: "NBFC_1",
        ruleId: "IN-RBI-KFS-APR-01",
        ruleVersionNum: 1,
        verdictOutcome: "FAIL",
        severity: "HIGH",
        waivable: true,
        status: "WAIVER_PENDING",
        slaDueAt: new Date(Date.now() + 72_000_000).toISOString(),
        slaBreachedAt: null,
        assigneeSubject: "analyst-alpha",
        occurrenceCount: 3,
        summaryText: "Pre-disbursal gate FAIL on rule IN-RBI-KFS-APR-01",
        z3RemediationJson: null,
        remediationEvidenceJson: "[]",
        externalTicketRefsJson: "[]",
        verifiedReAuditRefId: null,
        closedBy: null,
        closedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authRes = handleMockDevAuth(url, init);
      if (authRes) return authRes;
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(JSON.stringify({ springCore: "UP", postgres: "UP" }), { status: 200 });
      }
      if (url.includes("/api/v2/cases/case-ipi-1")) {
        return new Response(
          JSON.stringify({ exceptionCase: mockCases[0], activity: [], waivers: [] }),
          { status: 200 }
        );
      }
      if (url.includes("/api/v2/cases/case-apr-2")) {
        return new Response(
          JSON.stringify({
            exceptionCase: {
              ...mockCases[1],
              status: approved ? "WAIVED_ACTIVE" : "WAIVER_PENDING",
            },
            activity: [
              {
                activityId: "act-1",
                tenantId: "TENANT_ALPHA",
                caseId: "case-apr-2",
                eventType: "CASE_OPENED",
                actorSubject: "analyst-alpha",
                detailsJson: "{\"occurrenceCount\":3}",
                createdAt: new Date().toISOString(),
              },
            ],
            waivers: [
              {
                waiverId: "waiver-2",
                tenantId: "TENANT_ALPHA",
                caseId: "case-apr-2",
                ruleId: "IN-RBI-KFS-APR-01",
                scopeKey: "NBFC_1",
                justification: "Temporary rounding reconciliation window",
                compensatingControl: "Daily manual APR audit and fee refund reserve",
                requestedBy: "analyst-alpha",
                approverSubject: approved ? "approver-alpha" : null,
                reviewNotes: approved ? "Dual-control verified" : null,
                status: approved ? "APPROVED" : "PENDING",
                createdAt: new Date().toISOString(),
                decidedAt: approved ? new Date().toISOString() : null,
                expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/v2/waivers/waiver-2/approve") && init?.method === "POST") {
        approved = true;
        return new Response(JSON.stringify({ waiverId: "waiver-2", status: "APPROVED" }), { status: 200 });
      }
      if (url.includes("/api/v2/cases")) {
        return new Response(JSON.stringify(mockCases), { status: 200 });
      }
      if (url.includes("/api/v1/privacy/tessera/checkpoint")) {
        return new Response(JSON.stringify({ origin: "kfs.audit.log", treeSize: 10, rootHashHex: "abcd1234", checkpointText: "" }), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getAllByText("PDF_IPI_GUARD").length).toBeGreaterThan(0);
      expect(screen.getAllByText(/NON-WAIVABLE/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/Non-waivable hard stop/i)).toBeInTheDocument();
    });

    // Click the waivable APR case and approve its pending waiver as officer-alpha
    fireEvent.click(screen.getByText("IN-RBI-KFS-APR-01"));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Approve Waiver/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Approve Waiver/i }));
    await waitFor(() => {
      expect(approved).toBe(true);
    });
  });
});
