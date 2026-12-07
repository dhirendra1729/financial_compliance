import { useEffect, useState } from "react";
import { Anchor, KeyRound, ShieldCheck } from "lucide-react";
import {
  complianceApi,
  type ChainSummary,
  type ChainVerificationResult,
  type TesseraCheckpoint,
  type TesseraInclusionProof,
} from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  GlassHeader,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  TableSkeleton,
  VerdictPill,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
}

export function TrustLedgerView({ onError, onDataChanged }: Props) {
  const [chains, setChains] = useState<ChainSummary[]>([]);
  const [selectedVerify, setSelectedVerify] = useState<ChainVerificationResult | null>(null);
  const [chainEvents, setChainEvents] = useState<
    Array<{ seq: number; eventId: string; eventType: string; verdict: string; entryHash: string; occurredAt: string }>
  >([]);
  const [checkpoint, setCheckpoint] = useState<TesseraCheckpoint | null>(null);
  const [proof, setProof] = useState<TesseraInclusionProof | null>(null);

  const [companyId, setCompanyId] = useState("VAULT_DEMO_CO");
  const [customerId, setCustomerId] = useState("CUST-901");
  const [pan, setPan] = useState("ABCDE1234F");
  const [retentionUntil, setRetentionUntil] = useState("2025-01-01");
  const [vaultToken, setVaultToken] = useState("");
  const [vaultStatus, setVaultStatus] = useState("");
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
      setVaultStatus(`Vaulted token ${res.customerPseudonymToken} (hold until ${res.legalRetentionUntil})`);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleErase() {
    if (!vaultToken) return;
    try {
      const res = await complianceApi.eraseVaultToken(vaultToken, new Date().toISOString().slice(0, 10));
      setVaultStatus(`Crypto-shredded ${vaultToken}: ${res.status}`);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Alabaster JCS WORM Audit Chains & Event Log */}
      <div className="space-y-5 lg:col-span-7">
        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title={`RFC 8785 JCS WORM Audit Chains (${chains.length})`}
            titleIcon={<ShieldCheck className="h-4 w-4 text-(--sage-pass)" aria-hidden="true" />}
            subtitle="Append-only PostgreSQL event logs storing pseudonymized tokens with zero raw PII."
          />
          {loading ? (
            <TableSkeleton rows={3} />
          ) : chains.length === 0 ? (
            <SectionEmpty message="No hash-chained audit events recorded yet." />
          ) : (
            <ul className="mt-3 divide-y divide-(--glass-edge) text-xs">
              {chains.map((c) => (
                <li key={c.chainId} className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-(--ink-pine)">{c.chainId}</span>
                    <span className="font-mono text-(--ink-sage-muted)">{c.eventCount} events</span>
                  </div>
                  <p className="mt-1 font-mono text-(--ink-sage-muted)">
                    Head SHA-256: {c.latestEntryHash.slice(0, 28)}…
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => inspectChain(c.chainId)} className={SOFT_PILL_BTN_CLS}>
                      Verify Hash Chain
                    </button>
                    <button type="button" onClick={() => anchorToTessera(c.chainId)} className={DARK_PILL_BTN_CLS}>
                      <Anchor className="h-3.5 w-3.5" aria-hidden="true" />
                      Anchor in Tessera
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {selectedVerify && (
          <section className="glass-sheet rounded-[24px] p-6">
            <GlassHeader
              title={`Chain Verification · ${selectedVerify.chainId}`}
              subtitle={`${selectedVerify.detail} (${selectedVerify.totalEvents} events)`}
              actions={<VerdictPill status={selectedVerify.valid ? "VALID" : "BROKEN"} />}
            />
            <ul className="scroll-thin mt-3 max-h-60 divide-y divide-(--glass-edge) overflow-y-auto rounded-2xl border border-(--glass-edge) bg-white/60 font-mono text-xs">
              {chainEvents.map((ev) => (
                <li key={ev.eventId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                  <span>
                    #{ev.seq} {ev.eventType} ({ev.verdict ?? "—"})
                  </span>
                  <button
                    type="button"
                    onClick={() => complianceApi.verifyTesseraProof(ev.eventId).then(setProof).catch((e) => onError(e.message))}
                    className="font-medium text-(--sage-pass) underline hover:text-(--ink-pine)"
                  >
                    Check Tessera Proof
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {/* Right Deep Moss Drawer: P³ Identity Vault & Tessera C2SP Proof */}
      <aside className="glass-moss space-y-6 rounded-[26px] p-6 lg:col-span-5">
        <div>
          <GlassHeader
            dark
            title="P³ Vault & DPDP §12 Erasure"
            titleIcon={<KeyRound className="h-4 w-4 text-white/90" aria-hidden="true" />}
            subtitle="Isolates AES-256-GCM DEK/KEK encrypted PII from audit chains so retention holds never break log integrity."
          />
          <form onSubmit={handleVault} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-moss-muted)" htmlFor="v-co">
                  Company ID
                </label>
                <input
                  id="v-co"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3 py-2 font-mono text-xs text-white focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-moss-muted)" htmlFor="v-cust">
                  Raw Customer ID
                </label>
                <input
                  id="v-cust"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3 py-2 font-mono text-xs text-white focus:border-white focus:outline-none"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-moss-muted)" htmlFor="v-pan">
                  PAN (Provenance HMAC)
                </label>
                <input
                  id="v-pan"
                  value={pan}
                  onChange={(e) => setPan(e.target.value)}
                  className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3 py-2 font-mono text-xs text-white focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-moss-muted)" htmlFor="v-ret">
                  Retention Expiry Date
                </label>
                <input
                  id="v-ret"
                  type="date"
                  value={retentionUntil}
                  onChange={(e) => setRetentionUntil(e.target.value)}
                  className="signal-transition w-full rounded-xl border border-white/25 bg-(--moss-well) px-3 py-2 font-mono text-xs text-white [color-scheme:dark] focus:border-white focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button type="submit" className={MOSS_PILL_BTN_CLS}>
                AES-256-GCM Vault PII
              </button>
              <button
                type="button"
                disabled={!vaultToken}
                onClick={handleErase}
                className="signal-transition rounded-full border border-white/40 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#ff9b7b] hover:text-(--ink-pine) disabled:cursor-not-allowed disabled:opacity-50"
              >
                Crypto-Shred Wrapped DEK
              </button>
            </div>
          </form>
          {vaultStatus && (
            <p className="mt-4 rounded-2xl border border-white/20 bg-(--moss-well) p-3 font-mono text-xs text-white">
              {vaultStatus}
            </p>
          )}
        </div>

        {(checkpoint || proof) && (
          <div className="space-y-4 border-t border-white/15 pt-5">
            {checkpoint && (
              <div>
                <GlassHeader dark title="Latest C2SP Tessera Signed Checkpoint" />
                <pre className="mt-2 overflow-x-auto rounded-2xl border border-white/15 bg-(--moss-well) p-3 font-mono text-[11px] text-white">
                  {checkpoint.checkpointText}
                </pre>
              </div>
            )}
            {proof && (
              <div>
                <GlassHeader
                  dark
                  title="RFC 6962 Merkle Inclusion Proof"
                  actions={<VerdictPill dark status={proof.verified ? "VERIFIED" : "FAILED"} />}
                />
                <pre className="mt-2 overflow-x-auto rounded-2xl border border-white/15 bg-(--moss-well) p-3 font-mono text-[11px] text-white">
                  {JSON.stringify(proof, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
