"""Tests for Z3 rule consistency verification and MaxSMT remediation."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.solver.z3_verifier import (
    RuleAstSpec,
    compute_maxsmt_remediation,
    verify_rules_consistency,
)


def _interest_cap_rule(rule_id: str, cap: float, operator: str = "LTE") -> RuleAstSpec:
    return RuleAstSpec(
        rule_id=rule_id,
        version_num=1,
        jurisdiction="MH",
        applicability_ast={
            "op": "IN_SET",
            "nodeId": "app_state",
            "fieldPath": "operating_state",
            "allowedValues": ["MH"],
            "negate": False,
        },
        rule_ast={
            "op": "DECIMAL_CMP",
            "nodeId": f"cap_{rule_id}",
            "leftFieldPath": "interest_rate_pct",
            "operator": operator,
            "rightLiteral": cap,
        },
    )


def test_verify_rules_consistent_and_regression_witness():
    v1 = _interest_cap_rule("MH_MLA_MAX_RATE", 18.0, "LTE")
    v2 = RuleAstSpec(
        rule_id="MH_MLA_MAX_RATE",
        version_num=2,
        jurisdiction="MH",
        applicability_ast=v1.applicability_ast,
        rule_ast={
            "op": "DECIMAL_CMP",
            "nodeId": "cap_v2",
            "leftFieldPath": "interest_rate_pct",
            "operator": "LTE",
            "rightLiteral": 15.0,
        },
    )

    res = verify_rules_consistency(rules=[v2], baseline_rules=[v1])
    assert res.status == "SAT"
    assert res.satisfiable is True
    assert res.conflicting_rule_ids == []
    assert res.regression_witness is not None
    witness_rate = res.regression_witness["interest_rate_pct"]
    assert 15.0 < witness_rate <= 18.0


def test_verify_rules_detects_unsat_conflict():
    r1 = _interest_cap_rule("RULE_LOW_CAP", 12.0, "LTE")
    r2 = _interest_cap_rule("RULE_HIGH_FLOOR", 16.0, "GTE")

    res = verify_rules_consistency(rules=[r1, r2])
    assert res.status == "UNSAT_CONFLICT"
    assert res.satisfiable is False
    assert set(res.conflicting_rule_ids) == {"RULE_LOW_CAP", "RULE_HIGH_FLOOR"}


def test_maxsmt_minimal_remediation_preserves_unrelated_and_immutable_fields():
    rule = RuleAstSpec(
        rule_id="MH_MLA_V2",
        version_num=2,
        jurisdiction="MH",
        applicability_ast={
            "op": "IN_SET",
            "nodeId": "app_state",
            "fieldPath": "operating_state",
            "allowedValues": ["MH"],
            "negate": False,
        },
        rule_ast={
            "op": "ALL_OF",
            "nodeId": "all",
            "children": [
                {
                    "op": "DECIMAL_CMP",
                    "nodeId": "rate_cap",
                    "leftFieldPath": "interest_rate_pct",
                    "operator": "LTE",
                    "rightLiteral": 15.0,
                },
                {
                    "op": "DECIMAL_CMP",
                    "nodeId": "fee_cap",
                    "leftFieldPath": "processing_fee_pct",
                    "operator": "LTE",
                    "rightLiteral": 2.0,
                },
            ],
        },
    )

    res = compute_maxsmt_remediation(
        rules=[rule],
        current_facts={
            "operating_state": "MH",
            "interest_rate_pct": 18.0,
            "processing_fee_pct": 1.5,
        },
        immutable_fields=["operating_state"],
    )
    assert res.status == "OPTIMAL"
    assert "interest_rate_pct" in res.recommended_changes
    assert res.recommended_changes["interest_rate_pct"]["to"] == 15.0
    assert "processing_fee_pct" not in res.recommended_changes
    assert res.remediated_facts["processing_fee_pct"] == 1.5
    assert res.remediated_facts["operating_state"] == "MH"


def test_internal_solver_endpoints_require_token_and_return_payload():
    client = TestClient(app)
    payload = {
        "rules": [
            {
                "ruleId": "MH_V2",
                "versionNum": 2,
                "jurisdiction": "MH",
                "ruleAst": {
                    "op": "DECIMAL_CMP",
                    "nodeId": "n1",
                    "leftFieldPath": "interest_rate_pct",
                    "operator": "LTE",
                    "rightLiteral": 15,
                },
            }
        ],
        "currentFacts": {"interest_rate_pct": 17.5},
        "immutableFields": [],
    }
    unauthorized = client.post("/v1/internal/solver/remediate", json=payload)
    assert unauthorized.status_code == 401

    token = get_settings().internal_service_token
    ok = client.post(
        "/v1/internal/solver/remediate",
        json=payload,
        headers={"X-Internal-Service-Token": token},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["status"] == "OPTIMAL"
    assert body["recommendedChanges"]["interest_rate_pct"]["to"] == 15.0

    verify_ok = client.post(
        "/v1/internal/solver/verify",
        json={"rules": payload["rules"], "assumeApplicable": True},
        headers={"X-Internal-Service-Token": token},
    )
    assert verify_ok.status_code == 200
    assert verify_ok.json()["satisfiable"] is True
