# Batch Scale & Multi-State Compliance Benchmark (`TASK-108` / `TASK-109` / `TEST-104`)

- **Target Database**: PostgreSQL `18.7` (`pgvector/pgvector:pg18`, `shared_buffers=512MB`)
- **JVM Constraint (`LAPTOP_16GB`)**: `JAVA_TOOL_OPTIONS="-Xms256m -Xmx512m"`, Virtual Threads + `Semaphore(8)`, HikariCP max pool `16`, `reWriteBatchedInserts=true`
- **Test Harness**: `BatchScaleIntegrationTest` (`@Tag("integration")`)

## Measured 10,000-Record Multi-State Batch Results

| Phase | Observed Metric | Details |
|---|---:|---|
| **CSV Ingestion (`FastCSV` + Indian Normalizer + Draft 2020-12 + `P^3` HMAC)** | **1,100 ms** (`~9,090 rows/s`) | 10,000 multi-state (`5,000 MH` + `5,000 KA`) `RBI_NBFC` rows normalized from `"₹20,000.00"` / `dd/MM/yyyy` / fee sets into `customers.canonical_records` |
| **Keyset Seek + Virtual Thread Eval + `CopyManager.copyIn`** | **2,136 ms** (`~32,771 verdicts/s`) | Zero SQL `OFFSET` queries (`WHERE batch_id = ? AND record_id > ? ORDER BY record_id LIMIT 1000`); persisted **70,000** verdicts (`10,000 × 7` rules) |
| **Live JVM Heap Used (`-Xmx512m`)** | **81 MiB** | Well within 16 GB laptop budget |
| **Exact Multi-Jurisdiction Verdict Distribution** | Verified 100% | `PASS=54,860`, `FAIL=100` (APR `25.00%`), `INDETERMINATE=40` (missing cooling-off), `NOT_APPLICABLE_EXEMPT=5,000` (`MH_MLA_2014` `RBI_NBFC` carve-out), `NOT_APPLICABLE_OUT_OF_SCOPE=10,000` (`KA` state rules) |

