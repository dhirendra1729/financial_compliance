import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

describe("Code-as-Auditor Workbench", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders all 6 operational workspaces and exercises Employee Q&A citations", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/system/health")) {
        return new Response(
          JSON.stringify({ springCore: "UP", postgres: "UP", pythonLlm: { model: "qwen2.5:7b" } }),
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
      return new Response(JSON.stringify([]), { status: 200 });
    });

    vi.stubGlobal("fetch", mockFetch);

    render(<App />);
    expect(screen.getByText("Rules & Review Queue")).toBeInTheDocument();
    expect(screen.getByText("Document Audits")).toBeInTheDocument();
    expect(screen.getByText("Mappings & Batch")).toBeInTheDocument();
    expect(screen.getByText("Change-Diff & Z3")).toBeInTheDocument();
    expect(screen.getByText("Employee Bitemporal Q&A")).toBeInTheDocument();
    expect(screen.getByText("Vault & Tessera Trust Log")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Employee Bitemporal Q&A"));
    fireEvent.click(screen.getByText("Query Grounded Evidence"));

    await waitFor(() => {
      expect(screen.getByText("Citation-Verified Response")).toBeInTheDocument();
    });
    expect(screen.getByText(/MH_MLA_2014_S2_14_S31/)).toBeInTheDocument();
  });
});

