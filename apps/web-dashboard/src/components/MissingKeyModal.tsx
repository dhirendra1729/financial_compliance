import { useEffect, useState } from "react";
import { AlertTriangle, KeyRound, ShieldAlert, X } from "lucide-react";
import {
  complianceApi,
  type LlmSettingsViewDto,
  type ProviderDialect,
} from "../lib/api";
import { DARK_PILL_BTN_CLS, INPUT_CLS, SOFT_PILL_BTN_CLS } from "./ui";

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

  useEffect(() => {
    if (!open) return;
    setConsentChecked(Boolean(settings?.consentAccepted));
    setLocalError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, settings?.consentAccepted, onClose]);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="byok-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[540px] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-[#F8FAFC] px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-blue-200">
              {reason === "missing_key" ? (
                <KeyRound className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div>
              <h2 id="byok-modal-title" className="ft-display text-base font-extrabold text-slate-900">
                {reason === "missing_key"
                  ? "Add an API Key to Enable Cloud Mode"
                  : "Confirm External API Data Disclosure"}
              </h2>
              <p className="text-xs font-medium text-slate-600">
                Your key is encrypted before storage. Switch back to Local AI anytime.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close API key modal"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 sm:p-6">
          <div className="rounded-xl border border-amber-200 bg-[#FFFBEB] p-3.5 text-xs font-medium leading-relaxed text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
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
              className="mt-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-bold text-[#991B1B]"
            >
              {localError}
            </div>
          )}

          {reason === "consent_required" ? (
            <div className="mt-4 space-y-4">
              <label className="ft-well flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl p-3 text-xs font-medium text-slate-800">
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

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onOpenFullSettings}
                  className={SOFT_PILL_BTN_CLS}
                >
                  Manage Keys in Settings
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConsentActivate()}
                  className={DARK_PILL_BTN_CLS}
                >
                  {busy ? "Activating…" : "Acknowledge & Enable API Key"}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleCreateAndActivate(e)} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Provider
                  </label>
                  <select
                    value={dialect}
                    onChange={(e) => handleDialectChange(e.target.value as ProviderDialect)}
                    className={`${INPUT_CLS} min-h-[44px]`}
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
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Nickname
                  </label>
                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    className={`${INPUT_CLS} min-h-[44px]`}
                    placeholder="Production Key"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Model ID</label>
                  <input
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    className={`${INPUT_CLS} min-h-[44px] font-mono text-xs`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Endpoint URL (HTTPS only)
                  </label>
                  <input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    readOnly={dialect !== "openai_compatible"}
                    className={`${INPUT_CLS} min-h-[44px] font-mono text-xs ${
                      dialect !== "openai_compatible" ? "opacity-75" : ""
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">API Key</label>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={DIALECT_DEFAULTS[dialect].placeholder}
                  className={`${INPUT_CLS} min-h-[44px] font-mono text-xs`}
                />
              </div>

              <label className="ft-well flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl p-3 text-xs font-medium text-slate-800">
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

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFullSettings();
                  }}
                  className={SOFT_PILL_BTN_CLS}
                >
                  Open Full Settings
                </button>
                <button type="submit" disabled={busy} className={DARK_PILL_BTN_CLS}>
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
