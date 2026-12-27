import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Clock,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import {
  complianceApi,
  type AsyncJobRecord,
  type AsyncJobType,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

export interface AsyncJobsViewProps {
  onError: (msg: string) => void;
  onDataChanged?: () => Promise<void> | void;
}

const MUTATION_ROLES = ["ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"];
const MAX_PAYLOAD_BYTES = 65_536;
const POLL_INTERVAL_MS = 5_000;

const JOB_TYPES = [
  "BATCH_AUDIT",
  "CHANGE_DIFF",
  "RULE_COMPILE",
  "DOCUMENT_AUDIT",
] as const;

type KnownJobType = (typeof JOB_TYPES)[number];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildStarterPayload(jobType: KnownJobType): Record<string, unknown> {
  const today = todayIso();
  switch (jobType) {
    case "BATCH_AUDIT":
      return {
        batchId: "batch-demo-001",
        companyId: "NBFC-GATE-DEMO",
        asOfDate: today,
      };
    case "CHANGE_DIFF":
      return {
        ruleId: "RBI_KFS_2025",
        fromVersion: 1,
        toVersion: 2,
        asOfDate: today,
      };
    case "RULE_COMPILE":
      return {
        ruleId: "CUSTOM_RULE_DEMO",
        issuer: "RBI",
        jurisdiction: "IN",
        sourceText:
          "Annual Percentage Rate must be disclosed in the Key Facts Statement prior to disbursal.",
      };
    case "DOCUMENT_AUDIT":
      return {
        companyId: "NBFC-GATE-DEMO",
        companyType: "RBI_NBFC",
        targetState: "MH",
        asOfDate: today,
        rawContent:
          "Key Facts Statement: APR 17.5%, sanctioned amount 100000, tenure 12 months, cooling-off 5 days.",
      };
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString();
}

function prettyJson(raw: string | null): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function isActiveJobStatus(status: string): boolean {
  const s = status.trim().toUpperCase();
  return s === "QUEUED" || s === "RUNNING";
}

export function AsyncJobsView({ onError, onDataChanged }: AsyncJobsViewProps) {
  const { session } = useAuth();
  const userRoles = session?.roles ?? [];
  const canMutate = userRoles.some((r) => MUTATION_ROLES.includes(r.toUpperCase()));

  // Enqueue form state
  const [jobType, setJobType] = useState<KnownJobType>("BATCH_AUDIT");
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [payloadText, setPayloadText] = useState(() =>
    JSON.stringify(buildStarterPayload("BATCH_AUDIT"), null, 2)
  );
  const [payloadDirty, setPayloadDirty] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Jobs list & inspector state
  const [jobs, setJobs] = useState<AsyncJobRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<AsyncJobRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);

  const selectedJobIdRef = useRef<string | null>(null);
  selectedJobIdRef.current = selectedJobId;

  const payloadBytes = useMemo(
    () => new TextEncoder().encode(payloadText).byteLength,
    [payloadText]
  );

  const payloadTooLarge = payloadBytes > MAX_PAYLOAD_BYTES;

  const payloadValidation = useMemo<{
    parsed: Record<string, unknown> | null;
    error: string | null;
  }>(() => {
    if (payloadTooLarge) {
      return {
        parsed: null,
        error: `Payload exceeds the 64 KiB (${MAX_PAYLOAD_BYTES.toLocaleString()} bytes) limit.`,
      };
    }
    try {
      const parsed: unknown = JSON.parse(payloadText);
      if (!isPlainRecord(parsed)) {
        return {
          parsed: null,
          error: "Job payload must be a JSON object.",
        };
      }
      return { parsed, error: null };
    } catch (err) {
      return {
        parsed: null,
        error: err instanceof Error ? `Invalid JSON: ${err.message}` : "Invalid JSON syntax.",
      };
    }
  }, [payloadText, payloadTooLarge]);

  const maxAttemptsValid = Number.isInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 10;

  const hasActiveJobs = useMemo(
    () => jobs.some((job) => isActiveJobStatus(job.status)),
    [jobs]
  );

  const fetchJobDetail = useCallback(
    async (jobId: string, silent = false) => {
      if (!silent) setDetailLoading(true);
      try {
        const fresh = await complianceApi.getAsyncJob(jobId);
        if (selectedJobIdRef.current === jobId) {
          setSelectedJob(fresh);
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!silent) setDetailLoading(false);
      }
    },
    [onError]
  );

  const loadJobs = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = opts?.silent ?? false;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const list = await complianceApi.listAsyncJobs(50);
        setJobs(list);
        const currentSelected = selectedJobIdRef.current;
        if (currentSelected) {
          const matching = list.find((j) => j.jobId === currentSelected);
          if (matching) {
            setSelectedJob((prev) => (prev?.jobId === matching.jobId ? matching : prev));
          } else {
            setSelectedJobId(list[0]?.jobId ?? null);
            setSelectedJob(list[0] ?? null);
          }
        } else if (list.length > 0) {
          setSelectedJobId(list[0].jobId);
          setSelectedJob(list[0]);
        } else {
          setSelectedJob(null);
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onError]
  );

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (!autoPoll || !hasActiveJobs) return;
    const timerId = window.setInterval(() => {
      void loadJobs({ silent: true });
      const activeId = selectedJobIdRef.current;
      if (activeId) {
        void fetchJobDetail(activeId, true);
      }
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timerId);
    };
  }, [autoPoll, hasActiveJobs, loadJobs, fetchJobDetail]);

  function handleJobTypeChange(nextType: KnownJobType) {
    setJobType(nextType);
    setSubmitError(null);
    if (!payloadDirty) {
      setPayloadText(JSON.stringify(buildStarterPayload(nextType), null, 2));
    }
  }

  function handleApplyTemplate(type: KnownJobType) {
    setJobType(type);
    setPayloadText(JSON.stringify(buildStarterPayload(type), null, 2));
    setPayloadDirty(false);
    setSubmitError(null);
  }

  function handleSelectJob(job: AsyncJobRecord) {
    selectedJobIdRef.current = job.jobId;
    setSelectedJobId(job.jobId);
    setSelectedJob(job);
    void fetchJobDetail(job.jobId);
  }

  async function handleManualRefresh() {
    await loadJobs({ silent: true });
    if (selectedJobIdRef.current) {
      await fetchJobDetail(selectedJobIdRef.current);
    }
  }

  async function handleEnqueue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canMutate) return;

    if (!maxAttemptsValid) {
      setSubmitError("Max attempts must be an integer between 1 and 10.");
      return;
    }
    if (!payloadValidation.parsed) {
      setSubmitError(payloadValidation.error ?? "Invalid job payload.");
      return;
    }

    setSubmitError(null);
    setSubmitting(true);
    try {
      const created = await complianceApi.enqueueAsyncJob({
        jobType: jobType as AsyncJobType,
        payload: payloadValidation.parsed,
        maxAttempts,
      });
      selectedJobIdRef.current = created.jobId;
      setSelectedJobId(created.jobId);
      setSelectedJob(created);
      await loadJobs({ silent: true });
      if (onDataChanged) {
        await onDataChanged();
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <WorkspaceSplit
      ratio="7/5"
      primary={
        <>
          <SurfaceCard
            title="Enqueue Background Job"
            highlightWord="Job"
            titleIcon={<Play className="h-4 w-4" aria-hidden="true" />}
            subtitle="Submit durable asynchronous compliance tasks capped at 64 KiB JSON payload."
          >
            {!canMutate && (
              <div
                role="note"
                className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
              >
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Read-only role ({session?.primaryRole ?? "UNAUTHENTICATED"}). Enqueuing jobs
                  requires ANALYST, COMPLIANCE_OFFICER, APPROVER, or ADMIN.
                </span>
              </div>
            )}

            <form onSubmit={(e) => void handleEnqueue(e)} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup label="Job Type" htmlFor="aj-job-type">
                  <select
                    id="aj-job-type"
                    value={jobType}
                    onChange={(e) => handleJobTypeChange(e.target.value as KnownJobType)}
                    className={INPUT_CLS}
                  >
                    {JOB_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </FieldGroup>
                <FieldGroup
                  label="Max Attempts (1–10)"
                  htmlFor="aj-max-attempts"
                  hint="Retry cap before job transitions to failed."
                >
                  <input
                    id="aj-max-attempts"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(Number(e.target.value))}
                    className={INPUT_CLS}
                  />
                </FieldGroup>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="aj-payload" className="text-xs font-bold text-slate-700">
                    Job Payload (JSON)
                  </label>
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      payloadTooLarge ? "text-[#991B1B]" : "text-slate-500"
                    }`}
                  >
                    {payloadBytes.toLocaleString()} / {MAX_PAYLOAD_BYTES.toLocaleString()} bytes
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500">Templates:</span>
                  {JOB_TYPES.map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => handleApplyTemplate(type)}
                      className={`signal-transition cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[10px] font-bold ${
                        jobType === type && !payloadDirty
                          ? "border-blue-200 bg-[#EFF6FF] text-[#1D4ED8]"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
                      }`}
                    >
                      {type}
                    </button>
                  ))}
                </div>

                <textarea
                  id="aj-payload"
                  rows={7}
                  value={payloadText}
                  onChange={(e) => {
                    setPayloadText(e.target.value);
                    setPayloadDirty(true);
                    setSubmitError(null);
                  }}
                  spellCheck={false}
                  className={`${INPUT_CLS} font-mono text-xs leading-relaxed ${
                    payloadTooLarge ? "border-red-300 focus:border-red-500 focus:ring-red-200" : ""
                  }`}
                />

                {(submitError || payloadValidation.error) && (
                  <p role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-[#991B1B]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{submitError ?? payloadValidation.error}</span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={!canMutate || submitting || payloadTooLarge || !maxAttemptsValid}
                  className={DARK_PILL_BTN_CLS}
                >
                  {submitting ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{submitting ? "Enqueuing…" : "Enqueue Job"}</span>
                </button>
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard
            title="Recent Jobs"
            highlightWord="Jobs"
            titleIcon={<Clock className="h-4 w-4" aria-hidden="true" />}
            subtitle={`Showing latest ${jobs.length} queued or executed background jobs (max 50).`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 select-none">
                  <input
                    type="checkbox"
                    checked={autoPoll}
                    onChange={(e) => setAutoPoll(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500"
                  />
                  <span>Auto-poll (5s)</span>
                </label>
                <button
                  type="button"
                  onClick={() => void handleManualRefresh()}
                  disabled={refreshing || loading}
                  className={SOFT_PILL_BTN_CLS}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>
            }
          >
            {autoPoll && (
              <p className="mb-3 text-[11px] font-medium text-slate-500">
                {hasActiveJobs
                  ? "Auto-poll active: refreshing every 5 seconds while QUEUED or RUNNING jobs exist."
                  : "Auto-poll standing by: paused until a QUEUED or RUNNING job appears."}
              </p>
            )}

            {loading ? (
              <TableSkeleton rows={4} />
            ) : jobs.length === 0 ? (
              <SectionEmpty message="No background jobs found yet. Enqueue a job above to populate the queue." />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="px-3.5 py-2.5">Job Type / ID</th>
                      <th className="px-3.5 py-2.5">Status</th>
                      <th className="px-3.5 py-2.5">Attempts</th>
                      <th className="px-3.5 py-2.5">Requested By</th>
                      <th className="px-3.5 py-2.5">Created / Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {jobs.map((job) => {
                      const isSelected = job.jobId === selectedJobId;
                      return (
                        <tr
                          key={job.jobId}
                          data-selected={isSelected ? "true" : undefined}
                          onClick={() => handleSelectJob(job)}
                          className={`cursor-pointer transition ${
                            isSelected ? "bg-[#EFF6FF]/70" : "hover:bg-slate-50"
                          }`}
                        >
                          <td className="px-3.5 py-2.5">
                            <button
                              type="button"
                              aria-current={isSelected ? "true" : undefined}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectJob(job);
                              }}
                              className="text-left focus:outline-none focus-visible:underline"
                            >
                              <span className="block font-mono font-bold text-slate-900">
                                {job.jobType}
                              </span>
                              <span
                                className="block font-mono text-[11px] text-slate-500"
                                title={job.jobId}
                              >
                                {job.jobId.slice(0, 8)}
                              </span>
                            </button>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <VerdictPill status={job.status} />
                          </td>
                          <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-700">
                            {job.attempts}/{job.maxAttempts}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-700">
                            {job.requestedBy ?? "—"}
                          </td>
                          <td className="px-3.5 py-2.5 text-[11px] text-slate-600">
                            <span className="block" title={job.createdAt}>
                              {formatTimestamp(job.createdAt)}
                            </span>
                            <span className="block text-slate-400" title={job.updatedAt}>
                              Upd: {formatTimestamp(job.updatedAt)}
                            </span>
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
          title="Job Detail Inspector"
          highlightWord="Inspector"
          subtitle="Execution timestamps, worker lease metadata, errors, and JSON payloads."
          actions={
            selectedJob ? (
              <div className="flex items-center gap-2">
                {detailLoading && (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-slate-400" aria-hidden="true" />
                )}
                <VerdictPill status={selectedJob.status} />
              </div>
            ) : undefined
          }
        >
          {!selectedJob ? (
            <SectionEmpty message="Select a job row from Recent Jobs to fetch and inspect its latest execution metadata, lease state, and JSON payloads." />
          ) : (
            <div className="space-y-4">
              <dl className="ft-well grid grid-cols-1 gap-3 rounded-xl p-4 text-xs sm:grid-cols-2">
                <div className="min-w-0 sm:col-span-2">
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Job ID
                  </dt>
                  <dd
                    className="mt-0.5 break-all font-mono font-semibold text-slate-900"
                    title={selectedJob.jobId}
                  >
                    {selectedJob.jobId}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Job Type
                  </dt>
                  <dd className="mt-0.5 font-mono font-bold text-slate-900">
                    {selectedJob.jobType}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Attempts
                  </dt>
                  <dd className="mt-0.5 font-mono font-bold text-slate-900">
                    {selectedJob.attempts} / {selectedJob.maxAttempts}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Tenant
                  </dt>
                  <dd className="mt-0.5 font-mono text-slate-800">{selectedJob.tenantId}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Requested By
                  </dt>
                  <dd className="mt-0.5 text-slate-800">{selectedJob.requestedBy ?? "—"}</dd>
                </div>
              </dl>

              {(selectedJob.errorCode || selectedJob.errorMessage) && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]"
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{selectedJob.errorCode ?? "Job Execution Error"}</span>
                  </div>
                  {selectedJob.errorMessage && (
                    <p className="mt-1.5 break-words leading-relaxed">{selectedJob.errorMessage}</p>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Timestamps
                </p>
                <dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-semibold text-slate-500">createdAt</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-900" title={selectedJob.createdAt}>
                      {formatTimestamp(selectedJob.createdAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-slate-500">runAfter</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-900" title={selectedJob.runAfter ?? undefined}>
                      {formatTimestamp(selectedJob.runAfter)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-slate-500">startedAt</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-900" title={selectedJob.startedAt ?? undefined}>
                      {formatTimestamp(selectedJob.startedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-slate-500">finishedAt</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-900" title={selectedJob.finishedAt ?? undefined}>
                      {formatTimestamp(selectedJob.finishedAt)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Worker Lease Metadata
                </p>
                <dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-semibold text-slate-500">lockedBy</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-900">
                      {selectedJob.lockedBy ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-slate-500">lockedAt</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-900" title={selectedJob.lockedAt ?? undefined}>
                      {formatTimestamp(selectedJob.lockedAt)}
                    </dd>
                  </div>
                </dl>
              </div>

              <TraceDisclosure label="Payload JSON (payloadJson)" badge="Input">
                <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800">
                  {prettyJson(selectedJob.payloadJson) || "{}"}
                </pre>
              </TraceDisclosure>

              <TraceDisclosure
                label="Result JSON (resultJson)"
                badge={selectedJob.resultJson ? "Recorded" : "Empty"}
                badgeTone={selectedJob.resultJson ? "pass" : "slate"}
              >
                {selectedJob.resultJson ? (
                  <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800">
                    {prettyJson(selectedJob.resultJson)}
                  </pre>
                ) : (
                  <p className="text-xs font-medium text-slate-500">
                    No result JSON has been written for this job yet.
                  </p>
                )}
              </TraceDisclosure>
            </div>
          )}
        </SurfaceCard>
      }
    />
  );
}
