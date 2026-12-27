import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ExternalLink,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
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
  TraceDisclosure,
  UnderlineTabs,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
} from "./ui";

export interface DecisionGateViewProps {
  onError: (msg: string) => void;
  onDataChanged?: () => Promise<void> | void;
  onOpenCase?: (caseId: string) => void;
  onOpenChain?: (chainId: string) => void;
}

const MUTATION_ROLES = ["ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"];

const COMPANY_TYPES = ["RBI_NBFC", "STATE_LENDER", "SCHEDULED_BANK"] as const;

type GatePaneMode = "evaluate" | "lookup";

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
      <p className="font-mono text-[11px] text-[var(--wb-ink-3)]">
        Max trace depth reached at node {node.nodeId}
      </p>
    );
  }
  return (
    <div
      className={`rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-2.5 text-xs ${
        depth > 0 ? "mt-2 ml-3 border-l-2 border-l-[var(--wb-accent)]" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <span className="font-semibold text-[var(--wb-ink)]">{node.op}</span>
          <span className="text-[var(--wb-ink-3)]">#{node.nodeId}</span>
        </div>
        <VerdictPill status={node.verdict} />
      </div>
      {node.detail && (
        <p className="mt-1.5 leading-relaxed text-[var(--wb-ink-2)]">{node.detail}</p>
      )}
      {node.quotedSourceText && (
        <blockquote className="mt-1.5 border-l-2 border-[var(--wb-border)] pl-2.5 text-[11px] italic text-[var(--wb-ink-2)]">
          {node.quotedSourceText}
        </blockquote>
      )}
      {node.missingFields && node.missingFields.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <span className="text-[11px] font-semibold text-[var(--wb-warn-ink)]">Missing:</span>
          {node.missingFields.map((field) => (
            <span
              key={field}
              className="rounded border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-warn-ink)]"
            >
              {field}
            </span>
          ))}
        </div>
      )}
      {node.observedValues && Object.keys(node.observedValues).length > 0 && (
        <div className="mt-1.5 rounded border border-[var(--wb-border-subtle)] bg-[var(--wb-surface-2)] px-2 py-1.5 font-mono text-[10px] text-[var(--wb-ink-2)]">
          {Object.entries(node.observedValues).map(([k, v]) => (
            <span key={k} className="mr-3 inline-block">
              <span className="font-semibold text-[var(--wb-ink)]">{k}</span>={JSON.stringify(v)}
            </span>
          ))}
        </div>
      )}
      {node.children && node.children.length > 0 && (
        <div className="mt-1">
          {node.children.map((child, idx) => (
            <TraceNodeTree key={`${child.nodeId}-${idx}`} node={child} depth={depth + 1} />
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

  const [paneMode, setPaneMode] = useState<GatePaneMode>("evaluate");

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
        return {
          parsed: null,
          error: 'Facts payload must be a JSON object (e.g. {"stated_apr_pct": 17.5}).',
        };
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

  function handleResetForm() {
    setCompanyId("NBFC-GATE-DEMO");
    setCompanyType("RBI_NBFC");
    setTargetState("MH");
    setOperatingStates("MH");
    setAsOfDate(todayIso());
    setHoldOnIndeterminate(true);
    setIdempotencyKey("");
    setCountryCode("IN");
    setSubdivisionCode("");
    setRegulatorCode("");
    setEntityTier("");
    setCurrencyCode("INR");
    setSponsorOrgId("");
    setCustomerPseudonymToken("");
    setChainIdInput("");
    setFactsJson(JSON.stringify(FACT_PRESETS[0].facts, null, 2));
    setFactsValidationError(null);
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
        setLookupNotFound(
          `Not found: no stored decision receipt exists for idempotency key "${key}".`
        );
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

  const optionalFilledCount = [
    countryCode !== "IN" ? countryCode : "",
    subdivisionCode,
    regulatorCode,
    entityTier,
    currencyCode !== "INR" ? currencyCode : "",
    sponsorOrgId,
    customerPseudonymToken,
    chainIdInput,
  ].filter((v) => v.trim().length > 0).length;

  const lookupFormSection = (
    <form onSubmit={(e) => void handleLookup(e)} className="space-y-2.5">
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
          className={BTN_ACCENT_SOFT}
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
          className="rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-warn-ink)]"
        >
          {lookupNotFound}
        </div>
      )}
      {lookupSuccessNote && (
        <div
          role="status"
          className="rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-pass-ink)]"
        >
          {lookupSuccessNote}
        </div>
      )}
    </form>
  );

  return (
    <div className="wb-view-enter space-y-4">
      <ViewToolbar
        className="rounded-md border border-[var(--wb-border)] py-0"
        left={
          <UnderlineTabs<GatePaneMode>
            ariaLabel="Decision gate workspace mode"
            activeTab={paneMode}
            onChange={setPaneMode}
            tabs={[
              {
                id: "evaluate",
                label: "Evaluate Disbursal",
                icon: <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />,
              },
              {
                id: "lookup",
                label: "Lookup Receipt",
                icon: <Search className="h-3.5 w-3.5" aria-hidden="true" />,
              },
            ]}
          />
        }
        right={
          <div className="flex flex-wrap items-center gap-2 py-1.5">
            {!canMutate && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-warn-ink)]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>Read-Only ({session?.primaryRole ?? "UNAUTHENTICATED"})</span>
              </span>
            )}
            <button type="button" onClick={handleResetForm} className={BTN_SUBTLE}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        }
      />

      <SplitPaneLayout
        ratio="6/6"
        left={
          paneMode === "evaluate" ? (
            <>
              <WorkbenchPane
                title="Evaluate Pre-Disbursal Decision"
                subtitle="Synchronous rule evaluation with idempotency protection and active waiver awareness."
                icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                footer={
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--wb-ink-2)]">
                      {canMutate
                        ? "Runs active rules deterministically and logs to tamper-evident audit chain."
                        : `Evaluation requires ANALYST, COMPLIANCE_OFFICER, APPROVER, or ADMIN.`}
                    </span>
                    <button
                      type="submit"
                      form="dg-evaluate-form"
                      disabled={!canMutate || evaluating}
                      className={BTN_PRIMARY}
                    >
                      {evaluating ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{evaluating ? "Evaluating…" : "Evaluate Disbursal"}</span>
                    </button>
                  </div>
                }
              >
                {!canMutate && (
                  <div
                    role="note"
                    className="mb-3.5 flex items-start gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]"
                  >
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Read-only role ({session?.primaryRole ?? "UNAUTHENTICATED"}). Evaluating new
                      decisions requires ANALYST, COMPLIANCE_OFFICER, APPROVER, or ADMIN. Receipt
                      lookups remain available below.
                    </span>
                  </div>
                )}

                <form
                  id="dg-evaluate-form"
                  onSubmit={(e) => void handleEvaluate(e)}
                  className="space-y-3.5"
                >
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
                    <FieldGroup label="Lender Type" htmlFor="dg-company-type">
                      <select
                        id="dg-company-type"
                        value={companyType}
                        onChange={(e) =>
                          setCompanyType(e.target.value as (typeof COMPANY_TYPES)[number])
                        }
                        className={SELECT_CLS}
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
                        className={`${INPUT_CLS} font-mono`}
                      />
                    </FieldGroup>
                    <FieldGroup
                      label="Operating States"
                      htmlFor="dg-operating-states"
                      hint="Comma-separated (e.g. MH, KA)"
                    >
                      <input
                        id="dg-operating-states"
                        type="text"
                        value={operatingStates}
                        onChange={(e) => setOperatingStates(e.target.value)}
                        placeholder="MH"
                        className={`${INPUT_CLS} font-mono`}
                      />
                    </FieldGroup>
                    <FieldGroup label="As-Of Date" htmlFor="dg-as-of-date">
                      <input
                        id="dg-as-of-date"
                        type="date"
                        value={asOfDate}
                        onChange={(e) => setAsOfDate(e.target.value)}
                        className={`${INPUT_CLS} font-mono`}
                      />
                    </FieldGroup>
                    <div className="flex items-end pb-1.5">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--wb-ink)] select-none">
                        <input
                          type="checkbox"
                          checked={holdOnIndeterminate}
                          onChange={(e) => setHoldOnIndeterminate(e.target.checked)}
                          className="h-4 w-4 rounded border-[var(--wb-input-border)] bg-[var(--wb-input-bg)]"
                        />
                        <span>Hold on indeterminate verdict</span>
                      </label>
                    </div>
                  </div>

                  <FieldGroup
                    label="Idempotency-Key"
                    htmlFor="dg-idempotency-key"
                    badge="Optional"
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
                        className={BTN_SECONDARY}
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Generate Key</span>
                      </button>
                    </div>
                  </FieldGroup>

                  <TraceDisclosure
                    label="Jurisdiction & Audit Context"
                    badge={
                      optionalFilledCount > 0 ? `${optionalFilledCount} set` : "Optional"
                    }
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <FieldGroup label="Country Code" htmlFor="dg-country-code">
                        <input
                          id="dg-country-code"
                          type="text"
                          value={countryCode}
                          onChange={(e) => setCountryCode(e.target.value)}
                          placeholder="IN"
                          className={`${INPUT_CLS} font-mono`}
                        />
                      </FieldGroup>
                      <FieldGroup label="Subdivision Code" htmlFor="dg-subdivision-code">
                        <input
                          id="dg-subdivision-code"
                          type="text"
                          value={subdivisionCode}
                          onChange={(e) => setSubdivisionCode(e.target.value)}
                          placeholder="IN-MH"
                          className={`${INPUT_CLS} font-mono`}
                        />
                      </FieldGroup>
                      <FieldGroup label="Regulator Code" htmlFor="dg-regulator-code">
                        <input
                          id="dg-regulator-code"
                          type="text"
                          value={regulatorCode}
                          onChange={(e) => setRegulatorCode(e.target.value)}
                          placeholder="RBI"
                          className={`${INPUT_CLS} font-mono`}
                        />
                      </FieldGroup>
                      <FieldGroup label="Entity Tier" htmlFor="dg-entity-tier">
                        <input
                          id="dg-entity-tier"
                          type="text"
                          value={entityTier}
                          onChange={(e) => setEntityTier(e.target.value)}
                          placeholder="MIDDLE_LAYER"
                          className={`${INPUT_CLS} font-mono`}
                        />
                      </FieldGroup>
                      <FieldGroup label="Currency Code" htmlFor="dg-currency-code">
                        <input
                          id="dg-currency-code"
                          type="text"
                          value={currencyCode}
                          onChange={(e) => setCurrencyCode(e.target.value)}
                          placeholder="INR"
                          className={`${INPUT_CLS} font-mono`}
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

                  <div className="space-y-1.5">
                    <CodeEditorField
                      id="dg-facts-json"
                      label="Facts Payload"
                      language="JSON"
                      rows={7}
                      value={factsJson}
                      onChange={(next) => {
                        setFactsJson(next);
                        setFactsValidationError(null);
                      }}
                      statusText={factsValidation.error ? "Invalid JSON" : "Valid JSON"}
                      statusTone={factsValidation.error ? "error" : "valid"}
                      actions={
                        <>
                          {FACT_PRESETS.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => applyPreset(preset)}
                              className="signal-transition cursor-pointer rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--wb-ink-2)] hover:border-[var(--wb-accent)]/60 hover:bg-[var(--wb-accent-soft)] hover:text-[var(--wb-ink)]"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </>
                      }
                    />
                    {(factsValidationError || factsValidation.error) && (
                      <p
                        role="alert"
                        className="flex items-center gap-1.5 text-xs font-medium text-[var(--wb-fail-ink)]"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{factsValidationError ?? factsValidation.error}</span>
                      </p>
                    )}
                  </div>
                </form>
              </WorkbenchPane>

              <WorkbenchPane
                title="Idempotency Receipt Lookup"
                subtitle="Fetch a stored pre-disbursal decision by its idempotency key without re-evaluating."
                icon={<Search className="h-4 w-4" aria-hidden="true" />}
              >
                {lookupFormSection}
              </WorkbenchPane>
            </>
          ) : (
            <WorkbenchPane
              title="Idempotency Receipt Lookup"
              subtitle="Query the immutable receipt store using an Idempotency-Key header value."
              icon={<Search className="h-4 w-4" aria-hidden="true" />}
              actions={
                decision?.idempotencyKey ? (
                  <button
                    type="button"
                    onClick={() => setLookupKey(decision.idempotencyKey)}
                    className={BTN_SUBTLE}
                  >
                    Use last key
                  </button>
                ) : undefined
              }
            >
              <div className="space-y-3">
                {lookupFormSection}
                <p className="text-xs leading-relaxed text-[var(--wb-ink-2)]">
                  Pre-disbursal evaluations submitted with an{" "}
                  <code className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1 py-0.5 font-mono text-[11px] text-[var(--wb-ink)]">
                    Idempotency-Key
                  </code>{" "}
                  persist their exact verdict, latency snapshot, and rule trace so downstream
                  retries return the same receipt safely.
                </p>
              </div>
            </WorkbenchPane>
          )
        }
        right={
          <div className="space-y-4 lg:sticky lg:top-4">
            <WorkbenchPane
              title="Decision Output"
              subtitle={
                decision
                  ? `Deterministic verdict as of ${decision.asOfDate}`
                  : "Verdict summary, audit identifiers, cross-module links, and rule trace."
              }
              icon={<Terminal className="h-4 w-4" aria-hidden="true" />}
              actions={
                decision ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <VerdictPill status={decision.overallVerdict} />
                    <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)] tabular-nums">
                      {decision.latencyMs} ms
                    </span>
                    <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--wb-ink-2)] tabular-nums">
                      {decision.rulesEvaluated} rules
                    </span>
                    {decision.replayed && (
                      <span className="inline-flex items-center rounded border border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-accent-hover)]">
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
                <div className="wb-item-enter space-y-4">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <StatTile
                      label="Execution Mode"
                      value={decision.replayed ? "Replay" : "Live"}
                      hint={decision.replayed ? "Served from receipt store" : "Synchronous rule run"}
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
                          : "No active waivers"
                      }
                    />
                  </div>

                  <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-3.5 py-2.5">
                    <KeyValueList
                      items={[
                        {
                          label: "Decision ID",
                          value: (
                            <span className="break-all" title={decision.decisionId}>
                              {decision.decisionId}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "Audit Event ID",
                          value: (
                            <span className="break-all" title={decision.auditEventId ?? undefined}>
                              {decision.auditEventId ?? "—"}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "Idempotency Key",
                          value: (
                            <span className="break-all" title={decision.idempotencyKey}>
                              {decision.idempotencyKey || "—"}
                            </span>
                          ),
                          mono: true,
                        },
                      ]}
                    />
                  </div>

                  {hasCrossModuleLinks && (
                    <div className="space-y-2.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)]/50 p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                        Cross-Module Links
                      </p>

                      {decision.waivedRuleIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-[var(--wb-ink-2)]">
                            Waived Rules:
                          </span>
                          {decision.waivedRuleIds.map((ruleId) => (
                            <span
                              key={ruleId}
                              className="rounded border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-warn-ink)]"
                            >
                              {ruleId}
                            </span>
                          ))}
                        </div>
                      )}

                      {decision.activeWaiverIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-[var(--wb-ink-2)]">
                            Active Waivers:
                          </span>
                          {decision.activeWaiverIds.map((waiverId) => (
                            <span
                              key={waiverId}
                              className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)]"
                            >
                              {waiverId}
                            </span>
                          ))}
                        </div>
                      )}

                      {decision.openedCaseIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-[var(--wb-ink-2)]">
                            Opened Cases:
                          </span>
                          {decision.openedCaseIds.map((caseId) => (
                            <button
                              key={caseId}
                              type="button"
                              title="Open case in Exceptions & Waivers"
                              aria-label={`Open case ${caseId} in Exceptions & Waivers`}
                              onClick={() => onOpenCase?.(caseId)}
                              className={BTN_SECONDARY}
                            >
                              <span className="font-mono">{caseId}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      )}

                      {decision.chainId && (
                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={() => onOpenChain?.(decision.chainId)}
                            className={BTN_ACCENT_SOFT}
                          >
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{`Inspect & Export Proof (${decision.chainId})`}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                        Per-Rule Evaluation Trace
                      </h3>
                      <span className="font-mono text-[11px] text-[var(--wb-ink-2)] tabular-nums">
                        {decision.results.length} rule(s)
                      </span>
                    </div>

                    {decision.results.length === 0 ? (
                      <SectionEmpty message="No rule evaluation traces to display yet." />
                    ) : (
                      <div className="divide-y divide-[var(--wb-border-subtle)] overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)]">
                        {decision.results.map((result, idx) => (
                          <article
                            key={`${result.ruleVersionId}-${idx}`}
                            className="space-y-2.5 p-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs font-semibold text-[var(--wb-ink)]">
                                    {result.ruleId}
                                  </span>
                                  <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-ink-2)]">
                                    v{result.versionNum}
                                  </span>
                                  <span className="rounded border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-accent-hover)]">
                                    {result.jurisdiction}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs text-[var(--wb-ink-2)]">
                                  {result.citationRef}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <VerdictPill status={result.applicability.status} />
                                {result.trace ? (
                                  <VerdictPill status={result.trace.verdict} />
                                ) : (
                                  <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--wb-ink-3)]">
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
                                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                                      Applicability Trace
                                    </p>
                                    <TraceNodeTree node={result.applicability.trace} />
                                  </div>
                                )}
                                {result.trace && (
                                  <div>
                                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                                      Rule Evaluation Trace
                                    </p>
                                    <TraceNodeTree node={result.trace} />
                                  </div>
                                )}
                                <div>
                                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                                    Raw Trace JSON
                                  </p>
                                  <pre className="scroll-thin max-h-64 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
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
                  </div>
                </div>
              )}
            </WorkbenchPane>
          </div>
        }
      />
    </div>
  );
}
