import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Cpu,
  GitCompare,
  History,
  RefreshCw,
  Sparkles,
  Wrench,
} from "lucide-react";
import {
  complianceApi,
  type ChangeDiffItem,
  type ChangeDiffRun,
} from "../lib/api";
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  CodeEditorField,
  FieldGroup,
  INPUT_CLS,
  KeyValueList,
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

type DiffMode = "diff" | "remediate";

interface Z3RuleAnalysisResult {
  status: string;
  satisfiable: boolean;
  conflictingRuleIds: string[];
  witnessModel: Record<string, unknown>;
  regressionWitness: Record<string, unknown> | null;
  detail: string;
}

interface Z3RemediationResult {
  status: string;
  recommendedChanges: Record<string, { from: unknown; to: unknown }>;
  remediatedFacts: Record<string, unknown>;
  detail: string;
}

export function ChangeDiffView({ onError, onDataChanged }: Props) {
  const [mode, setMode] = useState<DiffMode>("diff");
  const [diffs, setDiffs] = useState<ChangeDiffRun[]>([]);
  const [selectedDiffId, setSelectedDiffId] = useState<string | null>(null);
  const [items, setItems] = useState<ChangeDiffItem[]>([]);
  const [ruleId, setRuleId] = useState("ITEST_MH_MLA_CAP");
  const [fromVer, setFromVer] = useState(1);
  const [toVer, setToVer] = useState(2);
  const [companyId, setCompanyId] = useState("");
  const [z3Result, setZ3Result] = useState<Z3RuleAnalysisResult | null>(null);
  const [remediateVersionId, setRemediateVersionId] = useState("");
  const [remediateFactsJson, setRemediateFactsJson] = useState(
    '{\n  "operating_state": "MH",\n  "interest_rate_pct": 18.0\n}'
  );
  const [remediateRes, setRemediateRes] = useState<Z3RemediationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setDiffs(await complianceApi.listDiffs());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const remediateFactsValid = useMemo(() => {
    try {
      const parsed = JSON.parse(remediateFactsJson) as unknown;
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
    } catch {
      return false;
    }
  }, [remediateFactsJson]);

  async function handleRunDiff(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await complianceApi.runDiff({
        ruleId,
        fromVersion: Number(fromVer),
        toVersion: Number(toVer),
        asOfDate: new Date().toISOString().slice(0, 10),
        companyId: companyId.trim() || undefined,
      });
      setSelectedDiffId(res.diffId);
      setItems(res.items);
      await refresh();
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyzeZ3() {
    setBusy(true);
    try {
      setZ3Result(
        await complianceApi.analyzeRuleZ3(ruleId, Number(fromVer), Number(toVer))
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemediate(e: React.FormEvent) {
    e.preventDefault();
    if (!remediateVersionId.trim()) return;
    setBusy(true);
    try {
      const parsedFacts = JSON.parse(remediateFactsJson) as Record<string, unknown>;
      setRemediateRes(
        await complianceApi.remediateFactsZ3(remediateVersionId.trim(), parsedFacts, [
          "operating_state",
        ])
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function loadDiff(diffId: string) {
    setSelectedDiffId(diffId);
    try {
      const detail = await complianceApi.getDiffDetail(diffId);
      setItems(detail.items);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  const changedItemsCount = items.filter((it) => it.changed).length;

  return (
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0 py-0"
          left={
            <UnderlineTabs
              ariaLabel="Change-diff and Z3 analysis modes"
              activeTab={mode}
              onChange={setMode}
              tabs={[
                {
                  id: "diff",
                  label: "Run Change-Diff & Z3",
                  count: diffs.length,
                  icon: <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  id: "remediate",
                  label: "Z3 Fact Remediation",
                  icon: <Wrench className="h-3.5 w-3.5" aria-hidden="true" />,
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
      </div>

      {mode === "diff" ? (
        <SplitPaneLayout
          ratio="5/7"
          left={
            <>
              <WorkbenchPane
                title="Change-Diff & Z3 Runner"
                subtitle="Replay saved documents & batches across two rule versions"
                icon={<GitCompare className="h-4 w-4" aria-hidden="true" />}
              >
                <form onSubmit={(e) => void handleRunDiff(e)} className="space-y-3">
                  <FieldGroup label="Rule ID" htmlFor="diff-rule">
                    <input
                      id="diff-rule"
                      value={ruleId}
                      onChange={(e) => setRuleId(e.target.value)}
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>

                  <div className="grid grid-cols-2 gap-3">
                    <FieldGroup label="From Version" htmlFor="diff-v1">
                      <input
                        id="diff-v1"
                        type="number"
                        min={1}
                        value={fromVer}
                        onChange={(e) => setFromVer(Number(e.target.value))}
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                    <FieldGroup label="To Version" htmlFor="diff-v2">
                      <input
                        id="diff-v2"
                        type="number"
                        min={1}
                        value={toVer}
                        onChange={(e) => setToVer(Number(e.target.value))}
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                  </div>

                  <FieldGroup
                    label="Company Filter (optional)"
                    htmlFor="diff-co"
                    hint="Leave empty to replay across all companies in the tenant."
                  >
                    <input
                      id="diff-co"
                      value={companyId}
                      onChange={(e) => setCompanyId(e.target.value)}
                      placeholder="All companies"
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>

                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--wb-border-subtle)] pt-3">
                    <button type="submit" disabled={busy} className={BTN_PRIMARY}>
                      <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Run Change-Diff</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAnalyzeZ3()}
                      className={BTN_SECONDARY}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Analyze Rule (Z3)</span>
                    </button>
                  </div>
                </form>
              </WorkbenchPane>

              <WorkbenchPane
                title="Past Diffs"
                subtitle="Click any run to inspect delta items"
                count={diffs.length}
                icon={<History className="h-4 w-4" aria-hidden="true" />}
                bodyClassName="p-0"
              >
                {loading ? (
                  <div className="p-4">
                    <TableSkeleton rows={4} />
                  </div>
                ) : diffs.length === 0 ? (
                  <div className="p-4">
                    <SectionEmpty message="No rule comparisons run yet." />
                  </div>
                ) : (
                  <div
                    role="listbox"
                    aria-label="Past rule change-diffs"
                    className="divide-y divide-[var(--wb-border-subtle)]"
                  >
                    {diffs.map((d) => {
                      const active = d.diffId === selectedDiffId;
                      return (
                        <button
                          key={d.diffId}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => void loadDiff(d.diffId)}
                          className={`signal-transition flex w-full cursor-pointer items-center justify-between gap-3 border-l-2 px-3.5 py-2.5 text-left ${
                            active
                              ? "border-l-[var(--wb-accent)] bg-[var(--wb-accent-soft)]"
                              : "border-l-transparent bg-transparent hover:bg-[var(--wb-surface-2)]"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate font-mono text-xs font-semibold text-[var(--wb-ink)]">
                              {d.ruleId}{" "}
                              <span className="text-[var(--wb-ink-2)]">
                                v{d.fromVersion} → v{d.toVersion}
                              </span>
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-[var(--wb-ink-3)] tabular-nums">
                              Docs: {d.totalDocDiffs} · Rows: {d.totalBatchDiffs} ·{" "}
                              {d.asOfDate}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                              d.changedCount > 0
                                ? "border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]"
                                : "border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] text-[var(--wb-pass-ink)]"
                            }`}
                          >
                            {d.changedCount} Δ
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </WorkbenchPane>
            </>
          }
          right={
            <>
              <WorkbenchPane
                title="Diff Delta Items"
                subtitle={
                  items.length > 0
                    ? `${changedItemsCount} verdict change(s) across ${items.length} evaluated items`
                    : "Select a past diff or run a new comparison"
                }
                count={items.length}
                icon={<GitCompare className="h-4 w-4" aria-hidden="true" />}
                bodyClassName="p-4"
              >
                {items.length === 0 ? (
                  <SectionEmpty message="No diff items loaded. Run a change-diff or click a past run on the left." />
                ) : (
                  <div className="ft-table-wrap scroll-thin max-h-[380px] overflow-y-auto">
                    <table className="ft-table">
                      <thead>
                        <tr>
                          <th>Surface</th>
                          <th>Source Ref</th>
                          <th>Verdict Delta</th>
                          <th>Summary</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((it) => (
                          <tr key={it.itemId}>
                            <td className="font-mono text-[11px] font-semibold text-[var(--wb-ink)]">
                              {it.surface}
                            </td>
                            <td className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                              {it.sourceRefId}
                            </td>
                            <td>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <VerdictPill status={it.oldVerdict} />
                                <ArrowRight
                                  className="h-3 w-3 shrink-0 text-[var(--wb-ink-3)]"
                                  aria-hidden="true"
                                />
                                <VerdictPill status={it.newVerdict} />
                              </div>
                            </td>
                            <td className="text-xs text-[var(--wb-ink-2)]">
                              {it.deltaSummary}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </WorkbenchPane>

              <WorkbenchPane
                title="Z3 Formal Conflict Analysis"
                subtitle="SMT solver satisfiability check and counterexample witness model"
                icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
                actions={
                  z3Result ? (
                    <VerdictPill status={String(z3Result.status ?? "SAT")} />
                  ) : undefined
                }
              >
                {z3Result ? (
                  <div className="wb-item-enter space-y-3">
                    <p className="text-xs leading-relaxed text-[var(--wb-ink)]">
                      {z3Result.detail ||
                        "Completed formal Z3 equivalence and conflict analysis across rule versions."}
                    </p>

                    <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                      <KeyValueList
                        items={[
                          {
                            label: "Solver Status",
                            value: z3Result.status || "SAT",
                            mono: true,
                          },
                          {
                            label: "Satisfiable",
                            value: z3Result.satisfiable ? "true" : "false",
                            mono: true,
                          },
                          {
                            label: "Conflicting Rules",
                            value:
                              z3Result.conflictingRuleIds.length > 0
                                ? z3Result.conflictingRuleIds.join(", ")
                                : "None",
                            mono: true,
                          },
                        ]}
                      />
                    </div>

                    <TraceDisclosure
                      label="Witness Model & Solver Output"
                      badge="JSON"
                      defaultOpen
                    >
                      <pre className="scroll-thin max-h-64 overflow-auto font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                        {JSON.stringify(
                          {
                            witnessModel: z3Result.witnessModel,
                            regressionWitness: z3Result.regressionWitness,
                          },
                          null,
                          2
                        )}
                      </pre>
                    </TraceDisclosure>
                  </div>
                ) : (
                  <SectionEmpty message='Click "Analyze Rule (Z3)" on the left to check whether two rule versions contradict each other and inspect witness models.' />
                )}
              </WorkbenchPane>
            </>
          }
        />
      ) : (
        <SplitPaneLayout
          ratio="5/7"
          left={
            <WorkbenchPane
              title="Z3 Fact Remediation"
              subtitle="Compute the minimal change to loan facts needed to satisfy a rule version"
              icon={<Wrench className="h-4 w-4" aria-hidden="true" />}
            >
              <form onSubmit={(e) => void handleRemediate(e)} className="space-y-3.5">
                <FieldGroup
                  label="Rule Version ID"
                  htmlFor="z3-ver"
                  hint="UUID of the target rule version to satisfy."
                >
                  <input
                    id="z3-ver"
                    value={remediateVersionId}
                    onChange={(e) => setRemediateVersionId(e.target.value)}
                    placeholder="Paste rule version UUID"
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>

                <CodeEditorField
                  id="z3-facts"
                  label="Loan Facts JSON"
                  language="JSON"
                  rows={8}
                  value={remediateFactsJson}
                  onChange={setRemediateFactsJson}
                  statusText={remediateFactsValid ? "Valid JSON" : "Invalid JSON"}
                  statusTone={remediateFactsValid ? "valid" : "error"}
                  hint="Field operating_state is held immutable during solver search."
                />

                <div className="flex items-center justify-end border-t border-[var(--wb-border-subtle)] pt-3">
                  <button
                    type="submit"
                    disabled={busy || !remediateVersionId.trim() || !remediateFactsValid}
                    className={BTN_PRIMARY}
                  >
                    <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Suggest Smallest Fix</span>
                  </button>
                </div>
              </form>
            </WorkbenchPane>
          }
          right={
            <WorkbenchPane
              title="Z3 Remediation Result"
              subtitle="Minimal compliant witness model and recommended fact adjustments"
              icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
              actions={
                remediateRes ? (
                  <VerdictPill status={remediateRes.status || "SAT"} />
                ) : undefined
              }
            >
              {remediateRes ? (
                <div className="wb-item-enter space-y-3">
                  {remediateRes.detail && (
                    <p className="text-xs leading-relaxed text-[var(--wb-ink)]">
                      {remediateRes.detail}
                    </p>
                  )}

                  {Object.keys(remediateRes.recommendedChanges ?? {}).length > 0 && (
                    <div className="rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] p-3 text-xs text-[var(--wb-pass-ink)]">
                      <p className="font-semibold">Recommended Fact Adjustments</p>
                      <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
                        {Object.entries(remediateRes.recommendedChanges).map(
                          ([field, delta]) => (
                            <li key={field}>
                              {field}: {JSON.stringify(delta.from)} →{" "}
                              {JSON.stringify(delta.to)}
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  )}

                  <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)]">
                    <div className="border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-1.5 font-mono text-[11px] font-semibold text-[var(--wb-ink-2)]">
                      Witness Model &amp; Remediated Facts JSON
                    </div>
                    <pre className="scroll-thin max-h-80 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                      {JSON.stringify(remediateRes, null, 2)}
                    </pre>
                  </div>
                </div>
              ) : (
                <SectionEmpty message='Enter a Rule Version ID and loan facts JSON on the left, then click "Suggest Smallest Fix" to compute minimal compliant adjustments.' />
              )}
            </WorkbenchPane>
          }
        />
      )}
    </div>
  );
}
