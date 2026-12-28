import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Scale,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import type { LlmRuntimeMode, LlmSettingsViewDto } from "../lib/api";
import type { RouteView, WorkbenchTabId } from "./ui";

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

type MenuKey = "workspace" | "checks" | "rules" | "view" | "help";

interface MenuItem {
  label: string;
  shortcut?: string;
  onSelect: () => void;
}

interface Props {
  activeTab?: WorkbenchTabId;
  onNavigate?: (route: RouteView) => void;
  onQuickLoadPacks: () => void;
  onRefresh: () => void;
  loadingOverview: boolean;
  llmSettings?: LlmSettingsViewDto | null;
  onSwitchLlmMode?: (target: LlmRuntimeMode) => void;
  llmSwitching?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  bottomPanelOpen?: boolean;
  onToggleBottomPanel?: () => void;
  rightPanelOpen?: boolean;
  onToggleRightPanel?: () => void;
  agentOpen?: boolean;
  onToggleAgent?: () => void;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  onOpenPalette?: () => void;
}

export function OverviewCorridor({
  activeTab = "rules",
  onNavigate,
  onQuickLoadPacks,
  onRefresh,
  loadingOverview,
  llmSettings,
  onSwitchLlmMode,
  llmSwitching = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  bottomPanelOpen = false,
  onToggleBottomPanel,
  rightPanelOpen = true,
  onToggleRightPanel,
  agentOpen = false,
  onToggleAgent,
  theme = "dark",
  onToggleTheme,
  onOpenPalette,
}: Props) {
  const meta = TAB_META[activeTab] ?? TAB_META.rules;
  const activeMode = llmSettings?.activeMode ?? "LOCAL_OLLAMA";
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  const navigate = (route: RouteView) => {
    onNavigate?.(route);
  };

  const menus: Array<{ key: MenuKey; label: string; items: MenuItem[] }> = [
    {
      key: "workspace",
      label: "Workspace",
      items: [
        { label: "Home Overview", onSelect: () => navigate("home") },
        { label: "Practice Sandbox", onSelect: () => navigate("demo") },
        { label: "Load Built-in Rule Packs", onSelect: onQuickLoadPacks },
        { label: "Refresh Workspace Data", onSelect: onRefresh },
        { label: "AI & Keys Settings", onSelect: () => navigate("settings") },
      ],
    },
    {
      key: "checks",
      label: "Checks",
      items: [
        { label: "Pre-Disbursal Gate", onSelect: () => navigate("gate") },
        { label: "Document Checks", onSelect: () => navigate("docs") },
        { label: "Spreadsheet Batch", onSelect: () => navigate("batches") },
        { label: "Exceptions & Waivers", onSelect: () => navigate("cases") },
        { label: "Rule Impact & Changes", onSelect: () => navigate("diff") },
      ],
    },
    {
      key: "rules",
      label: "Rules",
      items: [
        { label: "Rules & Approval Queue", onSelect: () => navigate("rules") },
        { label: "Jurisdiction Packs", onSelect: () => navigate("packs") },
        { label: "Policy Q&A Chat", onSelect: () => navigate("qa") },
        { label: "Logs & Privacy Vault", onSelect: () => navigate("trust") },
        { label: "Webhooks & Dead-Letter", onSelect: () => navigate("webhooks") },
        { label: "Background Jobs", onSelect: () => navigate("jobs") },
      ],
    },
    {
      key: "view",
      label: "View",
      items: [
        {
          label: sidebarCollapsed ? "Show Primary Sidebar" : "Hide Primary Sidebar",
          shortcut: "⌘B",
          onSelect: () => onToggleSidebar?.(),
        },
        {
          label: bottomPanelOpen ? "Hide Bottom Panel" : "Show Bottom Panel",
          shortcut: "⌘J",
          onSelect: () => onToggleBottomPanel?.(),
        },
        {
          label: rightPanelOpen ? "Hide Right Inspector" : "Show Right Inspector",
          shortcut: "⌘\\",
          onSelect: () => onToggleRightPanel?.(),
        },
        ...(onToggleAgent
          ? [
              {
                label: agentOpen ? "Hide Compliance Agent" : "Show Compliance Agent",
                shortcut: "⌘I",
                onSelect: () => onToggleAgent(),
              },
            ]
          : []),
        {
          label: theme === "dark" ? "Switch to Crisp Light" : "Switch to IDE Dark",
          onSelect: () => onToggleTheme?.(),
        },
        {
          label: "Open Command Palette",
          shortcut: "⌘K",
          onSelect: () => onOpenPalette?.(),
        },
      ],
    },
    {
      key: "help",
      label: "Help",
      items: [
        { label: "Service Health", onSelect: () => navigate("health") },
        { label: "CLI Reference", onSelect: () => onToggleBottomPanel?.() },
        { label: "Try Rule Sandbox", onSelect: () => navigate("demo") },
      ],
    },
  ];

  const iconBtnCls = (active?: boolean) =>
    `inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] bg-transparent transition-colors hover:bg-[var(--wb-hover-fill)] active:bg-[var(--wb-active-fill)] ${
      active ? "text-[var(--wb-accent)]" : "text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
    }`;

  return (
    <section
      id="overview-interchange"
      aria-label="Workspace Header Bar"
      className="sticky top-0 z-30 flex min-h-[36px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] px-2 py-0.5"
    >
      {/* Top-Left: Always visible, non-collapsible Brand + Dropdown Menu + Active View Title */}
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={() => navigate("home")}
          aria-label="Code-as-Auditor Home"
          title="Back to landing page"
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[4px] bg-transparent px-1.5 text-[12px] font-semibold whitespace-nowrap text-[var(--wb-ink)] hover:bg-[var(--wb-hover-fill)]"
        >
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] bg-[var(--wb-accent)] text-[var(--wb-accent-ink)]">
            <Scale className="h-3 w-3" aria-hidden="true" />
          </span>
          <span className="hidden sm:inline">Code-as-Auditor</span>
        </button>

        {/* Non-collapsible Top-Left Menu Bar */}
        <div
          ref={menuBarRef}
          role="menubar"
          aria-label="Workbench menu"
          className="flex items-center gap-0.5"
        >
          {menus.map((menu) => {
            const isOpen = openMenu === menu.key;
            return (
              <div key={menu.key} className="relative">
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  onClick={() => setOpenMenu((prev) => (prev === menu.key ? null : menu.key))}
                  className={`inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-[4px] px-2 text-[12px] font-medium whitespace-nowrap transition-colors ${
                    isOpen
                      ? "bg-[var(--wb-active-fill)] text-[var(--wb-ink)]"
                      : "bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
                  }`}
                >
                  <span>{menu.label}</span>
                  <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
                </button>

                {isOpen && (
                  <div
                    role="menu"
                    aria-label={`${menu.label} menu`}
                    className="wb-overlay absolute top-full left-0 z-50 mt-1 min-w-[216px] rounded-[4px] py-1"
                  >
                    {menu.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          item.onSelect();
                        }}
                        className="flex h-7 w-full cursor-pointer items-center justify-between gap-4 bg-transparent px-3 text-left text-[12px] text-[var(--wb-ink)] hover:bg-[var(--wb-accent-soft)] hover:text-[var(--wb-ink)]"
                      >
                        <span className="truncate">{item.label}</span>
                        {item.shortcut && (
                          <kbd className="shrink-0 font-mono text-[11px] text-[var(--wb-ink-3)]">
                            {item.shortcut}
                          </kbd>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <span
          className="mx-1 hidden h-3.5 w-px bg-[var(--wb-hairline)] lg:inline-block"
          aria-hidden="true"
        />
        <h1 className="hidden truncate text-[12px] font-medium text-[var(--wb-ink-2)] lg:block">
          {meta.title}
        </h1>
      </div>

      {/* Center: Compact Command Palette Trigger */}
      {onOpenPalette && (
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Open command palette"
          className="hidden h-6 w-52 cursor-pointer items-center justify-between gap-2 rounded-[4px] bg-[var(--wb-hover-fill)] px-2 text-[12px] whitespace-nowrap text-[var(--wb-ink-3)] transition-colors hover:bg-[var(--wb-active-fill)] hover:text-[var(--wb-ink-2)] xl:inline-flex"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <Search className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">Search commands…</span>
          </span>
          <kbd className="shrink-0 font-mono text-[11px] leading-none text-[var(--wb-ink-3)]">
            ⌘K
          </kbd>
        </button>
      )}

      {/* Top-Right: Panel Toggles + Runtime Engine Switch + Refresh + Load Packs + Theme */}
      <div className="flex flex-wrap items-center gap-1">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-expanded={!sidebarCollapsed}
            aria-controls="workbench-sidebar"
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar (⌘B)" : "Collapse sidebar (⌘B)"}
            className={iconBtnCls(!sidebarCollapsed)}
          >
            <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        {onToggleBottomPanel && (
          <button
            type="button"
            onClick={onToggleBottomPanel}
            aria-expanded={bottomPanelOpen}
            aria-controls="workbench-bottom-panel"
            aria-label={bottomPanelOpen ? "Collapse bottom panel" : "Expand bottom panel"}
            title={bottomPanelOpen ? "Hide bottom panel (⌘J)" : "Show bottom panel (⌘J)"}
            className={iconBtnCls(bottomPanelOpen)}
          >
            <PanelBottom className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        {onToggleRightPanel && (
          <button
            type="button"
            onClick={onToggleRightPanel}
            aria-expanded={rightPanelOpen}
            aria-controls="workbench-right-panel"
            aria-label={rightPanelOpen ? "Collapse right panel" : "Expand right panel"}
            title={rightPanelOpen ? "Hide inspector panel (⌘\\)" : "Show inspector panel (⌘\\)"}
            className={iconBtnCls(rightPanelOpen)}
          >
            <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        {onToggleAgent && (
          <button
            type="button"
            onClick={onToggleAgent}
            aria-expanded={agentOpen}
            aria-pressed={agentOpen}
            aria-controls="workbench-right-panel"
            aria-label="Toggle compliance agent"
            title="Toggle Compliance Agent (⌘I)"
            className={`inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              agentOpen
                ? "bg-[var(--wb-accent-soft)] text-[var(--wb-accent-hover)]"
                : "bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            }`}
          >
            <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Agent</span>
          </button>
        )}

        <span className="mx-0.5 h-3.5 w-px bg-[var(--wb-hairline)]" aria-hidden="true" />

        {onSwitchLlmMode && (
          <div
            role="group"
            aria-label="Runtime LLM engine"
            className="inline-flex items-center rounded-[4px] bg-[var(--wb-hover-fill)] p-0.5"
          >
            <button
              type="button"
              disabled={llmSwitching}
              onClick={() => onSwitchLlmMode("LOCAL_OLLAMA")}
              aria-pressed={activeMode === "LOCAL_OLLAMA"}
              className={`h-5 cursor-pointer rounded-[3px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                activeMode === "LOCAL_OLLAMA"
                  ? "bg-[var(--wb-active-fill)] text-[var(--wb-ink)]"
                  : "bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
              }`}
            >
              Local LLM
            </button>
            <button
              type="button"
              disabled={llmSwitching}
              onClick={() => onSwitchLlmMode("BYOK_API")}
              aria-pressed={activeMode === "BYOK_API"}
              className={`h-5 cursor-pointer rounded-[3px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                activeMode === "BYOK_API"
                  ? "bg-[var(--wb-active-fill)] text-[var(--wb-ink)]"
                  : "bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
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
          className={iconBtnCls(false)}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingOverview ? "animate-spin motion-reduce:animate-none" : ""}`}
            aria-hidden="true"
          />
        </button>

        <button
          id="primary-workspace-action"
          type="button"
          onClick={onQuickLoadPacks}
          disabled={loadingOverview}
          className="signal-transition inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] bg-[var(--wb-accent)] px-2.5 text-[11px] font-medium whitespace-nowrap text-[var(--wb-accent-ink)] hover:bg-[var(--wb-accent-btn-hover)] active:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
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
            className={iconBtnCls(false)}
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
