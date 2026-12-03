# Multi-Law Compile-Accuracy & 16 GB Choreography Baseline (`TASK-102`)

- **Model**: `qwen2.5:7b` ONLY (`OLLAMA_KEEP_ALIVE=0`)
- **Docling Phase (`ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1)`)**: 4.42s, extracted 592 chars / 1 segments before Ollama loaded
- **Host RAM (MiB)**: baseline=11551, post-Docling=11673, peak=12574, post-compile=12037
- **GPU VRAM peak (MiB)**: 5673 (`ollama ps` after `keep_alive=0`: `['qwen2.5:7b']`)

## 5-Metric Compile Scorecard

| Metric | Measured Value | Target |
|---|---:|---|
| `total_clauses` | 6 | 6 |
| `schema_valid_rate` | 1.0000 | >= 0.90 |
| `ast_round_trip_rate` | 1.0000 | 1.00 |
| `boundary_fixture_pass_rate` | 0.4444 | >= 0.70 (baseline floor) |
| `citation_groundedness_rate` | 1.0000 | >= 0.80 |
| `human_edit_distance_ratio` | 0.0000 | Initialized pre-review (computed on approval) |

## Per-Clause Results (`qwen2.5:7b`)

| Rule ID | Jurisdiction | Schema Valid | Round-Trip OK | Attempts | DeoGen Fixtures | Wall Time |
|---|---|---:|---:|---:|---:|---:|
| `RBI_KFS_APR` | `IN_FEDERAL` | True | True | 1 | 3 | 26.69s |
| `RBI_KFS_FEES` | `IN_FEDERAL` | True | True | 1 | 3 | 28.91s |
| `MH_MLA_2014_SEC4` | `MH` | True | True | 5 | 3 | 97.32s |
| `MH_MLA_2014_SEC31` | `MH` | True | True | 1 | 3 | 18.00s |
| `MH_SHOPS_2017_SEC6` | `MH` | True | True | 2 | 3 | 45.23s |
| `MH_SHOPS_2017_SEC12` | `MH` | True | True | 1 | 3 | 17.79s |
