from __future__ import annotations

import asyncio
import datetime as dt
import time
import uuid
from typing import Literal

import httpx

from .models import DecisionEvaluateRequest, DecisionEvaluateResponse


class KfsApiError(RuntimeError):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


class IdempotencyConflictError(KfsApiError):
    def __init__(self, message: str) -> None:
        super().__init__(409, "IDEMPOTENCY_CONFLICT", message)


def _fallback_response(request: DecisionEvaluateRequest, idempotency_key: str) -> DecisionEvaluateResponse:
    return DecisionEvaluateResponse(
        decisionId=None,
        idempotencyKey=idempotency_key,
        overallVerdict="HOLD_FOR_REVIEW",
        replayed=False,
        latencyMs=0,
        asOfDate=request.as_of_date or dt.date.today().isoformat(),
        auditEventId=None,
        chainId=request.chain_id,
        rulesEvaluated=0,
        results=[],
        fallbackTriggered=True,
    )


def _extract_error(response: httpx.Response) -> tuple[str, str]:
    try:
        payload = response.json()
        return (
            str(payload.get("code") or f"HTTP_{response.status_code}"),
            str(payload.get("message") or f"Decision gate returned HTTP {response.status_code}"),
        )
    except Exception:
        return (f"HTTP_{response.status_code}", f"Decision gate returned HTTP {response.status_code}")


class KfsDecisionClient:
    def __init__(
        self,
        base_url: str,
        bearer_token: str,
        *,
        timeout_seconds: float = 5.0,
        max_retries: int = 2,
        retry_base_delay_seconds: float = 0.05,
        fail_closed_fallback: Literal["HOLD_FOR_REVIEW", "RAISE"] = "RAISE",
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        if not base_url or not base_url.strip():
            raise ValueError("base_url is required")
        if not bearer_token or not bearer_token.strip():
            raise ValueError("bearer_token is required")
        self.base_url = base_url.rstrip("/")
        self.bearer_token = bearer_token.strip()
        self.max_retries = max(0, max_retries)
        self.retry_base_delay_seconds = max(0.001, retry_base_delay_seconds)
        self.fail_closed_fallback = fail_closed_fallback
        self._client = httpx.Client(timeout=timeout_seconds, transport=transport)

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> KfsDecisionClient:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def evaluate(
        self,
        request: DecisionEvaluateRequest,
        *,
        idempotency_key: str | None = None,
    ) -> DecisionEvaluateResponse:
        key = (idempotency_key or str(uuid.uuid4())).strip()
        body = request.model_dump(by_alias=True, exclude_none=True)
        last_exc: Exception | None = None
        for attempt in range(self.max_retries + 1):
            try:
                res = self._client.post(
                    f"{self.base_url}/api/v2/decisions/evaluate",
                    json=body,
                    headers={
                        "Authorization": f"Bearer {self.bearer_token}",
                        "Idempotency-Key": key,
                    },
                )
                if 200 <= res.status_code < 300:
                    return DecisionEvaluateResponse.model_validate(res.json())
                code, msg = _extract_error(res)
                if res.status_code == 409:
                    raise IdempotencyConflictError(msg)
                if 400 <= res.status_code < 500 and res.status_code != 429:
                    raise KfsApiError(res.status_code, code, msg)
                last_exc = KfsApiError(res.status_code, code, msg)
            except (IdempotencyConflictError,):
                raise
            except KfsApiError as exc:
                if 400 <= exc.status < 500 and exc.status != 429:
                    raise
                last_exc = exc
            except httpx.HTTPError as exc:
                last_exc = exc
            if attempt < self.max_retries:
                time.sleep(self.retry_base_delay_seconds * (2**attempt))

        if self.fail_closed_fallback == "HOLD_FOR_REVIEW":
            return _fallback_response(request, key)
        assert last_exc is not None
        raise last_exc

    def get_decision(self, idempotency_key: str) -> DecisionEvaluateResponse | None:
        res = self._client.get(
            f"{self.base_url}/api/v2/decisions/idempotency/{idempotency_key.strip()}",
            headers={"Authorization": f"Bearer {self.bearer_token}"},
        )
        if res.status_code == 404:
            return None
        if not (200 <= res.status_code < 300):
            code, msg = _extract_error(res)
            raise KfsApiError(res.status_code, code, msg)
        return DecisionEvaluateResponse.model_validate(res.json())


class AsyncKfsDecisionClient:
    def __init__(
        self,
        base_url: str,
        bearer_token: str,
        *,
        timeout_seconds: float = 5.0,
        max_retries: int = 2,
        retry_base_delay_seconds: float = 0.05,
        fail_closed_fallback: Literal["HOLD_FOR_REVIEW", "RAISE"] = "RAISE",
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not base_url or not base_url.strip():
            raise ValueError("base_url is required")
        if not bearer_token or not bearer_token.strip():
            raise ValueError("bearer_token is required")
        self.base_url = base_url.rstrip("/")
        self.bearer_token = bearer_token.strip()
        self.max_retries = max(0, max_retries)
        self.retry_base_delay_seconds = max(0.001, retry_base_delay_seconds)
        self.fail_closed_fallback = fail_closed_fallback
        self._client = httpx.AsyncClient(timeout=timeout_seconds, transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def __aenter__(self) -> AsyncKfsDecisionClient:
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.aclose()

    async def evaluate(
        self,
        request: DecisionEvaluateRequest,
        *,
        idempotency_key: str | None = None,
    ) -> DecisionEvaluateResponse:
        key = (idempotency_key or str(uuid.uuid4())).strip()
        body = request.model_dump(by_alias=True, exclude_none=True)
        last_exc: Exception | None = None
        for attempt in range(self.max_retries + 1):
            try:
                res = await self._client.post(
                    f"{self.base_url}/api/v2/decisions/evaluate",
                    json=body,
                    headers={
                        "Authorization": f"Bearer {self.bearer_token}",
                        "Idempotency-Key": key,
                    },
                )
                if 200 <= res.status_code < 300:
                    return DecisionEvaluateResponse.model_validate(res.json())
                code, msg = _extract_error(res)
                if res.status_code == 409:
                    raise IdempotencyConflictError(msg)
                if 400 <= res.status_code < 500 and res.status_code != 429:
                    raise KfsApiError(res.status_code, code, msg)
                last_exc = KfsApiError(res.status_code, code, msg)
            except (IdempotencyConflictError,):
                raise
            except KfsApiError as exc:
                if 400 <= exc.status < 500 and exc.status != 429:
                    raise
                last_exc = exc
            except httpx.HTTPError as exc:
                last_exc = exc
            if attempt < self.max_retries:
                await asyncio.sleep(self.retry_base_delay_seconds * (2**attempt))

        if self.fail_closed_fallback == "HOLD_FOR_REVIEW":
            return _fallback_response(request, key)
        assert last_exc is not None
        raise last_exc

