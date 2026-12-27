package com.kfs.webhooks;

import java.util.Map;

/**
 * Abstraction for outbound HTTPS webhook delivery.
 * Production uses {@link SsrfSafeWebhookHttpTransport} with DNS IP pinning and redirect blocking.
 */
public interface WebhookHttpTransport {

    record DeliveryAttemptResult(
            boolean success,
            Integer httpStatus,
            boolean nonRetryable,
            String errorDetail
    ) {}

    DeliveryAttemptResult post(String targetUrl, Map<String, String> headers, byte[] body);
}

