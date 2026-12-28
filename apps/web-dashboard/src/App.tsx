import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Database,
  FileText,
  FlaskConical,
  GitCompare,
  KeyRound,
  ListTodo,
  LogOut,
  MessageSquare,
  Moon,
  Package,
  Scale,
  Settings,
  Shield,
  ShieldAlert,
  Sun,
  UserCheck,
  Webhook,
  Zap,
} from "lucide-react";
import {
  ApiHttpError,
  complianceApi,
  type LlmRuntimeMode,
  type LlmSettingsViewDto,
  type SystemHealth,
  type TesseraCheckpoint,
} from "./lib/api";
import { AuthProvider, useAuth } from "./lib/auth";
import { AgentChatPanel } from "./components/AgentChatPanel";
import { CommandPalette } from "./components/CommandPalette";
import { LandingPage } from "./components/LandingPage";
import { MissingKeyModal } from "./components/MissingKeyModal";
import { type OverviewMetrics, OverviewCorridor } from "./components/OverviewCorridor";
import {
  ActivityBar,
  type ActivityLogEntry,
  BottomUtilityPanel,
  EditorTabBar,
  type NavGroupKey,
  type RightDockTab,
  RightInspectorPanel,
  type TabDescriptor,
} from "./components/WorkbenchPanels";
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  TableSkeleton,
  ViewErrorBoundary,
  type RouteView,
  type TabId,
  type WorkbenchTabId,
} from "./components/ui";

const AsyncJobsView = lazy(() =>
  import("./components/AsyncJobsView").then((m) => ({ default: m.AsyncJobsView }))
);
const BatchMappingView = lazy(() =>
  import("./components/BatchMappingView").then((m) => ({ default: m.BatchMappingView }))
);
const CasesWaiversView = lazy(() =>
  import("./components/CasesWaiversView").then((m) => ({ default: m.CasesWaiversView }))
);
const ChangeDiffView = lazy(() =>
  import("./components/ChangeDiffView").then((m) => ({ default: m.ChangeDiffView }))
);
const DecisionGateView = lazy(() =>
  import("./components/DecisionGateView").then((m) => ({ default: m.DecisionGateView }))
);
const DocumentAuditView = lazy(() =>
  import("./components/DocumentAuditView").then((m) => ({ default: m.DocumentAuditView }))
);
const EmployeeQaView = lazy(() =>
  import("./components/EmployeeQaView").then((m) => ({ default: m.EmployeeQaView }))
);
const HealthView = lazy(() =>
  import("./components/HealthView").then((m) => ({ default: m.HealthView }))
);
const JurisdictionPacksView = lazy(() =>
  import("./components/JurisdictionPacksView").then((m) => ({
    default: m.JurisdictionPacksView,
  }))
);
const LlmSettingsView = lazy(() =>
  import("./components/LlmSettingsView").then((m) => ({ default: m.LlmSettingsView }))
);
const RuleDemoView = lazy(() =>
  import("./components/RuleDemoView").then((m) => ({ default: m.RuleDemoView }))
);
const RulesView = lazy(() =>
  import("./components/RulesView").then((m) => ({ default: m.RulesView }))
);
const TrustLedgerView = lazy(() =>
  import("./components/TrustLedgerView").then((m) => ({ default: m.TrustLedgerView }))
);
const WebhooksView = lazy(() =>
  import("./components/WebhooksView").then((m) => ({ default: m.WebhooksView }))
);

const THEME_STORAGE_KEY = "kfs_wb_theme_v1";

function readInitialTheme(): "dark" | "light" {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // Ignore storage access failures in private browsing or test sandboxes
  }
  return "dark";
}

function nowTimeStamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function ViewLoadingFallback() {
  return (
    <div
      className="px-4 py-3"
      aria-busy="true"
      aria-label="Loading workspace module"
    >
      <TableSkeleton rows={4} />
    </div>
  );
}

const WORKBENCH_NAV_ITEMS: TabDescriptor[] = [
  // Core Checks
  { id: "gate", label: "Decision Gate", group: "checks", icon: Zap },
  { id: "docs", label: "Document Checks", group: "checks", icon: FileText },
  { id: "batches", label: "Spreadsheet Batch", group: "checks", icon: Database },
  { id: "cases", label: "Exceptions & Waivers", group: "checks", icon: ShieldAlert },
  { id: "diff", label: "Rule Impact", group: "checks", icon: GitCompare },
  // Rules & Packs
  { id: "rules", label: "Rules & Approval", group: "rules", icon: Scale },
  { id: "packs", label: "Jurisdiction Packs", group: "rules", icon: Package },
  { id: "qa", label: "Policy Chat", group: "rules", icon: MessageSquare },
  // Trust & Ops
  { id: "trust", label: "Logs & Privacy", group: "ops", icon: Shield },
  { id: "webhooks", label: "Webhooks & DLQ", group: "ops", icon: Webhook },
  { id: "jobs", label: "Async Jobs", group: "ops", icon: ListTodo },
  { id: "health", label: "System Health", group: "ops", icon: Activity },
  { id: "settings", label: "AI & Keys", group: "ops", icon: Settings },
];

const NAV_GROUPS: Array<{ key: NavGroupKey; label: string }> = [
  { key: "checks", label: "Core Checks" },
  { key: "rules", label: "Rules & Packs" },
  { key: "ops", label: "Trust & Ops" },
];

const TAB_META_MAP = Object.fromEntries(
  WORKBENCH_NAV_ITEMS.map((item) => [item.id, item])
) as Record<WorkbenchTabId, TabDescriptor>;

function readHashRoute(): RouteView {
  const h = window.location.hash.replace(/^#/, "") as RouteView;
  if (h === "demo") return "demo";
  return WORKBENCH_NAV_ITEMS.some((n) => n.id === h) ? h : "home";
}

const INITIAL_OVERVIEW: OverviewMetrics = {
  activeRulesCount: 0,
  reviewQueueCount: 0,
  openCasesCount: 0,
  signedPacksCount: 0,
  webhookDlqCount: 0,
  activeJobsCount: 0,
  docExceptionCount: 0,
  batchRunCount: 0,
  totalDiffChanges: 0,
  chainCount: 0,
  tesseraTreeSize: null,
  tesseraRootPrefix: null,
};

function formatRoleLabel(role: string): string {
  return role
    .replace(/^ROLE_/, "")
    .split("_")
    .map((part) => (part ? part[0] + part.slice(1).toLowerCase() : ""))
    .join(" ");
}

function AppShell() {
  const {
    authMode,
    oidcConfigured,
    oidcIssuerUri,
    personas,
    session,
    loading: authLoading,
    authError,
    switchPersona,
    setOidcBearerToken,
    signOut,
  } = useAuth();
  const [route, setRoute] = useState<RouteView>(readHashRoute);
  const [openTabs, setOpenTabs] = useState<WorkbenchTabId[]>(() => {
    const initial = readHashRoute();
    return initial !== "home" && initial !== "demo" ? [initial] : ["rules"];
  });
  const [theme, setTheme] = useState<"dark" | "light">(readInitialTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [rightDockTab, setRightDockTab] = useState<RightDockTab>("inspector");
  const [rightPanelWidth, setRightPanelWidth] = useState(256);
  const [bottomPanelOpen, setBottomPanelOpen] = useState(false);
  const [bottomPanelHeight, setBottomPanelHeight] = useState(184);
  const [draggingHandle, setDraggingHandle] = useState<"left" | "right" | "bottom" | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [checkpoint, setCheckpoint] = useState<TesseraCheckpoint | null>(null);
  const [tesseraHealth, setTesseraHealth] = useState<Record<string, unknown> | null>(null);
  const [overview, setOverview] = useState<OverviewMetrics>(INITIAL_OVERVIEW);
  const [focusedCaseId, setFocusedCaseId] = useState<string | null>(null);
  const [focusedChainId, setFocusedChainId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [llmSettings, setLlmSettings] = useState<LlmSettingsViewDto | null>(null);
  const [llmSwitching, setLlmSwitching] = useState(false);
  const [personaSwitching, setPersonaSwitching] = useState(false);
  const [oidcTokenInput, setOidcTokenInput] = useState("");
  const [oidcSubmitting, setOidcSubmitting] = useState(false);
  const [keyModalReason, setKeyModalReason] = useState<"missing_key" | "consent_required" | null>(
    null
  );
  const logSeqRef = useRef(0);

  const appendLog = useCallback((level: "info" | "warn" | "error", text: string) => {
    logSeqRef.current += 1;
    const id = `log-${logSeqRef.current}`;
    const ts = nowTimeStamp();
    setActivityLogs((prev) => [...prev.slice(-99), { id, ts, level, text }]);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  const selectRoute = useCallback((next: RouteView) => {
    setErrorMsg(null);
    setRoute(next);
    if (next !== "home" && next !== "demo") {
      setOpenTabs((prev) => (prev.includes(next) ? prev : [...prev, next]));
    }
    const targetHash = next === "home" ? "#home" : `#${next}`;
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, "", targetHash);
    }
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const selectTab = useCallback(
    (next: TabId) => {
      selectRoute(next);
    },
    [selectRoute]
  );

  const closeWorkbenchTab = useCallback(
    (id: WorkbenchTabId) => {
      setOpenTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.indexOf(id);
        const nextTabs = prev.filter((t) => t !== id);
        if (route === id) {
          const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? nextTabs[0];
          if (fallback) {
            setRoute(fallback);
            const targetHash = `#${fallback}`;
            if (window.location.hash !== targetHash) {
              window.history.pushState(null, "", targetHash);
            }
          }
        }
        return nextTabs;
      });
    },
    [route]
  );

  useEffect(() => {
    const handleHashChange = () => {
      const next = readHashRoute();
      setRoute(next);
      if (next !== "home" && next !== "demo") {
        setOpenTabs((prev) => (prev.includes(next) ? prev : [...prev, next]));
      }
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const toggleAgent = useCallback(() => {
    if (rightPanelOpen && rightDockTab === "agent") {
      setRightPanelOpen(false);
    } else {
      setRightDockTab("agent");
      setRightPanelOpen(true);
    }
  }, [rightPanelOpen, rightDockTab]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (key === "b") {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      } else if (key === "j") {
        e.preventDefault();
        setBottomPanelOpen((prev) => !prev);
      } else if (key === "i") {
        e.preventDefault();
        toggleAgent();
      } else if (e.key === "\\") {
        e.preventDefault();
        setRightPanelOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleAgent]);

  const activeRightPanelWidth =
    rightDockTab === "agent"
      ? clamp(Math.max(rightPanelWidth, 360), 320, 560)
      : rightPanelWidth;

  const startResize = useCallback(
    (kind: "left" | "right" | "bottom", startClientX: number, startClientY: number) => {
      const startLeft = sidebarWidth;
      const startRight = activeRightPanelWidth;
      const startBottom = bottomPanelHeight;
      setDraggingHandle(kind);

      const handleMove = (ev: MouseEvent) => {
        if (kind === "left") {
          setSidebarWidth(clamp(startLeft + (ev.clientX - startClientX), 200, 360));
        } else if (kind === "right") {
          setRightPanelWidth(clamp(startRight + (startClientX - ev.clientX), 220, 560));
        } else {
          setBottomPanelHeight(clamp(startBottom + (startClientY - ev.clientY), 130, 360));
        }
      };

      const handleUp = () => {
        setDraggingHandle(null);
        window.removeEventListener("mousemove", handleMove);
        window.removeEventListener("mouseup", handleUp);
      };

      window.addEventListener("mousemove", handleMove);
      window.addEventListener("mouseup", handleUp);
    },
    [sidebarWidth, activeRightPanelWidth, bottomPanelHeight]
  );

  const refreshOverview = useCallback(async () => {
    if (authMode === "oidc" && !session) {
      try {
        const h = await complianceApi.getHealth();
        setHealth(h);
      } catch {
        setHealth(null);
      }
      setCheckpoint(null);
      setTesseraHealth(null);
      setLlmSettings(null);
      setOverview(INITIAL_OVERVIEW);
      return;
    }
    try {
      const [h, rules, queue, openCases, docs, batches, diffs, chains, cp, llm, packs, dlq, jobs, tHealth] =
        await Promise.all([
          complianceApi.getHealth(),
          complianceApi.listActiveRules().catch(() => []),
          complianceApi.listReviewQueue().catch(() => []),
          complianceApi.listCases({ status: "OPEN" }).catch(() => []),
          complianceApi.listDocumentAudits().catch(() => []),
          complianceApi.listBatches().catch(() => []),
          complianceApi.listDiffs().catch(() => []),
          complianceApi.listAuditChains().catch(() => []),
          complianceApi.getTesseraCheckpoint().catch(() => null),
          complianceApi.getLlmSettings().catch(() => null),
          complianceApi.listJurisdictionPacks().catch(() => []),
          complianceApi.listWebhookDlq().catch(() => []),
          complianceApi.listAsyncJobs(50).catch(() => []),
          complianceApi.tesseraHealth().catch(() => null),
        ]);
      const activeJobsCount = Array.isArray(jobs)
        ? jobs.filter(
            (j) => j.status === "QUEUED" || j.status === "RUNNING" || j.status === "FAILED"
          ).length
        : 0;
      setHealth(h);
      setCheckpoint(cp);
      setTesseraHealth(tHealth);
      setLlmSettings(llm);
      setOverview({
        activeRulesCount: rules.length,
        reviewQueueCount: queue.length,
        openCasesCount: openCases.length,
        signedPacksCount: packs.length,
        webhookDlqCount: dlq.length,
        activeJobsCount,
        docExceptionCount: docs.filter((d) => d.overallVerdict !== "PASS").length,
        batchRunCount: batches.length,
        totalDiffChanges: diffs.reduce((acc, d) => acc + (d.changedCount || 0), 0),
        chainCount: chains.length,
        tesseraTreeSize: cp?.treeSize ?? null,
        tesseraRootPrefix: cp?.rootHashHex ? cp.rootHashHex.slice(0, 10) : null,
      });
      appendLog(
        "info",
        `Telemetry synced: rules=${rules.length} cases=${openCases.length} packs=${packs.length} dlq=${dlq.length}`
      );
    } catch {
      setHealth(null);
      setCheckpoint(null);
      setTesseraHealth(null);
      setLlmSettings(null);
      setOverview(INITIAL_OVERVIEW);
      appendLog("warn", "Compliance service (:8080) unreachable during telemetry sync.");
    }
  }, [authMode, session, appendLog]);

  useEffect(() => {
    if (!authLoading) {
      void refreshOverview();
    }
  }, [authLoading, session?.token, refreshOverview]);

  async function handleQuickLoadPacks() {
    setLoadingOverview(true);
    setErrorMsg(null);
    const actor = session?.subject ?? "compliance-officer-1";
    try {
      await Promise.all([
        complianceApi.loadPack("rule-packs/central/rbi_kfs_2025.yaml", true, actor),
        complianceApi.loadPack("rule-packs/states/mh_mla_2014.yaml", true, actor),
      ]);
      appendLog("info", "Loaded built-in packs: rbi_kfs_2025, mh_mla_2014.");
      await refreshOverview();
    } catch (err) {
      const msg = (err as Error).message;
      setErrorMsg(msg);
      appendLog("error", `Failed loading packs: ${msg}`);
    } finally {
      setLoadingOverview(false);
    }
  }

  async function handlePersonaChange(nextPersonaId: string) {
    if (!nextPersonaId) return;
    setPersonaSwitching(true);
    setErrorMsg(null);
    try {
      await switchPersona(nextPersonaId);
      appendLog("info", `Switched persona to ${nextPersonaId}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      appendLog("error", msg);
    } finally {
      setPersonaSwitching(false);
    }
  }

  async function handleOidcSignIn(e: React.FormEvent) {
    e.preventDefault();
    setOidcSubmitting(true);
    setErrorMsg(null);
    try {
      await setOidcBearerToken(oidcTokenInput);
      setOidcTokenInput("");
    } catch {
      // Error surfaced via authError
    } finally {
      setOidcSubmitting(false);
    }
  }

  const handleViewError = useCallback(
    (msg: string) => {
      if (msg.includes("Spring Core service (:8080) is not running")) {
        setHealth(null);
        appendLog("warn", "Spring Core service (:8080) is offline.");
        return;
      }
      setErrorMsg(msg);
      appendLog("error", msg);
    },
    [appendLog]
  );

  const handleSwitchLlmMode = useCallback(
    async (target: LlmRuntimeMode) => {
      setErrorMsg(null);
      setLlmSwitching(true);
      try {
        const updated = await complianceApi.setLlmMode({ mode: target });
        setLlmSettings(updated);
        appendLog("info", `Switched LLM execution mode to ${target}.`);
      } catch (err) {
        if (err instanceof ApiHttpError && err.code === "MISSING_ACTIVE_API_KEY") {
          setKeyModalReason("missing_key");
        } else if (err instanceof ApiHttpError && err.code === "RETENTION_ACK_REQUIRED") {
          setKeyModalReason("consent_required");
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          setErrorMsg(msg);
          appendLog("error", msg);
        }
      } finally {
        setLlmSwitching(false);
      }
    },
    [appendLog]
  );

  const handleActivityGroupSelect = useCallback(
    (group: NavGroupKey) => {
      setSidebarCollapsed(false);
      const firstInGroup = WORKBENCH_NAV_ITEMS.find((i) => i.group === group);
      if (firstInGroup) selectRoute(firstInGroup.id);
    },
    [selectRoute]
  );

  const activeMode = llmSettings?.activeMode ?? "LOCAL_OLLAMA";

  const activeTabMeta = useMemo(
    () =>
      route !== "home" && route !== "demo"
        ? TAB_META_MAP[route] ?? TAB_META_MAP.rules
        : TAB_META_MAP.rules,
    [route]
  );

  const activeGroupLabel = useMemo(
    () => NAV_GROUPS.find((g) => g.key === activeTabMeta.group)?.label ?? "Rules & Packs",
    [activeTabMeta]
  );

  const sharedOverlays = (
    <>
      <MissingKeyModal
        open={keyModalReason !== null}
        reason={keyModalReason ?? "missing_key"}
        settings={llmSettings}
        onClose={() => setKeyModalReason(null)}
        onActivated={(next) => {
          setLlmSettings(next);
          setKeyModalReason(null);
        }}
        onOpenFullSettings={() => {
          setKeyModalReason(null);
          selectRoute("settings");
        }}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        activeRoute={route}
        onNavigate={selectRoute}
        theme={theme}
        onToggleTheme={toggleTheme}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        onToggleBottomPanel={() => setBottomPanelOpen((o) => !o)}
        onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
        onToggleAgent={toggleAgent}
        activeLlmMode={activeMode}
        onSwitchLlmMode={(mode) => void handleSwitchLlmMode(mode)}
        authMode={authMode}
        personas={personas}
        activePersonaId={session?.personaId ?? session?.subject ?? null}
        onSelectPersona={(personaId) => void handlePersonaChange(personaId)}
      />
    </>
  );

  const hasBanner = activeMode === "BYOK_API" || health === null || Boolean(errorMsg);

  const statusBanners = hasBanner ? (
    <div className="divide-y divide-[var(--wb-hairline)] border-b border-[var(--wb-hairline)]">
      {activeMode === "BYOK_API" && (
        <div
          role="status"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-[var(--wb-accent)] bg-[var(--wb-accent-soft)] px-4 py-1.5 text-[12px] text-[var(--wb-ink)]"
        >
          <span>
            <strong className="font-semibold">API Key Mode Active:</strong> Document reading, rule
            creation, and policy chat are using your saved API key.
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => selectRoute("settings")}
              className={BTN_SECONDARY}
            >
              Manage Keys
            </button>
            <button
              type="button"
              disabled={llmSwitching}
              onClick={() => void handleSwitchLlmMode("LOCAL_OLLAMA")}
              className={BTN_PRIMARY}
            >
              Use Local AI
            </button>
          </div>
        </div>
      )}

      {health === null && (
        <div
          role="status"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-4 py-1.5 text-[12px] text-[var(--wb-warn-ink)]"
        >
          <span>
            Compliance service offline (<span className="font-mono font-semibold">:8080</span>).
            Start the backend stack to run live checks.
          </span>
          <button
            type="button"
            onClick={() => void refreshOverview()}
            className="inline-flex h-6 cursor-pointer items-center rounded-[4px] bg-transparent px-2 text-[11px] font-medium text-[var(--wb-ink)] hover:bg-[var(--wb-active-fill)]"
          >
            Retry Connection
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-4 py-1.5 text-[12px] font-medium text-[var(--wb-fail-ink)]"
        >
          <span className="font-mono">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="inline-flex h-6 cursor-pointer items-center rounded-[4px] bg-transparent px-2 text-[11px] font-medium text-[var(--wb-ink)] hover:bg-[var(--wb-active-fill)]"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  ) : null;

  /* #home remains OUTSIDE .wb-shell so LandingPage.tsx renders 100% untouched */
  if (route === "home") {
    return (
      <>
        <LandingPage
          onNavigate={selectTab}
          activeRulesCount={overview.activeRulesCount}
          tesseraTreeSize={overview.tesseraTreeSize}
        />
        <div className="wb-shell" data-wb-theme={theme} data-theme={theme}>
          {sharedOverlays}
        </div>
      </>
    );
  }

  /* #demo Practice Sandbox inside boxless .wb-shell */
  if (route === "demo") {
    return (
      <div
        className="wb-shell flex min-h-dvh flex-col"
        data-wb-theme={theme}
        data-theme={theme}
      >
        <header className="sticky top-0 z-20 flex min-h-[36px] flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] px-3 py-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => selectRoute("home")}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[4px] bg-transparent px-2 text-[12px] font-semibold text-[var(--wb-ink)] hover:bg-[var(--wb-hover-fill)]"
            >
              <span className="flex h-4 w-4 items-center justify-center rounded-[3px] bg-[var(--wb-accent)] text-[var(--wb-accent-ink)]">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
              </span>
              <span>code-as-auditor</span>
            </button>
            <span className="rounded-[3px] bg-[var(--wb-accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--wb-accent-hover)]">
              Safe Practice Mode
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <div
              role="group"
              aria-label="LLM execution mode"
              className="inline-flex items-center rounded-[4px] bg-[var(--wb-hover-fill)] p-0.5"
            >
              <button
                type="button"
                disabled={llmSwitching}
                aria-pressed={activeMode === "LOCAL_OLLAMA"}
                onClick={() => void handleSwitchLlmMode("LOCAL_OLLAMA")}
                className={`h-5 cursor-pointer rounded-[3px] px-2 text-[11px] font-medium transition-colors ${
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
                aria-pressed={activeMode === "BYOK_API"}
                onClick={() => void handleSwitchLlmMode("BYOK_API")}
                className={`h-5 cursor-pointer rounded-[3px] px-2 text-[11px] font-medium transition-colors ${
                  activeMode === "BYOK_API"
                    ? "bg-[var(--wb-active-fill)] text-[var(--wb-ink)]"
                    : "bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
                }`}
              >
                API Key
              </button>
            </div>

            <button
              type="button"
              onClick={() => selectRoute("settings")}
              className={BTN_SECONDARY}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AI Settings</span>
            </button>

            <button
              type="button"
              onClick={() => selectRoute("home")}
              className={BTN_SECONDARY}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Home</span>
            </button>

            <button
              type="button"
              onClick={() => selectRoute("rules")}
              className={BTN_PRIMARY}
            >
              <span>Open Workbench</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              aria-pressed={theme === "dark"}
              title={theme === "dark" ? "Switch to Crisp Light theme" : "Switch to IDE Dark theme"}
              className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        <main className="w-full flex-1 bg-[var(--wb-bg)]">
          {statusBanners}
          <ViewErrorBoundary resetKey="demo">
            <Suspense fallback={<ViewLoadingFallback />}>
              <RuleDemoView
                llmSettings={llmSettings}
                onError={handleViewError}
                onOpenSettings={() => selectRoute("settings")}
              />
            </Suspense>
          </ViewErrorBoundary>
        </main>

        {sharedOverlays}
      </div>
    );
  }

  const tab: WorkbenchTabId = route;
  const activeScopeKey = `${tab}-${session?.subject ?? "anon"}-${session?.tenantId ?? "none"}`;

  /* Enterprise OIDC SSO Sign-In (floating .wb-overlay on #0E0F12 canvas) */
  if (authMode === "oidc" && !session && !authLoading) {
    return (
      <div
        className="wb-shell flex min-h-dvh flex-col items-center justify-center px-4 py-10"
        data-wb-theme={theme}
        data-theme={theme}
      >
        <div className="wb-overlay w-full max-w-md rounded-[6px] p-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-[var(--wb-accent)] text-[var(--wb-accent-ink)]">
                <Shield className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-[14px] font-semibold tracking-tight text-[var(--wb-ink)]">
                  Enterprise SSO Sign-In
                </h1>
                <p className="text-[12px] text-[var(--wb-ink-2)]">
                  Code-as-Auditor Compliance Workbench
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              aria-pressed={theme === "dark"}
              title={theme === "dark" ? "Switch to Crisp Light theme" : "Switch to IDE Dark theme"}
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-[var(--wb-ink-2)]">
            This environment requires an authenticated OIDC identity token with verified tenant and
            role claims before opening workspace records.
          </p>

          {oidcIssuerUri && (
            <div className="mt-3 border-l-2 border-[var(--wb-hairline)] bg-[var(--wb-surface)] px-3 py-2 text-[11px] text-[var(--wb-ink-2)]">
              <span className="font-medium text-[var(--wb-ink-3)]">OIDC Issuer:</span>{" "}
              <span className="font-mono font-medium text-[var(--wb-ink)]">{oidcIssuerUri}</span>
            </div>
          )}

          {!oidcConfigured && (
            <div
              role="status"
              className="mt-3 border-l-2 border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]"
            >
              OIDC issuer is not configured yet. Contact your platform administrator to complete
              identity provider setup.
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="mt-3 border-l-2 border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
            >
              {authError}
            </div>
          )}

          <form onSubmit={(e) => void handleOidcSignIn(e)} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="oidc-bearer-input"
                className="mb-1 block text-xs font-medium text-[var(--wb-ink-2)]"
              >
                Enterprise Bearer Token (JWT)
              </label>
              <input
                id="oidc-bearer-input"
                type="password"
                autoComplete="off"
                value={oidcTokenInput}
                onChange={(e) => setOidcTokenInput(e.target.value)}
                placeholder="Paste OIDC access token"
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </div>

            <button
              type="submit"
              disabled={oidcSubmitting || !oidcTokenInput.trim()}
              className={`${BTN_PRIMARY} w-full`}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{oidcSubmitting ? "Verifying Token…" : "Sign In with SSO Token"}</span>
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wb-hairline)] pt-4">
            <button
              type="button"
              onClick={() => selectRoute("home")}
              className={BTN_SECONDARY}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Home</span>
            </button>
            <button
              type="button"
              onClick={() => selectRoute("demo")}
              className={BTN_SECONDARY}
            >
              <FlaskConical
                className="h-3.5 w-3.5 text-[var(--wb-accent-hover)]"
                aria-hidden="true"
              />
              <span>Try Rule Sandbox</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ============================================================================
     Antigravity / VS Code 5-Zone Boxless IDE Workbench Shell
     ============================================================================ */
  return (
    <div
      className="wb-shell flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden"
      data-wb-theme={theme}
      data-theme={theme}
    >
      <a
        href="#workbench-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[4px] focus:bg-[var(--wb-accent)] focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-[var(--wb-accent-ink)]"
      >
        Skip to main workspace
      </a>

      {/* Zone 1: Top Title & Non-Collapsible Top-Left Menu Bar (36px) */}
      <OverviewCorridor
        activeTab={tab}
        onNavigate={selectRoute}
        onQuickLoadPacks={handleQuickLoadPacks}
        onRefresh={() => void refreshOverview()}
        loadingOverview={loadingOverview}
        llmSettings={llmSettings}
        onSwitchLlmMode={(mode) => void handleSwitchLlmMode(mode)}
        llmSwitching={llmSwitching}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        bottomPanelOpen={bottomPanelOpen}
        onToggleBottomPanel={() => setBottomPanelOpen((o) => !o)}
        rightPanelOpen={rightPanelOpen}
        onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
        agentOpen={rightPanelOpen && rightDockTab === "agent"}
        onToggleAgent={toggleAgent}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      {/* Middle Row: Activity Bar + Primary Sidebar + Main Workbench + Right Inspector */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
        {/* Zone 2: Far-Left 48px Activity Bar */}
        <ActivityBar
          activeGroup={activeTabMeta.group}
          sidebarOpen={!sidebarCollapsed}
          onToggleExplorer={() => setSidebarCollapsed((c) => !c)}
          onSelectGroup={handleActivityGroupSelect}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenSandbox={() => selectRoute("demo")}
          onOpenSettings={() => selectRoute("settings")}
          settingsActive={tab === "settings"}
        />

        {/* Zone 3: Collapsible & Resizable Primary Sidebar (Explorer Tree) */}
        {!sidebarCollapsed && (
          <>
            <aside
              id="workbench-sidebar"
              aria-label="Workspace sidebar"
              style={{ "--wb-sb-w": `${sidebarWidth}px` } as CSSProperties}
              className="flex shrink-0 flex-col justify-between border-b border-[var(--wb-hairline)] bg-[var(--wb-surface)] lg:h-full lg:w-[var(--wb-sb-w)] lg:border-b-0"
            >
              <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
                {/* 13 Workbench Nav Buttons in 3 Collapsible Tree Groups */}
                <nav
                  aria-label="Compliance workspaces"
                  className="divide-y divide-[var(--wb-hairline)] py-1"
                >
                  {NAV_GROUPS.map((group) => {
                    const items = WORKBENCH_NAV_ITEMS.filter((i) => i.group === group.key);
                    return (
                      <details key={group.key} open className="group py-0.5">
                        <summary className="wb-sidebar-section-header">
                          <ChevronRight
                            className="h-3 w-3 shrink-0 transition-transform duration-150 group-open:rotate-90"
                            aria-hidden="true"
                          />
                          <span>{group.label}</span>
                        </summary>
                        <div className="flex flex-wrap gap-0.5 pb-1 lg:flex-col lg:gap-0">
                          {items.map((item) => {
                            const Icon = item.icon;
                            const active = tab === item.id;
                            const badge =
                              item.id === "rules" && overview.reviewQueueCount > 0
                                ? {
                                    count: overview.reviewQueueCount,
                                    cls: "bg-[var(--wb-accent-soft)] text-[var(--wb-accent-hover)]",
                                  }
                                : item.id === "cases" && (overview.openCasesCount ?? 0) > 0
                                  ? {
                                      count: overview.openCasesCount ?? 0,
                                      cls: "bg-[var(--wb-warn-bg)] text-[var(--wb-warn-ink)]",
                                    }
                                  : item.id === "webhooks" && (overview.webhookDlqCount ?? 0) > 0
                                    ? {
                                        count: overview.webhookDlqCount ?? 0,
                                        cls: "bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]",
                                      }
                                    : item.id === "jobs" && (overview.activeJobsCount ?? 0) > 0
                                      ? {
                                          count: overview.activeJobsCount ?? 0,
                                          cls: "bg-[var(--wb-active-fill)] text-[var(--wb-ink-2)]",
                                        }
                                      : null;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => selectRoute(item.id)}
                                aria-current={active ? "page" : undefined}
                                title={item.label}
                                className={`flex h-7 cursor-pointer items-center justify-between gap-2 border-l-2 py-0 pr-3 pl-4 text-left text-[13px] transition-colors lg:w-full ${
                                  active
                                    ? "border-l-[var(--wb-accent)] bg-[var(--wb-active-fill)] font-medium text-[var(--wb-ink)]"
                                    : "border-l-transparent bg-transparent font-normal text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <Icon
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      active ? "text-[var(--wb-accent)]" : "text-[var(--wb-ink-3)]"
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{item.label}</span>
                                </span>
                                {badge && (
                                  <span
                                    className={`shrink-0 rounded-[3px] px-1.5 py-0.25 font-mono text-[11px] font-medium tabular-nums ${badge.cls}`}
                                  >
                                    {badge.count}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </details>
                    );
                  })}
                </nav>
              </div>

              {/* Flush Bottom Account / Dev Persona Switcher (No card box) */}
              <div className="shrink-0 space-y-2 border-t border-[var(--wb-hairline)] px-3 py-2.5">
                {session && (
                  <div aria-label="Signed-in account" className="text-[12px]">
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate font-medium text-[var(--wb-ink)]">
                          <UserCheck
                            className="h-3.5 w-3.5 shrink-0 text-[var(--wb-accent)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">{session.displayName}</span>
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--wb-ink-3)]">
                          <span className="font-mono text-[var(--wb-ink-2)]">
                            {session.tenantId}
                          </span>
                          <span className="rounded-[3px] bg-[var(--wb-accent-soft)] px-1.5 py-0.25 text-[11px] font-medium text-[var(--wb-accent-hover)]">
                            {formatRoleLabel(session.primaryRole)}
                          </span>
                        </p>
                      </div>
                      {authMode === "oidc" && (
                        <button
                          type="button"
                          onClick={signOut}
                          aria-label="Sign out"
                          title="Sign out"
                          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
                        >
                          <LogOut className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {authMode === "dev" && personas.length > 0 && (
                      <div className="mt-2">
                        <label htmlFor="dev-persona-select" className="sr-only">
                          Switch demo account
                        </label>
                        <select
                          id="dev-persona-select"
                          aria-label="Switch demo account"
                          disabled={personaSwitching}
                          value={session.personaId ?? session.subject}
                          onChange={(e) => void handlePersonaChange(e.target.value)}
                          className="wb-input w-full cursor-pointer rounded-[4px] px-2 py-1 text-[12px] font-normal text-[var(--wb-ink)] disabled:opacity-50"
                        >
                          {personas.map((persona) => (
                            <option key={persona.personaId} value={persona.personaId}>
                              {persona.displayName} ({persona.tenantId})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => selectRoute("demo")}
                  aria-label="Rule Sandbox"
                  title="Rule Sandbox"
                  className="hidden h-7 w-full cursor-pointer items-center justify-between rounded-[4px] bg-transparent px-2 text-[12px] font-medium text-[var(--wb-ink-2)] transition-colors hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)] lg:flex"
                >
                  <span className="flex items-center gap-2">
                    <FlaskConical
                      className="h-3.5 w-3.5 shrink-0 text-[var(--wb-accent)]"
                      aria-hidden="true"
                    />
                    <span>Rule Sandbox</span>
                  </span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </aside>

            {/* 1px Vertical Resize Handle (Left Sidebar) */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize primary sidebar"
              data-dragging={draggingHandle === "left"}
              onMouseDown={(e) => startResize("left", e.clientX, e.clientY)}
              className="wb-resize-v hidden lg:block"
            />
          </>
        )}

        {/* Zone 4: Main Workbench Pane (36px Top Tab Bar + Full-Bleed Canvas + Collapsible Bottom Panel) */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--wb-bg)]">
          <EditorTabBar
            openTabs={openTabs}
            activeTab={tab}
            tabMeta={TAB_META_MAP}
            onSelectTab={(id) => selectRoute(id)}
            onCloseTab={closeWorkbenchTab}
          />

          {statusBanners}

          <main
            id="workbench-main"
            tabIndex={-1}
            className="scroll-thin min-h-0 min-w-0 flex-1 bg-[var(--wb-bg)] focus:outline-none lg:overflow-y-auto"
          >
            <ViewErrorBoundary resetKey={activeScopeKey}>
              <Suspense fallback={<ViewLoadingFallback />}>
                <div key={activeScopeKey} className="min-h-full w-full">
                  {tab === "gate" && (
                    <DecisionGateView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                      onOpenCase={(caseId) => {
                        setFocusedCaseId(caseId);
                        selectRoute("cases");
                      }}
                      onOpenChain={(chainId) => {
                        setFocusedChainId(chainId);
                        selectRoute("trust");
                      }}
                    />
                  )}
                  {tab === "rules" && (
                    <RulesView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                      overview={overview}
                      backendOnline={health !== null}
                      onNavigate={selectTab}
                    />
                  )}
                  {tab === "packs" && (
                    <JurisdictionPacksView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                      onOpenRulesQueue={() => selectRoute("rules")}
                    />
                  )}
                  {tab === "cases" && (
                    <CasesWaiversView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                      initialCaseId={focusedCaseId}
                      onClearInitialCase={() => setFocusedCaseId(null)}
                    />
                  )}
                  {tab === "docs" && (
                    <DocumentAuditView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                    />
                  )}
                  {tab === "batches" && (
                    <BatchMappingView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                    />
                  )}
                  {tab === "diff" && (
                    <ChangeDiffView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                    />
                  )}
                  {tab === "qa" && <EmployeeQaView onError={handleViewError} />}
                  {tab === "trust" && (
                    <TrustLedgerView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                      initialChainId={focusedChainId}
                      onClearInitialChain={() => setFocusedChainId(null)}
                    />
                  )}
                  {tab === "webhooks" && (
                    <WebhooksView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                    />
                  )}
                  {tab === "jobs" && (
                    <AsyncJobsView
                      onError={handleViewError}
                      onDataChanged={refreshOverview}
                    />
                  )}
                  {tab === "health" && (
                    <HealthView
                      health={health}
                      metrics={overview}
                      checkpoint={checkpoint}
                      tesseraHealth={tesseraHealth}
                      llmSettings={llmSettings}
                      refreshing={loadingOverview}
                      onRefresh={() => void refreshOverview()}
                      onNavigate={selectTab}
                    />
                  )}
                  {tab === "settings" && (
                    <LlmSettingsView
                      settings={llmSettings}
                      onSettingsChanged={setLlmSettings}
                      onError={handleViewError}
                      onRequireKeyModal={setKeyModalReason}
                    />
                  )}
                </div>
              </Suspense>
            </ViewErrorBoundary>
          </main>

          {bottomPanelOpen && (
            <>
              {/* 1px Horizontal Resize Handle (Bottom Utility Panel) */}
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize bottom panel"
                data-dragging={draggingHandle === "bottom"}
                onMouseDown={(e) => startResize("bottom", e.clientX, e.clientY)}
                className="wb-resize-h"
              />
              <BottomUtilityPanel
                height={bottomPanelHeight}
                logs={activityLogs}
                overview={overview}
                backendOnline={health !== null}
                checkpointPrefix={overview.tesseraRootPrefix}
                onClearLogs={() => setActivityLogs([])}
                onClose={() => setBottomPanelOpen(false)}
              />
            </>
          )}
        </div>

        {/* Collapsible & Resizable Right Dock Panel (Agent | Inspector) */}
        {rightPanelOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize right inspector panel"
              data-dragging={draggingHandle === "right"}
              onMouseDown={(e) => startResize("right", e.clientX, e.clientY)}
              className="wb-resize-v hidden xl:block"
            />
            <RightInspectorPanel
              width={activeRightPanelWidth}
              dockTab={rightDockTab}
              onSelectDockTab={setRightDockTab}
              agentContent={
                rightDockTab === "agent" ? (
                  <AgentChatPanel
                    backendOnline={health !== null}
                    onNavigate={selectRoute}
                    onOpenCase={(caseId) => {
                      setFocusedCaseId(caseId);
                      selectRoute("cases");
                    }}
                    onOpenChain={(chainId) => {
                      setFocusedChainId(chainId);
                      selectRoute("trust");
                    }}
                    onDataChanged={() => void refreshOverview()}
                  />
                ) : undefined
              }
              activeLabel={activeTabMeta.label}
              activeGroupLabel={activeGroupLabel}
              backendOnline={health !== null}
              activeMode={activeMode}
              tenantId={session?.tenantId ?? null}
              roleLabel={session ? formatRoleLabel(session.primaryRole) : null}
              overview={overview}
              onClose={() => setRightPanelOpen(false)}
              onRefresh={() => void refreshOverview()}
              onToggleBottomPanel={() => setBottomPanelOpen((o) => !o)}
              onOpenPalette={() => setPaletteOpen(true)}
              onOpenSandbox={() => selectRoute("demo")}
              className={
                rightDockTab === "agent"
                  ? "fixed inset-y-9 right-0 z-30 flex border-l border-[var(--wb-hairline)] xl:static xl:z-auto xl:border-l-0"
                  : "hidden xl:flex"
              }
            />
          </>
        )}
      </div>

      {/* Zone 5: Flush Edge-to-Edge 24px Bottom Status Bar */}
      <footer
        aria-label="Workspace status bar"
        className="sticky bottom-0 z-20 flex h-6 shrink-0 items-center justify-between gap-3 overflow-x-auto border-t border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] px-3 font-mono text-[11px] text-[var(--wb-ink-3)] tabular-nums"
      >
        <div className="flex shrink-0 items-center gap-2.5">
          {health !== null ? (
            <span className="inline-flex items-center gap-1.5 text-[var(--wb-ink-2)]">
              <span
                className="h-1.5 w-1.5 rounded-full bg-[var(--wb-pass-ink)]"
                aria-hidden="true"
              />
              <span>:8080 Online</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void refreshOverview()}
              className="inline-flex cursor-pointer items-center gap-1.5 bg-transparent text-[var(--wb-fail-ink)] hover:underline"
              title="Click to retry backend connection"
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-[var(--wb-fail-ink)]"
                aria-hidden="true"
              />
              <span>:8080 Offline</span>
            </button>
          )}

          <span className="h-3 w-px bg-[var(--wb-hairline)]" aria-hidden="true" />
          <span>PG18 RLS</span>

          {session && (
            <>
              <span className="h-3 w-px bg-[var(--wb-hairline)]" aria-hidden="true" />
              <span className="text-[var(--wb-ink-2)]">
                {session.tenantId} ({formatRoleLabel(session.primaryRole)})
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span>Rules {overview.activeRulesCount}</span>
          <span>Cases {overview.openCasesCount ?? 0}</span>
          <span>DLQ {overview.webhookDlqCount ?? 0}</span>
          <span>Tessera #{overview.tesseraTreeSize ?? "—"}</span>
          <span className="h-3 w-px bg-[var(--wb-hairline)]" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setBottomPanelOpen((o) => !o)}
            className={`cursor-pointer rounded-[3px] px-1.5 py-0.25 text-[11px] transition-colors hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)] ${
              bottomPanelOpen ? "text-[var(--wb-accent)]" : "text-[var(--wb-ink-3)]"
            }`}
            title="Toggle bottom panel (⌘J)"
          >
            Panel ⌘J
          </button>
          <button
            type="button"
            onClick={toggleAgent}
            className={`cursor-pointer rounded-[3px] px-1.5 py-0.25 text-[11px] transition-colors hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)] ${
              rightPanelOpen && rightDockTab === "agent"
                ? "text-[var(--wb-accent)]"
                : "text-[var(--wb-ink-3)]"
            }`}
            title="Toggle Compliance Agent (⌘I)"
          >
            Agent ⌘I
          </button>
          <button
            type="button"
            onClick={() => setRightPanelOpen((o) => !o)}
            className={`cursor-pointer rounded-[3px] px-1.5 py-0.25 text-[11px] transition-colors hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)] ${
              rightPanelOpen && rightDockTab === "inspector"
                ? "text-[var(--wb-accent)]"
                : "text-[var(--wb-ink-3)]"
            }`}
            title="Toggle right inspector (⌘\)"
          >
            Inspector ⌘\
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="cursor-pointer rounded-[3px] px-1.5 py-0.25 text-[11px] text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            title="Open command palette"
          >
            ⌘K
          </button>
        </div>
      </footer>

      {sharedOverlays}
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
