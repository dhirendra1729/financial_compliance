"""Smoke and air-gap invariant tests for Phase 0 Python LLM skeleton."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.config import AirGapViolationError, Settings
from app.main import app


def test_health_endpoint_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("COMPLIANCE_LLM_MODE", "AIRGAPPED")
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    with TestClient(app) as client:
        resp = client.get("/v1/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "ok"
        assert body["service"] == "python-llm"
        assert body["mode"] == "AIRGAPPED"


def test_airgap_rejects_external_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-forbidden")
    s = Settings(COMPLIANCE_LLM_MODE="AIRGAPPED", LLM_PROVIDER="ollama")
    with pytest.raises(AirGapViolationError, match="OPENAI_API_KEY"):
        s.validate_airgap_invariants()


def test_airgap_rejects_non_ollama_provider() -> None:
    s = Settings(COMPLIANCE_LLM_MODE="AIRGAPPED", LLM_PROVIDER="openai")
    with pytest.raises(AirGapViolationError, match="LLM_PROVIDER"):
        s.validate_airgap_invariants()


def test_airgap_rejects_public_ip_url() -> None:
    s = Settings(
        COMPLIANCE_LLM_MODE="AIRGAPPED",
        LLM_PROVIDER="ollama",
        OLLAMA_BASE_URL="https://8.8.8.8:11434",
    )
    with pytest.raises(AirGapViolationError, match="public IP"):
        s.validate_airgap_invariants()

