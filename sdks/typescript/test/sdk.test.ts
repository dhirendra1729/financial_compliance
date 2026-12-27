import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IdempotencyConflictError,
  KfsDecisionClient,
  signWebhookPayload,
  verifyWebhookSignature,
} from "../src/index.js";

describe("@code-as-auditor/sdk", () => {
  it("retries 503 reusing the exact same Idempotency-Key", async () => {
    const seenKeys: string[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      seenKeys.push(headers.get("Idempotency-Key") ?? "");
      if (seenKeys.length === 1) {
        return new Response(JSON.stringify({ code: "UNAVAILABLE", message: "retry" }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          decisionId: "dec-1",
          idempotencyKey: seenKeys[0],
          overallVerdict: "PASS",
          replayed: false,
          latencyMs: 3,
          asOfDate: "2026-12-27",
          auditEventId: "evt-1",
          chainId: "decisions-test",
          rulesEvaluated: 1,
          results: [],
        }),
        { status: 200 },
      );
    };

    const client = new KfsDecisionClient({
      baseUrl: "http://127.0.0.1:8080/",
      bearerToken: "jwt-123",
      retryBaseDelayMs: 10,
      fetchImpl: mockFetch,
    });
    const res = await client.evaluate({ companyId: "C1", companyType: "RBI_NBFC", facts: {} });
    assert.equal(res.overallVerdict, "PASS");
    assert.equal(seenKeys.length, 2);
    assert.equal(seenKeys[0], seenKeys[1]);
    assert.ok(seenKeys[0]!.length > 0);
  });

  it("raises IdempotencyConflictError on HTTP 409 without retrying", async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls++;
      return new Response(JSON.stringify({ code: "IDEMPOTENCY_CONFLICT", message: "mismatch" }), { status: 409 });
    };
    const client = new KfsDecisionClient({
      baseUrl: "http://127.0.0.1:8080",
      bearerToken: "jwt-123",
      retryBaseDelayMs: 10,
      fetchImpl: mockFetch,
    });
    await assert.rejects(
      () => client.evaluate({ companyId: "C1", companyType: "RBI_NBFC", facts: {} }, { idempotencyKey: "k-1" }),
      IdempotencyConflictError,
    );
    assert.equal(calls, 1);
  });

  it("returns fail-closed HOLD_FOR_REVIEW fallback on persistent outage", async () => {
    const mockFetch: typeof fetch = async () => {
      throw new TypeError("network down");
    };
    const client = new KfsDecisionClient({
      baseUrl: "http://127.0.0.1:8080",
      bearerToken: "jwt-123",
      maxRetries: 1,
      retryBaseDelayMs: 10,
      failClosedFallback: "HOLD_FOR_REVIEW",
      fetchImpl: mockFetch,
    });
    const res = await client.evaluate({ companyId: "C1", companyType: "RBI_NBFC", facts: {} }, { idempotencyKey: "fb-1" });
    assert.equal(res.overallVerdict, "HOLD_FOR_REVIEW");
    assert.equal(res.fallbackTriggered, true);
    assert.equal(res.idempotencyKey, "fb-1");
  });

  it("verifies HMAC-SHA256 webhook signatures and rejects expired/tampered payloads", () => {
    const secret = "whsec_ts_test_12345";
    const body = '{"eventType":"decision.blocked"}';
    const ts = 1760000000;
    const sig = signWebhookPayload(secret, ts, body);
    assert.equal(verifyWebhookSignature(body, sig, secret, { nowEpochSeconds: ts + 60 }), true);
    assert.equal(verifyWebhookSignature(body, sig, secret, { nowEpochSeconds: ts + 301 }), false);
    assert.equal(verifyWebhookSignature('{"eventType":"PASS"}', sig, secret, { nowEpochSeconds: ts }), false);
    assert.equal(verifyWebhookSignature(body, sig, "wrong", { nowEpochSeconds: ts }), false);
  });
});

