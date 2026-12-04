from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.compiler.clause_segmenter import SegmentedClause
from app.compiler.irac_compiler import (
    AllOfNode,
    CitationEdge,
    CompiledClauseBundle,
    DeoGenFixture,
    ExceptionGuardNode,
    IracDecomposition,
    PresenceCheckNode,
    StringInSetNode,
    compile_clause_with_repair,
    round_trip_ast,
)
from app.compiler.metrics_scorer import compute_edit_distance_ratio, score_compiled_clauses
from app.config import Settings
from app.main import app


class _ScriptedCompletions:
    def __init__(self, responses: list[object]) -> None:
        self._responses = list(responses)
        self.calls: list[dict] = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        resp = self._responses.pop(0)
        if isinstance(resp, Exception):
            raise resp
        return resp


class _StubInstructor:
    def __init__(self, responses: list[object]) -> None:
        self.chat = type("Chat", (), {"completions": _ScriptedCompletions(responses)})()


def test_irac_compiler_repairs_invalid_output_and_keeps_keep_alive_zero() -> None:
    clause = SegmentedClause(
        clause_id="C1",
        citation_ref="MH_MLA_2014 Sec 4",
        source_text="No money-lender shall operate in Maharashtra without a valid licence unless regulated by RBI.",
    )
    irac = IracDecomposition(
        issue="Licence requirement",
        rule_summary="State money-lenders need a valid licence; RBI NBFCs exempt.",
        actor_scope=["STATE_LENDER"],
        exempted_actors=["RBI_NBFC"],
        jurisdictions=["MH"],
        conditions=["licence_active == true"],
        exceptions=["company_type in [RBI_NBFC]"],
        citation_quotes=["No money-lender shall operate in Maharashtra without a valid licence"],
    )
    valid_bundle = CompiledClauseBundle(
        applicability_ast=ExceptionGuardNode(
            nodeId="app-mh",
            applicableCondition=StringInSetNode(
                nodeId="in-mh", fieldPath="target_state", allowedValues=["MH"], negate=False
            ),
            unlessException=StringInSetNode(
                nodeId="rbi-exempt", fieldPath="company_type", allowedValues=["RBI_NBFC"], negate=False
            ),
            effectOnException="NOT_APPLICABLE_EXEMPT",
            complianceCondition=StringInSetNode(
                nodeId="state-lender", fieldPath="company_type", allowedValues=["STATE_LENDER"], negate=False
            ),
        ),
        rule_ast=AllOfNode(
            nodeId="rule-sec4",
            children=[PresenceCheckNode(nodeId="lic-present", fieldPath="mh_licence_number")],
        ),
        deo_gen_fixtures=[
            DeoGenFixture(
                scenario="PASS",
                company_type="STATE_LENDER",
                target_state="MH",
                facts={"mh_licence_number": "MH-ML-001"},
                expected_applicable=True,
                expected_verdict="PASS",
            ),
            DeoGenFixture(
                scenario="INDETERMINATE",
                company_type="STATE_LENDER",
                target_state="MH",
                facts={},
                expected_applicable=True,
                expected_verdict="INDETERMINATE",
            ),
            DeoGenFixture(
                scenario="EXEMPTED",
                company_type="RBI_NBFC",
                target_state="MH",
                facts={},
                expected_applicable=False,
                expected_verdict="NOT_APPLICABLE_EXEMPT",
            ),
        ],
        citation_edges=[CitationEdge(edge_type="PART_OF", target_ref="MH_MLA_2014")],
        grounded_quote="No money-lender shall operate in Maharashtra without a valid licence",
    )

    stub = _StubInstructor([irac, ValueError("Unknown op SPEL_EXEC"), valid_bundle])
    settings = Settings(COMPLIANCE_LLM_MODE="AIRGAPPED", LLM_PROVIDER="ollama", OLLAMA_KEEP_ALIVE=0)
    artifact = compile_clause_with_repair(
        clause,
        jurisdiction="MH",
        title="Maharashtra Money-Lending Act",
        settings=settings,
        instructor_client=stub,
        max_repair_attempts=10,
    )

    assert artifact.schema_valid is True
    assert artifact.round_trip_ok is True
    assert artifact.repair_attempts == 2
    for call in stub.chat.completions.calls:
        assert call["extra_body"] == {"keep_alive": 0}

    ok, _ = round_trip_ast(artifact.rule_ast)
    assert ok is True

    scorecard = score_compiled_clauses([artifact])
    assert scorecard.schema_valid_rate == 1.0
    assert scorecard.ast_round_trip_rate == 1.0
    assert scorecard.citation_groundedness_rate == 1.0
    assert scorecard.boundary_fixture_pass_rate == 1.0
    assert scorecard.human_edit_distance_ratio == 0.0

    modified_ast = {"op": "PRESENT", "nodeId": "edited", "fieldPath": "mh_licence_number"}
    assert compute_edit_distance_ratio(artifact.rule_ast, modified_ast) > 0.0


def test_deogen_mismatch_triggers_repair_and_fixes_within_budget() -> None:
    clause = SegmentedClause(
        clause_id="C2",
        citation_ref="MH_MLA_2014 Sec 31",
        source_text="No state money-lender shall charge interest exceeding 18.0 percent per annum.",
    )
    irac = IracDecomposition(
        issue="Rate cap",
        rule_summary="Max 18%",
        actor_scope=["STATE_LENDER"],
        jurisdictions=["MH"],
        citation_quotes=["charge interest exceeding 18.0 percent per annum"],
    )
    # Schema-valid but wrong operator (GTE instead of LTE -> PASS and FAIL swapped)
    broken_bundle = CompiledClauseBundle(
        applicability_ast=StringInSetNode(
            nodeId="app", fieldPath="target_state", allowedValues=["MH"], negate=False
        ),
        rule_ast=AllOfNode(
            nodeId="r-bad",
            children=[
                {
                    "op": "DECIMAL_CMP",
                    "nodeId": "c1",
                    "leftFieldPath": "interest_rate_pct",
                    "operator": "GTE",
                    "rightLiteral": 18.0,
                }
            ],
        ),
        deo_gen_fixtures=[
            DeoGenFixture(
                scenario="PASS",
                company_type="STATE_LENDER",
                target_state="MH",
                facts={"interest_rate_pct": 15.0},
                expected_applicable=True,
                expected_verdict="PASS",
            ),
            DeoGenFixture(
                scenario="FAIL",
                company_type="STATE_LENDER",
                target_state="MH",
                facts={"interest_rate_pct": 21.0},
                expected_applicable=True,
                expected_verdict="FAIL",
            ),
        ],
        citation_edges=[],
        grounded_quote="charge interest exceeding 18.0 percent per annum",
    )
    fixed_bundle = broken_bundle.model_copy(
        update={
            "rule_ast": AllOfNode(
                nodeId="r-ok",
                children=[
                    {
                        "op": "DECIMAL_CMP",
                        "nodeId": "c1",
                        "leftFieldPath": "interest_rate_pct",
                        "operator": "LTE",
                        "rightLiteral": 18.0,
                    }
                ],
            )
        }
    )

    stub = _StubInstructor([irac, broken_bundle, fixed_bundle])
    settings = Settings(COMPLIANCE_LLM_MODE="AIRGAPPED", LLM_PROVIDER="ollama", OLLAMA_KEEP_ALIVE=0)
    artifact = compile_clause_with_repair(
        clause,
        jurisdiction="MH",
        title="Money Lending Act",
        settings=settings,
        instructor_client=stub,
        max_repair_attempts=10,
        enforce_deogen_parity=True,
    )
    assert artifact.schema_valid is True
    assert artifact.repair_attempts == 2
    assert artifact.repair_error is None
    assert score_compiled_clauses([artifact]).boundary_fixture_pass_rate == 1.0


def test_ingest_endpoint_requires_internal_token_and_returns_review_pending(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("COMPLIANCE_LLM_MODE", "AIRGAPPED")
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "secret-token")

    with TestClient(app) as client:
        # Missing token -> 401
        unauth = client.post(
            "/v1/internal/ingest-regulation",
            json={
                "ruleId": "MH_MLA_SEC4",
                "issuer": "Govt of Maharashtra",
                "jurisdiction": "MH",
                "domainPack": "STATE_LENDING",
                "title": "Money Lending",
                "sourceType": "text",
                "rawContent": "Section 4 Test",
            },
        )
        assert unauth.status_code == 401

        # Valid token with monkeypatched compiler -> 200 & status == REVIEW_PENDING
        def _fake_compile(**kwargs):
            from app.compiler.irac_compiler import CompiledClauseArtifact

            art = CompiledClauseArtifact(
                clause_id="C1",
                citation_ref="Sec 4",
                source_text="Section 4 Every lender must hold a valid licence.",
                irac=IracDecomposition(issue="i", rule_summary="r"),
                applicability_ast={"op": "PRESENT", "nodeId": "a1", "fieldPath": "company_type"},
                rule_ast={"op": "PRESENT", "nodeId": "r1", "fieldPath": "licence_id"},
                ast_sha256="2b" * 32,
                deo_gen_fixtures=[
                    {
                        "scenario": "PASS",
                        "company_type": "STATE_LENDER",
                        "target_state": "MH",
                        "facts": {"licence_id": "L1"},
                        "expected_applicable": True,
                        "expected_verdict": "PASS",
                    }
                ],
                citation_edges=[],
                grounded_quote="Every lender must hold a valid licence.",
                schema_valid=True,
                round_trip_ok=True,
                repair_attempts=1,
            )
            from app.compiler.irac_compiler import canonical_ast_sha256

            art.ast_sha256 = canonical_ast_sha256(art.rule_ast)
            return art.source_text, [art]

        monkeypatch.setattr("app.main._compile_clauses_sync", _fake_compile)
        resp = client.post(
            "/v1/internal/ingest-regulation",
            headers={"X-Internal-Service-Token": "secret-token"},
            json={
                "ruleId": "MH_MLA_SEC4",
                "issuer": "Govt of Maharashtra",
                "jurisdiction": "MH",
                "domainPack": "STATE_LENDING",
                "title": "Money Lending",
                "sourceType": "text",
                "rawContent": "Section 4 Every lender must hold a valid licence.",
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "REVIEW_PENDING"
        assert body["metrics"]["schemaValidRate"] == 1.0
        assert body["metrics"]["boundaryFixturePassRate"] == 1.0

