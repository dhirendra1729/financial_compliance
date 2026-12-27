import { useEffect, useState } from "react";
import {
  FileSearch,
  FileText,
  History,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
  X,
} from "lucide-react";
import {
  complianceApi,
  type DocumentAuditRecord,
  type DocumentAuditResult,
  type DocumentRuleResult,
} from "../lib/api";
import {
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

const LENDER_TYPE_LABELS: Record<string, string> = {
  RBI_NBFC: "NBFC (RBI Regulated)",
  STATE_LENDER: "State Licensed Lender",
  SCHEDULED_BANK: "Scheduled Bank",
};

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function validateSelectedFile(file: File | null): string | null {
  if (!file) return null;
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".pdf") && !lower.endsWith(".txt")) {
    return `"${file.name}" is not supported. Please select a .pdf or .txt file.`;
  }
  if (file.size === 0) {
    return `"${file.name}" is empty.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" exceeds the 15 MB upload limit.`;
  }
  return null;
}

function safeParseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function recordToAuditResult(rec: DocumentAuditRecord): DocumentAuditResult {
  let unverifiedFields: string[] = [];
  let ruleResults: DocumentRuleResult[] = [];
  if (rec.traceJson) {
    try {
      const parsed: unknown = JSON.parse(rec.traceJson);
      if (Array.isArray(parsed)) {
        ruleResults = parsed as DocumentRuleResult[];
      } else if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.unverifiedFields)) {
          unverifiedFields = obj.unverifiedFields.map((x) => String(x));
        }
        if (Array.isArray(obj.rules)) {
          ruleResults = obj.rules as DocumentRuleResult[];
        } else if (Array.isArray(obj.ruleResults)) {
          ruleResults = obj.ruleResults as DocumentRuleResult[];
        } else if (Array.isArray(obj.results)) {
          ruleResults = obj.results as DocumentRuleResult[];
        }
      }
    } catch {
      ruleResults = [];
    }
  }
  return {
    auditRunId: rec.auditRunId,
    companyId: rec.companyId,
    companyType: rec.companyType,
    targetState: rec.targetState,
    asOfDate: rec.asOfDate,
    overallVerdict: rec.overallVerdict,
    docSha256: rec.docSha256,
    ipiFlags: safeParseStringArray(rec.ipiFlagsJson),
    unverifiedFields,
    missingFields: safeParseStringArray(rec.missingFieldsJson),
    ruleResults,
  };
}

function prettyJsonOrRaw(raw: string | null): string {
  if (!raw) return "{}";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function DocumentAuditView({ onError, onDataChanged }: Props) {
  const [history, setHistory] = useState<DocumentAuditRecord[]>([]);
  const [latest, setLatest] = useState<DocumentAuditResult | null>(null);
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [selectedFactsJson, setSelectedFactsJson] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [inputMode, setInputMode] = useState<"text" | "upload">("text");
  const [companyId, setCompanyId] = useState("NBFC-DEMO-1");
  const [companyType, setCompanyType] = useState("RBI_NBFC");
  const [targetState, setTargetState] = useState("MH");
  const [rawContent, setRawContent] = useState(
    "Key Fact Statement: Sanctioned Amount Rs 100000, Annual Percentage Rate (APR) 17.50%, Tenure 12 months, Cooling-off period 5 days, Recovery agent panel disclosed."
  );
  const [kfsFile, setKfsFile] = useState<File | null>(null);
  const [loanAgreementFile, setLoanAgreementFile] = useState<File | null>(null);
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

  function handleFilePick(file: File | null, setter: (next: File | null) => void) {
    const err = validateSelectedFile(file);
    if (err) {
      onError(err);
      return;
    }
    setter(file);
  }

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    const asOfDate = new Date().toISOString().slice(0, 10);

    if (inputMode === "upload") {
      if (!kfsFile) {
        onError("Please choose a Key Fact Statement (.pdf or .txt) file to upload.");
        return;
      }
      const kfsErr = validateSelectedFile(kfsFile);
      const laErr = validateSelectedFile(loanAgreementFile);
      if (kfsErr || laErr) {
        onError(kfsErr ?? laErr ?? "Invalid file selection.");
        return;
      }
    }

    setRunning(true);
    try {
      const res =
        inputMode === "upload" && kfsFile
          ? await complianceApi.uploadAuditDocuments({
              companyId,
              companyType,
              targetState,
              asOfDate,
              kfs: kfsFile,
              loanAgreement: loanAgreementFile,
            })
          : await complianceApi.runDocumentAudit({
              companyId,
              companyType,
              targetState,
              asOfDate,
              rawContent,
            });
      setLatest(res);
      setSelectedAuditId(res.auditRunId);
      setSelectedFactsJson(null);
      await refresh();
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  async function handleSelectHistoryRow(auditRunId: string) {
    setSelectedAuditId(auditRunId);
    setLoadingDetail(true);
    try {
      const rec = await complianceApi.getDocumentAudit(auditRunId);
      setLatest(recordToAuditResult(rec));
      setSelectedFactsJson(rec.factsJson ?? "{}");
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoadingDetail(false);
    }
  }

  const ruleRows = latest ? (latest.ruleResults ?? latest.results ?? []) : [];

  return (
    <div className="wb-view-enter space-y-4">
      <ViewToolbar
        className="rounded-md border border-[var(--wb-border)] py-0"
        left={
          <UnderlineTabs<"text" | "upload">
            ariaLabel="Document audit input mode"
            activeTab={inputMode}
            onChange={setInputMode}
            tabs={[
              {
                id: "text",
                label: "Paste Text",
                icon: <FileText className="h-3.5 w-3.5" aria-hidden="true" />,
              },
              {
                id: "upload",
                label: "Upload PDF / TXT",
                icon: <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />,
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
              title="Document Input"
              subtitle="Extract facts and check KFS / loan disclosures against active jurisdiction rules."
              icon={<FileSearch className="h-4 w-4" aria-hidden="true" />}
              footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--wb-ink-2)]">
                    {inputMode === "upload"
                      ? kfsFile
                        ? `Ready to upload ${kfsFile.name}${loanAgreementFile ? ` + ${loanAgreementFile.name}` : ""}`
                        : "Attach a Key Fact Statement (.pdf or .txt) to run extraction."
                      : "Runs deterministic rule checks and prompt-injection guard on pasted text."}
                  </span>
                  <button
                    type="submit"
                    form="doc-audit-form"
                    disabled={running || (inputMode === "upload" && !kfsFile)}
                    className={BTN_PRIMARY}
                  >
                    <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {running
                        ? inputMode === "upload"
                          ? "Extracting & Checking…"
                          : "Checking…"
                        : inputMode === "upload"
                          ? "Upload & Check Document"
                          : "Check Document"}
                    </span>
                  </button>
                </div>
              }
            >
              <form id="doc-audit-form" onSubmit={(e) => void handleRun(e)} className="space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <FieldGroup label="Company Name" htmlFor="doc-co">
                    <input
                      id="doc-co"
                      value={companyId}
                      onChange={(e) => setCompanyId(e.target.value)}
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Lender Type" htmlFor="doc-type">
                    <select
                      id="doc-type"
                      value={companyType}
                      onChange={(e) => setCompanyType(e.target.value)}
                      className={SELECT_CLS}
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
                      className={`${INPUT_CLS} font-mono`}
                    />
                  </FieldGroup>
                </div>

                {inputMode === "upload" ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <FieldGroup
                      label="Key Fact Statement (Required · PDF/TXT)"
                      htmlFor="doc-kfs-file"
                    >
                      <label
                        htmlFor="doc-kfs-file"
                        className="signal-transition flex cursor-pointer flex-col gap-1 rounded-md border border-dashed border-[var(--wb-input-border)] bg-[var(--wb-bg)] px-3.5 py-3 text-xs hover:border-[var(--wb-accent)] hover:bg-[var(--wb-surface-2)]"
                      >
                        <span className="flex items-center gap-1.5 font-semibold text-[var(--wb-ink)]">
                          <UploadCloud
                            className="h-4 w-4 shrink-0 text-[var(--wb-accent-hover)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {kfsFile ? kfsFile.name : "Choose KFS PDF or TXT"}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                          {kfsFile ? formatBytes(kfsFile.size) : "Max 15 MB · .pdf or .txt"}
                        </span>
                        <input
                          id="doc-kfs-file"
                          type="file"
                          accept=".pdf,.txt,application/pdf,text/plain"
                          className="sr-only"
                          onChange={(e) => {
                            handleFilePick(e.target.files?.[0] ?? null, setKfsFile);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      {kfsFile && (
                        <div className="mt-1.5">
                          <button
                            type="button"
                            onClick={() => setKfsFile(null)}
                            className={BTN_SUBTLE}
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                            <span>Remove file</span>
                          </button>
                        </div>
                      )}
                    </FieldGroup>

                    <FieldGroup
                      label="Loan Agreement (Optional · PDF/TXT)"
                      htmlFor="doc-la-file"
                    >
                      <label
                        htmlFor="doc-la-file"
                        className="signal-transition flex cursor-pointer flex-col gap-1 rounded-md border border-dashed border-[var(--wb-input-border)] bg-[var(--wb-bg)] px-3.5 py-3 text-xs hover:border-[var(--wb-accent)] hover:bg-[var(--wb-surface-2)]"
                      >
                        <span className="flex items-center gap-1.5 font-semibold text-[var(--wb-ink)]">
                          <UploadCloud
                            className="h-4 w-4 shrink-0 text-[var(--wb-ink-2)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {loanAgreementFile ? loanAgreementFile.name : "Attach Loan Agreement"}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                          {loanAgreementFile
                            ? formatBytes(loanAgreementFile.size)
                            : "Optional · Max 15 MB"}
                        </span>
                        <input
                          id="doc-la-file"
                          type="file"
                          accept=".pdf,.txt,application/pdf,text/plain"
                          className="sr-only"
                          onChange={(e) => {
                            handleFilePick(e.target.files?.[0] ?? null, setLoanAgreementFile);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      {loanAgreementFile && (
                        <div className="mt-1.5">
                          <button
                            type="button"
                            onClick={() => setLoanAgreementFile(null)}
                            className={BTN_SUBTLE}
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                            <span>Remove file</span>
                          </button>
                        </div>
                      )}
                    </FieldGroup>
                  </div>
                ) : (
                  <CodeEditorField
                    id="doc-text"
                    label="Loan Document Text"
                    language="TEXT"
                    rows={6}
                    value={rawContent}
                    onChange={setRawContent}
                    statusText={`${rawContent.length} chars`}
                    statusTone="neutral"
                    placeholder="Paste Key Fact Statement or loan disclosure text..."
                  />
                )}
              </form>
            </WorkbenchPane>

            <WorkbenchPane
              title="Past Checks"
              count={history.length}
              subtitle="Click any audit run to inspect its extracted facts, trace, and fingerprint."
              icon={<History className="h-4 w-4" aria-hidden="true" />}
              bodyClassName={loading || history.length === 0 ? "p-4" : "p-0"}
            >
              {loading ? (
                <TableSkeleton rows={4} />
              ) : history.length === 0 ? (
                <SectionEmpty message="No document checks yet." />
              ) : (
                <div className="scroll-thin overflow-x-auto">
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
                      {history.map((h) => {
                        const isActive = selectedAuditId === h.auditRunId;
                        return (
                          <tr
                            key={h.auditRunId}
                            tabIndex={0}
                            aria-current={isActive ? "true" : undefined}
                            onClick={() => void handleSelectHistoryRow(h.auditRunId)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                void handleSelectHistoryRow(h.auditRunId);
                              }
                            }}
                            className={`cursor-pointer transition ${
                              isActive ? "bg-[var(--wb-accent-soft)]" : ""
                            }`}
                          >
                            <td>
                              <span className="block font-semibold text-[var(--wb-ink)]">
                                {h.companyId}
                              </span>
                              <span className="text-[11px] text-[var(--wb-ink-2)]">
                                {LENDER_TYPE_LABELS[h.companyType] ?? h.companyType}
                              </span>
                            </td>
                            <td className="font-mono font-semibold text-[var(--wb-ink)]">
                              {h.targetState}
                            </td>
                            <td>
                              <VerdictPill status={h.overallVerdict} />
                            </td>
                            <td className="font-mono text-xs text-[var(--wb-ink-2)]">
                              {h.asOfDate}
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
              title={latest ? `Results · ${latest.companyId}` : "Check Results"}
              subtitle={
                latest
                  ? `${LENDER_TYPE_LABELS[latest.companyType] ?? latest.companyType} · ${latest.targetState} · ${latest.asOfDate}`
                  : "Rule evaluation output, IPI alerts, missing disclosures, and receipt."
              }
              icon={<FileSearch className="h-4 w-4" aria-hidden="true" />}
              actions={latest ? <VerdictPill status={latest.overallVerdict} /> : undefined}
            >
              {loadingDetail ? (
                <TableSkeleton rows={4} />
              ) : !latest ? (
                <SectionEmpty message="Check a document on the left or click a row in Past Checks to inspect rules." />
              ) : (
                <div className="wb-item-enter space-y-3.5 text-xs">
                  {((latest.ipiFlags?.length ?? 0) > 0 ||
                    (latest.unverifiedFields?.length ?? 0) > 0) && (
                    <div
                      role="alert"
                      className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] p-3 text-[var(--wb-fail-ink)]"
                    >
                      {(latest.ipiFlags?.length ?? 0) > 0 && (
                        <span className="flex items-center gap-1.5 font-semibold">
                          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Suspicious Text Detected: {latest.ipiFlags.join(", ")}</span>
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
                    <div
                      role="status"
                      className="rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-[var(--wb-warn-ink)]"
                    >
                      <span className="block font-semibold">
                        Missing Information ({latest.missingFields.length})
                      </span>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {latest.missingFields.map((field) => (
                          <span
                            key={field}
                            className="rounded border border-[var(--wb-warn-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-warn-ink)]"
                          >
                            {field}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                        Rule Evaluation Trace
                      </h3>
                      <span className="font-mono text-[11px] text-[var(--wb-ink-2)] tabular-nums">
                        {ruleRows.length} rule(s)
                      </span>
                    </div>

                    {ruleRows.length === 0 ? (
                      <SectionEmpty message="No individual rule trace entries recorded for this run." />
                    ) : (
                      <ul className="scroll-thin max-h-[420px] divide-y divide-[var(--wb-border-subtle)] overflow-y-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)]">
                        {ruleRows.map((r) => {
                          const detail =
                            r.trace?.detail ??
                            r.trace?.quotedSourceText ??
                            r.applicability?.trace?.detail ??
                            r.citationRef ??
                            "—";
                          return (
                            <li
                              key={`${r.ruleId}-v${r.versionNum}`}
                              className="wb-item-enter p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-[var(--wb-ink)]">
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
                              <p className="mt-1.5 leading-relaxed text-[var(--wb-ink-2)]">
                                {detail}
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {selectedFactsJson !== null && (
                    <TraceDisclosure
                      label="Extracted facts snapshot (historical run)"
                      badge="JSON"
                    >
                      <pre className="scroll-thin max-h-56 overflow-auto font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                        {prettyJsonOrRaw(selectedFactsJson)}
                      </pre>
                    </TraceDisclosure>
                  )}

                  <TraceDisclosure label="Technical receipt" badge="SHA-256">
                    <KeyValueList
                      items={[
                        {
                          label: "Audit Run ID",
                          value: <span className="break-all">{latest.auditRunId}</span>,
                          mono: true,
                        },
                        {
                          label: "Document SHA-256",
                          value: <span className="break-all">{latest.docSha256}</span>,
                          mono: true,
                        },
                      ]}
                    />
                  </TraceDisclosure>
                </div>
              )}
            </WorkbenchPane>
          </div>
        }
      />
    </div>
  );
}
