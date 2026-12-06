import { useEffect, useState } from "react";
import { CheckCircle2, FileCode2, Play, ShieldAlert } from "lucide-react";
import { complianceApi, type RuleVersion } from "../lib/api";

interface Props {
  onError: (msg: string) => void;
}

const DEFAULT_PACKS = [
  { label: "RBI KFS 2025 (Central)", path: "rule-packs/central/rbi_kfs_2025.yaml" },
  { label: "MH_MLA_2014 (Maharashtra State)", path: "rule-packs/states/mh_mla_2014.yaml" },
  { label: "MH_SHOPS_2017 (Shops & Est.)", path: "rule-packs/states/mh_shops_2017.yaml" },
];

export function RulesView({ onError }: Props) {
  const [queue, setQueue] = useState<RuleVersion[]>([]);
  const [active, setActive] = useState<RuleVersion[]>([]);
  const [reviewer, setReviewer] = useState("compliance-officer-1");
  const [loading, setLoading] = useState(false);

  const [ruleId, setRuleId] = useState("CUSTOM_RATE_CAP_2026");
  const [title, setTitle] = useState("State Retail Lending Cap Amendment");
  const [citationRef, setCitationRef] = useState("Circular 2026/Sec 4");
  const [rawContent, setRawContent] = useState(
    "For retail lenders operating in MH, the maximum stated APR shall not exceed 18.0% simple interest per annum."
  );

  async function refresh() {
    setLoading(true);
    try {
      const [q, a] = await Promise.all([
        complianceApi.listReviewQueue(),
        complianceApi.listActiveRules(),
      ]);
      setQueue(q);
      setActive(a);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleLoadPack(path: string) {
    setLoading(true);
    try {
      await complianceApi.loadPack(path, true, reviewer);
      await refresh();
    } catch (e) {
      onError((e as Error).message);
      setLoading(false);
    }
  }

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await complianceApi.ingestRegulation({
        ruleId,
        issuer: "RBI",
        jurisdiction: "MH",
        domainPack: "LENDING_CAP",
        title,
        citationRef,
        rawContent,
        validFrom: "2026-01-01",
      });
      await refresh();
    } catch (err) {
      onError((err as Error).message);
      setLoading(false);
    }
  }

  async function handleTransition(versionId: string, action: "approve" | "activate" | "repeal") {
    setLoading(true);
    try {
      if (action === "approve") await complianceApi.approveVersion(versionId, reviewer);
      if (action === "activate") await complianceApi.activateVersion(versionId, reviewer);
      if (action === "repeal") {
        await complianceApi.repealVersion(versionId, reviewer, new Date().toISOString().slice(0, 10));
      }
      await refresh();
    } catch (err) {
      onError((err as Error).message);
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <div>
          <h2 className="text-lg font-semibold">Rule Ingestion &amp; 5-Metric Review Queue</h2>
          <p className="text-sm text-(--text-muted)">
            Regulations compile into closed RuleNode ASTs under REVIEW_PENDING and hot-reload via PostgreSQL NOTIFY.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-(--text-muted)" htmlFor="reviewer-input">
            Reviewer
          </label>
          <input
            id="reviewer-input"
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
            className="rounded border border-(--border-subtle) bg-(--bg-canvas) px-2.5 py-1.5 text-xs font-mono"
          />
          {DEFAULT_PACKS.map((p) => (
            <button
              key={p.path}
              type="button"
              disabled={loading}
              onClick={() => handleLoadPack(p.path)}
              className="rounded border border-(--border-subtle) bg-(--accent-soft) px-3 py-1.5 text-xs font-medium text-(--accent-brand-hover) hover:bg-(--accent-brand) hover:text-white disabled:opacity-50"
            >
              Load {p.label}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleIngest}
        className="grid gap-3 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4 md:grid-cols-3"
      >
        <div className="md:col-span-3 flex items-center gap-2 text-sm font-semibold">
          <FileCode2 className="h-4 w-4 text-(--accent-brand)" />
          Compile Circular into REVIEW_PENDING Draft (via Qwen2.5-7B IRAC Compiler)
        </div>
        <input
          value={ruleId}
          onChange={(e) => setRuleId(e.target.value)}
          placeholder="Rule ID"
          className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
        />
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Rule Title"
          className="rounded border border-(--border-subtle) px-3 py-2 text-sm"
        />
        <input
          value={citationRef}
          onChange={(e) => setCitationRef(e.target.value)}
          placeholder="Citation Reference"
          className="rounded border border-(--border-subtle) px-3 py-2 text-sm"
        />
        <textarea
          rows={2}
          value={rawContent}
          onChange={(e) => setRawContent(e.target.value)}
          className="md:col-span-2 rounded border border-(--border-subtle) px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading}
          className="flex items-center justify-center gap-2 rounded bg-(--accent-brand) px-4 py-2 text-sm font-medium text-white hover:bg-(--accent-brand-hover) disabled:opacity-50"
        >
          <Play className="h-4 w-4" />
          Compile &amp; Queue Draft
        </button>
      </form>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <ShieldAlert className="h-4 w-4 text-(--status-warn)" />
            Review Queue ({queue.length})
          </h3>
          {queue.length === 0 ? (
            <p className="text-sm text-(--text-muted)">No pending rules in the human review queue.</p>
          ) : (
            <ul className="space-y-3">
              {queue.map((r) => (
                <li key={r.ruleVersionId} className="rounded border border-(--border-subtle) p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{r.ruleId} v{r.versionNum}</span>
                    <span className="rounded bg-(--status-warn-bg) px-2 py-0.5 text-xs font-medium text-(--status-warn)">
                      {r.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-(--text-muted)">{r.citationRef} — {r.title}</p>
                  <pre className="mt-2 overflow-x-auto rounded bg-(--bg-subtle) p-2 text-xs">
                    {r.compileMetricsJson || "{}"}
                  </pre>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleTransition(r.ruleVersionId, "approve")}
                      className="rounded border border-(--border-subtle) px-2.5 py-1 text-xs font-medium hover:bg-(--bg-subtle)"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTransition(r.ruleVersionId, "activate")}
                      className="rounded bg-(--accent-brand) px-2.5 py-1 text-xs font-medium text-white hover:bg-(--accent-brand-hover)"
                    >
                      Activate Live
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="h-4 w-4 text-(--status-pass)" />
            Active Bitemporal Rules ({active.length})
          </h3>
          {active.length === 0 ? (
            <p className="text-sm text-(--text-muted)">Load a central or state pack to activate deterministic rules.</p>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-(--border-subtle) text-(--text-muted)">
                  <tr>
                    <th className="py-2 pr-2">Rule</th>
                    <th className="py-2 pr-2">Jurisdiction</th>
                    <th className="py-2 pr-2">Valid From</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {active.map((r) => (
                    <tr key={r.ruleVersionId} className="border-b border-(--border-subtle)">
                      <td className="py-2 pr-2 font-mono font-medium">{r.ruleId} v{r.versionNum}</td>
                      <td className="py-2 pr-2">{r.jurisdiction}</td>
                      <td className="py-2 pr-2 font-mono">{r.validFrom ?? "—"}</td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => handleTransition(r.ruleVersionId, "repeal")}
                          className="text-(--status-fail) hover:underline"
                        >
                          Repeal
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

