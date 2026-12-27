import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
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
  BTN_PRIMARY,
  BTN_SECONDARY,
  CodeEditorField,
  SplitPaneLayout,
  TraceDisclosure,
  UnderlineTabs,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
} from "./ui";

export interface RuleDemoViewProps {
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

  const parsedAstValid = useMemo(() => {
    try {
      const parsed = JSON.parse(ruleAstJson) as unknown;
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
    } catch {
      return false;
    }
  }, [ruleAstJson]);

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
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="py-0"
          left={
            <div className="flex flex-wrap items-center gap-4">
              <h1 className="flex items-center gap-2 py-2 text-[13px] font-semibold tracking-tight text-[var(--wb-ink)]">
                <FlaskConical
                  className="h-4 w-4 shrink-0 text-[var(--wb-accent-hover)]"
                  aria-hidden="true"
                />
                <span>Try a Rule Check</span>
              </h1>
              <UnderlineTabs
                ariaLabel="Rule sandbox input mode"
                activeTab={inputMode}
                onChange={setInputMode}
                tabs={[
                  {
                    id: "STRUCTURED",
                    label: "Structured AST",
                    icon: <Code2 className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                  {
                    id: "PLAIN_ENGLISH",
                    label: "Plain English",
                    icon: <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                ]}
              />
            </div>
          }
          right={
            <div className="flex flex-wrap items-center gap-2 py-1.5">
              {inputMode === "PLAIN_ENGLISH" && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className={BTN_SECONDARY}
                >
                  AI: {activeIsByok ? "API Key" : "Local AI"}
                </button>
              )}
              <button
                type="button"
                onClick={handleResetActivePreset}
                className={BTN_SECONDARY}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            </div>
          }
        />

        <div
          className="flex flex-wrap items-center gap-2 bg-[var(--wb-bg)] px-4 py-2.5"
          role="group"
          aria-label="Sample compliance scenarios"
        >
          <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
            Presets
          </span>
          {presets.map((preset) => {
            const active = selectedPresetId === preset.presetId;
            return (
              <button
                key={preset.presetId}
                type="button"
                aria-pressed={active}
                onClick={() => applyPreset(preset)}
                className={`signal-transition cursor-pointer rounded-md border px-2.5 py-1.5 text-left text-xs ${
                  active
                    ? "border-[var(--wb-accent)] bg-[var(--wb-accent-soft)] font-semibold text-[var(--wb-ink)]"
                    : "border-[var(--wb-border)] bg-[var(--wb-surface)] font-medium text-[var(--wb-ink-2)] hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
                }`}
              >
                <span className="block leading-tight">{preset.title}</span>
                <span className="mt-0.5 block font-mono text-[10px] text-[var(--wb-ink-3)]">
                  {preset.category}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <SplitPaneLayout
        ratio="6/6"
        left={
          <WorkbenchPane
            title={
              inputMode === "PLAIN_ENGLISH"
                ? "Plain English Rule & Scenario"
                : "Scenario Controls & Rule AST"
            }
            subtitle={
              inputMode === "PLAIN_ENGLISH"
                ? "Compile plain English policy & loan descriptions into deterministic AST"
                : "Adjust scalar inputs or edit JSON directly — changes stay synced"
            }
            icon={<Code2 className="h-4 w-4" aria-hidden="true" />}
            bodyClassName="space-y-4 p-4"
            footer={
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[11px] text-[var(--wb-ink-2)]">
                  Safe test mode — nothing is saved or mutated.
                </span>
                <button
                  id="run-demo-evaluate-btn"
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEvaluate()}
                  className={BTN_PRIMARY}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{busy ? "Checking…" : "Check Rule"}</span>
                </button>
              </div>
            }
          >
            {inputMode === "PLAIN_ENGLISH" ? (
              <>
                <CodeEditorField
                  id="demo-plain-rule"
                  label="Rule to Check"
                  language="TEXT"
                  rows={4}
                  value={plainRuleText}
                  onChange={setPlainRuleText}
                  placeholder="Example: Annual interest rate must be <= 24% and processing fee <= 2%."
                />
                <CodeEditorField
                  id="demo-plain-scenario"
                  label="Loan Details"
                  language="TEXT"
                  rows={4}
                  value={plainScenarioText}
                  onChange={setPlainScenarioText}
                  placeholder="Example: Loan has annual interest 26.5% and processing fee 1.5%."
                />
              </>
            ) : (
              <>
                {scalarEntries.length > 0 && (
                  <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3.5">
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--wb-ink)]">
                        Quick Scenario Controls
                      </span>
                      <span className="font-mono text-[10px] text-[var(--wb-ink-3)]">
                        LIVE SYNCED WITH JSON
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {scalarEntries.map(([fieldKey, val]) => {
                        const inputId = `demo-quick-${fieldKey}`;
                        return (
                          <div key={fieldKey}>
                            <label
                              htmlFor={inputId}
                              className="mb-1 block font-mono text-[11px] font-medium text-[var(--wb-ink-2)]"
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
                                className="wb-input w-full rounded-md px-2.5 py-1.5 font-mono text-xs text-[var(--wb-ink)] tabular-nums"
                              />
                            ) : typeof val === "boolean" ? (
                              <button
                                id={inputId}
                                type="button"
                                aria-pressed={val}
                                onClick={() => updateScalarFact(fieldKey, !val)}
                                className={`h-8 w-full cursor-pointer rounded-md border px-3 py-1 font-mono text-xs font-semibold ${
                                  val
                                    ? "border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] text-[var(--wb-pass-ink)]"
                                    : "border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]"
                                }`}
                              >
                                {val ? "true" : "false"}
                              </button>
                            ) : (
                              <input
                                id={inputId}
                                type="text"
                                value={String(val)}
                                onChange={(e) => updateScalarFact(fieldKey, e.target.value)}
                                className="wb-input w-full rounded-md px-2.5 py-1.5 font-mono text-xs text-[var(--wb-ink)]"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <CodeEditorField
                  id="demo-facts-json"
                  label="Scenario Facts JSON"
                  language="JSON"
                  rows={5}
                  value={factsJson}
                  onChange={setFactsJson}
                  statusText={parsedFactsTuple.valid ? "Valid JSON" : "Syntax error"}
                  statusTone={parsedFactsTuple.valid ? "valid" : "error"}
                />

                <CodeEditorField
                  id="demo-ast-json"
                  label="Rule Structure AST"
                  language="JSON"
                  rows={7}
                  value={ruleAstJson}
                  onChange={setRuleAstJson}
                  statusText={parsedAstValid ? "Valid JSON" : "Syntax error"}
                  statusTone={parsedAstValid ? "valid" : "error"}
                />
              </>
            )}
          </WorkbenchPane>
        }
        right={
          <WorkbenchPane
            title="Check Results"
            subtitle="Deterministic clause verdict, back-translation & remediation diagnostics"
            icon={<FlaskConical className="h-4 w-4" aria-hidden="true" />}
            actions={
              result ? (
                <VerdictPill
                  status={
                    result.verdict === "INDETERMINATE" ? "REVIEW NEEDED" : result.verdict
                  }
                />
              ) : undefined
            }
            bodyClassName="space-y-4 p-4"
          >
            {!result ? (
              <div className="ft-well p-4 text-xs leading-relaxed text-[var(--wb-ink-2)]">
                <p className="font-semibold text-[var(--wb-ink)]">
                  Ready to evaluate scenario
                </p>
                <p className="mt-1">
                  Adjust any value on the left, then click{" "}
                  <strong className="text-[var(--wb-ink)]">Check Rule</strong> to inspect
                  clause-level pass/fail diagnostics and the deterministic AST trace.
                </p>
              </div>
            ) : !result.supported ? (
              <div
                role="alert"
                className="wb-item-enter rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3.5 text-xs leading-relaxed text-[var(--wb-warn-ink)]"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Could Not Parse This Sentence</span>
                </div>
                <p className="mt-1.5">{result.unsupportedReason}</p>
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setInputMode("STRUCTURED")}
                    className={BTN_SECONDARY}
                  >
                    Switch to Structured AST
                  </button>
                </div>
              </div>
            ) : (
              <div className="wb-item-enter space-y-4">
                {result.backTranslation && (
                  <div className="rounded-md border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--wb-accent-hover)]">
                      <span>Rule Back-Translation</span>
                      <span className="font-mono">{result.modelUsed}</span>
                    </div>
                    <p className="mt-1.5 font-mono text-xs leading-relaxed text-[var(--wb-ink)]">
                      {result.backTranslation}
                    </p>
                  </div>
                )}

                {result.verdict === "PASS" && result.failingClauses.length === 0 && (
                  <div className="flex items-start gap-2.5 rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] p-3.5 text-xs leading-relaxed text-[var(--wb-pass-ink)]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">All Clauses Passed</p>
                      <p className="mt-0.5">
                        Zero missing fields or threshold violations detected.
                      </p>
                    </div>
                  </div>
                )}

                {result.missingFields.length > 0 && (
                  <div className="rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-xs text-[var(--wb-warn-ink)]">
                    <span className="font-semibold">Missing Required Fields: </span>
                    <span className="font-mono">{result.missingFields.join(", ")}</span>
                  </div>
                )}

                {result.failingClauses.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-2)]">
                      Failing Clauses ({result.failingClauses.length})
                    </h3>
                    {result.failingClauses.map((fc) => (
                      <div
                        key={`${fc.nodeId}-${fc.op}`}
                        className="wb-item-enter rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] p-3.5 text-xs text-[var(--wb-ink)]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-semibold text-[var(--wb-fail-ink)]">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{fc.title}</span>
                          </span>
                          <span className="rounded border border-[var(--wb-fail-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--wb-ink-2)]">
                            {fc.nodeId} · {fc.op}
                          </span>
                        </div>

                        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] p-2.5">
                            <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                              Observed
                            </span>
                            <span className="mt-0.5 block font-mono text-xs font-semibold text-[var(--wb-ink)]">
                              {fc.observedSummary}
                            </span>
                          </div>
                          <div className="rounded-md border border-[var(--wb-accent)]/35 bg-[var(--wb-surface)] p-2.5">
                            <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--wb-accent-hover)]">
                              Expected
                            </span>
                            <span className="mt-0.5 block font-mono text-xs font-semibold text-[var(--wb-ink)]">
                              {fc.expectedSummary}
                            </span>
                          </div>
                        </div>

                        {fc.missingFields.length > 0 && (
                          <div className="mt-2 rounded border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2.5 py-1.5 font-mono text-[11px] font-medium text-[var(--wb-warn-ink)]">
                            Missing fields: {fc.missingFields.join(", ")}
                          </div>
                        )}

                        <p className="mt-2.5 text-xs text-[var(--wb-ink)]">
                          <strong className="font-semibold">Remediation hint:</strong>{" "}
                          {fc.hint}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {result.trace && (
                  <TraceDisclosure label="Evaluation Trace JSON" badge="TRACE">
                    <pre className="scroll-thin max-h-60 overflow-auto font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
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
          </WorkbenchPane>
        }
      />
    </div>
  );
}
