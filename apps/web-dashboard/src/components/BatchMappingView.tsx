import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Braces,
  Database,
  Download,
  FileSpreadsheet,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { complianceApi, type BatchRunRecord, type QuarantineRow } from "../lib/api";
import {
  BTN_ACCENT_SOFT,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  CodeEditorField,
  FieldGroup,
  INPUT_CLS,
  KeyValueList,
  SELECT_CLS,
  SectionEmpty,
  SplitPaneLayout,
  StatTile,
  TableSkeleton,
  TraceDisclosure,
  UnderlineTabs,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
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

  const jsonValidation = useMemo<{ valid: boolean; error: string | null }>(() => {
    try {
      JSON.parse(jsonPayloadText);
      return { valid: true, error: null };
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      };
    }
  }, [jsonPayloadText]);

  const csvLineCount = useMemo(() => {
    const trimmed = csvText.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\r?\n/).length;
  }, [csvText]);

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
            ? await complianceApi.ingestJsonPayload(
                companyId,
                companyType,
                asOfDate,
                parsedJsonPayload
              )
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
  const focusedCounts = focusedBatch ? parseVerdictCounts(focusedBatch.verdictCountsJson) : [];

  return (
    <div className="wb-view-enter space-y-4">
      <ViewToolbar
        className="rounded-md border border-[var(--wb-border)] py-0"
        left={
          <UnderlineTabs<"csv" | "csv-file" | "json">
            ariaLabel="Batch ingestion mode"
            activeTab={ingestMode}
            onChange={setIngestMode}
            tabs={[
              {
                id: "csv",
                label: "Paste CSV",
                icon: <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />,
              },
              {
                id: "csv-file",
                label: "Upload CSV File",
                icon: <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />,
              },
              {
                id: "json",
                label: "JSON API + JSONata",
                icon: <Braces className="h-3.5 w-3.5" aria-hidden="true" />,
              },
            ]}
          />
        }
        right={
          <div className="py-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void refresh()}
              className={BTN_SECONDARY}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      <SplitPaneLayout
        ratio="7/5"
        left={
          <>
            <WorkbenchPane
              title="Batch Ingestion"
              subtitle="Register column allowlist mappings and evaluate CSV or JSON customer rows."
              icon={<FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
              footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                    {mappingRows.length} mapped column(s) · {dateFormat || "dd/MM/yyyy"}
                  </span>
                  <button
                    type="submit"
                    form="batch-ingest-form"
                    disabled={busy || (ingestMode === "csv-file" && !csvFile)}
                    className={BTN_PRIMARY}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{busy ? "Checking Rows…" : "Check Spreadsheet"}</span>
                  </button>
                </div>
              }
            >
              <form
                id="batch-ingest-form"
                onSubmit={(e) => void handleIngestAndRun(e)}
                className="space-y-3.5"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FieldGroup label="Company Name" htmlFor="batch-co">
                    <input
                      id="batch-co"
                      value={companyId}
                      onChange={(e) => setCompanyId(e.target.value)}
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Lender Type" htmlFor="batch-type">
                    <select
                      id="batch-type"
                      value={companyType}
                      onChange={(e) => setCompanyType(e.target.value)}
                      className={SELECT_CLS}
                    >
                      <option value="STATE_LENDER">State Licensed Lender</option>
                      <option value="RBI_NBFC">NBFC (RBI Regulated)</option>
                      <option value="SCHEDULED_BANK">Scheduled Bank</option>
                    </select>
                  </FieldGroup>
                </div>

                <TraceDisclosure
                  label="Column Allowlist & Transform"
                  badge={`${mappingRows.length} columns`}
                >
                  <div className="space-y-3 text-xs">
                    <div className="space-y-2">
                      {mappingRows.map((row, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2"
                        >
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
                            className={`${INPUT_CLS} font-mono text-xs`}
                          />
                          <span className="font-mono text-[var(--wb-ink-3)]" aria-hidden="true">
                            →
                          </span>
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
                            className={`${INPUT_CLS} font-mono text-xs`}
                          />
                          <button
                            type="button"
                            aria-label={`Remove mapping row ${idx + 1}`}
                            onClick={() =>
                              setMappingRows((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-ink-2)] hover:border-[var(--wb-fail-border)] hover:bg-[var(--wb-fail-bg)] hover:text-[var(--wb-fail-ink)]"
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
                        className={BTN_SECONDARY}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Column Mapping</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMappingRows(DEFAULT_MAPPING_ROWS)}
                        className={BTN_SUBTLE}
                      >
                        Reset defaults
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 border-t border-[var(--wb-border-subtle)] pt-3 sm:grid-cols-2">
                      <FieldGroup label="Date Format" htmlFor="batch-date-fmt">
                        <input
                          id="batch-date-fmt"
                          value={dateFormat}
                          onChange={(e) => setDateFormat(e.target.value)}
                          className={`${INPUT_CLS} font-mono text-xs`}
                        />
                      </FieldGroup>
                      {ingestMode === "json" && (
                        <FieldGroup
                          label="JSONata Expression (optional)"
                          htmlFor="batch-jsonata"
                        >
                          <input
                            id="batch-jsonata"
                            value={jsonataExpr}
                            onChange={(e) => setJsonataExpr(e.target.value)}
                            placeholder="e.g. $.records"
                            className={`${INPUT_CLS} font-mono text-xs`}
                          />
                        </FieldGroup>
                      )}
                    </div>
                  </div>
                </TraceDisclosure>

                {ingestMode === "csv" && (
                  <CodeEditorField
                    id="batch-csv"
                    label="Spreadsheet Data"
                    language="CSV"
                    rows={5}
                    value={csvText}
                    onChange={setCsvText}
                    statusText={`${csvLineCount} line(s)`}
                    statusTone="neutral"
                    placeholder="Cust_ID,State,Rate_Pct"
                  />
                )}

                {ingestMode === "csv-file" && (
                  <FieldGroup label="Upload CSV File (.csv)" htmlFor="batch-csv-file">
                    <label
                      htmlFor="batch-csv-file"
                      className="signal-transition flex cursor-pointer flex-col gap-1 rounded-md border border-dashed border-[var(--wb-input-border)] bg-[var(--wb-bg)] px-3.5 py-4 text-xs hover:border-[var(--wb-accent)] hover:bg-[var(--wb-surface-2)]"
                    >
                      <span className="flex items-center gap-1.5 font-semibold text-[var(--wb-ink)]">
                        <UploadCloud
                          className="h-4 w-4 shrink-0 text-[var(--wb-accent-hover)]"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {csvFile ? csvFile.name : "Choose a CSV spreadsheet file"}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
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
                          if (
                            file &&
                            !file.name.toLowerCase().endsWith(".csv") &&
                            file.type !== "text/csv"
                          ) {
                            onError(
                              `"${file.name}" is not a CSV file. Please pick a .csv file.`
                            );
                          } else {
                            setCsvFile(file);
                          }
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {csvFile && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() => setCsvFile(null)}
                          className={BTN_SUBTLE}
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          <span>Remove file</span>
                        </button>
                      </div>
                    )}
                  </FieldGroup>
                )}

                {ingestMode === "json" && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <CodeEditorField
                        id="batch-json-payload"
                        label="JSON Payload"
                        language="JSON"
                        rows={6}
                        value={jsonPayloadText}
                        onChange={setJsonPayloadText}
                        statusText={jsonValidation.valid ? "Valid JSON" : "Invalid JSON"}
                        statusTone={jsonValidation.valid ? "valid" : "error"}
                      />
                      {jsonValidation.error && (
                        <p
                          role="alert"
                          className="flex items-center gap-1.5 text-xs font-medium text-[var(--wb-fail-ink)]"
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Invalid JSON: {jsonValidation.error}</span>
                        </p>
                      )}
                    </div>
                    <FieldGroup
                      label="JSONata Transform Expression (optional)"
                      htmlFor="batch-jsonata-main"
                    >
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
              </form>
            </WorkbenchPane>

            <WorkbenchPane
              title="Batch History"
              count={batches.length}
              subtitle="Select a batch run to inspect verdict distribution or quarantined rows."
              icon={<Database className="h-4 w-4" aria-hidden="true" />}
              bodyClassName={loading || batches.length === 0 ? "p-4" : "p-0"}
            >
              {loading ? (
                <TableSkeleton rows={3} />
              ) : batches.length === 0 ? (
                <SectionEmpty message="No spreadsheet batches checked yet." />
              ) : (
                <div className="scroll-thin overflow-x-auto">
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
                      {batches.map((b) => {
                        const isFocused = focusedBatch?.batchId === b.batchId;
                        return (
                          <tr
                            key={b.batchId}
                            tabIndex={0}
                            aria-current={isFocused ? "true" : undefined}
                            onClick={() => void handleSelectBatch(b.batchId)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                void handleSelectBatch(b.batchId);
                              }
                            }}
                            className={`cursor-pointer transition ${
                              isFocused ? "bg-[var(--wb-accent-soft)]" : ""
                            }`}
                          >
                            <td>
                              <span className="block font-semibold text-[var(--wb-ink)]">
                                {b.companyId}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                                {b.batchId.slice(0, 10)}…
                              </span>
                            </td>
                            <td className="font-mono font-semibold text-[var(--wb-ink)]">
                              <span>{b.validRows}</span>
                              <span className="mx-1 text-[var(--wb-ink-3)]">/</span>
                              <span
                                className={
                                  b.quarantinedRows > 0
                                    ? "rounded border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-1.5 py-0.5 font-semibold text-[var(--wb-fail-ink)]"
                                    : "text-[var(--wb-ink-2)]"
                                }
                              >
                                {b.quarantinedRows}
                              </span>
                            </td>
                            <td>
                              <VerdictPill status={b.status} />
                            </td>
                            <td
                              className="text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                {b.quarantinedRows > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => void inspectQuarantine(b.batchId)}
                                    className="signal-transition inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2 text-[11px] font-semibold text-[var(--wb-warn-ink)] hover:brightness-110"
                                  >
                                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                    <span>View Skipped</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadCsv(b.batchId)}
                                  className={BTN_SUBTLE}
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Download CSV</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </WorkbenchPane>
          </>
        }
        right={
          <div className="lg:sticky lg:top-4">
            <WorkbenchPane
              title={focusedBatch ? `Batch Summary · ${focusedBatch.companyId}` : "Batch Summary"}
              subtitle={
                focusedBatch
                  ? `${focusedBatch.validRows} checked · ${focusedBatch.quarantinedRows} skipped`
                  : "Select any checked batch to view verdict counts and quarantined rows."
              }
              icon={<Database className="h-4 w-4" aria-hidden="true" />}
              actions={
                focusedBatch ? (
                  <button
                    type="button"
                    onClick={() => void handleDownloadCsv(focusedBatch.batchId)}
                    className={BTN_ACCENT_SOFT}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download CSV</span>
                  </button>
                ) : undefined
              }
            >
              <div className="space-y-4">
                {focusedBatch && (
                  <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-3.5 py-2.5">
                    <KeyValueList
                      items={[
                        {
                          label: "Batch ID",
                          value: <span className="break-all">{focusedBatch.batchId}</span>,
                          mono: true,
                        },
                        {
                          label: "Status",
                          value: <VerdictPill status={focusedBatch.status} />,
                        },
                        {
                          label: "Rows Checked / Skipped",
                          value: `${focusedBatch.validRows} / ${focusedBatch.quarantinedRows}`,
                          mono: true,
                        },
                      ]}
                    />
                  </div>
                )}

                {focusedCounts.length > 0 && (
                  <div className="grid grid-cols-2 gap-2.5">
                    {focusedCounts.map(([verdict, count]) => (
                      <StatTile
                        key={verdict}
                        label={VERDICT_LABELS[verdict.toUpperCase()] ?? verdict}
                        value={count}
                      />
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                      Quarantined Rows
                    </h3>
                    {selectedBatchId && (
                      <span className="font-mono text-[11px] text-[var(--wb-ink-2)] tabular-nums">
                        {quarantineRows.length} row(s)
                      </span>
                    )}
                  </div>

                  {!selectedBatchId ? (
                    <SectionEmpty message="Click View Skipped on any row with skipped lines to see why they were rejected." />
                  ) : quarantineRows.length === 0 ? (
                    <SectionEmpty message="No rows were skipped in this batch." />
                  ) : (
                    <ul className="scroll-thin max-h-96 space-y-2.5 overflow-y-auto pr-1 text-xs">
                      {quarantineRows.map((q, idx) => (
                        <li
                          key={q.quarantineId ?? `${q.rowNumber}-${idx}`}
                          className="wb-item-enter rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-[var(--wb-warn-ink)]"
                        >
                          <div className="flex flex-wrap items-baseline gap-1.5">
                            <span className="font-mono font-semibold">Row {q.rowNumber}</span>
                            <span className="text-[var(--wb-ink)]">— {q.reason}</span>
                          </div>
                          <div className="mt-2">
                            <TraceDisclosure label="Show original row" badge="RAW">
                              <pre className="scroll-thin overflow-x-auto font-mono text-[11px] text-[var(--wb-ink)]">
                                {q.rawLine}
                              </pre>
                            </TraceDisclosure>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </WorkbenchPane>
          </div>
        }
      />
    </div>
  );
}
