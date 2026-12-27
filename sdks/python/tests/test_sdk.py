from __future__ import annotations

import asyncio

import httpx
import pytest

from kfs_sdk import (
    AsyncKfsDecisionClient,
    DecisionEvaluateRequest,
    IdempotencyConflictError,
    KfsDecisionClient,
    sign_webhook_payload,
    verify_webhook_signature,
)


def _ok_body(key: str) -> dict:
    return {
        "decisionId": "dec-py-1",
        "idempotencyKey": key,
        "overallVerdict": "PASS",
        "replayed": False,
        "latencyMs": 2,
        "asOfDate": "2026-12-27",
        "auditEventId": "evt-py-1",
        "chainId": "decisions-py",
        "rulesEvaluated": 1,
        "results": [],
    }


def test_sync_retry_reuses_idempotency_key() -> None:
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        key = req.headers["Idempotency-Key"]
        seen.append(key)
        if len(seen) == 1:
            return httpx.Response(503, json={"code": "UNAVAILABLE", "message": "busy"})
        return httpx.Response(200, json=_ok_body(key))

    with KfsDecisionClient(
        "http://127.0.0.1:8080",
        "jwt-py",
        retry_base_delay_seconds=0.005,
        transport=httpx.MockTransport(handler),
    ) as client:
        res = client.evaluate(DecisionEvaluateRequest(companyId="C1", companyType="RBI_NBFC", facts={}))
    assert res.overall_verdict == "PASS"
    assert len(seen) == 2
    assert seen[0] == seen[1]


def test_conflict_409_not_retried() -> None:
    calls = 0

    def handler(_req: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(409, json={"code": "IDEMPOTENCY_CONFLICT", "message": "payload mismatch"})

    with KfsDecisionClient(
        "http://127.0.0.1:8080",
        "jwt-py",
        retry_base_delay_seconds=0.005,
        transport=httpx.MockTransport(handler),
    ) as client:
        with pytest.raises(IdempotencyConflictError):
            client.evaluate(
                DecisionEvaluateRequest(companyId="C1", companyType="RBI_NBFC", facts={}),
                idempotency_key="fixed-1",
            )
    assert calls == 1


def test_async_fail_closed_fallback() -> None:
    async def handler(_req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    async def run() -> None:
        async with AsyncKfsDecisionClient(
            "http://127.0.0.1:8080",
            "jwt-py",
            max_retries=1,
            retry_base_delay_seconds=0.005,
            fail_closed_fallback="HOLD_FOR_REVIEW",
            transport=httpx.MockTransport(handler),
        ) as client:
            res = await client.evaluate(
                DecisionEvaluateRequest(companyId="C1", companyType="RBI_NBFC", facts={}),
                idempotency_key="fb-py-1",
            )
            assert res.overall_verdict == "HOLD_FOR_REVIEW"
            assert res.fallback_triggered is True
            assert res.idempotency_key == "fb-py-1"

    asyncio.run(run())


def test_webhook_hmac_verification() -> None:
    secret = "whsec_py_test_98765"
    body = b'{"eventType":"case.opened"}'
    ts = 1_760_000_000
    sig = sign_webhook_payload(secret, ts, body)
    assert verify_webhook_signature(body, sig, secret, now_epoch_seconds=ts + 100) is True
    assert verify_webhook_signature(body, sig, secret, now_epoch_seconds=ts + 301) is False
    assert verify_webhook_signature(b'{"eventType":"tampered"}', sig, secret, now_epoch_seconds=ts) is False
    assert verify_webhook_signature(body, sig, "wrong", now_epoch_seconds=ts) is False

