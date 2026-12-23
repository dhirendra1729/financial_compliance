package com.kfs.privacy;

import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.security.TenantContext;
import java.net.InetAddress;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Transactional outbox worker for continuous automated Tessera anchoring (GAP-08).
 * Backed by audit.tessera_outbox (V13) under fail-closed FORCE ROW LEVEL SECURITY.
 */
@Service
public class TesseraOutboxService {

    private static final Logger log = LoggerFactory.getLogger(TesseraOutboxService.class);
    private static final long BASE_BACKOFF_SECONDS = 5L;
    private static final long MAX_BACKOFF_SECONDS = 3600L;
    private static final long DEFAULT_STALE_LOCK_SECONDS = 300L;
    private static final long MIN_STALE_LOCK_SECONDS = 30L;
    private static final int MAX_ERROR_LEN = 512;

    public record OutboxEntry(
            UUID outboxId,
            String tenantId,
            String chainId,
            UUID eventId,
            String payloadSha256,
            String status,
            int attempts,
            int maxAttempts
    ) {}

    public record OutboxProcessSummary(
            String tenantId,
            int claimed,
            int anchored,
            int retried,
            int failed
    ) {}

    private final JdbcTemplate jdbc;
    private final AuditLedgerRepository ledgerRepository;
    private final TesseraClient tesseraClient;
    private final TransactionTemplate txTemplate;
    private final boolean outboxEnabled;
    private final List<String> pollTenants;
    private final long staleLockSeconds;
    private final String lockOwner;

    public TesseraOutboxService(
            JdbcTemplate jdbc,
            AuditLedgerRepository ledgerRepository,
            TesseraClient tesseraClient,
            ObjectProvider<PlatformTransactionManager> txManagerProvider,
            boolean outboxEnabled,
            String pollTenantsCsv
    ) {
        this(jdbc, ledgerRepository, tesseraClient, txManagerProvider, outboxEnabled, pollTenantsCsv, DEFAULT_STALE_LOCK_SECONDS);
    }

    @Autowired
    public TesseraOutboxService(
            JdbcTemplate jdbc,
            AuditLedgerRepository ledgerRepository,
            TesseraClient tesseraClient,
            ObjectProvider<PlatformTransactionManager> txManagerProvider,
            @Value("${kfs.tessera.outbox.enabled:false}") boolean outboxEnabled,
            @Value("${kfs.tessera.outbox.poll-tenants:}") String pollTenantsCsv,
            @Value("${kfs.tessera.outbox.stale-lock-seconds:300}") long staleLockSeconds
    ) {
        this.jdbc = jdbc;
        this.ledgerRepository = ledgerRepository;
        this.tesseraClient = tesseraClient;
        PlatformTransactionManager txManager = txManagerProvider != null ? txManagerProvider.getIfAvailable() : null;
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
    }

    /**
     * Enqueues an audit event into audit.tessera_outbox transactionally with ON CONFLICT DO NOTHING.
     * Must be invoked inside an active TenantContext (required by FORCE RLS WITH CHECK).
     */
    public void enqueue(String chainId, UUID eventId, String payloadSha256) {
        if (TenantContext.current() == null) {
            log.debug("Skipping tessera_outbox enqueue for event {} without active TenantContext", eventId);
            return;
        }
        if (eventId == null || payloadSha256 == null || payloadSha256.length() != 64) {
            throw new IllegalArgumentException("Valid eventId and 64-char hex payloadSha256 are required");
        }
        String effectiveChain = (chainId == null || chainId.isBlank()) ? "default" : chainId.trim();
        jdbc.update("""
                INSERT INTO audit.tessera_outbox (chain_id, event_id, payload_sha256, status, next_attempt_at)
                VALUES (?, ?, ?, 'PENDING', now())
                ON CONFLICT (tenant_id, event_id) DO NOTHING
                """,
                effectiveChain,
                eventId,
                payloadSha256
        );
    }

    @Scheduled(fixedDelayString = "${kfs.tessera.outbox.poll-interval-ms:15000}")
    public void scheduledPoll() {
        if (!outboxEnabled || !tesseraClient.isEnabled() || pollTenants.isEmpty()) {
            return;
        }
        for (String tenantId : pollTenants) {
            try {
                int reclaimed = reclaimStaleProcessing(tenantId, Duration.ofSeconds(staleLockSeconds));
                if (reclaimed > 0) {
                    log.warn("tessera_outbox reclaimed stale PROCESSING leases tenant={} count={} staleAfterSec={}",
                            tenantId, reclaimed, staleLockSeconds);
                }
                OutboxProcessSummary summary = processPendingForTenant(tenantId, 25);
                if (summary.claimed() > 0) {
                    log.info(
                            "tessera_outbox poll tenant={} claimed={} anchored={} retried={} failed={}",
                            tenantId, summary.claimed(), summary.anchored(), summary.retried(), summary.failed()
                    );
                }
            } catch (Exception ex) {
                log.warn("tessera_outbox poll failed for tenant={}: {}", tenantId, ex.getMessage());
            }
        }
    }

    /**
     * Reclaims PROCESSING leases whose {@code locked_at} is older than {@code staleAfter} back to PENDING.
     * Executed strictly inside {@link TenantContext} + {@code PROPAGATION_REQUIRES_NEW} for FORCE RLS isolation.
     */
    public int reclaimStaleProcessing(String tenantId, Duration staleAfter) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        if (staleAfter == null || staleAfter.isZero() || staleAfter.isNegative()) {
            throw new IllegalArgumentException("staleAfter must be a positive duration");
        }
        double staleSeconds = staleAfter.toMillis() / 1000.0;
        String cleanTenant = tenantId.trim();
        return TenantContext.runAs(cleanTenant, "ADMIN", "tessera-outbox-reaper", () ->
                inTransaction(() -> jdbc.update("""
                        UPDATE audit.tessera_outbox
                        SET status = CASE WHEN attempts >= max_attempts THEN 'FAILED' ELSE 'PENDING' END,
                            next_attempt_at = CASE WHEN attempts >= max_attempts THEN next_attempt_at ELSE now() END,
                            locked_at = NULL,
                            lock_owner = NULL,
                            last_error = CASE WHEN attempts >= max_attempts AND last_error IS NULL
                                              THEN 'STALE_LEASE_MAX_ATTEMPTS_EXCEEDED'
                                              ELSE last_error END,
                            updated_at = now()
                        WHERE status = 'PROCESSING'
                          AND (locked_at IS NULL OR locked_at < now() - (? * interval '1 second'))
                        """, staleSeconds)));
    }

    /**
     * Claims due PENDING rows for a single tenant using FOR UPDATE SKIP LOCKED,
     * anchors each outside the DB lock, and records ANCHORED / retry backoff / FAILED status.
     */
    public OutboxProcessSummary processPendingForTenant(String tenantId, int batchSize) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        int boundedBatch = Math.max(1, Math.min(batchSize, 200));

        return TenantContext.runAs(tenantId.trim(), "ADMIN", "tessera-outbox-worker", () -> {
            List<OutboxEntry> claimed = inTransaction(() -> claimDueEntries(boundedBatch));
            int anchored = 0;
            int retried = 0;
            int failed = 0;

            for (OutboxEntry entry : claimed) {
                try {
                    Optional<AuditEventRow> evOpt = ledgerRepository.findChainEvents(entry.chainId()).stream()
                            .filter(ev -> entry.eventId().equals(ev.eventId()))
                            .findFirst();
                    if (evOpt.isEmpty()) {
                        boolean updated = inTransaction(() ->
                                markTerminalFailure(entry.outboxId(), lockOwner, "AUDIT_EVENT_NOT_FOUND"));
                        if (updated) {
                            failed++;
                        }
                        continue;
                    }
                    tesseraClient.anchorEvent(evOpt.get());
                    boolean updated = inTransaction(() -> markAnchored(entry.outboxId(), lockOwner));
                    if (updated) {
                        anchored++;
                    }
                } catch (Exception ex) {
                    String sanitizedError = truncateError(ex);
                    log.warn(
                            "tessera_outbox anchor failed tenant={} outboxId={} eventId={} attempt={}/{} err={}",
                            tenantId, entry.outboxId(), entry.eventId(),
                            entry.attempts(), entry.maxAttempts(), sanitizedError
                    );
                    if (entry.attempts() >= entry.maxAttempts()) {
                        boolean updated = inTransaction(() ->
                                markTerminalFailure(entry.outboxId(), lockOwner, sanitizedError));
                        if (updated) {
                            failed++;
                        }
                    } else {
                        long backoffSeconds = computeBackoffSeconds(entry.attempts());
                        Instant nextAttempt = Instant.now().plusSeconds(backoffSeconds);
                        boolean updated = inTransaction(() ->
                                scheduleRetry(entry.outboxId(), lockOwner, nextAttempt, sanitizedError));
                        if (updated) {
                            retried++;
                        }
                    }
                }
            }
            return new OutboxProcessSummary(tenantId.trim(), claimed.size(), anchored, retried, failed);
        });
    }

    public static long computeBackoffSeconds(int attempt) {
        int exp = Math.max(0, Math.min(attempt - 1, 10));
        return Math.min(MAX_BACKOFF_SECONDS, BASE_BACKOFF_SECONDS * (1L << exp));
    }

    private List<OutboxEntry> claimDueEntries(int limit) {
        return jdbc.query("""
                WITH due AS (
                    SELECT outbox_id
                    FROM audit.tessera_outbox
                    WHERE status = 'PENDING'
                      AND next_attempt_at <= now()
                    ORDER BY next_attempt_at ASC, created_at ASC
                    FOR UPDATE SKIP LOCKED
                    LIMIT ?
                )
                UPDATE audit.tessera_outbox o
                SET status = 'PROCESSING',
                    attempts = o.attempts + 1,
                    locked_at = now(),
                    lock_owner = ?,
                    updated_at = now()
                FROM due
                WHERE o.outbox_id = due.outbox_id
                RETURNING o.outbox_id, o.tenant_id, o.chain_id, o.event_id,
                          o.payload_sha256, o.status, o.attempts, o.max_attempts
                """,
                this::mapEntry,
                limit,
                lockOwner
        );
    }

    private boolean markAnchored(UUID outboxId, String expectedOwner) {
        int updated = jdbc.update("""
                UPDATE audit.tessera_outbox
                SET status = 'ANCHORED',
                    anchored_at = now(),
                    locked_at = NULL,
                    lock_owner = NULL,
                    last_error = NULL,
                    updated_at = now()
                WHERE outbox_id = ?
                  AND status = 'PROCESSING'
                  AND lock_owner = ?
                """,
                outboxId,
                expectedOwner
        );
        if (updated == 0) {
            log.warn("tessera_outbox skipped markAnchored; lease reclaimed or lost outboxId={} lockOwner={}",
                    outboxId, expectedOwner);
            return false;
        }
        return true;
    }

    private boolean scheduleRetry(UUID outboxId, String expectedOwner, Instant nextAttemptAt, String error) {
        int updated = jdbc.update("""
                UPDATE audit.tessera_outbox
                SET status = 'PENDING',
                    next_attempt_at = ?,
                    locked_at = NULL,
                    lock_owner = NULL,
                    last_error = ?,
                    updated_at = now()
                WHERE outbox_id = ?
                  AND status = 'PROCESSING'
                  AND lock_owner = ?
                """,
                java.sql.Timestamp.from(nextAttemptAt),
                error,
                outboxId,
                expectedOwner
        );
        if (updated == 0) {
            log.warn("tessera_outbox skipped scheduleRetry; lease reclaimed or lost outboxId={} lockOwner={}",
                    outboxId, expectedOwner);
            return false;
        }
        return true;
    }

    private boolean markTerminalFailure(UUID outboxId, String expectedOwner, String error) {
        int updated = jdbc.update("""
                UPDATE audit.tessera_outbox
                SET status = 'FAILED',
                    locked_at = NULL,
                    lock_owner = NULL,
                    last_error = ?,
                    updated_at = now()
                WHERE outbox_id = ?
                  AND status = 'PROCESSING'
                  AND lock_owner = ?
                """,
                error,
                outboxId,
                expectedOwner
        );
        if (updated == 0) {
            log.warn("tessera_outbox skipped markTerminalFailure; lease reclaimed or lost outboxId={} lockOwner={}",
                    outboxId, expectedOwner);
            return false;
        }
        return true;
    }

    private OutboxEntry mapEntry(ResultSet rs, int rowNum) throws SQLException {
        return new OutboxEntry(
                rs.getObject("outbox_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getString("chain_id"),
                rs.getObject("event_id", UUID.class),
                rs.getString("payload_sha256"),
                rs.getString("status"),
                rs.getInt("attempts"),
                rs.getInt("max_attempts")
        );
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

    private static String truncateError(Exception ex) {
        String type = ex.getClass().getSimpleName();
        String msg = ex.getMessage();
        String combined = (msg == null || msg.isBlank()) ? type : type + ": " + msg;
        return combined.length() <= MAX_ERROR_LEN ? combined : combined.substring(0, MAX_ERROR_LEN);
    }
}
