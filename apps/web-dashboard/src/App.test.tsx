import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

describe("Code-as-Auditor Midnight Transit Enamel Workbench", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the Compliance Interchange Overview and exercises Employee Q&A citations", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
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
        return new Response(
          JSON.stringify({
            question: "Rate cap?",
            tenantId: "TENANT_ALPHA",
            role: "ANALYST",
            asOfDate: "2026-12-06",
            includeHistory: false,
            answer: "Maximum simple interest cap is 18% [CIT:01950000-0000-7000-8000-000000000001].",
            grounded: true,
            refusalReason: null,
            modelUsed: "deterministic-extractive",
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

    window.scrollTo = vi.fn();
    window.location.hash = "";
    vi.stubGlobal("fetch", mockFetch);

    render(<App />);
    expect(screen.getByText(/Plain-English Checks/)).toBeInTheDocument();
    expect(screen.getByText("RBI KFS 2025")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Interest Cap Check" }));
    expect(screen.getByText(/exceeding the 18.0% ceiling/)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /Open Workbench/i })[0]);
    expect(screen.getByText("Regulatory Verification Corridor")).toBeInTheDocument();
    expect(screen.getByText("Rules & Queue")).toBeInTheDocument();
    expect(screen.getByText("Document Audits")).toBeInTheDocument();
    expect(screen.getByText("Mappings & Batch")).toBeInTheDocument();
    expect(screen.getByText("Change-Diff & Z3")).toBeInTheDocument();
    expect(screen.getByText("Employee Q&A")).toBeInTheDocument();
    expect(screen.getByText("Vault & Tessera")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/4f9a82e1de/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Document Audits"));
    fireEvent.click(screen.getByText("Run Document Compliance Audit"));

    await waitFor(() => {
      expect(screen.getByText(/Latest Evaluation · NBFC-DEMO-1/)).toBeInTheDocument();
    });
    expect(screen.getByText(/ITEST_MH_MLA_CAP v2/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("Employee Q&A"));
    fireEvent.click(screen.getByText("Query Grounded Evidence"));

    await waitFor(() => {
      expect(screen.getByText("Citation-Verified Response")).toBeInTheDocument();
    });
    expect(screen.getByText(/MH_MLA_2014_S2_14_S31/)).toBeInTheDocument();
  });
});
