package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateRequest;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import com.kfs.webhooks.WebhookHttpTransport;
import com.kfs.webhooks.WebhookOutboxWorker;
import com.kfs.webhooks.WebhookRepository;
import com.kfs.webhooks.WebhookSecretVault;
import com.kfs.webhooks.WebhookService;
import com.kfs.webhooks.WebhookService.CreateSubscriptionCommand;
import com.kfs.webhooks.WebhookService.DeliveryDto;
import com.kfs.webhooks.WebhookService.SubscriptionWithSecretDto;
import com.kfs.webhooks.WebhookSignatureUtil;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

@Tag("integration")
@SpringBootTest
class Phase1eWebhooksIntegrationTest {

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private WebhookService webhookService;

    @Autowired
    private WebhookRepository webhookRepository;

    @Autowired
    private WebhookSecretVault secretVault;

    @Autowired
    private DecisionGateService decisionGateService;

    @Autowired
    private RuleLifecycleService ruleLifecycleService;

    @Autowired
    private PlatformTransactionManager txManager;

    private String runTag;
    private String tenantAlpha;
    private String tenantBeta;
    private String ruleId;

    @BeforeEach
    void setup() {
        runTag = UUID.randomUUID().toString().substring(0, 8);
        tenantAlpha = "P1E_ALPHA_" + runTag;
        tenantBeta = "P1E_BETA_" + runTag;
        ruleId = "P1E_ITEST_" + runTag;
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        for (String t : List.of(tenantAlpha, tenantBeta)) {
            privileged.update("DELETE FROM webhooks.deliveries WHERE tenant_id = ?", t);
            privileged.update("DELETE FROM webhooks.subscriptions WHERE tenant_id = ?", t);
            privileged.update("DELETE FROM compliance.decision_idempotency WHERE tenant_id = ?", t);
            privileged.update("DELETE FROM compliance.rule_versions WHERE rule_id = ? AND tenant_id = ?", ruleId, t);
            privileged.update("DELETE FROM audit.tessera_outbox WHERE tenant_id = ?", t);
        }
        privileged.update("DELETE FROM compliance.rules WHERE rule_id = ?", ruleId);
    }

    @Test
    void v18SchemaRlsAndHttpsConstraintEnforced() {
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        Boolean applied = privileged.queryForObject(
                "SELECT success FROM flyway_schema_history WHERE version = '18'", Boolean.class);
        assertEquals(Boolean.TRUE, applied);

        Map<String, Object> role = privileged.queryForMap(
                "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'kfs_app_user'");
        assertEquals(Boolean.FALSE, role.get("rolsuper"));
        assertEquals(Boolean.FALSE, role.get("rolbypassrls"));

        // Fail-closed: no TenantContext -> 0 rows
        TenantContext.clear();
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM webhooks.subscriptions", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM webhooks.deliveries", Integer.class));

        // DB constraint rejects http:// target_url
        assertThrows(Exception.class, () -> privileged.update("""
                INSERT INTO webhooks.subscriptions (
                    tenant_id, name, target_url, event_types,
                    secret_ciphertext, secret_iv, secret_kek_version, secret_prefix, created_by
                ) VALUES (?, 'bad', 'http://evil.example.com', ARRAY['decision.blocked'],
                          decode('01','hex'), decode('000000000000000000000000','hex'), 'v1', 'whsec_bad', 'tester')
                """, tenantAlpha));
    }

    @Test
    void endToEndDecisionBlockedEnqueuesSignsRetriesDeadLettersAndReplays() {
        String entityType = "P1E_ENTITY_" + runTag;
        // 1. Seed isolated active rule + webhook subscription in TENANT_ALPHA
        SubscriptionWithSecretDto createdSub = TenantContext.runAs(tenantAlpha, "ADMIN", "author-1", () -> {
            RuleVersionRecord draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    ruleId,
                    "RBI",
                    "IN",
                    "LENDING",
                    "P1e Test Min APR",
                    "RBI-P1E-01",
                    LocalDate.of(2025, 1, 1),
                    null,
                    "ORIGINAL",
                    null,
                    "Test APR ceiling rule",
                    "{\"op\":\"IN_SET\",\"nodeId\":\"app\",\"fieldPath\":\"company_type\",\"allowedValues\":[\"" + entityType + "\"],\"negate\":false}",
                    "{\"op\":\"DECIMAL_CMP\",\"nodeId\":\"cmp\",\"leftFieldPath\":\"stated_apr_pct\",\"operator\":\"LTE\",\"rightLiteral\":20,\"rightFieldPath\":null,\"tolerance\":0}",
                    "[]",
                    "{}"
            ), "author-1");
            return webhookService.createSubscription(new CreateSubscriptionCommand(
                    "LOS Alert Hook",
                    "https://hooks.example.com/kfs-decisions",
                    List.of("decision.blocked")
            ));
        });
        assertTrue(createdSub.signingSecret().startsWith("whsec_"));

        TenantContext.runAs(tenantAlpha, "APPROVER", "approver-1", () -> {
            UUID vId = jdbcTemplate.queryForObject(
                    "SELECT rule_version_id FROM compliance.rule_versions WHERE rule_id = ?", UUID.class, ruleId);
            ruleLifecycleService.approveVersion(vId, "approver-1", "Approved for p1e test");
            ruleLifecycleService.activateVersion(vId, "approver-1", "Activated for p1e test");
        });

        // 2. Evaluate FAILing decision -> auto-enqueues zero-PII decision.blocked delivery
        DecisionEvaluateResponse resp = TenantContext.runAs(tenantAlpha, "ANALYST", "analyst-1", () ->
                decisionGateService.evaluate("p1e-key-" + runTag, new DecisionEvaluateRequest(
                        "COMP-1", entityType, List.of("MH"), "MH", LocalDate.of(2026, 6, 1),
                        "IN", "IN-MH", "RBI", "NBFC_ML", "INR", null,
                        true, "tok_p1e_1", "p1e-chain-" + runTag,
                        Map.of("stated_apr_pct", 28.5, "borrower_pan", "ABCDE1234F")
                )));
        assertEquals("FAIL", resp.overallVerdict());

        List<DeliveryDto> queued = TenantContext.runAs(tenantAlpha, "VIEWER", "viewer-1", () ->
                webhookService.listDeliveries("PENDING", createdSub.subscription().subscriptionId(), 10, 0));
        assertEquals(1, queued.size());
        String payload = queued.getFirst().payloadJcsJson();
        assertFalse(payload.contains("ABCDE1234F"), "Webhook payload must never leak raw PII");
        assertTrue(payload.contains("decision.blocked"));

        // 3. Cross-tenant isolation: TENANT_BETA sees 0 subscriptions & 0 deliveries
        TenantContext.runAs(tenantBeta, "ADMIN", "beta-admin", () -> {
            assertEquals(0, webhookService.listSubscriptions(true, 10, 0).size());
            assertEquals(0, webhookService.listDeliveries(null, null, 10, 0).size());
        });

        // 4. First dispatch attempt returns 503 -> RETRY_SCHEDULED; non-retryable 302 -> DEAD_LETTERED; replay -> DELIVERED with valid HMAC
        AtomicInteger callMode = new AtomicInteger(503);
        AtomicReference<String> capturedSig = new AtomicReference<>();
        AtomicReference<String> capturedTs = new AtomicReference<>();
        AtomicReference<byte[]> capturedBody = new AtomicReference<>();

        WebhookHttpTransport stubTransport = (url, headers, body) -> {
            int status = callMode.get();
            capturedSig.set(headers.get(WebhookSignatureUtil.SIGNATURE_HEADER));
            capturedTs.set(headers.get(WebhookSignatureUtil.TIMESTAMP_HEADER));
            capturedBody.set(body);
            if (status == 200) {
                return new WebhookHttpTransport.DeliveryAttemptResult(true, 200, false, null);
            }
            if (status == 302) {
                return new WebhookHttpTransport.DeliveryAttemptResult(false, 302, true, "REDIRECT_BLOCKED_HTTP_302");
            }
            return new WebhookHttpTransport.DeliveryAttemptResult(false, status, false, "HTTP_" + status);
        };

        Instant baseNow = Instant.now().plusSeconds(1);
        WebhookOutboxWorker worker = new WebhookOutboxWorker(
                webhookRepository, secretVault, stubTransport, txManager, false, "", 300,
                Clock.fixed(baseNow, ZoneOffset.UTC)
        );
        WebhookOutboxWorker.DispatchSummary retrySummary = worker.processPendingForTenant(tenantAlpha, 10);
        assertEquals(1, retrySummary.retried());

        UUID deliveryId = queued.getFirst().deliveryId();
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        privileged.update("UPDATE webhooks.deliveries SET next_attempt_at = ? WHERE delivery_id = ?",
                java.sql.Timestamp.from(baseNow), deliveryId);

        callMode.set(302);
        WebhookOutboxWorker.DispatchSummary dlqSummary = worker.processPendingForTenant(tenantAlpha, 10);
        assertEquals(1, dlqSummary.deadLettered());

        List<DeliveryDto> dlqList = TenantContext.runAs(tenantAlpha, "AUDITOR", "aud-1", () ->
                webhookService.listDeliveries("DEAD_LETTERED", null, 10, 0));
        assertEquals(1, dlqList.size());

        // Replay DLQ -> PENDING -> deliver 200 OK & verify HMAC-SHA256
        DeliveryDto replayed = TenantContext.runAs(tenantAlpha, "APPROVER", "approver-1", () ->
                webhookService.replayDeadLetter(deliveryId));
        assertEquals("PENDING", replayed.status());
        assertEquals(0, replayed.attempts());

        callMode.set(200);
        WebhookOutboxWorker.DispatchSummary okSummary = worker.processPendingForTenant(tenantAlpha, 10);
        assertEquals(1, okSummary.delivered());
        assertNotNull(capturedSig.get());
        assertTrue(WebhookSignatureUtil.verify(
                createdSub.signingSecret(),
                capturedBody.get(),
                capturedSig.get(),
                Long.parseLong(capturedTs.get()),
                300
        ));
    }
}
