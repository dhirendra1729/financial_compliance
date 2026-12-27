package com.kfs.webhooks;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * HMAC-SHA256 webhook signer & constant-time verifier matching ADR-007:
 *   X-Kfs-Signature-256: t=<epochSeconds>,v1=<hex(HMAC-SHA256(secret, ts + "." + rawBody))>
 */
public final class WebhookSignatureUtil {

    public static final String SIGNATURE_HEADER = "X-Kfs-Signature-256";
    public static final String EVENT_ID_HEADER = "X-Kfs-Event-Id";
    public static final String EVENT_TYPE_HEADER = "X-Kfs-Event-Type";
    public static final String TIMESTAMP_HEADER = "X-Kfs-Timestamp";
    public static final long DEFAULT_TOLERANCE_SECONDS = 300L;

    private WebhookSignatureUtil() {}

    public static String sign(String secret, long timestampSeconds, byte[] rawBody) {
        String hex = computeHmacHex(secret, timestampSeconds, rawBody);
        return "t=" + timestampSeconds + ",v1=" + hex;
    }

    public static boolean verify(
            String secret,
            byte[] rawBody,
            String signatureHeader,
            long nowEpochSeconds,
            long toleranceSeconds
    ) {
        if (secret == null || secret.isEmpty() || signatureHeader == null || signatureHeader.isBlank()) {
            return false;
        }
        Long ts = null;
        String v1Hex = null;
        for (String part : signatureHeader.split(",")) {
            String trimmed = part.trim();
            if (trimmed.startsWith("t=")) {
                try {
                    ts = Long.parseLong(trimmed.substring(2).trim());
                } catch (NumberFormatException ex) {
                    return false;
                }
            } else if (trimmed.startsWith("v1=")) {
                v1Hex = trimmed.substring(3).trim().toLowerCase();
            }
        }
        if (ts == null || v1Hex == null || v1Hex.length() != 64) {
            return false;
        }
        long maxSkew = Math.max(0L, toleranceSeconds);
        if (Math.abs(nowEpochSeconds - ts) > maxSkew) {
            return false;
        }
        String expectedHex = computeHmacHex(secret, ts, rawBody);
        return MessageDigest.isEqual(
                expectedHex.getBytes(StandardCharsets.US_ASCII),
                v1Hex.getBytes(StandardCharsets.US_ASCII)
        );
    }

    private static String computeHmacHex(String secret, long timestampSeconds, byte[] rawBody) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update((timestampSeconds + ".").getBytes(StandardCharsets.UTF_8));
            if (rawBody != null && rawBody.length > 0) {
                mac.update(rawBody);
            }
            return HexFormat.of().formatHex(mac.doFinal());
        } catch (Exception ex) {
            throw new IllegalStateException("HMAC-SHA256 computation failed", ex);
        }
    }
}

