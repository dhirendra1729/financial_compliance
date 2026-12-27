package com.kfs.webhooks;

import com.kfs.security.TenantContext;
import com.kfs.webhooks.WebhookHttpTransport.DeliveryAttemptResult;
import com.kfs.webhooks.WebhookRepository.DeliveryRow;
import com.kfs.webhooks.WebhookRepository.SubscriptionRow;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Outbox dispatcher for signed outbound webhooks (V18 / ADR-007).
 * - Claims due rows using FOR UPDATE SKIP LOCKED outside network I/O.
 * - Reclaims stale PROCESSING leases (> staleLockSeconds).
 * - Signs payloads with X-Kfs-Signature-256 and delivers via SSRF-safe DNS-pinned HTTPS transport.
 * - Retries exponentially across 8 attempts (~24h) before dead-lettering (non-retryable SSRF/3xx/4xx go straight to DLQ).
 */
@Service
public class WebhookOutboxWorker {

    private static final Logger log = LoggerFactory.getLogger(WebhookOutboxWorker.class);
    private static final long[] RETRY_BACKOFF_SECONDS = {15L, 60L, 300L, 900L, 3600L, 10800L, 21600L, 43200L};
    private static final long DEFAULT_STALE_LOCK_SECONDS = 300L;
    private static final long MIN_STALE_LOCK_SECONDS = 30L;

    public record DispatchSummary(
            String tenantId,
            int claimed,
            int delivered,
            int retried,
            int deadLettered
    ) {}

    private final WebhookRepository repository;
    private final WebhookSecretVault secretVault;
    private final WebhookHttpTransport transport;
    private final TransactionTemplate txTemplate;
    private final boolean outboxEnabled;
    private final List<String> pollTenants;
    private final long staleLockSeconds;
    private final String lockOwner;
    private final Clock clock;

    @Autowired
    public WebhookOutboxWorker(
            WebhookRepository repository,
            WebhookSecretVault secretVault,
            WebhookHttpTransport transport,
            ObjectProvider<PlatformTransactionManager> txManagerProvider,
            @Value("${kfs.webhooks.outbox.enabled:false}") boolean outboxEnabled,
            @Value("${kfs.webhooks.outbox.poll-tenants:}") String pollTenantsCsv,
            @Value("${kfs.webhooks.outbox.stale-lock-seconds:300}") long staleLockSeconds
    ) {
        this(
                repository,
                secretVault,
                transport,
                txManagerProvider != null ? txManagerProvider.getIfAvailable() : null,
                outboxEnabled,
                pollTenantsCsv,
                staleLockSeconds,
                Clock.systemUTC()
        );
    }

    public WebhookOutboxWorker(
            WebhookRepository repository,
            WebhookSecretVault secretVault,
            WebhookHttpTransport transport,
            PlatformTransactionManager txManager,
            boolean outboxEnabled,
            String pollTenantsCsv,
            long staleLockSeconds,
            Clock clock
    ) {
        this.repository = repository;
        this.secretVault = secretVault;
        this.transport = transport;
        if (txManager != null) {
            this.txTemplate = new TransactionTemplate(txManager);
            this.txTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        } else {
            this.txTemplate = null;
        }
        this.outboxEnabled = outboxEnabled;
        this.pollTenants = parseTenants(pollTenantsCsv);
        this.staleLockSeconds = Math.max(MIN_STALE_LOCK_SECONDS, staleLockSeconds);
        this.lockOwner = resolveLockOwner();
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Scheduled(fixedDelayString = "${kfs.webhooks.outbox.poll-interval-ms:5000}")
    public void scheduledPoll() {
        if (!outboxEnabled || pollTenants.isEmpty()) {
            return;
        }
        for (String tenantId : pollTenants) {
            try {
                reclaimStaleProcessing(tenantId, Duration.ofSeconds(staleLockSeconds));
                DispatchSummary summary = processPendingForTenant(tenantId, 25);
                if (summary.claimed() > 0) {
                    log.info("webhooks_outbox tenant={} claimed={} delivered={} retried={} dlq={}",
                            tenantId, summary.claimed(), summary.delivered(), summary.retried(), summary.deadLettered());
                }
            } catch (Exception ex) {
                log.warn("webhooks_outbox poll failed for tenant={}: {}", tenantId, ex.getMessage());
            }
        }
    }

    public DispatchSummary dispatchDueForCurrentTenant(int batchSize) {
        String tenantId = TenantContext.requireCurrent().tenantId();
        return processPendingForTenant(tenantId, batchSize);
    }

    public int reclaimStaleProcessing(String tenantId, Duration staleAfter) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        if (staleAfter == null || staleAfter.isZero() || staleAfter.isNegative()) {
            throw new IllegalArgumentException("staleAfter must be positive");
        }
        double staleSec = staleAfter.toMillis() / 1000.0;
        return TenantContext.runAs(tenantId.trim(), "ADMIN", "webhooks-outbox-reaper", () ->
                inTransaction(() -> repository.reclaimStaleProcessing(staleSec, clock.instant())));
    }

    public DispatchSummary processPendingForTenant(String tenantId, int batchSize) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        String cleanTenant = tenantId.trim();
        int bounded = Math.max(1, Math.min(batchSize, 200));

        return TenantContext.runAs(cleanTenant, "ADMIN", "webhooks-outbox-worker", () -> {
            List<DeliveryRow> claimed = inTransaction(() ->
                    repository.claimDueDeliveries(bounded, lockOwner, clock.instant()));
            int delivered = 0;
            int retried = 0;
            int dlq = 0;

            for (DeliveryRow row : claimed) {
                Optional<SubscriptionRow> subOpt = inTransaction(() ->
                        repository.findSubscriptionById(row.subscriptionId()));
                if (subOpt.isEmpty() || "DELETED".equals(subOpt.get().status())) {
                    if (inTransaction(() -> repository.markDeadLettered(
                            row.deliveryId(), lockOwner, null, "SUBSCRIPTION_UNAVAILABLE", clock.instant()))) {
                        dlq++;
                    }
                    continue;
                }
                SubscriptionRow sub = subOpt.get();
                if ("PAUSED".equals(sub.status())) {
                    Instant retryAt = clock.instant().plusSeconds(300L);
                    if (inTransaction(() -> repository.markRetryScheduled(
                            row.deliveryId(), lockOwner, null, "SUBSCRIPTION_PAUSED", retryAt, clock.instant()))) {
                        retried++;
                    }
                    continue;
                }

                String secret;
                try {
                    secret = secretVault.decrypt(
                            sub.tenantId(),
                            sub.subscriptionId(),
                            sub.secretCiphertext(),
                            sub.secretIv(),
                            sub.secretKekVersion()
                    );
                } catch (Exception ex) {
                    if (inTransaction(() -> repository.markDeadLettered(
                            row.deliveryId(), lockOwner, null, "SECRET_DECRYPT_FAILED", clock.instant()))) {
                        dlq++;
                    }
                    continue;
                }

                byte[] bodyBytes = row.payloadJcsJson().getBytes(StandardCharsets.UTF_8);
                long ts = clock.instant().getEpochSecond();
                String signature = WebhookSignatureUtil.sign(secret, ts, bodyBytes);

                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("Content-Type", "application/json");
                headers.put(WebhookSignatureUtil.EVENT_ID_HEADER, row.eventId().toString());
                headers.put(WebhookSignatureUtil.EVENT_TYPE_HEADER, row.eventType());
                headers.put(WebhookSignatureUtil.TIMESTAMP_HEADER, String.valueOf(ts));
                headers.put(WebhookSignatureUtil.SIGNATURE_HEADER, signature);

                DeliveryAttemptResult attempt = transport.post(sub.targetUrl(), headers, bodyBytes);
                Instant now = clock.instant();
                if (attempt.success()) {
                    if (inTransaction(() -> repository.markDelivered(
                            row.deliveryId(), lockOwner, attempt.httpStatus(), now))) {
                        delivered++;
                    }
                    continue;
                }

                String error = truncate(attempt.errorDetail(), 512);
                if (attempt.nonRetryable() || row.attempts() >= row.maxAttempts()) {
                    if (inTransaction(() -> repository.markDeadLettered(
                            row.deliveryId(), lockOwner, attempt.httpStatus(), error, now))) {
                        dlq++;
                    }
                } else {
                    long backoffSec = computeBackoffSeconds(row.attempts());
                    Instant nextAttemptAt = now.plusSeconds(backoffSec);
                    if (inTransaction(() -> repository.markRetryScheduled(
                            row.deliveryId(), lockOwner, attempt.httpStatus(), error, nextAttemptAt, now))) {
                        retried++;
                    }
                }
            }
            return new DispatchSummary(cleanTenant, claimed.size(), delivered, retried, dlq);
        });
    }

    public static long computeBackoffSeconds(int attempt) {
        if (attempt <= 1) {
            return RETRY_BACKOFF_SECONDS[0];
        }
        int idx = Math.min(attempt - 1, RETRY_BACKOFF_SECONDS.length - 1);
        return RETRY_BACKOFF_SECONDS[idx];
    }

    private <T> T inTransaction(java.util.function.Supplier<T> action) {
        if (txTemplate == null) {
            return action.get();
        }
        return txTemplate.execute(status -> action.get());
    }

    private static List<String> parseTenants(String csv) {
        if (csv == null || csv.isBlank()) {
            return List.of();
        }
        return Arrays.stream(csv.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .distinct()
                .toList();
    }

    private static String resolveLockOwner() {
        String host;
        try {
            host = InetAddress.getLocalHost().getHostName();
        } catch (Exception ignored) {
            host = "kfs-node";
        }
        return host + ":" + UUID.randomUUID().toString().substring(0, 8);
    }

    private static String truncate(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }
}

