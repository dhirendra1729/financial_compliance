import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  FileCheck2,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import {
  complianceApi,
  type CaseDetailDto,
  type ExceptionCaseDto,
  type WaiverRequestDto,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  BTN_ACCENT_SOFT,
  BTN_DANGER,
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
  TEXTAREA_CLS,
  TableSkeleton,
  UnderlineTabs,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
} from "./ui";

export interface CasesWaiversViewProps {
  onError: (msg: string) => void;
  onDataChanged: () => Promise<void> | void;
  initialCaseId?: string | null;
  onClearInitialCase?: () => void;
}

type InspectorTabId = "triage" | "remediate" | "activity";

function formatSlaCountdown(
  slaDueAt: string,
  status: string
): { text: string; breached: boolean } {
  if (status === "REMEDIATED_CLOSED") {
    return { text: "Closed", breached: false };
  }
  const diffMs = Date.parse(slaDueAt) - Date.now();
  if (Number.isNaN(diffMs)) {
    return { text: "—", breached: false };
  }
  if (diffMs <= 0) {
    const overdueHrs = Math.max(1, Math.round(Math.abs(diffMs) / 3_600_000));
    return { text: `Breached (${overdueHrs}h overdue)`, breached: true };
  }
  const mins = Math.round(diffMs / 60_000);
  if (mins < 120) {
    return { text: `${mins}m left`, breached: false };
  }
  const hrs = Math.round(diffMs / 3_600_000);
  if (hrs < 48) {
    return { text: `${hrs}h left`, breached: false };
  }
  return { text: `${Math.round(hrs / 24)}d left`, breached: false };
}

function isValidJsonObject(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export function CasesWaiversView({
  onError,
  onDataChanged,
  initialCaseId = null,
  onClearInitialCase,
}: CasesWaiversViewProps) {
  const { session } = useAuth();
  const [subView, setSubView] = useState<"cases" | "waivers">("cases");
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("triage");
  const [cases, setCases] = useState<ExceptionCaseDto[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // All Waivers Register state
  const [allWaivers, setAllWaivers] = useState<WaiverRequestDto[]>([]);
  const [waiverStatusFilter, setWaiverStatusFilter] = useState("");
  const [loadingWaivers, setLoadingWaivers] = useState(false);

  const pendingDeepLinkRef = useRef<string | null>(null);

  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [slaBreachedOnly, setSlaBreachedOnly] = useState(false);

  // Triage & closure inputs
  const [assigneeInput, setAssigneeInput] = useState("");
  const [factsJsonInput, setFactsJsonInput] = useState("{}");
  const [evidenceType, setEvidenceType] = useState("RE_AUDIT_PROOF");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [closureRefId, setClosureRefId] = useState("");
  const [closureNotes, setClosureNotes] = useState("");

  // Waiver drawer & review inputs
  const [waiverDrawerOpen, setWaiverDrawerOpen] = useState(false);
  const [scopeKey, setScopeKey] = useState("*");
  const [justification, setJustification] = useState("");
  const [compensatingControl, setCompensatingControl] = useState("");
  const [ttlDays, setTtlDays] = useState(30);
  const [waiverActionNote, setWaiverActionNote] = useState("Dual-control review completed");

  const userRoles = session?.roles ?? [];
  const isApprover = userRoles.some((r) =>
    ["APPROVER", "COMPLIANCE_OFFICER", "ADMIN"].includes(r.toUpperCase())
  );
  const canMutate = userRoles.some((r) =>
    ["ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"].includes(r.toUpperCase())
  );

  const loadCases = useCallback(async () => {
    setLoading(true);
    try {
      const list = await complianceApi.listCases({
        status: statusFilter || undefined,
        severity: severityFilter || undefined,
        slaBreached: slaBreachedOnly,
      });
      setCases(list);
      setSelectedCaseId((prev) => {
        if (pendingDeepLinkRef.current) return pendingDeepLinkRef.current;
        if (prev && list.some((c) => c.caseId === prev)) return prev;
        return list.length > 0 ? list[0].caseId : null;
      });
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, severityFilter, slaBreachedOnly, onError]);

  const loadAllWaivers = useCallback(async () => {
    setLoadingWaivers(true);
    try {
      const list = await complianceApi.listWaivers(waiverStatusFilter || undefined);
      setAllWaivers(list);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoadingWaivers(false);
    }
  }, [waiverStatusFilter, onError]);

  const loadDetail = useCallback(
    async (caseId: string | null) => {
      if (!caseId) {
        setDetail(null);
        return;
      }
      try {
        const res = await complianceApi.getCaseDetail(caseId);
        setDetail(res);
        setAssigneeInput(res.exceptionCase.assigneeSubject ?? "");
        setScopeKey(res.exceptionCase.companyId ?? "*");
        if (pendingDeepLinkRef.current === caseId) {
          pendingDeepLinkRef.current = null;
        }
      } catch (err) {
        onError((err as Error).message);
      }
    },
    [onError]
  );

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  useEffect(() => {
    if (subView === "waivers") {
      void loadAllWaivers();
    }
  }, [subView, loadAllWaivers]);

  useEffect(() => {
    void loadDetail(selectedCaseId);
  }, [selectedCaseId, loadDetail]);

  useEffect(() => {
    if (!initialCaseId) return;
    pendingDeepLinkRef.current = initialCaseId;
    setSubView("cases");
    setStatusFilter("");
    setSeverityFilter("");
    setSlaBreachedOnly(false);
    setSelectedCaseId(initialCaseId);
    onClearInitialCase?.();
  }, [initialCaseId, onClearInitialCase]);

  async function refreshAll(targetCaseId?: string | null) {
    await loadCases();
    await loadDetail(targetCaseId !== undefined ? targetCaseId : selectedCaseId);
    if (subView === "waivers") {
      await loadAllWaivers();
    }
    await onDataChanged();
  }

  async function handleAssign() {
    if (!selectedCaseId || !assigneeInput.trim()) return;
    setBusy(true);
    try {
      await complianceApi.updateCase(selectedCaseId, {
        assigneeSubject: assigneeInput.trim(),
      });
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleZ3Remediation() {
    if (!selectedCaseId) return;
    setBusy(true);
    try {
      const parsed = JSON.parse(factsJsonInput || "{}") as Record<string, unknown>;
      await complianceApi.requestCaseZ3Remediation(selectedCaseId, parsed, []);
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAttachEvidence() {
    if (!selectedCaseId || !evidenceRef.trim()) return;
    setBusy(true);
    try {
      await complianceApi.attachCaseEvidence(selectedCaseId, {
        evidenceType,
        referenceId: evidenceRef.trim(),
        submitForVerification: true,
      });
      setEvidenceRef("");
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseCase() {
    if (!selectedCaseId) return;
    setBusy(true);
    try {
      await complianceApi.closeCase(selectedCaseId, {
        verifiedReAuditRefId: closureRefId.trim() || null,
        notes: closureNotes.trim() || undefined,
      });
      setClosureRefId("");
      setClosureNotes("");
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestWaiver() {
    if (!selectedCaseId) return;
    setBusy(true);
    try {
      const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
      await complianceApi.createWaiver({
        caseId: selectedCaseId,
        scopeKey: scopeKey.trim() || "*",
        justification: justification.trim(),
        compensatingControl: compensatingControl.trim(),
        expiresAt,
      });
      setJustification("");
      setCompensatingControl("");
      setWaiverDrawerOpen(false);
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleWaiverDecision(
    waiverId: string,
    action: "approve" | "reject" | "revoke"
  ) {
    setBusy(true);
    try {
      if (action === "approve") {
        await complianceApi.approveWaiver(waiverId, waiverActionNote);
      } else if (action === "reject") {
        await complianceApi.rejectWaiver(waiverId, waiverActionNote);
      } else {
        await complianceApi.revokeWaiver(waiverId, waiverActionNote);
      }
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSweepExpired() {
    setBusy(true);
    try {
      await complianceApi.sweepExpiredWaivers();
      await refreshAll(selectedCaseId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const openCount = cases.filter((c) => c.status !== "REMEDIATED_CLOSED").length;
  const criticalCount = cases.filter(
    (c) => c.severity === "CRITICAL" && c.status !== "REMEDIATED_CLOSED"
  ).length;
  const waivedCount = cases.filter((c) => c.status === "WAIVED_ACTIVE").length;
  const activeCase = detail?.exceptionCase ?? null;
  const factsJsonValid = isValidJsonObject(factsJsonInput);
  const canRequestWaiver =
    Boolean(activeCase) &&
    Boolean(activeCase?.waivable) &&
    activeCase?.status !== "REMEDIATED_CLOSED" &&
    canMutate;

  return (
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0 py-0"
          left={
            <UnderlineTabs
              ariaLabel="Exceptions and waivers sub-views"
              activeTab={subView}
              onChange={setSubView}
              tabs={[
                {
                  id: "cases",
                  label: "Exception Cases",
                  count: cases.length,
                  icon: <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  id: "waivers",
                  label: "All Waivers Register",
                  count: allWaivers.length,
                  icon: <Clock className="h-3.5 w-3.5" aria-hidden="true" />,
                },
              ]}
            />
          }
          right={
            <div className="flex flex-wrap items-center gap-2 py-1.5">
              {subView === "cases" ? (
                <>
                  <select
                    id="case-status-filter"
                    aria-label="Status Filter"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className={`${SELECT_CLS} h-8 w-auto min-w-[128px] py-1 text-xs`}
                  >
                    <option value="">All Statuses</option>
                    <option value="OPEN">OPEN</option>
                    <option value="IN_TRIAGE">IN_TRIAGE</option>
                    <option value="WAIVER_PENDING">WAIVER_PENDING</option>
                    <option value="WAIVED_ACTIVE">WAIVED_ACTIVE</option>
                    <option value="VERIFICATION_PENDING">VERIFICATION_PENDING</option>
                    <option value="REMEDIATED_CLOSED">REMEDIATED_CLOSED</option>
                  </select>
                  <select
                    id="case-severity-filter"
                    aria-label="Severity Filter"
                    value={severityFilter}
                    onChange={(e) => setSeverityFilter(e.target.value)}
                    className={`${SELECT_CLS} h-8 w-auto min-w-[116px] py-1 text-xs`}
                  >
                    <option value="">All Severities</option>
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs font-medium text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]">
                    <input
                      type="checkbox"
                      checked={slaBreachedOnly}
                      onChange={(e) => setSlaBreachedOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-[var(--wb-input-border)]"
                    />
                    <span>SLA Breached</span>
                  </label>
                </>
              ) : (
                <select
                  id="waiver-status-filter"
                  aria-label="Waiver Status"
                  value={waiverStatusFilter}
                  onChange={(e) => setWaiverStatusFilter(e.target.value)}
                  className={`${SELECT_CLS} h-8 w-auto min-w-[132px] py-1 text-xs`}
                >
                  <option value="">All Statuses</option>
                  <option value="PENDING">PENDING</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                  <option value="EXPIRED">EXPIRED</option>
                  <option value="REVOKED">REVOKED</option>
                </select>
              )}

              {canMutate && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSweepExpired()}
                  className={BTN_SECONDARY}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sweep Expired</span>
                </button>
              )}
              <button
                type="button"
                disabled={subView === "cases" ? loading : loadingWaivers}
                onClick={() =>
                  void (subView === "cases" ? loadCases() : loadAllWaivers())
                }
                className={BTN_SECONDARY}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    (subView === "cases" ? loading : loadingWaivers) ? "animate-spin" : ""
                  }`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          }
        />

        <div className="grid grid-cols-3 divide-x divide-[var(--wb-border-subtle)] border-t border-[var(--wb-border)] bg-[var(--wb-bg)] text-xs">
          <div className="flex items-baseline justify-between gap-2 px-4 py-2">
            <span className="font-medium text-[var(--wb-ink-2)]">Open Cases</span>
            <span className="font-mono text-sm font-semibold text-[var(--wb-ink)] tabular-nums">
              {openCount}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 px-4 py-2">
            <span className="font-medium text-[var(--wb-ink-2)]">Critical Active</span>
            <span
              className={`font-mono text-sm font-semibold tabular-nums ${
                criticalCount > 0 ? "text-[var(--wb-fail-ink)]" : "text-[var(--wb-ink)]"
              }`}
            >
              {criticalCount}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 px-4 py-2">
            <span className="font-medium text-[var(--wb-ink-2)]">Waived Active</span>
            <span className="font-mono text-sm font-semibold text-[var(--wb-warn-ink)] tabular-nums">
              {waivedCount}
            </span>
          </div>
        </div>
      </div>

      {subView === "waivers" ? (
        <WorkbenchPane
          title="All Waivers Register"
          subtitle="Cross-case register of dual-control waiver requests, expirations, and revocations"
          count={allWaivers.length}
          icon={<Clock className="h-4 w-4" aria-hidden="true" />}
          bodyClassName="space-y-3 p-4"
        >
          {isApprover && (
            <div className="max-w-xl">
              <FieldGroup
                label="Review Note (applied on inline decisions)"
                htmlFor="waiver-register-note"
              >
                <input
                  id="waiver-register-note"
                  type="text"
                  value={waiverActionNote}
                  onChange={(e) => setWaiverActionNote(e.target.value)}
                  className={INPUT_CLS}
                />
              </FieldGroup>
            </div>
          )}

          {loadingWaivers ? (
            <TableSkeleton rows={4} />
          ) : allWaivers.length === 0 ? (
            <SectionEmpty message="No waivers found for the selected status filter." />
          ) : (
            <div className="ft-table-wrap scroll-thin">
              <table className="ft-table">
                <thead>
                  <tr>
                    <th>Rule / Scope</th>
                    <th>Status</th>
                    <th>Requested / Approver</th>
                    <th>Expires</th>
                    <th>Justification</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {allWaivers.map((w) => {
                    const selfRequested =
                      session?.subject?.toLowerCase() === w.requestedBy.toLowerCase();
                    return (
                      <tr key={w.waiverId}>
                        <td>
                          <span className="block font-mono text-xs font-semibold text-[var(--wb-ink)]">
                            {w.ruleId}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                            Scope: {w.scopeKey}
                          </span>
                        </td>
                        <td>
                          <VerdictPill status={w.status} />
                        </td>
                        <td className="text-xs text-[var(--wb-ink)]">
                          <span className="block font-mono">{w.requestedBy}</span>
                          <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                            {w.approverSubject
                              ? `Approver: ${w.approverSubject}`
                              : "Awaiting approver"}
                          </span>
                        </td>
                        <td className="font-mono text-xs font-medium text-[var(--wb-ink-2)]">
                          {w.expiresAt.slice(0, 10)}
                        </td>
                        <td className="max-w-[260px] text-xs text-[var(--wb-ink-2)]">
                          {w.justification}
                        </td>
                        <td className="text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {w.status === "PENDING" && isApprover && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy || selfRequested}
                                  title={
                                    selfRequested
                                      ? "4-eyes violation: requester cannot approve own waiver"
                                      : ""
                                  }
                                  onClick={() => void handleWaiverDecision(w.waiverId, "approve")}
                                  className={BTN_PRIMARY}
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleWaiverDecision(w.waiverId, "reject")}
                                  className={BTN_DANGER}
                                >
                                  Reject
                                </button>
                              </>
                            )}
                            {w.status === "APPROVED" && isApprover && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleWaiverDecision(w.waiverId, "revoke")}
                                className={BTN_DANGER}
                              >
                                Revoke
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                pendingDeepLinkRef.current = w.caseId;
                                setSubView("cases");
                                setSelectedCaseId(w.caseId);
                              }}
                              className={BTN_ACCENT_SOFT}
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Open Case</span>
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
      ) : (
        <SplitPaneLayout
          ratio="5/7"
          left={
            <WorkbenchPane
              title="Exception Queue"
              subtitle="Auto-opened from Gate, Document Audits & Portfolio Batches"
              count={cases.length}
              icon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
              bodyClassName="p-0"
            >
              {loading ? (
                <div className="p-4">
                  <TableSkeleton rows={5} />
                </div>
              ) : cases.length === 0 ? (
                <div className="p-4">
                  <SectionEmpty message="No exception cases match your filters. All evaluated rules are passing or filtered out." />
                </div>
              ) : (
                <div
                  role="listbox"
                  aria-label="Exception cases queue"
                  className="divide-y divide-[var(--wb-border-subtle)]"
                >
                  {cases.map((item) => {
                    const sla = formatSlaCountdown(item.slaDueAt, item.status);
                    const isSelected = item.caseId === selectedCaseId;
                    return (
                      <button
                        key={item.caseId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => setSelectedCaseId(item.caseId)}
                        className={`signal-transition block w-full cursor-pointer border-l-2 px-3.5 py-2.5 text-left ${
                          isSelected
                            ? "border-l-[var(--wb-accent)] bg-[var(--wb-accent-soft)]"
                            : "border-l-transparent bg-transparent hover:bg-[var(--wb-surface-2)]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-[var(--wb-ink)]">
                              {item.ruleId}
                            </span>
                            <VerdictPill status={item.severity} />
                            <VerdictPill status={item.status} />
                            {!item.waivable && (
                              <span className="inline-flex items-center gap-1 rounded border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-fail-ink)]">
                                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                NON-WAIVABLE
                              </span>
                            )}
                          </div>
                          <span
                            className={`font-mono text-[11px] font-semibold tabular-nums ${
                              sla.breached
                                ? "text-[var(--wb-fail-ink)]"
                                : "text-[var(--wb-ink-2)]"
                            }`}
                          >
                            {sla.text}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-[var(--wb-ink-2)]">
                          {item.summaryText ?? `${item.originType} · ${item.verdictOutcome}`}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[11px] text-[var(--wb-ink-3)] tabular-nums">
                          <span>{item.originType}</span>
                          <span>{item.occurrenceCount}x</span>
                          {item.companyId && <span>{item.companyId}</span>}
                          {item.assigneeSubject && (
                            <span className="text-[var(--wb-ink-2)]">
                              @{item.assigneeSubject}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </WorkbenchPane>
          }
          right={
            <WorkbenchPane
              title="Case Inspector"
              subtitle={
                activeCase
                  ? `${activeCase.ruleId} · ${activeCase.originType}`
                  : "Select an exception case from the queue"
              }
              icon={<Wrench className="h-4 w-4" aria-hidden="true" />}
              actions={
                activeCase ? (
                  <>
                    <VerdictPill status={activeCase.severity} />
                    <VerdictPill status={activeCase.status} />
                    {canRequestWaiver && (
                      <button
                        type="button"
                        onClick={() => setWaiverDrawerOpen(true)}
                        className={BTN_PRIMARY}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Request Waiver</span>
                      </button>
                    )}
                  </>
                ) : undefined
              }
              bodyClassName="space-y-4 p-4"
            >
              {!activeCase ? (
                <SectionEmpty message="Select an exception case from the queue to triage, request a waiver, or close." />
              ) : (
                <>
                  {/* Case Summary & Metadata */}
                  <div className="space-y-3 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-mono text-sm font-semibold text-[var(--wb-ink)]">
                          {activeCase.ruleId}
                        </h3>
                        {activeCase.summaryText && (
                          <p className="mt-0.5 text-xs text-[var(--wb-ink-2)]">
                            {activeCase.summaryText}
                          </p>
                        )}
                      </div>
                      <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--wb-ink-2)] tabular-nums">
                        {formatSlaCountdown(activeCase.slaDueAt, activeCase.status).text}
                      </span>
                    </div>

                    <KeyValueList
                      items={[
                        { label: "Case ID", value: activeCase.caseId, mono: true },
                        {
                          label: "Origin",
                          value: `${activeCase.originType} (${activeCase.originRefId})`,
                          mono: true,
                        },
                        {
                          label: "Company / Scope",
                          value: activeCase.companyId ?? "*",
                          mono: true,
                        },
                        {
                          label: "Occurrences",
                          value: `${activeCase.occurrenceCount}x`,
                          mono: true,
                        },
                        {
                          label: "Assignee",
                          value: activeCase.assigneeSubject ?? "Unassigned",
                          mono: true,
                        },
                      ]}
                    />
                  </div>

                  {/* Non-Waivable Hard Stop Banner */}
                  {!activeCase.waivable && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] p-3 text-xs font-medium text-[var(--wb-fail-ink)]"
                    >
                      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <div>
                        <strong className="font-semibold">Non-waivable hard stop:</strong>{" "}
                        IPI alerts and statutory non-waivable rules cannot receive waivers.
                      </div>
                    </div>
                  )}

                  {/* Pinned Active / Pending Waivers — always 1-click accessible for reviewers */}
                  {detail && detail.waivers.length > 0 && (
                    <div className="space-y-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-[var(--wb-ink)]">
                          Dual-Control Waivers ({detail.waivers.length})
                        </h3>
                        <span className="font-mono text-[10px] text-[var(--wb-ink-3)]">
                          MAX 90 DAYS · 4-EYES
                        </span>
                      </div>

                      <div className="space-y-2">
                        {detail.waivers.map((w) => {
                          const selfRequested =
                            session?.subject?.toLowerCase() === w.requestedBy.toLowerCase();
                          return (
                            <div
                              key={w.waiverId}
                              className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <VerdictPill status={w.status} />
                                <span className="font-mono text-[11px] text-[var(--wb-ink-2)] tabular-nums">
                                  Scope: {w.scopeKey} · Expires {w.expiresAt.slice(0, 10)}
                                </span>
                              </div>
                              <p className="mt-1.5 font-medium text-[var(--wb-ink)]">
                                {w.justification}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[var(--wb-ink-2)]">
                                Control: {w.compensatingControl} · Requested by{" "}
                                <span className="font-mono">{w.requestedBy}</span>
                              </p>

                              {w.status === "PENDING" && isApprover && (
                                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--wb-border-subtle)] pt-2.5">
                                  <input
                                    type="text"
                                    aria-label="Waiver review notes"
                                    value={waiverActionNote}
                                    onChange={(e) => setWaiverActionNote(e.target.value)}
                                    className={`${INPUT_CLS} max-w-[220px] py-1 text-xs`}
                                  />
                                  <button
                                    type="button"
                                    disabled={busy || selfRequested}
                                    title={
                                      selfRequested
                                        ? "4-eyes violation: requester cannot approve own waiver"
                                        : ""
                                    }
                                    onClick={() =>
                                      void handleWaiverDecision(w.waiverId, "approve")
                                    }
                                    className={BTN_PRIMARY}
                                  >
                                    Approve Waiver
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleWaiverDecision(w.waiverId, "reject")
                                    }
                                    className={BTN_DANGER}
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}

                              {w.status === "APPROVED" && isApprover && (
                                <div className="mt-2.5 border-t border-[var(--wb-border-subtle)] pt-2.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleWaiverDecision(w.waiverId, "revoke")
                                    }
                                    className={BTN_DANGER}
                                  >
                                    Revoke Active Waiver
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Inspector Action Sub-tabs */}
                  <div className="space-y-3">
                    <UnderlineTabs
                      ariaLabel="Case inspector sections"
                      activeTab={inspectorTab}
                      onChange={setInspectorTab}
                      tabs={[
                        {
                          id: "triage",
                          label: "Overview & Z3 Fix",
                          icon: <Cpu className="h-3.5 w-3.5" aria-hidden="true" />,
                        },
                        {
                          id: "remediate",
                          label: "Evidence & Close",
                          icon: <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />,
                        },
                        {
                          id: "activity",
                          label: "Activity Log",
                          count: detail?.activity.length ?? 0,
                          icon: <Activity className="h-3.5 w-3.5" aria-hidden="true" />,
                        },
                      ]}
                    />

                    {inspectorTab === "triage" && (
                      <div className="space-y-3">
                        {activeCase.status !== "REMEDIATED_CLOSED" && canMutate ? (
                          <>
                            <div className="space-y-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                              <FieldGroup
                                label="Assign Case Owner"
                                htmlFor="case-assignee-input"
                              >
                                <div className="flex gap-2">
                                  <input
                                    id="case-assignee-input"
                                    type="text"
                                    aria-label="Assignee subject"
                                    placeholder="Assignee subject (e.g. analyst-alpha)"
                                    value={assigneeInput}
                                    onChange={(e) => setAssigneeInput(e.target.value)}
                                    className={INPUT_CLS}
                                  />
                                  <button
                                    type="button"
                                    disabled={busy || !assigneeInput.trim()}
                                    onClick={() => void handleAssign()}
                                    className={BTN_SECONDARY}
                                  >
                                    Assign
                                  </button>
                                </div>
                              </FieldGroup>
                            </div>

                            <div className="space-y-2.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                              <CodeEditorField
                                id="z3-facts-json"
                                label="Current Facts JSON (for Z3 Fix)"
                                language="JSON"
                                rows={3}
                                value={factsJsonInput}
                                onChange={setFactsJsonInput}
                                statusText={factsJsonValid ? "Valid JSON" : "Invalid JSON"}
                                statusTone={factsJsonValid ? "valid" : "error"}
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] text-[var(--wb-ink-3)]">
                                  Computes minimal compliant fact delta via Z3 SMT solver
                                </span>
                                <button
                                  type="button"
                                  disabled={busy || !factsJsonValid}
                                  onClick={() => void handleZ3Remediation()}
                                  className={BTN_ACCENT_SOFT}
                                >
                                  <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Generate Z3 Minimal Fix</span>
                                </button>
                              </div>
                            </div>
                          </>
                        ) : (
                          <SectionEmpty message="Case is closed or your role has read-only triage permissions." />
                        )}

                        {activeCase.z3RemediationJson && (
                          <div className="overflow-hidden rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-bg)]">
                            <div className="border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-1.5 font-mono text-[11px] font-semibold text-[var(--wb-pass-ink)]">
                              Z3 Minimal Fix Output
                            </div>
                            <pre className="scroll-thin max-h-44 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                              {activeCase.z3RemediationJson}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}

                    {inspectorTab === "remediate" && (
                      <div className="space-y-3">
                        {activeCase.status !== "REMEDIATED_CLOSED" && canMutate ? (
                          <>
                            <div className="space-y-2.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                              <p className="text-xs font-semibold text-[var(--wb-ink)]">
                                Attach Remediation Evidence
                              </p>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <select
                                  aria-label="Evidence type"
                                  value={evidenceType}
                                  onChange={(e) => setEvidenceType(e.target.value)}
                                  className={SELECT_CLS}
                                >
                                  <option value="RE_AUDIT_PROOF">RE_AUDIT_PROOF</option>
                                  <option value="POLICY_UPDATE">POLICY_UPDATE</option>
                                  <option value="FEE_REFUND_RECEIPT">FEE_REFUND_RECEIPT</option>
                                </select>
                                <input
                                  type="text"
                                  aria-label="Evidence reference"
                                  placeholder="Evidence ref / ticket ID"
                                  value={evidenceRef}
                                  onChange={(e) => setEvidenceRef(e.target.value)}
                                  className={INPUT_CLS}
                                />
                              </div>
                              <button
                                type="button"
                                disabled={busy || !evidenceRef.trim()}
                                onClick={() => void handleAttachEvidence()}
                                className={BTN_SECONDARY}
                              >
                                Attach Evidence
                              </button>
                            </div>

                            <div className="space-y-2.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                              <p className="text-xs font-semibold text-[var(--wb-ink)]">
                                Verified Closure Sign-Off
                              </p>
                              <input
                                type="text"
                                aria-label="Verified re-audit UUID"
                                placeholder="Verified re-audit decision/audit UUID (optional if evidence attached)"
                                value={closureRefId}
                                onChange={(e) => setClosureRefId(e.target.value)}
                                className={`${INPUT_CLS} font-mono text-xs`}
                              />
                              <input
                                type="text"
                                aria-label="Closure notes"
                                placeholder="Closure sign-off notes"
                                value={closureNotes}
                                onChange={(e) => setClosureNotes(e.target.value)}
                                className={INPUT_CLS}
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleCloseCase()}
                                className={BTN_PRIMARY}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Close Verified Case</span>
                              </button>
                            </div>
                          </>
                        ) : (
                          <SectionEmpty message="Case is already closed or read-only for your account." />
                        )}
                      </div>
                    )}

                    {inspectorTab === "activity" && (
                      <div className="space-y-2">
                        {detail && detail.activity.length > 0 ? (
                          <div className="divide-y divide-[var(--wb-border-subtle)] rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)]">
                            {detail.activity.map((ev) => (
                              <div key={ev.activityId} className="px-3 py-2 text-xs">
                                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                                  <span className="font-semibold text-[var(--wb-ink)]">
                                    {ev.eventType}
                                  </span>
                                  <span className="text-[var(--wb-ink-2)]">
                                    {ev.actorSubject} · {ev.createdAt.slice(0, 19).replace("T", " ")}
                                  </span>
                                </div>
                                <p className="mt-1 break-all font-mono text-[11px] text-[var(--wb-ink-3)]">
                                  {ev.detailsJson}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <SectionEmpty message="No WORM activity events recorded for this case yet." />
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </WorkbenchPane>
          }
        />
      )}

      {/* Slide-Over Drawer for Requesting Dual-Control Waiver */}
      <SlideOverDrawer
        open={waiverDrawerOpen && Boolean(activeCase)}
        onClose={() => setWaiverDrawerOpen(false)}
        title="Request Dual-Control Waiver"
        subtitle={
          activeCase
            ? `${activeCase.ruleId} · Time-bounded max 90 days (requires independent approver)`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setWaiverDrawerOpen(false)}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                busy ||
                justification.trim().length < 10 ||
                compensatingControl.trim().length < 10
              }
              onClick={() => void handleRequestWaiver()}
              className={BTN_PRIMARY}
            >
              Request Dual-Control Waiver
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-xs text-[var(--wb-warn-ink)]">
            Dual-control 4-eyes enforcement: the requester cannot approve their own waiver.
            Waivers automatically expire at TTL.
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FieldGroup label="Scope Key" htmlFor="waiver-scope-key">
              <input
                id="waiver-scope-key"
                type="text"
                value={scopeKey}
                onChange={(e) => setScopeKey(e.target.value)}
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>
            <FieldGroup label="TTL (Days ≤ 90)" htmlFor="waiver-ttl-days">
              <input
                id="waiver-ttl-days"
                type="number"
                min={1}
                max={90}
                value={ttlDays}
                onChange={(e) =>
                  setTtlDays(Math.min(90, Math.max(1, Number(e.target.value) || 30)))
                }
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>
          </div>

          <FieldGroup
            label="Business Justification"
            htmlFor="waiver-justification"
            hint="Minimum 10 characters required for audit log."
          >
            <textarea
              id="waiver-justification"
              rows={3}
              placeholder="Document exceptional business justification"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </FieldGroup>

          <FieldGroup
            label="Compensating Control"
            htmlFor="waiver-control"
            hint="Minimum 10 characters describing mitigating controls during waiver period."
          >
            <textarea
              id="waiver-control"
              rows={3}
              placeholder="Manual senior sign-off + fee refund cap"
              value={compensatingControl}
              onChange={(e) => setCompensatingControl(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </FieldGroup>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
