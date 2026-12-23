"""Grounded Employee Q&A synthesis and fail-closed deterministic citation validation."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from app.config import Settings
from app.gateway.dispatcher import DispatchContext, LlmGatewayError, invoke_structured_chat

_CIT_PATTERN = re.compile(r"\[CIT:([A-Za-z0-9_.:-]+)\]")
_SHORT_CIT_PATTERN = re.compile(r"\[(?:CIT:)?S(\d+)\]", re.IGNORECASE)
_MULTI_SHORT_CIT_PATTERN = re.compile(r"\[S\d+(?:\s*,\s*S\d+)+\]", re.IGNORECASE)
_MAX_KNOWN_RULE_IDS = 500
_MAX_RULE_ID_LEN = 128
_LEGACY_RULE_PREFIX_PATTERN = re.compile(
    r"(?<![A-Za-z0-9_-])(?:"
    r"RBI_KFS(?:_[A-Z0-9]+)*|"
    r"KFS-RULE-\d+|"
    r"MH_MLA_[A-Z0-9_]+|"
    r"MH_SHOPS_[A-Z0-9_]+|"
    r"ITEST_[A-Z0-9_]+|"
    r"US_CFPB_[A-Z0-9_]+|"
    r"EU_CCD2?_[A-Z0-9_]+"
    r")(?![A-Za-z0-9_-])"
)
_GENERIC_RULE_TOKEN_PATTERN = re.compile(
    r"(?<![A-Za-z0-9_-])(?=[A-Z0-9_-]*\d)[A-Z]{2,}(?:[-_][A-Z0-9]+){2,}(?![A-Za-z0-9_-])"
)
_COMPLIANCE_ASSERTION_PATTERN = re.compile(
    r"(?:"
    r"(?:₹|\$|€|£)\s*\d|"
    r"\b(?:Rs\.?|INR|USD|EUR|GBP|AED|SAR|SGD|rupees?)\s*\d|"
    r"\d+(?:[.,]\d+)?\s*(?:₹|\$|€|£|(?:Rs\.?|INR|USD|EUR|GBP|AED|SAR|SGD|rupees?)\b|"
    r"%|bps\b|basis\s+points?\b|percent\b|days?\b|months?\b|years?\b|hours?\b|"
    r"APR\b|IRR\b|fee\b|fees\b|penalty\b|penalties\b|cap\b|caps\b|limit\b|limits\b|installments?\b|EMIs?\b|EPIs?\b)|"
    r"\b(?:APR|IRR|fee|fees|penalty|penalties|cap|caps|limit|limits|interest|rate|minimum|maximum|max|min|"
    r"cooling[- ]off|withdrawal|validity|tenure|threshold)\b[^.!?\n]{0,24}\d|"
    r"\b(?:allowed|prohibited|forbidden|permitted|required|mandatory|must|shall|may\s+not|cannot|"
    r"exempt|waived|cooling[- ]off|prepayment|foreclosure|grievance|retention|erasure|APR|IRR)\b|"
    r"\b(?:capitali[sz]|consent|disclos|penal)\w*|"
    r"\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|"
    r"sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b"
    r"(?:[-\s]+(?:one|two|three|four|five|six|seven|eight|nine))?\s+"
    r"(?:days?|months?|years?|percent|fees?|charges?|rate)\b|"
    r"ब्याज|जुर्माना|فائدة|غرامة|Zins|Gebühr|Strafe"
    r")",
    re.IGNORECASE,
)


def _compile_known_rule_pattern(known_rule_ids: list[str] | None) -> re.Pattern[str] | None:
    if not known_rule_ids:
        return None
    candidates = sorted(
        {
            rid.strip()
            for rid in known_rule_ids[:_MAX_KNOWN_RULE_IDS]
            if isinstance(rid, str) and 0 < len(rid.strip()) <= _MAX_RULE_ID_LEN
        },
        key=len,
        reverse=True,
    )
    if not candidates:
        return None
    return re.compile(
        r"(?<![A-Za-z0-9_-])(?:"
        + "|".join(re.escape(c) for c in candidates)
        + r")(?![A-Za-z0-9_-])"
    )


def _extract_rule_tokens(
    answer_text: str,
    known_rule_ids: list[str] | None = None,
    *,
    compiled_rule_pattern: re.Pattern[str] | None = None,
) -> list[str]:
    """Detect tenant/catalog rule IDs and structured regulatory code tokens outside [CIT:...] tags."""
    scrubbed = _CIT_PATTERN.sub(" ", answer_text)
    found: list[str] = []
    seen: set[str] = set()

    def _record(token: str) -> None:
        if token and token not in seen:
            seen.add(token)
            found.append(token)

    pattern = compiled_rule_pattern if compiled_rule_pattern is not None else _compile_known_rule_pattern(known_rule_ids)
    if pattern is not None:
        for match in pattern.findall(scrubbed):
            _record(match)

    for match in _LEGACY_RULE_PREFIX_PATTERN.findall(scrubbed):
        _record(match)
    for match in _GENERIC_RULE_TOKEN_PATTERN.findall(scrubbed):
        _record(match)
    return found


def _has_compliance_assertion(
    answer_text: str,
    known_rule_ids: list[str] | None = None,
    *,
    compiled_rule_pattern: re.Pattern[str] | None = None,
) -> bool:
    """Return True if answer text mentions any rule token or compliance assertion."""
    if _extract_rule_tokens(answer_text, known_rule_ids, compiled_rule_pattern=compiled_rule_pattern):
        return True
    scrubbed = _CIT_PATTERN.sub(" ", answer_text)
    return _COMPLIANCE_ASSERTION_PATTERN.search(scrubbed) is not None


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
    *,
    allow_uncited_followup: bool = False,
    known_rule_ids: list[str] | None = None,
    compiled_rule_pattern: re.Pattern[str] | None = None,
) -> tuple[bool, str | None, list[str]]:
    """Verify every [CIT:<chunkId>] and rule token in answer_text maps strictly to retrieved chunks."""
    if "[UNGROUNDED]" in answer_text:
        return False, "INSUFFICIENT_GROUNDED_EVIDENCE", []

    if _SHORT_CIT_PATTERN.search(answer_text) or _MULTI_SHORT_CIT_PATTERN.search(answer_text):
        return False, "UNRESOLVED_CITATION_TAG", []

    effective_pattern = (
        compiled_rule_pattern
        if compiled_rule_pattern is not None
        else _compile_known_rule_pattern(known_rule_ids)
    )

    # Never bypass citation checks when new chunks were retrieved or when the reply asserts
    # any rule token, numeric threshold, or normative compliance statement.
    effective_allow_uncited = (
        allow_uncited_followup
        and (not chunks)
        and (
            not _has_compliance_assertion(
                answer_text,
                known_rule_ids,
                compiled_rule_pattern=effective_pattern,
            )
        )
    )

    if not chunks and not effective_allow_uncited:
        return False, "NO_APPLICABLE_GROUNDED_CHUNKS", []

    chunk_map = {c.chunk_id: c for c in chunks}
    cited_ids = _CIT_PATTERN.findall(answer_text)
    if not cited_ids and not effective_allow_uncited:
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
    if not effective_allow_uncited:
        for rule_tok in _extract_rule_tokens(
            answer_text,
            known_rule_ids,
            compiled_rule_pattern=effective_pattern,
        ):
            if rule_tok not in allowed_rule_ids:
                return False, f"UNRETRIEVED_RULE_CITATION:{rule_tok}", []

    return True, None, deduped_ids


def _resolve_short_citations(answer_text: str, indexed_chunks: list[RetrievedChunkInput]) -> str:
    """Expand compact model citation tags like [S1] or [S1, S2] into canonical [CIT:<chunkId>] markers."""
    if not answer_text or not indexed_chunks:
        return answer_text

    def _replace_single(match: re.Match[str]) -> str:
        idx = int(match.group(1))
        if 1 <= idx <= len(indexed_chunks):
            return f"[CIT:{indexed_chunks[idx - 1].chunk_id}]"
        return match.group(0)

    def _replace_multi(match: re.Match[str]) -> str:
        nums = re.findall(r"S(\d+)", match.group(0), flags=re.IGNORECASE)
        resolved = [
            f"[CIT:{indexed_chunks[int(n) - 1].chunk_id}]"
            for n in nums
            if 1 <= int(n) <= len(indexed_chunks)
        ]
        return " ".join(resolved) if resolved else match.group(0)

    text = re.sub(r"\[S\d+(?:\s*,\s*S\d+)+\]", _replace_multi, answer_text, flags=re.IGNORECASE)
    return _SHORT_CIT_PATTERN.sub(_replace_single, text)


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


def _build_qa_prompts(
    question: str,
    as_of_date: str | None,
    indexed_chunks: list[RetrievedChunkInput],
) -> tuple[str, str]:
    context_blocks = [
        f"[S{idx}] ruleId={ch.rule_id or 'COMPANY_POLICY'} | kind={ch.source_kind} | "
        f"status={ch.rule_status} | section={ch.section_title} | validFrom={ch.valid_from}\n"
        f"{ch.content}"
        for idx, ch in enumerate(indexed_chunks, start=1)
    ]
    sources_text = "\n\n".join(context_blocks) if context_blocks else "(No new clauses retrieved for this turn; rely on prior grounded turns in this chat if applicable.)"

    system_prompt = (
        "You are a knowledgeable, plain-spoken compliance advisor helping an employee in a multi-turn chat. "
        "Write clear, concise human language in short paragraphs or natural bullet points—never dump raw JSON, UUIDs, or database rows. "
        "Strict rules:\n"
        "1. Rely ONLY on the Retrieved Sources below and earlier grounded messages in this chat history. Never invent numbers, dates, or rule IDs.\n"
        "2. When stating a regulatory rule, threshold, or policy requirement from the sources, cite it inline with its short tag like [S1] or [S2].\n"
        "3. For conversational follow-ups (clarifying, summarizing, comparing, or recalling earlier turns), answer naturally with full awareness of the conversation.\n"
        "4. Only if the user asks a new compliance question not covered by any source or prior turn, reply strictly with [UNGROUNDED]."
    )
    user_prompt = (
        f"As-Of Date: {as_of_date or 'CURRENT_DATE'}\n"
        f"Retrieved Sources:\n{sources_text}\n\n"
        f"User Message: {question}"
    )
    return system_prompt, user_prompt


def synthesize_grounded_answer(
    question: str,
    as_of_date: str | None,
    chunks: list[RetrievedChunkInput],
    settings: Settings,
    use_llm: bool = False,
    dispatch_context: DispatchContext | None = None,
    history: list[dict[str, str]] | None = None,
    known_rule_ids: list[str] | None = None,
) -> SynthesisResult:
    """Synthesize a human-readable, citation-checked compliance reply across multi-turn chat history."""
    clean_history = [
        {"role": str(h.get("role", "")).strip().lower(), "content": str(h.get("content", "")).strip()}
        for h in (history or [])
        if str(h.get("role", "")).strip().lower() in ("user", "assistant")
        and str(h.get("content", "")).strip()
    ]
    use_byok = dispatch_context is not None and dispatch_context.mode == "BYOK_API"
    has_llm = use_byok or use_llm

    if not chunks and not (has_llm and clean_history):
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

    indexed_chunks = chunks[:6]
    model_used = "deterministic-extractive"
    candidate_answer: str | None = None

    if has_llm:
        active_ctx = (
            dispatch_context
            if (use_byok and dispatch_context is not None)
            else DispatchContext(mode="LOCAL_OLLAMA")
        )
        sys_prompt, usr_prompt = _build_qa_prompts(question, as_of_date, indexed_chunks)
        try:
            raw_answer, model_used = invoke_structured_chat(
                context=active_ctx,
                settings=settings,
                system_prompt=sys_prompt,
                user_prompt=usr_prompt,
                history=clean_history,
                response_mode="text",
                keep_alive="3m",
                timeout_s=25.0,
                max_tokens=550,
                temperature=0.1,
                num_ctx=4096,
            )
            candidate_answer = _resolve_short_citations(raw_answer, indexed_chunks)
        except LlmGatewayError:
            if use_byok:
                raise
            candidate_answer = None
        except Exception:
            if use_byok:
                raise
            candidate_answer = None

    if not candidate_answer:
        if not chunks:
            return SynthesisResult(
                answer=(
                    "No applicable active or date-matched regulatory/policy clauses were retrieved "
                    "for your tenant, role, and effective date."
                ),
                grounded=False,
                refusal_reason="NO_APPLICABLE_GROUNDED_CHUNKS",
                citations=[],
                cited_chunk_ids=[],
                model_used="fail-closed-guard",
            )
        candidate_answer = _synthesize_extractive(question, as_of_date, chunks)
        model_used = "deterministic-extractive"

    compiled_rule_pattern = _compile_known_rule_pattern(known_rule_ids)
    ok, reason, cited_ids = validate_citations(
        candidate_answer,
        chunks,
        allow_uncited_followup=bool(clean_history) and model_used != "deterministic-extractive",
        known_rule_ids=known_rule_ids,
        compiled_rule_pattern=compiled_rule_pattern,
    )
    if not ok:
        # Fail closed when LLM hallucinations occur; fall back cleanly to extractive citations when chunks exist.
        if model_used != "deterministic-extractive" and chunks:
            fallback_ans = _synthesize_extractive(question, as_of_date, chunks)
            fb_ok, fb_reason, fb_ids = validate_citations(
                fallback_ans,
                chunks,
                known_rule_ids=known_rule_ids,
                compiled_rule_pattern=compiled_rule_pattern,
            )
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
                "I couldn't find verified support for that question in the currently active "
                f"rules or tenant policies ({reason})."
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
        if cid in chunk_map
    ]

    return SynthesisResult(
        answer=candidate_answer,
        grounded=True,
        refusal_reason=None,
        citations=citations,
        cited_chunk_ids=cited_ids,
        model_used=model_used,
    )

