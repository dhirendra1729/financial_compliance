import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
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
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  StatTile,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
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

  // Create form state
  const [newName, setNewName] = useState("");
  const [newTargetUrl, setNewTargetUrl] = useState("");
  const [newEventTypes, setNewEventTypes] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createValidationError, setCreateValidationError] = useState<string | null>(null);

  // Inline edit / delete state for subscriptions
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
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
      await loadSubscriptions();
      await notifyDataChanged();
    } catch (err) {
      onError(toErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  function startEditSubscription(sub: WebhookSubscriptionDto) {
    setConfirmDeleteSubId(null);
    setEditValidationError(null);
    setEditingSubId(sub.subscriptionId);
    setEditTargetUrl(sub.targetUrl);
    setEditEventTypes([...sub.eventTypes]);
  }

  function cancelEditSubscription() {
    setEditingSubId(null);
    setEditValidationError(null);
    setEditTargetUrl("");
    setEditEventTypes([]);
  }

  async function handleSaveEdit(subscriptionId: string) {
    if (!canManageWebhooks) return;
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

    setEditValidationError(null);
    setBusySubId(subscriptionId);
    try {
      await complianceApi.updateWebhookSubscription(subscriptionId, {
        targetUrl: trimmedUrl,
        eventTypes: editEventTypes,
      });
      cancelEditSubscription();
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
      if (editingSubId === subscriptionId) {
        cancelEditSubscription();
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

  const refreshBusy = loadingSubs || loadingDlq || loadingDeliveries;

  return (
    <div className="space-y-5">
      {revealedSecret && (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-2xl border-2 border-[#D97706] bg-[#FFFBEB] p-5 text-slate-900 shadow-sm"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#92400E] ring-1 ring-[#F59E0B]">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-extrabold tracking-tight text-[#78350F]">
                    {revealedSecret.reason === "rotated"
                      ? "Webhook Signing Secret Rotated"
                      : "Webhook Signing Secret Created"}
                  </h3>
                  <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 font-mono text-[10px] font-bold text-[#92400E] ring-1 ring-[#FCD34D]">
                    {revealedSecret.subscriptionName} ({revealedSecret.secretPrefix})
                  </span>
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#92400E]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Store this signing secret now. It is encrypted with AES-256-GCM at rest and
                    will never be shown again.
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissSecretReveal}
              className="signal-transition inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-full border border-[#F59E0B] bg-white px-3 py-1 text-xs font-bold text-[#92400E] hover:bg-[#FEF3C7]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dismiss</span>
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="block flex-1 overflow-x-auto rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-xs font-semibold tracking-wide text-emerald-300 select-all">
              {revealedSecret.signingSecret}
            </code>
            <button
              type="button"
              onClick={() => void handleCopySecret()}
              className="signal-transition inline-flex min-h-[42px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              {secretCopyState === "copied" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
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

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[#78350F]">
            <span>
              Verify deliveries with header{" "}
              <code className="rounded bg-[#FEF3C7] px-1.5 py-0.5 font-mono font-bold text-[#78350F]">
                X-Kfs-Signature-256: t=&lt;ts&gt;,v1=&lt;hmac_sha256&gt;
              </code>
            </span>
            {secretCopyState === "failed" && (
              <span className="font-bold text-[#991B1B]">
                Clipboard unavailable — select and copy the secret manually before dismissing.
              </span>
            )}
          </div>
        </div>
      )}

      <WorkspaceSplit
        ratio="6/6"
        primary={
          <>
            <SurfaceCard
              title="Create Webhook Subscription"
              highlightWord="Webhook"
              titleIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
              subtitle="Register an HTTPS endpoint to receive HMAC-signed zero-PII compliance events."
            >
              {!canManageWebhooks && (
                <div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-600">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                  <span>
                    Read-only view. Creating, modifying, rotating, or deleting subscriptions
                    requires <strong className="font-bold text-slate-800">COMPLIANCE_OFFICER</strong>{" "}
                    or <strong className="font-bold text-slate-800">ADMIN</strong>.
                  </span>
                </div>
              )}

              <form onSubmit={(e) => void handleCreateSubscription(e)} noValidate className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                </div>

                <div>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">
                      Zero-PII Event Subscriptions ({newEventTypes.length}/{CANONICAL_WEBHOOK_EVENTS.length})
                    </span>
                    <div className="flex items-center gap-3 text-[11px] font-bold">
                      <button
                        type="button"
                        disabled={!canManageWebhooks || creating}
                        onClick={() => {
                          setNewEventTypes([...CANONICAL_WEBHOOK_EVENTS]);
                          if (createValidationError) setCreateValidationError(null);
                        }}
                        className="cursor-pointer text-[#1D4ED8] hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        disabled={!canManageWebhooks || creating}
                        onClick={() => setNewEventTypes([])}
                        className="cursor-pointer text-slate-500 hover:text-slate-700 hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {CANONICAL_WEBHOOK_EVENTS.map((eventType) => {
                      const checked = newEventTypes.includes(eventType);
                      return (
                        <label
                          key={eventType}
                          className={`flex min-h-[38px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition ${
                            checked
                              ? "border-blue-300 bg-[#EFF6FF] text-[#1E3A8A]"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                          } ${!canManageWebhooks || creating ? "cursor-not-allowed opacity-60" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!canManageWebhooks || creating}
                            onChange={() => {
                              setNewEventTypes((prev) => toggleEvent(prev, eventType));
                              if (createValidationError) setCreateValidationError(null);
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
                          />
                          <span className="truncate font-mono text-[11px] font-semibold">
                            {eventType}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {createValidationError && (
                  <p role="alert" className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#991B1B]">
                    {createValidationError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-medium text-slate-500">
                    Signing header: <code className="font-mono font-semibold text-slate-700">X-Kfs-Signature-256</code>
                  </span>
                  <button
                    type="submit"
                    disabled={!canManageWebhooks || creating}
                    className={DARK_PILL_BTN_CLS}
                  >
                    <Webhook className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{creating ? "Creating..." : "Create Subscription"}</span>
                  </button>
                </div>
              </form>
            </SurfaceCard>

            <SurfaceCard
              title="Webhook Subscriptions"
              highlightWord="Subscriptions"
              titleIcon={<Webhook className="h-4 w-4" aria-hidden="true" />}
              subtitle="Manage active, paused, and soft-deleted webhook endpoints for this tenant."
              actions={
                <>
                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 select-none hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={includeDeleted}
                      onChange={(e) => setIncludeDeleted(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#1D4ED8]"
                    />
                    <span>Include deleted</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadSubscriptions()}
                    disabled={loadingSubs}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingSubs ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>Refresh</span>
                  </button>
                </>
              }
            >
              {loadingSubs && subscriptions.length === 0 ? (
                <TableSkeleton rows={3} />
              ) : subscriptions.length === 0 ? (
                <SectionEmpty message="No webhook subscriptions found for the current filter. Create one above to start receiving signed zero-PII event notifications." />
              ) : (
                <div className="space-y-3">
                  {subscriptions.map((sub) => {
                    const deleted = isDeletedSubscription(sub);
                    const paused = sub.status.trim().toUpperCase() === "PAUSED";
                    const isEditing = editingSubId === sub.subscriptionId;
                    const isConfirmingDelete = confirmDeleteSubId === sub.subscriptionId;
                    const isBusy = busySubId === sub.subscriptionId;
                    const editOptions = Array.from(
                      new Set<string>([...CANONICAL_WEBHOOK_EVENTS, ...sub.eventTypes])
                    );

                    return (
                      <div
                        key={sub.subscriptionId}
                        className={`rounded-xl border p-4 transition ${
                          deleted
                            ? "border-slate-200 bg-slate-50/70 opacity-80"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3
                                className={`text-sm font-bold text-slate-900 ${
                                  deleted ? "line-through decoration-slate-400" : ""
                                }`}
                              >
                                {sub.name}
                              </h3>
                              <VerdictPill status={sub.status} />
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700 ring-1 ring-slate-200">
                                {sub.secretPrefix}
                              </span>
                            </div>
                            <p className="mt-1 break-all font-mono text-xs text-slate-600">
                              {sub.targetUrl}
                            </p>
                            <p className="mt-1 text-[11px] font-medium text-slate-500">
                              Created by {sub.createdBy || "—"} · {formatTimestamp(sub.createdAt)}
                              {sub.deletedAt && (
                                <span className="ml-2 font-semibold text-[#991B1B]">
                                  Deleted {formatTimestamp(sub.deletedAt)}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {sub.eventTypes.map((eventType) => (
                            <span
                              key={eventType}
                              className="rounded-full bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8] ring-1 ring-blue-100"
                            >
                              {eventType}
                            </span>
                          ))}
                        </div>

                        {!deleted && canManageWebhooks && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleTogglePause(sub)}
                              className={SOFT_PILL_BTN_CLS}
                            >
                              {paused ? (
                                <>
                                  <Play className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                                  <span>Resume</span>
                                </>
                              ) : (
                                <>
                                  <Pause className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                                  <span>Pause</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                isEditing ? cancelEditSubscription() : startEditSubscription(sub)
                              }
                              className={SOFT_PILL_BTN_CLS}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{isEditing ? "Close Edit" : "Edit"}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRotateSecret(sub)}
                              className={MOSS_PILL_BTN_CLS}
                            >
                              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Rotate Secret</span>
                            </button>

                            {isConfirmingDelete ? (
                              <div className="flex flex-wrap items-center gap-2 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1">
                                <span className="text-[11px] font-bold text-[#991B1B]">
                                  Confirm delete?
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteSubscription(sub.subscriptionId)}
                                  className="cursor-pointer rounded-full bg-[#B91C1C] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#991B1B] disabled:opacity-50"
                                >
                                  {isBusy ? "Deleting..." : "Confirm"}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteSubId(null)}
                                  className="cursor-pointer rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setEditingSubId(null);
                                  setConfirmDeleteSubId(sub.subscriptionId);
                                }}
                                className="signal-transition inline-flex min-h-[40px] w-fit cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-1.5 text-xs font-bold text-[#991B1B] hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        )}

                        {isEditing && !deleted && canManageWebhooks && (
                          <div className="mt-3 space-y-3 rounded-xl border border-blue-200 bg-slate-50/70 p-3.5">
                            <FieldGroup
                              label="Update HTTPS Target URL"
                              htmlFor={`edit-url-${sub.subscriptionId}`}
                              hint="OWASP SSRF guard blocks HTTP, localhost, private CIDRs, and redirects."
                            >
                              <input
                                id={`edit-url-${sub.subscriptionId}`}
                                type="url"
                                className={`${INPUT_CLS} font-mono text-xs`}
                                value={editTargetUrl}
                                onChange={(e) => {
                                  setEditTargetUrl(e.target.value);
                                  if (editValidationError) setEditValidationError(null);
                                }}
                                disabled={isBusy}
                              />
                            </FieldGroup>

                            <div>
                              <div className="mb-1.5 flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-slate-700">
                                  Event Types ({editEventTypes.length})
                                </span>
                                <div className="flex items-center gap-3 text-[11px] font-bold">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditEventTypes([...CANONICAL_WEBHOOK_EVENTS]);
                                      if (editValidationError) setEditValidationError(null);
                                    }}
                                    className="cursor-pointer text-[#1D4ED8] hover:underline"
                                  >
                                    Select All
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setEditEventTypes([])}
                                    className="cursor-pointer text-slate-500 hover:underline"
                                  >
                                    Clear All
                                  </button>
                                </div>
                              </div>
                              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                {editOptions.map((eventType) => {
                                  const checked = editEventTypes.includes(eventType);
                                  return (
                                    <label
                                      key={eventType}
                                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                        checked
                                          ? "border-blue-300 bg-[#EFF6FF] text-[#1E3A8A]"
                                          : "border-slate-200 bg-white text-slate-700"
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={isBusy}
                                        onChange={() => {
                                          setEditEventTypes((prev) => toggleEvent(prev, eventType));
                                          if (editValidationError) setEditValidationError(null);
                                        }}
                                        className="h-3.5 w-3.5 rounded border-slate-300 text-[#1D4ED8]"
                                      />
                                      <span className="truncate font-mono font-semibold">
                                        {eventType}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>

                            {editValidationError && (
                              <p role="alert" className="text-xs font-semibold text-[#991B1B]">
                                {editValidationError}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSaveEdit(sub.subscriptionId)}
                                className={DARK_PILL_BTN_CLS}
                              >
                                <span>{isBusy ? "Saving..." : "Save Changes"}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={cancelEditSubscription}
                                className={SOFT_PILL_BTN_CLS}
                              >
                                <span>Cancel</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </SurfaceCard>
          </>
        }
        secondary={
          <>
            <SurfaceCard
              title="Outbox Controls"
              highlightWord="Outbox"
              titleIcon={<Send className="h-4 w-4" aria-hidden="true" />}
              subtitle="Flush due webhook deliveries from the transactional outbox (batch limit 25)."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => void refreshAll()}
                    disabled={refreshBusy}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshBusy ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canManageWebhooks || dispatching}
                    onClick={() => void handleDispatchNow()}
                    className={DARK_PILL_BTN_CLS}
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{dispatching ? "Dispatching..." : "Dispatch Due Now"}</span>
                  </button>
                </>
              }
            >
              {!canManageWebhooks && (
                <p className="mb-3 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Dispatching requires <strong className="text-slate-700">COMPLIANCE_OFFICER</strong>{" "}
                    or <strong className="text-slate-700">ADMIN</strong>.
                  </span>
                </p>
              )}

              {lastDispatch ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatTile label="Claimed" value={lastDispatch.claimed} />
                  <StatTile label="Delivered" value={lastDispatch.delivered} />
                  <StatTile label="Retried" value={lastDispatch.retried} />
                  <StatTile label="Dead Lettered" value={lastDispatch.deadLettered} />
                </div>
              ) : (
                <SectionEmpty message="Click Dispatch Due Now to process pending webhook outbox events immediately and view claimed, delivered, retried, and dead-lettered counts." />
              )}
            </SurfaceCard>

            <SurfaceCard
              title="Dead-Letter Queue (DLQ)"
              highlightWord="DLQ"
              titleIcon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
              subtitle="Failed deliveries that exhausted retry attempts. Replay re-queues a delivery."
              actions={
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ring-1 ${
                    dlqItems.length > 0
                      ? "bg-[#FEF2F2] text-[#991B1B] ring-[#FECACA]"
                      : "bg-[#ECFDF5] text-[#065F46] ring-[#A7F3D0]"
                  }`}
                >
                  {dlqItems.length} {dlqItems.length === 1 ? "item" : "items"}
                </span>
              }
            >
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[200px] flex-1">
                  <FieldGroup label="Filter by Subscription" htmlFor="dlq-subscription-filter">
                    <select
                      id="dlq-subscription-filter"
                      className={INPUT_CLS}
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
                  </FieldGroup>
                </div>
                {!canReplayDlq && (
                  <p className="flex items-center gap-1.5 pb-2 text-[11px] font-medium text-slate-500">
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Replay requires COMPLIANCE_OFFICER, APPROVER, or ADMIN.</span>
                  </p>
                )}
              </div>

              {loadingDlq && dlqItems.length === 0 ? (
                <TableSkeleton rows={2} />
              ) : dlqItems.length === 0 ? (
                <SectionEmpty message="Dead-letter queue is clear. No exhausted webhook deliveries found." />
              ) : (
                <div className="space-y-3">
                  {dlqItems.map((item) => {
                    const isReplaying = replayingDeliveryId === item.deliveryId;
                    return (
                      <div
                        key={item.deliveryId}
                        className="rounded-xl border border-[#FECACA] bg-[#FEF2F2]/40 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-slate-900">
                                {item.eventType}
                              </span>
                              <VerdictPill status={item.status} />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-slate-600">
                              Subscription:{" "}
                              <strong className="font-semibold text-slate-800">
                                {resolveSubscriptionLabel(item.subscriptionId)}
                              </strong>{" "}
                              · Attempts:{" "}
                              <span className="font-mono font-bold">
                                {item.attempts}/{item.maxAttempts}
                              </span>{" "}
                              · HTTP:{" "}
                              <span className="font-mono font-bold">
                                {item.lastHttpStatus ?? "—"}
                              </span>
                            </p>
                            <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                              Dead-lettered: {formatTimestamp(item.deadLetteredAt)}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={!canReplayDlq || isReplaying}
                            onClick={() => void handleReplayDlq(item.deliveryId)}
                            className={MOSS_PILL_BTN_CLS}
                          >
                            <RotateCcw
                              className={`h-3.5 w-3.5 ${isReplaying ? "animate-spin" : ""}`}
                              aria-hidden="true"
                            />
                            <span>{isReplaying ? "Replaying..." : "Replay Delivery"}</span>
                          </button>
                        </div>

                        {item.lastError && (
                          <p className="mt-2 rounded-lg border border-[#FECACA] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#991B1B] break-words">
                            {item.lastError}
                          </p>
                        )}

                        <div className="mt-2.5">
                          <TraceDisclosure
                            label="Zero-PII JCS payload"
                            badge={`event ${item.eventId.slice(0, 8)}`}
                            badgeTone="fail"
                          >
                            <pre className="max-h-52 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                              {formatJcsPayload(item.payloadJcsJson)}
                            </pre>
                          </TraceDisclosure>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SurfaceCard>

            <SurfaceCard
              title="Recent Deliveries Log"
              highlightWord="Deliveries"
              titleIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
              subtitle="Inspect outbound webhook delivery attempts and canonical JCS payloads."
            >
              <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup label="Status" htmlFor="delivery-status-filter">
                  <select
                    id="delivery-status-filter"
                    className={INPUT_CLS}
                    value={deliveryStatusFilter}
                    onChange={(e) => setDeliveryStatusFilter(e.target.value)}
                  >
                    {DELIVERY_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value || "ALL"} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </FieldGroup>

                <FieldGroup label="Subscription" htmlFor="delivery-subscription-filter">
                  <select
                    id="delivery-subscription-filter"
                    className={INPUT_CLS}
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
                </FieldGroup>
              </div>

              {loadingDeliveries && deliveries.length === 0 ? (
                <TableSkeleton rows={3} />
              ) : deliveries.length === 0 ? (
                <SectionEmpty message="No webhook deliveries match the active status and subscription filters." />
              ) : (
                <div className="space-y-2.5">
                  {deliveries.map((delivery) => {
                    const statusUpper = delivery.status.trim().toUpperCase();
                    const badgeTone =
                      statusUpper === "DELIVERED"
                        ? "pass"
                        : statusUpper === "DEAD_LETTERED"
                        ? "fail"
                        : "slate";
                    return (
                      <div
                        key={delivery.deliveryId}
                        className="rounded-xl border border-slate-200 bg-white p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-900">
                              {delivery.eventType}
                            </span>
                            <VerdictPill status={delivery.status} />
                          </div>
                          <span className="font-mono text-[11px] font-semibold text-slate-600">
                            {delivery.attempts}/{delivery.maxAttempts} attempts · HTTP{" "}
                            {delivery.lastHttpStatus ?? "—"}
                          </span>
                        </div>

                        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-medium text-slate-500">
                          <span>
                            Sub:{" "}
                            <strong className="text-slate-700">
                              {resolveSubscriptionLabel(delivery.subscriptionId)}
                            </strong>
                          </span>
                          <span>Next attempt: {formatTimestamp(delivery.nextAttemptAt)}</span>
                          <span>Delivered: {formatTimestamp(delivery.deliveredAt)}</span>
                        </div>

                        {delivery.lastError && (
                          <p className="mt-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 font-mono text-[11px] text-[#991B1B] break-words">
                            {delivery.lastError}
                          </p>
                        )}

                        <div className="mt-2.5">
                          <TraceDisclosure
                            label="Zero-PII JCS payload"
                            badge={`event ${delivery.eventId.slice(0, 8)}`}
                            badgeTone={badgeTone}
                          >
                            <pre className="max-h-52 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                              {formatJcsPayload(delivery.payloadJcsJson)}
                            </pre>
                          </TraceDisclosure>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SurfaceCard>
          </>
        }
      />
    </div>
  );
}
