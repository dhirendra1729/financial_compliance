import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  ApiHttpError,
  complianceApi,
  type ConnectionProbeResult,
  type LlmSettingsViewDto,
  type ProviderDialect,
  type SavedApiKeyDto,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  SurfaceCard,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

interface LlmSettingsViewProps {
  settings: LlmSettingsViewDto | null;
  onSettingsChanged: (next: LlmSettingsViewDto) => void;
  onError: (msg: string) => void;
  onRequireKeyModal: (reason: "missing_key" | "consent_required") => void;
}

const DIALECT_PRESETS: Record<
  ProviderDialect,
  { label: string; baseUrl: string; model: string }
> = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-3-5-sonnet-latest",
  },
  gemini: {
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
  },
  openai_compatible: {
    label: "Other OpenAI-Compatible (Groq / OpenRouter / Mistral)",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
  },
};

export function LlmSettingsView({
  settings,
  onSettingsChanged,
  onError,
  onRequireKeyModal,
}: LlmSettingsViewProps) {
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [dialect, setDialect] = useState<ProviderDialect>("openai");
  const [baseUrl, setBaseUrl] = useState(DIALECT_PRESETS.openai.baseUrl);
  const [modelId, setModelId] = useState(DIALECT_PRESETS.openai.model);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [probeBanner, setProbeBanner] = useState<{
    keyId: string;
    result: ConnectionProbeResult;
  } | null>(null);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);

  useEffect(() => {
    if (!settings) {
      complianceApi
        .getLlmSettings()
        .then(onSettingsChanged)
        .catch((err) => onError(err instanceof Error ? err.message : String(err)));
    }
  }, [settings, onSettingsChanged, onError]);

  const resetForm = () => {
    setEditingKeyId(null);
    setLabel("");
    setDialect("openai");
    setBaseUrl(DIALECT_PRESETS.openai.baseUrl);
    setModelId(DIALECT_PRESETS.openai.model);
    setApiKeyInput("");
  };

  const startEdit = (item: SavedApiKeyDto) => {
    setEditingKeyId(item.keyId);
    setLabel(item.label);
    setDialect(item.providerDialect);
    setBaseUrl(item.baseUrl);
    setModelId(item.modelId);
    setApiKeyInput("");
  };

  const handleDialectChange = (next: ProviderDialect) => {
    setDialect(next);
    setBaseUrl(DIALECT_PRESETS[next].baseUrl);
    setModelId(DIALECT_PRESETS[next].model);
  };

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawSecret = apiKeyInput.trim();
    if (!editingKeyId && !rawSecret) {
      onError("Paste an API key before saving.");
      return;
    }
    setApiKeyInput("");
    setBusy(true);
    try {
      const payload = {
        label: label.trim() || `${DIALECT_PRESETS[dialect].label} Key`,
        providerDialect: dialect,
        baseUrl: baseUrl.trim() || null,
        modelId: modelId.trim() || DIALECT_PRESETS[dialect].model,
        apiKey: editingKeyId && !rawSecret ? "__HIDDEN__" : rawSecret,
      };
      if (editingKeyId) {
        await complianceApi.updateLlmKey(editingKeyId, payload);
      } else {
        await complianceApi.createLlmKey(payload);
      }
      const latest = await complianceApi.getLlmSettings();
      onSettingsChanged(latest);
      resetForm();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTestKey = async (keyId: string) => {
    setTestingKeyId(keyId);
    setProbeBanner(null);
    try {
      const result = await complianceApi.testLlmKey(keyId, true);
      setProbeBanner({ keyId, result });
      const latest = await complianceApi.getLlmSettings();
      onSettingsChanged(latest);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleActivateKey = async (keyId: string) => {
    setBusy(true);
    try {
      const next = await complianceApi.setLlmMode({
        mode: "BYOK_API",
        activeKeyId: keyId,
      });
      onSettingsChanged(next);
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === "RETENTION_ACK_REQUIRED") {
        onRequireKeyModal("consent_required");
      } else if (err instanceof ApiHttpError && err.code === "MISSING_ACTIVE_API_KEY") {
        onRequireKeyModal("missing_key");
      } else {
        onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchLocal = async () => {
    setBusy(true);
    try {
      const next = await complianceApi.setLlmMode({ mode: "LOCAL_OLLAMA" });
      onSettingsChanged(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    setBusy(true);
    try {
      const next = await complianceApi.deleteLlmKey(keyId);
      if (editingKeyId === keyId) resetForm();
      onSettingsChanged(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    setBusy(true);
    try {
      const next = await complianceApi.revokeAllLlmKeys();
      resetForm();
      setConfirmRevokeAll(false);
      onSettingsChanged(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const isByok = settings?.activeMode === "BYOK_API";

  return (
    <WorkspaceSplit
      ratio="5/7"
      primary={
        <SurfaceCard
          title="AI Engine"
          highlightWord="AI"
          titleIcon={<KeyRound className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
          subtitle="Choose between running offline locally or using your own AI API key."
          bodyClassName="space-y-4 p-5"
        >
          <div className="ft-well rounded-xl p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Current Mode
              </span>
              <VerdictPill status={isByok ? "BYOK_API" : "VERIFIED"} />
            </div>
            <p className="mt-2 flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Cpu className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
              <span>
                {isByok
                  ? `API Key (${
                      settings?.keys.find((k) => k.keyId === settings.activeKeyId)
                        ?.providerDialect ?? "Saved Key"
                    })`
                  : `Local AI (${settings?.defaultLocalModel ?? "qwen2.5:7b"})`}
              </span>
            </p>
            <p className="mt-1 text-xs font-medium leading-relaxed text-slate-600">
              {isByok
                ? "Document checks, policy chat, and plain-English testing use your saved API key."
                : "Offline mode: every AI call stays strictly on your own machine."}
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy || !isByok}
                onClick={() => void handleSwitchLocal()}
                className={MOSS_PILL_BTN_CLS}
              >
                Use Local AI
              </button>
              <button
                type="button"
                disabled={busy || isByok}
                onClick={() => {
                  const firstKey = settings?.activeKeyId ?? settings?.keys[0]?.keyId;
                  if (!firstKey) {
                    onRequireKeyModal("missing_key");
                  } else {
                    void handleActivateKey(firstKey);
                  }
                }}
                className={DARK_PILL_BTN_CLS}
              >
                Use API Key
              </button>
            </div>
          </div>

          <TraceDisclosure label="How your keys stay safe">
            <p className="text-xs font-medium leading-relaxed text-slate-600">
              API keys are encrypted before saving. Once saved, only a short masked preview (like{" "}
              <code className="font-mono font-bold text-slate-900">sk-pro...1234</code>) is shown,
              and only secure HTTPS endpoints are allowed.
            </p>
          </TraceDisclosure>

          {settings && settings.keys.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-[#FFFBEB] p-4">
              {!confirmRevokeAll ? (
                <button
                  type="button"
                  onClick={() => setConfirmRevokeAll(true)}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-4 py-1.5 text-xs font-bold text-[#991B1B] hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete All Saved Keys</span>
                </button>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs font-bold text-slate-900">
                    Delete all {settings.keys.length} saved API keys and switch back to Local AI?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRevokeAll()}
                      className="inline-flex min-h-[40px] cursor-pointer items-center rounded-full bg-[#DC2626] px-4 py-1.5 text-xs font-bold text-white hover:bg-red-700"
                    >
                      Confirm Delete All
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeAll(false)}
                      className={SOFT_PILL_BTN_CLS}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </SurfaceCard>
      }
      secondary={
        <SurfaceCard
          title={editingKeyId ? "Edit API Key" : "Add API Key"}
          highlightWord="API Key"
          titleIcon={<Plus className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
          actions={
            editingKeyId ? (
              <button type="button" onClick={resetForm} className={SOFT_PILL_BTN_CLS}>
                Cancel Edit
              </button>
            ) : undefined
          }
        >
          <form onSubmit={(e) => void handleSaveKey(e)} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FieldGroup label="Provider" htmlFor="key-provider">
                <select
                  id="key-provider"
                  value={dialect}
                  onChange={(e) => handleDialectChange(e.target.value as ProviderDialect)}
                  className={`${INPUT_CLS} min-h-[42px]`}
                >
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic (Claude)</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openai_compatible">
                    Other OpenAI-Compatible (Groq / OpenRouter / Mistral)
                  </option>
                </select>
              </FieldGroup>
              <FieldGroup label="Nickname" htmlFor="key-label">
                <input
                  id="key-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Work Gemini Key"
                  className={`${INPUT_CLS} min-h-[42px]`}
                />
              </FieldGroup>
            </div>

            <FieldGroup
              label={editingKeyId ? "New API Key (leave empty to keep current)" : "API Key"}
              htmlFor="key-secret"
            >
              <input
                id="key-secret"
                type="password"
                autoComplete="off"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={editingKeyId ? "Keep existing key" : "Paste your secret key"}
                className={`${INPUT_CLS} min-h-[42px] font-mono text-xs`}
              />
            </FieldGroup>

            <TraceDisclosure
              label="Model & server address (optional)"
              defaultOpen={dialect === "openai_compatible"}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup label="Model Name" htmlFor="key-model">
                  <input
                    id="key-model"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    className={`${INPUT_CLS} min-h-[42px] font-mono text-xs`}
                  />
                </FieldGroup>
                <FieldGroup label="Server URL (HTTPS)" htmlFor="key-url">
                  <input
                    id="key-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    readOnly={dialect !== "openai_compatible"}
                    className={`${INPUT_CLS} min-h-[42px] font-mono text-xs ${
                      dialect !== "openai_compatible" ? "opacity-75" : ""
                    }`}
                  />
                </FieldGroup>
              </div>
            </TraceDisclosure>

            <div className="flex justify-end pt-1">
              <button type="submit" disabled={busy} className={DARK_PILL_BTN_CLS}>
                {busy ? "Saving…" : editingKeyId ? "Save Changes" : "Save API Key"}
              </button>
            </div>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                Saved API Keys ({settings?.keys.length ?? 0})
              </h4>
              <button
                type="button"
                onClick={() =>
                  complianceApi
                    .getLlmSettings()
                    .then(onSettingsChanged)
                    .catch((err) => onError(err instanceof Error ? err.message : String(err)))
                }
                className={SOFT_PILL_BTN_CLS}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {probeBanner && (
              <div
                role="status"
                className={`wb-item-enter mt-3 rounded-xl border p-3.5 text-xs ${
                  probeBanner.result.ok
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                    : "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  {probeBanner.result.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    Probe {probeBanner.result.status}: {probeBanner.result.message}
                  </span>
                </div>
                {probeBanner.result.availableModels.length > 0 && (
                  <p className="mt-1 font-mono text-[11px] font-semibold">
                    Available models: {probeBanner.result.availableModels.slice(0, 5).join(", ")}
                  </p>
                )}
              </div>
            )}

            {!settings || settings.keys.length === 0 ? (
              <div className="mt-3">
                <SectionEmpty message="No API keys saved yet." />
              </div>
            ) : (
              <ul className="mt-3 space-y-3">
                {settings.keys.map((k) => {
                  const isSelected =
                    settings.activeMode === "BYOK_API" && settings.activeKeyId === k.keyId;
                  return (
                    <li
                      key={k.keyId}
                      className={`wb-item-enter rounded-xl border p-4 ${
                        isSelected
                          ? "border-[#1D4ED8] bg-[#EFF6FF]/55"
                          : "border-slate-200 bg-slate-50/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">{k.label}</span>
                            {isSelected && <VerdictPill status="ACTIVE" />}
                            <VerdictPill status={k.lastProbeStatus || "UNVERIFIED"} />
                          </div>
                          <p className="mt-1.5 text-xs font-medium text-slate-600">
                            {k.providerDialect} · <span className="font-mono">{k.modelId}</span> ·{" "}
                            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono font-bold text-slate-900">
                              {k.keyHint}
                            </span>
                          </p>
                          {k.lastProbeError && (
                            <p className="mt-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-bold text-[#991B1B]">
                              Connection issue: {k.lastProbeError}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={testingKeyId === k.keyId || busy}
                            onClick={() => void handleTestKey(k.keyId)}
                            className={SOFT_PILL_BTN_CLS}
                          >
                            {testingKeyId === k.keyId ? "Testing…" : "Test Key"}
                          </button>
                          <button
                            type="button"
                            disabled={busy || isSelected}
                            onClick={() => void handleActivateKey(k.keyId)}
                            className={DARK_PILL_BTN_CLS}
                          >
                            {isSelected ? "In Use" : "Use Key"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => startEdit(k)}
                            className={SOFT_PILL_BTN_CLS}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteKey(k.keyId)}
                            aria-label={`Remove key ${k.label}`}
                            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-1.5 text-xs font-bold text-[#991B1B] hover:bg-red-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </SurfaceCard>
      }
    />
  );
}
