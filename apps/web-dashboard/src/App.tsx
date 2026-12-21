import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Database,
  FileText,
  FlaskConical,
  GitCompare,
  MessageSquare,
  Scale,
  Settings,
  Shield,
} from "lucide-react";
import {
  ApiHttpError,
  complianceApi,
  type LlmRuntimeMode,
  type LlmSettingsViewDto,
  type SystemHealth,
  type TesseraCheckpoint,
} from "./lib/api";
import { type OverviewMetrics, OverviewCorridor } from "./components/OverviewCorridor";
import { BatchMappingView } from "./components/BatchMappingView";
import { ChangeDiffView } from "./components/ChangeDiffView";
import { DocumentAuditView } from "./components/DocumentAuditView";
import { EmployeeQaView } from "./components/EmployeeQaView";
import { HealthView } from "./components/HealthView";
import { LandingPage } from "./components/LandingPage";
import { LlmSettingsView } from "./components/LlmSettingsView";
import { MissingKeyModal } from "./components/MissingKeyModal";
import { RuleDemoView } from "./components/RuleDemoView";
import { RulesView } from "./components/RulesView";
import { TrustLedgerView } from "./components/TrustLedgerView";
import {
  ViewErrorBoundary,
  type RouteView,
  type TabId,
  type WorkbenchTabId,
} from "./components/ui";

const WORKBENCH_NAV_ITEMS: Array<{
  id: WorkbenchTabId;
  label: string;
  group: "verification" | "governance";
  icon: typeof Scale;
}> = [
  { id: "rules", label: "Rules & Approval", group: "verification", icon: Scale },
  { id: "docs", label: "Document Checks", group: "verification", icon: FileText },
  { id: "batches", label: "Spreadsheet Batch", group: "verification", icon: Database },
  { id: "diff", label: "Rule Impact", group: "verification", icon: GitCompare },
  { id: "qa", label: "Policy Chat", group: "governance", icon: MessageSquare },
  { id: "trust", label: "Logs & Privacy", group: "governance", icon: Shield },
  { id: "health", label: "System Health", group: "governance", icon: Activity },
  { id: "settings", label: "AI & Keys", group: "governance", icon: Settings },
];

function readHashRoute(): RouteView {
  const h = window.location.hash.replace(/^#/, "") as RouteView;
  if (h === "demo") return "demo";
  return WORKBENCH_NAV_ITEMS.some((n) => n.id === h) ? h : "home";
}

const INITIAL_OVERVIEW: OverviewMetrics = {
  activeRulesCount: 0,
  reviewQueueCount: 0,
  docExceptionCount: 0,
  batchRunCount: 0,
  totalDiffChanges: 0,
  chainCount: 0,
  tesseraTreeSize: null,
  tesseraRootPrefix: null,
};

export function App() {
  const [route, setRoute] = useState<RouteView>(readHashRoute);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [checkpoint, setCheckpoint] = useState<TesseraCheckpoint | null>(null);
  const [overview, setOverview] = useState<OverviewMetrics>(INITIAL_OVERVIEW);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [llmSettings, setLlmSettings] = useState<LlmSettingsViewDto | null>(null);
  const [llmSwitching, setLlmSwitching] = useState(false);
  const [keyModalReason, setKeyModalReason] = useState<"missing_key" | "consent_required" | null>(
    null
  );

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

  const refreshOverview = useCallback(async () => {
    try {
      const [h, rules, queue, docs, batches, diffs, chains, cp, llm] = await Promise.all([
        complianceApi.getHealth(),
        complianceApi.listActiveRules().catch(() => []),
        complianceApi.listReviewQueue().catch(() => []),
        complianceApi.listDocumentAudits().catch(() => []),
        complianceApi.listBatches().catch(() => []),
        complianceApi.listDiffs().catch(() => []),
        complianceApi.listAuditChains().catch(() => []),
        complianceApi.getTesseraCheckpoint().catch(() => null),
        complianceApi.getLlmSettings().catch(() => null),
      ]);
      setHealth(h);
      setCheckpoint(cp);
      if (llm) {
        setLlmSettings(llm);
      }
      setOverview({
        activeRulesCount: rules.length,
        reviewQueueCount: queue.length,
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
      setOverview(INITIAL_OVERVIEW);
    }
  }, []);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  async function handleQuickLoadPacks() {
    setLoadingOverview(true);
    setErrorMsg(null);
    try {
      await Promise.all([
        complianceApi.loadPack(
          "rule-packs/central/rbi_kfs_2025.yaml",
          true,
          "compliance-officer-1"
        ),
        complianceApi.loadPack(
          "rule-packs/states/mh_mla_2014.yaml",
          true,
          "compliance-officer-1"
        ),
      ]);
      await refreshOverview();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoadingOverview(false);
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

  const sharedModal = (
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
  );

  const statusBanners = (
    <>
      {activeMode === "BYOK_API" && (
        <div
          role="status"
          className="wb-item-enter mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-blue-200 bg-[#EFF6FF] px-4 py-2.5 text-xs font-medium text-slate-900"
        >
          <span>
            <strong className="font-bold">API Key Mode Active:</strong> Document reading, rule creation,
            and policy chat are using your saved API key.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => selectRoute("settings")}
              className="min-h-[36px] cursor-pointer rounded-full border border-slate-200 bg-white px-3.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Manage Keys
            </button>
            <button
              type="button"
              disabled={llmSwitching}
              onClick={() => void handleSwitchLlmMode("LOCAL_OLLAMA")}
              className="min-h-[36px] cursor-pointer rounded-full bg-[#1D4ED8] px-3.5 py-1 text-xs font-bold text-white hover:bg-[#1E40AF]"
            >
              Use Local AI
            </button>
          </div>
        </div>
      )}

      {health === null && (
        <div
          role="status"
          className="wb-item-enter mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-200 bg-[#FFFBEB] px-4 py-2.5 text-xs font-medium text-amber-950"
        >
          <span>
            Compliance service offline (<span className="font-mono font-bold">:8080</span>). Start
            the backend stack to run live checks.
          </span>
          <button
            type="button"
            onClick={() => void refreshOverview()}
            className="min-h-[36px] cursor-pointer rounded-full border border-amber-300 bg-white px-3.5 py-1 text-xs font-bold text-amber-900 hover:bg-amber-50"
          >
            Retry Connection
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="wb-item-enter mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-bold text-[#991B1B]"
        >
          <span className="font-mono">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="min-h-[36px] cursor-pointer rounded-full border border-red-200 bg-white px-3 py-1 text-xs font-bold text-[#991B1B] hover:bg-red-50"
          >
            Dismiss
          </button>
        </div>
      )}
    </>
  );

  if (route === "home") {
    return (
      <>
        <LandingPage
          onNavigate={selectTab}
          activeRulesCount={overview.activeRulesCount}
          tesseraTreeSize={overview.tesseraTreeSize}
        />
        {sharedModal}
      </>
    );
  }

  if (route === "demo") {
    return (
      <div className="ft-shell px-4 py-5 sm:px-8 sm:py-6">
        <div className="ft-frame mx-auto max-w-[1360px] rounded-[24px] bg-white p-4 sm:p-6">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => selectRoute("home")}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-sm font-extrabold tracking-tight text-slate-900 transition hover:border-blue-300"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="ft-display">code-as-auditor</span>
              </button>
              <span className="inline-flex items-center rounded-full border border-blue-200 bg-[#EFF6FF] px-3 py-1 text-xs font-bold text-[#1D4ED8]">
                Safe Practice Mode
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="LLM execution mode"
                className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-1"
              >
                <button
                  type="button"
                  disabled={llmSwitching}
                  aria-pressed={activeMode === "LOCAL_OLLAMA"}
                  onClick={() => void handleSwitchLlmMode("LOCAL_OLLAMA")}
                  className={`min-h-[36px] cursor-pointer rounded-full px-3.5 py-1 text-xs font-bold transition ${
                    activeMode === "LOCAL_OLLAMA"
                      ? "bg-[#1D4ED8] text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Local LLM
                </button>
                <button
                  type="button"
                  disabled={llmSwitching}
                  aria-pressed={activeMode === "BYOK_API"}
                  onClick={() => void handleSwitchLlmMode("BYOK_API")}
                  className={`min-h-[36px] cursor-pointer rounded-full px-3.5 py-1 text-xs font-bold transition ${
                    activeMode === "BYOK_API"
                      ? "bg-[#1D4ED8] text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  API Key
                </button>
              </div>

              <button
                type="button"
                onClick={() => selectRoute("settings")}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Settings</span>
              </button>

              <button
                type="button"
                onClick={() => selectRoute("home")}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Home</span>
              </button>

              <button
                type="button"
                onClick={() => selectRoute("rules")}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full bg-[#1D4ED8] py-1.5 pr-2 pl-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#1E40AF]"
              >
                <span>Open Workbench</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#1D4ED8]">
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>
            </div>
          </header>

          {statusBanners}

          <main className="mt-5">
            <ViewErrorBoundary resetKey="demo">
              <RuleDemoView
                llmSettings={llmSettings}
                onError={handleViewError}
                onOpenSettings={() => selectRoute("settings")}
              />
            </ViewErrorBoundary>
          </main>
        </div>

        {sharedModal}
      </div>
    );
  }

  const tab: WorkbenchTabId = route;
  const verificationItems = WORKBENCH_NAV_ITEMS.filter((i) => i.group === "verification");
  const governanceItems = WORKBENCH_NAV_ITEMS.filter((i) => i.group === "governance");

  return (
    <div className="min-h-dvh bg-[#F8FAFC] text-slate-900 lg:flex">
      {/* Left App Sidebar Rail — Clean Financial Navigation Layer */}
      <aside className="flex flex-col justify-between border-b border-slate-200 bg-[#F1F5F9]/85 p-4 lg:sticky lg:top-0 lg:h-dvh lg:w-[248px] lg:shrink-0 lg:border-r lg:border-b-0">
        <div>
          <div className="flex items-center justify-between gap-2 pb-4">
            <button
              type="button"
              onClick={() => selectRoute("home")}
              title="Back to landing page"
              className="flex min-h-[42px] cursor-pointer items-center gap-2.5 text-left"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8] text-white shadow-xs">
                <Scale className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <div>
                <span className="block text-sm font-extrabold tracking-tight text-slate-900">
                  Code-as-Auditor
                </span>
                <span className="block text-[11px] font-medium text-slate-500">
                  Loan Compliance
                </span>
              </div>
            </button>
          </div>

          <nav aria-label="Compliance workspaces" className="mt-2 space-y-5">
            <div>
              <p className="mb-1.5 px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Checks
              </p>
              <div className="flex flex-wrap gap-1 lg:flex-col">
                {verificationItems.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectRoute(item.id)}
                      aria-current={active ? "page" : undefined}
                      className={`signal-transition flex min-h-[40px] cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold lg:w-full ${
                        active
                          ? "border border-slate-200 bg-white font-bold text-[#1D4ED8] shadow-2xs"
                          : "border border-transparent text-slate-600 hover:bg-white/75 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </span>
                      {item.id === "rules" && overview.reviewQueueCount > 0 && (
                        <span className="rounded-full bg-[#1D4ED8] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                          {overview.reviewQueueCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Workspace
              </p>
              <div className="flex flex-wrap gap-1 lg:flex-col">
                {governanceItems.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectRoute(item.id)}
                      aria-current={active ? "page" : undefined}
                      className={`signal-transition flex min-h-[40px] cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold lg:w-full ${
                        active
                          ? "border border-slate-200 bg-white font-bold text-[#1D4ED8] shadow-2xs"
                          : "border border-transparent text-slate-600 hover:bg-white/75 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>
        </div>

        {/* Bottom Sidebar Sandbox Link */}
        <div className="mt-4 hidden border-t border-slate-200 pt-4 lg:block">
          <button
            type="button"
            onClick={() => selectRoute("demo")}
            className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-xl border border-blue-200 bg-[#EFF6FF] px-3 py-2 text-xs font-bold text-[#1D4ED8] transition hover:bg-blue-100"
          >
            <span className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
              <span>Rule Sandbox</span>
            </span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <OverviewCorridor
          activeTab={tab}
          onQuickLoadPacks={handleQuickLoadPacks}
          onRefresh={() => void refreshOverview()}
          loadingOverview={loadingOverview}
          llmSettings={llmSettings}
          onSwitchLlmMode={(mode) => void handleSwitchLlmMode(mode)}
          llmSwitching={llmSwitching}
        />

        <div className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-5 sm:px-7">
          {statusBanners}

          <main className={health === null || errorMsg || activeMode === "BYOK_API" ? "mt-5" : ""}>
            <ViewErrorBoundary resetKey={tab}>
              {tab === "rules" && (
                <RulesView
                  onError={handleViewError}
                  onDataChanged={refreshOverview}
                  overview={overview}
                  backendOnline={health !== null}
                  onNavigate={selectTab}
                />
              )}
              {tab === "docs" && (
                <DocumentAuditView onError={handleViewError} onDataChanged={refreshOverview} />
              )}
              {tab === "batches" && (
                <BatchMappingView onError={handleViewError} onDataChanged={refreshOverview} />
              )}
              {tab === "diff" && (
                <ChangeDiffView onError={handleViewError} onDataChanged={refreshOverview} />
              )}
              {tab === "qa" && <EmployeeQaView onError={handleViewError} />}
              {tab === "trust" && (
                <TrustLedgerView onError={handleViewError} onDataChanged={refreshOverview} />
              )}
              {tab === "health" && (
                <HealthView
                  health={health}
                  metrics={overview}
                  checkpoint={checkpoint}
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
            </ViewErrorBoundary>
          </main>
        </div>
      </div>

      {sharedModal}
    </div>
  );
}

export default App;
