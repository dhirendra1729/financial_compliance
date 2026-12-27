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
  BTN_SECONDARY,
  StatTile,
  TraceDisclosure,
  VerdictPill,
  WorkbenchPane,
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
      role: "Compliance checks, approvals, and encrypted keys",
      status: backendUp ? "UP" : "OFFLINE",
      detail: backendUp ? "Connected (:8080)" : "Service disconnected (:8080)",
      icon: Server,
    },
    {
      name: "Compliance Database",
      role: "Rules, document audits, and tenant-isolated policies",
      status: pgUp ? "UP" : backendUp ? health?.postgres ?? "UNKNOWN" : "OFFLINE",
      detail: pgUp ? "PostgreSQL 18 ready" : "Database disconnected",
      icon: Database,
    },
    {
      name: "AI & Document Reader",
      role: "Extraction, rule drafting, and grounded chat",
      status: pyStatus === "ok" || pyStatus === "UP" ? "UP" : pyStatus.toUpperCase(),
      detail: `${pyModel} (${pyProvider})`,
      icon: Cpu,
    },
    {
      name: "Proof Receipt Log",
      role: "Tamper-proof Tessera Merkle receipts",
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
    <div className="wb-view-enter space-y-4">
      <WorkbenchPane
        title="Service Health"
        subtitle="Live status of core services, PostgreSQL storage, AI runtime, and Tessera proof log."
        icon={<Activity className="h-4 w-4 text-[var(--wb-accent-hover)]" aria-hidden="true" />}
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            className={BTN_SECONDARY}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{refreshing ? "Refreshing…" : "Refresh Status"}</span>
          </button>
        }
        bodyClassName="p-4"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--wb-ink-2)]">Active AI Mode:</span>
              <VerdictPill status={isByok ? "BYOK_API" : "LOCAL_OLLAMA"} />
              <span className="font-mono text-[11px] font-medium text-[var(--wb-ink)]">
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
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--wb-accent-hover)] hover:underline"
            >
              <span>Manage AI &amp; Keys</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {serviceCards.map((svc) => {
            const Icon = svc.icon;
            return (
              <div
                key={svc.name}
                className="ft-well flex flex-col justify-between gap-3 rounded-md p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] text-[var(--wb-accent-hover)]">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-xs font-semibold text-[var(--wb-ink)]">
                        {svc.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] leading-snug text-[var(--wb-ink-2)]">
                        {svc.role}
                      </p>
                    </div>
                  </div>
                  <VerdictPill status={svc.status} />
                </div>
                <p className="truncate rounded border border-[var(--wb-border-subtle)] bg-[var(--wb-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--wb-ink)]">
                  {svc.detail}
                </p>
              </div>
            );
          })}
        </div>
      </WorkbenchPane>

      <WorkbenchPane
        title="Workspace Telemetry"
        count={telemetryMetrics.length}
        subtitle="Operational counts across rules, exceptions, signed packs, queues, and audit logs."
        bodyClassName="space-y-4 p-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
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
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--wb-accent-hover)] hover:underline"
                >
                  <span>{item.cta}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              }
            />
          ))}
        </div>

        <TraceDisclosure label="Technical diagnostics (for support)" badge="JSON">
          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                Proof Log Checkpoint
              </p>
              <pre className="scroll-thin max-h-52 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] text-[var(--wb-ink)]">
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
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                System Health Details
              </p>
              <pre className="scroll-thin max-h-52 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] text-[var(--wb-ink)]">
                {health ? JSON.stringify(health, null, 2) : "Core service offline."}
              </pre>
            </div>
            <div className="lg:col-span-2">
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                Tessera Service Health
              </p>
              <pre className="scroll-thin max-h-52 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] text-[var(--wb-ink)]">
                {tesseraHealth
                  ? JSON.stringify(tesseraHealth, null, 2)
                  : "Tessera health endpoint unavailable."}
              </pre>
            </div>
          </div>
        </TraceDisclosure>
      </WorkbenchPane>
    </div>
  );
}
