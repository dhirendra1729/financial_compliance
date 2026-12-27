import { createHmac, timingSafeEqual } from "node:crypto";
import type { VerifyWebhookOptions } from "./types.js";

export function signWebhookPayload(
  secret: string,
  timestampSeconds: number,
  rawBody: string | Uint8Array,
): string {
  const hmac = createHmac("sha256", secret);
  hmac.update(`${timestampSeconds}.`);
  hmac.update(typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody);
  return `t=${timestampSeconds},v1=${hmac.digest("hex")}`;
}

export function verifyWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string,
  secret: string,
  options: VerifyWebhookOptions = {},
): boolean {
  if (!secret || !signatureHeader) {
    return false;
  }
  let ts: number | null = null;
  let v1Hex: string | null = null;
  for (const part of signatureHeader.split(",")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("t=")) {
      const parsed = Number.parseInt(trimmed.slice(2).trim(), 10);
      if (!Number.isFinite(parsed) || String(parsed) !== trimmed.slice(2).trim()) {
        return false;
      }
      ts = parsed;
    } else if (trimmed.startsWith("v1=")) {
      v1Hex = trimmed.slice(3).trim().toLowerCase();
    }
  }
  if (ts === null || !v1Hex || v1Hex.length !== 64) {
    return false;
  }
  const now = options.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = Math.max(0, options.toleranceSeconds ?? 300);
  if (Math.abs(now - ts) > tolerance) {
    return false;
  }
  const expected = signWebhookPayload(secret, ts, rawBody).split(",v1=")[1] ?? "";
  const a = Buffer.from(expected, "ascii");
  const b = Buffer.from(v1Hex, "ascii");
  return a.length === b.length && timingSafeEqual(a, b);
}

