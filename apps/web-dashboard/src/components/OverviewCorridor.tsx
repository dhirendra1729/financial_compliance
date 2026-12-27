import {
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import type { LlmRuntimeMode, LlmSettingsViewDto } from "../lib/api";
import type { WorkbenchTabId } from "./ui";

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

const TAB_META: Record<WorkbenchTabId, { group: string; title: string }> = {
  gate: { group: "Core Checks", title: "Pre-Disbursal Decision Gate" },
  docs: { group: "Core Checks", title: "Document Checks" },
  batches: { group: "Core Checks", title: "Spreadsheet Batch" },
  cases: { group: "Core Checks", title: "Exceptions & Waivers" },
  diff: { group: "Core Checks", title: "Rule Impact & Changes" },
  rules: { group: "Rules & Packs", title: "Rules & Approval" },
  packs: { group: "Rules & Packs", title: "Jurisdiction Packs & Installer" },
  qa: { group: "Rules & Packs", title: "Policy Chat" },
  trust: { group: "Trust & Ops", title: "Logs & Privacy" },
  webhooks: { group: "Trust & Ops", title: "Webhooks & Dead-Letter Queue" },
  jobs: { group: "Trust & Ops", title: "Async Background Jobs" },
  health: { group: "Trust & Ops", title: "System Health" },
  settings: { group: "Trust & Ops", title: "AI & API Keys" },
};

interface Props {
  activeTab?: WorkbenchTabId;
  onQuickLoadPacks: () => void;
  onRefresh: () => void;
  loadingOverview: boolean;
  llmSettings?: LlmSettingsViewDto | null;
  onSwitchLlmMode?: (target: LlmRuntimeMode) => void;
  llmSwitching?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  onOpenPalette?: () => void;
}

export function OverviewCorridor({
  activeTab = "rules",
  onQuickLoadPacks,
  onRefresh,
  loadingOverview,
  llmSettings,
  onSwitchLlmMode,
  llmSwitching = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  theme = "dark",
  onToggleTheme,
  onOpenPalette,
}: Props) {
  const meta = TAB_META[activeTab] ?? TAB_META.rules;
  const activeMode = llmSettings?.activeMode ?? "LOCAL_OLLAMA";

  return (
    <section
      id="overview-interchange"
      aria-label="Workspace Header Bar"
      className="sticky top-0 z-20 flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-border)] bg-[var(--wb-surface)] px-3 py-1.5 sm:px-4"
    >
      {/* Left: Sidebar toggle + Breadcrumb */}
      <div className="flex min-w-0 items-center gap-2">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-expanded={!sidebarCollapsed}
            aria-controls="workbench-sidebar"
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] transition hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)] lg:inline-flex"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}

        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className="hidden font-medium text-[var(--wb-ink-3)] sm:inline">
            {meta.group}
          </span>
          <span className="hidden text-[var(--wb-ink-3)] sm:inline" aria-hidden="true">
            /
          </span>
          <h1 className="truncate text-[13px] font-semibold tracking-tight text-[var(--wb-ink)]">
            {meta.title}
          </h1>
        </div>
      </div>

      {/* Center: Command Palette Quick Jump Trigger */}
      {onOpenPalette && (
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Open command palette"
          className="hidden h-7 w-56 cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs text-[var(--wb-ink-3)] transition hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink-2)] md:inline-flex lg:w-72"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <Search className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">Jump to view or action…</span>
          </span>
          <kbd className="shrink-0 rounded border border-[var(--wb-border)] bg-[var(--wb-surface)] px-1 py-0.5 font-mono text-[10px] leading-none text-[var(--wb-ink-2)]">
            ⌘K
          </kbd>
        </button>
      )}

      {/* Right: AI Engine Switch + Refresh + Load Rule Packs + Theme Toggle */}
      <div className="flex flex-wrap items-center gap-1.5">
        {onSwitchLlmMode && (
          <div
            role="group"
            aria-label="Runtime LLM engine"
            className="inline-flex items-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-0.5"
          >
            <button
              type="button"
              disabled={llmSwitching}
              onClick={() => onSwitchLlmMode("LOCAL_OLLAMA")}
              aria-pressed={activeMode === "LOCAL_OLLAMA"}
              className={`h-6 cursor-pointer rounded px-2 text-[11px] font-semibold transition ${
                activeMode === "LOCAL_OLLAMA"
                  ? "bg-[var(--wb-accent)] text-white"
                  : "text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
              }`}
            >
              Local LLM
            </button>
            <button
              type="button"
              disabled={llmSwitching}
              onClick={() => onSwitchLlmMode("BYOK_API")}
              aria-pressed={activeMode === "BYOK_API"}
              className={`h-6 cursor-pointer rounded px-2 text-[11px] font-semibold transition ${
                activeMode === "BYOK_API"
                  ? "bg-[var(--wb-accent)] text-white"
                  : "text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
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
          title="Refresh workspace telemetry"
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] transition hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingOverview ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>

        <button
          id="primary-workspace-action"
          type="button"
          onClick={onQuickLoadPacks}
          disabled={loadingOverview}
          className="signal-transition inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-[var(--wb-accent)] px-2.5 text-[11px] font-semibold whitespace-nowrap text-white hover:bg-[var(--wb-accent-btn-hover)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {loadingOverview ? "Loading…" : "+ Load Rule Packs"}
        </button>

        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            aria-pressed={theme === "dark"}
            title={theme === "dark" ? "Switch to Crisp Light theme" : "Switch to IDE Dark theme"}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] transition hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
          >
            {theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </section>
  );
}
