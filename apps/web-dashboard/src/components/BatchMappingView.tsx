import { useEffect, useState } from "react";
import { AlertTriangle, Database, Download, Play } from "lucide-react";
import { complianceApi, type BatchRunRecord, type QuarantineRow } from "../lib/api";
import {
  DARK_PILL_BTN_CLS,
  GlassHeader,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SectionEmpty,
  TableSkeleton,
  VerdictPill,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
}

const CANONICAL_FIELDS = [
  ["Cust_ID", "customer_id"],
  ["State", "customer_state"],
  ["Rate_Pct", "stated_apr_pct"],
];

function parseVerdictCounts(rawJson: string): Array<[string, number]> {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson) as Record<string, number>;
    return Object.entries(parsed).filter(([, count]) => typeof count === "number");
  } catch {
    return [];
  }
}

export function BatchMappingView({ onError, onDataChanged }: Props) {
  const [batches, setBatches] = useState<BatchRunRecord[]>([]);
  const [quarantineRows, setQuarantineRows] = useState<QuarantineRow[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState("UI_NBFC_CORP");
  const [companyType, setCompanyType] = useState("STATE_LENDER");
  const [csvText, setCsvText] = useState(
    "Cust_ID,State,Rate_Pct\nCUST-01,MH,14.50%\nCUST-02,MH,22.00%\nCUST-03,KA,19.00%"
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      setBatches(await complianceApi.listBatches());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleIngestAndRun(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await complianceApi.registerMapping({
        companyId,
        sourceType: "CSV",
        headerAllowlistMap: {
          Cust_ID: "customer_id",
          State: "customer_state",
          Rate_Pct: "stated_apr_pct",
        },
        dateFormat: "dd/MM/yyyy",
        jsonataExpr: null,
      });
      const ingest = await complianceApi.ingestCsv(
        companyId,
        companyType,
        new Date().toISOString().slice(0, 10),
        csvText
      );
      await complianceApi.runBatch(ingest.batchId);
      await refresh();
      onDataChanged?.();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function inspectQuarantine(batchId: string) {
    try {
      setSelectedBatchId(batchId);
      setQuarantineRows(await complianceApi.getQuarantineRows(batchId));
    } catch (err) {
      onError((err as Error).message);
    }
  }

  const focusedBatch =
    (selectedBatchId ? batches.find((b) => b.batchId === selectedBatchId) : null) ?? batches[0] ?? null;
  const focusedCounts = focusedBatch ? parseVerdictCounts(focusedBatch.verdictCountsJson) : [];

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Alabaster Schema Mapper & Keyset Batch Table */}
      <div className="space-y-5 lg:col-span-7">
        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title="Allowlist Mapper & CSV Stream"
            subtitle="Streams FastCSV through application header allowlists, pseudonymizes IDs, and CopyManagers rows into PG18."
          />

          <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-(--glass-edge) pb-3 font-mono text-xs text-(--ink-pine)">
            {CANONICAL_FIELDS.map(([src, dst]) => (
              <span key={src}>
                {src} &rarr; <span className="font-semibold text-(--sage-pass)">{dst}</span>
              </span>
            ))}
          </div>

          <form onSubmit={handleIngestAndRun} className="mt-4 space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="batch-co">
                  Company ID
                </label>
                <input
                  id="batch-co"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="batch-type">
                  Regulated Entity Class
                </label>
                <select
                  id="batch-type"
                  value={companyType}
                  onChange={(e) => setCompanyType(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="STATE_LENDER">STATE_LENDER</option>
                  <option value="RBI_NBFC">RBI_NBFC</option>
                  <option value="SCHEDULED_BANK">SCHEDULED_BANK</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-(--ink-sage-muted)" htmlFor="batch-csv">
                Customer CSV Payload
              </label>
              <textarea
                id="batch-csv"
                rows={4}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </div>
            <button type="submit" disabled={busy} className={DARK_PILL_BTN_CLS}>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {busy ? "Streaming CopyManager Batch…" : "Ingest CSV & Run Keyset Batch"}
            </button>
          </form>
        </section>

        <section className="glass-sheet rounded-[24px] p-6">
          <GlassHeader
            title={`Customer Batch Runs (${batches.length})`}
            titleIcon={<Database className="h-4 w-4 text-(--sage-pass)" aria-hidden="true" />}
            subtitle="Keyset seek pagination (zero SQL OFFSET) with CWE-1236 formula-safe CSV export."
          />
          {loading ? (
            <TableSkeleton rows={3} />
          ) : batches.length === 0 ? (
            <SectionEmpty message="No customer batches executed yet. Submit CSV rows above to evaluate multi-state compliance." />
          ) : (
            <div className="scroll-thin mt-3 overflow-x-auto rounded-2xl border border-(--glass-edge) bg-white/60">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-(--glass-edge) bg-white/75 text-(--ink-sage-muted)">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Batch ID</th>
                    <th className="px-3.5 py-2.5 font-semibold">Company</th>
                    <th className="px-3.5 py-2.5 font-semibold">Valid / Quar.</th>
                    <th className="px-3.5 py-2.5 font-semibold">Status</th>
                    <th className="px-3.5 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--glass-edge)">
                  {batches.map((b) => (
                    <tr
                      key={b.batchId}
                      onClick={() => setSelectedBatchId(b.batchId)}
                      className={`cursor-pointer hover:bg-white/80 ${
                        focusedBatch?.batchId === b.batchId ? "bg-white/75" : ""
                      }`}
                    >
                      <td className="px-3.5 py-2.5 font-mono">{b.batchId.slice(0, 12)}…</td>
                      <td className="px-3.5 py-2.5">{b.companyId}</td>
                      <td className="px-3.5 py-2.5 font-mono">
                        {b.validRows} /{" "}
                        <span className={b.quarantinedRows > 0 ? "font-semibold text-(--terracotta-text)" : ""}>
                          {b.quarantinedRows}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <VerdictPill status={b.status} />
                      </td>
                      <td className="px-3.5 py-2.5 text-right space-x-2" onClick={(e) => e.stopPropagation()}>
                        {b.quarantinedRows > 0 && (
                          <button
                            type="button"
                            onClick={() => inspectQuarantine(b.batchId)}
                            className="inline-flex items-center gap-1 rounded-full border border-(--terracotta)/30 bg-(--terracotta-tint) px-2.5 py-1 font-medium text-(--terracotta-text) hover:bg-(--terracotta) hover:text-white"
                          >
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            Quarantine
                          </button>
                        )}
                        <a
                          href={complianceApi.exportBatchCsvUrl(b.batchId)}
                          className="inline-flex items-center gap-1 font-medium text-(--ink-pine) underline hover:text-(--sage-pass)"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          Safe CSV
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Right Deep Moss Drawer: Focused Batch Breakdown & Quarantine Rows */}
      <aside className="glass-moss rounded-[26px] p-6 lg:col-span-5">
        <GlassHeader
          dark
          title={
            focusedBatch
              ? `Batch Dossier · ${focusedBatch.companyId}`
              : "Quarantine & Distribution Inspector"
          }
          subtitle={
            focusedBatch
              ? `Batch ${focusedBatch.batchId.slice(0, 12)}… · Valid ${focusedBatch.validRows} / Quarantined ${focusedBatch.quarantinedRows}`
              : "Select a batch run on the left to inspect verdict breakdown and schema-drift quarantine rows."
          }
          actions={
            focusedBatch ? (
              <a href={complianceApi.exportBatchCsvUrl(focusedBatch.batchId)} className={MOSS_PILL_BTN_CLS}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Safe CSV
              </a>
            ) : undefined
          }
        />

        {focusedCounts.length > 0 && (
          <dl className="mt-4 grid grid-cols-2 gap-2.5">
            {focusedCounts.map(([verdict, count]) => (
              <div key={verdict} className="rounded-2xl border border-white/15 bg-(--moss-well) p-3.5">
                <dt className="truncate font-mono text-[11px] text-(--ink-moss-muted)">{verdict}</dt>
                <dd className="mt-0.5 font-mono text-2xl font-light text-white">{count}</dd>
              </div>
            ))}
          </dl>
        )}

        {!selectedBatchId ? (
          <SectionEmpty
            dark
            message="Click any batch with quarantined rows to inspect offending CSV lines cleanly isolated from evaluated rows."
          />
        ) : quarantineRows.length === 0 ? (
          <SectionEmpty dark message="Zero quarantined rows recorded for this batch." />
        ) : (
          <ul className="scroll-thin mt-4 max-h-80 space-y-2.5 overflow-y-auto pr-1 text-xs">
            {quarantineRows.map((q, idx) => (
              <li
                key={q.quarantineId ?? `${q.rowNumber}-${idx}`}
                className="rounded-2xl border border-[#ff9b7b]/35 bg-(--moss-well) p-3.5"
              >
                <span className="font-mono font-semibold text-[#ffd0c2]">Row #{q.rowNumber}</span>{" "}
                <span className="text-(--ink-moss-muted)">— {q.reason}</span>
                <pre className="mt-2 overflow-x-auto rounded-xl bg-(--moss-well) p-2 font-mono text-[11px] text-white">
                  {q.rawLine}
                </pre>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
