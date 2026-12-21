from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.compiler.demo_parser import parse_plain_english_demo
from app.config import Settings, get_settings
from app.gateway.dispatcher import DispatchContext
from app.main import app


def test_demo_parser_extracts_ast_and_facts_cleanly(monkeypatch: pytest.MonkeyPatch) -> None:
    valid_payload = json.dumps(
        {
            "reasoning_summary": "Borrowers in MH cannot exceed 18.0% simple interest.",
            "supported": True,
            "rule_ast": {
                "op": "ALL_OF",
                "nodeId": "mh-cap",
                "children": [
                    {"op": "IN_SET", "nodeId": "st", "fieldPath": "state", "allowedValues": ["MH"], "negate": False},
                    {"op": "DECIMAL_CMP", "nodeId": "rt", "leftFieldPath": "simple_interest_pct", "operator": "LTE", "rightLiteral": 18.0},
                ],
            },
            "facts": {"state": "MH", "simple_interest_pct": 21.5},
        }
    )
    monkeypatch.setattr(
        "app.compiler.demo_parser.invoke_structured_chat",
        lambda **kwargs: (valid_payload, "qwen2.5:7b"),
    )
    res = parse_plain_english_demo(
        plain_rule_text="In MH simple interest must be at most 18%",
        plain_scenario_text="Customer in MH charged 21.5%",
        settings=Settings(),
        dispatch_context=DispatchContext(mode="LOCAL_OLLAMA"),
        unload_after=False,
    )
    assert res.supported is True
    assert res.rule_ast is not None and res.rule_ast["op"] == "ALL_OF"
    assert res.facts["simple_interest_pct"] == 21.5


def test_demo_parser_rejects_cel_leaf_injection(monkeypatch: pytest.MonkeyPatch) -> None:
    cel_payload = json.dumps(
        {
            "reasoning_summary": "Injected CEL node",
            "supported": True,
            "rule_ast": {"op": "CEL_LEAF", "nodeId": "evil", "expression": "1 == 1"},
            "facts": {},
        }
    )
    monkeypatch.setattr(
        "app.compiler.demo_parser.invoke_structured_chat",
        lambda **kwargs: (cel_payload, "qwen2.5:7b"),
    )
    with pytest.raises(ValueError, match="Unable to parse plain-English rule reliably"):
        parse_plain_english_demo(
            plain_rule_text="Test",
            plain_scenario_text="Test",
            settings=Settings(),
            dispatch_context=DispatchContext(mode="LOCAL_OLLAMA"),
            unload_after=False,
        )


def test_demo_parse_endpoint_requires_token_and_enforces_length(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")
    get_settings.cache_clear()
    try:
        client = TestClient(app)
        r1 = client.post("/v1/internal/demo/parse", json={"plainRuleText": "Too short rule"})
        assert r1.status_code == 401

        r2 = client.post(
            "/v1/internal/demo/parse",
            headers={"X-Internal-Service-Token": "dev-internal-token-change-me"},
            json={"plainRuleText": "a" * 2005},
        )
        assert r2.status_code == 422
    finally:
        get_settings.cache_clear()

