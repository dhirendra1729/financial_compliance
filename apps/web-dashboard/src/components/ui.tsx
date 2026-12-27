import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock3, ShieldX } from "lucide-react";

export type WorkbenchTabId =
  | "rules"
  | "gate"
  | "cases"
  | "docs"
  | "batches"
  | "diff"
  | "packs"
  | "webhooks"
  | "jobs"
  | "qa"
  | "trust"
  | "health"
  | "settings";

export type TabId = WorkbenchTabId | "demo";

export type RouteView = "home" | "demo" | WorkbenchTabId;

export type HeaderTint = "blue" | "slate" | "emerald" | "amber" | "violet" | "white";

interface BoundaryState {
  error: Error | null;
}

export class ViewErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  BoundaryState
> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey?: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error !== null) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Code-as-Auditor view render failure:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-6 text-sm text-[#991B1B]"
        >
          <div>
            <strong className="block font-bold">Workspace failed to render response</strong>
            <span className="mt-1 block font-mono text-xs">{this.state.error.message}</span>
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="min-h-[42px] rounded-full border border-red-200 bg-white px-4 py-1.5 text-xs font-bold text-[#991B1B] hover:bg-red-50"
          >
            Reset View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function VerdictPill({
  status,
}: {
  status: string;
  dark?: boolean;
}) {
  const s = (status || "").trim().toUpperCase();
  const isPass =
    s === "PASS" ||
    s === "ACTIVE" ||
    s === "COMPLETED" ||
    s === "VALID" ||
    s === "GROUNDED" ||
    s === "SAT" ||
    s === "VERIFIED" ||
    s === "UP" ||
    s === "ONLINE" ||
    s === "CLEAR" ||
    s === "MODELS_UNSUPPORTED_MANUAL_OK" ||
    s === "REMEDIATED_CLOSED" ||
    s === "APPROVED" ||
    s === "LOW" ||
    s === "ALLOW" ||
    s === "DELIVERED" ||
    s === "SUCCEEDED" ||
    s === "SIGNED" ||
    s === "INSTALLED";
  const isFail =
    s === "FAIL" ||
    s === "UNSAT_CONFLICT" ||
    s === "BROKEN" ||
    s === "FAILED" ||
    s === "OFFLINE" ||
    s === "REFUSED_UNGROUNDED" ||
    s === "REPEALED" ||
    s === "AUTH_FAILED" ||
    s === "SSRF_BLOCKED_URL" ||
    s === "PROVIDER_NETWORK_ERROR" ||
    s === "CRITICAL" ||
    s === "IPI_THREAT" ||
    s === "SLA_BREACHED" ||
    s === "REJECTED" ||
    s === "REVOKED" ||
    s === "EXPIRED" ||
    s === "BLOCKED" ||
    s === "DEAD_LETTERED" ||
    s === "DEPRECATED" ||
    s === "TAMPERED" ||
    s === "INVALID";
  const isWarn =
    s === "INDETERMINATE" ||
    s === "REVIEW_PENDING" ||
    s === "DRAFT" ||
    s === "DRIFT_DETECTED" ||
    s === "EXTERNAL_API" ||
    s === "BYOK_API" ||
    s === "UNVERIFIED" ||
    s === "NOT_APPLICABLE_EXEMPT" ||
    s === "PROVIDER_TIMEOUT" ||
    s === "REVIEW NEEDED" ||
    s === "OPEN" ||
    s === "IN_TRIAGE" ||
    s === "REMEDIATION_IN_PROGRESS" ||
    s === "WAIVER_PENDING" ||
    s === "WAIVED_ACTIVE" ||
    s === "VERIFICATION_PENDING" ||
    s === "PENDING" ||
    s === "HIGH" ||
    s === "MEDIUM" ||
    s === "HOLD" ||
    s === "HOLD_FOR_REVIEW" ||
    s === "PROCESSING" ||
    s === "PAUSED" ||
    s === "QUEUED" ||
    s === "RUNNING" ||
    s === "RETRYING" ||
    s === "PENDING_VERIFICATION" ||
    s === "ENGINEERING_DRAFT_PENDING_COUNSEL";

  const label = (() => {
    if (s === "INDETERMINATE" || s === "REVIEW NEEDED") return "Needs Review";
    if (s === "REVIEW_PENDING") return "Waiting Approval";
    if (s === "UNSAT_CONFLICT") return "Conflict Found";
    if (s === "NOT_APPLICABLE_EXEMPT") return "Exempt";
    if (s === "CRYPTO_SHREDDED") return "Data Erased";
    if (s === "REFUSED_UNGROUNDED") return "No Source Found";
    if (s === "BYOK_API" || s === "EXTERNAL_API") return "API Key";
    if (s === "LOCAL_OLLAMA") return "Local AI";
    if (s === "MODELS_UNSUPPORTED_MANUAL_OK") return "Connected";
    if (s === "AUTH_FAILED") return "Invalid Key";
    if (s === "PROVIDER_TIMEOUT") return "Timed Out";
    if (s === "REMEDIATED_CLOSED") return "Closed Verified";
    if (s === "WAIVED_ACTIVE") return "Waived (Active)";
    if (s === "WAIVER_PENDING") return "Waiver Pending";
    if (s === "REMEDIATION_IN_PROGRESS") return "Remediating";
    if (s === "VERIFICATION_PENDING") return "Verifying";
    if (s === "IN_TRIAGE") return "In Triage";
    if (s === "IPI_THREAT") return "IPI Threat";
    if (s === "DEAD_LETTERED") return "Dead Letter";
    if (s === "HOLD_FOR_REVIEW") return "Hold for Review";
    if (s === "PENDING_VERIFICATION") return "Pending Verification";
    if (s === "ENGINEERING_DRAFT_PENDING_COUNSEL") return "Draft (Pending Counsel)";
    return status;
  })();

  if (isPass) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-[#065F46] ring-1 ring-[#A7F3D0]">
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (isFail) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-[#991B1B] ring-1 ring-[#FECACA]">
        <ShieldX className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (isWarn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-[#92400E] ring-1 ring-[#FDE68A]">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-slate-700 ring-1 ring-slate-200">
      <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function PanelHeader({
  title,
  highlightWord,
  titleIcon,
  subtitle,
  actions,
}: {
  title: string;
  highlightWord?: string;
  titleIcon?: React.ReactNode;
  subtitle?: string;
  actions?: React.ReactNode;
  tint?: HeaderTint;
  dark?: boolean;
}) {
  let renderedTitle: ReactNode = title;
  if (highlightWord && title.includes(highlightWord)) {
    const idx = title.indexOf(highlightWord);
    const before = title.slice(0, idx);
    const after = title.slice(idx + highlightWord.length);
    renderedTitle = (
      <>
        {before}
        <span className="ft-heading-mark">{highlightWord}</span>
        {after}
      </>
    );
  }

  return (
    <header className="flex flex-col gap-2 border-b border-slate-100 bg-white px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-slate-900">
          {titleIcon && (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1D4ED8]">
              {titleIcon}
            </span>
          )}
          <span>{renderedTitle}</span>
        </h2>
        {subtitle && (
          <p className="mt-0.5 max-w-[65ch] text-xs font-medium text-slate-500">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
          {actions}
        </div>
      )}
    </header>
  );
}

export const GlassHeader = PanelHeader;

export function TraceDisclosure({
  label,
  badge,
  badgeTone = "slate",
  defaultOpen = false,
  children,
}: {
  label: string;
  badge?: string;
  badgeTone?: "slate" | "pass" | "fail";
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const badgeCls =
    badgeTone === "pass"
      ? "bg-[#ECFDF5] text-[#065F46]"
      : badgeTone === "fail"
      ? "bg-[#FEF2F2] text-[#991B1B]"
      : "bg-slate-200/70 text-slate-700";

  return (
    <details
      open={defaultOpen}
      className="group rounded-xl border border-slate-200 bg-slate-50/50 open:bg-white"
    >
      <summary className="flex min-h-[42px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 select-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <ChevronDown
            className="h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 group-open:rotate-180"
            aria-hidden="true"
          />
          <span>{label}</span>
        </span>
        {badge && (
          <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${badgeCls}`}>
            {badge}
          </span>
        )}
      </summary>
      <div className="border-t border-slate-200 p-3.5">{children}</div>
    </details>
  );
}

export function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-2" aria-busy="true" aria-label="Loading records">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 w-full rounded-xl bg-slate-100 animate-pulse" />
      ))}
    </div>
  );
}

export function SectionEmpty({
  message,
  actionLabel,
  onAction,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  dark?: boolean;
}) {
  return (
    <div className="ft-well flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-4 text-xs font-medium text-slate-600">
      <p className="max-w-[60ch] leading-relaxed">{message}</p>
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className={DARK_PILL_BTN_CLS}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function SurfaceCard({
  title,
  highlightWord,
  titleIcon,
  subtitle,
  actions,
  className = "",
  bodyClassName = "p-5",
  children,
}: {
  title: string;
  highlightWord?: string;
  titleIcon?: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={`ft-card overflow-hidden rounded-2xl ${className}`}>
      <PanelHeader
        title={title}
        highlightWord={highlightWord}
        titleIcon={titleIcon}
        subtitle={subtitle}
        actions={actions}
      />
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function WorkspaceSplit({
  primary,
  secondary,
  ratio = "7/5",
}: {
  primary: ReactNode;
  secondary: ReactNode;
  ratio?: "6/6" | "7/5" | "5/7" | "4/8";
}) {
  const cols =
    ratio === "6/6"
      ? ["lg:col-span-6", "lg:col-span-6"]
      : ratio === "5/7"
      ? ["lg:col-span-5", "lg:col-span-7"]
      : ratio === "4/8"
      ? ["lg:col-span-4", "lg:col-span-8"]
      : ["lg:col-span-7", "lg:col-span-5"];

  return (
    <div className="wb-view-enter grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className={`space-y-5 ${cols[0]}`}>{primary}</div>
      <div className={`space-y-5 ${cols[1]}`}>{secondary}</div>
    </div>
  );
}

export function FieldGroup({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-xs font-bold text-slate-700">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[11px] font-medium text-slate-500">{hint}</p>}
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
  action,
}: {
  label: string;
  value: string | number;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ft-well flex flex-col justify-between rounded-xl p-4">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
        <p className="mt-1.5 font-mono text-2xl font-extrabold tracking-tight text-slate-900">
          {value}
        </p>
        {hint && <p className="mt-1 text-xs font-medium leading-relaxed text-slate-600">{hint}</p>}
      </div>
      {action && <div className="mt-3 pt-1">{action}</div>}
    </div>
  );
}

export const INPUT_CLS =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 placeholder:text-slate-400 transition focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-500/20 focus:outline-none";

export const DARK_PILL_BTN_CLS =
  "signal-transition inline-flex min-h-[40px] w-fit cursor-pointer items-center justify-center gap-2 rounded-full bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-45";

export const SOFT_PILL_BTN_CLS =
  "signal-transition inline-flex min-h-[40px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45";

export const MOSS_PILL_BTN_CLS =
  "signal-transition inline-flex min-h-[40px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-full border border-blue-200 bg-[#EFF6FF] px-4 py-1.5 text-xs font-bold text-[#1D4ED8] hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50";
