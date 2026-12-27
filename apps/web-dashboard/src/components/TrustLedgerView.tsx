import { useEffect, useState } from "react";
import {
  Anchor,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  complianceApi,
  type ChainSummary,
  type ChainVerificationResult,
  type DecryptedIdentity,
  type TesseraCheckpoint,
  type TesseraInclusionProof,
} from "../lib/api";
import {
  BTN_ACCENT_SOFT,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  FieldGroup,
  INPUT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  SplitPaneLayout,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
  initialChainId?: string | null;
  onClearInitialChain?: () => void;
}

interface ChainEventRow {
  seq: number;
  eventId: string;
  eventType: string;
  verdict: string;
  entryHash: string;
  occurredAt: string;
}

function formatPiiJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw) as unknown, null, 2);
  } catch {
    return raw;
  }
}

export function TrustLedgerView({
  onError,
  onDataChanged,
  initialChainId = null,
  onClearInitialChain,
}: Props) {
  const [chains, setChains] = useState<ChainSummary[]>([]);
  const [selectedVerify, setSelectedVerify] = useState<ChainVerificationResult | null>(null);
  const [chainEvents, setChainEvents] = useState<ChainEventRow[]>([]);
  const [checkpoint, setCheckpoint] = useState<TesseraCheckpoint | null>(null);
  const [proof, setProof] = useState<TesseraInclusionProof | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    chainId: string;
    filename: string;
    eventCount: number;
  } | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const [vaultDrawerOpen, setVaultDrawerOpen] = useState(false);
  const [companyId, setCompanyId] = useState("VAULT_DEMO_CO");
  const [customerId, setCustomerId] = useState("CUST-901");
  const [pan, setPan] = useState("ABCDE1234F");
  const [retentionUntil, setRetentionUntil] = useState("2025-01-01");
  const [vaulting, setVaulting] = useState(false);

  const [vaultToken, setVaultToken] = useState("");
  const [vaultStatus, setVaultStatus] = useState("");
  const [revealedPii, setRevealedPii] = useState<DecryptedIdentity | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [exportingChainId, setExportingChainId] = useState<string | null>(null);
  const [anchoringChainId, setAnchoringChainId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      setChains(await complianceApi.listAuditChains());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (!initialChainId) return;
    void inspectChain(initialChainId);
    onClearInitialChain?.();
  }, [initialChainId, onClearInitialChain]);

  async function inspectChain(chainId: string) {
    try {
      const [ver, evs] = await Promise.all([
        complianceApi.verifyAuditChain(chainId),
        complianceApi.listChainEvents(chainId),
      ]);
      setSelectedVerify(ver);
      setChainEvents(evs);
    } catch (e) {
      onError((e as Error).message);
    }
  }

  async function handleExportBundle(chainId: string) {
    setExportingChainId(chainId);
    setCopiedCli(false);
    try {
      const { bundle, filename } = await complianceApi.downloadKfsProofBundle(chainId);
      setExportNotice({
        chainId,
        filename,
        eventCount: bundle.events?.length ?? 0,
      });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setExportingChainId(null);
    }
  }

  async function handleCopyCli(snippet: string) {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedCli(true);
    } catch {
      setCopiedCli(false);
    }
  }

  async function anchorToTessera(chainId: string) {
    setAnchoringChainId(chainId);
    try {
      const anchored = await complianceApi.anchorChainToTessera(chainId);
      setCheckpoint(await complianceApi.getTesseraCheckpoint());
      if (anchored.length > 0) {
        setProof(await complianceApi.verifyTesseraProof(anchored[0].eventId));
      }
      onDataChanged?.();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setAnchoringChainId(null);
    }
  }

  async function handleVault(e: React.FormEvent) {
    e.preventDefault();
    setVaulting(true);
    try {
      const res = await complianceApi.vaultIdentity({
        companyId,
        rawCustomerId: customerId,
        rawPiiJson: JSON.stringify({ customerId, pan }),
        legalRetentionUntil: retentionUntil,
        provenanceFields: { pan },
      });
      setVaultToken(res.customerPseudonymToken);
      setRevealedPii(null);
      setVaultStatus(
        `Saved privacy token ${res.customerPseudonymToken} (keep until ${res.legalRetentionUntil})`
      );
      setVaultDrawerOpen(false);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setVaulting(false);
    }
  }

  async function handleRevealPii() {
    const trimmed = vaultToken.trim();
    if (!trimmed) return;
    setRevealing(true);
    try {
      const identity = await complianceApi.resolveVaultToken(trimmed);
      setRevealedPii(identity);
      setVaultStatus(`Audited PII reveal completed for token ${identity.customerPseudonymToken}.`);
    } catch (err) {
      setRevealedPii(null);
      onError((err as Error).message);
    } finally {
      setRevealing(false);
    }
  }

  async function handleErase() {
    const trimmed = vaultToken.trim();
    if (!trimmed) return;
    setErasing(true);
    try {
      const res = await complianceApi.eraseVaultToken(trimmed);
      setRevealedPii(null);
      setVaultStatus(`Erased personal data for ${trimmed}: ${res.status}`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setErasing(false);
    }
  }

  const totalEvents = chains.reduce((acc, c) => acc + c.eventCount, 0);

  return (
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0"
          left={
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--wb-ink)]">
                <ShieldCheck
                  className="h-3.5 w-3.5 text-[var(--wb-pass-ink)]"
                  aria-hidden="true"
                />
                <span>Audit Chains</span>
              </span>
              <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-ink)] tabular-nums">
                {chains.length} chains · {totalEvents} events
              </span>
              <span className="hidden text-[var(--wb-border)] sm:inline" aria-hidden="true">
                |
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--wb-ink-2)]">
                <Anchor className="h-3 w-3 text-[var(--wb-accent-hover)]" aria-hidden="true" />
                <span>Tessera Proof Export</span>
              </span>
            </div>
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setVaultDrawerOpen(true)}
                className={BTN_PRIMARY}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Vault Customer PII</span>
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void refresh()}
                className={BTN_SECONDARY}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          }
        />
      </div>

      <SplitPaneLayout
        ratio="7/5"
        left={
          <>
            <WorkbenchPane
              title="Audit Log Chains"
              count={chains.length}
              subtitle="Hash-linked compliance audit trails with offline Tessera proof export."
              icon={<ShieldCheck className="h-4 w-4 text-[var(--wb-pass-ink)]" aria-hidden="true" />}
              bodyClassName="p-3.5"
            >
              {loading ? (
                <TableSkeleton rows={3} />
              ) : chains.length === 0 ? (
                <SectionEmpty message="No audit logs recorded yet. Run a check or decision gate evaluation to generate a hash-chained trail." />
              ) : (
                <div className="ft-table-wrap scroll-thin">
                  <table className="ft-table">
                    <thead>
                      <tr>
                        <th>Log Name / Latest Hash</th>
                        <th>Entries</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {chains.map((c) => {
                        const isSelected = selectedVerify?.chainId === c.chainId;
                        return (
                          <tr
                            key={c.chainId}
                            className={isSelected ? "bg-[var(--wb-accent-soft)]/50" : undefined}
                          >
                            <td>
                              <span className="block font-mono text-xs font-semibold text-[var(--wb-ink)]">
                                {c.chainId}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                                {c.latestEntryHash.slice(0, 16)}…
                              </span>
                            </td>
                            <td className="font-mono font-semibold text-[var(--wb-ink)]">
                              {c.eventCount}
                            </td>
                            <td className="text-right">
                              <div className="flex flex-wrap justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void inspectChain(c.chainId)}
                                  className={BTN_SECONDARY}
                                >
                                  Check Integrity
                                </button>
                                <button
                                  type="button"
                                  disabled={anchoringChainId === c.chainId}
                                  onClick={() => void anchorToTessera(c.chainId)}
                                  className={BTN_SECONDARY}
                                >
                                  <Anchor className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {anchoringChainId === c.chainId ? "Saving…" : "Save Receipt"}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingChainId === c.chainId}
                                  onClick={() => void handleExportBundle(c.chainId)}
                                  className={BTN_ACCENT_SOFT}
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {exportingChainId === c.chainId
                                      ? "Exporting…"
                                      : "Export .kfsproof.json"}
                                  </span>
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

            {exportNotice && (
              <div
                role="status"
                className="wb-item-enter rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] p-3.5 text-xs text-[var(--wb-pass-ink)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    Exported{" "}
                    <span className="font-mono text-[var(--wb-ink)]">{exportNotice.filename}</span>{" "}
                    ({exportNotice.eventCount} events for{" "}
                    <span className="font-mono">{exportNotice.chainId}</span>)
                  </p>
                  <button
                    type="button"
                    onClick={() => setExportNotice(null)}
                    className={BTN_SUBTLE}
                  >
                    Dismiss
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <code className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--wb-ink)]">
                    {`kfs-verify --bundle ${exportNotice.filename}`}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyCli(`kfs-verify --bundle ${exportNotice.filename}`)
                    }
                    className={BTN_SECONDARY}
                  >
                    {copiedCli ? (
                      <Check
                        className="h-3.5 w-3.5 text-[var(--wb-pass-ink)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedCli ? "Copied" : "Copy CLI"}</span>
                  </button>
                </div>
              </div>
            )}

            {selectedVerify && (
              <WorkbenchPane
                className="wb-item-enter"
                title={`Log Verification · ${selectedVerify.chainId}`}
                subtitle={`${selectedVerify.detail} (${selectedVerify.totalEvents} entries)`}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={exportingChainId === selectedVerify.chainId}
                      onClick={() => void handleExportBundle(selectedVerify.chainId)}
                      className={BTN_ACCENT_SOFT}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Export .kfsproof.json</span>
                    </button>
                    <VerdictPill status={selectedVerify.valid ? "VALID" : "BROKEN"} />
                  </div>
                }
                bodyClassName="p-3.5"
              >
                {chainEvents.length === 0 ? (
                  <SectionEmpty message="No individual events returned for this chain." />
                ) : (
                  <div className="ft-table-wrap scroll-thin max-h-72">
                    <table className="ft-table">
                      <thead>
                        <tr>
                          <th>Entry</th>
                          <th>Hash</th>
                          <th>Result</th>
                          <th className="text-right">Receipt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chainEvents.map((ev) => (
                          <tr key={ev.eventId}>
                            <td className="font-mono font-semibold text-[var(--wb-ink)]">
                              #{ev.seq} {ev.eventType}
                            </td>
                            <td className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                              {ev.entryHash.slice(0, 12)}…
                            </td>
                            <td>
                              <VerdictPill status={ev.verdict || "—"} />
                            </td>
                            <td className="text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  void complianceApi
                                    .verifyTesseraProof(ev.eventId)
                                    .then(setProof)
                                    .catch((e) => onError((e as Error).message))
                                }
                                className={BTN_ACCENT_SOFT}
                              >
                                Check Receipt
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </WorkbenchPane>
            )}
          </>
        }
        right={
          <>
            <WorkbenchPane
              title="Privacy Vault · Reveal & Erase"
              subtitle="Audited PII decryption and GDPR/DPDP crypto-shredding."
              icon={<KeyRound className="h-4 w-4 text-[var(--wb-accent-hover)]" aria-hidden="true" />}
              bodyClassName="space-y-3.5 p-4"
            >
              <FieldGroup
                label="Pseudonym Token"
                htmlFor="v-token"
                hint="Auto-filled after vaulting customer PII, or paste any existing token to inspect or crypto-shred."
              >
                <input
                  id="v-token"
                  value={vaultToken}
                  onChange={(e) => {
                    setVaultToken(e.target.value);
                    if (revealedPii) setRevealedPii(null);
                  }}
                  placeholder="Paste pseudonym token..."
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </FieldGroup>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!vaultToken.trim() || revealing}
                  onClick={() => void handleRevealPii()}
                  className={BTN_SECONDARY}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{revealing ? "Revealing…" : "Reveal PII (Audited)"}</span>
                </button>
                <button
                  type="button"
                  disabled={!vaultToken.trim() || erasing}
                  onClick={() => void handleErase()}
                  className={BTN_DANGER}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{erasing ? "Erasing…" : "Erase Personal Data"}</span>
                </button>
              </div>

              {revealedPii && (
                <TraceDisclosure
                  label="Decrypted Identity (Audited Reveal)"
                  badge="DPO / ADMIN"
                  badgeTone="fail"
                  defaultOpen
                >
                  <div className="space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-[var(--wb-warn-ink)]">
                      <span className="font-semibold">
                        Sensitive PII displayed. This access is recorded in the audit ledger.
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealedPii(null)}
                        className={BTN_SECONDARY}
                      >
                        <EyeOff className="h-3 w-3" aria-hidden="true" />
                        <span>Hide / Clear</span>
                      </button>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                      Company:{" "}
                      <strong className="text-[var(--wb-ink)]">{revealedPii.companyId}</strong> ·
                      Retention:{" "}
                      <strong className="text-[var(--wb-ink)]">
                        {revealedPii.legalRetentionUntil}
                      </strong>
                    </p>
                    <pre className="scroll-thin overflow-x-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] text-[var(--wb-ink)]">
                      {formatPiiJson(revealedPii.piiJson)}
                    </pre>
                  </div>
                </TraceDisclosure>
              )}

              {vaultStatus && (
                <p
                  role="status"
                  className="wb-item-enter rounded-md border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] px-3 py-2 text-xs font-medium text-[var(--wb-ink)]"
                >
                  {vaultStatus}
                </p>
              )}

              <div className="flex items-start gap-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--wb-ink-2)]">
                <ShieldAlert
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--wb-warn-ink)]"
                  aria-hidden="true"
                />
                <span>
                  <strong className="font-semibold text-[var(--wb-ink)]">
                    DPO / Admin Guard:
                  </strong>{" "}
                  Decryption and crypto-shredding require <span className="font-mono">DPO</span> or{" "}
                  <span className="font-mono">ADMIN</span> privileges. Every reveal writes an
                  immutable audit entry; erasing shreds the encryption key while preserving hash
                  chain integrity.
                </span>
              </div>
            </WorkbenchPane>

            {(checkpoint || proof) && (
              <WorkbenchPane
                className="wb-item-enter"
                title="Cryptographic Receipts"
                subtitle="Signed Tessera log checkpoint and Merkle inclusion proof."
                icon={<Anchor className="h-4 w-4 text-[var(--wb-pass-ink)]" aria-hidden="true" />}
                bodyClassName="space-y-3 p-4"
              >
                {checkpoint && (
                  <TraceDisclosure
                    label="Signed Log Receipt"
                    badge="VERIFIED"
                    badgeTone="pass"
                    defaultOpen
                  >
                    <pre className="scroll-thin overflow-x-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] text-[var(--wb-ink)]">
                      {checkpoint.checkpointText}
                    </pre>
                  </TraceDisclosure>
                )}
                {proof && (
                  <TraceDisclosure
                    label="Inclusion Proof JSON"
                    badge={proof.verified ? "VERIFIED" : "FAILED"}
                    badgeTone={proof.verified ? "pass" : "fail"}
                    defaultOpen
                  >
                    <div className="mb-2">
                      <VerdictPill status={proof.verified ? "VERIFIED" : "FAILED"} />
                    </div>
                    <pre className="scroll-thin max-h-64 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] text-[var(--wb-ink)]">
                      {JSON.stringify(proof, null, 2)}
                    </pre>
                  </TraceDisclosure>
                )}
              </WorkbenchPane>
            )}
          </>
        }
      />

      <SlideOverDrawer
        open={vaultDrawerOpen}
        onClose={() => setVaultDrawerOpen(false)}
        title="Vault Customer PII"
        subtitle="Encrypt customer personal details into a pseudonym token without storing raw PII in audit logs."
        footer={
          <>
            <button
              type="button"
              onClick={() => setVaultDrawerOpen(false)}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="vault-pii-form"
              disabled={vaulting}
              className={BTN_PRIMARY}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vaulting ? "Locking…" : "Lock Personal Data"}</span>
            </button>
          </>
        }
      >
        <form id="vault-pii-form" onSubmit={(e) => void handleVault(e)} className="space-y-4">
          <div className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-2.5 text-xs leading-relaxed text-[var(--wb-ink-2)]">
            Personal data is sealed with a per-subject data key so future erasure requests can
            crypto-shred the identity without invalidating historical compliance proofs.
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <FieldGroup label="Company Name" htmlFor="v-co">
              <input
                id="v-co"
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                required
                className={`${INPUT_CLS} text-xs`}
              />
            </FieldGroup>
            <FieldGroup label="Customer ID" htmlFor="v-cust">
              <input
                id="v-cust"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                required
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <FieldGroup label="PAN Number" htmlFor="v-pan">
              <input
                id="v-pan"
                value={pan}
                onChange={(e) => setPan(e.target.value)}
                required
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>
            <FieldGroup
              label="Keep Until"
              htmlFor="v-ret"
              hint="Statutory legal retention date."
            >
              <input
                id="v-ret"
                type="date"
                value={retentionUntil}
                onChange={(e) => setRetentionUntil(e.target.value)}
                required
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>
          </div>
        </form>
      </SlideOverDrawer>
    </div>
  );
}
