import { useEffect, useState } from "react";
import { FileSearch, ShieldAlert } from "lucide-react";
import {
  complianceApi,
  type DocumentAuditRecord,
  type DocumentAuditResult,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  GlassHeader,
  INPUT_CLS,
  SectionEmpty,
  TableSkeleton,
  VerdictPill,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
}

export function DocumentAuditView({ onError, onDataChanged }: Props) {
  const [history, setHistory] = useState<DocumentAuditRecord[]>([]);
  const [latest, setLatest] = useState<DocumentAuditResult | null>(null);
  const [companyId, setCompanyId] = useState("NBFC-DEMO-1");
  const [companyType, setCompanyType] = useState("RBI_NBFC");
  const [targetState, setTargetState] = useState("MH");
  const [rawContent, setRawContent] = useState(
    "Key Fact Statement: Sanctioned Amount Rs 100000, Annual Percentage Rate (APR) 17.50%, Tenure 12 months, Cooling-off period 5 days, Recovery agent panel disclosed."
  );
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      setHistory(await complianceApi.listDocumentAudits());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    try {
      const res = await complianceApi.runDocumentAudit({
        companyId,
        companyType,
        targetState,
        asOfDate: new Date().toISOString().slice(0, 10),
        rawContent,
      });
      setLatest(res);
      await refresh();
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Alabaster Intake & Persisted Audit History */}
      <div className="space-y-5 lg:col-span-7">
        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title="Pre-Flattening IPI & Span Audit"
            subtitle="Extracts facts inside randomized datamarkers; missing verbatim spans or prompt-injection attempts escalate to INDETERMINATE."
          />
          <form onSubmit={handleRun} className="mt-4 space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="doc-co">
                  Company ID
                </label>
                <input
                  id="doc-co"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="doc-type">
                  Regulated Entity Class
                </label>
                <select
                  id="doc-type"
                  value={companyType}
                  onChange={(e) => setCompanyType(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="RBI_NBFC">RBI_NBFC</option>
                  <option value="STATE_LENDER">STATE_LENDER</option>
                  <option value="SCHEDULED_BANK">SCHEDULED_BANK</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="doc-state">
                  Operating State
                </label>
                <input
                  id="doc-state"
                  value={targetState}
                  onChange={(e) => setTargetState(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="doc-text">
                Key Fact Statement &amp; Loan Agreement Text
              </label>
              <textarea
                id="doc-text"
                rows={4}
                value={rawContent}
                onChange={(e) => setRawContent(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <button type="submit" disabled={running} className={DARK_PILL_BTN_CLS}>
              <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
              {running ? "Running Span Extraction…" : "Run Document Compliance Audit"}
            </button>
          </form>
        </section>

        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title={`Persisted Document Audits (${history.length})`}
            subtitle="Immutable historical verdicts linked by parent_run_id on amendment re-runs."
          />
          {loading ? (
            <TableSkeleton rows={4} />
          ) : history.length === 0 ? (
            <SectionEmpty message="No document audits persisted yet." />
          ) : (
            <div className="scroll-thin mt-3 overflow-x-auto rounded-2xl border border-(--glass-edge) bg-white/60">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-(--glass-edge) bg-white/75 text-(--ink-sage-muted)">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Run ID</th>
                    <th className="px-3.5 py-2.5 font-semibold">Entity</th>
                    <th className="px-3.5 py-2.5 font-semibold">State</th>
                    <th className="px-3.5 py-2.5 font-semibold">Verdict</th>
                    <th className="px-3.5 py-2.5 font-semibold">As-Of Date</th>
                    <th className="px-3.5 py-2.5 font-semibold">Parent Run</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--glass-edge)">
                  {history.map((h) => (
                    <tr key={h.auditRunId} className="hover:bg-white/75">
                      <td className="px-3.5 py-2.5 font-mono">{h.auditRunId.slice(0, 12)}…</td>
                      <td className="px-3.5 py-2.5">
                        {h.companyId} <span className="text-(--ink-sage-muted)">({h.companyType})</span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono">{h.targetState}</td>
                      <td className="px-3.5 py-2.5">
                        <VerdictPill status={h.overallVerdict} />
                      </td>
                      <td className="px-3.5 py-2.5 font-mono">{h.asOfDate}</td>
                      <td className="px-3.5 py-2.5 font-mono text-(--ink-sage-muted)">
                        {h.parentRunId ? `${h.parentRunId.slice(0, 12)}…` : "Root"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Right Deep Moss Drawer: Span Verification Dossier */}
      <aside className="glass-moss rounded-[26px] p-6 lg:col-span-5">
        <GlassHeader
          dark
          title={latest ? `Latest Evaluation · ${latest.companyId}` : "Span Verification Dossier"}
          subtitle={
            latest
              ? `SHA-256: ${latest.docSha256}`
              : "Submit a KFS packet on the left to inspect datamarker extraction and verbatim AST rule quotes."
          }
          actions={latest ? <VerdictPill dark status={latest.overallVerdict} /> : undefined}
        />

        {!latest ? (
          <SectionEmpty
            dark
            message="No active document dossier selected yet. Missing verbatim spans or prompt-injection payloads trigger explicit fail-closed INDETERMINATE flags here."
          />
        ) : (
          <div className="mt-4 space-y-4 text-xs">
            {((latest.ipiFlags?.length ?? 0) > 0 || (latest.unverifiedFields?.length ?? 0) > 0) && (
              <div className="flex flex-wrap gap-2 rounded-2xl border border-[#ff9b7b]/40 bg-(--moss-well) p-3.5 font-mono text-[#ffd0c2]">
                {(latest.ipiFlags?.length ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    Pre-Flatten IPI Detected: {latest.ipiFlags.join(", ")}
                  </span>
                )}
                {(latest.unverifiedFields?.length ?? 0) > 0 && (
                  <span>Unverified Extracted Spans: {latest.unverifiedFields.join(", ")}</span>
                )}
              </div>
            )}

            {(latest.missingFields?.length ?? 0) > 0 && (
              <div className="rounded-2xl border border-white/15 bg-(--moss-well) p-3.5 text-xs">
                <span className="block font-medium text-white">
                  Missing Required Disclosure Facts ({latest.missingFields.length})
                </span>
                <p className="mt-1 font-mono text-[11px] leading-relaxed text-(--ink-moss-muted)">
                  {latest.missingFields.join(", ")}
                </p>
              </div>
            )}

            <ul className="scroll-thin max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
              {(latest.ruleResults ?? latest.results ?? []).map((r) => {
                const detail =
                  r.trace?.detail ??
                  r.trace?.quotedSourceText ??
                  r.applicability?.trace?.detail ??
                  r.citationRef ??
                  "—";
                return (
                  <li
                    key={`${r.ruleId}-v${r.versionNum}`}
                    className="rounded-2xl border border-white/20 bg-(--moss-well) p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-white">
                        {r.ruleId} v{r.versionNum} ({r.jurisdiction})
                      </span>
                      <VerdictPill
                        dark
                        status={r.applicability?.applicable ? r.trace?.verdict ?? "PASS" : r.applicability?.status ?? "INDETERMINATE"}
                      />
                    </div>
                    <p className="mt-1.5 leading-relaxed text-(--ink-moss-muted)">{detail}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </aside>
    </div>
  );
}
