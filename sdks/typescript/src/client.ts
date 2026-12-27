import { randomUUID } from "node:crypto";
import type {
  DecisionEvaluateRequest,
  DecisionEvaluateResponse,
  EvaluateOptions,
  KfsClientOptions,
} from "./types.js";

export class KfsApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "KfsApiError";
    this.status = status;
    this.code = code;
  }
}

export class IdempotencyConflictError extends KfsApiError {
  constructor(message: string) {
    super(409, "IDEMPOTENCY_CONFLICT", message);
    this.name = "IdempotencyConflictError";
  }
}

export class KfsDecisionClient {
  private readonly baseUrl: string;
  private readonly bearerToken: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly failClosedFallback: "HOLD_FOR_REVIEW" | "THROW";
  private readonly fetchImpl: typeof fetch;

  constructor(options: KfsClientOptions) {
    if (!options.baseUrl?.trim()) {
      throw new Error("baseUrl is required");
    }
    if (!options.bearerToken?.trim()) {
      throw new Error("bearerToken is required");
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.bearerToken = options.bearerToken.trim();
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.retryBaseDelayMs = Math.max(10, options.retryBaseDelayMs ?? 50);
    this.failClosedFallback = options.failClosedFallback ?? "THROW";
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async evaluate(
    request: DecisionEvaluateRequest,
    options: EvaluateOptions = {},
  ): Promise<DecisionEvaluateResponse> {
    const idempotencyKey = (options.idempotencyKey ?? randomUUID()).trim();
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/api/v2/decisions/evaluate`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${this.bearerToken}`,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify(request),
          signal: controller.signal,
        });

        if (res.ok) {
          const data = (await res.json()) as DecisionEvaluateResponse;
          return {
            ...data,
            waivedRuleIds: data.waivedRuleIds ?? [],
            activeWaiverIds: data.activeWaiverIds ?? [],
            openedCaseIds: data.openedCaseIds ?? [],
          };
        }

        const errPayload = (await safeJson(res)) as { code?: string; message?: string };
        const code = errPayload.code ?? `HTTP_${res.status}`;
        const msg = errPayload.message ?? `Decision gate returned HTTP ${res.status}`;

        if (res.status === 409) {
          throw new IdempotencyConflictError(msg);
        }
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw new KfsApiError(res.status, code, msg);
        }
        lastError = new KfsApiError(res.status, code, msg);
      } catch (err) {
        if (err instanceof IdempotencyConflictError) {
          throw err;
        }
        if (err instanceof KfsApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
          throw err;
        }
        lastError = err;
      } finally {
        clearTimeout(timer);
      }

      if (attempt < this.maxRetries) {
        await sleep(this.retryBaseDelayMs * Math.pow(2, attempt));
      }
    }

    if (this.failClosedFallback === "HOLD_FOR_REVIEW") {
      return {
        decisionId: null,
        idempotencyKey,
        overallVerdict: "HOLD_FOR_REVIEW",
        replayed: false,
        latencyMs: 0,
        asOfDate: request.asOfDate ?? new Date().toISOString().slice(0, 10),
        auditEventId: null,
        chainId: request.chainId ?? null,
        rulesEvaluated: 0,
        results: [],
        waivedRuleIds: [],
        activeWaiverIds: [],
        openedCaseIds: [],
        fallbackTriggered: true,
      };
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async getDecision(idempotencyKey: string): Promise<DecisionEvaluateResponse | null> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/v2/decisions/idempotency/${encodeURIComponent(idempotencyKey.trim())}`,
      {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${this.bearerToken}`,
          "Accept": "application/json",
        },
      },
    );
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      const errPayload = (await safeJson(res)) as { code?: string; message?: string };
      throw new KfsApiError(
        res.status,
        errPayload.code ?? `HTTP_${res.status}`,
        errPayload.message ?? `Decision lookup returned HTTP ${res.status}`,
      );
    }
    return (await res.json()) as DecisionEvaluateResponse;
  }
}

async function safeJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

