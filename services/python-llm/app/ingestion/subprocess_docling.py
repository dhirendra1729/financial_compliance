from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from bs4 import BeautifulSoup

from app.config import get_settings
from app.ingestion.pdf_security_audit import pre_flatten_pdf_audit


class InvalidFilePathError(ValueError):
    """Raised when a caller supplies a file_path escaping ALLOWED_INGEST_DIR (GAP-07)."""


def resolve_allowed_ingest_path(
    file_path: str,
    allowed_ingest_dir: str | Path,
) -> Path:
    """Resolve file_path and verify it stays strictly within allowed_ingest_dir (no traversal/symlink escape)."""
    if not file_path or not file_path.strip() or "\x00" in file_path:
        raise InvalidFilePathError("INVALID_FILE_PATH: file_path must be a non-empty valid path")

    allowed_root = Path(allowed_ingest_dir).expanduser().resolve(strict=False)
    raw_path = Path(file_path).expanduser()
    candidate = raw_path if raw_path.is_absolute() else (allowed_root / raw_path)
    resolved = candidate.resolve(strict=False)

    if not resolved.is_relative_to(allowed_root) or resolved == allowed_root:
        raise InvalidFilePathError(
            "INVALID_FILE_PATH: file_path must reside strictly inside ALLOWED_INGEST_DIR"
        )
    if resolved.exists() and resolved.is_dir():
        raise InvalidFilePathError("INVALID_FILE_PATH: directory paths are not permitted")
    return resolved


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
    allowed_ingest_dir: str | Path | None = None,
) -> ExtractedDocument:
    normalized_type = (source_type or "text").strip().lower()
    resolved_file: Path | None = None
    if file_path is not None and file_path.strip():
        ingest_root = (
            allowed_ingest_dir
            if allowed_ingest_dir is not None
            else get_settings().allowed_ingest_dir
        )
        resolved_file = resolve_allowed_ingest_path(file_path, ingest_root)

    if normalized_type == "html":
        html = raw_content
        if not html and resolved_file is not None:
            html = resolved_file.read_text(encoding="utf-8")
        return extract_html(html or "")

    if normalized_type == "pdf":
        if resolved_file is None:
            raise ValueError("file_path is required when source_type='pdf'")
        if not resolved_file.exists():
            raise FileNotFoundError(f"PDF file not found: {resolved_file}")

        sec = pre_flatten_pdf_audit(resolved_file)
        with ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1) as pool:
            future = pool.submit(
                _extract_pdf_in_worker,
                str(resolved_file),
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
    if not text and resolved_file is not None:
        text = resolved_file.read_text(encoding="utf-8")
    return extract_text(text or "")
