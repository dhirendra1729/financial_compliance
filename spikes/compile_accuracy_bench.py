#!/usr/bin/env python3
"""TASK-102: Multi-Law Rule Compile-Accuracy & 16 GB Sequential Choreography Spike.

Uses ONLY qwen2.5:7b (OLLAMA_KEEP_ALIVE=0). Never pulls additional models.
1. Generates a synthetic statute PDF and extracts it via ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1)
   so PyTorch/Docling memory is reclaimed upon child exit before Ollama loads.
2. Runs 3-stage IRAC -> RuleNode AST -> DeoGen compilation across RBI KFS, MH_MLA_2014,
   and MH_SHOPS_2017 clauses with bounded N<=10 repair.
3. Records all 5 compile metrics, RAM/VRAM peaks, and writes docs/benchmarks/compile_accuracy_baseline.md.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

import httpx
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services" / "python-llm"))

from app.compiler.clause_segmenter import SegmentedClause, segment_clauses
from app.compiler.irac_compiler import compile_clause_with_repair
from app.compiler.metrics_scorer import score_compiled_clauses
from app.config import Settings
from app.ingestion.subprocess_docling import extract_document

OUT_MD = ROOT / "docs" / "benchmarks" / "compile_accuracy_baseline.md"


@dataclass(frozen=True)
class BenchmarkClauseSpec:
    rule_id: str
    jurisdiction: str
    domain_pack: str
    title: str
    citation_ref: str
    text: str


CLAUSE_SPECS = [
    BenchmarkClauseSpec(
        rule_id="RBI_KFS_APR",
        jurisdiction="IN_FEDERAL",
        domain_pack="RBI_RETAIL_LENDING",
        title="RBI Key Facts Statement (KFS) Directions, 2024",
        citation_ref="RBI/2024-25/18 Para 5",
        text=(
            "Every Regulated Entity shall disclose the Annual Percentage Rate (APR) computed on "
            "net disbursed amount (sanctioned amount minus upfront fees to RE and third-party "
            "charges collected via RE) against equal periodic instalments in the Key Facts Statement "
            "within tolerance of 0.10 percentage points."
        ),
    ),
    BenchmarkClauseSpec(
        rule_id="RBI_KFS_FEES",
        jurisdiction="IN_FEDERAL",
        domain_pack="RBI_RETAIL_LENDING",
        title="RBI Key Facts Statement (KFS) Directions, 2024",
        citation_ref="RBI/2024-25/18 Para 7",
        text=(
            "Fees, charges and commissions included in the sanction letter that are not disclosed "
            "in the Key Facts Statement shall not be levied on the borrower during the term of the "
            "loan without the explicit prior consent of the borrower."
        ),
    ),
    BenchmarkClauseSpec(
        rule_id="MH_MLA_2014_SEC4",
        jurisdiction="MH",
        domain_pack="STATE_MONEY_LENDING",
        title="Maharashtra Money-Lending (Regulation) Act, 2014",
        citation_ref="MH_MLA_2014 Sec 4 & Sec 9",
        text=(
            "No state money-lender shall carry on the business of money-lending in Maharashtra "
            "unless he holds a valid licence (mh_licence_number). Nothing in this Act shall apply "
            "to a scheduled bank or non-banking financial company regulated by the Reserve Bank of India."
        ),
    ),
    BenchmarkClauseSpec(
        rule_id="MH_MLA_2014_SEC31",
        jurisdiction="MH",
        domain_pack="STATE_MONEY_LENDING",
        title="Maharashtra Money-Lending (Regulation) Act, 2014",
        citation_ref="MH_MLA_2014 Sec 31",
        text=(
            "No state money-lender regulated under the Act in Maharashtra shall charge interest "
            "exceeding the notified annual interest rate ceiling of 18.0 percent per annum unless "
            "regulated by the Reserve Bank of India."
        ),
    ),
    BenchmarkClauseSpec(
        rule_id="MH_SHOPS_2017_SEC6",
        jurisdiction="MH",
        domain_pack="STATE_LABOUR",
        title="Maharashtra Shops and Establishments Act, 2017",
        citation_ref="MH_SHOPS_2017 Sec 6",
        text=(
            "Every commercial establishment in Maharashtra employing 10 or more workers "
            "(worker_count >= 10) shall apply for registration within 60 days from the date of "
            "commencement of business (registration_application_date within 60 days of commencement_date)."
        ),
    ),
    BenchmarkClauseSpec(
        rule_id="MH_SHOPS_2017_SEC12",
        jurisdiction="MH",
        domain_pack="STATE_LABOUR",
        title="Maharashtra Shops and Establishments Act, 2017",
        citation_ref="MH_SHOPS_2017 Sec 12",
        text=(
            "An adult worker employed in any commercial establishment in Maharashtra shall not be "
            "required or allowed to work for more than 9 hours on any single day (daily_work_hours <= 9)."
        ),
    ),
]


def _host_used_ram_mb() -> int:
    info: dict[str, int] = {}
    for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if len(parts) >= 2:
            info[parts[0].rstrip(":")] = int(parts[1])
    total = info.get("MemTotal", 0)
    avail = info.get("MemAvailable", 0)
    return max(0, (total - avail) // 1024)


def _gpu_used_vram_mb() -> int | None:
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            text=True,
            timeout=5,
        ).strip()
        return int(out.splitlines()[0].strip()) if out else None
    except Exception:
        return None


def main() -> int:
    ollama_url = os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
    model_name = os.environ.get("OLLAMA_MODEL", "qwen2.5:7b")

    # Verify Ollama reachability and model availability without pulling any model
    tags = httpx.get(f"{ollama_url}/api/tags", timeout=10.0)
    tags.raise_for_status()
    models = [m["name"] for m in tags.json().get("models", [])]
    if not any(m == model_name or m.startswith(model_name) for m in models):
        print(f"ERROR: Requested model {model_name} not present in {models}", file=sys.stderr)
        return 1

    ram_start = _host_used_ram_mb()
    vram_start = _gpu_used_vram_mb()

    # Phase A: Sequential PDF extraction in disposable worker (ProcessPoolExecutor max_tasks_per_child=1)
    t_doc_start = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = Path(tmpdir) / "statute_pack.pdf"
        c = canvas.Canvas(str(pdf_path))
        y = 760
        for idx, spec in enumerate(CLAUSE_SPECS, start=1):
            c.drawString(48, y, f"Section {idx} {spec.citation_ref}: {spec.text[:95]}")
            y -= 28
        c.save()

        extracted = extract_document(
            source_type="pdf",
            file_path=str(pdf_path),
            artifacts_path=str((ROOT / "models" / "docling").resolve()),
        )
    doc_elapsed = round(time.perf_counter() - t_doc_start, 2)
    segmented_preview = segment_clauses(extracted.markdown_text, default_citation_ref="STATUTE_PACK")
    ram_after_docling = _host_used_ram_mb()

    # Phase B: Sequential qwen2.5:7b IRAC -> RuleNode AST + DeoGen compilation (keep_alive=0)
    settings = Settings(
        COMPLIANCE_LLM_MODE="AIRGAPPED",
        LLM_PROVIDER="ollama",
        OLLAMA_BASE_URL=ollama_url,
        OLLAMA_MODEL=model_name,
        OLLAMA_KEEP_ALIVE=0,
        LLM_REQUEST_TIMEOUT_S=90.0,
    )

    artifacts = []
    per_clause_rows = []
    peak_ram = max(ram_start, ram_after_docling)
    peak_vram = vram_start or 0

    for idx, spec in enumerate(CLAUSE_SPECS, start=1):
        clause = SegmentedClause(
            clause_id=f"C{idx}",
            citation_ref=spec.citation_ref,
            source_text=spec.text,
        )
        t0 = time.perf_counter()
        art = compile_clause_with_repair(
            clause,
            jurisdiction=spec.jurisdiction,
            title=spec.title,
            settings=settings,
            max_repair_attempts=10,
            unload_after=(idx == len(CLAUSE_SPECS)),
        )
        dt = round(time.perf_counter() - t0, 2)
        ram_now = _host_used_ram_mb()
        vram_now = _gpu_used_vram_mb()
        peak_ram = max(peak_ram, ram_now)
        if vram_now is not None:
            peak_vram = max(peak_vram, vram_now)

        artifacts.append(art)
        per_clause_rows.append(
            f"| `{spec.rule_id}` | `{spec.jurisdiction}` | {art.schema_valid} | "
            f"{art.round_trip_ok} | {art.repair_attempts} | {len(art.deo_gen_fixtures)} | "
            f"{dt:.2f}s |"
        )
        print(
            f"[{spec.rule_id}] schema_valid={art.schema_valid} round_trip={art.round_trip_ok} "
            f"repairs={art.repair_attempts} fixtures={len(art.deo_gen_fixtures)} time={dt:.2f}s",
            flush=True,
        )

    scorecard = score_compiled_clauses(artifacts)
    ram_end = _host_used_ram_mb()

    # Check ollama ps after keep_alive=0
    ps_resp = httpx.get(f"{ollama_url}/api/ps", timeout=5.0)
    ps_models = [m.get("name") for m in ps_resp.json().get("models", [])] if ps_resp.is_success else []

    OUT_MD.parent.mkdir(parents=True, exist_ok=True)
    report = f"""# Multi-Law Compile-Accuracy & 16 GB Choreography Baseline (`TASK-102`)

- **Model**: `{model_name}` ONLY (`OLLAMA_KEEP_ALIVE=0`)
- **Docling Phase (`ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1)`)**: {doc_elapsed:.2f}s, extracted {extracted.char_count} chars / {len(segmented_preview)} segments before Ollama loaded
- **Host RAM (MiB)**: baseline={ram_start}, post-Docling={ram_after_docling}, peak={peak_ram}, post-compile={ram_end}
- **GPU VRAM peak (MiB)**: {peak_vram} (`ollama ps` after `keep_alive=0`: `{ps_models}`)

## 5-Metric Compile Scorecard

| Metric | Measured Value | Target |
|---|---:|---|
| `total_clauses` | {scorecard.total_clauses} | 6 |
| `schema_valid_rate` | {scorecard.schema_valid_rate:.4f} | >= 0.90 |
| `ast_round_trip_rate` | {scorecard.ast_round_trip_rate:.4f} | 1.00 |
| `boundary_fixture_pass_rate` | {scorecard.boundary_fixture_pass_rate:.4f} | >= 0.70 (baseline floor) |
| `citation_groundedness_rate` | {scorecard.citation_groundedness_rate:.4f} | >= 0.80 |
| `human_edit_distance_ratio` | {scorecard.human_edit_distance_ratio:.4f} | Initialized pre-review (computed on approval) |

## Per-Clause Results (`qwen2.5:7b`)

| Rule ID | Jurisdiction | Schema Valid | Round-Trip OK | Attempts | DeoGen Fixtures | Wall Time |
|---|---|---:|---:|---:|---:|---:|
{chr(10).join(per_clause_rows)}
"""
    OUT_MD.write_text(report, encoding="utf-8")
    print(f"Wrote {OUT_MD}")
    print(report)
    return 0 if scorecard.schema_valid_rate >= 0.80 else 1


if __name__ == "__main__":
    raise SystemExit(main())

