import { useEffect, useState } from "react";
import { AlertTriangle, Database, Download, Play } from "lucide-react";
import { complianceApi, type BatchRunRecord, type QuarantineRow } from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SectionEmpty,
  StatTile,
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

const CANONICAL_FIELDS = [
  ["Cust_ID", "Customer ID"],
  ["State", "Operating State"],
  ["Rate_Pct", "Stated APR (%)"],
];

const VERDICT_LABELS: Record<string, string> = {
  PASS: "Passed",
  FAIL: "Failed",
  INDETERMINATE: "Needs Review",
  NOT_APPLICABLE_EXEMPT: "Exempt",
  QUARANTINED: "Skipped",
};

function parseVerdictCounts(rawJson: string): Array<[string, number]> {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson) as Record<string, number>;
    return Object.entries(parsed).filter(([, count]) => typeof count === "number");
  } catch {
    return [];
  }
}

export function BatchMappingView({ onError, onDataChanged }: Props) {
  const [batches, setBatches] = useState<BatchRunRecord[]>([]);
  const [quarantineRows, setQuarantineRows] = useState<QuarantineRow[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState("UI_NBFC_CORP");
  const [companyType, setCompanyType] = useState("STATE_LENDER");
  const [csvText, setCsvText] = useState(
    "Cust_ID,State,Rate_Pct\nCUST-01,MH,14.50%\nCUST-02,MH,22.00%\nCUST-03,KA,19.00%"
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      setBatches(await complianceApi.listBatches());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleIngestAndRun(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await complianceApi.registerMapping({
        companyId,
        sourceType: "CSV",
        headerAllowlistMap: {
          Cust_ID: "customer_id",
          State: "customer_state",
          Rate_Pct: "stated_apr_pct",
        },
        dateFormat: "dd/MM/yyyy",
        jsonataExpr: null,
      });
      const ingest = await complianceApi.ingestCsv(
        companyId,
        companyType,
        new Date().toISOString().slice(0, 10),
        csvText
      );
      await complianceApi.runBatch(ingest.batchId);
      await refresh();
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function inspectQuarantine(batchId: string) {
    try {
      setSelectedBatchId(batchId);
      setQuarantineRows(await complianceApi.getQuarantineRows(batchId));
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleDownloadCsv(batchId: string) {
    try {
      await complianceApi.downloadBatchCsv(batchId);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  const focusedBatch =
    (selectedBatchId ? batches.find((b) => b.batchId === selectedBatchId) : null) ??
    batches[0] ??
    null;
  const focusedCounts = focusedBatch
    ? parseVerdictCounts(focusedBatch.verdictCountsJson)
    : [];

  return (
    <WorkspaceSplit
      ratio="7/5"
      primary={
        <>
          <SurfaceCard
            title="Check a Customer Spreadsheet"
            highlightWord="Spreadsheet"
            subtitle="Paste customer rows in CSV format to check rates and state rules in bulk."
            bodyClassName="space-y-4 p-5"
          >
            <TraceDisclosure label="Supported spreadsheet columns" badge="3 columns">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                {CANONICAL_FIELDS.map(([src, dst]) => (
                  <span
                    key={src}
                    className="rounded-lg border border-blue-200 bg-[#EFF6FF] px-2.5 py-1 text-[#1D4ED8]"
                  >
                    <span className="font-mono font-semibold">{src}</span> →{" "}
                    <span className="font-bold">{dst}</span>
                  </span>
                ))}
              </div>
            </TraceDisclosure>

            <form onSubmit={handleIngestAndRun} className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <FieldGroup label="Company Name" htmlFor="batch-co">
                  <input
                    id="batch-co"
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  />
                </FieldGroup>
                <FieldGroup label="Lender Type" htmlFor="batch-type">
                  <select
                    id="batch-type"
                    value={companyType}
                    onChange={(e) => setCompanyType(e.target.value)}
                    className={INPUT_CLS}
                  >
                    <option value="STATE_LENDER">State Licensed Lender</option>
                    <option value="RBI_NBFC">NBFC (RBI Regulated)</option>
                    <option value="SCHEDULED_BANK">Scheduled Bank</option>
                  </select>
                </FieldGroup>
              </div>

              <FieldGroup label="Spreadsheet Data (CSV)" htmlFor="batch-csv">
                <textarea
                  id="batch-csv"
                  rows={4}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </FieldGroup>

              <button type="submit" disabled={busy} className={DARK_PILL_BTN_CLS}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {busy ? "Checking Rows…" : "Check Spreadsheet"}
              </button>
            </form>
          </SurfaceCard>

          <SurfaceCard
            title={`Past Checks (${batches.length})`}
            highlightWord="Past Checks"
            titleIcon={<Database className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
          >
            {loading ? (
              <TableSkeleton rows={3} />
            ) : batches.length === 0 ? (
              <SectionEmpty message="No spreadsheet batches checked yet." />
            ) : (
              <div className="ft-table-wrap scroll-thin rounded-xl">
                <table className="ft-table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Valid / Skipped</th>
                      <th>Status</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((b) => (
                      <tr
                        key={b.batchId}
                        onClick={() => setSelectedBatchId(b.batchId)}
                        className={`cursor-pointer ${
                          focusedBatch?.batchId === b.batchId ? "bg-[#EFF6FF]/65" : ""
                        }`}
                      >
                        <td>
                          <span className="block font-bold text-slate-900">{b.companyId}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {b.batchId.slice(0, 10)}…
                          </span>
                        </td>
                        <td className="font-mono font-bold text-slate-800">
                          {b.validRows} /{" "}
                          <span
                            className={
                              b.quarantinedRows > 0
                                ? "rounded-full bg-[#FEF2F2] px-2 py-0.5 font-bold text-[#991B1B] ring-1 ring-[#FECACA]"
                                : ""
                            }
                          >
                            {b.quarantinedRows}
                          </span>
                        </td>
                        <td>
                          <VerdictPill status={b.status} />
                        </td>
                        <td
                          className="space-x-2 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {b.quarantinedRows > 0 && (
                            <button
                              type="button"
                              onClick={() => inspectQuarantine(b.batchId)}
                              className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-full border border-amber-200 bg-[#FFFBEB] px-3 py-1 text-xs font-bold text-[#B45309] hover:bg-amber-100"
                            >
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              View Skipped
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDownloadCsv(b.batchId)}
                            className="inline-flex cursor-pointer items-center gap-1 font-bold text-[#1D4ED8] underline hover:text-[#1E40AF]"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download CSV
                          </button>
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
          title={focusedBatch ? `Batch Summary · ${focusedBatch.companyId}` : "Batch Summary"}
          highlightWord="Summary"
          subtitle={
            focusedBatch
              ? `${focusedBatch.validRows} checked · ${focusedBatch.quarantinedRows} skipped`
              : "Select any checked batch to view results."
          }
          actions={
            focusedBatch ? (
              <button
                type="button"
                onClick={() => void handleDownloadCsv(focusedBatch.batchId)}
                className={MOSS_PILL_BTN_CLS}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download CSV
              </button>
            ) : undefined
          }
          bodyClassName="space-y-4 p-5"
        >
          {focusedCounts.length > 0 && (
            <dl className="grid grid-cols-2 gap-3">
              {focusedCounts.map(([verdict, count]) => (
                <StatTile
                  key={verdict}
                  label={VERDICT_LABELS[verdict.toUpperCase()] ?? verdict}
                  value={count}
                />
              ))}
            </dl>
          )}

          {!selectedBatchId ? (
            <SectionEmpty message="Click View Skipped on any row with skipped lines to see why they were rejected." />
          ) : quarantineRows.length === 0 ? (
            <SectionEmpty message="No rows were skipped in this batch." />
          ) : (
            <ul className="scroll-thin max-h-96 space-y-3 overflow-y-auto pr-1 text-xs">
              {quarantineRows.map((q, idx) => (
                <li
                  key={q.quarantineId ?? `${q.rowNumber}-${idx}`}
                  className="wb-item-enter rounded-xl border border-amber-200 bg-[#FFFBEB] p-3.5 text-amber-950"
                >
                  <span className="font-mono font-bold">Row {q.rowNumber}</span>{" "}
                  <span className="font-medium text-amber-900">— {q.reason}</span>
                  <div className="mt-2">
                    <TraceDisclosure label="Show original row">
                      <pre className="overflow-x-auto font-mono text-[11px] font-semibold text-slate-800">
                        {q.rawLine}
                      </pre>
                    </TraceDisclosure>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      }
    />
  );
}
