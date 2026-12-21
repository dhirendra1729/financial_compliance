from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.gateway.dispatcher import (
    DispatchContext,
    LlmGatewayError,
    invoke_structured_chat,
    scrub_secret_text,
    test_byok_connection as probe_byok_connection,
)
from app.main import app


def test_scrub_secret_text_redacts_vendor_tokens() -> None:
    msg = "Failed with Authorization: Bearer sk-proj-abc1234567890xyz and AIzaSyA123456789012345"
    scrubbed = scrub_secret_text(msg)
    assert "sk-proj-" not in scrubbed
    assert "AIzaSyA" not in scrubbed
    assert "[REDACTED_SECRET]" in scrubbed


def test_dispatch_byok_openai_anthropic_gemini_headers_and_payloads() -> None:
    seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(
            {
                "url": str(request.url),
                "headers": dict(request.headers),
                "body": json.loads(request.content.decode("utf-8")),
            }
        )
        if "anthropic" in str(request.url):
            return httpx.Response(200, json={"stop_reason": "end_turn", "content": [{"type": "text", "text": "{\"ok\":true}"}]})
        if "generativelanguage" in str(request.url):
            return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "```json\n{\"ok\":true}\n```"}]}}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "{\"ok\":true}"}}]})

    def factory(timeout_s: float) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)

    s = Settings(COMPLIANCE_ALLOW_BYOK_OVERRIDE=True)

    raw_o, model_o = invoke_structured_chat(
        context=DispatchContext(
            mode="BYOK_API",
            provider_dialect="openai",
            base_url="https://api.openai.com/v1",
            model_id="gpt-4o-mini",
            api_key=SecretStr("sk-test-openai-key"),
        ),
        settings=s,
        system_prompt="sys",
        user_prompt="usr",
        client_factory=factory,
    )
    assert raw_o == '{"ok":true}' and model_o == "openai/gpt-4o-mini"

    raw_a, model_a = invoke_structured_chat(
        context=DispatchContext(
            mode="BYOK_API",
            provider_dialect="anthropic",
            base_url="https://api.anthropic.com",
            model_id="claude-3-5-sonnet-latest",
            api_key=SecretStr("sk-ant-test-key"),
        ),
        settings=s,
        system_prompt="sys",
        user_prompt="usr",
        json_schema={"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"], "additionalProperties": False},
        client_factory=factory,
    )
    assert raw_a == '{"ok":true}' and model_a == "anthropic/claude-3-5-sonnet-latest"
    assert "output_config" in seen[-1]["body"]

    raw_g, model_g = invoke_structured_chat(
        context=DispatchContext(
            mode="BYOK_API",
            provider_dialect="gemini",
            base_url="https://generativelanguage.googleapis.com/v1beta",
            model_id="gemini-2.5-flash",
            api_key=SecretStr("AIzaSyTestKey1234567890"),
        ),
        settings=s,
        system_prompt="sys",
        user_prompt="usr",
        client_factory=factory,
    )
    assert raw_g == '{"ok":true}' and model_g == "gemini/gemini-2.5-flash"
    # Verify Gemini API key goes strictly in header, never query param
    assert "?key=" not in str(seen[-1]["url"])
    assert seen[-1]["headers"].get("x-goog-api-key") == "AIzaSyTestKey1234567890"


def test_test_byok_connection_models_and_403_manual_fallback() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(403, json={"error": {"message": "models disabled"}})
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"ok": true}'}}]})

    def factory(timeout_s: float) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)

    res = probe_byok_connection(
        DispatchContext(
            mode="BYOK_API",
            provider_dialect="openai_compatible",
            base_url="https://custom-gateway.example/v1",
            model_id="llama-3-70b",
            api_key=SecretStr("custom-token-123456"),
        ),
        run_fallback_chat=True,
        client_factory=factory,
    )
    assert res.ok is True
    assert res.status == "MODELS_UNSUPPORTED_MANUAL_OK"
    assert res.available_models == ["llama-3-70b"]


def test_request_validation_error_never_echoes_submitted_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "dev-internal-token-change-me")
    get_settings.cache_clear()
    try:
        client = TestClient(app)
        resp = client.post(
            "/v1/internal/llm/test-connection",
            headers={"X-Internal-Service-Token": "dev-internal-token-change-me"},
            json={"providerDialect": "invalid_dialect", "apiKey": "sk-super-secret-value-999"},
        )
        assert resp.status_code == 422
        assert "sk-super-secret-value-999" not in resp.text
    finally:
        get_settings.cache_clear()


def test_resolve_dispatch_context_accepts_java_byok_dialect_header() -> None:
    from app.main import resolve_dispatch_context

    ctx = resolve_dispatch_context(
        x_kfs_llm_mode="BYOK_API",
        x_kfs_byok_dialect="anthropic",
        x_kfs_byok_base_url="https://api.anthropic.com",
        x_kfs_byok_model="claude-3-5-sonnet-latest",
        x_kfs_byok_api_key="sk-ant-test-header",
        settings=Settings(COMPLIANCE_ALLOW_BYOK_OVERRIDE=True),
    )
    assert ctx.mode == "BYOK_API"
    assert ctx.provider_dialect == "anthropic"
    assert ctx.model_id == "claude-3-5-sonnet-latest"


def test_irac_compiler_re_raises_byok_gateway_errors_without_retrying() -> None:
    from app.compiler.clause_segmenter import SegmentedClause
    from app.compiler.irac_compiler import compile_clause_with_repair
    import app.compiler.irac_compiler as compiler_mod

    calls = {"count": 0}

    def fake_invoke(**_: object) -> tuple[str, str]:
        calls["count"] += 1
        raise LlmGatewayError(status_code=401, error_code="AUTH_FAILED", safe_message="bad key")

    orig = compiler_mod.invoke_structured_chat
    compiler_mod.invoke_structured_chat = fake_invoke  # type: ignore[assignment]
    try:
        with pytest.raises(LlmGatewayError) as exc_info:
            compile_clause_with_repair(
                SegmentedClause(clause_id="C1", citation_ref="Sec 1", source_text="APR shall not exceed 24%."),
                jurisdiction="RBI",
                title="APR Cap",
                settings=Settings(),
                dispatch_context=DispatchContext(
                    mode="BYOK_API",
                    provider_dialect="openai",
                    api_key=SecretStr("sk-invalid"),
                ),
            )
        assert exc_info.value.error_code == "AUTH_FAILED"
        assert calls["count"] == 1
    finally:
        compiler_mod.invoke_structured_chat = orig  # type: ignore[assignment]


