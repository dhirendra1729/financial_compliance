import { useEffect, useState } from "react";
import { FileSearch, ShieldAlert } from "lucide-react";
import {
  complianceApi,
  type DocumentAuditRecord,
  type DocumentAuditResult,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  SectionEmpty,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
}

const LENDER_TYPE_LABELS: Record<string, string> = {
  RBI_NBFC: "NBFC (RBI Regulated)",
  STATE_LENDER: "State Licensed Lender",
  SCHEDULED_BANK: "Scheduled Bank",
};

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
    <WorkspaceSplit
      ratio="7/5"
      primary={
        <>
          <SurfaceCard
            title="Check a Loan Document"
            highlightWord="Loan Document"
            subtitle="Paste a loan agreement or Key Fact Statement to spot missing disclosures or broken rules."
          >
            <form onSubmit={handleRun} className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-3">
                <FieldGroup label="Company Name" htmlFor="doc-co">
                  <input
                    id="doc-co"
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  />
                </FieldGroup>
                <FieldGroup label="Lender Type" htmlFor="doc-type">
                  <select
                    id="doc-type"
                    value={companyType}
                    onChange={(e) => setCompanyType(e.target.value)}
                    className={INPUT_CLS}
                  >
                    <option value="RBI_NBFC">NBFC (RBI Regulated)</option>
                    <option value="STATE_LENDER">State Licensed Lender</option>
                    <option value="SCHEDULED_BANK">Scheduled Bank</option>
                  </select>
                </FieldGroup>
                <FieldGroup label="State" htmlFor="doc-state">
                  <input
                    id="doc-state"
                    value={targetState}
                    onChange={(e) => setTargetState(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
              </div>

              <FieldGroup label="Loan Document Text" htmlFor="doc-text">
                <textarea
                  id="doc-text"
                  rows={4}
                  value={rawContent}
                  onChange={(e) => setRawContent(e.target.value)}
                  className={INPUT_CLS}
                />
              </FieldGroup>

              <button type="submit" disabled={running} className={DARK_PILL_BTN_CLS}>
                <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                {running ? "Checking…" : "Check Document"}
              </button>
            </form>
          </SurfaceCard>

          <SurfaceCard title={`Past Checks (${history.length})`} highlightWord="Past Checks">
            {loading ? (
              <TableSkeleton rows={4} />
            ) : history.length === 0 ? (
              <SectionEmpty message="No document checks yet." />
            ) : (
              <div className="ft-table-wrap scroll-thin rounded-xl">
                <table className="ft-table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>State</th>
                      <th>Result</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.auditRunId}>
                        <td>
                          <span className="block font-bold text-slate-900">{h.companyId}</span>
                          <span className="text-[11px] text-slate-500">
                            {LENDER_TYPE_LABELS[h.companyType] ?? h.companyType}
                          </span>
                        </td>
                        <td className="font-mono font-bold text-slate-800">{h.targetState}</td>
                        <td>
                          <VerdictPill status={h.overallVerdict} />
                        </td>
                        <td className="font-mono text-xs font-semibold text-slate-700">
                          {h.asOfDate}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SurfaceCard>
        </>
      }
      secondary={
        <SurfaceCard
          title={latest ? `Results · ${latest.companyId}` : "Check Results"}
          highlightWord={latest ? latest.companyId : "Results"}
          actions={latest ? <VerdictPill status={latest.overallVerdict} /> : undefined}
        >
          {!latest ? (
            <SectionEmpty message="Check a document on the left to see which rules passed or failed." />
          ) : (
            <div className="wb-item-enter space-y-4 text-xs">
              {((latest.ipiFlags?.length ?? 0) > 0 ||
                (latest.unverifiedFields?.length ?? 0) > 0) && (
                <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-[#991B1B]">
                  {(latest.ipiFlags?.length ?? 0) > 0 && (
                    <span className="flex items-center gap-1.5 font-bold">
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Suspicious Text Detected: {latest.ipiFlags.join(", ")}
                    </span>
                  )}
                  {(latest.unverifiedFields?.length ?? 0) > 0 && (
                    <span className="mt-1 block font-medium">
                      Could not verify source text for: {latest.unverifiedFields.join(", ")}
                    </span>
                  )}
                </div>
              )}

              {(latest.missingFields?.length ?? 0) > 0 && (
                <div className="rounded-xl border border-amber-200 bg-[#FFFBEB] p-3.5 text-xs text-amber-950">
                  <span className="block font-bold">
                    Missing Information ({latest.missingFields.length})
                  </span>
                  <p className="mt-1 font-medium leading-relaxed text-amber-900">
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
                      className="wb-item-enter ft-well rounded-xl p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900">
                          {r.ruleId} v{r.versionNum} ({r.jurisdiction})
                        </span>
                        <VerdictPill
                          status={
                            r.applicability?.applicable
                              ? r.trace?.verdict ?? "PASS"
                              : r.applicability?.status ?? "INDETERMINATE"
                          }
                        />
                      </div>
                      <p className="mt-1.5 font-medium leading-relaxed text-slate-600">
                        {detail}
                      </p>
                    </li>
                  );
                })}
              </ul>

              <TraceDisclosure label="Technical receipt">
                <p className="break-all font-mono text-[11px] font-semibold text-slate-700">
                  Document fingerprint: {latest.docSha256}
                </p>
              </TraceDisclosure>
            </div>
          )}
        </SurfaceCard>
      }
    />
  );
}
