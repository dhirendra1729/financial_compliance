from __future__ import annotations

import hashlib
import hmac
import time


def sign_webhook_payload(secret: str, timestamp_seconds: int, raw_body: bytes | str) -> str:
    body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else raw_body
    digest = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp_seconds}.".encode("utf-8") + body_bytes,
        hashlib.sha256,
    ).hexdigest()
    return f"t={timestamp_seconds},v1={digest}"


def verify_webhook_signature(
    raw_body: bytes | str,
    signature_header: str,
    secret: str,
    *,
    now_epoch_seconds: int | None = None,
    tolerance_seconds: int = 300,
) -> bool:
    if not secret or not signature_header:
        return False
    ts: int | None = None
    v1_hex: str | None = None
    for part in signature_header.split(","):
        trimmed = part.strip()
        if trimmed.startswith("t="):
            raw_ts = trimmed[2:].strip()
            if not raw_ts.isdigit():
                return False
            ts = int(raw_ts)
        elif trimmed.startswith("v1="):
            v1_hex = trimmed[3:].strip().lower()
    if ts is None or v1_hex is None or len(v1_hex) != 64:
        return False
    now = int(time.time()) if now_epoch_seconds is None else now_epoch_seconds
    if abs(now - ts) > max(0, tolerance_seconds):
        return False
    expected = sign_webhook_payload(secret, ts, raw_body).split(",v1=", 1)[1]
    return hmac.compare_digest(expected, v1_hex)

