package com.kfs.webhooks;

import com.kfs.cases.ResourceNotFoundException;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import com.kfs.webhooks.WebhookRepository.DeliveryRow;
import com.kfs.webhooks.WebhookRepository.SubscriptionRow;
import com.kfs.webhooks.WebhookSecretVault.EncryptedSecret;
import com.kfs.webhooks.WebhookSsrfGuard.ValidatedWebhookUrl;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Signed outbound webhook registry & transactional zero-PII event enqueuer (ADR-007).
 * Secrets are returned strictly once on creation or rotation and never exposed on GETs.
 */
@Service
public class WebhookService {

    private static final Logger log = LoggerFactory.getLogger(WebhookService.class);
    public static final int MAX_PAYLOAD_BYTES = 65_536;
    public static final int MAX_PAGE_SIZE = 200;

    public static final Set<String> CANONICAL_EVENT_TYPES = Set.of(
            "decision.blocked",
            "decision.indeterminate",
            "document.ipi_threat_detected",
            "batch.completed",
            "case.opened",
            "case.sla_breached",
            "waiver.approved",
            "waiver.expired",
            "audit.checkpoint_anchored"
    );

    private static final Set<String> MUTABLE_STATUSES = Set.of("ACTIVE", "PAUSED");

    public record SubscriptionDto(
            UUID subscriptionId,
            String name,
            String targetUrl,
            List<String> eventTypes,
            String secretPrefix,
            String status,
            String createdBy,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt
    ) {}

    public record SubscriptionWithSecretDto(
            SubscriptionDto subscription,
            String signingSecret
    ) {}

    public record DeliveryDto(
            UUID deliveryId,
            UUID subscriptionId,
            UUID eventId,
            String eventType,
            String payloadJcsJson,
            String status,
            int attempts,
            int maxAttempts,
            Instant nextAttemptAt,
            Integer lastHttpStatus,
            String lastError,
            Instant deliveredAt,
            Instant deadLetteredAt,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record CreateSubscriptionCommand(
            String name,
            String targetUrl,
            List<String> eventTypes
    ) {}

    public record UpdateSubscriptionCommand(
            String targetUrl,
            List<String> eventTypes,
            String status
    ) {}

    private final WebhookRepository repository;
    private final WebhookSecretVault secretVault;
    private final WebhookSsrfGuard ssrfGuard;
    private final JcsCanonicalizer canonicalizer;
    private final AuditLedgerService auditLedgerService;
    private final Clock clock;

    @Autowired
    public WebhookService(
            WebhookRepository repository,
            WebhookSecretVault secretVault,
            JcsCanonicalizer canonicalizer,
            AuditLedgerService auditLedgerService
    ) {
        this(repository, secretVault, new WebhookSsrfGuard(), canonicalizer, auditLedgerService, Clock.systemUTC());
    }

    public WebhookService(
            WebhookRepository repository,
            WebhookSecretVault secretVault,
            WebhookSsrfGuard ssrfGuard,
            JcsCanonicalizer canonicalizer,
            AuditLedgerService auditLedgerService,
            Clock clock
    ) {
        this.repository = repository;
        this.secretVault = secretVault;
        this.ssrfGuard = ssrfGuard != null ? ssrfGuard : new WebhookSsrfGuard();
        this.canonicalizer = canonicalizer;
        this.auditLedgerService = auditLedgerService;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional
    public SubscriptionWithSecretDto createSubscription(CreateSubscriptionCommand cmd) {
        if (cmd == null) {
            throw new IllegalArgumentException("Webhook subscription payload is required");
        }
        String tenantId = requireWritableTenantId();
        String name = requireNonBlank(cmd.name(), "name", 128);
        ValidatedWebhookUrl validatedUrl = ssrfGuard.validateUrl(cmd.targetUrl());
        List<String> events = validateEventTypes(cmd.eventTypes());

        UUID subscriptionId = UUID.randomUUID();
        String plaintextSecret = secretVault.generateSecret();
        EncryptedSecret encrypted = secretVault.encrypt(tenantId, subscriptionId, plaintextSecret);
        Instant now = clock.instant();
        String actor = currentActor();

        SubscriptionRow saved = repository.insertSubscription(
                subscriptionId,
                name,
                validatedUrl.canonicalUrl(),
                events,
                encrypted.ciphertext(),
                encrypted.iv(),
                encrypted.kekVersion(),
                encrypted.prefix(),
                actor,
                now
        );
        appendAudit("WEBHOOK_SUBSCRIPTION_CREATED", subscriptionId, Map.of(
                "subscriptionId", subscriptionId.toString(),
                "eventTypes", events,
                "secretPrefix", encrypted.prefix()
        ));
        return new SubscriptionWithSecretDto(toDto(saved), plaintextSecret);
    }

    @Transactional(readOnly = true)
    public List<SubscriptionDto> listSubscriptions(boolean includeDeleted, int limit, int offset) {
        return repository.listSubscriptions(includeDeleted, clampLimit(limit), Math.max(0, offset))
                .stream()
                .map(WebhookService::toDto)
                .toList();
    }

    @Transactional
    public SubscriptionDto updateSubscription(UUID subscriptionId, UpdateSubscriptionCommand cmd) {
        if (subscriptionId == null || cmd == null) {
            throw new IllegalArgumentException("subscriptionId and update payload are required");
        }
        requireWritableTenantId();
        SubscriptionRow existing = repository.findSubscriptionById(subscriptionId)
                .orElseThrow(() -> new ResourceNotFoundException("Webhook subscription not found: " + subscriptionId));
        if ("DELETED".equals(existing.status())) {
            throw new IllegalStateException("Deleted webhook subscription cannot be modified");
        }

        String targetUrl = cmd.targetUrl() != null && !cmd.targetUrl().isBlank()
                ? ssrfGuard.validateUrl(cmd.targetUrl()).canonicalUrl()
                : existing.targetUrl();
        List<String> events = cmd.eventTypes() != null && !cmd.eventTypes().isEmpty()
                ? validateEventTypes(cmd.eventTypes())
                : existing.eventTypes();
        String status = existing.status();
        if (cmd.status() != null && !cmd.status().isBlank()) {
            String candidate = cmd.status().trim().toUpperCase();
            if (!MUTABLE_STATUSES.contains(candidate)) {
                throw new IllegalArgumentException("Invalid webhook status (expected ACTIVE or PAUSED)");
            }
            status = candidate;
        }

        SubscriptionRow updated = repository.updateSubscription(subscriptionId, targetUrl, events, status, clock.instant())
                .orElseThrow(() -> new ResourceNotFoundException("Webhook subscription not found: " + subscriptionId));
        appendAudit("WEBHOOK_SUBSCRIPTION_UPDATED", subscriptionId, Map.of(
                "subscriptionId", subscriptionId.toString(),
                "status", updated.status(),
                "eventTypes", updated.eventTypes()
        ));
        return toDto(updated);
    }

    @Transactional
    public SubscriptionDto deleteSubscription(UUID subscriptionId) {
        if (subscriptionId == null) {
            throw new IllegalArgumentException("subscriptionId is required");
        }
        requireWritableTenantId();
        SubscriptionRow deleted = repository.softDeleteSubscription(subscriptionId, clock.instant())
                .orElseThrow(() -> new ResourceNotFoundException("Webhook subscription not found: " + subscriptionId));
        appendAudit("WEBHOOK_SUBSCRIPTION_DELETED", subscriptionId, Map.of(
                "subscriptionId", subscriptionId.toString(),
                "status", "DELETED"
        ));
        return toDto(deleted);
    }

    @Transactional
    public SubscriptionWithSecretDto rotateSecret(UUID subscriptionId) {
        if (subscriptionId == null) {
            throw new IllegalArgumentException("subscriptionId is required");
        }
        String tenantId = requireWritableTenantId();
        SubscriptionRow existing = repository.findSubscriptionById(subscriptionId)
                .orElseThrow(() -> new ResourceNotFoundException("Webhook subscription not found: " + subscriptionId));
        if ("DELETED".equals(existing.status())) {
            throw new IllegalStateException("Cannot rotate secret of a deleted webhook subscription");
        }
        String plaintextSecret = secretVault.generateSecret();
        EncryptedSecret encrypted = secretVault.encrypt(tenantId, subscriptionId, plaintextSecret);
        SubscriptionRow updated = repository.rotateSubscriptionSecret(
                subscriptionId,
                encrypted.ciphertext(),
                encrypted.iv(),
                encrypted.kekVersion(),
                encrypted.prefix(),
                clock.instant()
        ).orElseThrow(() -> new ResourceNotFoundException("Webhook subscription not found: " + subscriptionId));
        appendAudit("WEBHOOK_SECRET_ROTATED", subscriptionId, Map.of(
                "subscriptionId", subscriptionId.toString(),
                "secretPrefix", encrypted.prefix()
        ));
        return new SubscriptionWithSecretDto(toDto(updated), plaintextSecret);
    }

    /**
     * Transactional zero-PII event enqueue invoked from core domain services.
     * Safe no-op when TenantContext is absent or no active subscription matches eventType.
     */
    @Transactional
    public int enqueueEvent(String eventType, Map<String, Object> zeroPiiPayload) {
        if (TenantContext.current() == null) {
            return 0;
        }
        if (eventType == null || !CANONICAL_EVENT_TYPES.contains(eventType)) {
            throw new IllegalArgumentException("Unsupported webhook event type: " + eventType);
        }
        List<SubscriptionRow> targets = repository.findActiveSubscriptionsForEvent(eventType);
        if (targets.isEmpty()) {
            return 0;
        }

        UUID eventId = UUID.randomUUID();
        Instant now = clock.instant();
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventId", eventId.toString());
        envelope.put("eventType", eventType);
        envelope.put("occurredAt", now.toString());
        envelope.put("data", zeroPiiPayload != null ? zeroPiiPayload : Map.of());

        String canonicalJson = canonicalizer.canonicalizeObject(envelope);
        if (canonicalJson.getBytes(StandardCharsets.UTF_8).length > MAX_PAYLOAD_BYTES) {
            throw new IllegalArgumentException("Webhook payload exceeds maximum size of " + MAX_PAYLOAD_BYTES + " bytes");
        }

        int enqueued = 0;
        for (SubscriptionRow sub : targets) {
            enqueued += repository.enqueueDelivery(sub.subscriptionId(), eventId, eventType, canonicalJson, now);
        }
        return enqueued;
    }

    @Transactional(readOnly = true)
    public List<DeliveryDto> listDeliveries(String status, UUID subscriptionId, int limit, int offset) {
        return repository.listDeliveries(status, subscriptionId, clampLimit(limit), Math.max(0, offset))
                .stream()
                .map(WebhookService::toDeliveryDto)
                .toList();
    }

    @Transactional
    public DeliveryDto replayDeadLetter(UUID deliveryId) {
        if (deliveryId == null) {
            throw new IllegalArgumentException("deliveryId is required");
        }
        requireWritableTenantId();
        DeliveryRow existing = repository.findDeliveryById(deliveryId)
                .orElseThrow(() -> new ResourceNotFoundException("Webhook delivery not found: " + deliveryId));
        if (!"DEAD_LETTERED".equals(existing.status())) {
            throw new IllegalStateException("Only DEAD_LETTERED deliveries can be replayed (status=" + existing.status() + ")");
        }
        DeliveryRow replayed = repository.resetDeadLetterForReplay(deliveryId, clock.instant())
                .orElseThrow(() -> new IllegalStateException("Concurrent update prevented DLQ replay"));
        appendAudit("WEBHOOK_DLQ_REPLAYED", replayed.deliveryId(), Map.of(
                "deliveryId", replayed.deliveryId().toString(),
                "subscriptionId", replayed.subscriptionId().toString(),
                "eventType", replayed.eventType()
        ));
        return toDeliveryDto(replayed);
    }

    private void appendAudit(String eventType, UUID refId, Map<String, Object> details) {
        if (auditLedgerService == null) {
            return;
        }
        try {
            auditLedgerService.appendEvent(
                    "webhooks-" + requireWritableTenantId(),
                    eventType,
                    null,
                    null,
                    null,
                    null,
                    "RECORDED",
                    List.of(),
                    Map.of(),
                    null,
                    details
            );
        } catch (Exception ex) {
            log.warn("Failed to append webhook audit event {} for {}: {}", eventType, refId, ex.getMessage());
        }
    }

    private static List<String> validateEventTypes(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            throw new IllegalArgumentException("At least one webhook eventType is required");
        }
        Set<String> clean = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null || item.isBlank()) {
                continue;
            }
            String trimmed = item.trim();
            if (!CANONICAL_EVENT_TYPES.contains(trimmed)) {
                throw new IllegalArgumentException("Unsupported webhook eventType: " + trimmed);
            }
            clean.add(trimmed);
        }
        if (clean.isEmpty()) {
            throw new IllegalArgumentException("At least one valid webhook eventType is required");
        }
        if (clean.size() > 32) {
            throw new IllegalArgumentException("Too many webhook event types (max 32)");
        }
        return List.copyOf(clean);
    }

    private static String requireWritableTenantId() {
        String tenantId = KfsSecurityContext.currentTenantIdOrDefault(null);
        if (tenantId == null || tenantId.isBlank()) {
            tenantId = TenantContext.requireCurrent().tenantId();
        }
        String clean = tenantId.trim();
        if ("GLOBAL".equals(clean)) {
            throw new IllegalArgumentException("GLOBAL scope is read-only for webhook operations");
        }
        return clean;
    }

    private static String currentActor() {
        return KfsSecurityContext.currentPrincipal()
                .map(p -> p.subject().trim())
                .filter(s -> !s.isBlank())
                .orElseGet(() -> {
                    TenantContext.TenantScope scope = TenantContext.current();
                    return (scope != null && scope.subject() != null && !scope.subject().isBlank())
                            ? scope.subject().trim()
                            : "system";
                });
    }

    private static String requireNonBlank(String value, String field, int maxLen) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(field + " must not be blank");
        }
        String trimmed = value.trim();
        if (trimmed.length() > maxLen) {
            throw new IllegalArgumentException(field + " exceeds max length " + maxLen);
        }
        return trimmed;
    }

    private static int clampLimit(int limit) {
        if (limit <= 0) return 50;
        return Math.min(limit, MAX_PAGE_SIZE);
    }

    public static SubscriptionDto toDto(SubscriptionRow row) {
        return new SubscriptionDto(
                row.subscriptionId(),
                row.name(),
                row.targetUrl(),
                row.eventTypes(),
                row.secretPrefix(),
                row.status(),
                row.createdBy(),
                row.createdAt(),
                row.updatedAt(),
                row.deletedAt()
        );
    }

    public static DeliveryDto toDeliveryDto(DeliveryRow row) {
        return new DeliveryDto(
                row.deliveryId(),
                row.subscriptionId(),
                row.eventId(),
                row.eventType(),
                row.payloadJcsJson(),
                row.status(),
                row.attempts(),
                row.maxAttempts(),
                row.nextAttemptAt(),
                row.lastHttpStatus(),
                row.lastError(),
                row.deliveredAt(),
                row.deadLetteredAt(),
                row.createdAt(),
                row.updatedAt()
        );
    }
}

