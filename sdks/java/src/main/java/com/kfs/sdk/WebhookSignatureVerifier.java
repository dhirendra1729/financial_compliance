package com.kfs.sdk;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public final class WebhookSignatureVerifier {

    private WebhookSignatureVerifier() {}

    public static String sign(String secret, long timestampSeconds, byte[] rawBody) {
        return "t=" + timestampSeconds + ",v1=" + hmacHex(secret, timestampSeconds, rawBody);
    }

    public static boolean verify(
            byte[] rawBody,
            String signatureHeader,
            String secret,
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
        if (Math.abs(nowEpochSeconds - ts) > Math.max(0L, toleranceSeconds)) {
            return false;
        }
        String expected = hmacHex(secret, ts, rawBody);
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.US_ASCII),
                v1Hex.getBytes(StandardCharsets.US_ASCII)
        );
    }

    private static String hmacHex(String secret, long timestampSeconds, byte[] rawBody) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update((timestampSeconds + ".").getBytes(StandardCharsets.UTF_8));
            if (rawBody != null && rawBody.length > 0) {
                mac.update(rawBody);
            }
            return HexFormat.of().formatHex(mac.doFinal());
        } catch (Exception ex) {
            throw new IllegalStateException("HMAC-SHA256 unavailable", ex);
        }
    }
}

