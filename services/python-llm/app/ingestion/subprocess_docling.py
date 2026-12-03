from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from bs4 import BeautifulSoup


@dataclass(frozen=True)
class ExtractedDocument:
    source_type: Literal["pdf", "html", "text"]
    markdown_text: str
    char_count: int
    page_count: int
    extraction_backend: str


def _extract_pdf_in_worker(pdf_path: str, artifacts_path: str) -> tuple[str, int]:
    """Run Docling in a disposable worker process so PyTorch/OCR allocations exit with the child."""
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    pipeline_options = PdfPipelineOptions(artifacts_path=artifacts_path)
    converter = DocumentConverter(
        format_options={
            InputFormat.PDF: PdfFormatOption(pipeline_options=pipeline_options),
        }
    )
    result = converter.convert(pdf_path)
    markdown_text = result.document.export_to_markdown()
    page_count = len(getattr(result.document, "pages", {}) or {})
    return markdown_text, max(1, page_count)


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
        with ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1) as pool:
            future = pool.submit(_extract_pdf_in_worker, str(resolved), artifacts_path)
            markdown_text, page_count = future.result(timeout=180)
        return ExtractedDocument(
            source_type="pdf",
            markdown_text=markdown_text,
            char_count=len(markdown_text),
            page_count=page_count,
            extraction_backend="docling_subprocess",
        )

    text = raw_content
    if not text and file_path:
        text = Path(file_path).read_text(encoding="utf-8")
    return extract_text(text or "")

