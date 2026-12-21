import { useEffect, useState } from "react";
import { GitCompare, Sparkles, Wrench } from "lucide-react";
import {
  complianceApi,
  type ChangeDiffItem,
  type ChangeDiffRun,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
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

export function ChangeDiffView({ onError, onDataChanged }: Props) {
  const [diffs, setDiffs] = useState<ChangeDiffRun[]>([]);
  const [items, setItems] = useState<ChangeDiffItem[]>([]);
  const [ruleId, setRuleId] = useState("ITEST_MH_MLA_CAP");
  const [fromVer, setFromVer] = useState(1);
  const [toVer, setToVer] = useState(2);
  const [companyId, setCompanyId] = useState("");
  const [z3Result, setZ3Result] = useState<Record<string, unknown> | null>(null);
  const [remediateVersionId, setRemediateVersionId] = useState("");
  const [remediateFactsJson, setRemediateFactsJson] = useState(
    '{"operating_state":"MH","interest_rate_pct":18.0}'
  );
  const [remediateRes, setRemediateRes] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      setDiffs(await complianceApi.listDiffs());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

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
      setZ3Result(await complianceApi.analyzeRuleZ3(ruleId, Number(fromVer), Number(toVer)));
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
    try {
      const detail = await complianceApi.getDiffDetail(diffId);
      setItems(detail.items);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <WorkspaceSplit
      ratio="7/5"
      primary={
        <>
          <SurfaceCard
            title="Compare Rule Versions"
            highlightWord="Rule Versions"
            subtitle="See how a rule change affects saved documents and customer batches before going live."
          >
            <form onSubmit={handleRunDiff} className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <FieldGroup label="Rule Code" htmlFor="diff-rule">
                    <input
                      id="diff-rule"
                      value={ruleId}
                      onChange={(e) => setRuleId(e.target.value)}
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>
                </div>
                <div className="sm:col-span-2">
                  <FieldGroup label="Old Ver" htmlFor="diff-v1">
                    <input
                      id="diff-v1"
                      type="number"
                      min={1}
                      value={fromVer}
                      onChange={(e) => setFromVer(Number(e.target.value))}
                      className={`${INPUT_CLS} font-mono text-xs`}
                    />
                  </FieldGroup>
                </div>
                <div className="sm:col-span-2">
                  <FieldGroup label="New Ver" htmlFor="diff-v2">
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
                <div className="sm:col-span-3">
                  <FieldGroup label="Company (optional)" htmlFor="diff-co">
                    <input
                      id="diff-co"
                      value={companyId}
                      onChange={(e) => setCompanyId(e.target.value)}
                      placeholder="All companies"
                      className={`${INPUT_CLS} text-xs`}
                    />
                  </FieldGroup>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button type="submit" disabled={busy} className={DARK_PILL_BTN_CLS}>
                  <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                  Compare Versions
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAnalyzeZ3}
                  className={SOFT_PILL_BTN_CLS}
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                  Check for Conflicts
                </button>
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard
            title={`Past Comparisons (${diffs.length})`}
            highlightWord="Comparisons"
            subtitle={items.length > 0 ? `${items.length} changed items loaded.` : undefined}
            bodyClassName="space-y-4 p-5"
          >
            {loading ? (
              <TableSkeleton rows={3} />
            ) : diffs.length === 0 ? (
              <SectionEmpty message="No rule comparisons run yet." />
            ) : (
              <div className="ft-table-wrap scroll-thin rounded-xl">
                <table className="ft-table">
                  <thead>
                    <tr>
                      <th>Rule &amp; Versions</th>
                      <th>Docs / Rows</th>
                      <th>Changed</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffs.map((d) => (
                      <tr key={d.diffId}>
                        <td className="font-mono font-bold text-slate-900">
                          {d.ruleId} (v{d.fromVersion} → v{d.toVersion})
                        </td>
                        <td className="font-mono text-xs font-semibold text-slate-600">
                          {d.totalDocDiffs} / {d.totalBatchDiffs}
                        </td>
                        <td>
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-bold ring-1 ${
                              d.changedCount > 0
                                ? "bg-[#FEF2F2] text-[#991B1B] ring-[#FECACA]"
                                : "bg-[#ECFDF5] text-[#065F46] ring-[#A7F3D0]"
                            }`}
                          >
                            {d.changedCount}
                          </span>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => loadDiff(d.diffId)}
                            className="inline-flex min-h-[36px] cursor-pointer items-center rounded-full border border-blue-200 bg-[#EFF6FF] px-3 py-1 text-xs font-bold text-[#1D4ED8] hover:bg-blue-100"
                          >
                            View Changes
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {items.length > 0 && (
              <TraceDisclosure
                label={`Changed Items (${items.length})`}
                badge="RESULTS"
                defaultOpen
              >
                <ul className="scroll-thin max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs">
                  {items.map((it) => (
                    <li key={it.itemId} className="wb-item-enter py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900">
                          {it.surface} · {it.ruleId}
                        </span>
                        <VerdictPill
                          status={it.changed ? it.newVerdict : `${it.oldVerdict} (UNCHANGED)`}
                        />
                      </div>
                      <p className="mt-1 text-slate-600">{it.deltaSummary}</p>
                    </li>
                  ))}
                </ul>
              </TraceDisclosure>
            )}
          </SurfaceCard>
        </>
      }
      secondary={
        <>
          <SurfaceCard
            title="Conflict Check"
            highlightWord="Conflict"
            actions={
              z3Result ? (
                <VerdictPill status={String(z3Result.status ?? "SAT")} />
              ) : undefined
            }
          >
            {z3Result ? (
              <div className="wb-item-enter space-y-3">
                <p className="text-xs leading-relaxed text-slate-700">
                  {String(
                    z3Result.summary ??
                      z3Result.message ??
                      "Finished checking whether these rule versions contradict each other."
                  )}
                </p>
                <TraceDisclosure label="Technical details">
                  <pre className="max-h-64 overflow-x-auto font-mono text-xs font-medium text-slate-800">
                    {JSON.stringify(z3Result, null, 2)}
                  </pre>
                </TraceDisclosure>
              </div>
            ) : (
              <SectionEmpty message='Click "Check for Conflicts" on the left to test if two rule versions contradict each other.' />
            )}
          </SurfaceCard>

          <SurfaceCard
            title="Smallest Fix Finder"
            highlightWord="Fix"
            subtitle="Test sample loan numbers to see the smallest adjustment needed to pass."
          >
            <TraceDisclosure label="Open fix calculator (advanced)">
              <form onSubmit={handleRemediate} className="space-y-3 pt-1">
                <FieldGroup label="Rule Version ID" htmlFor="z3-ver">
                  <input
                    id="z3-ver"
                    value={remediateVersionId}
                    onChange={(e) => setRemediateVersionId(e.target.value)}
                    placeholder="Paste rule version ID"
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
                <FieldGroup label="Loan Details (JSON)" htmlFor="z3-facts">
                  <textarea
                    id="z3-facts"
                    rows={3}
                    value={remediateFactsJson}
                    onChange={(e) => setRemediateFactsJson(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
                <button
                  type="submit"
                  disabled={busy || !remediateVersionId.trim()}
                  className={MOSS_PILL_BTN_CLS}
                >
                  <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                  Suggest Smallest Fix
                </button>
              </form>
              {remediateRes && (
                <div className="mt-4">
                  <TraceDisclosure label="Suggested adjustments" defaultOpen>
                    <pre className="max-h-56 overflow-x-auto font-mono text-xs font-medium text-slate-800">
                      {JSON.stringify(remediateRes, null, 2)}
                    </pre>
                  </TraceDisclosure>
                </div>
              )}
            </TraceDisclosure>
          </SurfaceCard>
        </>
      }
    />
  );
}
