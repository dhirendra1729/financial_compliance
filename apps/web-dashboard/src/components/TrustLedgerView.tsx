import { useEffect, useState } from "react";
import {
  Anchor,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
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
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
  initialChainId?: string | null;
  onClearInitialChain?: () => void;
}

export function TrustLedgerView({
  onError,
  onDataChanged,
  initialChainId = null,
  onClearInitialChain,
}: Props) {
  const [chains, setChains] = useState<ChainSummary[]>([]);
  const [selectedVerify, setSelectedVerify] = useState<ChainVerificationResult | null>(null);
  const [chainEvents, setChainEvents] = useState<
    Array<{
      seq: number;
      eventId: string;
      eventType: string;
      verdict: string;
      entryHash: string;
      occurredAt: string;
    }>
  >([]);
  const [checkpoint, setCheckpoint] = useState<TesseraCheckpoint | null>(null);
  const [proof, setProof] = useState<TesseraInclusionProof | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    chainId: string;
    filename: string;
    eventCount: number;
  } | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const [companyId, setCompanyId] = useState("VAULT_DEMO_CO");
  const [customerId, setCustomerId] = useState("CUST-901");
  const [pan, setPan] = useState("ABCDE1234F");
  const [retentionUntil, setRetentionUntil] = useState("2025-01-01");
  const [vaultToken, setVaultToken] = useState("");
  const [vaultStatus, setVaultStatus] = useState("");
  const [revealedPii, setRevealedPii] = useState<DecryptedIdentity | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [exportingChainId, setExportingChainId] = useState<string | null>(null);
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
    try {
      const anchored = await complianceApi.anchorChainToTessera(chainId);
      setCheckpoint(await complianceApi.getTesseraCheckpoint());
      if (anchored.length > 0) {
        setProof(await complianceApi.verifyTesseraProof(anchored[0].eventId));
      }
      onDataChanged?.();
    } catch (e) {
      onError((e as Error).message);
    }
  }

  async function handleVault(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await complianceApi.vaultIdentity({
        companyId,
        rawCustomerId: customerId,
        rawPiiJson: JSON.stringify({ customerId, pan }),
        legalRetentionUntil: retentionUntil,
        provenanceFields: { pan },
      });
      setVaultToken(res.customerPseudonymToken);
      setVaultStatus(
        `Saved privacy token ${res.customerPseudonymToken} (keep until ${res.legalRetentionUntil})`
      );
    } catch (err) {
      onError((err as Error).message);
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
    try {
      const res = await complianceApi.eraseVaultToken(trimmed);
      setRevealedPii(null);
      setVaultStatus(`Erased personal data for ${trimmed}: ${res.status}`);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <WorkspaceSplit
      ratio="7/5"
      primary={
        <>
          <SurfaceCard
            title={`Audit Logs (${chains.length})`}
            highlightWord="Audit Logs"
            titleIcon={<ShieldCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />}
            subtitle="Tamper-proof history of compliance checks and approvals."
          >
            {loading ? (
              <TableSkeleton rows={3} />
            ) : chains.length === 0 ? (
              <SectionEmpty message="No audit logs recorded yet." />
            ) : (
              <div className="ft-table-wrap scroll-thin rounded-xl">
                <table className="ft-table">
                  <thead>
                    <tr>
                      <th>Log Name</th>
                      <th>Entries</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chains.map((c) => (
                      <tr key={c.chainId}>
                        <td>
                          <span className="block font-mono font-bold text-slate-900">
                            {c.chainId}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {c.latestEntryHash.slice(0, 16)}…
                          </span>
                        </td>
                        <td className="font-mono font-bold text-slate-800">{c.eventCount}</td>
                        <td className="text-right">
                          <div className="flex flex-wrap justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => inspectChain(c.chainId)}
                              className={SOFT_PILL_BTN_CLS}
                            >
                              Check Integrity
                            </button>
                            <button
                              type="button"
                              onClick={() => anchorToTessera(c.chainId)}
                              className={DARK_PILL_BTN_CLS}
                            >
                              <Anchor className="h-3.5 w-3.5" aria-hidden="true" />
                              Save Receipt
                            </button>
                            <button
                              type="button"
                              disabled={exportingChainId === c.chainId}
                              onClick={() => void handleExportBundle(c.chainId)}
                              className={MOSS_PILL_BTN_CLS}
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              {exportingChainId === c.chainId ? "Exporting…" : "Export .kfsproof.json"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SurfaceCard>

          {exportNotice && (
            <div
              role="status"
              className="wb-item-enter rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-xs text-[#065F46]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">
                  Exported {exportNotice.filename} ({exportNotice.eventCount} events for{" "}
                  <span className="font-mono">{exportNotice.chainId}</span>)
                </p>
                <button
                  type="button"
                  onClick={() => setExportNotice(null)}
                  className="cursor-pointer rounded-full border border-[#A7F3D0] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#065F46] hover:bg-emerald-50"
                >
                  Dismiss
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <code className="rounded-lg border border-[#A7F3D0] bg-white px-3 py-1.5 font-mono text-[11px] font-bold text-slate-900">
                  {`kfs-verify --bundle ${exportNotice.filename}`}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyCli(`kfs-verify --bundle ${exportNotice.filename}`)
                  }
                  className={SOFT_PILL_BTN_CLS}
                >
                  {copiedCli ? (
                    <Check className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedCli ? "Copied" : "Copy CLI"}</span>
                </button>
              </div>
            </div>
          )}

          {selectedVerify && (
            <SurfaceCard
              className="wb-item-enter"
              title={`Log Verification · ${selectedVerify.chainId}`}
              highlightWord="Verification"
              subtitle={`${selectedVerify.detail} (${selectedVerify.totalEvents} entries)`}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={exportingChainId === selectedVerify.chainId}
                    onClick={() => void handleExportBundle(selectedVerify.chainId)}
                    className={MOSS_PILL_BTN_CLS}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Export .kfsproof.json
                  </button>
                  <VerdictPill status={selectedVerify.valid ? "VALID" : "BROKEN"} />
                </div>
              }
            >
              <div className="ft-table-wrap scroll-thin max-h-64 rounded-xl">
                <table className="ft-table">
                  <thead>
                    <tr>
                      <th>Entry</th>
                      <th>Result</th>
                      <th className="text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chainEvents.map((ev) => (
                      <tr key={ev.eventId}>
                        <td className="font-mono font-bold text-slate-900">
                          #{ev.seq} {ev.eventType}
                        </td>
                        <td>
                          <VerdictPill status={ev.verdict ?? "—"} />
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() =>
                              complianceApi
                                .verifyTesseraProof(ev.eventId)
                                .then(setProof)
                                .catch((e) => onError(e.message))
                            }
                            className="inline-flex min-h-[34px] cursor-pointer items-center rounded-full border border-blue-200 bg-[#EFF6FF] px-3 py-1 text-xs font-bold text-[#1D4ED8] hover:bg-blue-100"
                          >
                            Check Receipt
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>
          )}
        </>
      }
      secondary={
        <>
          <SurfaceCard
            title="Customer Privacy Vault"
            highlightWord="Privacy Vault"
            titleIcon={<KeyRound className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
            subtitle="Stores personal details encrypted so they can be erased later without breaking audit logs."
            bodyClassName="space-y-4 p-5"
          >
            <form onSubmit={handleVault} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <FieldGroup label="Company Name" htmlFor="v-co">
                  <input
                    id="v-co"
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  />
                </FieldGroup>
                <FieldGroup label="Customer ID" htmlFor="v-cust">
                  <input
                    id="v-cust"
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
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
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
                <FieldGroup label="Keep Until" htmlFor="v-ret">
                  <input
                    id="v-ret"
                    type="date"
                    value={retentionUntil}
                    onChange={(e) => setRetentionUntil(e.target.value)}
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button type="submit" className={MOSS_PILL_BTN_CLS}>
                  Lock Personal Data
                </button>
              </div>
            </form>

            <div className="space-y-2.5 border-t border-slate-100 pt-4">
              <FieldGroup
                label="Pseudonym Token"
                htmlFor="v-token"
                hint="Auto-filled after locking data, or paste any existing token to reveal (DPO/ADMIN audited) or crypto-shred."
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

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!vaultToken.trim() || revealing}
                  onClick={() => void handleRevealPii()}
                  className={SOFT_PILL_BTN_CLS}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{revealing ? "Revealing…" : "Reveal PII (Audited)"}</span>
                </button>
                <button
                  type="button"
                  disabled={!vaultToken.trim()}
                  onClick={handleErase}
                  className="inline-flex min-h-[40px] cursor-pointer items-center rounded-full border border-[#FECACA] bg-[#FEF2F2] px-4 py-1.5 text-xs font-bold text-[#991B1B] hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Erase Personal Data
                </button>
              </div>
            </div>

            {revealedPii && (
              <TraceDisclosure
                label="Decrypted Identity (Audited Reveal)"
                badge="DPO / ADMIN"
                badgeTone="fail"
                defaultOpen
              >
                <div className="space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-[#FFFBEB] px-3 py-2 text-amber-950">
                    <span className="font-semibold">
                      Sensitive PII displayed. This access is recorded in the audit ledger.
                    </span>
                    <button
                      type="button"
                      onClick={() => setRevealedPii(null)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-bold text-amber-900 hover:bg-amber-50"
                    >
                      <EyeOff className="h-3 w-3" aria-hidden="true" />
                      <span>Hide / Clear</span>
                    </button>
                  </div>
                  <p className="font-mono text-[11px] text-slate-600">
                    Company: <strong className="text-slate-900">{revealedPii.companyId}</strong> ·
                    Retention:{" "}
                    <strong className="text-slate-900">{revealedPii.legalRetentionUntil}</strong>
                  </p>
                  <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] font-medium text-slate-800">
                    {(() => {
                      try {
                        return JSON.stringify(JSON.parse(revealedPii.piiJson), null, 2);
                      } catch {
                        return revealedPii.piiJson;
                      }
                    })()}
                  </pre>
                </div>
              </TraceDisclosure>
            )}

            {vaultStatus && (
              <p className="wb-item-enter rounded-xl border border-blue-200 bg-[#EFF6FF] p-3 text-xs font-semibold text-[#1E3A8A]">
                {vaultStatus}
              </p>
            )}
          </SurfaceCard>

          {(checkpoint || proof) && (
            <section className="wb-item-enter ft-card space-y-3 rounded-2xl p-5">
              {checkpoint && (
                <TraceDisclosure label="Signed Log Receipt" badge="VERIFIED" defaultOpen>
                  <pre className="overflow-x-auto font-mono text-[11px] font-medium text-slate-800">
                    {checkpoint.checkpointText}
                  </pre>
                </TraceDisclosure>
              )}
              {proof && (
                <TraceDisclosure
                  label="Proof Receipt"
                  badge={proof.verified ? "VERIFIED" : "FAILED"}
                  badgeTone={proof.verified ? "pass" : "fail"}
                  defaultOpen
                >
                  <div className="mb-2">
                    <VerdictPill status={proof.verified ? "VERIFIED" : "FAILED"} />
                  </div>
                  <pre className="overflow-x-auto font-mono text-[11px] font-medium text-slate-800">
                    {JSON.stringify(proof, null, 2)}
                  </pre>
                </TraceDisclosure>
              )}
            </section>
          )}
        </>
      }
    />
  );
}
