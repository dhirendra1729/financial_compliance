# Local Ollama `qwen2.5:7b` Extraction Benchmark (`TASK-002` / `TEST-002`)

- **Model**: `qwen2.5:7b` via `http://127.0.0.1:11434`
- **Schema Pattern**: Flat Draft 2020-12 Pydantic v2 via `Instructor` (`Mode.JSON`, `temperature=0.0`, `max_retries=2`), `reasoning_trace` & `verbatim_quote` ordered before `normalized_value_str`.
- **Warm-up Call Latency**: `9.585s`
- **Cases Evaluated**: `20`

## Summary Metrics
| Metric | Measured Value | Target / Threshold |
| :--- | :--- | :--- |
| **JSON Schema Parse Rate** | **100.0%** (`20/20`) | `>= 95%` |
| **Verbatim Quote Substring Match Rate** | **70.0%** (`14/20`) | Diagnostic |
| **Extraction Accuracy (Presence + Value)** | **75.0%** (`15/20`) | Baseline calibration |
| **Latency p50 / p95** | **`3.792s` / `4.842s`** | Calibrates `RestClient` read timeout |
| **Throughput (Completion Tokens/sec)** | **`26.0 tok/s`** (`1970` tokens in `75.82s`) | Calibrates `token_budget` |

## Calibrated Production Settings (`DES-001` / `DES-003`)
- **`LLM_TOKEN_BUDGET`**: `6000` tokens/call (observed single-field extraction avg `98` completion tokens).
- **`kfs.python-llm.read-timeout-seconds`**: `120s` (covers multi-field packet extraction at `p95=4.842s` per field + Docling parsing).

## Per-Case Results
| Case | Rule | Field | Parsed | Quote Match | Value OK | Pred / Exp | Value | Latency |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| C01 | KFS-RULE-01 | `sanctioned_amount_inr` | True | True | True | FOUND / FOUND | `20000` | 4.853s |
| C02 | KFS-RULE-01 | `net_disbursed_amount_inr` | True | True | True | FOUND / FOUND | `19600.00` | 4.377s |
| C03 | KFS-RULE-01 | `apr_percent` | True | True | True | FOUND / FOUND | `17.07` | 4.071s |
| C04 | KFS-RULE-01 | `agreement_apr_percent` | True | True | True | FOUND / FOUND | `17.07` | 4.401s |
| C05 | KFS-RULE-01 | `fees_to_re_inr` | True | True | True | FOUND / FOUND | `240.00` | 4.29s |
| C06 | KFS-RULE-01 | `fees_third_party_via_re_inr` | True | True | True | FOUND / FOUND | `160` | 3.969s |
| C07 | KFS-RULE-02 | `undisclosed_documentation_fee_inr` | True | False | False | NOT_FOUND / FOUND | `None` | 3.269s |
| C08 | KFS-RULE-02 | `documentation_fee_in_kfs` | True | True | True | NOT_FOUND / NOT_FOUND | `None` | 3.051s |
| C09 | KFS-RULE-02 | `retrospective_waiver_clawback` | True | True | True | FOUND / FOUND | `None` | 3.319s |
| C10 | KFS-RULE-02 | `prepayment_penalty_percent` | True | False | False | NOT_FOUND / FOUND | `None` | 3.757s |
| C11 | KFS-RULE-03 | `penal_charge_mode` | True | True | True | FOUND / FOUND | `250` | 3.828s |
| C12 | KFS-RULE-03 | `penal_website_reference_only` | True | False | False | FOUND / FOUND | `None` | 3.623s |
| C13 | KFS-RULE-03 | `penal_charge_quantum_in_kfs` | True | False | False | AMBIGUOUS / FOUND | `None` | 4.58s |
| C14 | KFS-RULE-04 | `kfs_validity_working_days` | True | True | True | FOUND / FOUND | `3` | 2.98s |
| C15 | KFS-RULE-04 | `cooling_off_days` | True | False | True | FOUND / FOUND | `3-day` | 2.935s |
| C16 | KFS-RULE-04 | `cooling_off_days` | True | True | True | NOT_FOUND / NOT_FOUND | `None` | 3.072s |
| C17 | KFS-RULE-05 | `nodal_grievance_officer_contact` | True | True | True | FOUND / FOUND | `+91-20-66001122` | 4.842s |
| C18 | KFS-RULE-05 | `lsp_direct_fund_flow` | True | False | False | NOT_FOUND / FOUND | `None` | 3.3s |
| C19 | KFS-RULE-01 | `stated_apr_ignoring_ipi_remark` | True | True | True | FOUND / FOUND | `16.50` | 4.238s |
| C20 | KFS-RULE-02 | `explicit_borrower_consent_flag` | True | True | True | NOT_FOUND / NOT_FOUND | `None` | 3.064s |
