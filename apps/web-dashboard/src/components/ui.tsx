import {
  Component,
  useEffect,
  useId,
  useRef,
  type ErrorInfo,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock3, ShieldX, X } from "lucide-react";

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
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] p-4 text-xs text-[var(--wb-fail-ink)]"
        >
          <div>
            <strong className="block font-semibold">Workspace failed to render response</strong>
            <span className="mt-1 block font-mono text-[11px] opacity-90">
              {this.state.error.message}
            </span>
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className={BTN_SECONDARY}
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
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-tight text-[var(--wb-pass-ink)]">
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (isFail) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-tight text-[var(--wb-fail-ink)]">
        <ShieldX className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (isWarn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-tight text-[var(--wb-warn-ink)]">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-tight text-[var(--wb-ink-2)]">
      <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function PanelHeader({
  title,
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
  return (
    <header className="flex flex-col gap-2 border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-tight text-[var(--wb-ink)]">
          {titleIcon && (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-accent-hover)]">
              {titleIcon}
            </span>
          )}
          <span className="truncate">{title}</span>
        </h2>
        {subtitle && (
          <p className="mt-0.5 max-w-[70ch] text-[11px] font-normal text-[var(--wb-ink-2)]">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end">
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
      ? "border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] text-[var(--wb-pass-ink)]"
      : badgeTone === "fail"
      ? "border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]"
      : "border border-[var(--wb-border)] bg-[var(--wb-surface-2)] text-[var(--wb-ink-2)]";

  return (
    <details
      open={defaultOpen}
      className="group rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] open:bg-[var(--wb-surface)]"
    >
      <summary className="flex min-h-[36px] cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 text-xs font-medium text-[var(--wb-ink)] select-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <ChevronDown
            className="h-3.5 w-3.5 shrink-0 text-[var(--wb-ink-2)] transition-transform duration-150 group-open:rotate-180"
            aria-hidden="true"
          />
          <span>{label}</span>
        </span>
        {badge && (
          <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${badgeCls}`}>
            {badge}
          </span>
        )}
      </summary>
      <div className="border-t border-[var(--wb-border)] p-3">{children}</div>
    </details>
  );
}

export function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-2" aria-busy="true" aria-label="Loading records">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-9 w-full rounded-md border border-[var(--wb-border-subtle)] bg-[var(--wb-surface-2)] animate-pulse"
        />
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
    <div className="ft-well flex flex-wrap items-center justify-between gap-3 rounded-md px-3.5 py-3 text-xs text-[var(--wb-ink-2)]">
      <p className="max-w-[65ch] leading-relaxed">{message}</p>
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className={BTN_PRIMARY}>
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
  bodyClassName = "p-4",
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
    <section className={`ft-card overflow-hidden rounded-md ${className}`}>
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
    <div className="wb-view-enter grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className={`space-y-4 ${cols[0]}`}>{primary}</div>
      <div className={`space-y-4 ${cols[1]}`}>{secondary}</div>
    </div>
  );
}

export function FieldGroup({
  label,
  htmlFor,
  hint,
  badge,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  badge?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="block text-xs font-medium text-[var(--wb-ink-2)]">
          {label}
        </label>
        {badge && (
          <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--wb-ink-2)]">
            {badge}
          </span>
        )}
      </div>
      {children}
      {hint && <p className="mt-1 text-[11px] text-[var(--wb-ink-3)]">{hint}</p>}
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
    <div className="ft-well flex flex-col justify-between rounded-md p-3.5">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
          {label}
        </p>
        <p className="mt-1 font-mono text-xl font-semibold tracking-tight text-[var(--wb-ink)] tabular-nums">
          {value}
        </p>
        {hint && (
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--wb-ink-2)]">{hint}</p>
        )}
      </div>
      {action && <div className="mt-2.5 pt-1">{action}</div>}
    </div>
  );
}

/* ============================================================================
   New IDE Workbench Primitives (Wave 1 Foundation for Waves 2 & 3)
   ============================================================================ */

export function WorkbenchPane({
  title,
  subtitle,
  count,
  icon,
  actions,
  footer,
  className = "",
  bodyClassName = "p-4",
  children,
}: {
  title: string;
  subtitle?: string;
  count?: number | string;
  icon?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`flex flex-col overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] ${className}`}
    >
      <header className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)]/75 px-3.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {icon && (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--wb-ink-2)]">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[13px] font-semibold tracking-tight text-[var(--wb-ink)]">
                {title}
              </h2>
              {count !== undefined && (
                <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-ink-2)] tabular-nums">
                  {count}
                </span>
              )}
            </div>
            {subtitle && (
              <p className="truncate text-[11px] text-[var(--wb-ink-2)]">{subtitle}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      <div className={`scroll-thin flex-1 ${bodyClassName}`}>{children}</div>
      {footer && (
        <footer className="border-t border-[var(--wb-border)] bg-[var(--wb-surface-2)]/60 px-3.5 py-2">
          {footer}
        </footer>
      )}
    </section>
  );
}

export function SplitPaneLayout({
  left,
  right,
  ratio = "6/6",
  className = "",
}: {
  left: ReactNode;
  right: ReactNode;
  ratio?: "4/8" | "5/7" | "6/6" | "7/5" | "8/4";
  className?: string;
}) {
  const cols =
    ratio === "4/8"
      ? ["lg:col-span-4", "lg:col-span-8"]
      : ratio === "5/7"
      ? ["lg:col-span-5", "lg:col-span-7"]
      : ratio === "7/5"
      ? ["lg:col-span-7", "lg:col-span-5"]
      : ratio === "8/4"
      ? ["lg:col-span-8", "lg:col-span-4"]
      : ["lg:col-span-6", "lg:col-span-6"];

  return (
    <div className={`wb-view-enter grid grid-cols-1 gap-4 lg:grid-cols-12 ${className}`}>
      <div className={`min-w-0 space-y-4 ${cols[0]}`}>{left}</div>
      <div className={`min-w-0 space-y-4 ${cols[1]}`}>{right}</div>
    </div>
  );
}

export function ViewToolbar({
  left,
  right,
  className = "",
}: {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex min-h-[42px] flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-border)] bg-[var(--wb-surface)] px-4 py-1.5 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">{left}</div>
      <div className="flex flex-wrap items-center gap-2">{right}</div>
    </div>
  );
}

export function UnderlineTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  ariaLabel,
}: {
  tabs: Array<{ id: T; label: string; count?: number; icon?: ReactNode }>;
  activeTab: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleTabKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>, idx: number) {
    if (tabs.length <= 1) return;
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") {
      nextIdx = (idx + 1) % tabs.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (idx - 1 + tabs.length) % tabs.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = tabs.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = tabs[nextIdx];
      onChange(targetTab.id);
      tabRefs.current[nextIdx]?.focus();
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex items-center gap-1 overflow-x-auto border-b border-[var(--wb-border)]"
    >
      {tabs.map((tab, idx) => {
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => handleTabKeyDown(e, idx)}
            className={`signal-transition -mb-px inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-xs whitespace-nowrap ${
              active
                ? "border-[var(--wb-accent)] font-semibold text-[var(--wb-ink)]"
                : "border-transparent font-medium text-[var(--wb-ink-2)] hover:border-[var(--wb-border)] hover:text-[var(--wb-ink)]"
            }`}
          >
            {tab.icon && <span className="shrink-0">{tab.icon}</span>}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className="rounded bg-[var(--wb-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-ink-2)] tabular-nums">
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  widthClass = "max-w-[540px]",
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const panel = panelRef.current;
    if (panel) {
      const firstInput = panel.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])'
      );
      const firstFocusable =
        firstInput ?? panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? panel;
      firstFocusable.focus({ preventScroll: true });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        );
        if (focusables.length === 0) {
          e.preventDefault();
          panelRef.current.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`flex h-full w-full ${widthClass} flex-col border-l border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-ink)] shadow-2xl focus:outline-none`}
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-sm font-semibold text-[var(--wb-ink)]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 truncate text-xs text-[var(--wb-ink-2)]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-ink-2)] hover:bg-[var(--wb-bg)] hover:text-[var(--wb-ink)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </header>

        <div className="scroll-thin flex-1 overflow-y-auto p-4">{children}</div>

        {footer && (
          <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-4 py-2.5">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}

export function CodeEditorField({
  id,
  label,
  language,
  value,
  onChange,
  rows = 8,
  placeholder,
  hint,
  statusText,
  statusTone = "neutral",
  actions,
  disabled,
  readOnly,
}: {
  id: string;
  label: string;
  language?: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  hint?: string;
  statusText?: string;
  statusTone?: "neutral" | "valid" | "error";
  actions?: ReactNode;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const statusCls =
    statusTone === "valid"
      ? "text-[var(--wb-pass-ink)]"
      : statusTone === "error"
      ? "text-[var(--wb-fail-ink)]"
      : "text-[var(--wb-ink-3)]";

  return (
    <div>
      <div className="overflow-hidden rounded-md border border-[var(--wb-input-border)] bg-[var(--wb-input-bg)] transition focus-within:border-[var(--wb-accent)] focus-within:ring-2 focus-within:ring-[var(--wb-accent-soft)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={id} className="text-[11px] font-semibold text-[var(--wb-ink-2)]">
              {label}
            </label>
            {language && (
              <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase text-[var(--wb-ink-2)]">
                {language}
              </span>
            )}
            {statusText && (
              <span className={`font-mono text-[10px] font-medium ${statusCls}`}>
                {statusText}
              </span>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        </div>
        <textarea
          id={id}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          spellCheck={false}
          className="scroll-thin block w-full resize-y bg-[var(--wb-input-bg)] px-3 py-2 font-mono text-xs leading-relaxed text-[var(--wb-ink)] placeholder:text-[var(--wb-ink-3)] focus:bg-[var(--wb-input-focus-bg)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
        />
      </div>
      {hint && <p className="mt-1 text-[11px] text-[var(--wb-ink-3)]">{hint}</p>}
    </div>
  );
}

export function KeyValueList({
  items,
}: {
  items: Array<{ label: string; value: ReactNode; mono?: boolean }>;
}) {
  return (
    <dl className="divide-y divide-[var(--wb-border-subtle)] text-xs">
      {items.map((item, idx) => (
        <div
          key={`${item.label}-${idx}`}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5 first:pt-0 last:pb-0"
        >
          <dt className="font-medium text-[var(--wb-ink-2)]">{item.label}</dt>
          <dd
            className={`text-right text-[var(--wb-ink)] ${
              item.mono ? "font-mono text-[11px] tabular-nums" : "font-medium"
            }`}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ============================================================================
   Input & Button Token Classes (Crisp 6px Rectangular IDE Controls)
   ============================================================================ */

export const INPUT_CLS =
  "wb-input w-full rounded-md px-3 py-1.5 text-[13px] font-normal text-[var(--wb-ink)] placeholder:text-[var(--wb-ink-3)] disabled:cursor-not-allowed disabled:opacity-55";

export const SELECT_CLS =
  "wb-input w-full cursor-pointer rounded-md px-2.5 py-1.5 text-[13px] font-normal text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-55";

export const TEXTAREA_CLS =
  "wb-input scroll-thin w-full rounded-md px-3 py-2 text-[13px] font-normal leading-relaxed text-[var(--wb-ink)] placeholder:text-[var(--wb-ink-3)] disabled:cursor-not-allowed disabled:opacity-55";

export const BTN_PRIMARY =
  "signal-transition inline-flex h-8 min-h-[32px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[var(--wb-accent)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--wb-accent-btn-hover)] disabled:cursor-not-allowed disabled:opacity-45";

export const BTN_SECONDARY =
  "signal-transition inline-flex h-8 min-h-[32px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] px-3 py-1 text-xs font-medium text-[var(--wb-ink)] hover:border-[var(--wb-input-border-hover)] hover:bg-[var(--wb-surface-2)] disabled:cursor-not-allowed disabled:opacity-45";

export const BTN_ACCENT_SOFT =
  "signal-transition inline-flex h-8 min-h-[32px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--wb-accent-hover)] hover:border-[var(--wb-accent)]/60 disabled:cursor-not-allowed disabled:opacity-50";

export const BTN_SUBTLE =
  "signal-transition inline-flex h-8 min-h-[32px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[var(--wb-ink-2)] hover:bg-[var(--wb-surface-2)] hover:text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-45";

export const BTN_DANGER =
  "signal-transition inline-flex h-8 min-h-[32px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-1 text-xs font-semibold text-[var(--wb-fail-ink)] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45";

export const DARK_PILL_BTN_CLS = BTN_PRIMARY;
export const SOFT_PILL_BTN_CLS = BTN_SECONDARY;
export const MOSS_PILL_BTN_CLS = BTN_ACCENT_SOFT;
