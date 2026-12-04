from __future__ import annotations

import secrets
from dataclasses import dataclass


@dataclass(frozen=True)
class DatamarkedDocument:
    boundary_token: str
    spotlight_char: str
    datamarked_text: str


def apply_randomized_datamarking(raw_text: str, *, max_chars: int = 12000) -> DatamarkedDocument:
    """Wrap untrusted document text with a per-call boundary and word spotlighting marker (Microsoft Spotlighting)."""
    token = f"UNTRUSTED_DOC_{secrets.token_hex(4)}"
    spotlight = secrets.choice(["\u2021", "^", "|"])
    clipped = (raw_text or "")[:max_chars]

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
    )

