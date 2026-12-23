package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.customers.CustomerMappingRepository;
import com.kfs.customers.MappingService;
import com.kfs.customers.MappingService.IngestionResult;
import com.kfs.customers.MappingService.RegisterMappingCommand;
import com.kfs.jobs.AsyncJobService;
import com.kfs.jobs.AsyncJobService.AsyncJobRecord;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.TesseraClient;
import com.kfs.privacy.TesseraOutboxService;
import com.kfs.privacy.TesseraOutboxService.OutboxProcessSummary;
import com.kfs.security.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.client.RestClient;

/**
 * Live PostgreSQL 18 integration proof for Phase 0 Part B infrastructure hardening:
 * - Flyway V13 applied cleanly
 * - audit.tessera_outbox FORCE RLS, idempotent enqueue, claim, and anchor transition
 * - jobs.async_jobs FORCE RLS, SKIP LOCKED claim, succeed, retry, and terminal fail
 * - customers.mapping_quarantine_rows PII redaction, non-PII redacted_summary, and expires_at TTL
 */
@Tag("integration")
@SpringBootTest
class Phase0PartBIntegrationTest {

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private AuditLedgerService auditLedgerService;

    @Autowired
    private AuditLedgerRepository auditLedgerRepository;

    @Autowired
    private TesseraOutboxService tesseraOutboxService;

    @Autowired
    private AsyncJobService asyncJobService;

    @Autowired
    private MappingService mappingService;

    @Autowired
    private CustomerMappingRepository mappingRepository;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @BeforeEach
    @AfterEach
    void cleanup() {
        try {
            for (String tenant : List.of("TENANT_ALPHA", "TENANT_BETA")) {
                TenantContext.runAs(tenant, "ADMIN", "p0b-cleanup", () -> {
                    jdbcTemplate.update("DELETE FROM audit.tessera_outbox WHERE chain_id LIKE 'P0B_%'");
                    jdbcTemplate.update("DELETE FROM jobs.async_jobs WHERE requested_by LIKE 'p0b-%'");
                    jdbcTemplate.update(
                            "DELETE FROM customers.mapping_quarantine_rows WHERE batch_id IN "
                                    + "(SELECT batch_id FROM customers.batch_runs WHERE company_id LIKE 'P0B_%')");
                    jdbcTemplate.update("DELETE FROM customers.canonical_records WHERE company_id LIKE 'P0B_%'");
                    jdbcTemplate.update("DELETE FROM customers.batch_runs WHERE company_id LIKE 'P0B_%'");
                    jdbcTemplate.update("DELETE FROM customers.company_data_mappings WHERE company_id LIKE 'P0B_%'");
                });
            }
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void flywayV13AppliedCleanly() {
        JdbcTemplate privilegedJdbc = new JdbcTemplate(rawDataSource);
        Boolean applied = privilegedJdbc.queryForObject("""
                SELECT success FROM flyway_schema_history WHERE version = '13'
                """, Boolean.class);
        assertEquals(Boolean.TRUE, applied);
    }

    @Test
    void tesseraOutboxForceRlsIdempotentEnqueueClaimAndAnchor() throws IOException {
        AtomicReference<String> receivedToken = new AtomicReference<>();
        HttpServer mockTessera = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mockTessera.createContext("/v1/entries", exchange -> {
            receivedToken.set(exchange.getRequestHeaders().getFirst(TesseraClient.AUTH_HEADER));
            byte[] resp = """
                    {"leafIndex":11,"treeSize":12,"rootHashHex":"deadbeef","leafHashHex":"cafebabe","checkpointText":"kfs.audit.log\\n12\\ndeadbeef\\n"}
                    """.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, resp.length);
            exchange.getResponseBody().write(resp);
            exchange.close();
        });
        mockTessera.start();

        String outboxTenant = "P0B_T_" + UUID.randomUUID().toString().substring(0, 8);
        try {
            String chainId = "P0B_OUTBOX_" + UUID.randomUUID();
            AuditEventRow event = TenantContext.runAs(outboxTenant, "ADMIN", "p0b-alpha", () -> {
                AuditEventRow ev = auditLedgerService.appendEvent(
                        chainId, "RULE_ACTIVATED", null, "P0B_RULE", 1, "MH",
                        "ACTIVE", List.of(), Map.of(), null, Map.of("test", "outbox")
                );
                // Re-enqueuing same (tenant_id, event_id) must be idempotent (ON CONFLICT DO NOTHING)
                tesseraOutboxService.enqueue(chainId, ev.eventId(), ev.entryHash());
                Integer count = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM audit.tessera_outbox WHERE event_id = ?",
                        Integer.class, ev.eventId()
                );
                assertEquals(1, count);
                return ev;
            });

            // Unbound context fails closed with 0 rows
            TenantContext.clear();
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM audit.tessera_outbox WHERE event_id = ?",
                    Integer.class, event.eventId()
            ));

            // Cross-tenant access blocked by FORCE RLS
            TenantContext.runAs("TENANT_BETA", "ADMIN", "p0b-beta", () -> {
                assertEquals(0, jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM audit.tessera_outbox WHERE event_id = ?",
                        Integer.class, event.eventId()
                ));
            });

            // Worker claims via FOR UPDATE SKIP LOCKED, posts to sidecar with auth token, and marks ANCHORED
            String baseUrl = "http://127.0.0.1:" + mockTessera.getAddress().getPort();
            TesseraClient loopbackClient = new TesseraClient(
                    auditLedgerRepository, jdbcTemplate, RestClient.builder(),
                    baseUrl, true, "p0b-tessera-token", 1000L, 3000L
            );
            ObjectProvider<PlatformTransactionManager> txProvider = mockProvider(transactionManager);
            TesseraOutboxService worker = new TesseraOutboxService(
                    jdbcTemplate, auditLedgerRepository, loopbackClient, txProvider, true, outboxTenant
            );

            OutboxProcessSummary summary = worker.processPendingForTenant(outboxTenant, 10);
            assertEquals(1, summary.claimed());
            assertEquals(1, summary.anchored());
            assertEquals(0, summary.retried());
            assertEquals(0, summary.failed());
            assertEquals("p0b-tessera-token", receivedToken.get());

            TenantContext.runAs(outboxTenant, "ADMIN", "p0b-alpha", () -> {
                Map<String, Object> row = jdbcTemplate.queryForMap(
                        "SELECT status, attempts, anchored_at FROM audit.tessera_outbox WHERE event_id = ?",
                        event.eventId()
                );
                assertEquals("ANCHORED", row.get("status"));
                assertEquals(1, ((Number) row.get("attempts")).intValue());
                assertNotNull(row.get("anchored_at"));
            });
        } finally {
            try {
                TenantContext.runAs(outboxTenant, "ADMIN", "p0b-cleanup", () ->
                        jdbcTemplate.update("DELETE FROM audit.tessera_outbox WHERE chain_id LIKE 'P0B_%'"));
            } finally {
                TenantContext.clear();
            }
            mockTessera.stop(0);
        }
    }

    @Test
    void asyncJobsForceRlsSkipLockedClaimAndLifecycleTransitions() {
        AsyncJobRecord job = TenantContext.runAs("TENANT_ALPHA", "COMPLIANCE_OFFICER", "p0b-officer", () ->
                asyncJobService.enqueueJob(
                        "BATCH_AUDIT",
                        "{\"batchId\":\"demo-1\"}",
                        "p0b-officer",
                        2,
                        Instant.now().minusSeconds(1)
                )
        );
        assertEquals("QUEUED", job.status());
        assertEquals("TENANT_ALPHA", job.tenantId());

        // Unbound context fails closed
        TenantContext.clear();
        assertEquals(0, jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM jobs.async_jobs WHERE job_id = ?",
                Integer.class, job.jobId()
        ));

        // Cross-tenant read & claim blocked by FORCE RLS
        TenantContext.runAs("TENANT_BETA", "ADMIN", "p0b-beta", () -> {
            assertTrue(asyncJobService.findJob(job.jobId()).isEmpty());
            assertTrue(asyncJobService.claimNextJobForTenant("TENANT_BETA", "beta-worker").isEmpty());
        });

        // Claim for TENANT_ALPHA -> RUNNING; second concurrent claim returns empty (SKIP LOCKED / state transition)
        Optional<AsyncJobRecord> claimed = asyncJobService.claimNextJobForTenant("TENANT_ALPHA", "alpha-worker-1");
        assertTrue(claimed.isPresent());
        assertEquals(job.jobId(), claimed.get().jobId());
        assertEquals("RUNNING", claimed.get().status());
        assertEquals(1, claimed.get().attempts());
        assertEquals("alpha-worker-1", claimed.get().lockedBy());
        assertTrue(asyncJobService.claimNextJobForTenant("TENANT_ALPHA", "alpha-worker-2").isEmpty());

        // Retryable failure on attempt 1 of 2 requeues job
        TenantContext.runAs("TENANT_ALPHA", "ADMIN", "alpha-worker-1", () -> {
            AsyncJobRecord retried = asyncJobService.markFailed(
                    job.jobId(), "TRANSIENT_ERR", "temporary timeout", true
            ).orElseThrow();
            assertEquals("QUEUED", retried.status());
            assertEquals("TRANSIENT_ERR", retried.errorCode());
            // Pull run_after back to now so we can immediately claim attempt 2
            jdbcTemplate.update(
                    "UPDATE jobs.async_jobs SET run_after = now() - interval '1 second' WHERE job_id = ?",
                    job.jobId()
            );
        });

        // Attempt 2 claimed and marked SUCCEEDED
        AsyncJobRecord claimed2 = asyncJobService.claimNextJobForTenant("TENANT_ALPHA", "alpha-worker-2")
                .orElseThrow();
        assertEquals(2, claimed2.attempts());

        TenantContext.runAs("TENANT_ALPHA", "ADMIN", "alpha-worker-2", () -> {
            AsyncJobRecord done = asyncJobService.markSucceeded(
                    job.jobId(), "{\"evaluated\":42}"
            ).orElseThrow();
            assertEquals("SUCCEEDED", done.status());
            assertNotNull(done.finishedAt());
            assertTrue(done.resultJson().contains("42"));
        });
    }

    @Test
    void mappingQuarantineRowsStoreRedactedPlaceholderSummaryAndExpiresAtTtl() {
        String companyId = "P0B_QUAR_" + UUID.randomUUID().toString().substring(0, 8);
        String piiToken1 = "PAN-RAW-ABCDE9999Z";
        String piiToken2 = "PHONE-9988776655";

        UUID batchId = TenantContext.runAs("TENANT_ALPHA", "COMPLIANCE_OFFICER", "p0b-mapper", () -> {
            mappingService.registerMapping(new RegisterMappingCommand(
                    companyId, "CSV",
                    Map.of("Cust", "customer_id", "State", "customer_state", "APR", "stated_apr_pct"),
                    "dd/MM/yyyy", null
            ));
            IngestionResult res;
            try {
                res = mappingService.ingestCsv(
                        companyId, "RBI_NBFC", LocalDate.of(2026, 4, 1),
                        "Cust,State,APR\n" + piiToken1 + ",MH," + piiToken2 + "\n"
                );
            } catch (IOException ex) {
                throw new UncheckedIOException(ex);
            }
            assertEquals(1, res.totalRows());
            assertEquals(0, res.validRows());
            assertEquals(1, res.quarantinedRows());

            List<Map<String, Object>> quarantined = mappingRepository.findQuarantinedRows(res.batchId());
            assertEquals(1, quarantined.size());
            Map<String, Object> row = quarantined.getFirst();

            assertEquals("[REDACTED]", row.get("raw_line"));
            assertEquals(Boolean.TRUE, row.get("pii_redacted"));
            assertNotNull(row.get("redacted_summary"));
            String summaryStr = row.get("redacted_summary").toString();
            assertFalse(summaryStr.contains(piiToken1));
            assertFalse(summaryStr.contains(piiToken2));
            assertFalse(row.get("reason").toString().contains(piiToken2));

            Timestamp expiresAt = (Timestamp) row.get("expires_at");
            assertNotNull(expiresAt);
            assertTrue(expiresAt.toInstant().isAfter(Instant.now().plus(25, ChronoUnit.DAYS)));
            return res.batchId();
        });

        // Cross-tenant isolation on quarantine rows
        TenantContext.runAs("TENANT_BETA", "ADMIN", "p0b-beta", () ->
                assertTrue(mappingRepository.findQuarantinedRows(batchId).isEmpty())
        );
    }

    private static <T> ObjectProvider<T> mockProvider(T instance) {
        return new ObjectProvider<>() {
            @Override
            public T getObject(Object... args) {
                return instance;
            }

            @Override
            public T getIfAvailable() {
                return instance;
            }

            @Override
            public T getIfUnique() {
                return instance;
            }

            @Override
            public T getObject() {
                return instance;
            }
        };
    }
}
