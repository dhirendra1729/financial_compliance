import { useEffect, useState } from "react";
import { FileSearch, ShieldAlert } from "lucide-react";
import {
  complianceApi,
  type DocumentAuditRecord,
  type DocumentAuditResult,
} from "../lib/api";

interface Props {
  onError: (msg: string) => void;
}

export function DocumentAuditView({ onError }: Props) {
  const [history, setHistory] = useState<DocumentAuditRecord[]>([]);
  const [latest, setLatest] = useState<DocumentAuditResult | null>(null);
  const [companyId, setCompanyId] = useState("NBFC-DEMO-1");
  const [companyType, setCompanyType] = useState("RBI_NBFC");
  const [targetState, setTargetState] = useState("MH");
  const [rawContent, setRawContent] = useState(
    "Key Fact Statement: Sanctioned Amount Rs 100000, Annual Percentage Rate (APR) 17.50%, Tenure 12 months, Cooling-off period 5 days, Recovery agent panel disclosed."
  );
  const [running, setRunning] = useState(false);

  async function refresh() {
    try {
      setHistory(await complianceApi.listDocumentAudits());
    } catch (e) {
      onError((e as Error).message);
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
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleRun} className="space-y-3 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FileSearch className="h-4 w-4 text-(--accent-brand)" />
          Pre-Flattened IPI + Span-Verified Document Packet Audit
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            placeholder="Company ID"
            className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
          />
          <select
            value={companyType}
            onChange={(e) => setCompanyType(e.target.value)}
            className="rounded border border-(--border-subtle) px-3 py-2 text-sm"
          >
            <option value="RBI_NBFC">RBI_NBFC</option>
            <option value="STATE_LENDER">STATE_LENDER</option>
            <option value="SCHEDULED_BANK">SCHEDULED_BANK</option>
          </select>
          <input
            value={targetState}
            onChange={(e) => setTargetState(e.target.value)}
            placeholder="Target State (MH/KA)"
            className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
          />
        </div>
        <textarea
          rows={3}
          value={rawContent}
          onChange={(e) => setRawContent(e.target.value)}
          className="w-full rounded border border-(--border-subtle) px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={running}
          className="rounded bg-(--accent-brand) px-4 py-2 text-sm font-medium text-white hover:bg-(--accent-brand-hover) disabled:opacity-50"
        >
          {running ? "Running Span Extraction & AST Audit..." : "Audit Document Packet"}
        </button>
      </form>

      {latest && (
        <div className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-xs text-(--text-muted)">Run ID: {latest.auditRunId}</span>
              <h3 className="text-base font-semibold">
                Overall Verdict:{" "}
                <span
                  className={
                    latest.overallVerdict === "PASS"
                      ? "text-(--status-pass)"
                      : latest.overallVerdict === "FAIL"
                      ? "text-(--status-fail)"
                      : "text-(--status-warn)"
                  }
                >
                  {latest.overallVerdict}
                </span>
              </h3>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-mono">
              {latest.ipiFlags.length > 0 && (
                <span className="flex items-center gap-1 rounded bg-(--status-fail-bg) px-2 py-1 text-(--status-fail)">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  IPI Flags: {latest.ipiFlags.join(", ")}
                </span>
              )}
              {latest.unverifiedFields.length > 0 && (
                <span className="rounded bg-(--status-warn-bg) px-2 py-1 text-(--status-warn)">
                  Unverified Spans: {latest.unverifiedFields.join(", ")}
                </span>
              )}
            </div>
          </div>
          <ul className="mt-3 space-y-2 text-xs">
            {latest.results.map((r) => (
              <li key={r.ruleId} className="rounded border border-(--border-subtle) p-2">
                <span className="font-mono font-semibold">{r.ruleId} v{r.versionNum}</span> ({r.jurisdiction}) —{" "}
                <strong>{r.applicability.applicable ? r.trace.verdict : r.applicability.status}</strong>
                {r.trace.quotedSourceText && (
                  <p className="mt-1 text-(--text-muted)">{r.trace.quotedSourceText}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <h3 className="mb-3 text-sm font-semibold">Persisted Document Audit Runs ({history.length})</h3>
        {history.length === 0 ? (
          <p className="text-sm text-(--text-muted)">No document audit runs recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-(--border-subtle) text-(--text-muted)">
                <tr>
                  <th className="py-2 pr-3">Audit Run ID</th>
                  <th className="py-2 pr-3">Entity</th>
                  <th className="py-2 pr-3">State</th>
                  <th className="py-2 pr-3">Verdict</th>
                  <th className="py-2">Parent Diff Root</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.auditRunId} className="border-b border-(--border-subtle)">
                    <td className="py-2 pr-3 font-mono">{h.auditRunId.slice(0, 12)}...</td>
                    <td className="py-2 pr-3">{h.companyId} ({h.companyType})</td>
                    <td className="py-2 pr-3 font-mono">{h.targetState}</td>
                    <td className="py-2 pr-3 font-semibold">{h.overallVerdict}</td>
                    <td className="py-2 font-mono">{h.parentRunId ? h.parentRunId.slice(0, 12) + "..." : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

