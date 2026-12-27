import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Clock,
  Cpu,
  Lock,
  Play,
  Plus,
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
  BTN_PRIMARY,
  BTN_SECONDARY,
  CodeEditorField,
  FieldGroup,
  INPUT_CLS,
  KeyValueList,
  SELECT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  SplitPaneLayout,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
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

function isFailedJobStatus(status: string): boolean {
  const s = status.trim().toUpperCase();
  return s === "FAILED" || s === "DEAD_LETTERED";
}

export function AsyncJobsView({ onError, onDataChanged }: AsyncJobsViewProps) {
  const { session } = useAuth();
  const userRoles = session?.roles ?? [];
  const canMutate = userRoles.some((r) => MUTATION_ROLES.includes(r.toUpperCase()));

  // Enqueue drawer state
  const [enqueueDrawerOpen, setEnqueueDrawerOpen] = useState(false);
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

  const activeJobsCount = useMemo(
    () => jobs.filter((job) => isActiveJobStatus(job.status)).length,
    [jobs]
  );
  const failedJobsCount = useMemo(
    () => jobs.filter((job) => isFailedJobStatus(job.status)).length,
    [jobs]
  );
  const hasActiveJobs = activeJobsCount > 0;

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

  function openEnqueueDrawer() {
    setSubmitError(null);
    setEnqueueDrawerOpen(true);
  }

  function closeEnqueueDrawer() {
    if (submitting) return;
    setEnqueueDrawerOpen(false);
    setSubmitError(null);
  }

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
      setEnqueueDrawerOpen(false);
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

  const payloadStatusText = `${payloadBytes.toLocaleString()} / ${MAX_PAYLOAD_BYTES.toLocaleString()} B · ${
    payloadValidation.error ? "Invalid" : "Valid JSON"
  }`;

  const pollingSubtitle = autoPoll
    ? hasActiveJobs
      ? "Auto-poll active (5s) while QUEUED or RUNNING jobs exist · max 50 records."
      : "Auto-poll standing by until a QUEUED or RUNNING job appears · max 50 records."
    : "Auto-poll paused · showing latest 50 background jobs.";

  return (
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0"
          left={
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--wb-ink-2)]">Total</span>
                <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)] tabular-nums">
                  {jobs.length}
                </span>
              </div>
              <span className="text-[var(--wb-border)]" aria-hidden="true">
                |
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--wb-ink-2)]">Active</span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    activeJobsCount > 0
                      ? "border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] text-[var(--wb-warn-ink)]"
                      : "border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)]"
                  }`}
                >
                  {activeJobsCount}
                </span>
              </div>
              <span className="text-[var(--wb-border)]" aria-hidden="true">
                |
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--wb-ink-2)]">Failed</span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    failedJobsCount > 0
                      ? "border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]"
                      : "border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)]"
                  }`}
                >
                  {failedJobsCount}
                </span>
              </div>
              <span className="text-[var(--wb-border)]" aria-hidden="true">
                |
              </span>
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs font-medium text-[var(--wb-ink-2)] select-none hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]">
                <input
                  type="checkbox"
                  checked={autoPoll}
                  onChange={(e) => setAutoPoll(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[var(--wb-input-border)]"
                />
                <span>Auto-poll (5s)</span>
                {autoPoll && hasActiveJobs && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--wb-pass-ink)]"
                    aria-hidden="true"
                  />
                )}
              </label>

              {!canMutate && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--wb-ink-2)]">
                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Read-only ({session?.primaryRole ?? "UNAUTHENTICATED"})</span>
                </span>
              )}
            </div>
          }
          right={
            <>
              <button
                type="button"
                disabled={!canMutate}
                onClick={openEnqueueDrawer}
                title={
                  canMutate
                    ? "Enqueue a durable background compliance job"
                    : "Requires ANALYST, COMPLIANCE_OFFICER, APPROVER, or ADMIN"
                }
                className={BTN_PRIMARY}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Enqueue Job</span>
              </button>

              <button
                type="button"
                onClick={() => void handleManualRefresh()}
                disabled={refreshing || loading}
                className={BTN_SECONDARY}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </>
          }
        />
      </div>

      <SplitPaneLayout
        ratio="7/5"
        left={
          <WorkbenchPane
            title="Background Jobs"
            subtitle={pollingSubtitle}
            count={jobs.length}
            icon={<Clock className="h-3.5 w-3.5" aria-hidden="true" />}
            bodyClassName="p-0"
          >
            {loading ? (
              <div className="p-4">
                <TableSkeleton rows={4} />
              </div>
            ) : jobs.length === 0 ? (
              <div className="p-4">
                <SectionEmpty
                  message="No background jobs found yet. Enqueue a job to populate the durable queue."
                  actionLabel={canMutate ? "Create First Job" : undefined}
                  onAction={canMutate ? openEnqueueDrawer : undefined}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ft-table min-w-[580px]">
                  <thead>
                    <tr>
                      <th>Job Type / ID</th>
                      <th>Status</th>
                      <th>Attempts</th>
                      <th>Requested By</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((job) => {
                      const isSelected = job.jobId === selectedJobId;
                      return (
                        <tr
                          key={job.jobId}
                          data-selected={isSelected ? "true" : undefined}
                          onClick={() => handleSelectJob(job)}
                          className={`cursor-pointer transition ${
                            isSelected ? "bg-[var(--wb-accent-soft)]" : undefined
                          }`}
                        >
                          <td>
                            <button
                              type="button"
                              aria-current={isSelected ? "true" : undefined}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectJob(job);
                              }}
                              className="text-left focus:outline-none focus-visible:underline"
                            >
                              <span className="block font-mono text-xs font-semibold text-[var(--wb-ink)]">
                                {job.jobType}
                              </span>
                              <span
                                className="block font-mono text-[11px] text-[var(--wb-ink-2)]"
                                title={job.jobId}
                              >
                                {job.jobId.slice(0, 8)}
                              </span>
                            </button>
                          </td>
                          <td className="whitespace-nowrap">
                            <VerdictPill status={job.status} />
                          </td>
                          <td className="whitespace-nowrap font-mono text-xs font-medium text-[var(--wb-ink)]">
                            {job.attempts}/{job.maxAttempts}
                          </td>
                          <td className="text-xs text-[var(--wb-ink-2)]">
                            {job.requestedBy ?? "—"}
                          </td>
                          <td className="whitespace-nowrap font-mono text-[11px] text-[var(--wb-ink-2)]">
                            <span className="block" title={job.createdAt}>
                              {formatTimestamp(job.createdAt)}
                            </span>
                            <span
                              className="block text-[10px] text-[var(--wb-ink-3)]"
                              title={job.updatedAt}
                            >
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
          </WorkbenchPane>
        }
        right={
          <div className="lg:sticky lg:top-4">
            <WorkbenchPane
              title="Job Inspector"
              subtitle="Execution timestamps, worker lease metadata, errors, and JSON payloads."
              icon={<Cpu className="h-3.5 w-3.5" aria-hidden="true" />}
              bodyClassName="p-4 space-y-3.5"
              actions={
                selectedJob ? (
                  <div className="flex items-center gap-2">
                    {detailLoading && (
                      <RefreshCw
                        className="h-3.5 w-3.5 animate-spin text-[var(--wb-ink-3)]"
                        aria-hidden="true"
                      />
                    )}
                    <VerdictPill status={selectedJob.status} />
                  </div>
                ) : undefined
              }
            >
              {!selectedJob ? (
                <SectionEmpty message="Select a job row from Background Jobs to fetch and inspect its latest execution metadata, worker lease state, and JSON payloads." />
              ) : (
                <>
                  <div className="ft-well rounded-md p-3">
                    <KeyValueList
                      items={[
                        {
                          label: "Job ID",
                          value: (
                            <span className="break-all" title={selectedJob.jobId}>
                              {selectedJob.jobId}
                            </span>
                          ),
                          mono: true,
                        },
                        { label: "Job Type", value: selectedJob.jobType, mono: true },
                        {
                          label: "Attempts",
                          value: `${selectedJob.attempts} / ${selectedJob.maxAttempts}`,
                          mono: true,
                        },
                        { label: "Tenant", value: selectedJob.tenantId, mono: true },
                        { label: "Requested By", value: selectedJob.requestedBy ?? "—" },
                      ]}
                    />
                  </div>

                  {(selectedJob.errorCode || selectedJob.errorMessage) && (
                    <div
                      role="alert"
                      className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] p-3 text-xs text-[var(--wb-fail-ink)]"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{selectedJob.errorCode ?? "Job Execution Error"}</span>
                      </div>
                      {selectedJob.errorMessage && (
                        <p className="mt-1.5 break-words font-mono text-[11px] leading-relaxed">
                          {selectedJob.errorMessage}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                      Timestamps & Worker Lease
                    </p>
                    <KeyValueList
                      items={[
                        {
                          label: "createdAt",
                          value: (
                            <span title={selectedJob.createdAt}>
                              {formatTimestamp(selectedJob.createdAt)}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "runAfter",
                          value: (
                            <span title={selectedJob.runAfter ?? undefined}>
                              {formatTimestamp(selectedJob.runAfter)}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "startedAt",
                          value: (
                            <span title={selectedJob.startedAt ?? undefined}>
                              {formatTimestamp(selectedJob.startedAt)}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "finishedAt",
                          value: (
                            <span title={selectedJob.finishedAt ?? undefined}>
                              {formatTimestamp(selectedJob.finishedAt)}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "lockedBy",
                          value: (
                            <span className="break-all">{selectedJob.lockedBy ?? "—"}</span>
                          ),
                          mono: true,
                        },
                        {
                          label: "lockedAt",
                          value: (
                            <span title={selectedJob.lockedAt ?? undefined}>
                              {formatTimestamp(selectedJob.lockedAt)}
                            </span>
                          ),
                          mono: true,
                        },
                      ]}
                    />
                  </div>

                  <TraceDisclosure label="Payload JSON (payloadJson)" badge="Input">
                    <pre className="scroll-thin max-h-64 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                      {prettyJson(selectedJob.payloadJson) || "{}"}
                    </pre>
                  </TraceDisclosure>

                  <TraceDisclosure
                    label="Result JSON (resultJson)"
                    badge={selectedJob.resultJson ? "Recorded" : "Empty"}
                    badgeTone={selectedJob.resultJson ? "pass" : "slate"}
                  >
                    {selectedJob.resultJson ? (
                      <pre className="scroll-thin max-h-64 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                        {prettyJson(selectedJob.resultJson)}
                      </pre>
                    ) : (
                      <p className="text-xs text-[var(--wb-ink-2)]">
                        No result JSON has been written for this job yet.
                      </p>
                    )}
                  </TraceDisclosure>
                </>
              )}
            </WorkbenchPane>
          </div>
        }
      />

      <SlideOverDrawer
        open={enqueueDrawerOpen}
        onClose={closeEnqueueDrawer}
        title="Enqueue Background Job"
        subtitle="Submit durable asynchronous compliance tasks capped at 64 KiB JSON payload."
        footer={
          <>
            <button
              type="button"
              disabled={submitting}
              onClick={closeEnqueueDrawer}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="enqueue-async-job-form"
              disabled={
                !canMutate ||
                submitting ||
                payloadTooLarge ||
                !maxAttemptsValid ||
                !payloadValidation.parsed
              }
              className={BTN_PRIMARY}
            >
              {submitting ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? "Enqueuing…" : "Enqueue Job"}</span>
            </button>
          </>
        }
      >
        <form
          id="enqueue-async-job-form"
          onSubmit={(e) => void handleEnqueue(e)}
          className="space-y-4"
        >
          {!canMutate && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]"
            >
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Read-only role ({session?.primaryRole ?? "UNAUTHENTICATED"}). Enqueuing jobs
                requires ANALYST, COMPLIANCE_OFFICER, APPROVER, or ADMIN.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FieldGroup label="Job Type" htmlFor="aj-job-type">
              <select
                id="aj-job-type"
                value={jobType}
                onChange={(e) => handleJobTypeChange(e.target.value as KnownJobType)}
                disabled={!canMutate || submitting}
                className={SELECT_CLS}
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
                disabled={!canMutate || submitting}
                className={`${INPUT_CLS} font-mono`}
              />
            </FieldGroup>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-[var(--wb-ink-2)]">Templates:</span>
              {JOB_TYPES.map((type) => {
                const active = jobType === type && !payloadDirty;
                return (
                  <button
                    key={type}
                    type="button"
                    disabled={!canMutate || submitting}
                    onClick={() => handleApplyTemplate(type)}
                    className={`signal-transition cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px] font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? "border-[var(--wb-accent)] bg-[var(--wb-accent-soft)] text-[var(--wb-accent-hover)]"
                        : "border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
                    }`}
                  >
                    {type}
                  </button>
                );
              })}
            </div>

            <CodeEditorField
              id="aj-payload"
              label="Job Payload"
              language="JSON"
              rows={9}
              value={payloadText}
              onChange={(next) => {
                setPayloadText(next);
                setPayloadDirty(true);
                setSubmitError(null);
              }}
              statusText={payloadStatusText}
              statusTone={payloadValidation.error ? "error" : "valid"}
              disabled={!canMutate || submitting}
              hint="UTF-8 encoded JSON object capped at 65,536 bytes."
            />

            {(submitError || payloadValidation.error || !maxAttemptsValid) && (
              <p
                role="alert"
                className="flex items-center gap-1.5 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {submitError ??
                    payloadValidation.error ??
                    "Max attempts must be an integer between 1 and 10."}
                </span>
              </p>
            )}
          </div>
        </form>
      </SlideOverDrawer>
    </div>
  );
}
