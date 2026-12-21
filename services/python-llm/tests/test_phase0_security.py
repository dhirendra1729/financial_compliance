"""Phase 0 security tests for GAP-06 (Air-Gap BYOK Lock), GAP-07 (file_path Allowlist), and internal token guard."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.gateway.dispatcher import DispatchContext, LlmGatewayError, invoke_structured_chat
from app.ingestion.subprocess_docling import extract_document
from app.main import app


BYOK_HEADERS_BASE = {
    "X-Internal-Service-Token": "dev-internal-token-change-me",
    "X-KFS-LLM-Mode": "BYOK_API",
    "X-KFS-BYOK-Dialect": "openai",
    "X-KFS-BYOK-Base-Url": "https://api.openai.com/v1",
    "X-KFS-BYOK-Model": "gpt-4o-mini",
    "X-KFS-BYOK-Api-Key": "sk-test-blocked-in-airgap",
}


@pytest.mark.parametrize(
    ("endpoint", "payload"),
    [
        (
            "/v1/internal/ingest-regulation",
            {
                "ruleId": "R-AIRGAP-1",
                "issuer": "RBI",
                "jurisdiction": "IN",
                "domainPack": "KFS",
                "title": "Test Regulation",
                "sourceType": "text",
                "rawContent": "Section 1 APR shall not exceed 24%.",
            },
        ),
        (
            "/v1/internal/audit-extract",
            {
                "companyId": "CO-1",
                "documents": [
                    {"docKind": "KFS", "sourceType": "text", "rawContent": "Sanctioned Amount: Rs 20,000"}
                ],
            },
        ),
        (
            "/v1/internal/assistant/synthesize",
            {
                "question": "What is the APR cap?",
                "useLlm": True,
                "chunks": [
                    {
                        "chunkId": "c1",
                        "sourceKind": "REGULATION",
                        "tenantId": "GLOBAL",
                        "ruleId": "R1",
                        "ruleStatus": "ACTIVE",
                        "content": "APR cap is 24%.",
                    }
                ],
            },
        ),
        (
            "/v1/internal/demo/parse",
            {
                "plainRuleText": "APR must not exceed 24 percent",
                "plainScenarioText": "Loan APR is 26 percent",
            },
        ),
        (
            "/v1/internal/llm/test-connection",
            {
                "providerDialect": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "modelId": "gpt-4o-mini",
                "apiKey": "sk-test-blocked-in-airgap",
            },
        ),
    ],
)
def test_airgap_hard_lock_forbids_byok_override_by_default(
    endpoint: str,
    payload: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("COMPLIANCE_LLM_MODE", "AIRGAPPED")
    monkeypatch.delenv("COMPLIANCE_ALLOW_BYOK_OVERRIDE", raising=False)
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")
    get_settings.cache_clear()

    def _forbid_network(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("Outbound network call MUST NOT occur when air-gap lock rejects BYOK")

    monkeypatch.setattr(httpx.Client, "post", _forbid_network)
    monkeypatch.setattr(httpx.Client, "get", _forbid_network)

    try:
        with TestClient(app) as client:
            resp = client.post(endpoint, headers=BYOK_HEADERS_BASE, json=payload)
        assert resp.status_code == 403, f"Expected 403 for {endpoint}, got {resp.status_code}: {resp.text}"
        body = resp.json()
        assert body["error_code"] == "AIRGAP_BYOK_FORBIDDEN"
    finally:
        get_settings.cache_clear()


def test_airgap_hard_lock_blocks_direct_dispatcher_invocation() -> None:
    strict_settings = Settings(
        COMPLIANCE_LLM_MODE="AIRGAPPED",
        COMPLIANCE_ALLOW_BYOK_OVERRIDE=False,
    )
    with pytest.raises(LlmGatewayError) as exc_info:
        invoke_structured_chat(
            context=DispatchContext(
                mode="BYOK_API",
                provider_dialect="openai",
                base_url="https://api.openai.com/v1",
                model_id="gpt-4o-mini",
                api_key=SecretStr("sk-test-blocked"),
            ),
            settings=strict_settings,
            system_prompt="sys",
            user_prompt="usr",
        )
    assert exc_info.value.status_code == 403
    assert exc_info.value.error_code == "AIRGAP_BYOK_FORBIDDEN"


@pytest.mark.parametrize(
    ("llm_mode", "allow_override"),
    [
        ("AIRGAPPED", "true"),
        ("CLOUD", "false"),
        ("HYBRID_BYOK", "false"),
    ],
)
def test_byok_permitted_when_override_enabled_or_cloud_mode(
    llm_mode: str,
    allow_override: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("COMPLIANCE_LLM_MODE", llm_mode)
    monkeypatch.setenv("COMPLIANCE_ALLOW_BYOK_OVERRIDE", allow_override)
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")
    get_settings.cache_clear()

    def _fake_parse(**kwargs: Any) -> Any:
        from app.compiler.demo_parser import DemoParseResult

        return DemoParseResult(
            supported=True,
            unsupported_reason=None,
            reasoning_summary="Parsed via BYOK",
            rule_ast={"op": "PRESENT", "nodeId": "p1", "fieldPath": "apr"},
            facts={"apr": 22.0},
            model_used="openai/gpt-4o-mini",
        )

    monkeypatch.setattr("app.main.parse_plain_english_demo", _fake_parse)

    try:
        with TestClient(app) as client:
            resp = client.post(
                "/v1/internal/demo/parse",
                headers=BYOK_HEADERS_BASE,
                json={"plainRuleText": "APR must not exceed 24 percent"},
            )
        assert resp.status_code == 200, f"Expected 200 for mode={llm_mode} override={allow_override}: {resp.text}"
        assert resp.json()["modelUsed"] == "openai/gpt-4o-mini"
    finally:
        get_settings.cache_clear()


def test_extract_document_rejects_absolute_traversal_and_symlink_escape(tmp_path: Path) -> None:
    allowed_dir = tmp_path / "allowed"
    allowed_dir.mkdir()
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    secret_file = outside_dir / "secret.txt"
    secret_file.write_text("TOP_SECRET_CREDENTIAL", encoding="utf-8")

    escape_link = allowed_dir / "escape.txt"
    escape_link.symlink_to(secret_file)

    # 1. Arbitrary absolute path outside allowed_ingest_dir
    with pytest.raises(ValueError, match="INVALID_FILE_PATH"):
        extract_document(
            source_type="text",
            file_path="/etc/passwd",
            allowed_ingest_dir=str(allowed_dir),
        )

    # 2. Relative traversal escaping allowed_ingest_dir
    with pytest.raises(ValueError, match="INVALID_FILE_PATH"):
        extract_document(
            source_type="html",
            file_path="../../etc/passwd",
            allowed_ingest_dir=str(allowed_dir),
        )

    # 3. Symlink inside allowed_ingest_dir targeting outside file
    with pytest.raises(ValueError, match="INVALID_FILE_PATH"):
        extract_document(
            source_type="text",
            file_path=str(escape_link),
            allowed_ingest_dir=str(allowed_dir),
        )

    # 4. Legitimate file inside allowed_ingest_dir succeeds
    legit_file = allowed_dir / "regulation.txt"
    legit_file.write_text("Section 4 Every lender must hold a licence.", encoding="utf-8")
    extracted = extract_document(
        source_type="text",
        file_path=str(legit_file),
        allowed_ingest_dir=str(allowed_dir),
    )
    assert "Every lender must hold a licence." in extracted.markdown_text


@pytest.mark.parametrize("bad_path", ["/etc/passwd", "../../etc/passwd", "   ", "valid.txt\x00.pdf"])
def test_http_endpoints_reject_traversal_and_arbitrary_file_read_with_400(
    bad_path: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allowed_dir = tmp_path / "ingest"
    allowed_dir.mkdir()
    monkeypatch.setenv("COMPLIANCE_LLM_MODE", "AIRGAPPED")
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")
    monkeypatch.setenv("ALLOWED_INGEST_DIR", str(allowed_dir))
    get_settings.cache_clear()

    headers = {"X-Internal-Service-Token": "dev-internal-token-change-me"}
    try:
        with TestClient(app) as client:
            r1 = client.post(
                "/v1/internal/ingest-regulation",
                headers=headers,
                json={
                    "ruleId": "R-TRAV",
                    "issuer": "RBI",
                    "jurisdiction": "IN",
                    "domainPack": "KFS",
                    "title": "Traversal Test",
                    "sourceType": "text",
                    "filePath": bad_path,
                },
            )
            assert r1.status_code == 400, f"Expected 400 on ingest-regulation: {r1.status_code} {r1.text}"
            assert r1.json()["error_code"] == "INVALID_FILE_PATH"

            r2 = client.post(
                "/v1/internal/audit-extract",
                headers=headers,
                json={
                    "companyId": "CO-1",
                    "documents": [{"docKind": "KFS", "sourceType": "text", "filePath": bad_path}],
                },
            )
            assert r2.status_code == 400, f"Expected 400 on audit-extract: {r2.status_code} {r2.text}"
            assert r2.json()["error_code"] == "INVALID_FILE_PATH"
    finally:
        get_settings.cache_clear()


def test_http_endpoints_reject_symlink_escape_and_accept_allowed_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allowed_dir = tmp_path / "ingest"
    allowed_dir.mkdir()
    outside_file = tmp_path / "outside.txt"
    outside_file.write_text("SECRET_OUTSIDE", encoding="utf-8")
    symlink_file = allowed_dir / "link.txt"
    symlink_file.symlink_to(outside_file)

    legit_file = allowed_dir / "valid_kfs.txt"
    legit_file.write_text("Sanctioned Loan Amount: Rs. 20,000.00", encoding="utf-8")

    monkeypatch.setenv("COMPLIANCE_LLM_MODE", "AIRGAPPED")
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")
    monkeypatch.setenv("ALLOWED_INGEST_DIR", str(allowed_dir))
    get_settings.cache_clear()

    async def _fake_extract(*, raw_document_text: str, settings: Any, unload_after: bool = True) -> Any:
        from app.extractor.span_extractor import VerifiedDocumentFacts

        return VerifiedDocumentFacts(
            facts={"sanctioned_amount": 20000.0},
            verified_quotes={"sanctioned_amount": "Sanctioned Loan Amount: Rs. 20,000.00"},
            unverified_fields=[],
            missing_fields=[],
        )

    monkeypatch.setattr("app.main.extract_verified_document_facts", _fake_extract)

    headers = {"X-Internal-Service-Token": "dev-internal-token-change-me"}
    try:
        with TestClient(app) as client:
            r_bad = client.post(
                "/v1/internal/audit-extract",
                headers=headers,
                json={
                    "companyId": "CO-1",
                    "documents": [{"docKind": "KFS", "sourceType": "text", "filePath": str(symlink_file)}],
                },
            )
            assert r_bad.status_code == 400
            assert r_bad.json()["error_code"] == "INVALID_FILE_PATH"

            r_ok = client.post(
                "/v1/internal/audit-extract",
                headers=headers,
                json={
                    "companyId": "CO-1",
                    "documents": [{"docKind": "KFS", "sourceType": "text", "filePath": str(legit_file)}],
                },
            )
            assert r_ok.status_code == 200
            assert r_ok.json()["facts"]["sanctioned_amount"] == 20000.0
    finally:
        get_settings.cache_clear()


def test_non_default_internal_token_enforced_outside_laptop_profile() -> None:
    with pytest.raises(ValueError, match="INTERNAL_SERVICE_TOKEN"):
        Settings(
            COMPLIANCE_DEV_PROFILE="PRODUCTION",
            INTERNAL_SERVICE_TOKEN="dev-internal-token-change-me",
        )

    with pytest.raises(ValueError, match="INTERNAL_SERVICE_TOKEN"):
        Settings(
            COMPLIANCE_DEV_PROFILE="STAGING",
            INTERNAL_SERVICE_TOKEN="   ",
        )

    strong = Settings(
        COMPLIANCE_DEV_PROFILE="PRODUCTION",
        INTERNAL_SERVICE_TOKEN="kfs-prod-token-9f8e7d6c5b4a3210",
    )
    strong.validate_airgap_invariants()
    assert strong.internal_service_token == "kfs-prod-token-9f8e7d6c5b4a3210"
