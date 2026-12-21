import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  complianceApi,
  type DemoEvaluationResponse,
  type DemoInputMode,
  type DemoPreset,
  type LlmSettingsViewDto,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  SOFT_PILL_BTN_CLS,
  SurfaceCard,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

interface RuleDemoViewProps {
  llmSettings: LlmSettingsViewDto | null;
  onError: (msg: string) => void;
  onOpenSettings: () => void;
}

const DRAFT_STORAGE_KEY = "caa_demo_draft_v1";

interface DemoDraftState {
  selectedPresetId: string;
  inputMode: DemoInputMode;
  plainRuleText: string;
  plainScenarioText: string;
  ruleAstJson: string;
  factsJson: string;
}

const FALLBACK_PRESETS: DemoPreset[] = [
  {
    presetId: "kfs-apr-cap",
    title: "RBI KFS Interest & Processing Fee Cap",
    category: "Fair Practice",
    plainRuleText:
      "Annual interest rate must not exceed 24%, processing fee must be at most 2%, and KFS disclosure status must be DELIVERED.",
    plainScenarioText:
      "Microfinance term loan with annual_interest_rate_pct = 26.5, processing_fee_pct = 1.5, and kfs_status = DELIVERED.",
    ruleAst: {
      op: "ALL_OF",
      nodeId: "root",
      children: [
        {
          op: "DECIMAL_CMP",
          nodeId: "c1",
          leftFieldPath: "annual_interest_rate_pct",
          operator: "LTE",
          rightLiteral: 24,
        },
        {
          op: "DECIMAL_CMP",
          nodeId: "c2",
          leftFieldPath: "processing_fee_pct",
          operator: "LTE",
          rightLiteral: 2,
        },
        {
          op: "IN_SET",
          nodeId: "c3",
          fieldPath: "kfs_status",
          allowedValues: ["DELIVERED"],
          negate: false,
        },
      ],
    },
    facts: {
      annual_interest_rate_pct: 26.5,
      processing_fee_pct: 1.5,
      kfs_status: "DELIVERED",
    },
    expectedSummary: "Fails clause c1 (26.5 > 24) while c2 and c3 pass.",
  },
];

function readSavedDraft(): DemoDraftState | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DemoDraftState>;
    if (
      typeof parsed.selectedPresetId === "string" &&
      (parsed.inputMode === "STRUCTURED" || parsed.inputMode === "PLAIN_ENGLISH") &&
      typeof parsed.factsJson === "string"
    ) {
      return parsed as DemoDraftState;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function RuleDemoView({
  llmSettings,
  onError,
  onOpenSettings,
}: RuleDemoViewProps) {
  const initialDraft = useMemo(() => readSavedDraft(), []);
  const [presets, setPresets] = useState<DemoPreset[]>(FALLBACK_PRESETS);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    initialDraft?.selectedPresetId ?? FALLBACK_PRESETS[0].presetId
  );
  const [inputMode, setInputMode] = useState<DemoInputMode>(
    initialDraft?.inputMode ?? "STRUCTURED"
  );

  const [plainRuleText, setPlainRuleText] = useState(
    initialDraft?.plainRuleText ?? FALLBACK_PRESETS[0].plainRuleText
  );
  const [plainScenarioText, setPlainScenarioText] = useState(
    initialDraft?.plainScenarioText ?? FALLBACK_PRESETS[0].plainScenarioText
  );
  const [ruleAstJson, setRuleAstJson] = useState(
    () =>
      initialDraft?.ruleAstJson ??
      JSON.stringify(FALLBACK_PRESETS[0].ruleAst, null, 2)
  );
  const [factsJson, setFactsJson] = useState(
    () =>
      initialDraft?.factsJson ??
      JSON.stringify(FALLBACK_PRESETS[0].facts, null, 2)
  );

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DemoEvaluationResponse | null>(null);

  useEffect(() => {
    let active = true;
    complianceApi
      .getDemoPresets()
      .then((list) => {
        if (!active || list.length === 0) return;
        setPresets(list);
        if (!readSavedDraft()) {
          applyPreset(list[0]);
        }
      })
      .catch(() => {
        // Fallback preset keeps sandbox interactive even when offline
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      const payload: DemoDraftState = {
        selectedPresetId,
        inputMode,
        plainRuleText,
        plainScenarioText,
        ruleAstJson,
        factsJson,
      };
      window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [
    selectedPresetId,
    inputMode,
    plainRuleText,
    plainScenarioText,
    ruleAstJson,
    factsJson,
  ]);

  const applyPreset = (preset: DemoPreset) => {
    setSelectedPresetId(preset.presetId);
    setPlainRuleText(preset.plainRuleText);
    setPlainScenarioText(preset.plainScenarioText);
    setRuleAstJson(JSON.stringify(preset.ruleAst, null, 2));
    setFactsJson(JSON.stringify(preset.facts, null, 2));
    setResult(null);
  };

  const parsedFactsTuple = useMemo((): {
    valid: boolean;
    facts: Record<string, unknown>;
  } => {
    try {
      const parsed = JSON.parse(factsJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { valid: true, facts: parsed as Record<string, unknown> };
      }
    } catch {
      // Invalid syntax fallback
    }
    return { valid: false, facts: {} };
  }, [factsJson]);

  const updateScalarFact = (key: string, nextVal: unknown) => {
    if (!parsedFactsTuple.valid) return;
    const updated = { ...parsedFactsTuple.facts, [key]: nextVal };
    setFactsJson(JSON.stringify(updated, null, 2));
  };

  const handleResetActivePreset = () => {
    const match =
      presets.find((p) => p.presetId === selectedPresetId) ?? presets[0];
    if (match) applyPreset(match);
  };

  const handleEvaluate = async () => {
    setBusy(true);
    try {
      let parsedFacts: Record<string, unknown> = {};
      if (factsJson.trim()) {
        try {
          parsedFacts = JSON.parse(factsJson) as Record<string, unknown>;
        } catch {
          onError("Invalid JSON syntax in loan details. Please check commas or quotes.");
          setBusy(false);
          return;
        }
      }

      if (inputMode === "STRUCTURED") {
        let parsedAst: Record<string, unknown>;
        try {
          parsedAst = JSON.parse(ruleAstJson) as Record<string, unknown>;
        } catch {
          onError("Invalid JSON syntax in rule definition.");
          setBusy(false);
          return;
        }
        const res = await complianceApi.evaluateDemo({
          inputMode: "STRUCTURED",
          ruleAst: parsedAst,
          facts: parsedFacts,
          companyType: "NBFC",
        });
        setResult(res);
      } else {
        const res = await complianceApi.evaluateDemo({
          inputMode: "PLAIN_ENGLISH",
          plainRuleText,
          plainScenarioText,
          facts: {},
          companyType: "NBFC",
        });
        setResult(res);
        if (res.ruleAst) {
          setRuleAstJson(JSON.stringify(res.ruleAst, null, 2));
        }
        if (res.evaluatedFacts && Object.keys(res.evaluatedFacts).length > 0) {
          setFactsJson(JSON.stringify(res.evaluatedFacts, null, 2));
        }
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const activeIsByok = llmSettings?.activeMode === "BYOK_API";
  const scalarEntries = Object.entries(parsedFactsTuple.facts).filter(
    ([, val]) =>
      typeof val === "number" ||
      typeof val === "string" ||
      typeof val === "boolean"
  );

  return (
    <div className="wb-view-enter space-y-5">
      <SurfaceCard
        title="Try a Rule Check"
        highlightWord="Rule Check"
        titleIcon={<FlaskConical className="h-4.5 w-4.5 text-[#1D4ED8]" aria-hidden="true" />}
        subtitle="Pick a sample scenario, change any number, and see what passes or fails without affecting live data."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={inputMode === "STRUCTURED"}
              onClick={() => setInputMode("STRUCTURED")}
              className={inputMode === "STRUCTURED" ? DARK_PILL_BTN_CLS : SOFT_PILL_BTN_CLS}
            >
              Quick Controls
            </button>
            <button
              type="button"
              aria-pressed={inputMode === "PLAIN_ENGLISH"}
              onClick={() => setInputMode("PLAIN_ENGLISH")}
              className={inputMode === "PLAIN_ENGLISH" ? DARK_PILL_BTN_CLS : SOFT_PILL_BTN_CLS}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Write in Plain English</span>
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <span className="text-xs font-bold text-slate-600">Sample Scenarios</span>
          <button
            type="button"
            onClick={handleResetActivePreset}
            className={SOFT_PILL_BTN_CLS}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>

        <div
          className="flex flex-wrap gap-2.5"
          role="group"
          aria-label="Sample compliance scenarios"
        >
          {presets.map((preset) => {
            const active = selectedPresetId === preset.presetId;
            return (
              <button
                key={preset.presetId}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`min-h-[44px] cursor-pointer rounded-xl border px-3.5 py-2 text-left text-xs transition ${
                  active
                    ? "border-[#1D4ED8] bg-[#EFF6FF] font-bold text-[#1D4ED8]"
                    : "border-slate-200 bg-slate-50/70 font-semibold text-slate-700 hover:bg-slate-100/70"
                }`}
              >
                <span className="block">{preset.title}</span>
                <span className="mt-0.5 block text-[11px] font-medium text-slate-500">
                  {preset.category}
                </span>
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      <WorkspaceSplit
        ratio="6/6"
        primary={
          <SurfaceCard
            title={inputMode === "PLAIN_ENGLISH" ? "Rule & Loan Details" : "Test Inputs"}
            highlightWord={inputMode === "PLAIN_ENGLISH" ? "Details" : "Inputs"}
            actions={
              inputMode === "PLAIN_ENGLISH" ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className={SOFT_PILL_BTN_CLS}
                >
                  AI: {activeIsByok ? "API Key" : "Local AI"}
                </button>
              ) : undefined
            }
            bodyClassName="space-y-4 p-5"
          >
            {inputMode === "PLAIN_ENGLISH" ? (
              <>
                <FieldGroup label="Rule to Check" htmlFor="demo-plain-rule">
                  <textarea
                    id="demo-plain-rule"
                    rows={4}
                    value={plainRuleText}
                    onChange={(e) => setPlainRuleText(e.target.value)}
                    className={INPUT_CLS}
                    placeholder="Example: Annual interest rate must be <= 24% and processing fee <= 2%."
                  />
                </FieldGroup>
                <FieldGroup label="Loan Details" htmlFor="demo-plain-scenario">
                  <textarea
                    id="demo-plain-scenario"
                    rows={4}
                    value={plainScenarioText}
                    onChange={(e) => setPlainScenarioText(e.target.value)}
                    className={INPUT_CLS}
                    placeholder="Example: Loan has annual interest 26.5% and processing fee 1.5%."
                  />
                </FieldGroup>
              </>
            ) : (
              <>
                {scalarEntries.length > 0 && (
                  <div className="ft-well rounded-xl p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700">Loan Values</span>
                      <span className="text-[11px] font-medium text-slate-500">
                        Edit values directly
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {scalarEntries.map(([fieldKey, val]) => {
                        const inputId = `demo-quick-${fieldKey}`;
                        return (
                          <div key={fieldKey}>
                            <label
                              htmlFor={inputId}
                              className="mb-1 block font-mono text-[11px] font-semibold text-slate-700"
                            >
                              {fieldKey}
                            </label>
                            {typeof val === "number" ? (
                              <input
                                id={inputId}
                                type="number"
                                step="any"
                                value={Number.isFinite(val) ? String(val) : "0"}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const num = raw === "" ? 0 : Number(raw);
                                  updateScalarFact(
                                    fieldKey,
                                    Number.isFinite(num) ? num : 0
                                  );
                                }}
                                className={`${INPUT_CLS} min-h-[42px] font-mono text-xs`}
                              />
                            ) : typeof val === "boolean" ? (
                              <button
                                id={inputId}
                                type="button"
                                aria-pressed={val}
                                onClick={() => updateScalarFact(fieldKey, !val)}
                                className={`min-h-[42px] w-full rounded-xl border px-3 py-2 text-xs font-bold ${
                                  val
                                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                                    : "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                                }`}
                              >
                                {val ? "Yes" : "No"}
                              </button>
                            ) : (
                              <input
                                id={inputId}
                                type="text"
                                value={String(val)}
                                onChange={(e) => updateScalarFact(fieldKey, e.target.value)}
                                className={`${INPUT_CLS} min-h-[42px] font-mono text-xs`}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <TraceDisclosure
                  label="Advanced JSON rule & loan data"
                  badge={parsedFactsTuple.valid ? "Valid" : "Check syntax"}
                  badgeTone={parsedFactsTuple.valid ? "pass" : "fail"}
                >
                  <div className="space-y-3">
                    <FieldGroup label="Scenario Facts JSON" htmlFor="demo-facts-json">
                      <textarea
                        id="demo-facts-json"
                        rows={5}
                        value={factsJson}
                        onChange={(e) => setFactsJson(e.target.value)}
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                    <FieldGroup label="Rule Structure JSON" htmlFor="demo-ast-json">
                      <textarea
                        id="demo-ast-json"
                        rows={7}
                        value={ruleAstJson}
                        onChange={(e) => setRuleAstJson(e.target.value)}
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                  </div>
                </TraceDisclosure>
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs font-medium text-slate-500">
                Safe test mode — nothing is saved or changed.
              </span>
              <button
                id="run-demo-evaluate-btn"
                type="button"
                disabled={busy}
                onClick={() => void handleEvaluate()}
                className={DARK_PILL_BTN_CLS}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busy ? "Checking…" : "Check Rule"}</span>
              </button>
            </div>
          </SurfaceCard>
        }
        secondary={
          <SurfaceCard
            title="Check Results"
            highlightWord="Results"
            subtitle="Shows exactly what passed, what failed, and how to fix it."
            actions={
              result ? (
                <VerdictPill
                  status={
                    result.verdict === "INDETERMINATE" ? "REVIEW NEEDED" : result.verdict
                  }
                />
              ) : undefined
            }
          >
            {!result ? (
              <div className="ft-well rounded-xl p-5 text-sm leading-relaxed text-slate-700">
                <p className="font-bold text-slate-900">Ready to test your scenario</p>
                <p className="mt-1.5 text-xs text-slate-600">
                  Change any loan value on the left, then click{" "}
                  <strong className="text-slate-900">Check Rule</strong> to see immediately
                  what passes or fails.
                </p>
              </div>
            ) : !result.supported ? (
              <div className="wb-item-enter rounded-xl border border-amber-200 bg-[#FFFBEB] p-4 text-xs leading-relaxed text-amber-950">
                <div className="flex items-start gap-2 font-bold">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
                  <span>Could Not Parse This Sentence</span>
                </div>
                <p className="mt-1.5">{result.unsupportedReason}</p>
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setInputMode("STRUCTURED")}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    Switch to Quick Controls
                  </button>
                </div>
              </div>
            ) : (
              <div className="wb-item-enter space-y-4">
                {result.backTranslation && (
                  <div className="rounded-xl border border-blue-200 bg-[#EFF6FF] p-3.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                      <span>Rule Understood As</span>
                      <span className="font-mono">{result.modelUsed}</span>
                    </div>
                    <p className="mt-1.5 font-mono text-xs font-medium leading-relaxed text-slate-900">
                      {result.backTranslation}
                    </p>
                  </div>
                )}

                {result.verdict === "PASS" && result.failingClauses.length === 0 && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-xs leading-relaxed text-[#065F46]">
                    <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-bold">Everything Passed</p>
                      <p className="mt-1">
                        All rule checks passed with no missing details or threshold violations.
                      </p>
                    </div>
                  </div>
                )}

                {result.failingClauses.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      What Failed ({result.failingClauses.length})
                    </h4>
                    {result.failingClauses.map((fc) => (
                      <div
                        key={`${fc.nodeId}-${fc.op}`}
                        className="wb-item-enter rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-slate-900"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-bold text-[#991B1B]">
                            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{fc.title}</span>
                          </span>
                        </div>

                        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                              Entered Value
                            </span>
                            <span className="mt-0.5 block font-mono font-bold text-slate-900">
                              {fc.observedSummary}
                            </span>
                          </div>
                          <div className="rounded-lg border border-blue-200 bg-[#EFF6FF] p-2.5">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                              Required Rule
                            </span>
                            <span className="mt-0.5 block font-mono font-bold text-slate-900">
                              {fc.expectedSummary}
                            </span>
                          </div>
                        </div>

                        {fc.missingFields.length > 0 && (
                          <p className="mt-2 font-mono text-[11px] font-bold text-[#991B1B]">
                            Missing details: {fc.missingFields.join(", ")}
                          </p>
                        )}

                        <p className="mt-2.5 font-medium text-slate-700">
                          <strong className="font-bold text-slate-900">How to fix:</strong>{" "}
                          {fc.hint}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {result.trace && (
                  <TraceDisclosure label="Technical trace (optional)">
                    <pre className="max-h-56 overflow-auto font-mono text-[11px] font-medium leading-relaxed text-slate-800">
                      {JSON.stringify(
                        {
                          evaluatedFacts: result.evaluatedFacts,
                          trace: result.trace,
                        },
                        null,
                        2
                      )}
                    </pre>
                  </TraceDisclosure>
                )}
              </div>
            )}
          </SurfaceCard>
        }
      />
    </div>
  );
}
