package com.kfs.sdk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.sdk.KfsDecisionClient.FailClosedFallback;
import com.kfs.sdk.KfsSdkException.IdempotencyConflictException;
import com.sun.net.httpserver.HttpServer;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class KfsDecisionClientTest {

    @Test
    void retries503ReusingIdempotencyKeyAndHandles409() throws Exception {
        List<String> seenKeys = Collections.synchronizedList(new ArrayList<>());
        AtomicInteger mode = new AtomicInteger(0);

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v2/decisions/evaluate", exchange -> {
            String key = exchange.getRequestHeaders().getFirst("Idempotency-Key");
            seenKeys.add(key);
            byte[] out;
            int status;
            if (mode.get() == 0 && seenKeys.size() == 1) {
                status = 503;
                out = "{\"code\":\"UNAVAILABLE\",\"message\":\"busy\"}".getBytes(StandardCharsets.UTF_8);
            } else if (mode.get() == 1) {
                status = 409;
                out = "{\"code\":\"IDEMPOTENCY_CONFLICT\",\"message\":\"mismatch\"}".getBytes(StandardCharsets.UTF_8);
            } else {
                status = 200;
                out = ("{\"decisionId\":\"dec-j-1\",\"idempotencyKey\":\"" + key
                        + "\",\"overallVerdict\":\"PASS\",\"replayed\":false,\"latencyMs\":2,\"asOfDate\":\"2026-12-27\",\"rulesEvaluated\":1,\"results\":[]}")
                        .getBytes(StandardCharsets.UTF_8);
            }
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, out.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(out);
            }
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            KfsDecisionClient client = new KfsDecisionClient(
                    baseUrl, "jwt-java", Duration.ofSeconds(2), 2, 10L, FailClosedFallback.THROW);

            DecisionEvaluateResponse ok = client.evaluate(
                    DecisionEvaluateRequest.minimal("C1", "RBI_NBFC", Map.of("stated_apr_pct", 17.1)),
                    "java-idem-1"
            );
            assertEquals("PASS", ok.overallVerdict());
            assertEquals(List.of("java-idem-1", "java-idem-1"), seenKeys);

            mode.set(1);
            assertThrows(IdempotencyConflictException.class, () ->
                    client.evaluate(DecisionEvaluateRequest.minimal("C1", "RBI_NBFC", Map.of()), "java-idem-1"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void failClosedFallbackAndHmacVerification() {
        KfsDecisionClient offline = new KfsDecisionClient(
                "http://127.0.0.1:1", "jwt-java", Duration.ofMillis(200), 0, 10L, FailClosedFallback.HOLD_FOR_REVIEW);
        DecisionEvaluateResponse fb = offline.evaluate(
                DecisionEvaluateRequest.minimal("C1", "RBI_NBFC", Map.of()), "fb-j-1");
        assertEquals("HOLD_FOR_REVIEW", fb.overallVerdict());
        assertEquals(Boolean.TRUE, fb.fallbackTriggered());

        String secret = "whsec_java_test_12345";
        byte[] body = "{\"eventType\":\"waiver.approved\"}".getBytes(StandardCharsets.UTF_8);
        long ts = 1_760_000_000L;
        String sig = WebhookSignatureVerifier.sign(secret, ts, body);
        assertTrue(WebhookSignatureVerifier.verify(body, sig, secret, ts + 30, 300));
        assertFalse(WebhookSignatureVerifier.verify(body, sig, secret, ts + 301, 300));
        assertFalse(WebhookSignatureVerifier.verify("tampered".getBytes(StandardCharsets.UTF_8), sig, secret, ts, 300));
    }
}

