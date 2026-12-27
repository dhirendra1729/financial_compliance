import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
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
  BTN_ACCENT_SOFT,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  FieldGroup,
  INPUT_CLS,
  SELECT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  TraceDisclosure,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [dialect, setDialect] = useState<ProviderDialect>("openai");
  const [baseUrl, setBaseUrl] = useState(DIALECT_PRESETS.openai.baseUrl);
  const [modelId, setModelId] = useState(DIALECT_PRESETS.openai.model);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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

  const openAddDrawer = () => {
    resetForm();
    setDrawerOpen(true);
  };

  const startEdit = (item: SavedApiKeyDto) => {
    setEditingKeyId(item.keyId);
    setLabel(item.label);
    setDialect(item.providerDialect);
    setBaseUrl(item.baseUrl);
    setModelId(item.modelId);
    setApiKeyInput("");
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    resetForm();
  };

  const handleDialectChange = (next: ProviderDialect) => {
    setDialect(next);
    setBaseUrl(DIALECT_PRESETS[next].baseUrl);
    setModelId(DIALECT_PRESETS[next].model);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const latest = await complianceApi.getLlmSettings();
      onSettingsChanged(latest);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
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
      closeDrawer();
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

  const handleSwitchByok = () => {
    const firstKey = settings?.activeKeyId ?? settings?.keys[0]?.keyId;
    if (!firstKey) {
      onRequireKeyModal("missing_key");
    } else {
      void handleActivateKey(firstKey);
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    setBusy(true);
    try {
      const next = await complianceApi.deleteLlmKey(keyId);
      if (editingKeyId === keyId) closeDrawer();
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
      closeDrawer();
      setConfirmRevokeAll(false);
      onSettingsChanged(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const isByok = settings?.activeMode === "BYOK_API";
  const keys = settings?.keys ?? [];
  const activeKey = keys.find((k) => k.keyId === settings?.activeKeyId);

  return (
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0"
          left={
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="Active AI runtime mode"
                className="inline-flex items-center rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-0.5"
              >
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={!isByok}
                  onClick={() => void handleSwitchLocal()}
                  className={`signal-transition h-7 cursor-pointer rounded px-2.5 text-xs font-semibold ${
                    !isByok
                      ? "bg-[var(--wb-accent)] text-white"
                      : "text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
                  }`}
                >
                  Local Ollama
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={isByok}
                  onClick={handleSwitchByok}
                  className={`signal-transition h-7 cursor-pointer rounded px-2.5 text-xs font-semibold ${
                    isByok
                      ? "bg-[var(--wb-accent)] text-white"
                      : "text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
                  }`}
                >
                  BYOK API Key
                </button>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 py-1 text-[11px] text-[var(--wb-ink-2)]">
                <ShieldCheck
                  className={`h-3.5 w-3.5 ${
                    settings?.consentAccepted
                      ? "text-[var(--wb-pass-ink)]"
                      : "text-[var(--wb-warn-ink)]"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  External AI Consent:{" "}
                  <strong className="font-semibold text-[var(--wb-ink)]">
                    {settings?.consentAccepted ? "Accepted" : "Required for BYOK"}
                  </strong>
                </span>
              </span>
            </div>
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={openAddDrawer} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add API Key</span>
              </button>
              {keys.length > 0 && !confirmRevokeAll && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRevokeAll(true)}
                  className={BTN_DANGER}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Revoke All Keys</span>
                </button>
              )}
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
                className={BTN_SECONDARY}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          }
        />
      </div>

      {confirmRevokeAll && keys.length > 0 && (
        <div
          role="alert"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-4 py-3 text-xs text-[var(--wb-fail-ink)]"
        >
          <p className="font-semibold">
            Revoke all {keys.length} saved API {keys.length === 1 ? "key" : "keys"} and switch back
            to offline Local Ollama?
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRevokeAll()}
              className={BTN_DANGER}
            >
              Confirm Revoke All
            </button>
            <button
              type="button"
              onClick={() => setConfirmRevokeAll(false)}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-4 py-2.5 text-xs text-[var(--wb-ink-2)]">
        <div className="flex min-w-0 items-start gap-2.5">
          {isByok ? (
            <KeyRound
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-accent-hover)]"
              aria-hidden="true"
            />
          ) : (
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-pass-ink)]"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 leading-relaxed">
            <span className="font-semibold text-[var(--wb-ink)]">
              {isByok
                ? `Active BYOK Engine: ${
                    activeKey
                      ? `${activeKey.label} (${activeKey.providerDialect} · ${activeKey.modelId})`
                      : "Saved API Key"
                  }`
                : `Air-Gapped Local AI Active (${settings?.defaultLocalModel ?? "qwen2.5:7b"})`}
            </span>
            <span className="ml-2">
              {isByok
                ? "Keys are encrypted at rest with masked hints only; only HTTPS endpoints pass SSRF checks."
                : "Offline mode: document parsing, rule compilation, and policy chat stay strictly on your local host."}
            </span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--wb-ink-2)]">
          <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
          <VerdictPill status={isByok ? "BYOK_API" : "LOCAL_OLLAMA"} />
        </span>
      </div>

      <WorkbenchPane
        title="Saved API Keys"
        count={keys.length}
        subtitle="Encrypted BYOK provider credentials. Raw secrets are never returned after saving."
        icon={<KeyRound className="h-4 w-4 text-[var(--wb-accent-hover)]" aria-hidden="true" />}
        bodyClassName="space-y-3 p-4"
      >
        {probeBanner && (
          <div
            role="status"
            className={`wb-item-enter rounded-md border p-3 text-xs ${
              probeBanner.result.ok
                ? "border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] text-[var(--wb-pass-ink)]"
                : "border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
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
              <p className="mt-1 font-mono text-[11px]">
                Available models: {probeBanner.result.availableModels.slice(0, 5).join(", ")}
              </p>
            )}
          </div>
        )}

        {keys.length === 0 ? (
          <SectionEmpty
            message="No API keys saved yet. Add a provider key to run cloud models or stay on air-gapped Local Ollama."
            actionLabel="Add API Key"
            onAction={openAddDrawer}
          />
        ) : (
          <div className="ft-table-wrap scroll-thin">
            <table className="ft-table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Provider &amp; Model</th>
                  <th>Masked Key</th>
                  <th>Probe Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const isSelected = isByok && settings?.activeKeyId === k.keyId;
                  return (
                    <tr
                      key={k.keyId}
                      className={isSelected ? "bg-[var(--wb-accent-soft)]/50" : undefined}
                    >
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[var(--wb-ink)]">{k.label}</span>
                          {isSelected && <VerdictPill status="ACTIVE" />}
                        </div>
                        {k.lastProbeError && (
                          <p className="mt-1 rounded border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--wb-fail-ink)]">
                            Connection issue: {k.lastProbeError}
                          </p>
                        )}
                      </td>
                      <td>
                        <span className="block font-mono text-xs font-medium text-[var(--wb-ink)]">
                          {k.modelId}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                          {k.providerDialect} · {k.baseUrl}
                        </span>
                      </td>
                      <td>
                        <span className="inline-block rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)]">
                          {k.keyHint}
                        </span>
                      </td>
                      <td>
                        <VerdictPill status={k.lastProbeStatus || "UNVERIFIED"} />
                      </td>
                      <td className="text-right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={testingKeyId === k.keyId || busy}
                            onClick={() => void handleTestKey(k.keyId)}
                            className={BTN_SECONDARY}
                          >
                            {testingKeyId === k.keyId ? "Testing…" : "Test Key"}
                          </button>
                          <button
                            type="button"
                            disabled={busy || isSelected}
                            onClick={() => void handleActivateKey(k.keyId)}
                            className={isSelected ? BTN_ACCENT_SOFT : BTN_PRIMARY}
                          >
                            {isSelected ? "Active" : "Set Active"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => startEdit(k)}
                            className={BTN_SECONDARY}
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteKey(k.keyId)}
                            aria-label={`Delete key ${k.label}`}
                            className={BTN_DANGER}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </WorkbenchPane>

      <SlideOverDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        title={editingKeyId ? "Edit API Key" : "Add API Key"}
        subtitle="Credentials are envelope-encrypted server-side; only masked previews remain visible."
        footer={
          <>
            <button type="button" onClick={closeDrawer} className={BTN_SECONDARY}>
              Cancel
            </button>
            <button
              type="submit"
              form="llm-key-form"
              disabled={busy}
              className={BTN_PRIMARY}
            >
              {busy ? "Saving…" : editingKeyId ? "Save Changes" : "Save API Key"}
            </button>
          </>
        }
      >
        <form id="llm-key-form" onSubmit={(e) => void handleSaveKey(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FieldGroup label="Provider" htmlFor="key-provider">
              <select
                id="key-provider"
                value={dialect}
                onChange={(e) => handleDialectChange(e.target.value as ProviderDialect)}
                className={SELECT_CLS}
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
                placeholder="e.g. Work OpenAI Key"
                className={INPUT_CLS}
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
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>

          <TraceDisclosure
            label="Model & server address (optional)"
            defaultOpen={dialect === "openai_compatible" || editingKeyId !== null}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FieldGroup label="Model Name" htmlFor="key-model">
                <input
                  id="key-model"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </FieldGroup>
              <FieldGroup label="Server URL (HTTPS)" htmlFor="key-url">
                <input
                  id="key-url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  readOnly={dialect !== "openai_compatible"}
                  className={`${INPUT_CLS} font-mono text-xs ${
                    dialect !== "openai_compatible" ? "opacity-75" : ""
                  }`}
                />
              </FieldGroup>
            </div>
          </TraceDisclosure>
        </form>
      </SlideOverDrawer>
    </div>
  );
}
