import { useEffect, useState } from "react";
import { GitCompare, Sparkles } from "lucide-react";
import {
  complianceApi,
  type ChangeDiffItem,
  type ChangeDiffRun,
} from "../lib/api";

interface Props {
  onError: (msg: string) => void;
}

export function ChangeDiffView({ onError }: Props) {
  const [diffs, setDiffs] = useState<ChangeDiffRun[]>([]);
  const [items, setItems] = useState<ChangeDiffItem[]>([]);
  const [ruleId, setRuleId] = useState("MH_MLA_2014_S2_14_S31");
  const [fromVer, setFromVer] = useState(1);
  const [toVer, setToVer] = useState(2);
  const [companyId, setCompanyId] = useState("");
  const [z3Result, setZ3Result] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      setDiffs(await complianceApi.listDiffs());
    } catch (e) {
      onError((e as Error).message);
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

  async function loadDiff(diffId: string) {
    try {
      const detail = await complianceApi.getDiffDetail(diffId);
      setItems(detail.items);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleRunDiff} className="grid gap-3 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4 md:grid-cols-5">
        <div className="md:col-span-5 flex items-center gap-2 text-sm font-semibold">
          <GitCompare className="h-4 w-4 text-(--accent-brand)" />
          Cross-Surface Amendment Change-Diff &amp; Z3 Formal Verification
        </div>
        <input
          value={ruleId}
          onChange={(e) => setRuleId(e.target.value)}
          placeholder="Rule ID"
          className="md:col-span-2 rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
        />
        <input
          type="number"
          min={1}
          value={fromVer}
          onChange={(e) => setFromVer(Number(e.target.value))}
          placeholder="From Ver"
          className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
        />
        <input
          type="number"
          min={1}
          value={toVer}
          onChange={(e) => setToVer(Number(e.target.value))}
          placeholder="To Ver"
          className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
        />
        <input
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          placeholder="Company Filter (opt)"
          className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
        />
        <div className="md:col-span-5 flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded bg-(--accent-brand) px-4 py-2 text-sm font-medium text-white hover:bg-(--accent-brand-hover) disabled:opacity-50"
          >
            Re-Run Docs &amp; Keyset Batch Diff
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleAnalyzeZ3}
            className="inline-flex items-center gap-1.5 rounded border border-(--border-subtle) px-4 py-2 text-sm font-medium hover:bg-(--bg-subtle)"
          >
            <Sparkles className="h-4 w-4 text-(--accent-brand)" />
            Z3 Consistency &amp; Divergence Check
          </button>
        </div>
      </form>

      {z3Result && (
        <div className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="mb-2 text-sm font-semibold">Z3 Solver Result</h3>
          <pre className="overflow-x-auto rounded bg-(--bg-subtle) p-3 text-xs">
            {JSON.stringify(z3Result, null, 2)}
          </pre>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="mb-3 text-sm font-semibold">Diff Runs ({diffs.length})</h3>
          {diffs.length === 0 ? (
            <p className="text-sm text-(--text-muted)">No cross-surface change-diffs executed yet.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {diffs.map((d) => (
                <li key={d.diffId} className="flex items-center justify-between rounded border border-(--border-subtle) p-2.5">
                  <div>
                    <span className="font-mono font-semibold">{d.ruleId}</span> v{d.fromVersion} {"->"} v{d.toVersion}
                    <p className="text-(--text-muted)">
                      Docs: {d.totalDocDiffs} · Batch: {d.totalBatchDiffs} · Changed: <strong>{d.changedCount}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadDiff(d.diffId)}
                    className="rounded border border-(--border-subtle) px-2.5 py-1 hover:bg-(--bg-subtle)"
                  >
                    Inspect
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="mb-3 text-sm font-semibold">Delta Items ({items.length})</h3>
          {items.length === 0 ? (
            <p className="text-sm text-(--text-muted)">Run or select a change-diff to inspect verdict transitions.</p>
          ) : (
            <ul className="max-h-96 space-y-2 overflow-y-auto text-xs">
              {items.map((it) => (
                <li key={it.itemId} className="rounded border border-(--border-subtle) p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold">{it.surface} · {it.ruleId}</span>
                    <span
                      className={`rounded px-2 py-0.5 font-medium ${
                        it.changed
                          ? "bg-(--status-fail-bg) text-(--status-fail)"
                          : "bg-(--status-pass-bg) text-(--status-pass)"
                      }`}
                    >
                      {it.deltaSummary}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-(--text-muted)">
                    Parent {it.sourceRefId.slice(0, 8)} {"->"} Child {it.newRefId.slice(0, 8)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

