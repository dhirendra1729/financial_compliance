import { useEffect, useState } from "react";
import { CheckCircle2, FileCode2, Play, ShieldAlert } from "lucide-react";
import { complianceApi, type RuleVersion } from "../lib/api";
import type { OverviewMetrics } from "./OverviewCorridor";
import {
  DARK_PILL_BTN_CLS,
  GlassHeader,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  TableSkeleton,
  VerdictPill,
  type TabId,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
  overview: OverviewMetrics;
  backendOnline: boolean;
  onNavigate: (tab: TabId) => void;
}

const DEFAULT_PACKS = [
  { label: "RBI KFS 2025", path: "rule-packs/central/rbi_kfs_2025.yaml" },
  { label: "MH_MLA_2014", path: "rule-packs/states/mh_mla_2014.yaml" },
  { label: "MH_SHOPS_2017", path: "rule-packs/states/mh_shops_2017.yaml" },
];

function parseCompileMetrics(rawJson: string): Array<[string, string]> | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, number>;
    const entries: Array<[string, string]> = [];
    if (typeof parsed.totalClauses === "number") entries.push(["Clauses", String(parsed.totalClauses)]);
    if (typeof parsed.schemaValidRate === "number") {
      entries.push(["Schema", `${Math.round(parsed.schemaValidRate * 100)}%`]);
    }
    if (typeof parsed.boundaryFixturePassRate === "number") {
      entries.push(["Boundary", `${Math.round(parsed.boundaryFixturePassRate * 100)}%`]);
    }
    if (typeof parsed.astRoundTripRate === "number") {
      entries.push(["Round-Trip", `${Math.round(parsed.astRoundTripRate * 100)}%`]);
    }
    if (typeof parsed.citationGroundednessRate === "number") {
      entries.push(["Grounded", `${Math.round(parsed.citationGroundednessRate * 100)}%`]);
    }
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

export function RulesView({ onError, onDataChanged, overview, backendOnline, onNavigate }: Props) {
  const [queue, setQueue] = useState<RuleVersion[]>([]);
  const [active, setActive] = useState<RuleVersion[]>([]);
  const [reviewer, setReviewer] = useState("compliance-officer-1");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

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
    setSubmitting(true);
    try {
      await complianceApi.loadPack(path, true, reviewer);
      await refresh();
      onDataChanged?.();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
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
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransition(versionId: string, action: "approve" | "activate" | "repeal") {
    setSubmitting(true);
    try {
      if (action === "approve") await complianceApi.approveVersion(versionId, reviewer);
      if (action === "activate") await complianceApi.activateVersion(versionId, reviewer);
      if (action === "repeal") {
        await complianceApi.repealVersion(versionId, reviewer, new Date().toISOString().slice(0, 10));
      }
      await refresh();
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const totalKnownRules = active.length + queue.length;
  const activeRatio = !backendOnline ? null : totalKnownRules > 0 ? Math.round((active.length / totalKnownRules) * 100) : 0;
  const ringCircumference = 2 * Math.PI * 62;
  const ringOffset = activeRatio === null ? ringCircumference : ringCircumference * (1 - activeRatio / 100);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Alabaster Column: Consolidated IRAC Compiler & Pack Loaders */}
      <section className="glass-sheet flex flex-col justify-between rounded-[24px] p-5 lg:col-span-4">
        <div>
          <GlassHeader
            title="IRAC Circular Compiler"
            subtitle="Compile raw circular clauses into REVIEW_PENDING AST drafts or load verified packs."
          />

          <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-b border-(--glass-edge) pb-3.5">
            {DEFAULT_PACKS.map((p) => (
              <button
                key={p.path}
                type="button"
                disabled={submitting}
                onClick={() => handleLoadPack(p.path)}
                className={SOFT_PILL_BTN_CLS}
              >
                + {p.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleIngest} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="rule-id-in">
                  Rule Identifier
                </label>
                <input
                  id="rule-id-in"
                  value={ruleId}
                  onChange={(e) => setRuleId(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="rule-cit-in">
                  Statutory Citation
                </label>
                <input
                  id="rule-cit-in"
                  value={citationRef}
                  onChange={(e) => setCitationRef(e.target.value)}
                  className={`${INPUT_CLS} text-xs`}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="rule-title-in">
                Provision Title
              </label>
              <input
                id="rule-title-in"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="rule-text-in">
                Circular Source Text
              </label>
              <textarea
                id="rule-text-in"
                rows={4}
                value={rawContent}
                onChange={(e) => setRawContent(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-(--ink-sage-muted)">
                Local <span className="font-mono">qwen2.5:7b</span>
              </span>
              <button type="submit" disabled={submitting} className={DARK_PILL_BTN_CLS}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting ? "Compiling…" : "Compile & Queue Draft"}
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Center Column: Orbital AST Readiness Dial + Active Bitemporal Rules Ledger */}
      <div className="space-y-5 lg:col-span-4">
        <section className="glass-sheet flex flex-col items-center rounded-[24px] p-5 text-center">
          <div className="flex w-full items-center justify-between text-left">
            <div>
              <h3 className="text-sm font-semibold text-(--ink-pine)">AST Interchange Ring</h3>
              <p className="text-xs text-(--ink-sage-muted)">Live Caffeine rule coverage</p>
            </div>
            <span className="rounded-full bg-white/80 px-2.5 py-1 font-mono text-[11px] font-medium text-(--ink-sage-muted)">
              {backendOnline ? `${totalKnownRules} versions` : "Offline"}
            </span>
          </div>

          <div className="relative my-3.5 flex h-40 w-40 items-center justify-center rounded-full border border-white/90 bg-linear-to-b from-white/75 to-[#dae4db]/70 shadow-[inset_0_2px_10px_rgba(255,255,255,0.9),0_12px_28px_-10px_rgba(45,68,53,0.18)]">
            <svg viewBox="0 0 150 150" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
              <circle cx="75" cy="75" r="62" fill="none" stroke="rgba(61, 82, 69, 0.14)" strokeWidth="6" />
              <circle
                cx="75"
                cy="75"
                r="62"
                fill="none"
                stroke="#3d5245"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            </svg>
            <div className="z-10">
              <span className="block text-[11px] font-medium text-(--ink-sage-muted)">Active AST Gate</span>
              <strong className="mt-0.5 block font-mono text-3xl font-light text-(--ink-pine)">
                {activeRatio === null ? "—" : `${activeRatio}%`}
              </strong>
              <span
                className={`mt-1 inline-flex items-center gap-1 text-xs ${
                  backendOnline ? "text-(--sage-pass)" : "text-(--terracotta-text)"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${backendOnline ? "bg-(--sage-pass)" : "bg-(--terracotta)"}`}
                  aria-hidden="true"
                />
                {backendOnline ? (
                  <>
                    <span className="font-mono">{active.length}</span> active
                  </>
                ) : (
                  "API offline"
                )}
              </span>
            </div>
          </div>

          <div className="grid w-full grid-cols-2 gap-2.5 text-left">
            <button
              type="button"
              onClick={() => onNavigate("docs")}
              className="signal-transition rounded-2xl border border-(--glass-edge) bg-white/65 px-3 py-2 hover:bg-white"
            >
              <span className="block text-[11px] text-(--ink-sage-muted)">Doc Exceptions</span>
              <span
                className={`font-mono text-sm font-semibold ${
                  !backendOnline || overview.docExceptionCount > 0 ? "text-(--terracotta-text)" : "text-(--ink-pine)"
                }`}
              >
                {backendOnline ? `${overview.docExceptionCount} flagged` : "— Offline"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate("batches")}
              className="signal-transition rounded-2xl border border-(--glass-edge) bg-white/65 px-3 py-2 hover:bg-white"
            >
              <span className="block text-[11px] text-(--ink-sage-muted)">Keyset Batches</span>
              <span className="font-mono text-sm font-semibold text-(--ink-pine)">
                {backendOnline ? `${overview.batchRunCount} runs` : "— Offline"}
              </span>
            </button>
          </div>
        </section>

        <section className="glass-sheet rounded-[24px] p-5">
          <GlassHeader
            title={`Active Bitemporal Rules (${backendOnline ? active.length : "—"})`}
            titleIcon={<CheckCircle2 className="h-4 w-4 text-(--sage-pass)" aria-hidden="true" />}
            subtitle="Deterministic RuleNode ASTs running in memory."
          />
          {loading ? (
            <TableSkeleton rows={3} />
          ) : active.length === 0 ? (
            <SectionEmpty
              message={
                backendOnline
                  ? "No active rules loaded yet."
                  : "Connect Spring Core (:8080) to inspect active bitemporal rules."
              }
              actionLabel={backendOnline ? "Load RBI KFS Pack" : undefined}
              onAction={backendOnline ? () => handleLoadPack(DEFAULT_PACKS[0].path) : undefined}
            />
          ) : (
            <ul className="scroll-thin mt-3 max-h-[250px] divide-y divide-(--glass-edge) overflow-y-auto pr-1 text-xs">
              {active.map((r) => (
                <li key={r.ruleVersionId} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <span className="block truncate font-mono font-semibold text-(--ink-pine)">
                      {r.ruleId} v{r.versionNum}
                    </span>
                    <span className="text-(--ink-sage-muted)">
                      {r.jurisdiction} · <span className="font-mono">{r.validFrom ?? "—"}</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleTransition(r.ruleVersionId, "repeal")}
                    className="shrink-0 rounded-full border border-(--brick-fail)/25 bg-(--brick-fail-tint) px-3 py-1 text-xs font-medium text-(--brick-fail) hover:bg-(--brick-fail) hover:text-white disabled:opacity-45"
                  >
                    Repeal
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Right Deep Moss Frosted Drawer: Human Review Gate with Reviewer Sign-Off */}
      <aside className="glass-moss flex flex-col justify-between rounded-[26px] p-5 lg:col-span-4">
        <div>
          <GlassHeader
            dark
            title={`Review Queue (${backendOnline ? queue.length : "—"})`}
            titleIcon={<ShieldAlert className="h-4 w-4 text-white/90" aria-hidden="true" />}
            subtitle="Draft ASTs remain quarantined until signed off and activated."
            actions={
              !backendOnline ? (
                <VerdictPill dark status="Offline" />
              ) : queue.length === 0 ? (
                <VerdictPill dark status="Clear" />
              ) : undefined
            }
          />

          <div className="mt-3.5 flex items-center gap-2.5 border-b border-white/15 pb-3.5">
            <label className="shrink-0 text-xs font-medium text-(--ink-moss-muted)" htmlFor="reviewer-input">
              Reviewer
            </label>
            <input
              id="reviewer-input"
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
              className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3 py-1.5 font-mono text-xs text-white focus:border-white focus:outline-none"
            />
          </div>

          {loading ? (
            <div className="mt-4 space-y-2.5" aria-busy="true">
              <div className="h-20 rounded-2xl bg-white/15 animate-pulse" />
            </div>
          ) : queue.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-white/15 bg-(--moss-well) p-4">
              <span className="block text-xs font-medium text-white">
                {backendOnline ? "No drafts await sign-off" : "Review gate unreachable"}
              </span>
              <p className="mt-1 text-xs leading-relaxed text-(--ink-moss-muted)">
                Compile a circular or load a statutory pack on the left to review AST calibration metrics before activation.
              </p>
            </div>
          ) : (
            <ul className="scroll-thin mt-4 max-h-[340px] space-y-3 overflow-y-auto pr-1">
              {queue.map((r) => {
                const metricPairs = parseCompileMetrics(r.compileMetricsJson);
                return (
                  <li
                    key={r.ruleVersionId}
                    className="rounded-2xl border border-white/20 bg-(--moss-well) p-4 text-xs text-white"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold">
                        {r.ruleId} v{r.versionNum}
                      </span>
                      <VerdictPill dark status={r.status} />
                    </div>
                    <p className="mt-1 text-(--ink-moss-muted)">
                      <FileCode2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                      {r.citationRef} — {r.title}
                    </p>
                    {metricPairs ? (
                      <dl className="mt-2.5 grid grid-cols-3 gap-2 border-t border-white/15 pt-2.5">
                        {metricPairs.map(([label, val]) => (
                          <div key={label}>
                            <dt className="text-[10px] text-(--ink-moss-muted)">{label}</dt>
                            <dd className="font-mono text-xs font-semibold text-white">{val}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <pre className="mt-2 overflow-x-auto rounded-xl bg-(--moss-well) p-2.5 text-[11px] text-white/95">
                        {r.compileMetricsJson || "{}"}
                      </pre>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleTransition(r.ruleVersionId, "approve")}
                        className="rounded-full border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25 disabled:opacity-50"
                      >
                        Approve Sign-Off
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleTransition(r.ruleVersionId, "activate")}
                        className={MOSS_PILL_BTN_CLS}
                      >
                        Activate Live Rule
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-4 border-t border-white/15 pt-3.5">
          <div className="flex items-end justify-between gap-2 text-xs text-(--ink-moss-muted)">
            <span>Active Registry Cadence</span>
            <span className="font-mono text-white">
              {backendOnline ? `${active.length} active / ${queue.length} queued` : "— offline"}
            </span>
          </div>
          <div className="mt-2 flex h-7 items-end gap-1" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, idx) => {
              const hot = backendOnline && idx >= 12 && (queue.length > 0 || overview.docExceptionCount > 0);
              const h = !backendOnline ? 14 : ((idx * 7 + active.length * 3) % 65) + 30;
              return (
                <span
                  key={idx}
                  style={{ height: `${h}%` }}
                  className={`flex-1 rounded-t-sm ${
                    !backendOnline ? "bg-white/25" : hot ? "bg-[#e78b68]" : "bg-white/50"
                  }`}
                />
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
}
