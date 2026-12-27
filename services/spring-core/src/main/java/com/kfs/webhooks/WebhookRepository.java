package com.kfs.webhooks;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class WebhookRepository {

    public record SubscriptionRow(
            UUID subscriptionId,
            String tenantId,
            String name,
            String targetUrl,
            List<String> eventTypes,
            byte[] secretCiphertext,
            byte[] secretIv,
            String secretKekVersion,
            String secretPrefix,
            String status,
            String createdBy,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt
    ) {}

    public record DeliveryRow(
            UUID deliveryId,
            String tenantId,
            UUID subscriptionId,
            UUID eventId,
            String eventType,
            String payloadJcsJson,
            String status,
            int attempts,
            int maxAttempts,
            Instant nextAttemptAt,
            String lockedBy,
            Instant lockedAt,
            Integer lastHttpStatus,
            String lastError,
            Instant deliveredAt,
            Instant deadLetteredAt,
            Instant createdAt,
            Instant updatedAt
    ) {}

    private final JdbcTemplate jdbc;

    public WebhookRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public SubscriptionRow insertSubscription(
            UUID subscriptionId,
            String name,
            String targetUrl,
            List<String> eventTypes,
            byte[] secretCiphertext,
            byte[] secretIv,
            String secretKekVersion,
            String secretPrefix,
            String createdBy,
            Instant now
    ) {
        return jdbc.queryForObject("""
                INSERT INTO webhooks.subscriptions (
                    subscription_id, name, target_url, event_types,
                    secret_ciphertext, secret_iv, secret_kek_version, secret_prefix,
                    status, created_by, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)
                RETURNING *
                """,
                this::mapSubscription,
                subscriptionId,
                name,
                targetUrl,
                eventTypes.toArray(new String[0]),
                secretCiphertext,
                secretIv,
                secretKekVersion,
                secretPrefix,
                createdBy,
                Timestamp.from(now),
                Timestamp.from(now)
        );
    }

    public Optional<SubscriptionRow> findSubscriptionById(UUID subscriptionId) {
        return jdbc.query(
                "SELECT * FROM webhooks.subscriptions WHERE subscription_id = ?",
                this::mapSubscription,
                subscriptionId
        ).stream().findFirst();
    }

    public List<SubscriptionRow> listSubscriptions(boolean includeDeleted, int limit, int offset) {
        if (includeDeleted) {
            return jdbc.query("""
                    SELECT * FROM webhooks.subscriptions
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?
                    """, this::mapSubscription, limit, offset);
        }
        return jdbc.query("""
                SELECT * FROM webhooks.subscriptions
                WHERE status <> 'DELETED'
                ORDER BY created_at DESC
                LIMIT ? OFFSET ?
                """, this::mapSubscription, limit, offset);
    }

    public List<SubscriptionRow> findActiveSubscriptionsForEvent(String eventType) {
        return jdbc.query("""
                SELECT * FROM webhooks.subscriptions
                WHERE status = 'ACTIVE'
                  AND ? = ANY(event_types)
                ORDER BY created_at ASC
                """, this::mapSubscription, eventType);
    }

    public Optional<SubscriptionRow> updateSubscription(
            UUID subscriptionId,
            String targetUrl,
            List<String> eventTypes,
            String status,
            Instant now
    ) {
        return jdbc.query("""
                UPDATE webhooks.subscriptions
                SET target_url = ?,
                    event_types = ?,
                    status = ?,
                    updated_at = ?
                WHERE subscription_id = ?
                  AND status <> 'DELETED'
                RETURNING *
                """,
                this::mapSubscription,
                targetUrl,
                eventTypes.toArray(new String[0]),
                status,
                Timestamp.from(now),
                subscriptionId
        ).stream().findFirst();
    }

    public Optional<SubscriptionRow> softDeleteSubscription(UUID subscriptionId, Instant now) {
        return jdbc.query("""
                UPDATE webhooks.subscriptions
                SET status = 'DELETED',
                    deleted_at = ?,
                    updated_at = ?
                WHERE subscription_id = ?
                  AND status <> 'DELETED'
                RETURNING *
                """,
                this::mapSubscription,
                Timestamp.from(now),
                Timestamp.from(now),
                subscriptionId
        ).stream().findFirst();
    }

    public Optional<SubscriptionRow> rotateSubscriptionSecret(
            UUID subscriptionId,
            byte[] secretCiphertext,
            byte[] secretIv,
            String secretKekVersion,
            String secretPrefix,
            Instant now
    ) {
        return jdbc.query("""
                UPDATE webhooks.subscriptions
                SET secret_ciphertext = ?,
                    secret_iv = ?,
                    secret_kek_version = ?,
                    secret_prefix = ?,
                    updated_at = ?
                WHERE subscription_id = ?
                  AND status <> 'DELETED'
                RETURNING *
                """,
                this::mapSubscription,
                secretCiphertext,
                secretIv,
                secretKekVersion,
                secretPrefix,
                Timestamp.from(now),
                subscriptionId
        ).stream().findFirst();
    }

    public int enqueueDelivery(
            UUID subscriptionId,
            UUID eventId,
            String eventType,
            String payloadJcsJson,
            Instant now
    ) {
        return jdbc.update("""
                INSERT INTO webhooks.deliveries (
                    subscription_id, event_id, event_type, payload_jcs_json,
                    status, attempts, max_attempts, next_attempt_at, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, 'PENDING', 0, 8, ?, ?, ?)
                ON CONFLICT (tenant_id, subscription_id, event_id) DO NOTHING
                """,
                subscriptionId,
                eventId,
                eventType,
                payloadJcsJson,
                Timestamp.from(now),
                Timestamp.from(now),
                Timestamp.from(now)
        );
    }

    public List<DeliveryRow> listDeliveries(String status, UUID subscriptionId, int limit, int offset) {
        StringBuilder sql = new StringBuilder("SELECT * FROM webhooks.deliveries WHERE 1=1");
        java.util.ArrayList<Object> params = new java.util.ArrayList<>();
        if (status != null && !status.isBlank()) {
            sql.append(" AND status = ?");
            params.add(status.trim().toUpperCase());
        }
        if (subscriptionId != null) {
            sql.append(" AND subscription_id = ?");
            params.add(subscriptionId);
        }
        sql.append(" ORDER BY created_at DESC LIMIT ? OFFSET ?");
        params.add(limit);
        params.add(offset);
        return jdbc.query(sql.toString(), this::mapDelivery, params.toArray());
    }

    public Optional<DeliveryRow> findDeliveryById(UUID deliveryId) {
        return jdbc.query(
                "SELECT * FROM webhooks.deliveries WHERE delivery_id = ?",
                this::mapDelivery,
                deliveryId
        ).stream().findFirst();
    }

    public int reclaimStaleProcessing(double staleSeconds, Instant now) {
        return jdbc.update("""
                UPDATE webhooks.deliveries
                SET status = CASE WHEN attempts >= max_attempts THEN 'DEAD_LETTERED' ELSE 'RETRY_SCHEDULED' END,
                    dead_lettered_at = CASE WHEN attempts >= max_attempts THEN ? ELSE dead_lettered_at END,
                    next_attempt_at = CASE WHEN attempts >= max_attempts THEN next_attempt_at ELSE ? END,
                    locked_by = NULL,
                    locked_at = NULL,
                    last_error = COALESCE(last_error, 'STALE_LEASE_RECLAIMED'),
                    updated_at = ?
                WHERE status = 'PROCESSING'
                  AND (locked_at IS NULL OR locked_at < ? - (? * interval '1 second'))
                """,
                Timestamp.from(now),
                Timestamp.from(now),
                Timestamp.from(now),
                Timestamp.from(now),
                staleSeconds
        );
    }

    public List<DeliveryRow> claimDueDeliveries(int limit, String lockOwner, Instant now) {
        return jdbc.query("""
                WITH due AS (
                    SELECT delivery_id
                    FROM webhooks.deliveries
                    WHERE status IN ('PENDING', 'RETRY_SCHEDULED')
                      AND next_attempt_at <= ?
                    ORDER BY next_attempt_at ASC, created_at ASC
                    FOR UPDATE SKIP LOCKED
                    LIMIT ?
                )
                UPDATE webhooks.deliveries d
                SET status = 'PROCESSING',
                    attempts = d.attempts + 1,
                    locked_by = ?,
                    locked_at = ?,
                    updated_at = ?
                FROM due
                WHERE d.delivery_id = due.delivery_id
                RETURNING d.*
                """,
                this::mapDelivery,
                Timestamp.from(now),
                limit,
                lockOwner,
                Timestamp.from(now),
                Timestamp.from(now)
        );
    }

    public boolean markDelivered(UUID deliveryId, String lockOwner, Integer httpStatus, Instant now) {
        return jdbc.update("""
                UPDATE webhooks.deliveries
                SET status = 'DELIVERED',
                    last_http_status = ?,
                    last_error = NULL,
                    delivered_at = ?,
                    locked_by = NULL,
                    locked_at = NULL,
                    updated_at = ?
                WHERE delivery_id = ?
                  AND status = 'PROCESSING'
                  AND locked_by = ?
                """,
                httpStatus,
                Timestamp.from(now),
                Timestamp.from(now),
                deliveryId,
                lockOwner
        ) > 0;
    }

    public boolean markRetryScheduled(
            UUID deliveryId,
            String lockOwner,
            Integer httpStatus,
            String lastError,
            Instant nextAttemptAt,
            Instant now
    ) {
        return jdbc.update("""
                UPDATE webhooks.deliveries
                SET status = 'RETRY_SCHEDULED',
                    last_http_status = ?,
                    last_error = ?,
                    next_attempt_at = ?,
                    locked_by = NULL,
                    locked_at = NULL,
                    updated_at = ?
                WHERE delivery_id = ?
                  AND status = 'PROCESSING'
                  AND locked_by = ?
                """,
                httpStatus,
                lastError,
                Timestamp.from(nextAttemptAt),
                Timestamp.from(now),
                deliveryId,
                lockOwner
        ) > 0;
    }

    public boolean markDeadLettered(
            UUID deliveryId,
            String lockOwner,
            Integer httpStatus,
            String lastError,
            Instant now
    ) {
        return jdbc.update("""
                UPDATE webhooks.deliveries
                SET status = 'DEAD_LETTERED',
                    last_http_status = ?,
                    last_error = ?,
                    dead_lettered_at = ?,
                    locked_by = NULL,
                    locked_at = NULL,
                    updated_at = ?
                WHERE delivery_id = ?
                  AND status = 'PROCESSING'
                  AND locked_by = ?
                """,
                httpStatus,
                lastError,
                Timestamp.from(now),
                Timestamp.from(now),
                deliveryId,
                lockOwner
        ) > 0;
    }

    public Optional<DeliveryRow> resetDeadLetterForReplay(UUID deliveryId, Instant now) {
        return jdbc.query("""
                UPDATE webhooks.deliveries
                SET status = 'PENDING',
                    attempts = 0,
                    next_attempt_at = ?,
                    locked_by = NULL,
                    locked_at = NULL,
                    dead_lettered_at = NULL,
                    last_error = NULL,
                    updated_at = ?
                WHERE delivery_id = ?
                  AND status = 'DEAD_LETTERED'
                RETURNING *
                """,
                this::mapDelivery,
                Timestamp.from(now),
                Timestamp.from(now),
                deliveryId
        ).stream().findFirst();
    }

    private SubscriptionRow mapSubscription(ResultSet rs, int rowNum) throws SQLException {
        Array arr = rs.getArray("event_types");
        List<String> events = arr != null
                ? Arrays.asList((String[]) arr.getArray())
                : List.of();
        Timestamp deleted = rs.getTimestamp("deleted_at");
        return new SubscriptionRow(
                rs.getObject("subscription_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getString("name"),
                rs.getString("target_url"),
                List.copyOf(events),
                rs.getBytes("secret_ciphertext"),
                rs.getBytes("secret_iv"),
                rs.getString("secret_kek_version"),
                rs.getString("secret_prefix"),
                rs.getString("status"),
                rs.getString("created_by"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                deleted != null ? deleted.toInstant() : null
        );
    }

    private DeliveryRow mapDelivery(ResultSet rs, int rowNum) throws SQLException {
        Integer httpStatus = rs.getObject("last_http_status") != null ? rs.getInt("last_http_status") : null;
        Timestamp locked = rs.getTimestamp("locked_at");
        Timestamp delivered = rs.getTimestamp("delivered_at");
        Timestamp dead = rs.getTimestamp("dead_lettered_at");
        return new DeliveryRow(
                rs.getObject("delivery_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getObject("subscription_id", UUID.class),
                rs.getObject("event_id", UUID.class),
                rs.getString("event_type"),
                rs.getString("payload_jcs_json"),
                rs.getString("status"),
                rs.getInt("attempts"),
                rs.getInt("max_attempts"),
                rs.getTimestamp("next_attempt_at").toInstant(),
                rs.getString("locked_by"),
                locked != null ? locked.toInstant() : null,
                httpStatus,
                rs.getString("last_error"),
                delivered != null ? delivered.toInstant() : null,
                dead != null ? dead.toInstant() : null,
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant()
        );
    }
}
