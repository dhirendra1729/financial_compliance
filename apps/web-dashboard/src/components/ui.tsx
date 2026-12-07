import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, ShieldX } from "lucide-react";

export type TabId = "rules" | "docs" | "batches" | "diff" | "qa" | "trust";

interface BoundaryState {
  error: Error | null;
}

export class ViewErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, BoundaryState> {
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
          className="glass-sheet flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-(--brick-fail)/35 bg-(--brick-fail-tint) p-6 text-sm text-(--brick-fail)"
        >
          <div>
            <strong className="block font-semibold">Workspace failed to render response</strong>
            <span className="mt-1 block font-mono text-xs">{this.state.error.message}</span>
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-(--ink-pine)"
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
  dark = false,
}: {
  status: string;
  dark?: boolean;
}) {
  const s = (status || "").toUpperCase();
  const isPass =
    s === "PASS" ||
    s === "ACTIVE" ||
    s === "COMPLETED" ||
    s === "VALID" ||
    s === "GROUNDED" ||
    s === "SAT" ||
    s === "VERIFIED";
  const isFail =
    s === "FAIL" ||
    s === "UNSAT_CONFLICT" ||
    s === "BROKEN" ||
    s === "FAILED" ||
    s === "REFUSED_UNGROUNDED" ||
    s === "REPEALED";
  const isWarn =
    s === "INDETERMINATE" ||
    s === "REVIEW_PENDING" ||
    s === "APPROVED" ||
    s === "DRAFT" ||
    s === "DRIFT_DETECTED";

  if (dark) {
    const dot = isPass
      ? "bg-(--sage-pass)"
      : isFail
      ? "bg-(--brick-fail)"
      : isWarn
      ? "bg-(--terracotta)"
      : "bg-(--ink-sage-muted)";
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/95 px-2.5 py-0.5 text-xs font-medium text-(--ink-pine)">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }

  if (isPass) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-(--sage-pass)/25 bg-(--sage-pass-tint) px-2.5 py-0.5 text-xs font-medium text-(--sage-pass)">
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  if (isFail) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-(--brick-fail)/25 bg-(--brick-fail-tint) px-2.5 py-0.5 text-xs font-medium text-(--brick-fail)">
        <ShieldX className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  if (isWarn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-(--terracotta)/30 bg-(--terracotta-tint) px-2.5 py-0.5 text-xs font-medium text-(--terracotta-text)">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-(--glass-edge) bg-white/75 px-2.5 py-0.5 text-xs font-medium text-(--ink-sage-muted)">
      <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}

export function GlassHeader({
  title,
  titleIcon,
  subtitle,
  actions,
  dark = false,
}: {
  title: string;
  titleIcon?: React.ReactNode;
  subtitle?: string;
  actions?: React.ReactNode;
  dark?: boolean;
}) {
  return (
    <header
      className={`flex flex-col gap-2 border-b pb-3.5 sm:flex-row sm:items-start sm:justify-between ${
        dark ? "border-white/20" : "border-(--glass-edge)"
      }`}
    >
      <div className="min-w-0">
        <h3
          className={`flex items-center gap-2 text-base font-semibold tracking-[-0.015em] ${
            dark ? "text-white" : "text-(--ink-pine)"
          }`}
        >
          {titleIcon && <span className="inline-flex shrink-0">{titleIcon}</span>}
          <span>{title}</span>
        </h3>
        {subtitle && (
          <p
            className={`mt-0.5 max-w-[65ch] text-xs leading-relaxed ${
              dark ? "text-(--ink-moss-muted)" : "text-(--ink-sage-muted)"
            }`}
          >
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

export function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-2" aria-busy="true" aria-label="Loading records">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-10 w-full rounded-xl bg-white/55 animate-pulse"
        />
      ))}
    </div>
  );
}

export function SectionEmpty({
  message,
  actionLabel,
  onAction,
  dark = false,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  dark?: boolean;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 py-4 text-sm ${
        dark ? "text-(--ink-moss-muted)" : "text-(--ink-sage-muted)"
      }`}
    >
      <p className="max-w-[60ch] leading-relaxed">{message}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className={dark ? MOSS_PILL_BTN_CLS : DARK_PILL_BTN_CLS}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export const INPUT_CLS =
  "signal-transition w-full rounded-xl border border-(--glass-edge) bg-white/85 px-3.5 py-2 text-sm text-(--ink-pine) placeholder:text-(--ink-sage-muted)/70 focus:border-(--ink-pine) focus:bg-white focus:outline-none";

export const DARK_PILL_BTN_CLS =
  "signal-transition inline-flex w-fit items-center justify-center gap-2 rounded-full bg-(--ink-pine) px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-(--ink-pine-hover) disabled:cursor-not-allowed disabled:opacity-45";

export const SOFT_PILL_BTN_CLS =
  "signal-transition inline-flex w-fit items-center justify-center gap-1.5 rounded-full border border-(--glass-edge) bg-white/80 px-3.5 py-1.5 text-xs font-medium text-(--ink-pine) hover:bg-white disabled:cursor-not-allowed disabled:opacity-45";

export const MOSS_PILL_BTN_CLS =
  "signal-transition inline-flex w-fit items-center justify-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-(--ink-pine) hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-50";
