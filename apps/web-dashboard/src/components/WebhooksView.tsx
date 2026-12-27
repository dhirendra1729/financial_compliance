import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Lock,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  Webhook,
  X,
} from "lucide-react";
import {
  complianceApi,
  type WebhookDeliveryDto,
  type WebhookDispatchSummary,
  type WebhookSubscriptionDto,
  type WebhookSubscriptionWithSecretDto,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  BTN_ACCENT_SOFT,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  FieldGroup,
  INPUT_CLS,
  SELECT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  SplitPaneLayout,
  StatTile,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
} from "./ui";

export interface WebhooksViewProps {
  onError: (msg: string) => void;
  onDataChanged?: () => Promise<void> | void;
}

const CANONICAL_WEBHOOK_EVENTS = [
  "decision.blocked",
  "decision.indeterminate",
  "document.ipi_threat_detected",
  "batch.completed",
  "case.opened",
  "case.sla_breached",
  "waiver.approved",
  "waiver.expired",
  "audit.checkpoint_anchored",
] as const;

const DELIVERY_STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "PENDING", label: "PENDING" },
  { value: "PROCESSING", label: "PROCESSING" },
  { value: "DELIVERED", label: "DELIVERED" },
  { value: "DEAD_LETTERED", label: "DEAD_LETTERED" },
] as const;

interface RevealedSecretState {
  subscriptionName: string;
  secretPrefix: string;
  signingSecret: string;
  reason: "created" | "rotated";
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "—";
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  return new Date(ms).toLocaleString();
}

function formatJcsPayload(raw: string): string {
  if (!raw) return "{}";
  try {
    const parsed: unknown = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isDeletedSubscription(sub: WebhookSubscriptionDto): boolean {
  return Boolean(sub.deletedAt) || sub.status.trim().toUpperCase() === "DELETED";
}

function toggleEvent(list: string[], eventType: string): string[] {
  return list.includes(eventType)
    ? list.filter((e) => e !== eventType)
    : [...list, eventType];
}

function validateHttpsTargetUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "HTTPS target URL is required.";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return "Target URL must use https:// (plain HTTP is blocked by SSRF policy).";
    }
    return null;
  } catch {
    return "Enter a valid HTTPS URL (for example, https://hooks.example.com/kfs).";
  }
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy.
    }
  }
  if (typeof document === "undefined") {
    return false;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

interface EventChecklistProps {
  options: readonly string[];
  selected: string[];
  disabled: boolean;
  onToggle: (eventType: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
}

function EventChecklist({
  options,
  selected,
  disabled,
  onToggle,
  onSelectAll,
  onClearAll,
}: EventChecklistProps) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--wb-ink-2)]">
          Zero-PII Event Subscriptions{" "}
          <span className="font-mono text-[11px] text-[var(--wb-ink-3)] tabular-nums">
            ({selected.length}/{options.length})
          </span>
        </span>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            disabled={disabled}
            onClick={onSelectAll}
            className="cursor-pointer font-medium text-[var(--wb-accent-hover)] hover:underline disabled:cursor-not-allowed disabled:opacity-45"
          >
            Select All
          </button>
          <span className="text-[var(--wb-border)]" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={onClearAll}
            className="cursor-pointer font-medium text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)] hover:underline disabled:cursor-not-allowed disabled:opacity-45"
          >
            Clear All
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {options.map((eventType) => {
          const checked = selected.includes(eventType);
          return (
            <label
              key={eventType}
              className={`flex min-h-[34px] cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition ${
                checked
                  ? "border-[var(--wb-accent)] bg-[var(--wb-accent-soft)] text-[var(--wb-ink)]"
                  : "border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-ink-2)] hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]"
              } ${disabled ? "cursor-not-allowed opacity-55" : ""}`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => onToggle(eventType)}
                className="h-3.5 w-3.5 shrink-0 rounded border-[var(--wb-input-border)]"
              />
              <span className="truncate font-mono text-[11px] font-medium">{eventType}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

interface SecretRevealBannerProps {
  revealedSecret: RevealedSecretState;
  copyState: "idle" | "copied" | "failed";
  onCopy: () => void;
  onDismiss: () => void;
}

function SecretRevealBanner({
  revealedSecret,
  copyState,
  onCopy,
  onDismiss,
}: SecretRevealBannerProps) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-4 text-[var(--wb-ink)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-surface)] text-[var(--wb-warn-ink)]">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-semibold tracking-tight text-[var(--wb-warn-ink)]">
                {revealedSecret.reason === "rotated"
                  ? "Webhook Signing Secret Rotated"
                  : "Webhook Signing Secret Created"}
              </h3>
              <span className="rounded border border-[var(--wb-warn-border)] bg-[var(--wb-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-ink)]">
                {revealedSecret.subscriptionName} ({revealedSecret.secretPrefix})
              </span>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-[var(--wb-ink)]">
              <AlertTriangle
                className="h-3.5 w-3.5 shrink-0 text-[var(--wb-warn-ink)]"
                aria-hidden="true"
              />
              <span>
                Store this signing secret now. It is encrypted with AES-256-GCM at rest and will
                never be shown again.
              </span>
            </p>
          </div>
        </div>
        <button type="button" onClick={onDismiss} className={BTN_SECONDARY}>
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Dismiss</span>
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <code className="block flex-1 overflow-x-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-3 py-2 font-mono text-xs font-semibold tracking-wide text-[var(--wb-pass-ink)] select-all">
          {revealedSecret.signingSecret}
        </code>
        <button type="button" onClick={onCopy} className={BTN_PRIMARY}>
          {copyState === "copied" ? (
            <>
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copied!</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Secret</span>
            </>
          )}
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--wb-ink-2)]">
        <span>
          Verify deliveries with header{" "}
          <code className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--wb-ink)]">
            X-Kfs-Signature-256: t=&lt;ts&gt;,v1=&lt;hmac_sha256&gt;
          </code>
        </span>
        {copyState === "failed" && (
          <span className="font-semibold text-[var(--wb-fail-ink)]">
            Clipboard unavailable — select and copy the secret manually before dismissing.
          </span>
        )}
      </div>
    </div>
  );
}

export function WebhooksView({ onError, onDataChanged }: WebhooksViewProps) {
  const { session } = useAuth();

  // RBAC checks
  const userRoles = useMemo(
    () => (session?.roles ?? []).map((r) => r.trim().toUpperCase()),
    [session?.roles]
  );
  const canManageWebhooks = userRoles.some((r) => r === "COMPLIANCE_OFFICER" || r === "ADMIN");
  const canReplayDlq = userRoles.some(
    (r) => r === "COMPLIANCE_OFFICER" || r === "APPROVER" || r === "ADMIN"
  );

  // One-time signing secret state — strictly in-memory, never written to storage.
  const [revealedSecret, setRevealedSecret] = useState<RevealedSecretState | null>(null);
  const [secretCopyState, setSecretCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimerRef = useRef<number | null>(null);

  // Subscriptions state
  const [subscriptions, setSubscriptions] = useState<WebhookSubscriptionDto[]>([]);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loadingSubs, setLoadingSubs] = useState(true);
  const subsReqSeqRef = useRef(0);

  // Create drawer state
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTargetUrl, setNewTargetUrl] = useState("");
  const [newEventTypes, setNewEventTypes] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createValidationError, setCreateValidationError] = useState<string | null>(null);

  // Edit drawer & inline delete state
  const [editingSub, setEditingSub] = useState<WebhookSubscriptionDto | null>(null);
  const [editTargetUrl, setEditTargetUrl] = useState("");
  const [editEventTypes, setEditEventTypes] = useState<string[]>([]);
  const [editValidationError, setEditValidationError] = useState<string | null>(null);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [busySubId, setBusySubId] = useState<string | null>(null);

  // Outbox dispatch summary state
  const [dispatching, setDispatching] = useState(false);
  const [lastDispatch, setLastDispatch] = useState<WebhookDispatchSummary | null>(null);

  // DLQ state
  const [dlqItems, setDlqItems] = useState<WebhookDeliveryDto[]>([]);
  const [dlqSubFilter, setDlqSubFilter] = useState("");
  const [loadingDlq, setLoadingDlq] = useState(true);
  const [replayingDeliveryId, setReplayingDeliveryId] = useState<string | null>(null);
  const dlqReqSeqRef = useRef(0);

  // Recent deliveries state
  const [deliveries, setDeliveries] = useState<WebhookDeliveryDto[]>([]);
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState("");
  const [deliverySubFilter, setDeliverySubFilter] = useState("");
  const [loadingDeliveries, setLoadingDeliveries] = useState(true);
  const [expandedDeliveryIds, setExpandedDeliveryIds] = useState<Record<string, boolean>>({});
  const deliveriesReqSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const subscriptionLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const sub of subscriptions) {
      map.set(sub.subscriptionId, sub.name);
    }
    return map;
  }, [subscriptions]);

  const activeSubCount = useMemo(
    () => subscriptions.filter((sub) => sub.status.trim().toUpperCase() === "ACTIVE").length,
    [subscriptions]
  );

  const showSecretReveal = useCallback(
    (payload: WebhookSubscriptionWithSecretDto, reason: "created" | "rotated") => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setSecretCopyState("idle");
      setRevealedSecret({
        subscriptionName: payload.subscription.name,
        secretPrefix: payload.subscription.secretPrefix,
        signingSecret: payload.signingSecret,
        reason,
      });
    },
    []
  );

  const dismissSecretReveal = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setSecretCopyState("idle");
    setRevealedSecret(null);
  }, []);

  const handleCopySecret = useCallback(async () => {
    if (!revealedSecret) return;
    const copied = await copyTextWithFallback(revealedSecret.signingSecret);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    setSecretCopyState(copied ? "copied" : "failed");
    copyTimerRef.current = window.setTimeout(() => {
      setSecretCopyState("idle");
      copyTimerRef.current = null;
    }, 3000);
  }, [revealedSecret]);

  const loadSubscriptions = useCallback(async () => {
    const seq = ++subsReqSeqRef.current;
    setLoadingSubs(true);
    try {
      const list = await complianceApi.listWebhookSubscriptions(includeDeleted);
      if (seq === subsReqSeqRef.current) {
        setSubscriptions(list);
      }
    } catch (err) {
      if (seq === subsReqSeqRef.current) {
        onError(toErrorMessage(err));
      }
    } finally {
      if (seq === subsReqSeqRef.current) {
        setLoadingSubs(false);
      }
    }
  }, [includeDeleted, onError]);

  const loadDlq = useCallback(async () => {
    const seq = ++dlqReqSeqRef.current;
    setLoadingDlq(true);
    try {
      const list = await complianceApi.listWebhookDlq(dlqSubFilter || undefined);
      if (seq === dlqReqSeqRef.current) {
        setDlqItems(list);
      }
    } catch (err) {
      if (seq === dlqReqSeqRef.current) {
        onError(toErrorMessage(err));
      }
    } finally {
      if (seq === dlqReqSeqRef.current) {
        setLoadingDlq(false);
      }
    }
  }, [dlqSubFilter, onError]);

  const loadDeliveries = useCallback(async () => {
    const seq = ++deliveriesReqSeqRef.current;
    setLoadingDeliveries(true);
    try {
      const list = await complianceApi.listWebhookDeliveries({
        status: deliveryStatusFilter || undefined,
        subscriptionId: deliverySubFilter || undefined,
      });
      if (seq === deliveriesReqSeqRef.current) {
        setDeliveries(list);
      }
    } catch (err) {
      if (seq === deliveriesReqSeqRef.current) {
        onError(toErrorMessage(err));
      }
    } finally {
      if (seq === deliveriesReqSeqRef.current) {
        setLoadingDeliveries(false);
      }
    }
  }, [deliveryStatusFilter, deliverySubFilter, onError]);

  useEffect(() => {
    void loadSubscriptions();
  }, [loadSubscriptions]);

  useEffect(() => {
    void loadDlq();
  }, [loadDlq]);

  useEffect(() => {
    void loadDeliveries();
  }, [loadDeliveries]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadSubscriptions(), loadDlq(), loadDeliveries()]);
  }, [loadSubscriptions, loadDlq, loadDeliveries]);

  const notifyDataChanged = useCallback(async () => {
    await onDataChanged?.();
  }, [onDataChanged]);

  function openCreateDrawer() {
    setCreateValidationError(null);
    setCreateDrawerOpen(true);
  }

  function closeCreateDrawer() {
    if (creating) return;
    setCreateDrawerOpen(false);
    setCreateValidationError(null);
  }

  async function handleCreateSubscription(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManageWebhooks) return;

    const trimmedName = newName.trim();
    const trimmedUrl = newTargetUrl.trim();

    if (!trimmedName) {
      setCreateValidationError("Subscription name is required.");
      return;
    }
    const urlError = validateHttpsTargetUrl(trimmedUrl);
    if (urlError) {
      setCreateValidationError(urlError);
      return;
    }
    if (newEventTypes.length === 0) {
      setCreateValidationError("Select at least one zero-PII event type.");
      return;
    }

    setCreateValidationError(null);
    setCreating(true);
    try {
      const created = await complianceApi.createWebhookSubscription({
        name: trimmedName,
        targetUrl: trimmedUrl,
        eventTypes: newEventTypes,
      });
      showSecretReveal(created, "created");
      setNewName("");
      setNewTargetUrl("");
      setNewEventTypes([]);
      setCreateDrawerOpen(false);
      await loadSubscriptions();
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  function openEditDrawer(sub: WebhookSubscriptionDto) {
    setConfirmDeleteSubId(null);
    setEditValidationError(null);
    setEditingSub(sub);
    setEditTargetUrl(sub.targetUrl);
    setEditEventTypes([...sub.eventTypes]);
  }

  function closeEditDrawer() {
    if (editingSub && busySubId === editingSub.subscriptionId) return;
    setEditingSub(null);
    setEditValidationError(null);
    setEditTargetUrl("");
    setEditEventTypes([]);
  }

  async function handleSaveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManageWebhooks || !editingSub) return;

    const trimmedUrl = editTargetUrl.trim();
    const urlError = validateHttpsTargetUrl(trimmedUrl);
    if (urlError) {
      setEditValidationError(urlError);
      return;
    }
    if (editEventTypes.length === 0) {
      setEditValidationError("Select at least one event type.");
      return;
    }

    const subscriptionId = editingSub.subscriptionId;
    setEditValidationError(null);
    setBusySubId(subscriptionId);
    try {
      await complianceApi.updateWebhookSubscription(subscriptionId, {
        targetUrl: trimmedUrl,
        eventTypes: editEventTypes,
      });
      setEditingSub(null);
      setEditTargetUrl("");
      setEditEventTypes([]);
      await loadSubscriptions();
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setBusySubId(null);
    }
  }

  async function handleTogglePause(sub: WebhookSubscriptionDto) {
    if (!canManageWebhooks || isDeletedSubscription(sub)) return;
    const isPaused = sub.status.trim().toUpperCase() === "PAUSED";
    setBusySubId(sub.subscriptionId);
    try {
      await complianceApi.updateWebhookSubscription(sub.subscriptionId, {
        status: isPaused ? "ACTIVE" : "PAUSED",
      });
      await loadSubscriptions();
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setBusySubId(null);
    }
  }

  async function handleRotateSecret(sub: WebhookSubscriptionDto) {
    if (!canManageWebhooks || isDeletedSubscription(sub)) return;
    setBusySubId(sub.subscriptionId);
    try {
      const rotated = await complianceApi.rotateWebhookSecret(sub.subscriptionId);
      showSecretReveal(rotated, "rotated");
      await loadSubscriptions();
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setBusySubId(null);
    }
  }

  async function handleDeleteSubscription(subscriptionId: string) {
    if (!canManageWebhooks) return;
    setBusySubId(subscriptionId);
    try {
      await complianceApi.deleteWebhookSubscription(subscriptionId);
      setConfirmDeleteSubId(null);
      if (editingSub?.subscriptionId === subscriptionId) {
        setEditingSub(null);
      }
      await Promise.all([loadSubscriptions(), loadDlq(), loadDeliveries()]);
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setBusySubId(null);
    }
  }

  async function handleDispatchNow() {
    if (!canManageWebhooks) return;
    setDispatching(true);
    try {
      const summary = await complianceApi.dispatchWebhooksNow(25);
      setLastDispatch(summary);
      await Promise.all([loadDlq(), loadDeliveries()]);
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setDispatching(false);
    }
  }

  async function handleReplayDlq(deliveryId: string) {
    if (!canReplayDlq) return;
    setReplayingDeliveryId(deliveryId);
    try {
      await complianceApi.replayWebhookDlq(deliveryId);
      await Promise.all([loadDlq(), loadDeliveries()]);
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setReplayingDeliveryId(null);
    }
  }

  function resolveSubscriptionLabel(subscriptionId: string): string {
    return subscriptionLabelMap.get(subscriptionId) ?? `${subscriptionId.slice(0, 12)}…`;
  }

  function toggleDeliveryExpanded(deliveryId: string) {
    setExpandedDeliveryIds((prev) => ({
      ...prev,
      [deliveryId]: !prev[deliveryId],
    }));
  }

  const refreshBusy = loadingSubs || loadingDlq || loadingDeliveries;
  const editEventOptions = useMemo(() => {
    if (!editingSub) return [...CANONICAL_WEBHOOK_EVENTS];
    return Array.from(new Set<string>([...CANONICAL_WEBHOOK_EVENTS, ...editingSub.eventTypes]));
  }, [editingSub]);

  return (
    <div className="wb-view-enter space-y-4">
      {revealedSecret && (
        <SecretRevealBanner
          revealedSecret={revealedSecret}
          copyState={secretCopyState}
          onCopy={() => void handleCopySecret()}
          onDismiss={dismissSecretReveal}
        />
      )}

      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0"
          left={
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--wb-ink-2)]">Active Subs</span>
                <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)] tabular-nums">
                  {activeSubCount}
                </span>
              </div>
              <span className="text-[var(--wb-border)]" aria-hidden="true">
                |
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--wb-ink-2)]">Dead-Letter Queue</span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    dlqItems.length > 0
                      ? "border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]"
                      : "border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] text-[var(--wb-pass-ink)]"
                  }`}
                >
                  {dlqItems.length}
                </span>
              </div>
              <span className="text-[var(--wb-border)]" aria-hidden="true">
                |
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--wb-ink-2)]">Deliveries</span>
                <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)] tabular-nums">
                  {deliveries.length}
                </span>
              </div>
              {!canManageWebhooks && (
                <>
                  <span className="text-[var(--wb-border)]" aria-hidden="true">
                    |
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--wb-ink-2)]">
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Read-only ({session?.primaryRole ?? "GUEST"})</span>
                  </span>
                </>
              )}
            </div>
          }
          right={
            <>
              <button
                type="button"
                disabled={!canManageWebhooks || dispatching}
                onClick={() => void handleDispatchNow()}
                title={
                  canManageWebhooks
                    ? "Flush due webhook deliveries from the transactional outbox"
                    : "Requires COMPLIANCE_OFFICER or ADMIN"
                }
                className={BTN_SECONDARY}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{dispatching ? "Dispatching…" : "Dispatch Due Now"}</span>
              </button>

              <button
                type="button"
                disabled={!canManageWebhooks}
                onClick={openCreateDrawer}
                title={
                  canManageWebhooks
                    ? "Create a new HMAC-signed HTTPS webhook subscription"
                    : "Requires COMPLIANCE_OFFICER or ADMIN"
                }
                className={BTN_PRIMARY}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Subscription</span>
              </button>

              <button
                type="button"
                onClick={() => void refreshAll()}
                disabled={refreshBusy}
                className={BTN_SECONDARY}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshBusy ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </>
          }
        />
      </div>

      <SplitPaneLayout
        ratio="6/6"
        left={
          <WorkbenchPane
            title="Webhook Subscriptions"
            subtitle="Active, paused, and soft-deleted HTTPS endpoints with HMAC-SHA256 signing."
            count={subscriptions.length}
            icon={<Webhook className="h-3.5 w-3.5" aria-hidden="true" />}
            bodyClassName="p-0"
            actions={
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs font-medium text-[var(--wb-ink-2)] select-none hover:border-[var(--wb-input-border-hover)] hover:text-[var(--wb-ink)]">
                <input
                  type="checkbox"
                  checked={includeDeleted}
                  onChange={(e) => setIncludeDeleted(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[var(--wb-input-border)]"
                />
                <span>Include deleted</span>
              </label>
            }
          >
            {loadingSubs && subscriptions.length === 0 ? (
              <div className="p-4">
                <TableSkeleton rows={3} />
              </div>
            ) : subscriptions.length === 0 ? (
              <div className="p-4">
                <SectionEmpty
                  message="No webhook subscriptions found for the current filter. Create one to start receiving signed zero-PII compliance notifications."
                  actionLabel={canManageWebhooks ? "Create First Subscription" : undefined}
                  onAction={canManageWebhooks ? openCreateDrawer : undefined}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ft-table min-w-[520px]">
                  <thead>
                    <tr>
                      <th>Endpoint & Events</th>
                      <th>Status</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscriptions.map((sub) => {
                      const deleted = isDeletedSubscription(sub);
                      const paused = sub.status.trim().toUpperCase() === "PAUSED";
                      const isConfirmingDelete = confirmDeleteSubId === sub.subscriptionId;
                      const isBusy = busySubId === sub.subscriptionId;
                      const previewEvents = sub.eventTypes.slice(0, 3);
                      const remainingCount = sub.eventTypes.length - previewEvents.length;

                      return (
                        <tr
                          key={sub.subscriptionId}
                          className={deleted ? "opacity-65" : undefined}
                        >
                          <td className="max-w-[300px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`font-semibold text-[var(--wb-ink)] ${
                                  deleted ? "line-through text-[var(--wb-ink-3)]" : ""
                                }`}
                              >
                                {sub.name}
                              </span>
                              <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--wb-ink-2)]">
                                {sub.secretPrefix}
                              </span>
                            </div>
                            <p
                              className="mt-0.5 truncate font-mono text-[11px] text-[var(--wb-ink-2)]"
                              title={sub.targetUrl}
                            >
                              {sub.targetUrl}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {previewEvents.map((eventType) => (
                                <span
                                  key={eventType}
                                  className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--wb-ink-2)]"
                                >
                                  {eventType}
                                </span>
                              ))}
                              {remainingCount > 0 && (
                                <span
                                  className="rounded border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-accent-hover)]"
                                  title={sub.eventTypes.join(", ")}
                                >
                                  +{remainingCount} more
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-[10px] text-[var(--wb-ink-3)]">
                              By {sub.createdBy || "—"} · {formatTimestamp(sub.createdAt)}
                              {sub.deletedAt && (
                                <span className="ml-1.5 font-semibold text-[var(--wb-fail-ink)]">
                                  · Deleted {formatTimestamp(sub.deletedAt)}
                                </span>
                              )}
                            </p>
                          </td>

                          <td className="whitespace-nowrap">
                            <VerdictPill status={sub.status} />
                          </td>

                          <td className="text-right">
                            {!deleted && canManageWebhooks ? (
                              isConfirmingDelete ? (
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-2 py-1">
                                  <span className="text-[11px] font-semibold text-[var(--wb-fail-ink)]">
                                    Delete?
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDeleteSubscription(sub.subscriptionId)}
                                    className={`${BTN_DANGER} h-6 min-h-[24px] px-2 text-[11px]`}
                                  >
                                    {isBusy ? "Deleting…" : "Confirm"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteSubId(null)}
                                    className={`${BTN_SECONDARY} h-6 min-h-[24px] px-2 text-[11px]`}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleTogglePause(sub)}
                                    title={paused ? "Resume subscription" : "Pause subscription"}
                                    className={`${BTN_SECONDARY} h-7 min-h-[28px] px-2 text-[11px]`}
                                  >
                                    {paused ? (
                                      <>
                                        <Play
                                          className="h-3 w-3 text-[var(--wb-pass-ink)]"
                                          aria-hidden="true"
                                        />
                                        <span>Resume</span>
                                      </>
                                    ) : (
                                      <>
                                        <Pause
                                          className="h-3 w-3 text-[var(--wb-warn-ink)]"
                                          aria-hidden="true"
                                        />
                                        <span>Pause</span>
                                      </>
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => openEditDrawer(sub)}
                                    title="Edit target URL and subscribed events"
                                    className={`${BTN_SECONDARY} h-7 min-h-[28px] px-2 text-[11px]`}
                                  >
                                    <Pencil className="h-3 w-3" aria-hidden="true" />
                                    <span>Edit</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleRotateSecret(sub)}
                                    title="Rotate HMAC signing secret"
                                    className={`${BTN_ACCENT_SOFT} h-7 min-h-[28px] px-2 text-[11px]`}
                                  >
                                    <KeyRound className="h-3 w-3" aria-hidden="true" />
                                    <span>Rotate Secret</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteSubId(sub.subscriptionId)}
                                    aria-label={`Delete ${sub.name}`}
                                    title="Soft-delete subscription"
                                    className={`${BTN_DANGER} h-7 min-h-[28px] px-2 text-[11px]`}
                                  >
                                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                </div>
                              )
                            ) : (
                              <span className="font-mono text-[11px] text-[var(--wb-ink-3)]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </WorkbenchPane>
        }
        right={
          <>
            <WorkbenchPane
              title="Outbox Dispatch"
              subtitle="Flush due transactional outbox events immediately (batch limit 25)."
              icon={<Send className="h-3.5 w-3.5" aria-hidden="true" />}
              bodyClassName="p-3.5"
              actions={
                <button
                  type="button"
                  disabled={!canManageWebhooks || dispatching}
                  onClick={() => void handleDispatchNow()}
                  className={`${BTN_ACCENT_SOFT} h-7 min-h-[28px] px-2.5 text-[11px]`}
                >
                  <Send className="h-3 w-3" aria-hidden="true" />
                  <span>{dispatching ? "Dispatching…" : "Run Batch"}</span>
                </button>
              }
            >
              {lastDispatch ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <StatTile label="Claimed" value={lastDispatch.claimed} />
                  <StatTile label="Delivered" value={lastDispatch.delivered} />
                  <StatTile label="Retried" value={lastDispatch.retried} />
                  <StatTile label="Dead Lettered" value={lastDispatch.deadLettered} />
                </div>
              ) : (
                <SectionEmpty message="Click Dispatch Due Now or Run Batch to flush due webhook deliveries and inspect claimed, delivered, retried, and dead-lettered counts." />
              )}
            </WorkbenchPane>

            <WorkbenchPane
              title="Dead-Letter Queue"
              subtitle="Exhausted webhook deliveries ready for one-click replay."
              count={dlqItems.length}
              icon={<ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />}
              bodyClassName="p-3.5 space-y-3"
              actions={
                <select
                  id="dlq-subscription-filter"
                  aria-label="Filter DLQ by subscription"
                  className={`${SELECT_CLS} h-7 w-auto min-w-[148px] py-0.5 text-xs`}
                  value={dlqSubFilter}
                  onChange={(e) => setDlqSubFilter(e.target.value)}
                >
                  <option value="">All subscriptions</option>
                  {subscriptions.map((sub) => (
                    <option key={sub.subscriptionId} value={sub.subscriptionId}>
                      {sub.name}
                    </option>
                  ))}
                  {dlqSubFilter && !subscriptionLabelMap.has(dlqSubFilter) && (
                    <option value={dlqSubFilter}>{dlqSubFilter}</option>
                  )}
                </select>
              }
            >
              {!canReplayDlq && (
                <div className="flex items-center gap-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-3 py-2 text-[11px] text-[var(--wb-ink-2)]">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Replaying dead-lettered deliveries requires COMPLIANCE_OFFICER, APPROVER, or
                    ADMIN.
                  </span>
                </div>
              )}

              {loadingDlq && dlqItems.length === 0 ? (
                <TableSkeleton rows={2} />
              ) : dlqItems.length === 0 ? (
                <SectionEmpty message="Dead-letter queue is clear. No exhausted webhook deliveries found." />
              ) : (
                <div className="space-y-2.5">
                  {dlqItems.map((item) => {
                    const isReplaying = replayingDeliveryId === item.deliveryId;
                    return (
                      <article
                        key={item.deliveryId}
                        className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-bg)] p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-[var(--wb-ink)]">
                                {item.eventType}
                              </span>
                              <VerdictPill status={item.status} />
                            </div>
                            <p className="mt-1 text-[11px] text-[var(--wb-ink-2)]">
                              Sub:{" "}
                              <strong className="font-medium text-[var(--wb-ink)]">
                                {resolveSubscriptionLabel(item.subscriptionId)}
                              </strong>{" "}
                              · Attempts:{" "}
                              <span className="font-mono font-semibold text-[var(--wb-ink)] tabular-nums">
                                {item.attempts}/{item.maxAttempts}
                              </span>{" "}
                              · HTTP:{" "}
                              <span className="font-mono font-semibold text-[var(--wb-ink)] tabular-nums">
                                {item.lastHttpStatus ?? "—"}
                              </span>
                            </p>
                            <p className="mt-0.5 font-mono text-[10px] text-[var(--wb-ink-3)]">
                              Dead-lettered: {formatTimestamp(item.deadLetteredAt)}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={!canReplayDlq || isReplaying}
                            onClick={() => void handleReplayDlq(item.deliveryId)}
                            className={BTN_ACCENT_SOFT}
                          >
                            <RotateCcw
                              className={`h-3.5 w-3.5 ${isReplaying ? "animate-spin" : ""}`}
                              aria-hidden="true"
                            />
                            <span>{isReplaying ? "Replaying…" : "Replay Delivery"}</span>
                          </button>
                        </div>

                        {item.lastError && (
                          <p className="mt-2 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--wb-fail-ink)] break-words">
                            {item.lastError}
                          </p>
                        )}

                        <div className="mt-2.5">
                          <TraceDisclosure
                            label="Zero-PII JCS payload"
                            badge={`event ${item.eventId.slice(0, 8)}`}
                            badgeTone="fail"
                          >
                            <pre className="scroll-thin max-h-48 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                              {formatJcsPayload(item.payloadJcsJson)}
                            </pre>
                          </TraceDisclosure>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </WorkbenchPane>

            <WorkbenchPane
              title="Deliveries Log"
              subtitle="Outbound webhook delivery attempts and canonical JCS payloads."
              count={deliveries.length}
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              bodyClassName="p-0"
              actions={
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    id="delivery-status-filter"
                    aria-label="Filter deliveries by status"
                    className={`${SELECT_CLS} h-7 w-auto min-w-[116px] py-0.5 text-xs`}
                    value={deliveryStatusFilter}
                    onChange={(e) => setDeliveryStatusFilter(e.target.value)}
                  >
                    {DELIVERY_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value || "ALL"} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    id="delivery-subscription-filter"
                    aria-label="Filter deliveries by subscription"
                    className={`${SELECT_CLS} h-7 w-auto min-w-[136px] py-0.5 text-xs`}
                    value={deliverySubFilter}
                    onChange={(e) => setDeliverySubFilter(e.target.value)}
                  >
                    <option value="">All subscriptions</option>
                    {subscriptions.map((sub) => (
                      <option key={sub.subscriptionId} value={sub.subscriptionId}>
                        {sub.name}
                      </option>
                    ))}
                    {deliverySubFilter && !subscriptionLabelMap.has(deliverySubFilter) && (
                      <option value={deliverySubFilter}>{deliverySubFilter}</option>
                    )}
                  </select>
                </div>
              }
            >
              {loadingDeliveries && deliveries.length === 0 ? (
                <div className="p-4">
                  <TableSkeleton rows={3} />
                </div>
              ) : deliveries.length === 0 ? (
                <div className="p-4">
                  <SectionEmpty message="No webhook deliveries match the active status and subscription filters." />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="ft-table min-w-[480px]">
                    <thead>
                      <tr>
                        <th>Event / Subscription</th>
                        <th>Status</th>
                        <th>Delivery</th>
                        <th className="text-right">Payload</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deliveries.map((delivery) => {
                        const expanded = Boolean(expandedDeliveryIds[delivery.deliveryId]);
                        return (
                          <Fragment key={delivery.deliveryId}>
                            <tr>
                              <td>
                                <span className="block font-mono text-xs font-semibold text-[var(--wb-ink)]">
                                  {delivery.eventType}
                                </span>
                                <span className="mt-0.5 block text-[11px] text-[var(--wb-ink-2)]">
                                  {resolveSubscriptionLabel(delivery.subscriptionId)}
                                </span>
                                {delivery.lastError && !expanded && (
                                  <span className="mt-0.5 block max-w-[220px] truncate font-mono text-[10px] text-[var(--wb-fail-ink)]">
                                    {delivery.lastError}
                                  </span>
                                )}
                              </td>
                              <td className="whitespace-nowrap">
                                <VerdictPill status={delivery.status} />
                              </td>
                              <td className="whitespace-nowrap font-mono text-[11px] text-[var(--wb-ink-2)]">
                                <span className="block text-[var(--wb-ink)]">
                                  {delivery.attempts}/{delivery.maxAttempts} · HTTP{" "}
                                  {delivery.lastHttpStatus ?? "—"}
                                </span>
                                <span className="block text-[10px] text-[var(--wb-ink-3)]">
                                  {delivery.deliveredAt
                                    ? formatTimestamp(delivery.deliveredAt)
                                    : formatTimestamp(delivery.nextAttemptAt)}
                                </span>
                              </td>
                              <td className="whitespace-nowrap text-right">
                                <button
                                  type="button"
                                  aria-expanded={expanded}
                                  onClick={() => toggleDeliveryExpanded(delivery.deliveryId)}
                                  className={`${BTN_SUBTLE} h-7 min-h-[28px] px-2 font-mono text-[11px]`}
                                >
                                  {expanded ? (
                                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                                  )}
                                  <span>JCS</span>
                                </button>
                              </td>
                            </tr>
                            {expanded && (
                              <tr className="bg-[var(--wb-bg)]">
                                <td colSpan={4} className="space-y-2 p-3">
                                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--wb-ink-2)]">
                                    <span>Event ID: {delivery.eventId}</span>
                                    <span>Next: {formatTimestamp(delivery.nextAttemptAt)}</span>
                                    <span>Delivered: {formatTimestamp(delivery.deliveredAt)}</span>
                                  </div>
                                  {delivery.lastError && (
                                    <p className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--wb-fail-ink)] break-words">
                                      {delivery.lastError}
                                    </p>
                                  )}
                                  <pre className="scroll-thin max-h-52 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                                    {formatJcsPayload(delivery.payloadJcsJson)}
                                  </pre>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </WorkbenchPane>
          </>
        }
      />

      <SlideOverDrawer
        open={createDrawerOpen}
        onClose={closeCreateDrawer}
        title="New Webhook Subscription"
        subtitle="Register an HTTPS endpoint to receive HMAC-signed zero-PII compliance events."
        footer={
          <>
            <button
              type="button"
              disabled={creating}
              onClick={closeCreateDrawer}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-webhook-form"
              disabled={!canManageWebhooks || creating}
              className={BTN_PRIMARY}
            >
              <Webhook className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{creating ? "Creating…" : "Create Subscription"}</span>
            </button>
          </>
        }
      >
        <form
          id="create-webhook-form"
          onSubmit={(e) => void handleCreateSubscription(e)}
          noValidate
          className="space-y-4"
        >
          {!canManageWebhooks && (
            <div className="flex items-center gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Creating subscriptions requires <strong>COMPLIANCE_OFFICER</strong> or{" "}
                <strong>ADMIN</strong>.
              </span>
            </div>
          )}

          <FieldGroup label="Subscription Name" htmlFor="webhook-name">
            <input
              id="webhook-name"
              type="text"
              className={INPUT_CLS}
              placeholder="SIEM Alerts Prod"
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                if (createValidationError) setCreateValidationError(null);
              }}
              disabled={!canManageWebhooks || creating}
            />
          </FieldGroup>

          <FieldGroup
            label="HTTPS Target URL"
            htmlFor="webhook-target-url"
            hint="OWASP SSRF guard blocks HTTP, localhost, private CIDRs, and redirects."
          >
            <input
              id="webhook-target-url"
              type="url"
              className={`${INPUT_CLS} font-mono text-xs`}
              placeholder="https://hooks.example.com/kfs-events"
              value={newTargetUrl}
              onChange={(e) => {
                setNewTargetUrl(e.target.value);
                if (createValidationError) setCreateValidationError(null);
              }}
              disabled={!canManageWebhooks || creating}
            />
          </FieldGroup>

          <EventChecklist
            options={CANONICAL_WEBHOOK_EVENTS}
            selected={newEventTypes}
            disabled={!canManageWebhooks || creating}
            onToggle={(eventType) => {
              setNewEventTypes((prev) => toggleEvent(prev, eventType));
              if (createValidationError) setCreateValidationError(null);
            }}
            onSelectAll={() => {
              setNewEventTypes([...CANONICAL_WEBHOOK_EVENTS]);
              if (createValidationError) setCreateValidationError(null);
            }}
            onClearAll={() => setNewEventTypes([])}
          />

          {createValidationError && (
            <p
              role="alert"
              className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
            >
              {createValidationError}
            </p>
          )}

          <p className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-3 py-2 text-[11px] text-[var(--wb-ink-2)]">
            Outbound events are signed with{" "}
            <code className="font-mono font-semibold text-[var(--wb-ink)]">
              X-Kfs-Signature-256
            </code>
            . The signing secret is shown once after creation and stored encrypted with AES-256-GCM.
          </p>
        </form>
      </SlideOverDrawer>

      <SlideOverDrawer
        open={editingSub !== null}
        onClose={closeEditDrawer}
        title="Edit Webhook Subscription"
        subtitle={
          editingSub ? `${editingSub.name} (${editingSub.secretPrefix})` : undefined
        }
        footer={
          <>
            <button
              type="button"
              disabled={editingSub !== null && busySubId === editingSub.subscriptionId}
              onClick={closeEditDrawer}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="edit-webhook-form"
              disabled={
                !canManageWebhooks ||
                editingSub === null ||
                busySubId === editingSub.subscriptionId
              }
              className={BTN_PRIMARY}
            >
              <span>
                {editingSub && busySubId === editingSub.subscriptionId
                  ? "Saving…"
                  : "Save Changes"}
              </span>
            </button>
          </>
        }
      >
        <form
          id="edit-webhook-form"
          onSubmit={(e) => void handleSaveEdit(e)}
          noValidate
          className="space-y-4"
        >
          <FieldGroup
            label="HTTPS Target URL"
            htmlFor="edit-webhook-target-url"
            hint="OWASP SSRF guard blocks HTTP, localhost, private CIDRs, and redirects."
          >
            <input
              id="edit-webhook-target-url"
              type="url"
              className={`${INPUT_CLS} font-mono text-xs`}
              value={editTargetUrl}
              onChange={(e) => {
                setEditTargetUrl(e.target.value);
                if (editValidationError) setEditValidationError(null);
              }}
              disabled={editingSub !== null && busySubId === editingSub.subscriptionId}
            />
          </FieldGroup>

          <EventChecklist
            options={editEventOptions}
            selected={editEventTypes}
            disabled={editingSub !== null && busySubId === editingSub.subscriptionId}
            onToggle={(eventType) => {
              setEditEventTypes((prev) => toggleEvent(prev, eventType));
              if (editValidationError) setEditValidationError(null);
            }}
            onSelectAll={() => {
              setEditEventTypes([...CANONICAL_WEBHOOK_EVENTS]);
              if (editValidationError) setEditValidationError(null);
            }}
            onClearAll={() => setEditEventTypes([])}
          />

          {editValidationError && (
            <p
              role="alert"
              className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
            >
              {editValidationError}
            </p>
          )}
        </form>
      </SlideOverDrawer>
    </div>
  );
}
