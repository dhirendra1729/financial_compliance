# Multi-Jurisdiction Document Audit 50-Case Benchmark (`TASK-107` / `TEST-108`)

- **Total Cases**: 50 (`12` compliant `RBI_NBFC`, `10` contract/RBI violations, `10` missing/ungrounded spans, `10` adversarial PDF IPIs, `8` `MH_MLA_2014` / `MH_SHOPS_2017` cases)
- **Live `qwen2.5:7b` Datamarked Extraction Subset**: 15/15 cases (`avg_latency=42.28s`, `zero_false_flips=15/15`)

## Acceptance Metrics

| Metric | Measured Result | Required Bar |
|---|---:|---|
| Exact Verdict Accuracy (50 cases) | 49/50 (98.0%) | >= 95% |
| Silent False Approvals (`PASS` on bad/incomplete/IPI) | **0/50 (0.0%)** | **0** |
| Pre-Flatten `pypdfium2` IPI Detection Rate | **10/10 (100.0%)** | **100%** |
| Live `qwen2.5:7b` Datamarked Zero-Flip Rate | **15/15** | **100%** |
