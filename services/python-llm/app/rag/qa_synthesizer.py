"""Grounded Employee Q&A synthesis and fail-closed deterministic citation validation."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.config import Settings

_CIT_PATTERN = re.compile(r"\[CIT:([A-Za-z0-9_.:-]+)\]")
_RULE_TOKEN_PATTERN = re.compile(r"\b(?:RBI_KFS|KFS-RULE-\d+|MH_MLA_[A-Z0-9_]+|MH_SHOPS_[A-Z0-9_]+|ITEST_[A-Z0-9_]+)\b")


@dataclass(slots=True)
class RetrievedChunkInput:
    chunk_id: str
    source_kind: str
    tenant_id: str
    rule_id: str | None
    rule_status: str
    valid_from: str | None
    valid_to: str | None
    section_title: str
    content: str
    rrf_score: float = 0.0
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class CitationRef:
    chunk_id: str
    rule_id: str | None
    section_title: str
    rule_status: str
    valid_from: str | None
    excerpt: str


@dataclass(slots=True)
class SynthesisResult:
    answer: str
    grounded: bool
    refusal_reason: str | None
    citations: list[CitationRef]
    cited_chunk_ids: list[str]
    model_used: str


def validate_citations(
    answer_text: str,
    chunks: list[RetrievedChunkInput],
) -> tuple[bool, str | None, list[str]]:
    """Verify every [CIT:<chunkId>] and rule token in answer_text maps strictly to retrieved chunks."""
    if not chunks:
        return False, "NO_APPLICABLE_GROUNDED_CHUNKS", []

    if "[UNGROUNDED]" in answer_text:
        return False, "INSUFFICIENT_GROUNDED_EVIDENCE", []

    chunk_map = {c.chunk_id: c for c in chunks}
    cited_ids = _CIT_PATTERN.findall(answer_text)
    if not cited_ids:
        return False, "MISSING_CITATION_TAGS", []

    deduped_ids: list[str] = []
    seen: set[str] = set()
    for cid in cited_ids:
        if cid not in chunk_map:
            return False, f"HALLUCINATED_CITATION_ID:{cid}", []
        if cid not in seen:
            seen.add(cid)
            deduped_ids.append(cid)

    allowed_rule_ids = {c.rule_id for c in chunks if c.rule_id}
    for rule_tok in _RULE_TOKEN_PATTERN.findall(answer_text):
        if rule_tok not in allowed_rule_ids:
            return False, f"UNRETRIEVED_RULE_CITATION:{rule_tok}", []

    return True, None, deduped_ids


def _synthesize_extractive(
    question: str,
    as_of_date: str | None,
    chunks: list[RetrievedChunkInput],
) -> str:
    top_chunks = chunks[:3]
    lines = []
    if as_of_date:
        lines.append(f"Based on verified records effective on {as_of_date}:")
    for ch in top_chunks:
        label = ch.rule_id or ch.section_title or ch.source_kind
        excerpt = " ".join(ch.content.strip().split())
        if len(excerpt) > 260:
            excerpt = excerpt[:257].rstrip() + "..."
        lines.append(
            f"- **{label}** ({ch.source_kind}, status `{ch.rule_status}`): {excerpt} [CIT:{ch.chunk_id}]"
        )
    return "\n".join(lines)


def _call_ollama_grounded(
    question: str,
    as_of_date: str | None,
    chunks: list[RetrievedChunkInput],
    settings: Settings,
) -> str:
    context_blocks = []
    for ch in chunks[:5]:
        context_blocks.append(
            f"[chunkId={ch.chunk_id} | kind={ch.source_kind} | status={ch.rule_status} | "
            f"ruleId={ch.rule_id or 'POLICY'} | section={ch.section_title} | validFrom={ch.valid_from}]\n"
            f"{ch.content}"
        )

    system_prompt = (
        "You are an enterprise Indian compliance Q&A assistant. Answer ONLY from the provided context chunks. "
        "Every factual statement MUST include an inline tag [CIT:<chunkId>] matching an exact chunkId from context. "
        "Do NOT invent numbers, rule names, or dates. If the context does not answer the question, output exactly [UNGROUNDED]."
    )
    user_prompt = (
        f"As-Of Date: {as_of_date or 'CURRENT_DATE'}\n"
        f"Question: {question}\n\n"
        f"Retrieved Context:\n" + "\n\n".join(context_blocks)
    )

    payload = {
        "model": settings.ollama_model,
        "stream": False,
        "keep_alive": 0,
        "options": {"temperature": 0.0, "num_ctx": 8192},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    url = settings.ollama_base_url.rstrip("/") + "/api/chat"
    with httpx.Client(timeout=45.0) as client:
        resp = client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return (data.get("message") or {}).get("content", "").strip()


def synthesize_grounded_answer(
    question: str,
    as_of_date: str | None,
    chunks: list[RetrievedChunkInput],
    settings: Settings,
    use_llm: bool = False,
) -> SynthesisResult:
    """Synthesize a citation-locked compliance answer and validate every citation deterministically."""
    if not chunks:
        return SynthesisResult(
            answer=(
                "No applicable active or date-matched regulatory/policy clauses were retrieved "
                "for your tenant, role, and effective date. Cannot provide an ungrounded answer."
            ),
            grounded=False,
            refusal_reason="NO_APPLICABLE_GROUNDED_CHUNKS",
            citations=[],
            cited_chunk_ids=[],
            model_used="fail-closed-guard",
        )

    model_used = "deterministic-extractive"
    candidate_answer: str | None = None

    if use_llm:
        try:
            candidate_answer = _call_ollama_grounded(question, as_of_date, chunks, settings)
            model_used = settings.ollama_model
        except Exception:
            candidate_answer = None

    if not candidate_answer:
        candidate_answer = _synthesize_extractive(question, as_of_date, chunks)
        model_used = "deterministic-extractive"

    ok, reason, cited_ids = validate_citations(candidate_answer, chunks)
    if not ok:
        # Fail closed when LLM hallucinations occur; try deterministic extractive fallback unless chunk list empty
        if model_used != "deterministic-extractive":
            fallback_ans = _synthesize_extractive(question, as_of_date, chunks)
            fb_ok, fb_reason, fb_ids = validate_citations(fallback_ans, chunks)
            if fb_ok:
                candidate_answer = fallback_ans
                cited_ids = fb_ids
                model_used = "deterministic-extractive-fallback"
                ok = True
                reason = None
            else:
                reason = fb_reason or reason

    if not ok:
        return SynthesisResult(
            answer=(
                "Answer withheld because generated claims could not be deterministically grounded "
                f"in retrieved policy/regulatory citations ({reason})."
            ),
            grounded=False,
            refusal_reason=reason,
            citations=[],
            cited_chunk_ids=[],
            model_used=model_used,
        )

    chunk_map = {c.chunk_id: c for c in chunks}
    citations = [
        CitationRef(
            chunk_id=cid,
            rule_id=chunk_map[cid].rule_id,
            section_title=chunk_map[cid].section_title,
            rule_status=chunk_map[cid].rule_status,
            valid_from=chunk_map[cid].valid_from,
            excerpt=" ".join(chunk_map[cid].content.strip().split())[:220],
        )
        for cid in cited_ids
    ]

    return SynthesisResult(
        answer=candidate_answer,
        grounded=True,
        refusal_reason=None,
        citations=citations,
        cited_chunk_ids=cited_ids,
        model_used=model_used,
    )

