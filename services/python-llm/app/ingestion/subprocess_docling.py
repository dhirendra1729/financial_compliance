from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from bs4 import BeautifulSoup

from app.ingestion.pdf_security_audit import pre_flatten_pdf_audit


@dataclass(frozen=True)
class ExtractedDocument:
    source_type: Literal["pdf", "html", "text"]
    markdown_text: str
    char_count: int
    page_count: int
    extraction_backend: str
    ipi_flags: list[str] = field(default_factory=list)


def _extract_pdf_in_worker(
    pdf_path: str, artifacts_path: str, *, do_ocr: bool = False
) -> tuple[str, int, str]:
    """Run Docling in a disposable worker process with offline artifacts, RapidOCR, and PyPdfium fallback."""
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

    from docling.backend.pypdfium2_backend import PyPdfiumDocumentBackend
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    def _resolve_artifacts_dir(raw_path: str) -> str | None:
        candidates = [
            Path(raw_path).expanduser(),
            Path(__file__).resolve().parents[4] / "models" / "docling",
        ]
        for cand in candidates:
            if cand.exists() and any(cand.iterdir()):
                return str(cand.resolve())
        return None

    resolved_artifacts = _resolve_artifacts_dir(artifacts_path)

    def _run_convert(use_pypdfium: bool) -> tuple[str, int]:
        opts = PdfPipelineOptions(
            artifacts_path=resolved_artifacts,
            do_ocr=do_ocr,
            do_table_structure=True,
            do_formula_enrichment=False,
            do_picture_description=False,
            generate_page_images=False,
        )
        if do_ocr:
            opts.ocr_options = RapidOcrOptions()
        pdf_opt = (
            PdfFormatOption(pipeline_options=opts, backend=PyPdfiumDocumentBackend)
            if use_pypdfium
            else PdfFormatOption(pipeline_options=opts)
        )
        converter = DocumentConverter(format_options={InputFormat.PDF: pdf_opt})
        result = converter.convert(pdf_path)
        try:
            markdown_text = result.document.export_to_markdown()
            page_count = len(getattr(result.document, "pages", {}) or {})
        finally:
            if hasattr(result, "input") and result.input is not None:
                result.input.release()
        return markdown_text, max(1, page_count)

    try:
        md, pages = _run_convert(use_pypdfium=False)
        return md, pages, "docling_subprocess_ocr" if do_ocr else "docling_subprocess"
    except Exception:
        md, pages = _run_convert(use_pypdfium=True)
        return md, pages, "docling_pypdfium_fallback"


def extract_html(html_content: str) -> ExtractedDocument:
    soup = BeautifulSoup(html_content or "", "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    lines = [line.strip() for line in soup.get_text(separator="\n").splitlines()]
    clean = "\n".join(line for line in lines if line)
    return ExtractedDocument(
        source_type="html",
        markdown_text=clean,
        char_count=len(clean),
        page_count=1,
        extraction_backend="beautifulsoup4",
    )


def extract_text(raw_text: str) -> ExtractedDocument:
    lines = [line.rstrip() for line in (raw_text or "").splitlines()]
    clean = "\n".join(lines).strip()
    return ExtractedDocument(
        source_type="text",
        markdown_text=clean,
        char_count=len(clean),
        page_count=1,
        extraction_backend="plain_text",
    )


def extract_document(
    *,
    source_type: str,
    raw_content: str | None = None,
    file_path: str | None = None,
    artifacts_path: str = "./models/docling",
) -> ExtractedDocument:
    normalized_type = (source_type or "text").strip().lower()
    if normalized_type == "html":
        html = raw_content
        if not html and file_path:
            html = Path(file_path).read_text(encoding="utf-8")
        return extract_html(html or "")

    if normalized_type == "pdf":
        if not file_path:
            raise ValueError("file_path is required when source_type='pdf'")
        resolved = Path(file_path).expanduser().resolve()
        if not resolved.exists():
            raise FileNotFoundError(f"PDF file not found: {resolved}")

        sec = pre_flatten_pdf_audit(resolved)
        with ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1) as pool:
            future = pool.submit(
                _extract_pdf_in_worker,
                str(resolved),
                artifacts_path,
                do_ocr=sec.needs_ocr,
            )
            markdown_text, page_count, backend = future.result(timeout=180)
        return ExtractedDocument(
            source_type="pdf",
            markdown_text=markdown_text,
            char_count=len(markdown_text),
            page_count=page_count,
            extraction_backend=backend,
            ipi_flags=sec.ipi_flags,
        )

    text = raw_content
    if not text and file_path:
        text = Path(file_path).read_text(encoding="utf-8")
    return extract_text(text or "")
