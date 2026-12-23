package com.kfs.jobs;

import com.kfs.security.TenantContext;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Durable PostgreSQL async job queue backed by jobs.async_jobs (V13) using FOR UPDATE SKIP LOCKED
 * under fail-closed FORCE ROW LEVEL SECURITY (GAP-11).
 */
@Service
public class AsyncJobService {

    public static final Set<String> ALLOWED_JOB_TYPES = Set.of(
            "BATCH_AUDIT", "CHANGE_DIFF", "RULE_COMPILE", "DOCUMENT_AUDIT"
    );

    public record AsyncJobRecord(
            UUID jobId,
            String tenantId,
            String jobType,
            String status,
            String payloadJson,
            String resultJson,
            String errorCode,
            String errorMessage,
            String requestedBy,
            int attempts,
            int maxAttempts,
            String lockedBy,
            Instant lockedAt,
            Instant runAfter,
            Instant startedAt,
            Instant finishedAt,
            Instant createdAt,
            Instant updatedAt
    ) {}

    private final JdbcTemplate jdbc;
    private final TransactionTemplate requiresNewTx;

    public AsyncJobService(JdbcTemplate jdbc) {
        this(jdbc, null);
    }

    @Autowired
    public AsyncJobService(
            JdbcTemplate jdbc,
            ObjectProvider<PlatformTransactionManager> txManagerProvider
    ) {
        this.jdbc = jdbc;
        PlatformTransactionManager txManager = txManagerProvider != null ? txManagerProvider.getIfAvailable() : null;
        if (txManager != null) {
            TransactionTemplate tpl = new TransactionTemplate(txManager);
            tpl.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            this.requiresNewTx = tpl;
        } else {
            this.requiresNewTx = null;
        }
    }

    @Transactional
    public AsyncJobRecord enqueueJob(
            String jobType,
            String payloadJson,
            String requestedBy,
            int maxAttempts,
            Instant runAfter
    ) {
        if (jobType == null || jobType.isBlank()) {
            throw new IllegalArgumentException("jobType is required");
        }
        String normalizedType = jobType.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_JOB_TYPES.contains(normalizedType)) {
            throw new IllegalArgumentException("Unsupported jobType: " + normalizedType);
        }
        int safeMaxAttempts = Math.max(1, Math.min(maxAttempts, 10));
        String safePayload = (payloadJson == null || payloadJson.isBlank()) ? "{}" : payloadJson;
        Instant effectiveRunAfter = runAfter != null ? runAfter : Instant.now();

        return jdbc.queryForObject("""
                INSERT INTO jobs.async_jobs (
                    job_type, status, payload_json, requested_by, max_attempts, run_after
                )
                VALUES (?, 'QUEUED', ?::jsonb, ?, ?, ?)
                RETURNING *
                """,
                this::mapRow,
                normalizedType,
                safePayload,
                requestedBy,
                safeMaxAttempts,
                Timestamp.from(effectiveRunAfter)
        );
    }

    public Optional<AsyncJobRecord> findJob(UUID jobId) {
        return jdbc.query("SELECT * FROM jobs.async_jobs WHERE job_id = ?", this::mapRow, jobId)
                .stream().findFirst();
    }

    public List<AsyncJobRecord> listRecentJobs(int limit) {
        int bounded = Math.max(1, Math.min(limit, 100));
        return jdbc.query("""
                SELECT * FROM jobs.async_jobs
                ORDER BY created_at DESC
                LIMIT ?
                """,
                this::mapRow,
                bounded
        );
    }

    /**
     * Atomically claims the next due QUEUED job for the given tenant using FOR UPDATE SKIP LOCKED.
     * Deliberately NOT annotated with @Transactional so the JDBC connection (and FORCE RLS GUC binding
     * via TenantRlsDataSource) is acquired AFTER TenantContext.runAs(tenantId, ...) is entered.
     */
    public Optional<AsyncJobRecord> claimNextJobForTenant(String tenantId, String workerId) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        String effectiveWorker = (workerId == null || workerId.isBlank()) ? "spring-core-worker" : workerId.trim();
        return TenantContext.runAs(tenantId.trim(), "ADMIN", effectiveWorker, () ->
                inRequiresNewTx(() -> jdbc.query("""
                        WITH next_job AS (
                            SELECT job_id
                            FROM jobs.async_jobs
                            WHERE status = 'QUEUED'
                              AND run_after <= now()
                            ORDER BY run_after ASC, created_at ASC
                            FOR UPDATE SKIP LOCKED
                            LIMIT 1
                        )
                        UPDATE jobs.async_jobs j
                        SET status = 'RUNNING',
                            locked_by = ?,
                            locked_at = now(),
                            started_at = COALESCE(j.started_at, now()),
                            attempts = j.attempts + 1,
                            updated_at = now()
                        FROM next_job
                        WHERE j.job_id = next_job.job_id
                        RETURNING j.*
                        """,
                        this::mapRow,
                        effectiveWorker
                ).stream().findFirst())
        );
    }

    private <T> T inRequiresNewTx(java.util.function.Supplier<T> action) {
        if (requiresNewTx == null) {
            return action.get();
        }
        return requiresNewTx.execute(status -> action.get());
    }

    @Transactional
    public Optional<AsyncJobRecord> markSucceeded(UUID jobId, String resultJson) {
        String safeResult = (resultJson == null || resultJson.isBlank()) ? "{}" : resultJson;
        return jdbc.query("""
                UPDATE jobs.async_jobs
                SET status = 'SUCCEEDED',
                    result_json = ?::jsonb,
                    error_code = NULL,
                    error_message = NULL,
                    locked_by = NULL,
                    locked_at = NULL,
                    finished_at = now(),
                    updated_at = now()
                WHERE job_id = ?
                RETURNING *
                """,
                this::mapRow,
                safeResult,
                jobId
        ).stream().findFirst();
    }

    @Transactional
    public Optional<AsyncJobRecord> markFailed(
            UUID jobId,
            String errorCode,
            String errorMessage,
            boolean retryable
    ) {
        String safeCode = (errorCode == null || errorCode.isBlank()) ? "JOB_FAILED" : errorCode.trim();
        String safeMsg = errorMessage != null && errorMessage.length() > 512
                ? errorMessage.substring(0, 512)
                : errorMessage;
        return jdbc.query("""
                UPDATE jobs.async_jobs
                SET status = CASE
                        WHEN ? AND attempts < max_attempts THEN 'QUEUED'
                        ELSE 'FAILED'
                    END,
                    error_code = ?,
                    error_message = ?,
                    locked_by = NULL,
                    locked_at = NULL,
                    run_after = CASE
                        WHEN ? AND attempts < max_attempts THEN now() + make_interval(secs => LEAST(300, 5 * (1 << LEAST(attempts, 6))))
                        ELSE run_after
                    END,
                    finished_at = CASE
                        WHEN ? AND attempts < max_attempts THEN NULL
                        ELSE now()
                    END,
                    updated_at = now()
                WHERE job_id = ?
                RETURNING *
                """,
                this::mapRow,
                retryable,
                safeCode,
                safeMsg,
                retryable,
                retryable,
                jobId
        ).stream().findFirst();
    }

    private AsyncJobRecord mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new AsyncJobRecord(
                rs.getObject("job_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getString("job_type"),
                rs.getString("status"),
                rs.getString("payload_json"),
                rs.getString("result_json"),
                rs.getString("error_code"),
                rs.getString("error_message"),
                rs.getString("requested_by"),
                rs.getInt("attempts"),
                rs.getInt("max_attempts"),
                rs.getString("locked_by"),
                toInstant(rs.getTimestamp("locked_at")),
                toInstant(rs.getTimestamp("run_after")),
                toInstant(rs.getTimestamp("started_at")),
                toInstant(rs.getTimestamp("finished_at")),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("updated_at"))
        );
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
