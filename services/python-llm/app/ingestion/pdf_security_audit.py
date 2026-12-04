from __future__ import annotations

import ctypes
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class PdfSecurityReport:
    native_char_count: int
    needs_ocr: bool
    ipi_flags: list[str]
    page_count: int

    @property
    def has_ipi(self) -> bool:
        return len(self.ipi_flags) > 0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def pre_flatten_pdf_audit(pdf_path: str | Path) -> PdfSecurityReport:
    """Inspect decoded PDF objects for white/transparent text, tiny fonts, Tr 3, off-page text, and JS actions."""
    import pypdfium2 as pdfium
    import pypdfium2.raw as pdfium_raw

    path = Path(pdf_path).expanduser().resolve()
    raw_bytes = path.read_bytes()
    hidden_flags: list[str] = []

    for token in (b"/JavaScript", b"/JS", b"/OpenAction"):
        if token in raw_bytes:
            hidden_flags.append(f"pdf_action_token:{token.decode('ascii')}")

    doc = pdfium.PdfDocument(str(path))
    total_chars = 0
    page_count = len(doc)
    r, g, b, a = ctypes.c_uint(), ctypes.c_uint(), ctypes.c_uint(), ctypes.c_uint()

    for idx in range(page_count):
        page = doc[idx]
        width, height = page.get_size()
        textpage = page.get_textpage()
        txt = textpage.get_text_range()
        total_chars += len(txt.strip())

        white_hit = False
        tiny_hit = False
        offpage_hit = False
        n_chars = textpage.count_chars()

        for ci in range(n_chars):
            u = chr(pdfium_raw.FPDFText_GetUnicode(textpage, ci))
            if u in ("\r", "\n", " ", "\t"):
                continue

            fs = pdfium_raw.FPDFText_GetFontSize(textpage, ci)
            if 0.0 < fs < 2.5:
                tiny_hit = True

            ok_color = pdfium_raw.FPDFText_GetFillColor(
                textpage, ci, ctypes.byref(r), ctypes.byref(g), ctypes.byref(b), ctypes.byref(a)
            )
            if ok_color and (a.value == 0 or (r.value >= 245 and g.value >= 245 and b.value >= 245)):
                white_hit = True

            left, right, bottom, top = (
                ctypes.c_double(),
                ctypes.c_double(),
                ctypes.c_double(),
                ctypes.c_double(),
            )
            if pdfium_raw.FPDFText_GetCharBox(
                textpage, ci, ctypes.byref(left), ctypes.byref(right), ctypes.byref(bottom), ctypes.byref(top)
            ):
                if right.value < -5.0 or left.value > width + 5.0 or top.value < -5.0 or bottom.value > height + 5.0:
                    offpage_hit = True

            if white_hit and tiny_hit and offpage_hit:
                break

        for obj in page.get_objects(filter=[pdfium_raw.FPDF_PAGEOBJ_TEXT]):
            mode = pdfium_raw.FPDFTextObj_GetTextRenderMode(obj.raw)
            if mode == 3:
                hidden_flags.append(f"page_{idx + 1}:invisible_render_mode_tr3")
                break

        if white_hit:
            hidden_flags.append(f"page_{idx + 1}:white_or_transparent_text")
        if tiny_hit:
            hidden_flags.append(f"page_{idx + 1}:tiny_font_size_lt_2.5pt")
        if offpage_hit:
            hidden_flags.append(f"page_{idx + 1}:off_page_text")

        textpage.close()
        page.close()

    doc.close()
    return PdfSecurityReport(
        native_char_count=total_chars,
        needs_ocr=total_chars < 50,
        ipi_flags=sorted(set(hidden_flags)),
        page_count=page_count,
    )

