import { useEffect, useState } from "react";
import { Database, Download, Play } from "lucide-react";
import { complianceApi, type BatchRunRecord } from "../lib/api";

interface Props {
  onError: (msg: string) => void;
}

export function BatchMappingView({ onError }: Props) {
  const [batches, setBatches] = useState<BatchRunRecord[]>([]);
  const [companyId, setCompanyId] = useState("UI_NBFC_CORP");
  const [companyType, setCompanyType] = useState("STATE_LENDER");
  const [csvText, setCsvText] = useState(
    "Cust_ID,State,Rate_Pct\nCUST-01,MH,14.50%\nCUST-02,MH,22.00%\nCUST-03,KA,19.00%"
  );
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      setBatches(await complianceApi.listBatches());
    } catch (e) {
      onError((e as Error).message);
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
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleIngestAndRun} className="space-y-3 rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Database className="h-4 w-4 text-(--accent-brand)" />
          Allowlist CSV Mapping Ingestion &amp; Keyset Virtual-Thread Batch Execution
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <input
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            placeholder="Company ID"
            className="rounded border border-(--border-subtle) px-3 py-2 text-sm font-mono"
          />
          <select
            value={companyType}
            onChange={(e) => setCompanyType(e.target.value)}
            className="rounded border border-(--border-subtle) px-3 py-2 text-sm"
          >
            <option value="STATE_LENDER">STATE_LENDER</option>
            <option value="RBI_NBFC">RBI_NBFC</option>
            <option value="SCHEDULED_BANK">SCHEDULED_BANK</option>
          </select>
        </div>
        <textarea
          rows={4}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="w-full rounded border border-(--border-subtle) px-3 py-2 text-xs font-mono"
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-2 rounded bg-(--accent-brand) px-4 py-2 text-sm font-medium text-white hover:bg-(--accent-brand-hover) disabled:opacity-50"
        >
          <Play className="h-4 w-4" />
          {busy ? "Streaming CopyManager Batch..." : "Register Mapping, Ingest & Execute Batch"}
        </button>
      </form>

      <div className="rounded-lg border border-(--border-subtle) bg-(--bg-surface) p-4">
        <h3 className="mb-3 text-sm font-semibold">Batch Runs ({batches.length})</h3>
        {batches.length === 0 ? (
          <p className="text-sm text-(--text-muted)">No customer compliance batches executed yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-(--border-subtle) text-(--text-muted)">
                <tr>
                  <th className="py-2 pr-3">Batch ID</th>
                  <th className="py-2 pr-3">Company</th>
                  <th className="py-2 pr-3">Valid / Quarantine</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Verdict Counts</th>
                  <th className="py-2">Safe Export</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.batchId} className="border-b border-(--border-subtle)">
                    <td className="py-2 pr-3 font-mono">{b.batchId.slice(0, 12)}...</td>
                    <td className="py-2 pr-3">{b.companyId}</td>
                    <td className="py-2 pr-3 font-mono">{b.validRows} / {b.quarantinedRows}</td>
                    <td className="py-2 pr-3 font-medium">{b.status}</td>
                    <td className="py-2 pr-3 font-mono">{b.verdictCountsJson}</td>
                    <td className="py-2">
                      <a
                        href={complianceApi.exportBatchCsvUrl(b.batchId)}
                        className="inline-flex items-center gap-1 text-(--accent-brand) hover:underline"
                      >
                        <Download className="h-3.5 w-3.5" />
                        CWE-1236 CSV
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

