package com.kfs.sdk;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kfs.sdk.KfsSdkException.IdempotencyConflictException;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public class KfsDecisionClient {

    public enum FailClosedFallback {
        THROW,
        HOLD_FOR_REVIEW
    }

    private final String baseUrl;
    private final String bearerToken;
    private final Duration timeout;
    private final int maxRetries;
    private final long retryBaseDelayMs;
    private final FailClosedFallback fallback;
    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;

    public KfsDecisionClient(String baseUrl, String bearerToken) {
        this(baseUrl, bearerToken, Duration.ofSeconds(5), 2, 50L, FailClosedFallback.THROW);
    }

    public KfsDecisionClient(
            String baseUrl,
            String bearerToken,
            Duration timeout,
            int maxRetries,
            long retryBaseDelayMs,
            FailClosedFallback fallback
    ) {
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new IllegalArgumentException("baseUrl is required");
        }
        if (bearerToken == null || bearerToken.isBlank()) {
            throw new IllegalArgumentException("bearerToken is required");
        }
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.bearerToken = bearerToken.trim();
        this.timeout = timeout != null ? timeout : Duration.ofSeconds(5);
        this.maxRetries = Math.max(0, maxRetries);
        this.retryBaseDelayMs = Math.max(5L, retryBaseDelayMs);
        this.fallback = fallback != null ? fallback : FailClosedFallback.THROW;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(this.timeout)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        this.objectMapper = new ObjectMapper();
    }

    public DecisionEvaluateResponse evaluate(DecisionEvaluateRequest request) {
        return evaluate(request, UUID.randomUUID().toString());
    }

    public DecisionEvaluateResponse evaluate(DecisionEvaluateRequest request, String idempotencyKey) {
        String key = (idempotencyKey == null || idempotencyKey.isBlank())
                ? UUID.randomUUID().toString()
                : idempotencyKey.trim();
        String jsonBody;
        try {
            jsonBody = objectMapper.writeValueAsString(request);
        } catch (IOException ex) {
            throw new IllegalArgumentException("Failed to serialize request", ex);
        }

        Throwable lastError = null;
        for (int attempt = 0; attempt <= maxRetries; attempt++) {
            HttpRequest httpReq = HttpRequest.newBuilder()
                    .uri(URI.create(baseUrl + "/api/v2/decisions/evaluate"))
                    .timeout(timeout)
                    .header("Authorization", "Bearer " + bearerToken)
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json")
                    .header("Idempotency-Key", key)
                    .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8))
                    .build();
            try {
                HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                int status = resp.statusCode();
                if (status >= 200 && status < 300) {
                    return objectMapper.readValue(resp.body(), DecisionEvaluateResponse.class);
                }
                String[] err = parseError(resp.body(), status);
                if (status == 409) {
                    throw new IdempotencyConflictException(err[1]);
                }
                if (status >= 400 && status < 500 && status != 429) {
                    throw new KfsSdkException(status, err[0], err[1]);
                }
                lastError = new KfsSdkException(status, err[0], err[1]);
            } catch (IdempotencyConflictException ex) {
                throw ex;
            } catch (KfsSdkException ex) {
                if (ex.getStatus() >= 400 && ex.getStatus() < 500 && ex.getStatus() != 429) {
                    throw ex;
                }
                lastError = ex;
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                lastError = ex;
                break;
            } catch (IOException ex) {
                lastError = ex;
            }

            if (attempt < maxRetries) {
                try {
                    Thread.sleep(retryBaseDelayMs * (1L << Math.min(attempt, 6)));
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    lastError = ie;
                    break;
                }
            }
        }

        if (fallback == FailClosedFallback.HOLD_FOR_REVIEW) {
            return new DecisionEvaluateResponse(
                    null,
                    key,
                    "HOLD_FOR_REVIEW",
                    false,
                    0,
                    request.asOfDate() != null ? request.asOfDate() : LocalDate.now(ZoneOffset.UTC).toString(),
                    null,
                    request.chainId(),
                    0,
                    List.of(),
                    List.of(),
                    List.of(),
                    List.of(),
                    Boolean.TRUE
            );
        }
        if (lastError instanceof RuntimeException re) {
            throw re;
        }
        throw new KfsSdkException(0, "TRANSPORT_ERROR", "Decision gate request failed", lastError);
    }

    public Optional<DecisionEvaluateResponse> getDecision(String idempotencyKey) {
        String encoded = URLEncoder.encode(idempotencyKey.trim(), StandardCharsets.UTF_8);
        HttpRequest httpReq = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + "/api/v2/decisions/idempotency/" + encoded))
                .timeout(timeout)
                .header("Authorization", "Bearer " + bearerToken)
                .header("Accept", "application/json")
                .GET()
                .build();
        try {
            HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (resp.statusCode() == 404) {
                return Optional.empty();
            }
            if (resp.statusCode() >= 200 && resp.statusCode() < 300) {
                return Optional.of(objectMapper.readValue(resp.body(), DecisionEvaluateResponse.class));
            }
            String[] err = parseError(resp.body(), resp.statusCode());
            throw new KfsSdkException(resp.statusCode(), err[0], err[1]);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new KfsSdkException(0, "INTERRUPTED", "Lookup interrupted", ex);
        } catch (IOException ex) {
            throw new KfsSdkException(0, "TRANSPORT_ERROR", "Lookup failed", ex);
        }
    }

    private String[] parseError(String body, int status) {
        try {
            JsonNode node = objectMapper.readTree(body);
            String code = node.hasNonNull("code") ? node.get("code").asText() : "HTTP_" + status;
            String msg = node.hasNonNull("message") ? node.get("message").asText() : "Decision gate returned HTTP " + status;
            return new String[]{code, msg};
        } catch (Exception ignored) {
            return new String[]{"HTTP_" + status, "Decision gate returned HTTP " + status};
        }
    }
}

