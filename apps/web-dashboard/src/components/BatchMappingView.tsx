import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Braces,
  Database,
  Download,
  FileSpreadsheet,
  Play,
  Plus,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { complianceApi, type BatchRunRecord, type QuarantineRow } from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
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

interface MappingRow {
  sourceHeader: string;
  canonicalField: string;
}

const DEFAULT_MAPPING_ROWS: MappingRow[] = [
  { sourceHeader: "Cust_ID", canonicalField: "customer_id" },
  { sourceHeader: "State", canonicalField: "customer_state" },
  { sourceHeader: "Rate_Pct", canonicalField: "stated_apr_pct" },
];

const STARTER_JSON_PAYLOAD = JSON.stringify(
  [
    { Cust_ID: "CUST-01", State: "MH", Rate_Pct: 14.5 },
    { Cust_ID: "CUST-02", State: "MH", Rate_Pct: 22.0 },
    { Cust_ID: "CUST-03", State: "KA", Rate_Pct: 19.0 },
  ],
  null,
  2
);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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
  const [focusedBatchDetail, setFocusedBatchDetail] = useState<BatchRunRecord | null>(null);
  const [ingestMode, setIngestMode] = useState<"csv" | "csv-file" | "json">("csv");
  const [companyId, setCompanyId] = useState("UI_NBFC_CORP");
  const [companyType, setCompanyType] = useState("STATE_LENDER");
  const [csvText, setCsvText] = useState(
    "Cust_ID,State,Rate_Pct\nCUST-01,MH,14.50%\nCUST-02,MH,22.00%\nCUST-03,KA,19.00%"
  );
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [jsonPayloadText, setJsonPayloadText] = useState(STARTER_JSON_PAYLOAD);
  const [mappingRows, setMappingRows] = useState<MappingRow[]>(DEFAULT_MAPPING_ROWS);
  const [dateFormat, setDateFormat] = useState("dd/MM/yyyy");
  const [jsonataExpr, setJsonataExpr] = useState("");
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

  function buildHeaderAllowlistMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of mappingRows) {
      const src = row.sourceHeader.trim();
      const dst = row.canonicalField.trim();
      if (src && dst) {
        out[src] = dst;
      }
    }
    return out;
  }

  async function handleSelectBatch(batchId: string) {
    setSelectedBatchId(batchId);
    try {
      const detail = await complianceApi.getBatchRun(batchId);
      setFocusedBatchDetail(detail);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleIngestAndRun(e: React.FormEvent) {
    e.preventDefault();
    const allowlist = buildHeaderAllowlistMap();
    if (ingestMode !== "json" && Object.keys(allowlist).length === 0) {
      onError("Please configure at least one Column Allowlist Mapping row.");
      return;
    }
    if (ingestMode === "csv-file" && !csvFile) {
      onError("Please choose a .csv file to upload.");
      return;
    }
    let parsedJsonPayload: unknown = null;
    if (ingestMode === "json") {
      try {
        parsedJsonPayload = JSON.parse(jsonPayloadText);
      } catch (err) {
        onError(`Invalid JSON payload: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    setBusy(true);
    try {
      const asOfDate = new Date().toISOString().slice(0, 10);
      await complianceApi.registerMapping({
        companyId,
        sourceType: ingestMode === "json" ? "JSON_API" : "CSV",
        headerAllowlistMap: Object.keys(allowlist).length > 0 ? allowlist : null,
        dateFormat: dateFormat.trim() || "dd/MM/yyyy",
        jsonataExpr: ingestMode === "json" ? jsonataExpr.trim() || null : null,
      });

      const ingest =
        ingestMode === "csv-file" && csvFile
          ? await complianceApi.ingestCsvFile(companyId, companyType, asOfDate, csvFile)
          : ingestMode === "json"
            ? await complianceApi.ingestJsonPayload(companyId, companyType, asOfDate, parsedJsonPayload)
            : await complianceApi.ingestCsv(companyId, companyType, asOfDate, csvText);

      await complianceApi.runBatch(ingest.batchId);
      await refresh();
      await handleSelectBatch(ingest.batchId);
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
      const [detail, rows] = await Promise.all([
        complianceApi.getBatchRun(batchId).catch(() => null),
        complianceApi.getQuarantineRows(batchId),
      ]);
      if (detail) setFocusedBatchDetail(detail);
      setQuarantineRows(rows);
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
    (focusedBatchDetail && (!selectedBatchId || focusedBatchDetail.batchId === selectedBatchId)
      ? focusedBatchDetail
      : null) ??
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
            subtitle="Paste CSV rows, upload a CSV file, or ingest a JSON payload with optional JSONata transform."
            bodyClassName="space-y-4 p-5"
          >
            <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100/80 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setIngestMode("csv")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  ingestMode === "csv"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                Paste CSV
              </button>
              <button
                type="button"
                onClick={() => setIngestMode("csv-file")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  ingestMode === "csv-file"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                Upload CSV File
              </button>
              <button
                type="button"
                onClick={() => setIngestMode("json")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  ingestMode === "json"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Braces className="h-3.5 w-3.5" aria-hidden="true" />
                JSON API + JSONata
              </button>
            </div>

            <TraceDisclosure
              label="Supported spreadsheet columns"
              badge={`${mappingRows.length} columns`}
            >
              <div className="space-y-3 text-xs">
                <div className="space-y-2">
                  {mappingRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2">
                      <input
                        aria-label={`Source header ${idx + 1}`}
                        value={row.sourceHeader}
                        onChange={(e) =>
                          setMappingRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, sourceHeader: e.target.value } : item
                            )
                          )
                        }
                        placeholder="Source column"
                        className={`${INPUT_CLS} py-1.5 font-mono text-xs`}
                      />
                      <span className="font-mono text-slate-400">→</span>
                      <input
                        aria-label={`Canonical field ${idx + 1}`}
                        value={row.canonicalField}
                        onChange={(e) =>
                          setMappingRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, canonicalField: e.target.value } : item
                            )
                          )
                        }
                        placeholder="canonical_field"
                        className={`${INPUT_CLS} py-1.5 font-mono text-xs`}
                      />
                      <button
                        type="button"
                        aria-label={`Remove mapping row ${idx + 1}`}
                        onClick={() =>
                          setMappingRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-[#991B1B]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setMappingRows((prev) => [
                        ...prev,
                        { sourceHeader: "", canonicalField: "" },
                      ])
                    }
                    className={SOFT_PILL_BTN_CLS}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Column Mapping
                  </button>
                  <button
                    type="button"
                    onClick={() => setMappingRows(DEFAULT_MAPPING_ROWS)}
                    className="cursor-pointer text-[11px] font-bold text-[#1D4ED8] hover:underline"
                  >
                    Reset defaults
                  </button>
                </div>

                <div className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
                  <FieldGroup label="Date Format" htmlFor="batch-date-fmt">
                    <input
                      id="batch-date-fmt"
                      value={dateFormat}
                      onChange={(e) => setDateFormat(e.target.value)}
                      className={`${INPUT_CLS} py-1.5 font-mono text-xs`}
                    />
                  </FieldGroup>
                  {ingestMode === "json" && (
                    <FieldGroup label="JSONata Expression (optional)" htmlFor="batch-jsonata">
                      <input
                        id="batch-jsonata"
                        value={jsonataExpr}
                        onChange={(e) => setJsonataExpr(e.target.value)}
                        placeholder="e.g. $.records"
                        className={`${INPUT_CLS} py-1.5 font-mono text-xs`}
                      />
                    </FieldGroup>
                  )}
                </div>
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

              {ingestMode === "csv" && (
                <FieldGroup label="Spreadsheet Data (CSV)" htmlFor="batch-csv">
                  <textarea
                    id="batch-csv"
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
              )}

              {ingestMode === "csv-file" && (
                <FieldGroup label="Upload CSV File (.csv)" htmlFor="batch-csv-file">
                  <label
                    htmlFor="batch-csv-file"
                    className="flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3.5 py-4 text-xs transition hover:border-slate-500 hover:bg-slate-50"
                  >
                    <span className="flex items-center gap-1.5 font-bold text-slate-800">
                      <UploadCloud className="h-4 w-4 text-slate-600" aria-hidden="true" />
                      {csvFile ? csvFile.name : "Choose a CSV spreadsheet file"}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {csvFile
                        ? `${formatBytes(csvFile.size)} · ${csvFile.type || "text/csv"}`
                        : "Accepted: .csv, text/csv"}
                    </span>
                    <input
                      id="batch-csv-file"
                      type="file"
                      accept=".csv,text/csv"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        if (file && !file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
                          onError(`"${file.name}" is not a CSV file. Please pick a .csv file.`);
                        } else {
                          setCsvFile(file);
                        }
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {csvFile && (
                    <button
                      type="button"
                      onClick={() => setCsvFile(null)}
                      className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                      Remove file
                    </button>
                  )}
                </FieldGroup>
              )}

              {ingestMode === "json" && (
                <div className="space-y-3">
                  <FieldGroup label="JSON Payload" htmlFor="batch-json-payload">
                    <textarea
                      id="batch-json-payload"
                      rows={5}
                      value={jsonPayloadText}
                      onChange={(e) => setJsonPayloadText(e.target.value)}
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>
                  <FieldGroup label="JSONata Transform Expression (optional)" htmlFor="batch-jsonata-main">
                    <input
                      id="batch-jsonata-main"
                      value={jsonataExpr}
                      onChange={(e) => setJsonataExpr(e.target.value)}
                      placeholder="Leave blank for array of customer objects, or enter e.g. $.records"
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || (ingestMode === "csv-file" && !csvFile)}
                className={DARK_PILL_BTN_CLS}
              >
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
                        onClick={() => void handleSelectBatch(b.batchId)}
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
