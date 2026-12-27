import { useEffect, useState } from "react";
import { FileSearch, FileText, ShieldAlert, UploadCloud, X } from "lucide-react";
import {
  complianceApi,
  type DocumentAuditRecord,
  type DocumentAuditResult,
  type DocumentRuleResult,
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

  function handleFilePick(
    file: File | null,
    setter: (next: File | null) => void
  ) {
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

  return (
    <WorkspaceSplit
      ratio="7/5"
      primary={
        <>
          <SurfaceCard
            title="Check a Loan Document"
            highlightWord="Loan Document"
            subtitle="Upload a PDF/text loan document or paste its text to spot missing disclosures or broken rules."
          >
            <form onSubmit={handleRun} className="space-y-3.5">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setInputMode("upload")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                    inputMode === "upload"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload PDF / TXT
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode("text")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                    inputMode === "text"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Paste Text
                </button>
              </div>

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

              {inputMode === "upload" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <FieldGroup label="Key Fact Statement (Required · PDF/TXT)" htmlFor="doc-kfs-file">
                    <label
                      htmlFor="doc-kfs-file"
                      className="flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3.5 py-3 text-xs transition hover:border-slate-500 hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-1.5 font-bold text-slate-800">
                        <UploadCloud className="h-4 w-4 text-slate-600" aria-hidden="true" />
                        {kfsFile ? kfsFile.name : "Choose KFS PDF or TXT"}
                      </span>
                      <span className="text-[11px] text-slate-500">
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
                      <button
                        type="button"
                        onClick={() => setKfsFile(null)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                        Remove file
                      </button>
                    )}
                  </FieldGroup>

                  <FieldGroup label="Loan Agreement (Optional · PDF/TXT)" htmlFor="doc-la-file">
                    <label
                      htmlFor="doc-la-file"
                      className="flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3.5 py-3 text-xs transition hover:border-slate-500 hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-1.5 font-bold text-slate-800">
                        <UploadCloud className="h-4 w-4 text-slate-600" aria-hidden="true" />
                        {loanAgreementFile ? loanAgreementFile.name : "Attach Loan Agreement"}
                      </span>
                      <span className="text-[11px] text-slate-500">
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
                      <button
                        type="button"
                        onClick={() => setLoanAgreementFile(null)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                        Remove file
                      </button>
                    )}
                  </FieldGroup>
                </div>
              ) : (
                <FieldGroup label="Loan Document Text" htmlFor="doc-text">
                  <textarea
                    id="doc-text"
                    rows={4}
                    value={rawContent}
                    onChange={(e) => setRawContent(e.target.value)}
                    className={INPUT_CLS}
                  />
                </FieldGroup>
              )}

              <button
                type="submit"
                disabled={running || (inputMode === "upload" && !kfsFile)}
                className={DARK_PILL_BTN_CLS}
              >
                <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                {running
                  ? inputMode === "upload"
                    ? "Extracting & Checking…"
                    : "Checking…"
                  : inputMode === "upload"
                    ? "Upload & Check Document"
                    : "Check Document"}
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
                          className={`cursor-pointer transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#1D4ED8] ${
                            isActive ? "bg-[#EFF6FF]/65" : ""
                          }`}
                        >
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
                      );
                    })}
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
          {loadingDetail ? (
            <TableSkeleton rows={4} />
          ) : !latest ? (
            <SectionEmpty message="Check a document on the left or click a row in Past Checks to inspect rules." />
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

              {selectedFactsJson !== null && (
                <TraceDisclosure label="Extracted facts snapshot (historical run)" badge="JSON">
                  <pre className="max-h-56 overflow-auto font-mono text-[11px] font-medium text-slate-800">
                    {prettyJsonOrRaw(selectedFactsJson)}
                  </pre>
                </TraceDisclosure>
              )}

              <TraceDisclosure label="Technical receipt">
                <p className="break-all font-mono text-[11px] font-semibold text-slate-700">
                  Audit Run ID: {latest.auditRunId}
                </p>
                <p className="mt-1 break-all font-mono text-[11px] font-semibold text-slate-700">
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
