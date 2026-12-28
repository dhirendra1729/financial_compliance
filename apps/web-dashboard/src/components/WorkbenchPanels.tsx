import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  Files,
  FlaskConical,
  Scale,
  Search,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import type { LlmRuntimeMode } from "../lib/api";
import type { OverviewMetrics } from "./OverviewCorridor";
import { KeyValueList, type WorkbenchTabId } from "./ui";

export type RightDockTab = "inspector" | "agent";

export interface ActivityLogEntry {
  id: string;
  ts: string;
  level: "info" | "warn" | "error";
  text: string;
}

export type NavGroupKey = "checks" | "rules" | "ops";

export interface TabDescriptor {
  id: WorkbenchTabId;
  label: string;
  group: NavGroupKey;
  icon: typeof Scale;
}

/* ============================================================================
   1. Far-Left Activity Bar (48px flush icon rail, 2px vertical accent bar)
   ============================================================================ */

export function ActivityBar({
  activeGroup,
  sidebarOpen,
  onToggleExplorer,
  onSelectGroup,
  onOpenPalette,
  onOpenSandbox,
  onOpenSettings,
  settingsActive,
}: {
  activeGroup: NavGroupKey;
  sidebarOpen: boolean;
  onToggleExplorer: () => void;
  onSelectGroup: (group: NavGroupKey) => void;
  onOpenPalette: () => void;
  onOpenSandbox: () => void;
  onOpenSettings: () => void;
  settingsActive: boolean;
}) {
  const itemCls = (active: boolean) =>
    `relative flex h-11 w-full cursor-pointer items-center justify-center border-l-2 bg-transparent transition-colors hover:bg-[var(--wb-hover-fill)] active:bg-[var(--wb-active-fill)] ${
      active
        ? "border-l-[var(--wb-accent)] text-[var(--wb-ink)]"
        : "border-l-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
    }`;

  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label="Activity bar"
      className="hidden w-12 shrink-0 flex-col justify-between border-r border-[var(--wb-hairline)] bg-[var(--wb-surface)] lg:flex"
    >
      <div className="flex flex-col">
        <button
          type="button"
          onClick={onToggleExplorer}
          aria-label="Toggle Explorer"
          aria-pressed={sidebarOpen}
          title="Explorer (⌘B)"
          className={itemCls(sidebarOpen)}
        >
          <Files className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onSelectGroup("checks")}
          aria-label="Core Checks group"
          title="Core Checks"
          className={itemCls(activeGroup === "checks" && !settingsActive)}
        >
          <Zap className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onSelectGroup("rules")}
          aria-label="Rules & Packs group"
          title="Rules & Packs"
          className={itemCls(activeGroup === "rules" && !settingsActive)}
        >
          <Scale className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onSelectGroup("ops")}
          aria-label="Trust & Ops group"
          title="Trust & Ops"
          className={itemCls(activeGroup === "ops" && !settingsActive)}
        >
          <Shield className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-col border-t border-[var(--wb-hairline)]">
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Open Command Palette"
          title="Command Palette (⌘K)"
          className={itemCls(false)}
        >
          <Search className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenSandbox}
          aria-label="Open Rule Sandbox"
          title="Practice Sandbox"
          className={itemCls(false)}
        >
          <FlaskConical className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open AI Settings"
          title="AI & Keys"
          className={itemCls(settingsActive)}
        >
          <Settings className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/* ============================================================================
   2. Main Workbench Top Tab Bar (36px flush, 1px vertical hairlines, 2px accent)
   ============================================================================ */

export function EditorTabBar({
  openTabs,
  activeTab,
  tabMeta,
  onSelectTab,
  onCloseTab,
}: {
  openTabs: WorkbenchTabId[];
  activeTab: WorkbenchTabId;
  tabMeta: Record<WorkbenchTabId, TabDescriptor>;
  onSelectTab: (id: WorkbenchTabId) => void;
  onCloseTab: (id: WorkbenchTabId) => void;
}) {
  return (
    <div
      className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-[var(--wb-hairline)] bg-[var(--wb-surface-2)]"
    >
      <div
        role="tablist"
        aria-label="Open workspace tabs"
        className="flex h-full items-stretch divide-x divide-[var(--wb-hairline)]"
      >
        {openTabs.map((id) => {
          const item = tabMeta[id];
          if (!item) return null;
          const Icon = item.icon;
          const active = id === activeTab;
          return (
            <div
              key={id}
              className={`group flex h-full shrink-0 items-center border-t-2 ${
                active
                  ? "border-t-[var(--wb-accent)] bg-[var(--wb-bg)] text-[var(--wb-ink)]"
                  : "border-t-transparent bg-[var(--wb-surface-2)] text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelectTab(id)}
                className="flex h-full cursor-pointer items-center gap-1.5 bg-transparent px-3 text-[12px] font-medium whitespace-nowrap focus-visible:outline-offset-[-2px]"
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active ? "text-[var(--wb-accent)]" : "text-[var(--wb-ink-3)]"
                  }`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
              {openTabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => onCloseTab(id)}
                  aria-label={`Close ${item.label} tab`}
                  title={`Close ${item.label}`}
                  className="mr-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-[3px] bg-transparent text-[var(--wb-ink-3)] opacity-70 hover:bg-[var(--wb-active-fill)] hover:text-[var(--wb-ink)] hover:opacity-100"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
   3. Collapsible Right Inspector Panel (Resizable, boxless <details open>)
   ============================================================================ */

export function RightInspectorPanel({
  width,
  dockTab = "inspector",
  onSelectDockTab,
  agentContent,
  activeLabel,
  activeGroupLabel,
  backendOnline,
  activeMode,
  tenantId,
  roleLabel,
  overview,
  onClose,
  onRefresh,
  onToggleBottomPanel,
  onOpenPalette,
  onOpenSandbox,
  className = "",
}: {
  width: number;
  dockTab?: RightDockTab;
  onSelectDockTab?: (tab: RightDockTab) => void;
  agentContent?: ReactNode;
  activeLabel: string;
  activeGroupLabel: string;
  backendOnline: boolean;
  activeMode: LlmRuntimeMode;
  tenantId: string | null;
  roleLabel: string | null;
  overview: OverviewMetrics;
  onClose: () => void;
  onRefresh: () => void;
  onToggleBottomPanel: () => void;
  onOpenPalette: () => void;
  onOpenSandbox: () => void;
  className?: string;
}) {
  const dockTabCls = (active: boolean) =>
    `inline-flex h-full cursor-pointer items-center gap-1.5 border-b-2 bg-transparent px-3 text-[12px] whitespace-nowrap transition-colors ${
      active
        ? "border-b-[var(--wb-accent)] font-semibold text-[var(--wb-ink)]"
        : "border-b-transparent font-medium text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
    }`;

  return (
    <aside
      id="workbench-right-panel"
      aria-label={dockTab === "agent" ? "Compliance Agent panel" : "Inspector panel"}
      style={{ width }}
      className={`shrink-0 flex-col bg-[var(--wb-surface)] ${className}`}
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] pr-2">
        {onSelectDockTab ? (
          <div role="tablist" aria-label="Right dock tabs" className="flex h-full items-stretch">
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === "agent"}
              onClick={() => onSelectDockTab("agent")}
              className={dockTabCls(dockTab === "agent")}
            >
              <Sparkles
                className={`h-3.5 w-3.5 shrink-0 ${
                  dockTab === "agent" ? "text-[var(--wb-accent)]" : "text-[var(--wb-ink-3)]"
                }`}
                aria-hidden="true"
              />
              <span>Agent</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === "inspector"}
              onClick={() => onSelectDockTab("inspector")}
              className={dockTabCls(dockTab === "inspector")}
            >
              <span>Inspector</span>
            </button>
          </div>
        ) : (
          <span className="px-3 text-[12px] font-semibold text-[var(--wb-ink)]">Inspector</span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector panel"
          title="Close right panel (⌘\)"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {dockTab === "agent" && agentContent ? (
        agentContent
      ) : (
        <div className="scroll-thin flex-1 divide-y divide-[var(--wb-hairline)] overflow-y-auto">
        <details open className="group">
          <summary className="wb-sidebar-section-header">
            <ChevronRight
              className="h-3 w-3 shrink-0 transition-transform duration-150 group-open:rotate-90"
              aria-hidden="true"
            />
            <span>Workspace Context</span>
          </summary>
          <div className="px-3 pb-3 pt-1">
            <KeyValueList
              items={[
                { label: "Active view", value: activeLabel },
                { label: "Section", value: activeGroupLabel },
                { label: "Tenant", value: tenantId ?? "—", mono: true },
                { label: "Role", value: roleLabel ?? "—" },
              ]}
            />
          </div>
        </details>

        <details open className="group">
          <summary className="wb-sidebar-section-header">
            <ChevronRight
              className="h-3 w-3 shrink-0 transition-transform duration-150 group-open:rotate-90"
              aria-hidden="true"
            />
            <span>Runtime & Proof</span>
          </summary>
          <div className="px-3 pb-3 pt-1">
            <KeyValueList
              items={[
                {
                  label: "Core service",
                  value: (
                    <span
                      className={
                        backendOnline ? "text-[var(--wb-pass-ink)]" : "text-[var(--wb-fail-ink)]"
                      }
                    >
                      {backendOnline ? "Online (:8080)" : "Offline"}
                    </span>
                  ),
                  mono: true,
                },
                {
                  label: "LLM engine",
                  value: activeMode === "BYOK_API" ? "API Key" : "Local LLM",
                  mono: true,
                },
                { label: "Active rules", value: overview.activeRulesCount, mono: true },
                { label: "Review queue", value: overview.reviewQueueCount, mono: true },
                { label: "Open cases", value: overview.openCasesCount ?? 0, mono: true },
                { label: "Signed packs", value: overview.signedPacksCount ?? 0, mono: true },
                { label: "DLQ queue", value: overview.webhookDlqCount ?? 0, mono: true },
                { label: "Tessera tree", value: overview.tesseraTreeSize ?? "—", mono: true },
              ]}
            />
          </div>
        </details>

        <details open className="group">
          <summary className="wb-sidebar-section-header">
            <ChevronRight
              className="h-3 w-3 shrink-0 transition-transform duration-150 group-open:rotate-90"
              aria-hidden="true"
            />
            <span>Quick Actions</span>
          </summary>
          <div className="flex flex-col px-2 pb-3 pt-1">
            <button
              type="button"
              onClick={onRefresh}
              className="flex h-7 w-full cursor-pointer items-center justify-between rounded-[4px] bg-transparent px-2 text-[12px] whitespace-nowrap text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              <span>Sync workspace data</span>
              <span className="text-[11px] text-[var(--wb-ink-3)]">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onToggleBottomPanel}
              className="flex h-7 w-full cursor-pointer items-center justify-between rounded-[4px] bg-transparent px-2 text-[12px] whitespace-nowrap text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              <span>Toggle Output console</span>
              <kbd className="font-mono text-[11px] text-[var(--wb-ink-3)]">⌘J</kbd>
            </button>
            <button
              type="button"
              onClick={onOpenPalette}
              className="flex h-7 w-full cursor-pointer items-center justify-between rounded-[4px] bg-transparent px-2 text-[12px] whitespace-nowrap text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              <span>Jump to command</span>
              <kbd className="font-mono text-[11px] text-[var(--wb-ink-3)]">⌘K</kbd>
            </button>
            <button
              type="button"
              onClick={onOpenSandbox}
              className="flex h-7 w-full cursor-pointer items-center justify-between rounded-[4px] bg-transparent px-2 text-[12px] whitespace-nowrap text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              <span>Open practice sandbox</span>
              <span className="text-[11px] text-[var(--wb-ink-3)]">#demo</span>
            </button>
          </div>
        </details>
        </div>
      )}
    </aside>
  );
}

/* ============================================================================
   4. Collapsible Bottom Utility Panel (Output, Telemetry, CLI Reference)
   ============================================================================ */

export function BottomUtilityPanel({
  height,
  logs,
  overview,
  backendOnline,
  checkpointPrefix,
  onClearLogs,
  onClose,
}: {
  height: number;
  logs: ActivityLogEntry[];
  overview: OverviewMetrics;
  backendOnline: boolean;
  checkpointPrefix: string | null;
  onClearLogs: () => void;
  onClose: () => void;
}) {
  const [subTab, setSubTab] = useState<"output" | "telemetry" | "cli">("output");

  const tabCls = (active: boolean) =>
    `h-full cursor-pointer border-b-2 bg-transparent px-3 text-[12px] whitespace-nowrap transition-colors ${
      active
        ? "border-b-[var(--wb-accent)] font-medium text-[var(--wb-ink)]"
        : "border-b-transparent text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
    }`;

  return (
    <section
      id="workbench-bottom-panel"
      aria-label="Bottom utility panel"
      style={{ height }}
      className="flex shrink-0 flex-col bg-[var(--wb-surface)]"
    >
      <div className="flex h-8 shrink-0 items-stretch justify-between border-b border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] pr-2">
        <div role="tablist" aria-label="Utility panel tabs" className="flex h-full items-stretch">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "output"}
            onClick={() => setSubTab("output")}
            className={tabCls(subTab === "output")}
          >
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Output</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "telemetry"}
            onClick={() => setSubTab("telemetry")}
            className={tabCls(subTab === "telemetry")}
          >
            Telemetry
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "cli"}
            onClick={() => setSubTab("cli")}
            className={tabCls(subTab === "cli")}
          >
            CLI Reference
          </button>
        </div>

        <div className="flex items-center gap-1">
          {subTab === "output" && logs.length > 0 && (
            <button
              type="button"
              onClick={onClearLogs}
              className="h-6 cursor-pointer rounded-[4px] bg-transparent px-2 text-[11px] text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bottom panel"
            title="Close panel (⌘J)"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="scroll-thin flex-1 overflow-y-auto px-4 py-2 font-mono text-[12px] leading-relaxed tabular-nums">
        {subTab === "output" && (
          logs.length === 0 ? (
            <p className="text-[var(--wb-ink-3)]">
              Ready. Workspace events and backend connection diagnostics appear here.
            </p>
          ) : (
            <div className="space-y-1">
              {logs.map((entry) => (
                <div key={entry.id} className="flex items-baseline gap-3">
                  <span className="shrink-0 text-[var(--wb-ink-3)]">{entry.ts}</span>
                  <span
                    className={
                      entry.level === "error"
                        ? "shrink-0 text-[var(--wb-fail-ink)]"
                        : entry.level === "warn"
                          ? "shrink-0 text-[var(--wb-warn-ink)]"
                          : "shrink-0 text-[var(--wb-accent-hover)]"
                    }
                  >
                    [{entry.level}]
                  </span>
                  <span className="min-w-0 break-words text-[var(--wb-ink-2)]">{entry.text}</span>
                </div>
              ))}
            </div>
          )
        )}

        {subTab === "telemetry" && (
          <div className="grid grid-cols-2 gap-x-8 gap-y-1.5 sm:grid-cols-4">
            <TelemetryRow label="Core (:8080)" value={backendOnline ? "UP" : "OFFLINE"} />
            <TelemetryRow label="Active rules" value={overview.activeRulesCount} />
            <TelemetryRow label="Review queue" value={overview.reviewQueueCount} />
            <TelemetryRow label="Open cases" value={overview.openCasesCount ?? 0} />
            <TelemetryRow label="Signed packs" value={overview.signedPacksCount ?? 0} />
            <TelemetryRow label="Webhook DLQ" value={overview.webhookDlqCount ?? 0} />
            <TelemetryRow label="Queued/active jobs" value={overview.activeJobsCount ?? 0} />
            <TelemetryRow label="Audit chains" value={overview.chainCount} />
            <TelemetryRow label="Batch runs" value={overview.batchRunCount} />
            <TelemetryRow label="Doc exceptions" value={overview.docExceptionCount} />
            <TelemetryRow label="Diff changes" value={overview.totalDiffChanges} />
            <TelemetryRow
              label="Tessera root"
              value={checkpointPrefix ? `${checkpointPrefix}…` : "—"}
            />
          </div>
        )}

        {subTab === "cli" && (
          <div className="space-y-1.5 text-[var(--wb-ink-2)]">
            <CliLine cmd="make dev-web" desc="Start UI-only dashboard dev server (:5173)" />
            <CliLine cmd="docker compose up -d" desc="Start built backend containers without rebuild" />
            <CliLine
              cmd="kfs-verify --bundle <chain>.kfsproof.json"
              desc="Offline Merkle & hash-chain proof verification"
            />
            <CliLine
              cmd="cd services/spring-core && mvn -B test"
              desc="Run Spring Core unit and contract suite"
            />
          </div>
        )}
      </div>
    </section>
  );
}

function TelemetryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-[var(--wb-hairline)] py-1">
      <span className="text-[var(--wb-ink-3)]">{label}</span>
      <span className="font-medium text-[var(--wb-ink)]">{value}</span>
    </div>
  );
}

function CliLine({ cmd, desc }: { cmd: string; desc: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 border-b border-[var(--wb-hairline)] py-1">
      <code className="text-[var(--wb-accent-hover)]">{cmd}</code>
      <span className="font-sans text-[11px] text-[var(--wb-ink-3)]">{desc}</span>
    </div>
  );
}
