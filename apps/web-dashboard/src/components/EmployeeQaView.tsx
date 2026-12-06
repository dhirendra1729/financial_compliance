import { useState } from "react";
import { BookOpenCheck, Lock, MessageSquareText, PlusCircle, ShieldX } from "lucide-react";
import { complianceApi, type AssistantQueryResponse } from "../lib/api";

interface Props {
  onError: (msg: string) => void;
}

export function EmployeeQaView({ onError }: Props) {
  const [tenantId, setTenantId] = useState("TENANT_ALPHA");
  const [role, setRole] = useState("ANALYST");
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10));
  const [includeHistory, setIncludeHistory] = useState(false);
  const [question, setQuestion] = useState(
    "What is the maximum simple interest cap or key fact statement disclosure requirement?"
  );
  const [result, setResult] = useState<AssistantQueryResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const [policyTitle, setPolicyTitle] = useState("Internal Grievance Turnaround SOP");
  const [policyBody, setPolicyBody] = useState(
    "TENANT_ALPHA internal escalation requires resolving customer KFS disputes within 48 business hours."
  );

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await complianceApi.queryAssistant({
        question,
        tenantId,
        role,
        asOfDate,
        includeHistory,
        topK: 5,
      });
      setResult(res);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPolicy(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await complianceApi.ingestPolicyChunk({
        tenantId,
        roleAcl: ["ALL"],
        validFrom: asOfDate,
        sectionTitle: policyTitle,
        content: policyBody,
      });
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleAsk} className="space-y-4 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <MessageSquareText className="h-4 w-4 text-(--accent-brand)" />
            Bitemporal FORCE-RLS Hybrid Q&amp;A (HNSW iterative_scan + GIN tsvector RRF)
          </div>
          <span className="inline-flex items-center gap-1 rounded bg-(--accent-soft) px-2.5 py-1 text-xs font-medium text-(--accent-brand-hover)">
            <Lock className="h-3.5 w-3.5" />
            DRAFT Rules Blocked by RLS
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-(--text-muted)" htmlFor="qa-tenant">
              Tenant Scope (`app.tenant_id`)
            </label>
            <input
              id="qa-tenant"
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full rounded border border-(--border-subtle) px-3 py-1.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-(--text-muted)" htmlFor="qa-role">
              Employee Role ACL
            </label>
            <select
              id="qa-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full rounded border border-(--border-subtle) px-3 py-1.5 text-sm font-mono"
            >
              <option value="ALL">ALL</option>
              <option value="ANALYST">ANALYST</option>
              <option value="OFFICER">OFFICER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-(--text-muted)" htmlFor="qa-date">
              Time-Travel As-Of Date
            </label>
            <input
              id="qa-date"
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="w-full rounded border border-(--border-subtle) px-3 py-1.5 text-sm font-mono"
            />
          </div>
          <div className="flex items-end pb-1.5">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={includeHistory}
                onChange={(e) => setIncludeHistory(e.target.checked)}
              />
              Include Superseded / Repealed History
            </label>
          </div>
        </div>

        <div className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask across active RBI/state regulations and tenant-private SOPs..."
            className="flex-1 rounded border border-(--border-subtle) px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded bg-(--accent-brand) px-4 py-2 text-sm font-medium text-white hover:bg-(--accent-brand-hover) disabled:opacity-50"
          >
            {busy ? "Searching..." : "Query Grounded Evidence"}
          </button>
        </div>
      </form>

      {result && (
        <div className="space-y-4 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-subtle) pb-3">
            <div className="flex items-center gap-2">
              {result.grounded ? (
                <BookOpenCheck className="h-5 w-5 text-(--status-pass)" />
              ) : (
                <ShieldX className="h-5 w-5 text-(--status-fail)" />
              )}
              <span className="font-semibold">
                {result.grounded ? "Citation-Verified Response" : `Fail-Closed Refusal (${result.refusalReason ?? "UNGROUNDED"})`}
              </span>
            </div>
            <span className="font-mono text-xs text-(--text-muted)">
              Model: {result.modelUsed} · Tenant: {result.tenantId} · As-Of: {result.asOfDate}
            </span>
          </div>

          <pre className="whitespace-pre-wrap rounded bg-(--bg-subtle) p-3 text-sm leading-relaxed">
            {result.answer}
          </pre>

          {result.citations.length > 0 && (
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-(--text-muted)">
                Verified Grounded Citations ({result.citations.length})
              </h4>
              <ul className="space-y-2 text-xs">
                {result.citations.map((cit) => (
                  <li key={cit.chunkId} className="rounded border border-(--border-subtle) p-2.5">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold">{cit.ruleId ?? "COMPANY_POLICY"} · {cit.sectionTitle}</span>
                      <span>[CIT:{cit.chunkId.slice(0, 8)}] ({cit.ruleStatus})</span>
                    </div>
                    <p className="mt-1 text-(--text-muted)">{cit.excerpt}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleAddPolicy} className="space-y-3 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <PlusCircle className="h-4 w-4 text-(--accent-brand)" />
          Ingest Tenant-Scoped Company Policy (`COMPANY_POLICY` under RLS for {tenantId})
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            value={policyTitle}
            onChange={(e) => setPolicyTitle(e.target.value)}
            placeholder="Section Title"
            className="rounded border border-(--border-subtle) px-3 py-2 text-sm"
          />
          <input
            value={policyBody}
            onChange={(e) => setPolicyBody(e.target.value)}
            placeholder="Policy Text"
            className="md:col-span-2 rounded border border-(--border-subtle) px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded border border-(--border-subtle) px-3.5 py-1.5 text-xs font-medium hover:bg-(--bg-subtle)"
        >
          Add Tenant Policy Chunk
        </button>
      </form>
    </div>
  );
}

