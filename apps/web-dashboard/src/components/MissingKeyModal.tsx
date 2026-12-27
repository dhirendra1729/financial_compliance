import { useEffect, useRef, useState } from "react";
import { AlertTriangle, KeyRound, ShieldAlert, X } from "lucide-react";
import {
  complianceApi,
  type LlmSettingsViewDto,
  type ProviderDialect,
} from "../lib/api";
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLS, SELECT_CLS } from "./ui";

interface MissingKeyModalProps {
  open: boolean;
  reason: "missing_key" | "consent_required";
  settings: LlmSettingsViewDto | null;
  onClose: () => void;
  onActivated: (nextSettings: LlmSettingsViewDto) => void;
  onOpenFullSettings: () => void;
}

const DIALECT_DEFAULTS: Record<
  ProviderDialect,
  { baseUrl: string; model: string; placeholder: string }
> = {
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    placeholder: "sk-proj-...",
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    model: "claude-3-5-sonnet-latest",
    placeholder: "sk-ant-...",
  },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    placeholder: "AIza...",
  },
  openai_compatible: {
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    placeholder: "gsk_... or sk-or-...",
  },
};

export function MissingKeyModal({
  open,
  reason,
  settings,
  onClose,
  onActivated,
  onOpenFullSettings,
}: MissingKeyModalProps) {
  const [dialect, setDialect] = useState<ProviderDialect>("openai");
  const [label, setLabel] = useState("Primary External Key");
  const [baseUrl, setBaseUrl] = useState(DIALECT_DEFAULTS.openai.baseUrl);
  const [modelId, setModelId] = useState(DIALECT_DEFAULTS.openai.model);
  const [apiKey, setApiKey] = useState("");
  const [consentChecked, setConsentChecked] = useState(Boolean(settings?.consentAccepted));
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialConsentRef = useRef(Boolean(settings?.consentAccepted));
  initialConsentRef.current = Boolean(settings?.consentAccepted);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConsentChecked(initialConsentRef.current);
    setLocalError(null);

    const panel = dialogPanelRef.current;
    if (panel) {
      const firstInput = panel.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), button:not([disabled])'
      );
      (firstInput ?? panel).focus({ preventScroll: true });
    }

    const focusableSelector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && dialogPanelRef.current) {
        const focusables = Array.from(
          dialogPanelRef.current.querySelectorAll<HTMLElement>(focusableSelector)
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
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

  const handleDialectChange = (next: ProviderDialect) => {
    setDialect(next);
    setBaseUrl(DIALECT_DEFAULTS[next].baseUrl);
    setModelId(DIALECT_DEFAULTS[next].model);
  };

  const handleConsentActivate = async () => {
    if (!consentChecked) {
      setLocalError("Acknowledge external data transmission before enabling API Key mode.");
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      const updated = await complianceApi.setLlmMode({
        mode: "BYOK_API",
        activeKeyId: settings?.activeKeyId ?? settings?.keys[0]?.keyId ?? null,
        ackExternalRetention: true,
      });
      onActivated(updated);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      setLocalError("Enter an API key to save to the encrypted vault.");
      return;
    }
    if (!consentChecked) {
      setLocalError("Acknowledge external API transmission before switching away from Local LLM.");
      return;
    }
    const rawSecret = apiKey.trim();
    setApiKey("");
    setBusy(true);
    setLocalError(null);
    try {
      const created = await complianceApi.createLlmKey({
        label: label.trim() || `${dialect.toUpperCase()} Key`,
        providerDialect: dialect,
        baseUrl: baseUrl.trim() || null,
        modelId: modelId.trim() || DIALECT_DEFAULTS[dialect].model,
        apiKey: rawSecret,
      });
      const updated = await complianceApi.setLlmMode({
        mode: "BYOK_API",
        activeKeyId: created.keyId,
        ackExternalRetention: true,
      });
      onActivated(updated);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="byok-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogPanelRef}
        tabIndex={-1}
        className="w-full max-w-[540px] overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-ink)] shadow-2xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] text-[var(--wb-accent-hover)]">
              {reason === "missing_key" ? (
                <KeyRound className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              )}
            </span>
            <div>
              <h2 id="byok-modal-title" className="text-sm font-semibold text-[var(--wb-ink)]">
                {reason === "missing_key"
                  ? "Add an API Key to Enable Cloud Mode"
                  : "Confirm External API Data Disclosure"}
              </h2>
              <p className="text-[11px] text-[var(--wb-ink-2)]">
                Your key is encrypted before storage. Switch back to Local AI anytime.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close API key modal"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-ink-2)] hover:bg-[var(--wb-bg)] hover:text-[var(--wb-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5">
          <div className="rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-xs leading-relaxed text-[var(--wb-warn-ink)]">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                In <strong>API Key</strong> mode, document reading, rule checks, and chat requests
                use your chosen provider. Switch back to <strong>Local LLM</strong> anytime with one
                click.
              </span>
            </div>
          </div>

          {localError && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-semibold text-[var(--wb-fail-ink)]"
            >
              {localError}
            </div>
          )}

          {reason === "consent_required" ? (
            <div className="mt-4 space-y-4">
              <label className="ft-well flex cursor-pointer items-start gap-2.5 rounded-md p-3 text-xs text-[var(--wb-ink)]">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span>
                  I agree that switching from Local AI to an API key sends prompts and uploaded
                  excerpts to that provider under its own data policy.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onOpenFullSettings}
                  className={BTN_SECONDARY}
                >
                  Manage Keys in Settings
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConsentActivate()}
                  className={BTN_PRIMARY}
                >
                  {busy ? "Activating…" : "Acknowledge & Enable API Key"}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleCreateAndActivate(e)} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="byok-provider"
                    className="mb-1 block text-xs font-medium text-[var(--wb-ink-2)]"
                  >
                    Provider
                  </label>
                  <select
                    id="byok-provider"
                    value={dialect}
                    onChange={(e) => handleDialectChange(e.target.value as ProviderDialect)}
                    className={SELECT_CLS}
                  >
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic (Claude)</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="openai_compatible">
                      OpenAI-Compatible (Groq / OpenRouter / Custom)
                    </option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="byok-label"
                    className="mb-1 block text-xs font-medium text-[var(--wb-ink-2)]"
                  >
                    Nickname
                  </label>
                  <input
                    id="byok-label"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    className={INPUT_CLS}
                    placeholder="Production Key"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="byok-model"
                    className="mb-1 block text-xs font-medium text-[var(--wb-ink-2)]"
                  >
                    Model ID
                  </label>
                  <input
                    id="byok-model"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="byok-base-url"
                    className="mb-1 block text-xs font-medium text-[var(--wb-ink-2)]"
                  >
                    Endpoint URL (HTTPS only)
                  </label>
                  <input
                    id="byok-base-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    readOnly={dialect !== "openai_compatible"}
                    className={`${INPUT_CLS} font-mono text-xs ${
                      dialect !== "openai_compatible" ? "opacity-75" : ""
                    }`}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="byok-api-key"
                  className="mb-1 block text-xs font-medium text-[var(--wb-ink-2)]"
                >
                  API Key
                </label>
                <input
                  id="byok-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={DIALECT_DEFAULTS[dialect].placeholder}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>

              <label className="ft-well flex cursor-pointer items-start gap-2.5 rounded-md p-3 text-xs text-[var(--wb-ink)]">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span>
                  I acknowledge that prompts and documents sent in API Key mode leave my machine.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFullSettings();
                  }}
                  className={BTN_SECONDARY}
                >
                  Open Full Settings
                </button>
                <button type="submit" disabled={busy} className={BTN_PRIMARY}>
                  {busy ? "Encrypting & Activating…" : "Save Key & Switch to API"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
