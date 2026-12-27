import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  Lock,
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

interface CasesWaiversViewProps {
  onError: (msg: string) => void;
  onDataChanged: () => Promise<void> | void;
  initialCaseId?: string | null;
  onClearInitialCase?: () => void;
}

function formatSlaCountdown(slaDueAt: string, status: string): { text: string; breached: boolean } {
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

export function CasesWaiversView({
  onError,
  onDataChanged,
  initialCaseId = null,
  onClearInitialCase,
}: CasesWaiversViewProps) {
  const { session } = useAuth();
  const [subView, setSubView] = useState<"cases" | "waivers">("cases");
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

  // Waiver request inputs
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Exceptions and waivers sub-views"
          className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-1 text-xs font-bold"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === "cases"}
            onClick={() => setSubView("cases")}
            className={`cursor-pointer rounded-full px-4 py-1.5 transition ${
              subView === "cases"
                ? "bg-white text-[#1D4ED8] shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Exception Cases ({cases.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "waivers"}
            onClick={() => setSubView("waivers")}
            className={`cursor-pointer rounded-full px-4 py-1.5 transition ${
              subView === "waivers"
                ? "bg-white text-[#1D4ED8] shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            All Waivers Register ({allWaivers.length})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile label="Open Cases" value={openCount} hint="Unresolved FAIL, INDETERMINATE & IPI cases" />
        <StatTile label="Critical Active" value={criticalCount} hint="4-hour SLA & non-waivable stops" />
        <StatTile label="Waived Active" value={waivedCount} hint="Time-bounded dual-approved waivers" />
      </div>

      {subView === "waivers" ? (
        <SurfaceCard
          title="All Waivers Register"
          highlightWord="Waivers Register"
          titleIcon={<Clock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
          subtitle="Cross-case register of dual-control waiver requests, expirations, and revocations."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {canMutate && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSweepExpired()}
                  className={SOFT_PILL_BTN_CLS}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sweep Expired</span>
                </button>
              )}
              <button
                type="button"
                disabled={loadingWaivers}
                onClick={() => void loadAllWaivers()}
                className={SOFT_PILL_BTN_CLS}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingWaivers ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          }
        >
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FieldGroup label="Waiver Status" htmlFor="waiver-status-filter">
              <select
                id="waiver-status-filter"
                value={waiverStatusFilter}
                onChange={(e) => setWaiverStatusFilter(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="APPROVED">APPROVED</option>
                <option value="REJECTED">REJECTED</option>
                <option value="EXPIRED">EXPIRED</option>
                <option value="REVOKED">REVOKED</option>
              </select>
            </FieldGroup>
            {isApprover && (
              <div className="sm:col-span-2">
                <FieldGroup label="Review Note (applied on inline decisions)" htmlFor="waiver-register-note">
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
          </div>

          {loadingWaivers ? (
            <TableSkeleton rows={4} />
          ) : allWaivers.length === 0 ? (
            <SectionEmpty message="No waivers found for the selected status filter." />
          ) : (
            <div className="ft-table-wrap scroll-thin rounded-xl">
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
                          <span className="block font-mono text-xs font-bold text-slate-900">
                            {w.ruleId}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            Scope: {w.scopeKey}
                          </span>
                        </td>
                        <td>
                          <VerdictPill status={w.status} />
                        </td>
                        <td className="text-xs text-slate-700">
                          <span className="block font-mono">{w.requestedBy}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {w.approverSubject ? `Approver: ${w.approverSubject}` : "Awaiting approver"}
                          </span>
                        </td>
                        <td className="font-mono text-xs font-semibold text-slate-700">
                          {w.expiresAt.slice(0, 10)}
                        </td>
                        <td className="max-w-[240px] text-xs text-slate-600">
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
                                  className={DARK_PILL_BTN_CLS}
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleWaiverDecision(w.waiverId, "reject")}
                                  className={SOFT_PILL_BTN_CLS}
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
                                className={SOFT_PILL_BTN_CLS}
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
                              className={MOSS_PILL_BTN_CLS}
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
        </SurfaceCard>
      ) : (
        <WorkspaceSplit
          ratio="7/5"
        primary={
          <SurfaceCard
            title="Exception Case Queue"
            highlightWord="Exception"
            titleIcon={<ShieldAlert className="h-4 w-4" />}
            subtitle="Auto-opened from Pre-Disbursal Gate, Document Audits, and Portfolio Batches."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {canMutate && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSweepExpired()}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sweep Expired Waivers</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadCases()}
                  className={SOFT_PILL_BTN_CLS}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>Refresh</span>
                </button>
              </div>
            }
          >
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FieldGroup label="Status Filter" htmlFor="case-status-filter">
                <select
                  id="case-status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="">All Statuses</option>
                  <option value="OPEN">OPEN</option>
                  <option value="IN_TRIAGE">IN_TRIAGE</option>
                  <option value="WAIVER_PENDING">WAIVER_PENDING</option>
                  <option value="WAIVED_ACTIVE">WAIVED_ACTIVE</option>
                  <option value="VERIFICATION_PENDING">VERIFICATION_PENDING</option>
                  <option value="REMEDIATED_CLOSED">REMEDIATED_CLOSED</option>
                </select>
              </FieldGroup>
              <FieldGroup label="Severity Filter" htmlFor="case-severity-filter">
                <select
                  id="case-severity-filter"
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="">All Severities</option>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </select>
              </FieldGroup>
              <div className="flex items-end pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={slaBreachedOnly}
                    onChange={(e) => setSlaBreachedOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#1D4ED8]"
                  />
                  <span>SLA Breached Only</span>
                </label>
              </div>
            </div>

            {loading ? (
              <TableSkeleton rows={4} />
            ) : cases.length === 0 ? (
              <SectionEmpty message="No exception cases match your filters. All evaluated rules are passing or filtered out." />
            ) : (
              <div className="space-y-2.5">
                {cases.map((item) => {
                  const sla = formatSlaCountdown(item.slaDueAt, item.status);
                  const isSelected = item.caseId === selectedCaseId;
                  return (
                    <button
                      key={item.caseId}
                      type="button"
                      onClick={() => setSelectedCaseId(item.caseId)}
                      className={`w-full cursor-pointer rounded-xl border p-3.5 text-left transition ${
                        isSelected
                          ? "border-[#1D4ED8] bg-[#EFF6FF]/60 ring-1 ring-[#1D4ED8]"
                          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {item.ruleId}
                          </span>
                          <VerdictPill status={item.severity} />
                          <VerdictPill status={item.status} />
                          {!item.waivable && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 font-mono text-[10px] font-extrabold text-red-900">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              NON-WAIVABLE
                            </span>
                          )}
                        </div>
                        <span
                          className={`font-mono text-[11px] font-bold ${
                            sla.breached ? "text-[#991B1B]" : "text-slate-600"
                          }`}
                        >
                          {sla.text}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-slate-600">
                        {item.summaryText ?? `${item.originType} · ${item.verdictOutcome}`}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                        <span>Origin: {item.originType}</span>
                        <span>Count: {item.occurrenceCount}x</span>
                        {item.assigneeSubject && <span>Owner: {item.assigneeSubject}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </SurfaceCard>
        }
        secondary={
          <SurfaceCard
            title="Case Remediation & Waivers"
            highlightWord="Waivers"
            titleIcon={<Wrench className="h-4 w-4" />}
            subtitle="Inspect details, generate Z3 fixes, manage dual-control waivers, and verify closure."
          >
            {!activeCase ? (
              <SectionEmpty message="Select an exception case from the queue to triage, request a waiver, or close." />
            ) : (
              <div className="space-y-4">
                <div className="ft-well rounded-xl p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold text-slate-900">{activeCase.ruleId}</span>
                    <VerdictPill status={activeCase.status} />
                  </div>
                  <p className="mt-1 text-slate-600">{activeCase.summaryText}</p>
                  <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                    Case ID: {activeCase.caseId} · Occurrences: {activeCase.occurrenceCount}
                  </p>
                </div>

                {activeCase.status !== "REMEDIATED_CLOSED" && canMutate && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
                    <p className="text-xs font-bold text-slate-800">Triage & Z3 Minimal Fix</p>
                    <div className="flex gap-2">
                      <input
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
                        className={SOFT_PILL_BTN_CLS}
                      >
                        Assign
                      </button>
                    </div>
                    <FieldGroup label="Current Facts JSON (for Z3 Fix)" htmlFor="z3-facts-json">
                      <input
                        id="z3-facts-json"
                        type="text"
                        value={factsJsonInput}
                        onChange={(e) => setFactsJsonInput(e.target.value)}
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleZ3Remediation()}
                      className={MOSS_PILL_BTN_CLS}
                    >
                      <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Generate Z3 Minimal Fix</span>
                    </button>
                    {activeCase.z3RemediationJson && (
                      <pre className="max-h-36 overflow-auto rounded-lg bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-200">
                        {activeCase.z3RemediationJson}
                      </pre>
                    )}
                  </div>
                )}

                {/* Dual-Control Waiver Workflow */}
                <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
                  <p className="text-xs font-bold text-slate-800">Dual-Control Waivers (Max 90 Days)</p>
                  {!activeCase.waivable ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs font-semibold text-[#991B1B]"
                    >
                      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        Non-waivable hard stop: IPI alerts and statutory non-waivable rules cannot receive waivers.
                      </span>
                    </div>
                  ) : (
                    activeCase.status !== "REMEDIATED_CLOSED" &&
                    canMutate && (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-2 gap-2">
                          <FieldGroup label="Scope Key" htmlFor="waiver-scope-key">
                            <input
                              id="waiver-scope-key"
                              type="text"
                              value={scopeKey}
                              onChange={(e) => setScopeKey(e.target.value)}
                              className={INPUT_CLS}
                            />
                          </FieldGroup>
                          <FieldGroup label="TTL (Days <= 90)" htmlFor="waiver-ttl-days">
                            <input
                              id="waiver-ttl-days"
                              type="number"
                              min={1}
                              max={90}
                              value={ttlDays}
                              onChange={(e) => setTtlDays(Math.min(90, Math.max(1, Number(e.target.value) || 30)))}
                              className={INPUT_CLS}
                            />
                          </FieldGroup>
                        </div>
                        <FieldGroup label="Justification (min 10 chars)" htmlFor="waiver-justification">
                          <input
                            id="waiver-justification"
                            type="text"
                            placeholder="Document exceptional business justification"
                            value={justification}
                            onChange={(e) => setJustification(e.target.value)}
                            className={INPUT_CLS}
                          />
                        </FieldGroup>
                        <FieldGroup label="Compensating Control (min 10 chars)" htmlFor="waiver-control">
                          <input
                            id="waiver-control"
                            type="text"
                            placeholder="Manual senior sign-off + fee refund cap"
                            value={compensatingControl}
                            onChange={(e) => setCompensatingControl(e.target.value)}
                            className={INPUT_CLS}
                          />
                        </FieldGroup>
                        <button
                          type="button"
                          disabled={busy || justification.trim().length < 10 || compensatingControl.trim().length < 10}
                          onClick={() => void handleRequestWaiver()}
                          className={DARK_PILL_BTN_CLS}
                        >
                          Request Dual-Control Waiver
                        </button>
                      </div>
                    )
                  )}

                  {detail && detail.waivers.length > 0 && (
                    <div className="space-y-2 pt-2">
                      {detail.waivers.map((w) => {
                        const selfRequested = session?.subject?.toLowerCase() === w.requestedBy.toLowerCase();
                        return (
                          <div key={w.waiverId} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <VerdictPill status={w.status} />
                              <span className="font-mono text-[10px] text-slate-500">
                                Scope: {w.scopeKey} · Expires {w.expiresAt.slice(0, 10)}
                              </span>
                            </div>
                            <p className="mt-1 font-medium text-slate-700">{w.justification}</p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              Control: {w.compensatingControl} · Requested by {w.requestedBy}
                            </p>
                            {w.status === "PENDING" && isApprover && (
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  aria-label="Waiver review notes"
                                  value={waiverActionNote}
                                  onChange={(e) => setWaiverActionNote(e.target.value)}
                                  className={`${INPUT_CLS} max-w-[200px] py-1 text-xs`}
                                />
                                <button
                                  type="button"
                                  disabled={busy || selfRequested}
                                  title={selfRequested ? "4-eyes violation: requester cannot approve own waiver" : ""}
                                  onClick={() => void handleWaiverDecision(w.waiverId, "approve")}
                                  className={DARK_PILL_BTN_CLS}
                                >
                                  Approve Waiver
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleWaiverDecision(w.waiverId, "reject")}
                                  className={SOFT_PILL_BTN_CLS}
                                >
                                  Reject
                                </button>
                              </div>
                            )}
                            {w.status === "APPROVED" && isApprover && (
                              <div className="mt-2">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleWaiverDecision(w.waiverId, "revoke")}
                                  className={SOFT_PILL_BTN_CLS}
                                >
                                  Revoke Active Waiver
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Evidence & Verified Closure */}
                {activeCase.status !== "REMEDIATED_CLOSED" && canMutate && (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
                    <p className="text-xs font-bold text-slate-800">Verified Remediation & Closure</p>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Evidence type"
                        value={evidenceType}
                        onChange={(e) => setEvidenceType(e.target.value)}
                        className={INPUT_CLS}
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
                      className={SOFT_PILL_BTN_CLS}
                    >
                      Attach Evidence
                    </button>

                    <div className="grid grid-cols-1 gap-2 pt-2">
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
                        className={DARK_PILL_BTN_CLS}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Close Verified Case</span>
                      </button>
                    </div>
                  </div>
                )}

                {detail && detail.activity.length > 0 && (
                  <TraceDisclosure
                    label="WORM Case Activity Timeline"
                    badge={`${detail.activity.length} events`}
                  >
                    <div className="space-y-2 text-xs">
                      {detail.activity.map((ev) => (
                        <div key={ev.activityId} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                          <div className="flex items-center justify-between font-mono text-[11px] font-bold text-slate-800">
                            <span>{ev.eventType}</span>
                            <span className="text-slate-500">{ev.actorSubject}</span>
                          </div>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-500">{ev.detailsJson}</p>
                        </div>
                      ))}
                    </div>
                  </TraceDisclosure>
                )}
              </div>
            )}
          </SurfaceCard>
        }
      />
      )}
    </div>
  );
}

