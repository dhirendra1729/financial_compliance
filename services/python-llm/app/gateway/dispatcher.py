"""Provider-agnostic BYOK LLM dispatch, schema portability helpers, and connection probing."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any, Callable, Literal

import httpx
from pydantic import BaseModel, Field, SecretStr

from app.config import Settings
from app.gateway.ssrf_guard import SsrfBlockedError, SsrfSafeTransport, validate_external_base_url

ProviderDialect = Literal["openai", "anthropic", "gemini", "openai_compatible"]
LlmMode = Literal["LOCAL_OLLAMA", "BYOK_API"]

PROVIDER_DEFAULT_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
}

PROVIDER_DEFAULT_MODELS: dict[str, str] = {
    "openai": "gpt-4o-mini",
    "anthropic": "claude-3-5-sonnet-latest",
    "gemini": "gemini-2.5-flash",
    "openai_compatible": "gpt-4o-mini",
}

_TOKEN_SCRUB_PATTERNS = (
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{8,}"),
    re.compile(r"sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_\-]{12,}"),
    re.compile(r"AIza[0-9A-Za-z\-_]{16,}"),
    re.compile(r"ya29\.[0-9A-Za-z\-_]+"),
    re.compile(r"(?:hf_|gsk_|xai-)[A-Za-z0-9_\-]{10,}"),
    re.compile(r"(?i)Bearer\s+[A-Za-z0-9\-._~+/]+=*"),
)


def scrub_secret_text(text: str, max_len: int = 240) -> str:
    """Defense-in-depth scrubbing of token-like shapes and excessive upstream error bodies."""
    if not text:
        return ""
    cleaned = text
    for pat in _TOKEN_SCRUB_PATTERNS:
        cleaned = pat.sub("[REDACTED_SECRET]", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_len:
        return cleaned[:max_len] + "..."
    return cleaned


def configure_safe_loggers() -> None:
    """Prevent httpx/httpcore/SDK clients from emitting wire Authorization or x-api-key headers."""
    for name in ("httpx", "httpcore", "openai", "anthropic"):
        logging.getLogger(name).setLevel(logging.WARNING)


def strip_markdown_fences(raw_text: str) -> str:
    """Remove optional ```json ... ``` wrappers emitted by models without changing semantic values."""
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json|JSON)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text).strip()
    if not (text.startswith("{") or text.startswith("[")):
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            text = text[start : end + 1]
    return text.strip()


class DispatchContext(BaseModel):
    """Per-request transient routing context resolving Local Ollama vs BYOK API."""

    mode: LlmMode = "LOCAL_OLLAMA"
    provider_dialect: ProviderDialect = "openai_compatible"
    base_url: str | None = None
    model_id: str | None = None
    api_key: SecretStr | None = Field(default=None, repr=False)


class LlmGatewayError(RuntimeError):
    """Sanitized upstream/gateway failure with zero secret header or body leakage."""

    def __init__(
        self,
        *,
        status_code: int,
        error_code: str,
        safe_message: str,
        request_id: str | None = None,
    ) -> None:
        super().__init__(safe_message)
        self.status_code = status_code
        self.error_code = error_code
        self.safe_message = scrub_secret_text(safe_message)
        self.request_id = request_id


def assert_byok_permitted(settings: Settings | None) -> None:
    """Hard-lock outbound BYOK dispatch when running in strict AIRGAPPED mode (GAP-06)."""
    if settings is not None and not settings.is_byok_permitted():
        raise LlmGatewayError(
            status_code=403,
            error_code="AIRGAP_BYOK_FORBIDDEN",
            safe_message=(
                "BYOK_API external LLM dispatch is forbidden while COMPLIANCE_LLM_MODE=AIRGAPPED "
                "and COMPLIANCE_ALLOW_BYOK_OVERRIDE=false."
            ),
        )


@dataclass(frozen=True)
class ConnectionTestResult:
    ok: bool
    status: str
    message: str
    available_models: list[str]


def _default_byok_client_factory(timeout_s: float) -> httpx.Client:
    return httpx.Client(
        transport=SsrfSafeTransport(),
        follow_redirects=False,
        timeout=httpx.Timeout(timeout_s, connect=min(4.0, timeout_s)),
    )


def _resolve_byok_endpoint(context: DispatchContext) -> tuple[str, str, str]:
    dialect = context.provider_dialect
    raw_url = (context.base_url or "").strip() or PROVIDER_DEFAULT_BASE_URLS.get(dialect, "")
    if not raw_url:
        raise LlmGatewayError(
            status_code=400,
            error_code="MISSING_BASE_URL",
            safe_message="Custom OpenAI-compatible provider requires an HTTPS base_url.",
        )
    try:
        validated = validate_external_base_url(raw_url)
    except SsrfBlockedError as exc:
        raise LlmGatewayError(
            status_code=400,
            error_code="SSRF_BLOCKED_URL",
            safe_message=str(exc),
        ) from exc

    model = (context.model_id or "").strip() or PROVIDER_DEFAULT_MODELS.get(dialect, "gpt-4o-mini")
    if context.api_key is None or not context.api_key.get_secret_value().strip():
        raise LlmGatewayError(
            status_code=401,
            error_code="MISSING_API_KEY",
            safe_message="BYOK_API mode requires an active non-empty API key.",
        )
    return validated.canonical_url, model, context.api_key.get_secret_value().strip()


def _anthropic_v1_url(canonical_base: str, suffix: str) -> str:
    if canonical_base.endswith("/v1"):
        return f"{canonical_base}/{suffix.lstrip('/')}"
    return f"{canonical_base}/v1/{suffix.lstrip('/')}"


def _project_http_error(resp: httpx.Response, provider: str) -> LlmGatewayError:
    req_id = resp.headers.get("x-request-id") or resp.headers.get("request-id")
    err_type = "UPSTREAM_HTTP_ERROR"
    detail = ""
    try:
        data = resp.json()
        if isinstance(data, dict) and isinstance(data.get("error"), dict):
            err_type = str(data["error"].get("type") or data["error"].get("code") or err_type)
            detail = str(data["error"].get("message") or "")
        elif isinstance(data, dict):
            detail = str(data.get("message") or "")
    except Exception:
        detail = resp.text[:160]

    code = "AUTH_FAILED" if resp.status_code in (401, 403) else err_type
    msg = f"{provider} returned HTTP {resp.status_code}: {scrub_secret_text(detail, max_len=160)}"
    return LlmGatewayError(
        status_code=resp.status_code,
        error_code=code,
        safe_message=msg,
        request_id=req_id,
    )


def _normalize_chat_history(
    history: list[dict[str, str]] | None,
    *,
    max_turns: int = 20,
) -> list[dict[str, str]]:
    """Keep recent non-empty user/assistant turns within bounded context length."""
    if not history:
        return []
    cleaned: list[dict[str, str]] = []
    for item in history[-max_turns:]:
        role = str(item.get("role", "")).strip().lower()
        content = str(item.get("content", "")).strip()
        if role in ("user", "assistant") and content:
            cleaned.append({"role": role, "content": content[:2400]})
    return cleaned


def _anthropic_messages(
    history: list[dict[str, str]],
    user_prompt: str,
) -> list[dict[str, str]]:
    """Anthropic requires strictly alternating user/assistant turns ending with user."""
    raw_msgs = [*history, {"role": "user", "content": user_prompt}]
    merged: list[dict[str, str]] = []
    for msg in raw_msgs:
        if not merged:
            if msg["role"] != "user":
                continue
            merged.append(dict(msg))
        elif merged[-1]["role"] == msg["role"]:
            merged[-1]["content"] = f"{merged[-1]['content']}\n\n{msg['content']}"
        else:
            merged.append(dict(msg))
    return merged or [{"role": "user", "content": user_prompt}]


def invoke_structured_chat(
    *,
    context: DispatchContext,
    settings: Settings,
    system_prompt: str,
    user_prompt: str,
    history: list[dict[str, str]] | None = None,
    json_schema: dict[str, Any] | None = None,
    schema_name: str = "structured_response",
    response_mode: Literal["json", "text"] = "json",
    keep_alive: str | int = "2m",
    timeout_s: float = 45.0,
    max_tokens: int = 1800,
    temperature: float = 0.0,
    num_ctx: int = 8192,
    client_factory: Callable[[float], httpx.Client] | None = None,
) -> tuple[str, str]:
    """Dispatch structured or grounded text chat either to local Ollama or transiently to an external BYOK provider."""
    configure_safe_loggers()
    clean_history = _normalize_chat_history(history)

    if context.mode == "LOCAL_OLLAMA":
        payload: dict[str, Any] = {
            "model": settings.ollama_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                *clean_history,
                {"role": "user", "content": user_prompt},
            ],
            "stream": False,
            "keep_alive": keep_alive,
            "options": {
                "temperature": temperature,
                "num_ctx": num_ctx,
                "num_predict": max_tokens,
            },
        }
        if response_mode == "json":
            payload["format"] = "json"
        url = f"{settings.ollama_base_url.rstrip('/')}/api/chat"
        try:
            with httpx.Client(timeout=timeout_s) as client:
                resp = client.post(url, json=payload)
                resp.raise_for_status()
                content = (resp.json().get("message") or {}).get("content", "")
            out = strip_markdown_fences(content) if response_mode == "json" else content.strip()
            return out, settings.ollama_model
        except httpx.HTTPError as exc:
            raise LlmGatewayError(
                status_code=502,
                error_code="OLLAMA_UNAVAILABLE",
                safe_message=f"Local Ollama request failed: {scrub_secret_text(str(exc))}",
            ) from exc

    assert_byok_permitted(settings)
    canonical_base, model_id, secret_key = _resolve_byok_endpoint(context)
    dialect = context.provider_dialect
    factory = client_factory or _default_byok_client_factory

    try:
        with factory(timeout_s) as client:
            if dialect == "anthropic":
                body: dict[str, Any] = {
                    "model": model_id,
                    "max_tokens": max_tokens,
                    "temperature": temperature,
                    "system": system_prompt,
                    "messages": _anthropic_messages(clean_history, user_prompt),
                }
                if response_mode == "json" and json_schema is not None:
                    body["output_config"] = {
                        "format": {"type": "json_schema", "schema": json_schema}
                    }
                resp = client.post(
                    _anthropic_v1_url(canonical_base, "messages"),
                    headers={
                        "x-api-key": secret_key,
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json=body,
                )
                if resp.status_code >= 400:
                    raise _project_http_error(resp, "anthropic")
                data = resp.json()
                stop_reason = data.get("stop_reason")
                if stop_reason == "refusal":
                    raise LlmGatewayError(
                        status_code=422,
                        error_code="PROVIDER_REFUSAL",
                        safe_message="Anthropic refused to complete the compliance prompt.",
                    )
                text_parts = [
                    blk.get("text", "")
                    for blk in (data.get("content") or [])
                    if isinstance(blk, dict) and blk.get("type") == "text"
                ]
                joined = "\n".join(text_parts)
                return (
                    strip_markdown_fences(joined) if response_mode == "json" else joined.strip(),
                    f"anthropic/{model_id}",
                )

            if dialect == "gemini" and not canonical_base.rstrip("/").endswith("/openai"):
                gen_config: dict[str, Any] = {
                    "temperature": temperature,
                    "maxOutputTokens": max_tokens,
                }
                if response_mode == "json":
                    gen_config["responseMimeType"] = "application/json"
                    if json_schema is not None:
                        gen_config["responseJsonSchema"] = json_schema
                gemini_contents = [
                    {
                        "role": "model" if m["role"] == "assistant" else "user",
                        "parts": [{"text": m["content"]}],
                    }
                    for m in clean_history
                ]
                gemini_contents.append({"role": "user", "parts": [{"text": user_prompt}]})
                resp = client.post(
                    f"{canonical_base}/models/{model_id}:generateContent",
                    headers={
                        "x-goog-api-key": secret_key,
                        "content-type": "application/json",
                    },
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt}]},
                        "contents": gemini_contents,
                        "generationConfig": gen_config,
                    },
                )
                if resp.status_code >= 400:
                    raise _project_http_error(resp, "gemini")
                data = resp.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    raise LlmGatewayError(
                        status_code=422,
                        error_code="PROVIDER_EMPTY_RESPONSE",
                        safe_message="Gemini returned zero completion candidates.",
                    )
                parts = ((candidates[0].get("content") or {}).get("parts")) or []
                text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
                return (
                    strip_markdown_fences(text) if response_mode == "json" else text.strip(),
                    f"gemini/{model_id}",
                )

            # OpenAI or generic OpenAI-compatible gateway
            chat_body: dict[str, Any] = {
                "model": model_id,
                "temperature": temperature,
                "max_tokens": max_tokens,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    *clean_history,
                    {"role": "user", "content": user_prompt},
                ],
            }
            if response_mode == "json":
                if dialect == "openai" and json_schema is not None:
                    chat_body["response_format"] = {
                        "type": "json_schema",
                        "json_schema": {
                            "name": schema_name,
                            "strict": True,
                            "schema": json_schema,
                        },
                    }
                else:
                    chat_body["response_format"] = {"type": "json_object"}

            resp = client.post(
                f"{canonical_base}/chat/completions",
                headers={
                    "Authorization": f"Bearer {secret_key}",
                    "Content-Type": "application/json",
                },
                json=chat_body,
            )
            if resp.status_code >= 400:
                raise _project_http_error(resp, dialect)
            data = resp.json()
            msg = ((data.get("choices") or [{}])[0]).get("message") or {}
            if msg.get("refusal"):
                raise LlmGatewayError(
                    status_code=422,
                    error_code="PROVIDER_REFUSAL",
                    safe_message="Upstream provider refused request under safety policy.",
                )
            raw_content = msg.get("content") or ""
            return (
                strip_markdown_fences(raw_content) if response_mode == "json" else raw_content.strip(),
                f"{dialect}/{model_id}",
            )
    except SsrfBlockedError as exc:
        raise LlmGatewayError(
            status_code=400,
            error_code="SSRF_BLOCKED_URL",
            safe_message=str(exc),
        ) from exc
    except httpx.TimeoutException as exc:
        raise LlmGatewayError(
            status_code=504,
            error_code="PROVIDER_TIMEOUT",
            safe_message=f"External provider timed out after {timeout_s:.1f}s.",
        ) from exc
    except httpx.HTTPError as exc:
        raise LlmGatewayError(
            status_code=502,
            error_code="PROVIDER_NETWORK_ERROR",
            safe_message=f"External provider connection failed: {scrub_secret_text(str(exc))}",
        ) from exc


def test_byok_connection(
    context: DispatchContext,
    *,
    settings: Settings | None = None,
    run_fallback_chat: bool = False,
    timeout_s: float = 8.0,
    client_factory: Callable[[float], httpx.Client] | None = None,
) -> ConnectionTestResult:
    """Validate BYOK credentials via GET /models, with optional 1-token chat dry-run fallback."""
    configure_safe_loggers()
    assert_byok_permitted(settings)
    canonical_base, model_id, secret_key = _resolve_byok_endpoint(context)
    dialect = context.provider_dialect
    factory = client_factory or _default_byok_client_factory

    try:
        with factory(timeout_s) as client:
            if dialect == "anthropic":
                resp = client.get(
                    _anthropic_v1_url(canonical_base, "models?limit=25"),
                    headers={"x-api-key": secret_key, "anthropic-version": "2023-06-01"},
                )
                if resp.status_code == 200:
                    models = [
                        str(m.get("id"))
                        for m in (resp.json().get("data") or [])
                        if isinstance(m, dict) and m.get("id")
                    ]
                    return ConnectionTestResult(True, "VERIFIED", "Connected to Anthropic API.", models)
            elif dialect == "gemini" and not canonical_base.rstrip("/").endswith("/openai"):
                resp = client.get(
                    f"{canonical_base}/models",
                    headers={"x-goog-api-key": secret_key},
                )
                if resp.status_code == 200:
                    models = [
                        str(m.get("name", "")).removeprefix("models/")
                        for m in (resp.json().get("models") or [])
                        if isinstance(m, dict) and m.get("name")
                    ]
                    return ConnectionTestResult(True, "VERIFIED", "Connected to Gemini API.", models)
            else:
                resp = client.get(
                    f"{canonical_base}/models",
                    headers={"Authorization": f"Bearer {secret_key}"},
                )
                if resp.status_code == 200:
                    raw_data = resp.json().get("data") or []
                    models = [
                        str(m.get("id"))
                        for m in raw_data
                        if isinstance(m, dict) and m.get("id")
                    ]
                    return ConnectionTestResult(True, "VERIFIED", "Connected via GET /models.", models)

            if resp.status_code in (400, 401, 403, 404, 405) and run_fallback_chat and model_id:
                try:
                    _, model_label = invoke_structured_chat(
                        context=context,
                        settings=settings or Settings(COMPLIANCE_ALLOW_BYOK_OVERRIDE=True),
                        system_prompt="Reply strictly with JSON {\"ok\": true}.",
                        user_prompt="ping",
                        keep_alive="0",
                        timeout_s=timeout_s,
                        max_tokens=16,
                        client_factory=factory,
                    )
                    return ConnectionTestResult(
                        True,
                        "MODELS_UNSUPPORTED_MANUAL_OK",
                        f"/models returned HTTP {resp.status_code}, but completion probe succeeded on {model_label}.",
                        [model_id],
                    )
                except LlmGatewayError as dry_err:
                    return ConnectionTestResult(False, dry_err.error_code, dry_err.safe_message, [])

            err = _project_http_error(resp, dialect)
            return ConnectionTestResult(False, err.error_code, err.safe_message, [])
    except SsrfBlockedError as exc:
        return ConnectionTestResult(False, "SSRF_BLOCKED_URL", str(exc), [])
    except httpx.TimeoutException:
        return ConnectionTestResult(False, "PROVIDER_TIMEOUT", "Connection test timed out.", [])
    except httpx.HTTPError as exc:
        return ConnectionTestResult(
            False, "PROVIDER_NETWORK_ERROR", scrub_secret_text(str(exc)), []
        )
