import { useEffect, useState } from "react";
import {
  Activity,
  Database,
  FileSearch,
  GitCompare,
  MessageSquareText,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { BatchMappingView } from "./components/BatchMappingView";
import { ChangeDiffView } from "./components/ChangeDiffView";
import { DocumentAuditView } from "./components/DocumentAuditView";
import { EmployeeQaView } from "./components/EmployeeQaView";
import { RulesView } from "./components/RulesView";
import { TrustLedgerView } from "./components/TrustLedgerView";
import { complianceApi, type SystemHealth } from "./lib/api";

type TabId = "rules" | "docs" | "batches" | "diff" | "qa" | "trust";

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Scale }> = [
  { id: "rules", label: "Rules & Review Queue", icon: Scale },
  { id: "docs", label: "Document Audits", icon: FileSearch },
  { id: "batches", label: "Mappings & Batch", icon: Database },
  { id: "diff", label: "Change-Diff & Z3", icon: GitCompare },
  { id: "qa", label: "Employee Bitemporal Q&A", icon: MessageSquareText },
  { id: "trust", label: "Vault & Tessera Trust Log", icon: ShieldCheck },
];

export function App() {
  const [tab, setTab] = useState<TabId>("rules");
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    complianceApi
      .getHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  return (
    <div className="min-h-dvh grid md:grid-cols-[260px_1fr]">
      <aside className="flex flex-col justify-between bg-(--bg-sidebar) p-5 text-(--text-on-dark)">
        <div>
          <div className="mb-6">
            <h1 className="text-base font-semibold tracking-tight">Code-as-Auditor</h1>
            <p className="mt-0.5 text-xs text-slate-300">Multi-Jurisdiction Compliance Engine</p>
          </div>
          <nav aria-label="Primary surfaces" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setTab(item.id);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium ${
                    active ? "bg-(--accent-brand) text-white" : "text-slate-200 hover:bg-white/10"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-6 rounded border border-white/15 bg-black/20 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>Runtime Status</span>
          </div>
          <p className="mt-1 font-mono text-slate-300">
            Core: {health?.springCore ?? "offline"} · PG: {health?.postgres ?? "—"}
          </p>
          <p className="font-mono text-slate-300">
            LLM: {health?.pythonLlm?.model ?? "qwen2.5:7b"}
          </p>
        </div>
      </aside>

      <main className="p-6">
        {errorMsg && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between rounded border border-(--status-fail) bg-(--status-fail-bg) px-4 py-2.5 text-sm text-(--status-fail)"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="ml-4 font-medium underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {tab === "rules" && <RulesView onError={setErrorMsg} />}
        {tab === "docs" && <DocumentAuditView onError={setErrorMsg} />}
        {tab === "batches" && <BatchMappingView onError={setErrorMsg} />}
        {tab === "diff" && <ChangeDiffView onError={setErrorMsg} />}
        {tab === "qa" && <EmployeeQaView onError={setErrorMsg} />}
        {tab === "trust" && <TrustLedgerView onError={setErrorMsg} />}
      </main>
    </div>
  );
}

export default App;

