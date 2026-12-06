import { useEffect, useState } from "react";
import { Anchor, KeyRound, ShieldCheck } from "lucide-react";
import {
  complianceApi,
  type ChainSummary,
  type ChainVerificationResult,
  type TesseraCheckpoint,
  type TesseraInclusionProof,
} from "../lib/api";

interface Props {
  onError: (msg: string) => void;
}

export function TrustLedgerView({ onError }: Props) {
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

  async function refresh() {
    try {
      setChains(await complianceApi.listAuditChains());
    } catch (e) {
      onError((e as Error).message);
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
      setVaultStatus(`Vaulted token ${res.customerPseudonymToken} (retention until ${res.legalRetentionUntil})`);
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
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-(--accent-brand)" />
            RFC 8785 JCS WORM Audit Chains ({chains.length})
          </h3>
          {chains.length === 0 ? (
            <p className="text-sm text-(--text-muted)">No hash-chained audit events recorded yet.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {chains.map((c) => (
                <li key={c.chainId} className="rounded border border-(--border-subtle) p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{c.chainId}</span>
                    <span className="font-mono text-(--text-muted)">{c.eventCount} events</span>
                  </div>
                  <p className="mt-1 font-mono text-(--text-muted)">
                    Head SHA-256: {c.latestEntryHash.slice(0, 24)}...
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => inspectChain(c.chainId)}
                      className="rounded border border-(--border-subtle) px-2.5 py-1 hover:bg-(--bg-subtle)"
                    >
                      Verify Hash Chain
                    </button>
                    <button
                      type="button"
                      onClick={() => anchorToTessera(c.chainId)}
                      className="inline-flex items-center gap-1 rounded bg-(--accent-brand) px-2.5 py-1 text-white hover:bg-(--accent-brand-hover)"
                    >
                      <Anchor className="h-3 w-3" />
                      Anchor in Tessera
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4 text-(--accent-brand)" />
            `P^3` Identity Vault &amp; DPDP §12 Crypto-Shredding
          </h3>
          <form onSubmit={handleVault} className="grid gap-2 md:grid-cols-2">
            <input
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              placeholder="Company ID"
              className="rounded border border-(--border-subtle) px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              placeholder="Raw Customer ID"
              className="rounded border border-(--border-subtle) px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              value={pan}
              onChange={(e) => setPan(e.target.value)}
              placeholder="PAN"
              className="rounded border border-(--border-subtle) px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="date"
              value={retentionUntil}
              onChange={(e) => setRetentionUntil(e.target.value)}
              className="rounded border border-(--border-subtle) px-2.5 py-1.5 text-xs font-mono"
            />
            <div className="md:col-span-2 flex gap-2">
              <button
                type="submit"
                className="rounded bg-(--accent-brand) px-3 py-1.5 text-xs font-medium text-white hover:bg-(--accent-brand-hover)"
              >
                AES-256-GCM Vault PII
              </button>
              <button
                type="button"
                disabled={!vaultToken}
                onClick={handleErase}
                className="rounded border border-(--status-fail) px-3 py-1.5 text-xs font-medium text-(--status-fail) disabled:opacity-40"
              >
                Crypto-Shred DEK
              </button>
            </div>
          </form>
          {vaultStatus && <p className="rounded bg-(--bg-subtle) p-2 text-xs font-mono">{vaultStatus}</p>}
        </section>
      </div>

      {selectedVerify && (
        <div className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4 text-xs">
          <p className="font-semibold">
            Chain Verification ({selectedVerify.chainId}):{" "}
            <span className={selectedVerify.valid ? "text-(--status-pass)" : "text-(--status-fail)"}>
              {selectedVerify.valid ? "VALID" : "BROKEN"}
            </span>{" "}
            — {selectedVerify.detail} ({selectedVerify.totalEvents} events)
          </p>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto font-mono">
            {chainEvents.map((ev) => (
              <li key={ev.eventId} className="flex items-center justify-between border-b border-(--border-subtle) py-1">
                <span>#{ev.seq} {ev.eventType} ({ev.verdict ?? "—"})</span>
                <button
                  type="button"
                  onClick={() => complianceApi.verifyTesseraProof(ev.eventId).then(setProof).catch((e) => onError(e.message))}
                  className="text-(--accent-brand) hover:underline"
                >
                  Check Tessera Proof
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(checkpoint || proof) && (
        <div className="grid gap-4 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4 md:grid-cols-2">
          {checkpoint && (
            <div>
              <h4 className="mb-1 text-xs font-semibold">Latest C2SP Tessera Signed Checkpoint</h4>
              <pre className="overflow-x-auto rounded bg-(--bg-subtle) p-2.5 text-xs">
                {checkpoint.checkpointText}
              </pre>
            </div>
          )}
          {proof && (
            <div>
              <h4 className="mb-1 text-xs font-semibold">
                Merkle Inclusion Proof: {proof.verified ? "VERIFIED" : "FAILED"}
              </h4>
              <pre className="overflow-x-auto rounded bg-(--bg-subtle) p-2.5 text-xs">
                {JSON.stringify(proof, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

