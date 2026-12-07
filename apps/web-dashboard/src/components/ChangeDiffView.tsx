import { useEffect, useState } from "react";
import { GitCompare, Sparkles, Wrench } from "lucide-react";
import {
  complianceApi,
  type ChangeDiffItem,
  type ChangeDiffRun,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  GlassHeader,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  TableSkeleton,
  VerdictPill,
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
        await complianceApi.remediateFactsZ3(remediateVersionId.trim(), parsedFacts, ["operating_state"])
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
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Alabaster Parameter Card & Diff Ledger */}
      <div className="space-y-5 lg:col-span-7">
        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title="Amendment Replay & Cross-Surface Diff"
            subtitle="Re-evaluates pinned document facts and Keyset batches cleanly into linked child rows without mutating historical v1 verdicts."
          />
          <form onSubmit={handleRunDiff} className="mt-4 space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="diff-rule">
                  Rule Identifier
                </label>
                <input
                  id="diff-rule"
                  value={ruleId}
                  onChange={(e) => setRuleId(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="diff-v1">
                  Baseline Ver
                </label>
                <input
                  id="diff-v1"
                  type="number"
                  min={1}
                  value={fromVer}
                  onChange={(e) => setFromVer(Number(e.target.value))}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="diff-v2">
                  Amended Ver
                </label>
                <input
                  id="diff-v2"
                  type="number"
                  min={1}
                  value={toVer}
                  onChange={(e) => setToVer(Number(e.target.value))}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="diff-co">
                  Company (opt)
                </label>
                <input
                  id="diff-co"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  placeholder="All Entities"
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button type="submit" disabled={busy} className={DARK_PILL_BTN_CLS}>
                <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                Re-Run Docs &amp; Keyset Batch Diff
              </button>
              <button type="button" disabled={busy} onClick={handleAnalyzeZ3} className={SOFT_PILL_BTN_CLS}>
                <Sparkles className="h-3.5 w-3.5 text-(--terracotta-text)" aria-hidden="true" />
                Run Z3 Consistency &amp; Witness Check
              </button>
            </div>
          </form>
        </section>

        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title={`Diff Runs (${diffs.length}) & Verdict Transitions (${items.length})`}
            subtitle="Inspect v1 to v2 flips cleanly across saved evaluation histories."
          />
          {loading ? (
            <TableSkeleton rows={3} />
          ) : diffs.length === 0 ? (
            <SectionEmpty message="No cross-surface change-diffs executed yet." />
          ) : (
            <ul className="mt-3 divide-y divide-(--glass-edge) text-xs">
              {diffs.map((d) => (
                <li key={d.diffId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <span className="font-mono font-semibold text-(--ink-pine)">
                      {d.ruleId} (v{d.fromVersion} &rarr; v{d.toVersion})
                    </span>
                    <p className="mt-0.5 text-(--ink-sage-muted)">
                      Docs: <span className="font-mono">{d.totalDocDiffs}</span> · Batch:{" "}
                      <span className="font-mono">{d.totalBatchDiffs}</span> ·{" "}
                      <strong className={d.changedCount > 0 ? "text-(--terracotta-text)" : ""}>
                        <span className="font-mono">{d.changedCount}</span> Flipped
                      </strong>
                    </p>
                  </div>
                  <button type="button" onClick={() => loadDiff(d.diffId)} className={SOFT_PILL_BTN_CLS}>
                    Inspect Deltas
                  </button>
                </li>
              ))}
            </ul>
          )}

          {items.length > 0 && (
            <ul className="scroll-thin mt-4 max-h-72 divide-y divide-(--glass-edge) overflow-y-auto rounded-2xl border border-(--glass-edge) bg-white/60 text-xs">
              {items.map((it) => (
                <li key={it.itemId} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-(--ink-pine)">
                      {it.surface} · {it.ruleId}
                    </span>
                    <VerdictPill status={it.changed ? it.newVerdict : `${it.oldVerdict} (UNCHANGED)`} />
                  </div>
                  <p className="mt-1 font-mono text-(--ink-sage-muted)">
                    {it.deltaSummary} · Parent {it.sourceRefId.slice(0, 8)} / Child {it.newRefId.slice(0, 8)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Right Deep Moss Drawer: Z3 Solver Witness & MaxSMT Minimal Fix */}
      <aside className="glass-moss space-y-6 rounded-[26px] p-6 lg:col-span-5">
        <div>
          <GlassHeader
            dark
            title="Z3 Satisfiability & Divergence Witness"
            subtitle="Formal consistency analysis between baseline and candidate AST clauses."
            actions={z3Result ? <VerdictPill dark status={String(z3Result.status ?? "SAT")} /> : undefined}
          />
          {z3Result ? (
            <pre className="mt-3 overflow-x-auto rounded-2xl border border-white/15 bg-(--moss-well) p-3.5 font-mono text-xs text-white">
              {JSON.stringify(z3Result, null, 2)}
            </pre>
          ) : (
            <SectionEmpty
              dark
              message="Click “Run Z3 Consistency & Witness Check” to compute joint satisfiability and regression witnesses."
            />
          )}
        </div>

        <div className="border-t border-white/15 pt-5">
          <GlassHeader
            dark
            title="MaxSMT Minimal Remediation"
            subtitle="Computes the smallest parameter change restoring SAT compliance while locking immutable attributes."
          />
          <form onSubmit={handleRemediate} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-moss-muted)" htmlFor="z3-ver">
                Target Rule Version UUID
              </label>
              <input
                id="z3-ver"
                value={remediateVersionId}
                onChange={(e) => setRemediateVersionId(e.target.value)}
                placeholder="01a24c55..."
                className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3.5 py-2 font-mono text-xs text-white placeholder:text-white/75 focus:border-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-moss-muted)" htmlFor="z3-facts">
                Input Facts JSON
              </label>
              <textarea
                id="z3-facts"
                rows={3}
                value={remediateFactsJson}
                onChange={(e) => setRemediateFactsJson(e.target.value)}
                className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3.5 py-2 font-mono text-xs text-white focus:border-white focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !remediateVersionId.trim()}
              className={MOSS_PILL_BTN_CLS}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Compute Minimal Fix
            </button>
          </form>
          {remediateRes && (
            <pre className="mt-4 overflow-x-auto rounded-2xl border border-white/15 bg-(--moss-well) p-3.5 font-mono text-xs text-white">
              {JSON.stringify(remediateRes, null, 2)}
            </pre>
          )}
        </div>
      </aside>
    </div>
  );
}
