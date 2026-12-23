"""Phase 1 Part B (GAP-15 & GAP-16) tests for multi-chunk extraction, dynamic QA citations, and Z3 enhancements."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.extractor.datamarker import apply_randomized_datamarking, chunk_document_sections
from app.extractor.span_extractor import (
    InvalidFactSchemaError,
    MULTI_CHUNK_MAX_CHUNKS,
    _ollama_extract_sync,
)
from app.main import app
from app.rag.qa_synthesizer import (
    RetrievedChunkInput,
    synthesize_grounded_answer,
    validate_citations,
)
from app.solver.z3_verifier import (
    RuleAstSpec,
    compute_maxsmt_remediation,
    verify_rules_consistency,
)


# ---------------------------------------------------------------------------
# 1. Section-aware multi-chunking (datamarker.py)
# ---------------------------------------------------------------------------


def test_chunk_document_sections_empty_short_and_validation() -> None:
    assert chunk_document_sections("") == []
    assert chunk_document_sections("   \n\t  ") == []

    short_text = "Sanctioned Amount: 20000\nTenure: 24 months."
    single = chunk_document_sections(short_text, max_chunk_chars=10000)
    assert len(single) == 1
    assert single[0].chunk_index == 0
    assert single[0].char_start == 0
    assert single[0].char_end == len(short_text)

    legacy = apply_randomized_datamarking(short_text)
    assert legacy.chunk_index == 0
    assert legacy.char_start == 0
    assert legacy.char_end == len(short_text)

    with pytest.raises(ValueError):
        chunk_document_sections("abc", max_chunk_chars=0)
    with pytest.raises(ValueError):
        chunk_document_sections("abc", max_chunk_chars=100, overlap_chars=-1)
    with pytest.raises(ValueError):
        chunk_document_sections("abc", max_chunk_chars=100, overlap_chars=100)
    with pytest.raises(ValueError):
        chunk_document_sections("abc", max_chunk_chars=100, overlap_chars=10, max_chunks=0)


def test_chunk_document_sections_headings_overlap_no_gaps_and_hard_cut() -> None:
    sections = [
        f"## Section {i}\nClause {i} details. " + ("word " * 80) + "\n\n"
        for i in range(12)
    ]
    doc = "".join(sections)
    chunks = chunk_document_sections(doc, max_chunk_chars=1200, overlap_chars=150, max_chunks=24)
    assert len(chunks) >= 3
    assert chunks[0].char_start == 0
    assert chunks[-1].char_end == len(doc)
    assert len({c.boundary_token for c in chunks}) == len(chunks)
    for idx, ch in enumerate(chunks):
        assert ch.chunk_index == idx
        assert ch.char_end > ch.char_start
        if idx > 0:
            # Overlap guarantees zero dropped text between adjacent chunks.
            assert ch.char_start < chunks[idx - 1].char_end
            assert chunks[idx - 1].char_end - ch.char_start >= 150

    # Hard cut fallback when there are no newlines or spaces at all.
    solid = "A" * 5000
    hard_chunks = chunk_document_sections(solid, max_chunk_chars=1200, overlap_chars=200, max_chunks=10)
    assert len(hard_chunks) >= 4
    assert hard_chunks[-1].char_end == len(solid)
    for idx in range(1, len(hard_chunks)):
        assert hard_chunks[idx - 1].char_end - hard_chunks[idx].char_start >= 200

    # Respects max_chunks bound.
    huge = ("Section A\n" + ("x" * 2000) + "\n\n") * 20
    capped = chunk_document_sections(huge, max_chunk_chars=1500, overlap_chars=200, max_chunks=5)
    assert len(capped) == 5
    assert capped[-1].char_end < len(huge)


# ---------------------------------------------------------------------------
# 2. Multi-chunk extraction & conflict merge (span_extractor.py)
# ---------------------------------------------------------------------------


def _fake_ollama_resp(payload: dict[str, Any]) -> Any:
    class _Resp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return {"message": {"content": json.dumps(payload)}}

    return _Resp()


def test_span_extractor_short_doc_uses_single_chunk_path(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, Any]] = []
    doc = "Sanctioned Loan Amount: Rs. 20,000.00."

    def _post(*args: Any, **kwargs: Any) -> Any:
        calls.append(kwargs)
        return _fake_ollama_resp(
            {
                "sanctioned_amount": {
                    "reasoning_trace": "Found principal",
                    "verbatim_quote": "Sanctioned Loan Amount: Rs. 20,000.00",
                    "source_doc": "KFS",
                    "is_present": "FOUND",
                    "normalized_value": 20000.0,
                }
            }
        )

    monkeypatch.setattr(httpx, "post", _post)
    settings = Settings(compliance_llm_mode="AIRGAPPED", llm_provider="ollama", ollama_keep_alive="2m")
    res = _ollama_extract_sync(raw_document_text=doc, settings=settings, unload_after=False)
    assert len(calls) == 1
    assert res.chunks_processed == 1
    assert res.truncated is False
    assert res.facts["sanctioned_amount"] == 20000.0


def test_span_extractor_multichunk_merges_and_fails_closed_on_conflict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    part1 = "Sanctioned Loan Amount: Rs. 20,000.00. Fees: processing, stamp.\n\n" + ("alpha " * 1700)
    part2 = "\n\n## Section 2\nCooling-off period: 3 days. Fees: stamp, processing.\n\n" + ("beta " * 1700)
    long_doc = part1 + part2
    assert len(long_doc) > 12000

    responses = [
        {
            "sanctioned_amount": {
                "reasoning_trace": "Chunk 1 principal",
                "verbatim_quote": "Sanctioned Loan Amount: Rs. 20,000.00",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 20000,
            },
            "kfs_fees_set": {
                "reasoning_trace": "Chunk 1 fees",
                "verbatim_quote": "Fees: processing, stamp",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": ["processing", "stamp"],
            },
            "cooling_off_days": {
                "reasoning_trace": "Not in chunk 1",
                "verbatim_quote": "",
                "source_doc": "KFS",
                "is_present": "NOT_FOUND",
                "normalized_value": None,
            },
        },
        {
            # Equivalent int/float and reordered fee list must NOT falsely conflict.
            "sanctioned_amount": {
                "reasoning_trace": "Not in chunk 2",
                "verbatim_quote": "",
                "source_doc": "KFS",
                "is_present": "NOT_FOUND",
                "normalized_value": None,
            },
            "kfs_fees_set": {
                "reasoning_trace": "Chunk 2 fees",
                "verbatim_quote": "Fees: stamp, processing",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": ["Stamp", "Processing"],
            },
            "cooling_off_days": {
                "reasoning_trace": "Chunk 2 cooling off",
                "verbatim_quote": "Cooling-off period: 3 days",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 3,
            },
        },
    ]
    call_idx = {"i": 0}

    def _post(*args: Any, **kwargs: Any) -> Any:
        payload = responses[call_idx["i"]] if call_idx["i"] < len(responses) else {}
        call_idx["i"] += 1
        return _fake_ollama_resp(payload)

    monkeypatch.setattr(httpx, "post", _post)
    settings = Settings(compliance_llm_mode="AIRGAPPED", llm_provider="ollama", ollama_keep_alive="2m")
    merged = _ollama_extract_sync(raw_document_text=long_doc, settings=settings, unload_after=False)
    assert merged.chunks_processed >= 2
    assert merged.truncated is False
    assert merged.facts["sanctioned_amount"] == 20000
    assert merged.facts["cooling_off_days"] == 3
    assert "kfs_fees_set" in merged.facts
    assert "cooling_off_days" not in merged.missing_fields
    assert "sanctioned_amount" not in merged.missing_fields
    assert merged.unverified_fields == []

    # Now test conflicting verified values across two chunks -> fail closed!
    conflict_doc = (
        "Sanctioned Loan Amount: Rs. 20,000.00.\n\n"
        + ("filler " * 1700)
        + "\n\n## Addendum\nSanctioned Loan Amount: Rs. 25,000.00.\n\n"
        + ("tail " * 1700)
    )
    conflict_resps = [
        {
            "sanctioned_amount": {
                "reasoning_trace": "Original value",
                "verbatim_quote": "Sanctioned Loan Amount: Rs. 20,000.00",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 20000.0,
            }
        },
        {
            "sanctioned_amount": {
                "reasoning_trace": "Conflicting value",
                "verbatim_quote": "Sanctioned Loan Amount: Rs. 25,000.00",
                "source_doc": "LOAN_AGREEMENT",
                "is_present": "FOUND",
                "normalized_value": 25000.0,
            }
        },
    ]
    call_idx["i"] = 0

    def _post_conflict(*args: Any, **kwargs: Any) -> Any:
        payload = conflict_resps[call_idx["i"]] if call_idx["i"] < len(conflict_resps) else {}
        call_idx["i"] += 1
        return _fake_ollama_resp(payload)

    monkeypatch.setattr(httpx, "post", _post_conflict)
    conflicted = _ollama_extract_sync(raw_document_text=conflict_doc, settings=settings, unload_after=False)
    assert "sanctioned_amount" not in conflicted.facts
    assert "sanctioned_amount" not in conflicted.verified_quotes
    assert "sanctioned_amount" in conflicted.unverified_fields
    assert "sanctioned_amount" in conflicted.missing_fields


def test_span_extractor_multichunk_bool_vs_int_conflict_and_truncation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    doc = "Flag value: 1.\n\n" + ("p " * 6000) + "\n\n## End\nFlag value: true.\n\n" + ("q " * 6000)
    schema = {"type": "object", "properties": {"flag_val": {"description": "untyped flag"}}}
    resps = [
        {
            "flag_val": {
                "reasoning_trace": "int 1",
                "verbatim_quote": "Flag value: 1",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 1,
            }
        },
        {
            "flag_val": {
                "reasoning_trace": "bool True",
                "verbatim_quote": "Flag value: true",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": True,
            }
        },
    ]
    idx = {"i": 0}

    def _post(*args: Any, **kwargs: Any) -> Any:
        payload = resps[idx["i"]] if idx["i"] < len(resps) else {}
        idx["i"] += 1
        return _fake_ollama_resp(payload)

    monkeypatch.setattr(httpx, "post", _post)
    settings = Settings(compliance_llm_mode="AIRGAPPED", llm_provider="ollama", ollama_keep_alive="2m")
    res = _ollama_extract_sync(
        raw_document_text=doc, settings=settings, unload_after=False, fact_schema=schema
    )
    assert "flag_val" not in res.facts
    assert "flag_val" in res.unverified_fields
    assert "flag_val" in res.missing_fields

    # Invalid dynamic schema still fails before any HTTP call.
    with pytest.raises(InvalidFactSchemaError):
        _ollama_extract_sync(
            raw_document_text=doc,
            settings=settings,
            unload_after=False,
            fact_schema={"type": "object", "properties": {"bad": {"$ref": "https://evil.example/x"}}},
        )

    # Very large document exceeding max_chunks marks truncated=True.
    huge_doc = ("## Sec\n" + ("z" * 1000) + "\n\n") * 260
    idx["i"] = 0
    trunc_res = _ollama_extract_sync(raw_document_text=huge_doc, settings=settings, unload_after=False)
    assert trunc_res.chunks_processed == MULTI_CHUNK_MAX_CHUNKS
    assert trunc_res.truncated is True


# ---------------------------------------------------------------------------
# 3. Dynamic rule IDs & strict turn-2+ citations (qa_synthesizer.py)
# ---------------------------------------------------------------------------


def _us_chunk() -> RetrievedChunkInput:
    return RetrievedChunkInput(
        chunk_id="01950000-0000-7000-8000-0000000000aa",
        source_kind="REGULATION",
        tenant_id="TENANT-US",
        rule_id="US_CFPB_1026_18",
        rule_status="ACTIVE",
        valid_from="2025-01-01",
        valid_to=None,
        section_title="TILA Disclosure",
        content="Creditors must disclose APR and finance charges accurately under Regulation Z.",
    )


def test_dynamic_rule_id_matching_and_benign_tokens() -> None:
    ch = _us_chunk()

    # Unretrieved custom tenant rule ID caught via known_rule_ids
    ok, reason, _ = validate_citations(
        f"See DE-BAFIN-CAP for the German rule [CIT:{ch.chunk_id}].",
        [ch],
        known_rule_ids=["DE-BAFIN-CAP", "US_CFPB_1026_18"],
    )
    assert ok is False
    assert reason == "UNRETRIEVED_RULE_CITATION:DE-BAFIN-CAP"

    # Generic detector catches non-India codes even without known_rule_ids
    for code in ("EU_CCD2_ART14", "FINRA-RULE-4511", "KFS-RULE-05", "RBI_KFS"):
        ok_g, reason_g, _ = validate_citations(
            f"Under {code}, disclosure is mandatory [CIT:{ch.chunk_id}].",
            [ch],
        )
        assert ok_g is False, f"Expected rejection for {code}"
        assert reason_g == f"UNRETRIEVED_RULE_CITATION:{code}"

    # Longest-first match prevents prefix collision against allowed rule
    ok_pref, reason_pref, _ = validate_citations(
        f"See US_CFPB_1026_18_SUB2 [CIT:{ch.chunk_id}].",
        [ch],
        known_rule_ids=["US_CFPB_1026_18", "US_CFPB_1026_18_SUB2"],
    )
    assert ok_pref is False
    assert reason_pref == "UNRETRIEVED_RULE_CITATION:US_CFPB_1026_18_SUB2"

    # Allowed rule + benign technical tokens pass cleanly
    ok_good, reason_good, cited = validate_citations(
        f"Per US_CFPB_1026_18 (hashed with SHA-256, encoded in UTF-8, see STEP-3) [CIT:{ch.chunk_id}].",
        [ch],
        known_rule_ids=["US_CFPB_1026_18"],
    )
    assert ok_good is True
    assert reason_good is None
    assert cited == [ch.chunk_id]


def test_turn2_allow_uncited_followup_bypass_closed() -> None:
    ch = _us_chunk()

    # Turn 2+ with retrieved chunks and no [CIT:...] -> MUST FAIL
    ok1, r1, _ = validate_citations(
        "The creditor must disclose APR clearly.",
        [ch],
        allow_uncited_followup=True,
    )
    assert ok1 is False
    assert r1 == "MISSING_CITATION_TAGS"

    # Turn 2+ with NO chunks but numeric/currency/rule compliance assertions -> MUST FAIL
    for assertion in (
        "The interest rate cap is 18%.",
        "Processing fees cannot exceed ₹500.",
        "The origination fee is $250.",
        "Withdrawal window costs €100 max.",
        "The late fee limit is £50.",
        "You have 14 days to withdraw.",
        "The disclosed APR of 17.1 applies.",
        "Penalty of 2 percent is disallowed.",
        "See US_CFPB_1026_18 for details.",
        "Custom rule ACME_POL_X forbids it.",
    ):
        ok_a, r_a, _ = validate_citations(
            assertion,
            [],
            allow_uncited_followup=True,
            known_rule_ids=["ACME_POL_X"],
        )
        assert ok_a is False, f"Bypass allowed for: {assertion!r}"
        assert r_a == "NO_APPLICABLE_GROUNDED_CHUNKS"

    # Pure conversational meta-followup with NO chunks and NO compliance assertions -> ALLOWED
    ok_meta, r_meta, cited_meta = validate_citations(
        "Sure! Would you like that summary as bullet points or a short paragraph?",
        [],
        allow_uncited_followup=True,
        known_rule_ids=["ACME_POL_X"],
    )
    assert ok_meta is True
    assert r_meta is None
    assert cited_meta == []


def test_assistant_synthesize_endpoint_forwards_known_rule_ids(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.rag.qa_synthesizer as qa_mod

    ch = _us_chunk()
    monkeypatch.setattr(
        qa_mod,
        "invoke_structured_chat",
        lambda **kw: (f"Per ACME_UNRETRIEVED_9, this applies [CIT:{ch.chunk_id}].", "mock-llm"),
    )
    client = TestClient(app)
    resp = client.post(
        "/v1/internal/assistant/synthesize",
        headers={"X-Internal-Service-Token": get_settings().internal_service_token},
        json={
            "question": "Explain this rule",
            "useLlm": True,
            "knownRuleIds": ["ACME_UNRETRIEVED_9", "US_CFPB_1026_18"],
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
                }
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    # Hallucinated rule triggered deterministic extractive fallback rather than passing raw text!
    assert body["modelUsed"] == "deterministic-extractive-fallback"
    assert "ACME_UNRETRIEVED_9" not in body["answer"]


# ---------------------------------------------------------------------------
# 4. Z3 epoch-day dates, linear APR bounds & solver_coverage (z3_verifier.py)
# ---------------------------------------------------------------------------


def _date_rule() -> RuleAstSpec:
    return RuleAstSpec(
        rule_id="MH_SHOPS_REG_60D",
        version_num=1,
        jurisdiction="MH",
        rule_ast={
            "op": "DATE_WITHIN_DAYS",
            "nodeId": "reg_60d",
            "laterFieldPath": "registration_application_date",
            "earlierFieldPath": "commencement_date",
            "minDays": 0,
            "maxDays": 60,
        },
    )


def _apr_rule(tol: float = 0.10) -> RuleAstSpec:
    return RuleAstSpec(
        rule_id="RBI_KFS_APR",
        version_num=1,
        jurisdiction="IN",
        rule_ast={
            "op": "APR_IRR_CHECK",
            "nodeId": "apr_chk",
            "sanctionedAmountField": "sanctioned_amount",
            "feesToReField": "fees_to_re",
            "feesThirdPartyViaReField": "fees_third_party_via_re",
            "epiAmountField": "epi_amount",
            "tenureMonthsField": "tenure_months",
            "statedAprField": "stated_apr_pct",
            "tolerancePercent": tol,
        },
    )


def test_z3_date_within_days_epoch_encoding_and_malformed_guard() -> None:
    rule = _date_rule()

    ver = verify_rules_consistency([rule])
    assert ver.status == "SAT"
    assert ver.solver_coverage == "EXACT"
    assert ver.over_approximated_ops == []
    assert isinstance(ver.witness_model["commencement_date"], str)
    assert isinstance(ver.witness_model["registration_application_date"], str)

    # Already compliant dates -> no changes
    ok_res = compute_maxsmt_remediation(
        [rule],
        current_facts={
            "commencement_date": "2026-01-01",
            "registration_application_date": "2026-02-15",
        },
        immutable_fields=["commencement_date"],
    )
    assert ok_res.status == "ALREADY_COMPLIANT"
    assert ok_res.recommended_changes == {}
    assert ok_res.solver_coverage == "EXACT"

    # Violating date (104 days) -> minimally pulled back to 60 days ("2026-03-02")
    fix_res = compute_maxsmt_remediation(
        [rule],
        current_facts={
            "commencement_date": "2026-01-01",
            "registration_application_date": "2026-04-15",
        },
        immutable_fields=["commencement_date"],
    )
    assert fix_res.status == "OPTIMAL"
    assert fix_res.recommended_changes["registration_application_date"] == {
        "from": "2026-04-15",
        "to": "2026-03-02",
    }
    assert fix_res.remediated_facts["registration_application_date"] == "2026-03-02"
    assert fix_res.solver_coverage == "EXACT"

    # Malformed date does not crash; immutable malformed date fails closed
    bad_imm = compute_maxsmt_remediation(
        [rule],
        current_facts={
            "commencement_date": "2026-13-45",
            "registration_application_date": "2026-02-01",
        },
        immutable_fields=["commencement_date"],
    )
    assert bad_imm.status == "UNSAT"

    bad_mut = compute_maxsmt_remediation(
        [rule],
        current_facts={
            "commencement_date": "2026-01-01",
            "registration_application_date": "not-a-date",
        },
        immutable_fields=["commencement_date"],
    )
    assert bad_mut.status in ("OPTIMAL", "ALREADY_COMPLIANT")


def test_z3_apr_bounds_rbi_annex_b_and_coverage_reporting() -> None:
    apr_rule = _apr_rule(tol=0.10)

    # RBI Annex B valid case: 20,000 - 400 = 19,600, 24 * 970 -> 17.10% APR
    valid_res = compute_maxsmt_remediation(
        [apr_rule],
        current_facts={
            "sanctioned_amount": 20000,
            "fees_to_re": 400,
            "fees_third_party_via_re": 0,
            "epi_amount": 970,
            "tenure_months": 24,
            "stated_apr_pct": 17.10,
        },
        immutable_fields=[
            "sanctioned_amount",
            "fees_to_re",
            "fees_third_party_via_re",
            "epi_amount",
            "tenure_months",
        ],
    )
    assert valid_res.status == "ALREADY_COMPLIANT"
    assert valid_res.solver_coverage == "OVER_APPROXIMATED"
    assert valid_res.over_approximated_ops == ["APR_IRR_CHECK"]

    # Clearly overstated APR (25.0%) MUST be corrected down into the sound band
    bad_apr = compute_maxsmt_remediation(
        [apr_rule],
        current_facts={
            "sanctioned_amount": 20000,
            "fees_to_re": 400,
            "fees_third_party_via_re": 0,
            "epi_amount": 970,
            "tenure_months": 24,
            "stated_apr_pct": 25.0,
        },
        immutable_fields=[
            "sanctioned_amount",
            "fees_to_re",
            "fees_third_party_via_re",
            "epi_amount",
            "tenure_months",
        ],
    )
    assert bad_apr.status == "OPTIMAL"
    assert bad_apr.recommended_changes["stated_apr_pct"]["to"] < 19.0
    assert bad_apr.solver_coverage == "OVER_APPROXIMATED"

    # Zero-cost loan forces implied_apr == 0
    zero_cost = compute_maxsmt_remediation(
        [apr_rule],
        current_facts={
            "sanctioned_amount": 10000,
            "fees_to_re": 0,
            "fees_third_party_via_re": 0,
            "epi_amount": 1000,
            "tenure_months": 10,
            "stated_apr_pct": 5.0,
        },
        immutable_fields=[
            "sanctioned_amount",
            "fees_to_re",
            "fees_third_party_via_re",
            "epi_amount",
            "tenure_months",
        ],
    )
    assert zero_cost.status == "OPTIMAL"
    assert zero_cost.recommended_changes["stated_apr_pct"]["to"] <= 0.10

    # SET_DIFF_EMPTY and CEL_LEAF report OVER_APPROXIMATED
    approx_ver = verify_rules_consistency(
        [
            RuleAstSpec(
                rule_id="APPROX_OPS",
                rule_ast={
                    "op": "ALL_OF",
                    "nodeId": "a1",
                    "children": [
                        {"op": "SET_DIFF_EMPTY", "nodeId": "s1", "sourceSetField": "a", "baselineSetField": "b"},
                        {"op": "CEL_LEAF", "nodeId": "c1", "expression": "true"},
                    ],
                },
            )
        ]
    )
    assert approx_ver.status == "SAT"
    assert approx_ver.solver_coverage == "OVER_APPROXIMATED"
    assert approx_ver.over_approximated_ops == ["CEL_LEAF", "SET_DIFF_EMPTY"]

    # FastAPI endpoints expose solverCoverage & overApproximatedOps
    client = TestClient(app)
    token = get_settings().internal_service_token
    vr = client.post(
        "/v1/internal/solver/verify",
        headers={"X-Internal-Service-Token": token},
        json={
            "rules": [
                {
                    "ruleId": apr_rule.rule_id,
                    "versionNum": 1,
                    "ruleAst": apr_rule.rule_ast,
                }
            ]
        },
    )
    assert vr.status_code == 200
    assert vr.json()["solverCoverage"] == "OVER_APPROXIMATED"
    assert vr.json()["overApproximatedOps"] == ["APR_IRR_CHECK"]

    rr = client.post(
        "/v1/internal/solver/remediate",
        headers={"X-Internal-Service-Token": token},
        json={
            "rules": [
                {
                    "ruleId": "DATE_R",
                    "versionNum": 1,
                    "ruleAst": _date_rule().rule_ast,
                }
            ],
            "currentFacts": {
                "commencement_date": "2026-01-01",
                "registration_application_date": "2026-04-15",
            },
            "immutableFields": ["commencement_date"],
        },
    )
    assert rr.status_code == 200
    body = rr.json()
    assert body["solverCoverage"] == "EXACT"
    assert body["overApproximatedOps"] == []
    assert body["recommendedChanges"]["registration_application_date"]["to"] == "2026-03-02"


def test_span_extractor_50k_char_document_zero_dropped_content(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A >= 50,000-char document processes >= 5 overlapping chunks with zero dropped text and truncated=False."""
    target_chars = 52_000
    head = "## Section 1\nSanctioned Loan Amount: Rs. 50,000.00.\n\n"
    middle = "\n\n## Section 2\nCooling-off period: 5 days.\n\n"
    tail = "\n\n## Section 3\nKFS validity period: 7 days.\n"
    filler_half = ("clause text word " * 1600)  # ~27,200 chars each
    doc = head + filler_half + middle + filler_half + tail
    assert len(doc) >= 50_000
    assert len(doc) >= target_chars

    raw_chunks = chunk_document_sections(doc, max_chunk_chars=10_000, overlap_chars=600, max_chunks=24)
    assert len(raw_chunks) >= 5
    assert raw_chunks[0].char_start == 0
    assert raw_chunks[-1].char_end == len(doc)
    for idx in range(1, len(raw_chunks)):
        assert raw_chunks[idx].char_start < raw_chunks[idx - 1].char_end
        assert raw_chunks[idx - 1].char_end - raw_chunks[idx].char_start >= 600

    # Verify reconstruction covers every single character index with zero gaps.
    covered_end = raw_chunks[0].char_end
    for ch in raw_chunks[1:]:
        assert ch.char_start <= covered_end
        covered_end = max(covered_end, ch.char_end)
    assert covered_end == len(doc)

    # Mock extraction returning each fact only when its verbatim quote is present in the chunk slice.
    call_idx = {"i": 0}

    def _post(*args: Any, **kwargs: Any) -> Any:
        i = call_idx["i"]
        call_idx["i"] += 1
        ch = raw_chunks[i]
        ch_slice = doc[ch.char_start : ch.char_end]
        payload: dict[str, Any] = {}
        if "Sanctioned Loan Amount: Rs. 50,000.00" in ch_slice:
            payload["sanctioned_amount"] = {
                "reasoning_trace": "Found head principal",
                "verbatim_quote": "Sanctioned Loan Amount: Rs. 50,000.00",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 50000.0,
            }
        if "Cooling-off period: 5 days" in ch_slice:
            payload["cooling_off_days"] = {
                "reasoning_trace": "Found middle cooling off",
                "verbatim_quote": "Cooling-off period: 5 days",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 5,
            }
        if "KFS validity period: 7 days" in ch_slice:
            payload["kfs_validity_days"] = {
                "reasoning_trace": "Found tail validity",
                "verbatim_quote": "KFS validity period: 7 days",
                "source_doc": "KFS",
                "is_present": "FOUND",
                "normalized_value": 7,
            }
        return _fake_ollama_resp(payload)

    monkeypatch.setattr(httpx, "post", _post)
    settings = Settings(compliance_llm_mode="AIRGAPPED", llm_provider="ollama", ollama_keep_alive="2m")
    res = _ollama_extract_sync(raw_document_text=doc, settings=settings, unload_after=False)
    assert res.chunks_processed >= 5
    assert res.truncated is False
    assert res.facts["sanctioned_amount"] == 50000.0
    assert res.facts["cooling_off_days"] == 5
    assert res.facts["kfs_validity_days"] == 7
    assert res.unverified_fields == []


def _exact_periodic_rate(net: float, epi: float, n: int) -> float:
    lo, hi = 0.0, 100.0
    for _ in range(200):
        mid = (lo + hi) / 2.0
        pv = epi * n if mid == 0.0 else epi * (1.0 - (1.0 + mid) ** (-n)) / mid
        if pv > net:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2.0


def _apr_rule_for_kernel(
    kernel_id: str,
    *,
    tol: float = 0.10,
    payment_frequency: str = "MONTHLY",
) -> RuleAstSpec:
    return RuleAstSpec(
        rule_id=f"APR_{kernel_id}_{payment_frequency}",
        version_num=1,
        jurisdiction="TEST",
        rule_ast={
            "op": "APR_IRR_CHECK",
            "nodeId": f"apr_{kernel_id.lower()}",
            "sanctionedAmountField": "sanctioned_amount",
            "feesToReField": "fees_to_re",
            "feesThirdPartyViaReField": "fees_third_party_via_re",
            "epiAmountField": "epi_amount",
            "tenureMonthsField": "tenure_months",
            "statedAprField": "stated_apr_pct",
            "tolerancePercent": tol,
            "kernelId": kernel_id,
            "paymentFrequency": payment_frequency,
        },
    )


def test_z3_apr_high_apr_soundness_nominal_effective_and_frequency() -> None:
    """Valid nominal and effective (EU CCD2 / Sharia) high-APR loans must never be falsely rejected."""
    cases = [
        (10000, 0, 12, 1000),  # ~35.07% nominal, ~41.30% effective (> 2*flat = 40.00%!)
        (10000, 0, 24, 600),   # ~37.79% nominal, ~45.07% effective (> 2*flat = 44.00%!)
        (10000, 0, 24, 1000),  # ~103.53% nominal, ~169.96% effective (> 2*flat = 140.00%!)
        (10000, 0, 36, 1000),  # ~115.63% nominal, ~201.59% effective (> 2*flat = 173.33%!)
        (10000, 0, 60, 1000),  # ~119.60% nominal, ~212.70% effective (> 2*flat = 200.00%!)
    ]
    imm = [
        "sanctioned_amount",
        "fees_to_re",
        "fees_third_party_via_re",
        "epi_amount",
        "tenure_months",
    ]

    for sanctioned, fees, tenure, epi in cases:
        r = _exact_periodic_rate(sanctioned - fees, epi, tenure)
        nom_apr = round(1200.0 * r, 2)
        eff_apr = round(((1.0 + r) ** 12 - 1.0) * 100.0, 2)

        for kernel_id, apr_val in (
            ("RBI_NOMINAL_IRR", nom_apr),
            ("US_REG_Z_ACTUARIAL", nom_apr),
            ("EU_CCD_EFFECTIVE_APR", eff_apr),
            ("SHARIA_PROFIT_RATE", eff_apr),
        ):
            rule = _apr_rule_for_kernel(kernel_id, tol=0.10)
            res = compute_maxsmt_remediation(
                [rule],
                current_facts={
                    "sanctioned_amount": sanctioned,
                    "fees_to_re": fees,
                    "fees_third_party_via_re": 0,
                    "epi_amount": epi,
                    "tenure_months": tenure,
                    "stated_apr_pct": apr_val,
                },
                immutable_fields=imm,
            )
            assert res.status == "ALREADY_COMPLIANT", (
                f"{kernel_id} falsely rejected valid loan net={sanctioned - fees} n={tenure} "
                f"epi={epi} apr={apr_val}%: status={res.status} changes={res.recommended_changes}"
            )
            assert res.recommended_changes == {}

    # Overstated EU CCD2 APR above the sound upper bound is still caught and lowered.
    eu_rule = _apr_rule_for_kernel("EU_CCD_EFFECTIVE_APR", tol=0.10)
    over_eu = compute_maxsmt_remediation(
        [eu_rule],
        current_facts={
            "sanctioned_amount": 10000,
            "fees_to_re": 0,
            "fees_third_party_via_re": 0,
            "epi_amount": 1000,
            "tenure_months": 24,
            "stated_apr_pct": 350.0,
        },
        immutable_fields=imm,
    )
    assert over_eu.status == "OPTIMAL"
    assert over_eu.recommended_changes["stated_apr_pct"]["to"] < 350.0

    # Understated EU CCD2 APR below Bernoulli/lower bound is caught and raised.
    under_eu = compute_maxsmt_remediation(
        [eu_rule],
        current_facts={
            "sanctioned_amount": 10000,
            "fees_to_re": 0,
            "fees_third_party_via_re": 0,
            "epi_amount": 1000,
            "tenure_months": 12,
            "stated_apr_pct": 5.0,
        },
        immutable_fields=imm,
    )
    assert under_eu.status == "OPTIMAL"
    assert under_eu.recommended_changes["stated_apr_pct"]["to"] > 20.0

    # Non-MONTHLY paymentFrequency honors periodsPerYear (QUARTERLY: 4, not 12).
    q_r = _exact_periodic_rate(10000, 3000, 4)
    q_apr = round(400.0 * q_r, 2)
    q_rule = _apr_rule_for_kernel("US_REG_Z_ACTUARIAL", tol=0.125, payment_frequency="QUARTERLY")
    q_res = compute_maxsmt_remediation(
        [q_rule],
        current_facts={
            "sanctioned_amount": 10000,
            "fees_to_re": 0,
            "fees_third_party_via_re": 0,
            "epi_amount": 3000,
            "tenure_months": 4,
            "stated_apr_pct": q_apr,
        },
        immutable_fields=imm,
    )
    assert q_res.status == "ALREADY_COMPLIANT"

    # Symbolic consistency verification for EU_CCD_EFFECTIVE_APR returns SAT cleanly.
    sym_ver = verify_rules_consistency([eu_rule])
    assert sym_ver.status == "SAT"
    assert sym_ver.solver_coverage == "OVER_APPROXIMATED"
    assert sym_ver.over_approximated_ops == ["APR_IRR_CHECK"]


# ---------------------------------------------------------------------------
# 5. Wave 5b Security Hardening Regressions
# ---------------------------------------------------------------------------


def test_wave5b_qa_normative_spelled_bidirectional_currency_and_dangling_tags() -> None:
    ch = _us_chunk()

    # Turn-2+ normative / no-digit / spelled-out / bidirectional currency / localized assertions
    # MUST be rejected when no chunks are retrieved and no [CIT:...] tag is present.
    blocked_assertions = [
        "Prepayment charges are prohibited.",
        "Borrower consent is mandatory before sharing data.",
        "Late penalties are waived during the grace period.",
        "The interest capitalization clause is forbidden.",
        "Foreclosure is allowed with no fee.",
        "You have three days to cancel.",
        "The fee is twenty percent.",
        "Charges cannot exceed 500 INR.",
        "The minimum balance is AED 500.",
        "Late payment costs 1000 rupees.",
        "यह ब्याज दर लागू है।",
        "يجب الإفصاح عن فائدة القرض.",
        "Die Gebühr muss ausgewiesen werden.",
    ]
    for assertion in blocked_assertions:
        ok, reason, _ = validate_citations(
            assertion,
            [],
            allow_uncited_followup=True,
            known_rule_ids=["ACME_POL_X"],
        )
        assert ok is False, f"Bypass allowed for: {assertion!r}"
        assert reason == "NO_APPLICABLE_GROUNDED_CHUNKS"

    # Dangling out-of-range short citation tags must be rejected with UNRESOLVED_CITATION_TAG
    for dangling in (
        f"Valid point [CIT:{ch.chunk_id}] and dangling [S9].",
        "Only dangling [S9].",
        "Legacy format [CIT:S9].",
        "Multi dangling [S9, S10].",
    ):
        ok_d, reason_d, _ = validate_citations(dangling, [ch], allow_uncited_followup=True)
        assert ok_d is False, f"Expected rejection for {dangling!r}"
        assert reason_d == "UNRESOLVED_CITATION_TAG"


def test_wave5b_assistant_synthesize_known_rule_ids_bounds() -> None:
    client = TestClient(app)
    token = get_settings().internal_service_token
    too_many = [f"RULE_{i}" for i in range(501)]
    resp_422 = client.post(
        "/v1/internal/assistant/synthesize",
        headers={"X-Internal-Service-Token": token},
        json={
            "question": "Hello",
            "knownRuleIds": too_many,
            "chunks": [],
        },
    )
    assert resp_422.status_code == 422

    # Blank and >128 char entries are cleanly dropped without failing valid requests
    ch = _us_chunk()
    resp_ok = client.post(
        "/v1/internal/assistant/synthesize",
        headers={"X-Internal-Service-Token": token},
        json={
            "question": "Explain APR",
            "knownRuleIds": ["", "   ", "X" * 130, "US_CFPB_1026_18"],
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
                }
            ],
        },
    )
    assert resp_ok.status_code == 200


def test_wave5b_audit_extract_exposes_chunks_processed_and_truncated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import app.main as main_mod
    from app.extractor.span_extractor import VerifiedDocumentFacts

    async def _fake_extract(**kwargs: Any) -> VerifiedDocumentFacts:
        return VerifiedDocumentFacts(
            facts={"sanctioned_amount": 50000},
            verified_quotes={"sanctioned_amount": "50000"},
            unverified_fields=[],
            missing_fields=[],
            model_used="mock-model",
            chunks_processed=5,
            truncated=True,
        )

    monkeypatch.setattr(main_mod, "extract_verified_document_facts", _fake_extract)
    client = TestClient(app)
    resp = client.post(
        "/v1/internal/audit-extract",
        headers={"X-Internal-Service-Token": get_settings().internal_service_token},
        json={
            "companyId": "COMP-1",
            "documents": [
                {
                    "docKind": "KFS",
                    "sourceType": "text",
                    "rawContent": "Sanctioned amount: 50000",
                }
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["chunksProcessed"] == 5
    assert body["truncated"] is True


def test_wave5b_z3_unknown_returns_error_and_integer_date_and_apr_bounds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import z3
    import app.solver.z3_verifier as zv

    # 1. z3.unknown in compute_maxsmt_remediation must return status="ERROR" (not "UNSAT")
    class _UnknownOptimize:
        def set(self, *a: Any, **kw: Any) -> None:
            pass

        def add(self, *a: Any, **kw: Any) -> None:
            pass

        def add_soft(self, *a: Any, **kw: Any) -> None:
            pass

        def minimize(self, *a: Any, **kw: Any) -> None:
            pass

        def check(self) -> Any:
            return z3.unknown

    monkeypatch.setattr(z3, "Optimize", _UnknownOptimize)
    unk_res = compute_maxsmt_remediation([_date_rule()], current_facts={"commencement_date": "2026-01-01"})
    assert unk_res.status == "ERROR"
    monkeypatch.undo()

    # 2. DATE_WITHIN_DAYS constrains ordinals to integers (no 101.5 - 100.5 -> banker-rounding trick)
    compiler = zv._AstZ3Compiler()
    date_expr = compiler.compile_node(_date_rule().rule_ast)
    s = z3.Solver()
    s.add(date_expr)
    s.add(compiler._real("registration_application_date") == z3.RealVal("739617.5"))
    s.add(compiler._real("commencement_date") == z3.RealVal("739615.5"))
    assert s.check() == z3.unsat

    # 3. APR_IRR_CHECK rejects vacuous witnesses (tenure_months=0 or fees > sanctioned_amount)
    apr_rule = _apr_rule(tol=0.10)
    c_vac = zv._AstZ3Compiler()
    s_vac = z3.Solver()
    s_vac.add(c_vac.compile_rule_obligation(apr_rule))
    for fp in ("sanctioned_amount", "fees_to_re", "fees_third_party_via_re", "epi_amount", "tenure_months", "stated_apr_pct"):
        s_vac.add(c_vac._present(fp))
    s_vac.push()
    s_vac.add(c_vac._real("tenure_months") == z3.RealVal(0))
    assert s_vac.check() == z3.unsat
    s_vac.pop()
    s_vac.add(c_vac._real("sanctioned_amount") == z3.RealVal(1000))
    s_vac.add(c_vac._real("fees_to_re") == z3.RealVal(1500))
    s_vac.add(c_vac._real("fees_third_party_via_re") == z3.RealVal(0))
    assert s_vac.check() == z3.unsat

    # 4. extract_model skips unrepresentable giant rationals instead of raising OverflowError
    c_ov = zv._AstZ3Compiler()
    sym = c_ov._real("giant_val")
    s_ov = z3.Solver()
    s_ov.add(sym == z3.RealVal(10**400))
    assert s_ov.check() == z3.sat
    extracted = c_ov.extract_model(s_ov.model())
    assert "giant_val" not in extracted


def test_wave5b_datamarker_iteration_cap() -> None:
    huge_ws = (" " * 50000) + "Token\n" + (" " * 50000)
    chunks = chunk_document_sections(huge_ws, max_chunk_chars=1000, overlap_chars=100, max_chunks=4)
    assert len(chunks) <= 4

