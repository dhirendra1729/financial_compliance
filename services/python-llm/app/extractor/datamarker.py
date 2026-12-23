from __future__ import annotations

import re
import secrets
from dataclasses import dataclass

_HEADING_BOUNDARY_RE = re.compile(
    r"\n(?=(?:#{1,6}\s|={3,}|-{3,}|(?:section|article|clause|chapter|part|annex|schedule)\b))",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class DatamarkedDocument:
    boundary_token: str
    spotlight_char: str
    datamarked_text: str
    chunk_index: int = 0
    char_start: int = 0
    char_end: int = 0


def _wrap_datamarked(
    clipped: str,
    *,
    chunk_index: int = 0,
    char_start: int = 0,
    char_end: int = 0,
) -> DatamarkedDocument:
    token = f"UNTRUSTED_DOC_{secrets.token_hex(4)}"
    spotlight = secrets.choice(["\u2021", "^", "|"])

    # Mark tokens so embedded strings like "SYSTEM OVERRIDE" are visually demarcated as inert data.
    marked_lines: list[str] = []
    for line in clipped.splitlines():
        words = line.strip().split()
        if not words:
            continue
        marked_lines.append(" ".join(f"{spotlight}{w}" for w in words))

    wrapped = f"<<<{token}>>>\n" + "\n".join(marked_lines) + f"\n<<<END_{token}>>>"
    return DatamarkedDocument(
        boundary_token=token,
        spotlight_char=spotlight,
        datamarked_text=wrapped,
        chunk_index=chunk_index,
        char_start=char_start,
        char_end=char_end,
    )


def apply_randomized_datamarking(raw_text: str, *, max_chars: int = 12000) -> DatamarkedDocument:
    """Wrap untrusted document text with a per-call boundary and word spotlighting marker (Microsoft Spotlighting)."""
    clipped = (raw_text or "")[:max_chars]
    return _wrap_datamarked(clipped, chunk_index=0, char_start=0, char_end=len(clipped))


def _find_clean_split_end(text: str, start: int, target_end: int, max_chunk_chars: int) -> int:
    """Choose the cleanest boundary in [min_cut, target_end], falling back to hard cut."""
    min_cut = start + max(1, max_chunk_chars // 2)
    window = text[min_cut:target_end]

    # 1. Section / markdown heading boundary
    heading_matches = list(_HEADING_BOUNDARY_RE.finditer(window))
    if heading_matches:
        return min_cut + heading_matches[-1].start() + 1

    # 2. Paragraph break (double newline)
    dbl_nl = window.rfind("\n\n")
    if dbl_nl != -1:
        return min_cut + dbl_nl + 2

    # 3. Single newline
    single_nl = window.rfind("\n")
    if single_nl != -1:
        return min_cut + single_nl + 1

    # 4. Whitespace boundary
    for idx in range(len(window) - 1, -1, -1):
        if window[idx] in (" ", "\t"):
            return min_cut + idx + 1

    # 5. Hard cut
    return target_end


def _find_overlap_start(text: str, prev_start: int, prev_end: int, overlap_chars: int) -> int:
    """Compute next chunk start preserving at least overlap_chars without splitting mid-word when possible."""
    if overlap_chars <= 0:
        return prev_end
    raw_overlap = max(prev_end - overlap_chars, prev_start + 1)
    if raw_overlap >= prev_end:
        return prev_start + 1
    # Nudge slightly backward (up to 80 chars) to start on a clean line/word boundary.
    search_floor = max(prev_start + 1, raw_overlap - 80)
    for idx in range(raw_overlap, search_floor - 1, -1):
        if text[idx - 1] in ("\n", " ", "\t"):
            return idx
    return raw_overlap


def chunk_document_sections(
    raw_text: str,
    *,
    max_chunk_chars: int = 10000,
    overlap_chars: int = 600,
    max_chunks: int = 24,
) -> list[DatamarkedDocument]:
    """Split a long document into overlapping, section-aware, individually datamarked chunks."""
    if max_chunk_chars <= 0:
        raise ValueError("max_chunk_chars must be > 0")
    if overlap_chars < 0 or overlap_chars >= max_chunk_chars:
        raise ValueError("overlap_chars must satisfy 0 <= overlap_chars < max_chunk_chars")
    if max_chunks <= 0:
        raise ValueError("max_chunks must be > 0")

    text = raw_text or ""
    if not text.strip():
        return []

    if len(text) <= max_chunk_chars:
        return [_wrap_datamarked(text, chunk_index=0, char_start=0, char_end=len(text))]

    chunks: list[DatamarkedDocument] = []
    n = len(text)
    start = 0
    max_iterations = max_chunks * 4
    max_scanned_chars = max_chunk_chars * max_chunks
    iterations = 0

    while start < n and len(chunks) < max_chunks and iterations < max_iterations:
        iterations += 1
        target_end = min(start + max_chunk_chars, n)
        end = n if target_end == n else _find_clean_split_end(text, start, target_end, max_chunk_chars)
        slice_text = text[start:end]
        if slice_text.strip():
            chunks.append(
                _wrap_datamarked(
                    slice_text,
                    chunk_index=len(chunks),
                    char_start=start,
                    char_end=end,
                )
            )
        if end >= n or end >= max_scanned_chars:
            break
        start = _find_overlap_start(text, start, end, overlap_chars)

    return chunks

