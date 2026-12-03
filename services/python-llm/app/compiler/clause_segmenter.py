from __future__ import annotations

import re
from dataclasses import dataclass

_HEADING_RE = re.compile(
    r"^(?:#{1,4}\s+)?(?:(?:Section|Sec\.|Clause|Rule|Reg(?:ulation)?|Para(?:graph)?|Annex)\s+[A-Za-z0-9.\-()]+[^\n]*)",
    re.IGNORECASE | re.MULTILINE,
)


@dataclass(frozen=True)
class SegmentedClause:
    clause_id: str
    citation_ref: str
    source_text: str


def segment_clauses(
    markdown_text: str,
    *,
    default_citation_ref: str = "UNSPECIFIED",
    max_clause_chars: int = 1800,
) -> list[SegmentedClause]:
    """Deterministically splits regulatory text into reviewable legal clauses."""
    text = (markdown_text or "").strip()
    if not text:
        return []

    matches = list(_HEADING_RE.finditer(text))
    if not matches:
        paragraphs = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
        return [
            SegmentedClause(
                clause_id=f"C{idx + 1}",
                citation_ref=default_citation_ref if idx == 0 else f"{default_citation_ref}#P{idx + 1}",
                source_text=para[:max_clause_chars],
            )
            for idx, para in enumerate(paragraphs)
        ]

    clauses: list[SegmentedClause] = []
    for idx, m in enumerate(matches):
        start = m.start()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        chunk = text[start:end].strip()
        heading = m.group(0).lstrip("#").strip()
        if not chunk:
            continue
        citation = heading[:120] if heading else default_citation_ref
        clauses.append(
            SegmentedClause(
                clause_id=f"C{len(clauses) + 1}",
                citation_ref=citation,
                source_text=chunk[:max_clause_chars],
            )
        )
    return clauses

