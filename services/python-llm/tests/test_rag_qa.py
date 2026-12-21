"""Tests for Employee Q&A deterministic citation validation & /v1/internal/assistant/synthesize."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.rag.qa_synthesizer import (
    RetrievedChunkInput,
    synthesize_grounded_answer,
    validate_citations,
)


def _sample_chunk() -> RetrievedChunkInput:
    return RetrievedChunkInput(
        chunk_id="01950000-0000-7000-8000-000000000001",
        source_kind="REGULATION",
        tenant_id="GLOBAL",
        rule_id="MH_MLA_2014_S2_14_S31",
        rule_status="ACTIVE",
        valid_from="2014-01-01",
        valid_to=None,
        section_title="MH_MLA_2014 Section 31 Interest Cap",
        content="Licensed Maharashtra money-lenders must cap simple interest at 18% and never charge compound interest.",
        rrf_score=0.032,
    )


def test_validate_citations_rejects_hallucinated_chunk_and_unretrieved_rule():
    ch = _sample_chunk()

    bad_chunk_ok, bad_reason, _ = validate_citations(
        "The cap is 18% [CIT:99999999-0000-7000-8000-000000000999].",
        [ch],
    )
    assert bad_chunk_ok is False
    assert bad_reason is not None and bad_reason.startswith("HALLUCINATED_CITATION_ID")

    bad_rule_ok, rule_reason, _ = validate_citations(
        f"Under KFS-RULE-05, disclose cooling-off [CIT:{ch.chunk_id}].",
        [ch],
    )
    assert bad_rule_ok is False
    assert rule_reason == "UNRETRIEVED_RULE_CITATION:KFS-RULE-05"

    good_ok, good_reason, cited = validate_citations(
        f"Interest is capped at 18% [CIT:{ch.chunk_id}].",
        [ch],
    )
    assert good_ok is True
    assert good_reason is None
    assert cited == [ch.chunk_id]


def test_synthesize_fails_closed_when_chunks_empty():
    res = synthesize_grounded_answer(
        question="What is the draft rate cap for 2027?",
        as_of_date="2026-12-06",
        chunks=[],
        settings=get_settings(),
        use_llm=False,
    )
    assert res.grounded is False
    assert res.refusal_reason == "NO_APPLICABLE_GROUNDED_CHUNKS"
    assert res.citations == []


def test_internal_assistant_synthesize_endpoint_auth_and_grounding():
    client = TestClient(app)
    ch = _sample_chunk()
    payload = {
        "question": "What is the interest rate cap in MH?",
        "asOfDate": "2026-12-06",
        "useLlm": False,
        "chunks": [
            {
                "chunkId": ch.chunk_id,
                "sourceKind": ch.source_kind,
                "tenantId": ch.tenant_id,
                "ruleId": ch.rule_id,
                "ruleStatus": ch.rule_status,
                "validFrom": ch.valid_from,
                "validTo": ch.valid_to,
                "sectionTitle": ch.section_title,
                "content": ch.content,
                "rrfScore": ch.rrf_score,
            }
        ],
    }

    assert client.post("/v1/internal/assistant/synthesize", json=payload).status_code == 401

    resp = client.post(
        "/v1/internal/assistant/synthesize",
        json=payload,
        headers={"X-Internal-Service-Token": get_settings().internal_service_token},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["grounded"] is True
    assert ch.chunk_id in body["citedChunkIds"]
    assert body["citations"][0]["ruleId"] == "MH_MLA_2014_S2_14_S31"


def test_multi_turn_chat_resolves_short_citations_and_preserves_conversation_memory(monkeypatch):
    import app.rag.qa_synthesizer as qa_mod

    ch = _sample_chunk()
    captured: dict[str, object] = {}

    def fake_invoke(**kwargs):
        captured["history"] = kwargs.get("history")
        captured["keep_alive"] = kwargs.get("keep_alive")
        captured["num_ctx"] = kwargs.get("num_ctx")
        return (
            "Licensed lenders in Maharashtra can charge at most 18% simple interest per year and cannot compound it [S1].",
            "qwen2.5:7b",
        )

    monkeypatch.setattr(qa_mod, "invoke_structured_chat", fake_invoke)

    res = synthesize_grounded_answer(
        question="Can you put that in plain English?",
        as_of_date="2026-12-06",
        chunks=[ch],
        settings=get_settings(),
        use_llm=True,
        history=[
            {"role": "user", "content": "What is the Maharashtra rate cap?"},
            {"role": "assistant", "content": "Section 31 caps simple interest at 18%."},
        ],
    )
    assert res.grounded is True
    assert res.model_used == "qwen2.5:7b"
    assert res.cited_chunk_ids == [ch.chunk_id]
    assert f"[CIT:{ch.chunk_id}]" in res.answer
    assert captured["keep_alive"] == "3m"
    assert captured["num_ctx"] == 4096
    assert len(captured["history"]) == 2  # type: ignore[arg-type]


