import {
  Activity,
  ArrowRight,
  Cpu,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import type {
  LlmSettingsViewDto,
  SystemHealth,
  TesseraCheckpoint,
} from "../lib/api";
import type { OverviewMetrics } from "./OverviewCorridor";
import {
  SOFT_PILL_BTN_CLS,
  StatTile,
  SurfaceCard,
  TraceDisclosure,
  VerdictPill,
  type TabId,
} from "./ui";

interface HealthViewProps {
  health: SystemHealth | null;
  metrics: OverviewMetrics;
  checkpoint: TesseraCheckpoint | null;
  tesseraHealth?: Record<string, unknown> | null;
  llmSettings: LlmSettingsViewDto | null;
  refreshing: boolean;
  onRefresh: () => void;
  onNavigate: (tab: TabId) => void;
}

export function HealthView({
  health,
  metrics,
  checkpoint,
  tesseraHealth = null,
  llmSettings,
  refreshing,
  onRefresh,
  onNavigate,
}: HealthViewProps) {
  const backendUp =
    health !== null && (health.status === "ok" || health.springCore === "UP");
  const pgUp = health?.postgres === "UP";
  const pyStatus = health?.pythonLlm?.status ?? (backendUp ? "UNKNOWN" : "OFFLINE");
  const pyModel =
    health?.pythonLlm?.model ?? llmSettings?.defaultLocalModel ?? "qwen2.5:7b";
  const pyProvider = health?.pythonLlm?.provider ?? "ollama";
  const thStatusRaw =
    tesseraHealth && typeof tesseraHealth.status === "string"
      ? tesseraHealth.status.toUpperCase()
      : null;
  const tesseraUp =
    thStatusRaw === "OK" ||
    thStatusRaw === "UP" ||
    Boolean(checkpoint) ||
    (tesseraHealth !== null && "checkpoint" in tesseraHealth && Boolean(tesseraHealth.checkpoint));
  const savedKeys = Array.isArray(llmSettings?.keys) ? llmSettings.keys : [];
  const activeKey = savedKeys.find((k) => k.keyId === llmSettings?.activeKeyId);
  const isByok = llmSettings?.activeMode === "BYOK_API";
  const totalFlags = metrics.docExceptionCount + metrics.totalDiffChanges;

  const serviceCards = [
    {
      name: "Core Rule Engine",
      role: "Runs compliance checks, rule approvals, and encrypted keys",
      status: backendUp ? "UP" : "OFFLINE",
      detail: backendUp ? "Connected (:8080)" : "Service disconnected (:8080)",
      icon: Server,
    },
    {
      name: "Compliance Database",
      role: "Stores rules, document history, and private company policies",
      status: pgUp ? "UP" : backendUp ? health?.postgres ?? "UNKNOWN" : "OFFLINE",
      detail: pgUp ? "Connected and ready" : "Database disconnected",
      icon: Database,
    },
    {
      name: "AI & Document Reader",
      role: "Reads documents, turns circulars into rules, and powers chat",
      status: pyStatus === "ok" || pyStatus === "UP" ? "UP" : pyStatus.toUpperCase(),
      detail: `Model: ${pyModel} (${pyProvider})`,
      icon: Cpu,
    },
    {
      name: "Proof Receipt Log",
      role: "Saves tamper-proof compliance receipts",
      status: tesseraUp ? "ONLINE" : "OFFLINE",
      detail: checkpoint
        ? `${checkpoint.treeSize} receipts recorded`
        : tesseraUp
          ? "Tessera witness health OK"
          : "Receipt service offline",
      icon: ShieldCheck,
    },
  ];

  const telemetryMetrics: Array<{
    label: string;
    value: string;
    hint: string;
    tab: TabId;
    cta: string;
  }> = [
    {
      label: "Active Rules",
      value: backendUp ? String(metrics.activeRulesCount) : "—",
      hint: "Approved rules currently running across checks.",
      tab: "rules",
      cta: "View Rules",
    },
    {
      label: "Waiting Approval",
      value: backendUp ? String(metrics.reviewQueueCount) : "—",
      hint:
        metrics.reviewQueueCount > 0
          ? "Draft rules waiting for reviewer sign-off."
          : "No draft rules waiting right now.",
      tab: "rules",
      cta: "Open Queue",
    },
    {
      label: "Open Cases",
      value: backendUp ? String(metrics.openCasesCount ?? 0) : "—",
      hint: "Exception cases requiring triage, remediation, or waiver review.",
      tab: "cases",
      cta: "Open Cases",
    },
    {
      label: "Signed Packs",
      value: backendUp ? String(metrics.signedPacksCount ?? 0) : "—",
      hint: "Registered Ed25519 jurisdiction rule packs and schemas.",
      tab: "packs",
      cta: "Manage Packs",
    },
    {
      label: "Webhook DLQ",
      value: backendUp ? String(metrics.webhookDlqCount ?? 0) : "—",
      hint: "Dead-lettered outbound webhook deliveries waiting for replay.",
      tab: "webhooks",
      cta: "Inspect DLQ",
    },
    {
      label: "Async Jobs",
      value: backendUp ? String(metrics.activeJobsCount ?? 0) : "—",
      hint: "Queued, running, or failed durable background worker jobs.",
      tab: "jobs",
      cta: "Open Jobs",
    },
    {
      label: "Flags & Changes",
      value: backendUp ? String(totalFlags) : "—",
      hint: `${metrics.docExceptionCount} document flags · ${metrics.totalDiffChanges} rule impact changes.`,
      tab: metrics.docExceptionCount > 0 ? "docs" : "diff",
      cta: "View Details",
    },
    {
      label: "Spreadsheet Batches",
      value: backendUp ? String(metrics.batchRunCount) : "—",
      hint: "Customer spreadsheets checked for rate & rule compliance.",
      tab: "batches",
      cta: "Open Batches",
    },
    {
      label: "Audit Logs",
      value: backendUp ? String(metrics.chainCount) : "—",
      hint: "Verified tamper-proof compliance log chains.",
      tab: "trust",
      cta: "Check Logs",
    },
    {
      label: "Proof Receipts",
      value: checkpoint ? `#${checkpoint.treeSize}` : "Offline",
      hint: checkpoint?.rootHashHex
        ? `Receipt prefix: ${checkpoint.rootHashHex.slice(0, 18)}…`
        : "No proof receipt available.",
      tab: "trust",
      cta: "Open Privacy & Logs",
    },
  ];

  return (
    <div className="wb-view-enter space-y-5">
      <SurfaceCard
        title="Service Health"
        highlightWord="Health"
        titleIcon={<Activity className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
        subtitle="Live status of every background service and AI connection."
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            className={SOFT_PILL_BTN_CLS}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{refreshing ? "Refreshing…" : "Refresh Status"}</span>
          </button>
        }
        bodyClassName="p-0"
      >
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          {serviceCards.map((svc) => {
            const Icon = svc.icon;
            return (
              <div key={svc.name} className="ft-well rounded-xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#1D4ED8]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{svc.name}</h3>
                      <p className="text-xs font-medium text-slate-500">{svc.role}</p>
                    </div>
                  </div>
                  <VerdictPill status={svc.status} />
                </div>
                <p className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">
                  {svc.detail}
                </p>
              </div>
            );
          })}
        </div>

        <div className="border-t border-slate-100 bg-[#F8FAFC] px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-700">Active AI Mode:</span>
              <VerdictPill status={isByok ? "BYOK_API" : "VERIFIED"} />
              <span className="font-semibold text-slate-800">
                {isByok
                  ? activeKey
                    ? `${activeKey.label} (${activeKey.providerDialect} · ${activeKey.modelId})`
                    : "Saved API Key"
                  : `Local AI (${llmSettings?.defaultLocalModel ?? pyModel})`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("settings")}
              className="inline-flex cursor-pointer items-center gap-1 font-bold text-[#1D4ED8] hover:underline"
            >
              <span>Manage AI &amp; Keys</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </SurfaceCard>

      <SurfaceCard
        title="Workspace Numbers"
        highlightWord="Numbers"
        subtitle="Quick summary across rules, checks, and proof logs."
        bodyClassName="space-y-4 p-5"
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {telemetryMetrics.map((item) => (
            <StatTile
              key={item.label}
              label={item.label}
              value={item.value}
              hint={item.hint}
              action={
                <button
                  type="button"
                  onClick={() => onNavigate(item.tab)}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#1D4ED8] hover:underline"
                >
                  <span>{item.cta}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              }
            />
          ))}
        </dl>

        <div className="pt-1">
          <TraceDisclosure label="Technical diagnostics (for support)" badge="JSON">
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Proof Log Checkpoint
                </p>
                <pre className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-800">
                  {checkpoint
                    ? JSON.stringify(
                        {
                          origin: checkpoint.origin,
                          treeSize: checkpoint.treeSize,
                          rootHashHex: checkpoint.rootHashHex,
                          verifierKey: checkpoint.verifierKey,
                        },
                        null,
                        2
                      )
                    : "No checkpoint available."}
                </pre>
              </div>
              <div>
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  System Health Details
                </p>
                <pre className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-800">
                  {health ? JSON.stringify(health, null, 2) : "Core service offline."}
                </pre>
              </div>
              <div className="lg:col-span-2">
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Tessera Service Health
                </p>
                <pre className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-800">
                  {tesseraHealth
                    ? JSON.stringify(tesseraHealth, null, 2)
                    : "Tessera health endpoint unavailable."}
                </pre>
              </div>
            </div>
          </TraceDisclosure>
        </div>
      </SurfaceCard>
    </div>
  );
}
