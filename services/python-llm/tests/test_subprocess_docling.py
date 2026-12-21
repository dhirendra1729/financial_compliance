from __future__ import annotations

from pathlib import Path

from reportlab.pdfgen import canvas

from app.compiler.clause_segmenter import segment_clauses
from app.ingestion.subprocess_docling import extract_document, extract_html, extract_text


def test_html_extraction_strips_scripts_and_styles() -> None:
    html = """
    <html><head><style>body { color: red; }</style><script>alert(1);</script></head>
    <body><h1>Section 4 Registration</h1><p>Every money-lender shall obtain a licence.</p></body></html>
    """
    doc = extract_html(html)
    assert doc.source_type == "html"
    assert "alert(1)" not in doc.markdown_text
    assert "Section 4 Registration" in doc.markdown_text
    assert "obtain a licence" in doc.markdown_text


def test_clause_segmenter_splits_regulatory_sections() -> None:
    text = """Section 4 Registration of Money-Lenders
No money-lender shall carry on the business of money-lending except in the area for which he holds a valid licence.

Section 9 Exemption for Reserve Bank Regulated Entities
Nothing in this Act shall apply to a bank or non-banking financial company regulated by the Reserve Bank of India.
"""
    extracted = extract_text(text)
    clauses = segment_clauses(extracted.markdown_text, default_citation_ref="MH_MLA_2014")
    assert len(clauses) == 2
    assert clauses[0].clause_id == "C1"
    assert "Section 4" in clauses[0].citation_ref
    assert "valid licence" in clauses[0].source_text
    assert "Section 9" in clauses[1].citation_ref


def test_subprocess_docling_extracts_pdf_in_disposable_worker(tmp_path: Path) -> None:
    pdf_path = tmp_path / "mini_statute.pdf"
    c = canvas.Canvas(str(pdf_path))
    c.drawString(72, 720, "Section 4 No money-lender shall operate without a valid licence.")
    c.save()

    repo_models = (Path(__file__).resolve().parents[3] / "models" / "docling").resolve()
    doc = extract_document(
        source_type="pdf",
        file_path=str(pdf_path),
        artifacts_path=str(repo_models),
        allowed_ingest_dir=str(tmp_path),
    )
    assert doc.extraction_backend == "docling_subprocess"
    assert "money-lender" in doc.markdown_text.lower()

