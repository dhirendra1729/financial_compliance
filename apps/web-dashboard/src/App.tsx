import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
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
import { CommandPalette } from "./components/CommandPalette";
import { LandingPage } from "./components/LandingPage";
import { MissingKeyModal } from "./components/MissingKeyModal";
import { type OverviewMetrics, OverviewCorridor } from "./components/OverviewCorridor";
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

function ViewLoadingFallback() {
  return (
    <div
      className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] p-4"
      aria-busy="true"
      aria-label="Loading workspace module"
    >
      <TableSkeleton rows={4} />
    </div>
  );
}

const WORKBENCH_NAV_ITEMS: Array<{
  id: WorkbenchTabId;
  label: string;
  group: "checks" | "rules" | "ops";
  icon: typeof Scale;
}> = [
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

const NAV_GROUPS: Array<{ key: "checks" | "rules" | "ops"; label: string }> = [
  { key: "checks", label: "Core Checks" },
  { key: "rules", label: "Rules & Packs" },
  { key: "ops", label: "Trust & Ops" },
];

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
  const [theme, setTheme] = useState<"dark" | "light">(readInitialTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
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

  useEffect(() => {
    const handleHashChange = () => {
      setRoute(readHashRoute());
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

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
    } catch {
      setHealth(null);
      setCheckpoint(null);
      setTesseraHealth(null);
      setLlmSettings(null);
      setOverview(INITIAL_OVERVIEW);
    }
  }, [authMode, session]);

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
      await refreshOverview();
    } catch (err) {
      setErrorMsg((err as Error).message);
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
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

  const handleViewError = useCallback((msg: string) => {
    if (msg.includes("Spring Core service (:8080) is not running")) {
      setHealth(null);
      return;
    }
    setErrorMsg(msg);
  }, []);

  const handleSwitchLlmMode = useCallback(async (target: LlmRuntimeMode) => {
    setErrorMsg(null);
    setLlmSwitching(true);
    try {
      const updated = await complianceApi.setLlmMode({ mode: target });
      setLlmSettings(updated);
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === "MISSING_ACTIVE_API_KEY") {
        setKeyModalReason("missing_key");
      } else if (err instanceof ApiHttpError && err.code === "RETENTION_ACK_REQUIRED") {
        setKeyModalReason("consent_required");
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLlmSwitching(false);
    }
  }, []);

  const activeMode = llmSettings?.activeMode ?? "LOCAL_OLLAMA";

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
    <div className="mb-4 space-y-2">
      {activeMode === "BYOK_API" && (
        <div
          role="status"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] px-3.5 py-2 text-xs text-[var(--wb-ink)]"
        >
          <span>
            <strong className="font-semibold">API Key Mode Active:</strong> Document reading, rule
            creation, and policy chat are using your saved API key.
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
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
          className="wb-item-enter flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3.5 py-2 text-xs text-[var(--wb-warn-ink)]"
        >
          <span>
            Compliance service offline (<span className="font-mono font-semibold">:8080</span>).
            Start the backend stack to run live checks.
          </span>
          <button
            type="button"
            onClick={() => void refreshOverview()}
            className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-surface)] px-2.5 text-[11px] font-semibold text-[var(--wb-ink)] hover:bg-[var(--wb-surface-2)]"
          >
            Retry Connection
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--wb-fail-ink)]"
        >
          <span className="font-mono">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-surface)] px-2.5 text-[11px] font-semibold text-[var(--wb-ink)] hover:bg-[var(--wb-surface-2)]"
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
        <div className="wb-shell" data-wb-theme={theme}>
          {sharedOverlays}
        </div>
      </>
    );
  }

  /* #demo Practice Sandbox inside .wb-shell */
  if (route === "demo") {
    return (
      <div className="wb-shell flex min-h-dvh flex-col" data-wb-theme={theme}>
        <header className="sticky top-0 z-20 flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-border)] bg-[var(--wb-surface)] px-4 py-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => selectRoute("home")}
              className="inline-flex h-7 cursor-pointer items-center gap-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs font-semibold text-[var(--wb-ink)] transition hover:border-[var(--wb-input-border-hover)]"
            >
              <span className="flex h-4 w-4 items-center justify-center rounded bg-[var(--wb-accent)] text-white">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
              </span>
              <span>code-as-auditor</span>
            </button>
            <span className="inline-flex items-center rounded-md border border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--wb-accent-hover)]">
              Safe Practice Mode
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="group"
              aria-label="LLM execution mode"
              className="inline-flex items-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-0.5"
            >
              <button
                type="button"
                disabled={llmSwitching}
                aria-pressed={activeMode === "LOCAL_OLLAMA"}
                onClick={() => void handleSwitchLlmMode("LOCAL_OLLAMA")}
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
                aria-pressed={activeMode === "BYOK_API"}
                onClick={() => void handleSwitchLlmMode("BYOK_API")}
                className={`h-6 cursor-pointer rounded px-2 text-[11px] font-semibold transition ${
                  activeMode === "BYOK_API"
                    ? "bg-[var(--wb-accent)] text-white"
                    : "text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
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
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-4 sm:px-6">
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

  /* Enterprise OIDC SSO Sign-In inside .wb-shell */
  if (authMode === "oidc" && !session && !authLoading) {
    return (
      <div
        className="wb-shell flex min-h-dvh flex-col items-center justify-center px-4 py-10"
        data-wb-theme={theme}
      >
        <div className="w-full max-w-md rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] p-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--wb-accent)] text-white">
                <Shield className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-base font-semibold tracking-tight text-[var(--wb-ink)]">
                  Enterprise SSO Sign-In
                </h1>
                <p className="text-xs text-[var(--wb-ink-2)]">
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
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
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
            <div className="mt-3 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-3 py-2 text-[11px] text-[var(--wb-ink-2)]">
              <span className="font-medium text-[var(--wb-ink-3)]">OIDC Issuer:</span>{" "}
              <span className="font-mono font-semibold text-[var(--wb-ink)]">{oidcIssuerUri}</span>
            </div>
          )}

          {!oidcConfigured && (
            <div
              role="status"
              className="mt-3 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]"
            >
              OIDC issuer is not configured yet. Contact your platform administrator to complete
              identity provider setup.
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-semibold text-[var(--wb-fail-ink)]"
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

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wb-border)] pt-4">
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

  /* 4-Zone IDE Workbench Shell */
  return (
    <div
      className="wb-shell flex min-h-dvh flex-col"
      data-wb-theme={theme}
    >
      <a
        href="#workbench-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-[var(--wb-accent)] focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main workspace
      </a>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Zone 1: Collapsible Left IDE Sidebar (228px expanded / 52px collapsed) */}
        <aside
          id="workbench-sidebar"
          aria-label="Workspace sidebar"
          className={`flex shrink-0 flex-col justify-between border-b border-[var(--wb-border)] bg-[var(--wb-surface)] lg:sticky lg:top-0 lg:h-[calc(100dvh-26px)] lg:border-r lg:border-b-0 ${
            sidebarCollapsed ? "lg:w-[52px]" : "lg:w-[228px]"
          }`}
        >
          <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
            {/* Compact Brand Header */}
            <div
              className={`flex h-11 shrink-0 items-center border-b border-[var(--wb-border)] ${
                sidebarCollapsed ? "justify-center px-1" : "px-3"
              }`}
            >
              <button
                type="button"
                onClick={() => selectRoute("home")}
                aria-label="Code-as-Auditor — Back to landing page"
                title="Back to landing page"
                className="flex cursor-pointer items-center gap-2 text-left"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--wb-accent)] text-white">
                  <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                {!sidebarCollapsed && (
                  <div className="min-w-0 leading-tight">
                    <span className="block truncate text-xs font-semibold tracking-tight text-[var(--wb-ink)]">
                      Code-as-Auditor
                    </span>
                    <span className="block truncate font-mono text-[10px] text-[var(--wb-ink-3)]">
                      IDE Workbench
                    </span>
                  </div>
                )}
              </button>
            </div>

            {/* 13 Workbench Nav Buttons in 3 Groups */}
            <nav
              aria-label="Compliance workspaces"
              className={`space-y-3 py-2.5 ${sidebarCollapsed ? "px-1" : "px-2"}`}
            >
              {NAV_GROUPS.map((group) => {
                const items = WORKBENCH_NAV_ITEMS.filter((i) => i.group === group.key);
                return (
                  <div key={group.key}>
                    {!sidebarCollapsed && (
                      <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                        {group.label}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-0.5 lg:flex-col">
                      {items.map((item) => {
                        const Icon = item.icon;
                        const active = tab === item.id;
                        const badge =
                          item.id === "rules" && overview.reviewQueueCount > 0
                            ? {
                                count: overview.reviewQueueCount,
                                cls: "border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] text-[var(--wb-accent-hover)]",
                              }
                            : item.id === "cases" && (overview.openCasesCount ?? 0) > 0
                              ? {
                                  count: overview.openCasesCount ?? 0,
                                  cls: "border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] text-[var(--wb-warn-ink)]",
                                }
                              : item.id === "webhooks" && (overview.webhookDlqCount ?? 0) > 0
                                ? {
                                    count: overview.webhookDlqCount ?? 0,
                                    cls: "border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]",
                                  }
                                : item.id === "jobs" && (overview.activeJobsCount ?? 0) > 0
                                  ? {
                                      count: overview.activeJobsCount ?? 0,
                                      cls: "border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)]",
                                    }
                                  : null;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => selectRoute(item.id)}
                            aria-current={active ? "page" : undefined}
                            title={item.label}
                            className={`signal-transition flex h-8 cursor-pointer items-center rounded-r-md border-l-2 text-xs lg:w-full ${
                              sidebarCollapsed
                                ? "justify-center px-1.5"
                                : "justify-between gap-2 px-2.5"
                            } ${
                              active
                                ? "border-[var(--wb-accent)] bg-[var(--wb-accent-soft)] font-semibold text-[var(--wb-ink)]"
                                : "border-transparent font-medium text-[var(--wb-ink-2)] hover:bg-[var(--wb-surface-2)] hover:text-[var(--wb-ink)]"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  active ? "text-[var(--wb-accent-hover)]" : ""
                                }`}
                                aria-hidden="true"
                              />
                              <span className={sidebarCollapsed ? "sr-only" : "truncate"}>
                                {item.label}
                              </span>
                            </span>
                            {!sidebarCollapsed && badge && (
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.25 font-mono text-[10px] font-semibold tabular-nums ${badge.cls}`}
                              >
                                {badge.count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </nav>
          </div>

          {/* Bottom Sidebar Account / Dev Persona Switcher & Rule Sandbox */}
          <div
            className={`shrink-0 space-y-2 border-t border-[var(--wb-border)] ${
              sidebarCollapsed ? "p-1.5" : "p-2.5"
            }`}
          >
            {session && !sidebarCollapsed && (
              <div
                aria-label="Signed-in account"
                className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate font-semibold text-[var(--wb-ink)]">
                      <UserCheck
                        className="h-3.5 w-3.5 shrink-0 text-[var(--wb-accent-hover)]"
                        aria-hidden="true"
                      />
                      <span className="truncate">{session.displayName}</span>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--wb-ink-2)]">
                      <span className="font-mono font-semibold text-[var(--wb-ink)]">
                        {session.tenantId}
                      </span>
                      <span className="rounded border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-accent-hover)]">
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
                      className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
                    >
                      <LogOut className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {authMode === "dev" && personas.length > 0 && (
                  <div className="mt-2 border-t border-[var(--wb-border-subtle)] pt-2">
                    <label htmlFor="dev-persona-select" className="sr-only">
                      Switch demo account
                    </label>
                    <select
                      id="dev-persona-select"
                      aria-label="Switch demo account"
                      disabled={personaSwitching}
                      value={session.personaId ?? session.subject}
                      onChange={(e) => void handlePersonaChange(e.target.value)}
                      className="wb-input w-full cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium text-[var(--wb-ink)] disabled:opacity-50"
                    >
                      {personas.map((persona) => (
                        <option key={persona.personaId} value={persona.personaId}>
                          {persona.displayName} · {persona.tenantId}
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
              className={`hidden h-8 w-full cursor-pointer items-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-xs font-medium text-[var(--wb-ink-2)] transition hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)] lg:flex ${
                sidebarCollapsed ? "justify-center px-1" : "justify-between px-2.5"
              }`}
            >
              <span className="flex items-center gap-2">
                <FlaskConical
                  className="h-3.5 w-3.5 shrink-0 text-[var(--wb-accent-hover)]"
                  aria-hidden="true"
                />
                <span className={sidebarCollapsed ? "sr-only" : undefined}>Rule Sandbox</span>
              </span>
              {!sidebarCollapsed && <ArrowRight className="h-3 w-3" aria-hidden="true" />}
            </button>
          </div>
        </aside>

        {/* Zones 2 & 3: Top Command Bar + Main Scrollable Workspace Canvas */}
        <div className="flex min-w-0 flex-1 flex-col bg-[var(--wb-bg)]">
          <OverviewCorridor
            activeTab={tab}
            onQuickLoadPacks={handleQuickLoadPacks}
            onRefresh={() => void refreshOverview()}
            loadingOverview={loadingOverview}
            llmSettings={llmSettings}
            onSwitchLlmMode={(mode) => void handleSwitchLlmMode(mode)}
            llmSwitching={llmSwitching}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenPalette={() => setPaletteOpen(true)}
          />

          <div className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-4 sm:px-6">
            {statusBanners}

            <main id="workbench-main" tabIndex={-1} className="focus:outline-none">
              <ViewErrorBoundary resetKey={activeScopeKey}>
                <Suspense fallback={<ViewLoadingFallback />}>
                  <div key={activeScopeKey}>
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
          </div>
        </div>
      </div>

      {/* Zone 4: 26px Bottom IDE Status Bar */}
      <footer
        aria-label="Workspace status bar"
        className="sticky bottom-0 z-20 flex h-[26px] shrink-0 items-center justify-between gap-3 overflow-x-auto border-t border-[var(--wb-border)] bg-[var(--wb-surface)] px-3 font-mono text-[11px] text-[var(--wb-ink-2)] tabular-nums"
      >
        <div className="flex shrink-0 items-center gap-3">
          {health !== null ? (
            <span className="inline-flex items-center gap-1.5 text-[var(--wb-ink)]">
              <span
                className="h-2 w-2 rounded-full bg-[var(--wb-pass-ink)]"
                aria-hidden="true"
              />
              <span>:8080 Online</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void refreshOverview()}
              className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--wb-fail-ink)] hover:underline"
              title="Click to retry backend connection"
            >
              <span
                className="h-2 w-2 rounded-full bg-[var(--wb-fail-ink)]"
                aria-hidden="true"
              />
              <span>:8080 Offline</span>
            </button>
          )}

          <span className="text-[var(--wb-border)]" aria-hidden="true">
            |
          </span>
          <span>PG18 RLS</span>

          {session && (
            <>
              <span className="text-[var(--wb-border)]" aria-hidden="true">
                |
              </span>
              <span className="text-[var(--wb-ink)]">
                {session.tenantId} · {formatRoleLabel(session.primaryRole)}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span>Rules {overview.activeRulesCount}</span>
          <span>Cases {overview.openCasesCount ?? 0}</span>
          <span>DLQ {overview.webhookDlqCount ?? 0}</span>
          <span>Tessera #{overview.tesseraTreeSize ?? "—"}</span>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="cursor-pointer rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.25 text-[10px] text-[var(--wb-ink-2)] hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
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
