import { useCallback, useEffect, useState } from "react";
import {
  Database,
  FileText,
  GitCompare,
  MessageSquare,
  Scale,
  Shield,
} from "lucide-react";
import { complianceApi, type SystemHealth } from "./lib/api";
import { type OverviewMetrics, OverviewCorridor } from "./components/OverviewCorridor";
import { BatchMappingView } from "./components/BatchMappingView";
import { ChangeDiffView } from "./components/ChangeDiffView";
import { DocumentAuditView } from "./components/DocumentAuditView";
import { EmployeeQaView } from "./components/EmployeeQaView";
import { LandingPage } from "./components/LandingPage";
import { RulesView } from "./components/RulesView";
import { TrustLedgerView } from "./components/TrustLedgerView";
import { ViewErrorBoundary, type TabId } from "./components/ui";

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Scale }> = [
  { id: "rules", label: "Rules & Queue", icon: Scale },
  { id: "docs", label: "Document Audits", icon: FileText },
  { id: "batches", label: "Mappings & Batch", icon: Database },
  { id: "diff", label: "Change-Diff & Z3", icon: GitCompare },
  { id: "qa", label: "Employee Q&A", icon: MessageSquare },
  { id: "trust", label: "Vault & Tessera", icon: Shield },
];

type RouteView = "home" | TabId;

function readHashRoute(): RouteView {
  const h = window.location.hash.replace(/^#/, "") as TabId;
  return NAV_ITEMS.some((n) => n.id === h) ? h : "home";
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
  const [overview, setOverview] = useState<OverviewMetrics>(INITIAL_OVERVIEW);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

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
      const [h, rules, queue, docs, batches, diffs, chains, cp] = await Promise.all([
        complianceApi.getHealth(),
        complianceApi.listActiveRules().catch(() => []),
        complianceApi.listReviewQueue().catch(() => []),
        complianceApi.listDocumentAudits().catch(() => []),
        complianceApi.listBatches().catch(() => []),
        complianceApi.listDiffs().catch(() => []),
        complianceApi.listAuditChains().catch(() => []),
        complianceApi.getTesseraCheckpoint().catch(() => null),
      ]);
      setHealth(h);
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
        complianceApi.loadPack("rule-packs/central/rbi_kfs_2025.yaml", true, "compliance-officer-1"),
        complianceApi.loadPack("rule-packs/states/mh_mla_2014.yaml", true, "compliance-officer-1"),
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

  const tesseraOnline = overview.tesseraTreeSize !== null;

  if (route === "home") {
    return (
      <LandingPage
        onNavigate={selectTab}
        activeRulesCount={overview.activeRulesCount}
        tesseraTreeSize={overview.tesseraTreeSize}
      />
    );
  }

  const tab: TabId = route;

  return (
    <div className="min-h-dvh px-3 py-3 sm:px-6 sm:py-5">
      {/* Frosted Studio Frame mirroring luminous alabaster enclosure */}
      <div className="mx-auto max-w-[1420px] rounded-[28px] border border-white/85 bg-white/40 p-4 shadow-[0_24px_60px_-20px_rgba(32,50,38,0.16)] backdrop-blur-2xl sm:p-6">
        <OverviewCorridor
          metrics={overview}
          health={health}
          tesseraOnline={tesseraOnline}
          onNavigate={selectTab}
          onHome={() => selectRoute("home")}
          onQuickLoadPacks={handleQuickLoadPacks}
          onRefresh={() => void refreshOverview()}
          loadingOverview={loadingOverview}
        />

        {/* Centered Floating Frosted Pill Route Dock */}
        <div className="mt-4 flex justify-center">
          <nav
            aria-label="Compliance workspaces"
            className="glass-pill inline-flex flex-wrap items-center justify-center gap-1 rounded-2xl p-1.5 md:rounded-full"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`signal-transition inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium ${
                    active
                      ? "bg-(--ink-pine) text-white shadow-sm"
                      : "text-(--ink-sage-muted) hover:bg-white/75 hover:text-(--ink-pine)"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {health === null && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-(--amber-warn)/25 bg-(--amber-warn-tint) px-4 py-2.5 text-xs text-(--ink-pine)"
          >
            <span>
              Backend API offline (<span className="font-mono">:8080</span>). Start PostgreSQL 18, Spring Core, Python LLM,
              and Tessera to evaluate live compliance records.
            </span>
            <button
              type="button"
              onClick={() => void refreshOverview()}
              className="rounded-full bg-white/85 px-3.5 py-1.5 font-semibold text-(--ink-pine) hover:bg-white"
            >
              Retry Connection
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-(--brick-fail)/25 bg-(--brick-fail-tint) px-4 py-2.5 text-xs text-(--brick-fail)"
          >
            <span className="font-mono">{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="rounded-full bg-white/80 px-3 py-0.5 font-semibold text-(--brick-fail) hover:bg-white"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="mt-5">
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
            {tab === "docs" && <DocumentAuditView onError={handleViewError} onDataChanged={refreshOverview} />}
            {tab === "batches" && <BatchMappingView onError={handleViewError} onDataChanged={refreshOverview} />}
            {tab === "diff" && <ChangeDiffView onError={handleViewError} onDataChanged={refreshOverview} />}
            {tab === "qa" && <EmployeeQaView onError={handleViewError} />}
            {tab === "trust" && <TrustLedgerView onError={handleViewError} onDataChanged={refreshOverview} />}
          </ViewErrorBoundary>
        </main>
      </div>
    </div>
  );
}

export default App;
