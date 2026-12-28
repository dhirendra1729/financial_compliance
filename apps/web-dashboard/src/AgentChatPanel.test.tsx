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
];

const MOCK_TOOLS = [
  {
    name: "cases_list",
    description: "List open compliance exception cases for the active tenant.",
    category: "Cases & Waivers",
    riskLevel: "READ_ONLY",
    inputSchema: { type: "object", properties: { status: { type: "string" } } },
  },
  {
    name: "rules_create_draft",
    description: "Create a new compliance rule draft awaiting maker-checker approval.",
    category: "Rules",
    riskLevel: "HIGH_IMPACT_WRITE",
    inputSchema: { type: "object", properties: { title: { type: "string" } } },
  },
];

function mockBaseApi(url: string, init?: RequestInit): Response | null {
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
    return new Response(
      JSON.stringify({
        token: "dev-jwt-officer-alpha",
        subject: "officer-alpha",
        tenantId: "TENANT_ALPHA",
        roles: ["COMPLIANCE_OFFICER"],
        displayName: "Compliance Officer (Alpha)",
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
      { status: 200 }
    );
  }
  if (url.endsWith("/api/v1/system/health")) {
    return new Response(
      JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
      { status: 200 }
    );
  }
  if (url.endsWith("/api/v1/agent/tools")) {
    return new Response(JSON.stringify(MOCK_TOOLS), { status: 200 });
  }
  return null;
}

describe("Compliance Agent right dock & AgentChatPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.scrollTo = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    setAuthToken(null);
    window.location.hash = "#rules";
  });

  it("opens and toggles the Agent panel via top-bar button and Ctrl+I while preserving 13 nav buttons and empty localStorage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const base = mockBaseApi(url, init);
        if (base) return base;
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("navigation", { name: "Compliance workspaces" })).toBeInTheDocument();
    });

    // Preserved invariants
    const nav = screen.getByRole("navigation", { name: "Compliance workspaces" });
    expect(nav.querySelectorAll("button")).toHaveLength(13);
    expect(window.localStorage.length).toBe(0);

    // Defaults to Inspector tab
    expect(screen.getByRole("tab", { name: "Inspector" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("agent-chat-panel")).toBeNull();

    // Open via top-bar Agent toggle button
    const agentToggle = screen.getByRole("button", { name: "Toggle compliance agent" });
    fireEvent.click(agentToggle);
    expect(await screen.findByTestId("agent-chat-panel")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Agent" })).toHaveAttribute("aria-selected", "true");

    // Collapse via Ctrl+I when already open on Agent
    fireEvent.keyDown(window, { key: "i", ctrlKey: true });
    await waitFor(() => {
      expect(screen.queryByTestId("agent-chat-panel")).toBeNull();
    });

    // Re-open directly to Agent via Ctrl+I
    fireEvent.keyDown(window, { key: "i", ctrlKey: true });
    expect(await screen.findByTestId("agent-chat-panel")).toBeInTheDocument();
  });

  it("loads RBAC-filtered tools, expands the tools list, and displays starter prompts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const base = mockBaseApi(url, init);
        if (base) return base;
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Toggle compliance agent" }));

    const toolsBtn = await screen.findByRole("button", { name: /2 tools/i });
    expect(toolsBtn).toHaveAttribute("aria-expanded", "false");

    // All 5 starter prompts visible when empty
    expect(screen.getByText("Audit this KFS PDF")).toBeInTheDocument();
    expect(screen.getByText("Check a loan before disbursal")).toBeInTheDocument();
    expect(screen.getByText("What exceptions are open?")).toBeInTheDocument();
    expect(screen.getByText("Draft a new RBI APR cap rule")).toBeInTheDocument();
    expect(screen.getByText("Verify audit log proofs")).toBeInTheDocument();

    // Expand tools list
    fireEvent.click(toolsBtn);
    const drawer = await screen.findByLabelText("Available compliance tools");
    expect(within(drawer).getByText("cases_list")).toBeInTheDocument();
    expect(within(drawer).getByText("rules_create_draft")).toBeInTheDocument();
    expect(within(drawer).getByText("READ_ONLY")).toBeInTheDocument();
    expect(within(drawer).getByText("WRITE")).toBeInTheDocument();

    // Filter tools list
    fireEvent.change(within(drawer).getByLabelText("Filter available tools"), {
      target: { value: "cases" },
    });
    expect(within(drawer).getByText("cases_list")).toBeInTheDocument();
    expect(within(drawer).queryByText("rules_create_draft")).toBeNull();
  });

  it("sends a prompt, renders READ_ONLY tool trace and deep-link chip, and navigates to #cases", async () => {
    const capture: { body: { message?: string; mode?: string } | null } = { body: null };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const base = mockBaseApi(url, init);
        if (base) return base;
        if (url.endsWith("/api/v1/agent/turn") && init?.method === "POST") {
          capture.body = JSON.parse(String(init.body ?? "{}")) as {
            message?: string;
            mode?: string;
          };
          return new Response(
            JSON.stringify({
              status: "COMPLETED",
              answer: "There are 2 open compliance exceptions awaiting review.",
              reasoning: "Fetched open cases via cases_list.",
              modelUsed: "qwen2.5:7b",
              steps: [
                {
                  toolName: "cases_list",
                  riskLevel: "READ_ONLY",
                  arguments: { status: "OPEN" },
                  ok: true,
                  latencyMs: 38,
                  summary: "Returned 2 open exception cases.",
                },
              ],
              pendingApproval: null,
              deepLinks: [{ label: "Open Exceptions", route: "#cases", entityId: null }],
              suggestedFollowUps: ["Summarize highest severity case"],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Toggle compliance agent" }));
    const panel = await screen.findByTestId("agent-chat-panel");

    fireEvent.click(within(panel).getByText("What exceptions are open?"));

    await waitFor(() => {
      expect(
        within(panel).getByText("There are 2 open compliance exceptions awaiting review.")
      ).toBeInTheDocument();
    });

    expect(capture.body?.mode).toBe("AGENT_CONFIRM_WRITES");
    expect(within(panel).getByText("cases_list")).toBeInTheDocument();
    expect(within(panel).getByText("READ_ONLY")).toBeInTheDocument();
    expect(within(panel).getByText("38ms")).toBeInTheDocument();
    expect(within(panel).getByText("Returned 2 open exception cases.")).toBeInTheDocument();

    // Click deep-link chip -> navigates to #cases
    fireEvent.click(within(panel).getByRole("button", { name: /Open Exceptions/i }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#cases");
    });
  });

  it("rejects .docx client-side, accepts .pdf, and submits FormData to /api/v1/agent/turn/multipart", async () => {
    const capture: { url: string; requestPart: string | null; file: File | null } = {
      url: "",
      requestPart: null,
      file: null,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const base = mockBaseApi(url, init);
        if (base) return base;
        if (url.endsWith("/api/v1/agent/turn/multipart") && init?.method === "POST") {
          capture.url = url;
          const fd = init.body as FormData;
          const reqVal = fd.get("request");
          capture.requestPart = typeof reqVal === "string" ? reqVal : null;
          const fileVal = fd.get("file");
          capture.file = fileVal instanceof File ? fileVal : null;
          return new Response(
            JSON.stringify({
              status: "COMPLETED",
              answer: "Audited sample-kfs.pdf: APR disclosure looks consistent.",
              reasoning: "Scanned uploaded PDF attachment.",
              modelUsed: "qwen2.5:7b",
              steps: [],
              pendingApproval: null,
              deepLinks: [],
              suggestedFollowUps: [],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Toggle compliance agent" }));
    const panel = await screen.findByTestId("agent-chat-panel");

    const fileInput = within(panel).getByLabelText("Attach document file") as HTMLInputElement;

    // 1. Reject .docx client-side
    const badFile = new File(["not supported"], "notes.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      /Only \.pdf, \.txt, and \.csv files are accepted/i
    );
    expect(within(panel).queryByText("notes.docx")).toBeNull();

    // 2. Accept valid .pdf
    const goodFile = new File(["%PDF-1.4\nSample KFS"], "sample-kfs.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [goodFile] } });
    expect(await within(panel).findByText("sample-kfs.pdf")).toBeInTheDocument();

    // 3. Submit message + file via multipart
    fireEvent.change(within(panel).getByLabelText("Message compliance agent"), {
      target: { value: "Audit this KFS attachment." },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Send to agent" }));

    await waitFor(() => {
      expect(
        within(panel).getByText("Audited sample-kfs.pdf: APR disclosure looks consistent.")
      ).toBeInTheDocument();
    });

    expect(capture.url).toMatch(/\/api\/v1\/agent\/turn\/multipart$/);
    expect(capture.requestPart).not.toBeNull();
    const parsedReq = JSON.parse(capture.requestPart ?? "{}") as { message?: string; mode?: string };
    expect(parsedReq.message).toBe("Audit this KFS attachment.");
    expect(parsedReq.mode).toBe("AGENT_CONFIRM_WRITES");
    expect(capture.file?.name).toBe("sample-kfs.pdf");
  });

  it("handles AWAITING_APPROVAL cards for both Approve & Execute and Cancel with exact approvalToken", async () => {
    const approvePayloads: Array<{ approvalToken: string; approve: boolean }> = [];
    let turnCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const base = mockBaseApi(url, init);
        if (base) return base;
        if (url.endsWith("/api/v1/agent/turn") && init?.method === "POST") {
          turnCount += 1;
          const token = turnCount === 1 ? "hmac-token-approve-1" : "hmac-token-cancel-2";
          return new Response(
            JSON.stringify({
              status: "AWAITING_APPROVAL",
              answer: "Please confirm creating this rule draft.",
              reasoning: "Creating a rule draft is a HIGH_IMPACT_WRITE.",
              modelUsed: "qwen2.5:7b",
              steps: [],
              pendingApproval: {
                approvalToken: token,
                toolName: "rules_create_draft",
                category: "Rules",
                riskLevel: turnCount === 1 ? "HIGH_IMPACT_WRITE" : "SAFE_WRITE",
                arguments: { title: "RBI 24% APR Cap", aprCap: 24 },
                reasoning: "Requires human approval before persisting draft.",
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
                attachmentFilename: null,
              },
              deepLinks: [],
              suggestedFollowUps: [],
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/v1/agent/approve") && init?.method === "POST") {
          const body = JSON.parse(String(init.body ?? "{}")) as {
            approvalToken: string;
            approve: boolean;
          };
          approvePayloads.push(body);
          return new Response(
            JSON.stringify({
              status: body.approve ? "COMPLETED" : "CANCELLED",
              answer: body.approve
                ? "Rule draft 'RBI 24% APR Cap' created successfully."
                : "Action 'rules_create_draft' was cancelled. No changes were applied.",
              reasoning: body.approve ? "Executed approved write." : "User cancelled.",
              modelUsed: "deterministic",
              steps: [],
              pendingApproval: null,
              deepLinks: [],
              suggestedFollowUps: [],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Toggle compliance agent" }));
    const panel = await screen.findByTestId("agent-chat-panel");

    // First turn -> Approve & Execute
    fireEvent.click(within(panel).getByText("Draft a new RBI APR cap rule"));
    const firstCard = await within(panel).findByTestId("approval-card");
    expect(within(firstCard).getByText("rules_create_draft")).toBeInTheDocument();
    expect(within(firstCard).getByText("HIGH_IMPACT_WRITE")).toBeInTheDocument();

    fireEvent.click(within(firstCard).getByRole("button", { name: "Approve & Execute" }));
    await waitFor(() => {
      expect(
        within(panel).getByText("Rule draft 'RBI 24% APR Cap' created successfully.")
      ).toBeInTheDocument();
    });
    expect(approvePayloads[0]).toMatchObject({
      approvalToken: "hmac-token-approve-1",
      approve: true,
    });
    expect(within(firstCard).getByRole("button", { name: "Approve & Execute" })).toBeDisabled();
    expect(within(firstCard).getByText("Approved and executed")).toBeInTheDocument();

    // Second turn -> Cancel
    const composer = within(panel).getByLabelText("Message compliance agent");
    fireEvent.change(composer, { target: { value: "Draft another APR rule." } });
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => {
      expect(within(panel).getAllByTestId("approval-card")).toHaveLength(2);
    });
    const secondCard = within(panel).getAllByTestId("approval-card")[1];
    fireEvent.click(within(secondCard).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        within(panel).getByText(
          "Action 'rules_create_draft' was cancelled. No changes were applied."
        )
      ).toBeInTheDocument();
    });
    expect(approvePayloads[1]).toMatchObject({
      approvalToken: "hmac-token-cancel-2",
      approve: false,
    });
    expect(within(secondCard).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(within(secondCard).getByText("Cancelled")).toBeInTheDocument();
  });
});

