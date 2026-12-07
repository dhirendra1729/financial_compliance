import { RefreshCw } from "lucide-react";
import type { SystemHealth } from "../lib/api";
import { DARK_PILL_BTN_CLS, type TabId } from "./ui";

export interface OverviewMetrics {
  activeRulesCount: number;
  reviewQueueCount: number;
  docExceptionCount: number;
  batchRunCount: number;
  totalDiffChanges: number;
  chainCount: number;
  tesseraTreeSize: number | null;
  tesseraRootPrefix: string | null;
}

interface Props {
  metrics: OverviewMetrics;
  health: SystemHealth | null;
  tesseraOnline: boolean;
  onNavigate: (tab: TabId) => void;
  onHome?: () => void;
  onQuickLoadPacks: () => void;
  onRefresh: () => void;
  loadingOverview: boolean;
}

export function OverviewCorridor({
  metrics,
  health,
  tesseraOnline,
  onNavigate,
  onHome,
  onQuickLoadPacks,
  onRefresh,
  loadingOverview,
}: Props) {
  const backendOnline = health !== null;
  const reviewAlert = backendOnline && metrics.reviewQueueCount > 0;
  const exceptionCount = metrics.docExceptionCount + metrics.totalDiffChanges;
  const hasExceptions = backendOnline && exceptionCount > 0;
  const tesseraReady = tesseraOnline && metrics.tesseraTreeSize !== null;

  const rawCore = health?.status ?? health?.springCore;
  const coreUp = rawCore === "ok" || rawCore === "UP";
  const modelName = health?.pythonLlm?.model ?? "qwen2.5:7b";

  return (
    <section
      id="overview-interchange"
      aria-label="Regulatory Verification Overview"
      className="flex flex-col gap-4 border-b border-(--glass-edge) pb-4"
    >
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        {/* Studio Brand Identity */}
        <div className="flex items-center gap-3">
          {onHome ? (
            <button
              type="button"
              onClick={onHome}
              title="Back to overview landing page"
              aria-label="Back to Code-as-Auditor landing page"
              className="signal-transition flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-2xl bg-(--ink-pine) text-white shadow-sm hover:bg-(--ink-pine-hover)"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="8" cy="16" r="2.5" />
                <circle cx="16" cy="8" r="2.5" />
                <path d="M9.8 14.2 14.2 9.8" />
                <path d="M16 10.5v5a2 2 0 0 1-2 2h-1" />
              </svg>
            </button>
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-(--ink-pine) text-white shadow-sm">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="8" cy="16" r="2.5" />
                <circle cx="16" cy="8" r="2.5" />
                <path d="M9.8 14.2 14.2 9.8" />
                <path d="M16 10.5v5a2 2 0 0 1-2 2h-1" />
              </svg>
            </div>
          )}
          <div>
            <h1 className="text-base font-semibold tracking-tight text-(--ink-pine)">
              Code-as-Auditor
            </h1>
            <h2 className="text-xs font-medium text-(--ink-sage-muted)">
              Regulatory Verification Corridor
            </h2>
          </div>
        </div>

        {/* Center Editorial Vital Readouts */}
        <div className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-4 xl:gap-x-7">
          <button
            type="button"
            onClick={() => onNavigate("rules")}
            className="group text-left"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-(--ink-sage-muted) group-hover:text-(--ink-pine)">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  backendOnline ? "bg-(--sage-pass)" : "bg-(--terracotta)"
                }`}
                aria-hidden="true"
              />
              Active Rules
            </span>
            <span className="mt-0.5 flex items-baseline gap-1.5 whitespace-nowrap">
              <strong className="font-mono text-2xl font-light tracking-tight text-(--ink-pine)">
                {backendOnline ? metrics.activeRulesCount : "—"}
              </strong>
              <span
                className={`text-xs font-medium ${
                  backendOnline ? "text-(--ink-sage-muted)" : "text-(--terracotta-text)"
                }`}
              >
                {backendOnline ? "loaded" : "Offline"}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("rules")}
            className="group text-left"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-(--ink-sage-muted) group-hover:text-(--ink-pine)">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  !backendOnline || reviewAlert ? "bg-(--terracotta)" : "bg-(--sage-pass)"
                }`}
                aria-hidden="true"
              />
              Human Gate
            </span>
            <span className="mt-0.5 flex items-baseline gap-1.5 whitespace-nowrap">
              <strong className="font-mono text-2xl font-light tracking-tight text-(--ink-pine)">
                {backendOnline ? metrics.reviewQueueCount : "—"}
              </strong>
              <span
                className={`text-xs font-medium ${
                  !backendOnline || reviewAlert ? "text-(--terracotta-text)" : "text-(--sage-pass)"
                }`}
              >
                {!backendOnline ? "Offline" : reviewAlert ? "Drafts" : "Clear"}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate(metrics.docExceptionCount > 0 ? "docs" : "diff")}
            className="group text-left"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-(--ink-sage-muted) group-hover:text-(--ink-pine)">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  !backendOnline || hasExceptions ? "bg-(--terracotta)" : "bg-(--sage-pass)"
                }`}
                aria-hidden="true"
              />
              Alerts &amp; Diffs
            </span>
            <span className="mt-0.5 flex items-baseline gap-1.5 whitespace-nowrap">
              <strong className="font-mono text-2xl font-light tracking-tight text-(--ink-pine)">
                {backendOnline ? exceptionCount : "—"}
              </strong>
              <span
                className={`text-xs font-medium ${
                  !backendOnline ? "text-(--terracotta-text)" : "text-(--ink-sage-muted)"
                }`}
              >
                {backendOnline ? (
                  <>
                    <span className="font-mono">{metrics.batchRunCount}</span> batches
                  </>
                ) : (
                  "Offline"
                )}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("trust")}
            className="group text-left"
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-(--ink-sage-muted) group-hover:text-(--ink-pine)">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  tesseraReady ? "bg-(--sage-pass)" : "bg-(--terracotta)"
                }`}
                aria-hidden="true"
              />
              Tessera C2SP
            </span>
            <span className="mt-0.5 flex items-baseline gap-1.5 whitespace-nowrap">
              <strong className="font-mono text-2xl font-light tracking-tight text-(--ink-pine)">
                {backendOnline ? metrics.chainCount : "—"}
              </strong>
              <span
                className={`text-xs font-medium ${
                  metrics.tesseraRootPrefix
                    ? "font-mono text-(--sage-pass)"
                    : backendOnline
                    ? "text-(--ink-sage-muted)"
                    : "text-(--terracotta-text)"
                }`}
              >
                {metrics.tesseraRootPrefix
                  ? `${metrics.tesseraRootPrefix}…`
                  : backendOnline
                  ? "Standby"
                  : "Offline"}
              </span>
            </span>
          </button>
        </div>

        {/* Right Utility Pill & Primary Pack Action */}
        <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh runtime telemetry"
            className="glass-pill signal-transition flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-(--ink-pine) hover:bg-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingOverview ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>

          <div className="glass-pill flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1.5 font-mono text-[11px] text-(--ink-sage-muted)">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${coreUp ? "bg-(--sage-pass)" : "bg-(--terracotta)"}`}
              aria-hidden="true"
            />
            <span>Core:{coreUp ? "UP" : "offline"}</span>
            <span aria-hidden="true">·</span>
            <span>PG:{health?.postgres === "ok" || health?.postgres === "UP" ? "UP" : "—"}</span>
            <span aria-hidden="true">·</span>
            <span>{modelName}</span>
          </div>

          <button
            id="primary-workspace-action"
            type="button"
            onClick={onQuickLoadPacks}
            disabled={loadingOverview}
            className={`${DARK_PILL_BTN_CLS} shrink-0 whitespace-nowrap`}
          >
            {loadingOverview ? "Loading Packs…" : "+ Load Rule Packs"}
          </button>
        </div>
      </div>
    </section>
  );
}
