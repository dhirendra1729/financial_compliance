import { useState } from "react";
import { BookOpenCheck, Lock, MessageSquareText, PlusCircle, ShieldX } from "lucide-react";
import { complianceApi, type AssistantQueryResponse } from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  GlassHeader,
  INPUT_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  VerdictPill,
} from "./ui";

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
  const [policySavedMsg, setPolicySavedMsg] = useState<string | null>(null);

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
      const res = await complianceApi.ingestPolicyChunk({
        tenantId,
        roleAcl: ["ALL"],
        validFrom: asOfDate,
        sectionTitle: policyTitle,
        content: policyBody,
      });
      setPolicySavedMsg(`Indexed tenant policy ${res.chunkId.slice(0, 8)} under RLS tenant=${res.tenantId}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Alabaster RLS Context & Tenant Policy Corpus */}
      <div className="space-y-5 lg:col-span-4">
        <section className="glass-sheet rounded-[24px] p-5">
          <GlassHeader
            title="FORCE-RLS Session Scope"
            subtitle="Sets app.tenant_id under NOBYPASSRLS; DRAFT rules are invisible."
            actions={
              <span className="inline-flex items-center gap-1 rounded-full bg-(--sage-pass-tint) px-2.5 py-0.5 font-mono text-[11px] font-medium text-(--sage-pass)">
                <Lock className="h-3 w-3" aria-hidden="true" />
                RLS Active
              </span>
            }
          />
          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="qa-tenant">
                Tenant Scope (app.tenant_id)
              </label>
              <input
                id="qa-tenant"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="qa-role">
                  Role ACL
                </label>
                <select
                  id="qa-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                >
                  <option value="ALL">ALL</option>
                  <option value="ANALYST">ANALYST</option>
                  <option value="OFFICER">OFFICER</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="qa-date">
                  As-Of Date
                </label>
                <input
                  id="qa-date"
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 pt-1 text-xs font-medium text-(--ink-pine)">
              <input
                type="checkbox"
                checked={includeHistory}
                onChange={(e) => setIncludeHistory(e.target.checked)}
              />
              Include Superseded / Repealed History
            </label>
          </div>
        </section>

        <section className="glass-sheet rounded-[24px] p-5">
          <GlassHeader
            title={`Ingest Policy (${tenantId})`}
            subtitle="Private SOP chunks isolated per tenant via PG18 row policies."
          />
          <form onSubmit={handleAddPolicy} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="qa-policy-title">
                Policy Section Title
              </label>
              <input
                id="qa-policy-title"
                value={policyTitle}
                onChange={(e) => setPolicyTitle(e.target.value)}
                placeholder="Policy Section Title"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="qa-policy-body">
                Policy Clause Text
              </label>
              <textarea
                id="qa-policy-body"
                rows={3}
                value={policyBody}
                onChange={(e) => setPolicyBody(e.target.value)}
                placeholder="Policy Text"
                className={INPUT_CLS}
              />
            </div>
            <button type="submit" disabled={busy} className={SOFT_PILL_BTN_CLS}>
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Index Tenant Policy Chunk
            </button>
            {policySavedMsg && <p className="font-mono text-xs text-(--sage-pass)">{policySavedMsg}</p>}
          </form>
        </section>
      </div>

      {/* Center/Right Grounded Query Console + Deep Moss Citations Drawer */}
      <div className="space-y-5 lg:col-span-8">
        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title="Bitemporal Hybrid Q&A Console"
            subtitle="Fuses HNSW iterative_scan and GIN tsvector via RRF and fails closed when statutory citations are absent."
          />

          <form onSubmit={handleAsk} className="mt-4 space-y-2.5">
            <label className="block text-xs font-medium text-(--ink-sage-muted)" htmlFor="qa-question">
              Compliance Question
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id="qa-question"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask across active RBI/state regulations and tenant-private SOPs…"
                className={`${INPUT_CLS} flex-1`}
              />
              <button type="submit" disabled={busy} className={`${DARK_PILL_BTN_CLS} shrink-0`}>
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                {busy ? "Searching…" : "Query Grounded Evidence"}
              </button>
            </div>
          </form>

          {!result ? (
            <SectionEmpty message="Submit a question above to inspect citation-verified answers paired with immutable statutory excerpts." />
          ) : (
            <div className="mt-5 border-t border-(--glass-edge) pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {result.grounded ? (
                    <BookOpenCheck className="h-5 w-5 text-(--sage-pass)" aria-hidden="true" />
                  ) : (
                    <ShieldX className="h-5 w-5 text-(--brick-fail)" aria-hidden="true" />
                  )}
                  <h4 className="text-sm font-semibold text-(--ink-pine)">
                    {result.grounded
                      ? "Citation-Verified Response"
                      : `Fail-Closed Refusal (${result.refusalReason ?? "UNGROUNDED"})`}
                  </h4>
                </div>
                <span className="font-mono text-xs text-(--ink-sage-muted)">
                  {result.modelUsed} · {result.tenantId} · {result.asOfDate}
                </span>
              </div>

              <div className="mt-3 max-w-[72ch] whitespace-pre-wrap rounded-2xl border border-(--glass-edge) bg-white/75 p-4 font-sans text-sm leading-relaxed text-(--ink-pine)">
                {result.answer}
              </div>
            </div>
          )}
        </section>

        <section className="glass-moss rounded-[26px] p-6">
          <GlassHeader
            dark
            title={`Verified Grounded Citations (${result?.citations.length ?? 0})`}
            subtitle="Deterministic chunk IDs matching HNSW/BM25 RRF retrieval rows under FORCE-RLS."
          />
          {!result || result.citations.length === 0 ? (
            <SectionEmpty
              dark
              message="No citations loaded yet. Every returned claim is strictly matched against immutable REGULATION and tenant-private COMPANY_POLICY chunk IDs."
            />
          ) : (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {result.citations.map((cit) => (
                <li
                  key={cit.chunkId}
                  className="rounded-2xl border border-white/20 bg-(--moss-well) p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-white">
                      {cit.ruleId ?? "COMPANY_POLICY"} · {cit.sectionTitle}
                    </span>
                    <VerdictPill dark status={cit.ruleStatus} />
                  </div>
                  <span className="mt-1 inline-block font-mono text-[11px] text-white/85">
                    [CIT:{cit.chunkId.slice(0, 8)}]
                  </span>
                  <p className="mt-2 leading-relaxed text-(--ink-moss-muted)">{cit.excerpt}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
