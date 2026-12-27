import { RefreshCw } from "lucide-react";
import type { LlmRuntimeMode, LlmSettingsViewDto } from "../lib/api";
import { DARK_PILL_BTN_CLS, type WorkbenchTabId } from "./ui";

export interface OverviewMetrics {
  activeRulesCount: number;
  reviewQueueCount: number;
  openCasesCount?: number;
  signedPacksCount?: number;
  webhookDlqCount?: number;
  activeJobsCount?: number;
  docExceptionCount: number;
  batchRunCount: number;
  totalDiffChanges: number;
  chainCount: number;
  tesseraTreeSize: number | null;
  tesseraRootPrefix: string | null;
}

const TAB_TITLES: Record<WorkbenchTabId, { title: string; highlight: string }> = {
  gate: { title: "Pre-Disbursal Decision Gate", highlight: "Decision Gate" },
  rules: { title: "Rules & Approval", highlight: "Approval" },
  cases: { title: "Exceptions & Waivers", highlight: "Waivers" },
  docs: { title: "Document Checks", highlight: "Document Checks" },
  batches: { title: "Spreadsheet Batch", highlight: "Batch" },
  diff: { title: "Rule Impact & Changes", highlight: "Rule Impact" },
  packs: { title: "Jurisdiction Packs & Installer", highlight: "Jurisdiction Packs" },
  webhooks: { title: "Webhooks & Dead-Letter Queue", highlight: "Webhooks" },
  jobs: { title: "Async Background Jobs", highlight: "Background Jobs" },
  qa: { title: "Policy Chat", highlight: "Policy Chat" },
  trust: { title: "Logs & Privacy", highlight: "Privacy" },
  health: { title: "System Health", highlight: "Health" },
  settings: { title: "AI & API Keys", highlight: "API Keys" },
};

interface Props {
  activeTab?: WorkbenchTabId;
  onQuickLoadPacks: () => void;
  onRefresh: () => void;
  loadingOverview: boolean;
  llmSettings?: LlmSettingsViewDto | null;
  onSwitchLlmMode?: (target: LlmRuntimeMode) => void;
  llmSwitching?: boolean;
}

export function OverviewCorridor({
  activeTab = "rules",
  onQuickLoadPacks,
  onRefresh,
  loadingOverview,
  llmSettings,
  onSwitchLlmMode,
  llmSwitching = false,
}: Props) {
  const heading = TAB_TITLES[activeTab] ?? TAB_TITLES.rules;

  const hIdx = heading.title.indexOf(heading.highlight);
  const titlePrefix = hIdx >= 0 ? heading.title.slice(0, hIdx) : heading.title;
  const titleHighlight = hIdx >= 0 ? heading.highlight : "";
  const titleSuffix = hIdx >= 0 ? heading.title.slice(hIdx + heading.highlight.length) : "";

  return (
    <section
      id="overview-interchange"
      aria-label="Workspace Header Bar"
      className="border-b border-slate-200 bg-white px-4 py-3 sm:px-7"
    >
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
          {titlePrefix}
          {titleHighlight && <span className="ft-heading-mark">{titleHighlight}</span>}
          {titleSuffix}
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          {onSwitchLlmMode && (
            <div
              role="group"
              aria-label="Runtime LLM engine"
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 p-1"
            >
              <button
                type="button"
                disabled={llmSwitching}
                onClick={() => onSwitchLlmMode("LOCAL_OLLAMA")}
                aria-pressed={(llmSettings?.activeMode ?? "LOCAL_OLLAMA") === "LOCAL_OLLAMA"}
                className={`min-h-[34px] cursor-pointer rounded-full px-3 text-xs font-bold transition ${
                  (llmSettings?.activeMode ?? "LOCAL_OLLAMA") === "LOCAL_OLLAMA"
                    ? "bg-[#1D4ED8] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Local LLM
              </button>
              <button
                type="button"
                disabled={llmSwitching}
                onClick={() => onSwitchLlmMode("BYOK_API")}
                aria-pressed={llmSettings?.activeMode === "BYOK_API"}
                className={`min-h-[34px] cursor-pointer rounded-full px-3 text-xs font-bold transition ${
                  llmSettings?.activeMode === "BYOK_API"
                    ? "bg-[#1D4ED8] text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                API Key
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh workspace telemetry"
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingOverview ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </button>

          <button
            id="primary-workspace-action"
            type="button"
            onClick={onQuickLoadPacks}
            disabled={loadingOverview}
            className={`${DARK_PILL_BTN_CLS} shrink-0 whitespace-nowrap`}
          >
            {loadingOverview ? "Loading…" : "+ Load Rule Packs"}
          </button>
        </div>
      </div>
    </section>
  );
}
