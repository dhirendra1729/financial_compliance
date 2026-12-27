import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ExternalLink,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  ApiHttpError,
  complianceApi,
  type DecisionEvaluateRequest,
  type DecisionEvaluateResponse,
  type TraceNodeDto,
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
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

export interface DecisionGateViewProps {
  onError: (msg: string) => void;
  onDataChanged?: () => Promise<void> | void;
  onOpenCase?: (caseId: string) => void;
  onOpenChain?: (chainId: string) => void;
}

const MUTATION_ROLES = ["ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"];

const COMPANY_TYPES = ["RBI_NBFC", "STATE_LENDER", "SCHEDULED_BANK"] as const;

interface FactPreset {
  id: string;
  label: string;
  facts: Record<string, unknown>;
}

const FACT_PRESETS: FactPreset[] = [
  {
    id: "rbi-kfs-pass",
    label: "RBI KFS Pass",
    facts: {
      stated_apr_pct: 17.5,
      sanctioned_amount: 100000,
      tenure_months: 12,
      cooling_off_days: 5,
      recovery_agent_panel_disclosed: true,
    },
  },
  {
    id: "apr-overcharge-block",
    label: "APR Overcharge Block",
    facts: {
      stated_apr_pct: 28.5,
      sanctioned_amount: 100000,
      tenure_months: 12,
      cooling_off_days: 5,
      recovery_agent_panel_disclosed: true,
    },
  },
  {
    id: "missing-facts-hold",
    label: "Missing Facts Hold",
    facts: {
      stated_apr_pct: 16.0,
    },
  },
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `gate-${crypto.randomUUID()}`;
  }
  return `gate-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function TraceNodeTree({ node, depth = 0 }: { node: TraceNodeDto; depth?: number }) {
  if (depth > 10) {
    return (
      <p className="font-mono text-[11px] text-slate-500">
        Max trace depth reached at node {node.nodeId}
      </p>
    );
  }
  return (
    <div
      className={`rounded-lg border border-slate-200 bg-white p-2.5 text-xs ${
        depth > 0 ? "mt-2 ml-3 border-l-2 border-l-blue-200" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <span className="font-bold text-slate-900">{node.op}</span>
          <span className="text-slate-400">#{node.nodeId}</span>
        </div>
        <VerdictPill status={node.verdict} />
      </div>
      {node.detail && (
        <p className="mt-1.5 leading-relaxed text-slate-700">{node.detail}</p>
      )}
      {node.quotedSourceText && (
        <blockquote className="mt-1.5 border-l-2 border-slate-300 pl-2.5 text-[11px] italic text-slate-600">
          {node.quotedSourceText}
        </blockquote>
      )}
      {node.missingFields && node.missingFields.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <span className="text-[11px] font-bold text-amber-800">Missing:</span>
          {node.missingFields.map((field) => (
            <span
              key={field}
              className="rounded-md bg-[#FFFBEB] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#92400E] ring-1 ring-[#FDE68A]"
            >
              {field}
            </span>
          ))}
        </div>
      )}
      {node.observedValues && Object.keys(node.observedValues).length > 0 && (
        <div className="mt-1.5 rounded-md bg-slate-50 px-2 py-1.5 font-mono text-[10px] text-slate-700">
          {Object.entries(node.observedValues).map(([k, v]) => (
            <span key={k} className="mr-3 inline-block">
              <span className="font-bold text-slate-900">{k}</span>={JSON.stringify(v)}
            </span>
          ))}
        </div>
      )}
      {node.children && node.children.length > 0 && (
        <div className="mt-1">
          {node.children.map((child, idx) => (
            <TraceNodeTree
              key={`${child.nodeId}-${idx}`}
              node={child}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function DecisionGateView({
  onError,
  onDataChanged,
  onOpenCase,
  onOpenChain,
}: DecisionGateViewProps) {
  const { session } = useAuth();
  const userRoles = session?.roles ?? [];
  const canMutate = userRoles.some((r) => MUTATION_ROLES.includes(r.toUpperCase()));

  // Core decision form state
  const [companyId, setCompanyId] = useState("NBFC-GATE-DEMO");
  const [companyType, setCompanyType] = useState<(typeof COMPANY_TYPES)[number]>("RBI_NBFC");
  const [targetState, setTargetState] = useState("MH");
  const [operatingStates, setOperatingStates] = useState("MH");
  const [asOfDate, setAsOfDate] = useState(todayIso);
  const [holdOnIndeterminate, setHoldOnIndeterminate] = useState(true);
  const [idempotencyKey, setIdempotencyKey] = useState("");

  // Optional context fields
  const [countryCode, setCountryCode] = useState("IN");
  const [subdivisionCode, setSubdivisionCode] = useState("");
  const [regulatorCode, setRegulatorCode] = useState("");
  const [entityTier, setEntityTier] = useState("");
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [sponsorOrgId, setSponsorOrgId] = useState("");
  const [customerPseudonymToken, setCustomerPseudonymToken] = useState("");
  const [chainIdInput, setChainIdInput] = useState("");

  // Facts JSON editor
  const [factsJson, setFactsJson] = useState(() =>
    JSON.stringify(FACT_PRESETS[0].facts, null, 2)
  );
  const [factsValidationError, setFactsValidationError] = useState<string | null>(null);

  // Lookup state
  const [lookupKey, setLookupKey] = useState("");
  const [lookupNotFound, setLookupNotFound] = useState<string | null>(null);
  const [lookupSuccessNote, setLookupSuccessNote] = useState<string | null>(null);

  // Request & result state
  const [evaluating, setEvaluating] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [decision, setDecision] = useState<DecisionEvaluateResponse | null>(null);

  const factsValidation = useMemo<{
    parsed: Record<string, unknown> | null;
    error: string | null;
  }>(() => {
    try {
      const parsed: unknown = JSON.parse(factsJson);
      if (!isPlainRecord(parsed)) {
        return { parsed: null, error: "Facts payload must be a JSON object (e.g. {\"stated_apr_pct\": 17.5})." };
      }
      return { parsed, error: null };
    } catch (err) {
      return {
        parsed: null,
        error: err instanceof Error ? `Invalid JSON: ${err.message}` : "Invalid JSON syntax.",
      };
    }
  }, [factsJson]);

  function applyPreset(preset: FactPreset) {
    setFactsJson(JSON.stringify(preset.facts, null, 2));
    setFactsValidationError(null);
  }

  function handleGenerateKey() {
    setIdempotencyKey(generateIdempotencyKey());
  }

  async function handleEvaluate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canMutate) return;

    if (!factsValidation.parsed) {
      setFactsValidationError(factsValidation.error ?? "Facts must be a valid JSON object.");
      return;
    }
    setFactsValidationError(null);
    setLookupNotFound(null);
    setLookupSuccessNote(null);

    const states = operatingStates
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: DecisionEvaluateRequest = {
      companyId: companyId.trim() || undefined,
      companyType,
      targetState: targetState.trim() || undefined,
      operatingStates: states.length > 0 ? states : undefined,
      asOfDate: asOfDate.trim() || null,
      holdOnIndeterminate,
      countryCode: countryCode.trim() || null,
      subdivisionCode: subdivisionCode.trim() || null,
      regulatorCode: regulatorCode.trim() || null,
      entityTier: entityTier.trim() || null,
      currencyCode: currencyCode.trim() || null,
      sponsorOrgId: sponsorOrgId.trim() || null,
      customerPseudonymToken: customerPseudonymToken.trim() || null,
      chainId: chainIdInput.trim() || null,
      facts: factsValidation.parsed,
    };

    const trimmedKey = idempotencyKey.trim() || undefined;
    setEvaluating(true);
    try {
      const res = await complianceApi.evaluateDecision(payload, trimmedKey);
      setDecision(res);
      if (res.idempotencyKey) {
        setLookupKey(res.idempotencyKey);
      }
      if (onDataChanged) {
        await onDataChanged();
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setEvaluating(false);
    }
  }

  async function handleLookup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const key = lookupKey.trim();
    if (!key) return;

    setLookupNotFound(null);
    setLookupSuccessNote(null);
    setLookingUp(true);
    try {
      const res = await complianceApi.lookupDecisionByIdempotencyKey(key);
      setDecision({ ...res, replayed: true });
      setLookupSuccessNote(`Loaded stored receipt for ${res.decisionId}.`);
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 404) {
        setLookupNotFound(`Not found: no stored decision receipt exists for idempotency key "${key}".`);
      } else {
        onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLookingUp(false);
    }
  }

  const hasCrossModuleLinks =
    decision !== null &&
    (decision.waivedRuleIds.length > 0 ||
      decision.activeWaiverIds.length > 0 ||
      decision.openedCaseIds.length > 0 ||
      Boolean(decision.chainId));

  return (
    <WorkspaceSplit
      ratio="6/6"
      primary={
        <>
          <SurfaceCard
            title="Evaluate Pre-Disbursal Decision"
            highlightWord="Decision"
            titleIcon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
            subtitle="Run active compliance rules synchronously with optional idempotency protection and waiver awareness."
          >
            {!canMutate && (
              <div
                role="note"
                className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
              >
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Read-only role ({session?.primaryRole ?? "UNAUTHENTICATED"}). Evaluating new
                  decisions requires ANALYST, COMPLIANCE_OFFICER, APPROVER, or ADMIN. Receipt
                  lookups remain available below.
                </span>
              </div>
            )}

            <form onSubmit={(e) => void handleEvaluate(e)} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup label="Company ID" htmlFor="dg-company-id">
                  <input
                    id="dg-company-id"
                    type="text"
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    placeholder="NBFC-GATE-DEMO"
                    className={INPUT_CLS}
                  />
                </FieldGroup>
                <FieldGroup label="Company Type" htmlFor="dg-company-type">
                  <select
                    id="dg-company-type"
                    value={companyType}
                    onChange={(e) =>
                      setCompanyType(e.target.value as (typeof COMPANY_TYPES)[number])
                    }
                    className={INPUT_CLS}
                  >
                    {COMPANY_TYPES.map((ct) => (
                      <option key={ct} value={ct}>
                        {ct}
                      </option>
                    ))}
                  </select>
                </FieldGroup>
                <FieldGroup label="Target State" htmlFor="dg-target-state">
                  <input
                    id="dg-target-state"
                    type="text"
                    value={targetState}
                    onChange={(e) => setTargetState(e.target.value)}
                    placeholder="MH"
                    className={INPUT_CLS}
                  />
                </FieldGroup>
                <FieldGroup
                  label="Operating States"
                  htmlFor="dg-operating-states"
                  hint="Comma-separated state codes (e.g. MH, KA)"
                >
                  <input
                    id="dg-operating-states"
                    type="text"
                    value={operatingStates}
                    onChange={(e) => setOperatingStates(e.target.value)}
                    placeholder="MH"
                    className={INPUT_CLS}
                  />
                </FieldGroup>
                <FieldGroup label="As-Of Date" htmlFor="dg-as-of-date">
                  <input
                    id="dg-as-of-date"
                    type="date"
                    value={asOfDate}
                    onChange={(e) => setAsOfDate(e.target.value)}
                    className={INPUT_CLS}
                  />
                </FieldGroup>
                <div className="flex items-center pt-5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={holdOnIndeterminate}
                      onChange={(e) => setHoldOnIndeterminate(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500"
                    />
                    <span>Hold on indeterminate verdict</span>
                  </label>
                </div>
              </div>

              <FieldGroup
                label="Idempotency-Key (Optional)"
                htmlFor="dg-idempotency-key"
                hint="Repeated submissions with the same key return the stored decision receipt."
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="dg-idempotency-key"
                    type="text"
                    value={idempotencyKey}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    placeholder="gate-..."
                    className={`${INPUT_CLS} min-w-0 flex-1 font-mono text-xs`}
                  />
                  <button
                    type="button"
                    onClick={handleGenerateKey}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Generate Key</span>
                  </button>
                </div>
              </FieldGroup>

              <TraceDisclosure label="Optional Context & Routing Fields">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FieldGroup label="Country Code" htmlFor="dg-country-code">
                    <input
                      id="dg-country-code"
                      type="text"
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      placeholder="IN"
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Subdivision Code" htmlFor="dg-subdivision-code">
                    <input
                      id="dg-subdivision-code"
                      type="text"
                      value={subdivisionCode}
                      onChange={(e) => setSubdivisionCode(e.target.value)}
                      placeholder="IN-MH"
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Regulator Code" htmlFor="dg-regulator-code">
                    <input
                      id="dg-regulator-code"
                      type="text"
                      value={regulatorCode}
                      onChange={(e) => setRegulatorCode(e.target.value)}
                      placeholder="RBI"
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Entity Tier" htmlFor="dg-entity-tier">
                    <input
                      id="dg-entity-tier"
                      type="text"
                      value={entityTier}
                      onChange={(e) => setEntityTier(e.target.value)}
                      placeholder="MIDDLE_LAYER"
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Currency Code" htmlFor="dg-currency-code">
                    <input
                      id="dg-currency-code"
                      type="text"
                      value={currencyCode}
                      onChange={(e) => setCurrencyCode(e.target.value)}
                      placeholder="INR"
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup label="Sponsor Org ID" htmlFor="dg-sponsor-org-id">
                    <input
                      id="dg-sponsor-org-id"
                      type="text"
                      value={sponsorOrgId}
                      onChange={(e) => setSponsorOrgId(e.target.value)}
                      placeholder="Optional"
                      className={INPUT_CLS}
                    />
                  </FieldGroup>
                  <FieldGroup
                    label="Customer Pseudonym Token"
                    htmlFor="dg-customer-token"
                  >
                    <input
                      id="dg-customer-token"
                      type="text"
                      value={customerPseudonymToken}
                      onChange={(e) => setCustomerPseudonymToken(e.target.value)}
                      placeholder="tok_..."
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>
                  <FieldGroup label="Audit Chain ID" htmlFor="dg-chain-id">
                    <input
                      id="dg-chain-id"
                      type="text"
                      value={chainIdInput}
                      onChange={(e) => setChainIdInput(e.target.value)}
                      placeholder="Optional custom chain"
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>
                </div>
              </TraceDisclosure>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="dg-facts-json" className="text-xs font-bold text-slate-700">
                    Facts Payload (JSON)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {FACT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className="signal-transition cursor-pointer rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="dg-facts-json"
                  rows={7}
                  value={factsJson}
                  onChange={(e) => {
                    setFactsJson(e.target.value);
                    setFactsValidationError(null);
                  }}
                  spellCheck={false}
                  className={`${INPUT_CLS} font-mono text-xs leading-relaxed`}
                />
                {(factsValidationError || factsValidation.error) && (
                  <p role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-[#991B1B]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{factsValidationError ?? factsValidation.error}</span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={!canMutate || evaluating}
                  className={DARK_PILL_BTN_CLS}
                >
                  {evaluating ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{evaluating ? "Evaluating…" : "Evaluate Disbursal"}</span>
                </button>
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard
            title="Idempotency Receipt Lookup"
            highlightWord="Receipt"
            titleIcon={<Search className="h-4 w-4" aria-hidden="true" />}
            subtitle="Fetch a previously recorded pre-disbursal decision by its idempotency key."
          >
            <form onSubmit={(e) => void handleLookup(e)} className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="dg-lookup-key"
                  type="text"
                  aria-label="Idempotency key to look up"
                  value={lookupKey}
                  onChange={(e) => {
                    setLookupKey(e.target.value);
                    setLookupNotFound(null);
                    setLookupSuccessNote(null);
                  }}
                  placeholder="Enter idempotency key (e.g. gate-...)"
                  className={`${INPUT_CLS} min-w-0 flex-1 font-mono text-xs`}
                />
                <button
                  type="submit"
                  disabled={lookingUp || !lookupKey.trim()}
                  className={MOSS_PILL_BTN_CLS}
                >
                  {lookingUp ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{lookingUp ? "Looking up…" : "Lookup Receipt"}</span>
                </button>
              </div>
              {lookupNotFound && (
                <div
                  role="status"
                  className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
                >
                  {lookupNotFound}
                </div>
              )}
              {lookupSuccessNote && (
                <div
                  role="status"
                  className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-medium text-[#065F46]"
                >
                  {lookupSuccessNote}
                </div>
              )}
            </form>
          </SurfaceCard>
        </>
      }
      secondary={
        <>
          <SurfaceCard
            title="Decision Verdict"
            highlightWord="Verdict"
            subtitle="Deterministic outcome, latency, replay indicator, and audit identifiers."
            actions={
              decision ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <VerdictPill status={decision.overallVerdict} />
                  {decision.replayed && (
                    <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-[#1D4ED8] ring-1 ring-blue-200">
                      Replayed
                    </span>
                  )}
                </div>
              ) : undefined
            }
          >
            {!decision ? (
              <SectionEmpty message="Submit a pre-disbursal evaluation or look up an idempotency receipt to inspect its verdict, waiver links, and rule-by-rule trace." />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <StatTile
                    label="Latency"
                    value={`${decision.latencyMs} ms`}
                    hint={decision.replayed ? "Served from receipt store" : "Live rule evaluation"}
                  />
                  <StatTile
                    label="Rules Evaluated"
                    value={decision.rulesEvaluated}
                    hint={`As of ${decision.asOfDate}`}
                  />
                  <StatTile
                    label="Cases Opened"
                    value={decision.openedCaseIds.length}
                    hint={
                      decision.waivedRuleIds.length > 0
                        ? `${decision.waivedRuleIds.length} waived rule(s)`
                        : "No active waivers applied"
                    }
                  />
                </div>

                <dl className="ft-well grid grid-cols-1 gap-2.5 rounded-xl p-4 text-xs sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Decision ID
                    </dt>
                    <dd className="mt-0.5 truncate font-mono font-semibold text-slate-900" title={decision.decisionId}>
                      {decision.decisionId}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Audit Event ID
                    </dt>
                    <dd
                      className="mt-0.5 truncate font-mono font-semibold text-slate-900"
                      title={decision.auditEventId ?? undefined}
                    >
                      {decision.auditEventId ?? "—"}
                    </dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Idempotency Key
                    </dt>
                    <dd
                      className="mt-0.5 truncate font-mono font-semibold text-slate-900"
                      title={decision.idempotencyKey}
                    >
                      {decision.idempotencyKey || "—"}
                    </dd>
                  </div>
                </dl>

                {hasCrossModuleLinks && (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Cross-Module Links
                    </p>

                    {decision.waivedRuleIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-700">Waived Rules:</span>
                        {decision.waivedRuleIds.map((ruleId) => (
                          <span
                            key={ruleId}
                            className="rounded-full bg-[#FFFBEB] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#92400E] ring-1 ring-[#FDE68A]"
                          >
                            {ruleId}
                          </span>
                        ))}
                      </div>
                    )}

                    {decision.activeWaiverIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-700">Active Waivers:</span>
                        {decision.activeWaiverIds.map((waiverId) => (
                          <span
                            key={waiverId}
                            className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-700 ring-1 ring-slate-200"
                          >
                            {waiverId}
                          </span>
                        ))}
                      </div>
                    )}

                    {decision.openedCaseIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-700">Opened Cases:</span>
                        {decision.openedCaseIds.map((caseId) => (
                          <button
                            key={caseId}
                            type="button"
                            title="Open case in Exceptions & Waivers"
                            aria-label={`Open case ${caseId} in Exceptions & Waivers`}
                            onClick={() => onOpenCase?.(caseId)}
                            className={SOFT_PILL_BTN_CLS}
                          >
                            <span className="font-mono">{caseId}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}

                    {decision.chainId && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenChain?.(decision.chainId)}
                          className={MOSS_PILL_BTN_CLS}
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{`Inspect & Export Proof (${decision.chainId})`}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard
            title="Per-Rule Evaluation Trace"
            highlightWord="Trace"
            subtitle={
              decision
                ? `${decision.results.length} rule evaluation record(s) returned.`
                : "Rule applicability, citation, verdict, and expandable TraceNodeDto trees."
            }
          >
            {!decision || decision.results.length === 0 ? (
              <SectionEmpty message="No rule evaluation traces to display yet." />
            ) : (
              <div className="space-y-3">
                {decision.results.map((result, idx) => (
                  <article
                    key={`${result.ruleVersionId}-${idx}`}
                    className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {result.ruleId}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                            v{result.versionNum}
                          </span>
                          <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10px] font-bold text-[#1D4ED8]">
                            {result.jurisdiction}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium text-slate-600">
                          {result.citationRef}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <VerdictPill status={result.applicability.status} />
                        {result.trace ? (
                          <VerdictPill status={result.trace.verdict} />
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-500 ring-1 ring-slate-200">
                            No trace
                          </span>
                        )}
                      </div>
                    </div>

                    <TraceDisclosure
                      label="Inspect TraceNode Details & JSON"
                      badge={result.trace?.verdict ?? result.applicability.status}
                      badgeTone={
                        result.trace?.verdict?.toUpperCase() === "PASS"
                          ? "pass"
                          : result.trace?.verdict?.toUpperCase() === "FAIL"
                          ? "fail"
                          : "slate"
                      }
                    >
                      <div className="space-y-3">
                        {result.applicability.trace && (
                          <div>
                            <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                              Applicability Trace
                            </p>
                            <TraceNodeTree node={result.applicability.trace} />
                          </div>
                        )}
                        {result.trace && (
                          <div>
                            <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                              Rule Evaluation Trace
                            </p>
                            <TraceNodeTree node={result.trace} />
                          </div>
                        )}
                        <div>
                          <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Raw Trace JSON
                          </p>
                          <pre className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800">
                            {formatJson({
                              applicability: result.applicability,
                              trace: result.trace,
                            })}
                          </pre>
                        </div>
                      </div>
                    </TraceDisclosure>
                  </article>
                ))}
              </div>
            )}
          </SurfaceCard>
        </>
      }
    />
  );
}
