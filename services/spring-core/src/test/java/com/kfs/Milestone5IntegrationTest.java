package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.assistant.KnowledgeBaseService.AssistantQueryResponse;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.TesseraClient;
import com.kfs.privacy.TesseraClient.TesseraAnchorRow;
import com.kfs.privacy.TesseraClient.TesseraInclusionProofResponse;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import java.io.IOException;
import java.net.ServerSocket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestClient;

@Tag("integration")
@SpringBootTest
class Milestone5IntegrationTest {

    @Autowired
    private RuleLifecycleService lifecycleService;

    @Autowired
    private RuleCacheService ruleCacheService;

    @Autowired
    private KnowledgeBaseService knowledgeBaseService;

    @Autowired
    private AuditLedgerService auditLedgerService;

    @Autowired
    private AuditLedgerRepository auditLedgerRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    @AfterEach
    void cleanupM5Artifacts() {
        try {
            TenantContext.runAs("GLOBAL", "ADMIN", "itest-admin", () -> {
                jdbcTemplate.update("DELETE FROM rag.knowledge_chunks WHERE rule_id LIKE 'M5_ITEST_%'");
                jdbcTemplate.update("DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'M5_ITEST_%'");
                jdbcTemplate.update("DELETE FROM compliance.rules WHERE rule_id LIKE 'M5_ITEST_%'");
            });
            TenantContext.runAs("M5_TENANT_A", "ADMIN", "itest-admin", () ->
                    jdbcTemplate.update("DELETE FROM rag.knowledge_chunks WHERE tenant_id = 'M5_TENANT_A'"));
            TenantContext.runAs("M5_TENANT_B", "ADMIN", "itest-admin", () ->
                    jdbcTemplate.update("DELETE FROM rag.knowledge_chunks WHERE tenant_id = 'M5_TENANT_B'"));
            ruleCacheService.invalidateAll();
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void testBitemporalRlsEmployeeQa_ExcludesDrafts_TimeTravels_AndIsolatesTenants() {
        String appJson = """
                {
                  "op": "IN_SET",
                  "nodeId": "app-mh",
                  "fieldPath": "target_state",
                  "allowedValues": ["MH"],
                  "negate": false
                }
                """;
        String v1RuleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "cap-18",
                  "leftFieldPath": "stated_apr_pct",
                  "operator": "LTE",
                  "rightLiteral": 18.0
                }
                """;
        String v2RuleJson = """
                {
                  "op": "DECIMAL_CMP",
                  "nodeId": "cap-15",
                  "leftFieldPath": "stated_apr_pct",
                  "operator": "LTE",
                  "rightLiteral": 15.0
                }
                """;

        // 1. Submit unapproved draft containing unique marker token — MUST NOT leak in Employee Q&A
        TenantContext.runAs("GLOBAL", "ADMIN", "itest-admin", () ->
                lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                        "M5_ITEST_DRAFT_ONLY",
                        "Govt of MH",
                        "MH",
                        "STATE_MONEY_LENDING",
                        "Unreleased Future Amendment Draft",
                        "MH_DRAFT_2029",
                        LocalDate.of(2020, 1, 1),
                        null,
                        "ORIGINAL",
                        null,
                        "SECRET_UNRELEASED_DRAFT_CAP_99_PERCENT must not appear before human approval.",
                        appJson,
                        v1RuleJson,
                        "[]",
                        "{}"
                )));

        AssistantQueryResponse draftProbe = TenantContext.runAs("M5_TENANT_A", "ANALYST", "analyst-a", () ->
                knowledgeBaseService.query(
                        "SECRET_UNRELEASED_DRAFT_CAP_99_PERCENT",
                        "M5_TENANT_A",
                        "ANALYST",
                        LocalDate.now(),
                        false,
                        5
                ));
        assertTrue(draftProbe.retrievedChunks().stream()
                .noneMatch(c -> "M5_ITEST_DRAFT_ONLY".equals(c.ruleId())));

        // 2. Activate v1 (18% valid [2020-01-01, )) then supersede with v2 (15% valid [2024-01-01, ))
        TenantContext.runAs("GLOBAL", "ADMIN", "itest-admin", () -> {
            RuleVersionRecord v1Draft = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "M5_ITEST_CAP",
                    "Govt of MH",
                    "MH",
                    "STATE_MONEY_LENDING",
                    "M5 Test Rate Cap v1",
                    "MH_MLA Sec 31 (2020)",
                    LocalDate.of(2020, 1, 1),
                    null,
                    "ORIGINAL",
                    null,
                    "Under the 2020 schedule, maximum simple interest rate is 18 percent per annum.",
                    appJson,
                    v1RuleJson,
                    "[]",
                    "{}"
            ));
            lifecycleService.approveVersion(v1Draft.ruleVersionId(), "officer-m5", "approve v1");
            lifecycleService.activateVersion(v1Draft.ruleVersionId(), "officer-m5", "activate v1");

            RuleVersionRecord v2Draft = lifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "M5_ITEST_CAP",
                    "Govt of MH",
                    "MH",
                    "STATE_MONEY_LENDING",
                    "M5 Test Rate Cap v2",
                    "MH_MLA Sec 31 (2024 Amendment)",
                    LocalDate.of(2024, 1, 1),
                    null,
                    "SUBSTITUTION",
                    v1Draft.ruleVersionId(),
                    "Amended 2024 schedule: maximum simple interest rate lowered to 15 percent per annum.",
                    appJson,
                    v2RuleJson,
                    "[]",
                    "{}"
            ));
            lifecycleService.approveVersion(v2Draft.ruleVersionId(), "officer-m5", "approve v2");
            lifecycleService.activateVersion(v2Draft.ruleVersionId(), "officer-m5", "activate v2");
        });

        // Current query (includeHistory = false) retrieves ONLY ACTIVE v2 (15%), NOT SUPERSEDED v1 (18%)
        AssistantQueryResponse currentRes = TenantContext.runAs("M5_TENANT_A", "ANALYST", "analyst-a", () ->
                knowledgeBaseService.query(
                        "What is the maximum simple interest rate schedule per annum?",
                        "M5_TENANT_A",
                        "ANALYST",
                        LocalDate.of(2025, 6, 1),
                        false,
                        5
                ));
        assertTrue(currentRes.grounded());
        assertTrue(currentRes.answer().contains("15 percent"));
        assertFalse(currentRes.answer().contains("18 percent"));
        assertFalse(currentRes.citations().isEmpty());

        // Bitemporal historical query on 2021-06-01 retrieves SUPERSEDED v1 (18%)
        AssistantQueryResponse histRes = TenantContext.runAs("M5_TENANT_A", "ANALYST", "analyst-a", () ->
                knowledgeBaseService.query(
                        "What was the 2020 simple interest rate schedule per annum?",
                        "M5_TENANT_A",
                        "ANALYST",
                        LocalDate.of(2021, 6, 1),
                        null,
                        5
                ));
        assertTrue(histRes.grounded());
        assertTrue(histRes.includeHistory());
        assertTrue(histRes.answer().contains("18 percent"));
        assertFalse(histRes.answer().contains("15 percent"));

        // 3. FORCE ROW LEVEL SECURITY tenant isolation test
        TenantContext.runAs("M5_TENANT_A", "COMPLIANCE_OFFICER", "officer-a", () ->
                knowledgeBaseService.ingestCompanyPolicy(
                        "M5_TENANT_A",
                        List.of("ALL"),
                        LocalDate.of(2024, 1, 1),
                        null,
                        "Tenant A SLA Turnaround Policy",
                        "M5_ALPHA_SECRET_TURNAROUND grievance redressal within 48 hours."
                ));
        TenantContext.runAs("M5_TENANT_B", "COMPLIANCE_OFFICER", "officer-b", () ->
                knowledgeBaseService.ingestCompanyPolicy(
                        "M5_TENANT_B",
                        List.of("ALL"),
                        LocalDate.of(2024, 1, 1),
                        null,
                        "Tenant B SLA Turnaround Policy",
                        "M5_BETA_CONFIDENTIAL_POLICY grievance redressal within 90 days."
                ));

        AssistantQueryResponse tenantARes = TenantContext.runAs("M5_TENANT_A", "ANALYST", "analyst-a", () ->
                knowledgeBaseService.query(
                        "grievance redressal turnaround policy M5_BETA_CONFIDENTIAL_POLICY",
                        "M5_TENANT_A",
                        "ANALYST",
                        LocalDate.of(2025, 6, 1),
                        false,
                        10
                ));
        assertTrue(tenantARes.retrievedChunks().stream()
                .noneMatch(c -> "M5_TENANT_B".equals(c.tenantId())));
        assertFalse(tenantARes.answer().contains("M5_BETA_CONFIDENTIAL_POLICY"));

        AssistantQueryResponse tenantBRes = TenantContext.runAs("M5_TENANT_B", "ANALYST", "analyst-b", () ->
                knowledgeBaseService.query(
                        "M5_BETA_CONFIDENTIAL_POLICY grievance redressal",
                        "M5_TENANT_B",
                        "ANALYST",
                        LocalDate.of(2025, 6, 1),
                        false,
                        5
                ));
        assertTrue(tenantBRes.grounded());
        assertTrue(tenantBRes.answer().contains("90 days"));
        assertTrue(tenantBRes.retrievedChunks().stream()
                .noneMatch(c -> "M5_TENANT_A".equals(c.tenantId())));
    }

    @Test
    void testLiveTesseraSidecar_CheckpointAndCryptographicInclusionProof() throws Exception {
        Path tesseraDir = Path.of("../tessera-anchor").toAbsolutePath().normalize();
        Path dataDir = Files.createTempDirectory("kfs-tessera-m5-");
        int port;
        try (ServerSocket sock = new ServerSocket(0)) {
            port = sock.getLocalPort();
        }

        String testAuthToken = "m5-itest-tessera-token-" + UUID.randomUUID();
        ProcessBuilder pb = new ProcessBuilder("go", "run", ".");
        pb.directory(tesseraDir.toFile());
        pb.environment().put("TESSERA_PORT", String.valueOf(port));
        pb.environment().put("TESSERA_DATA_DIR", dataDir.toString());
        pb.environment().put("TESSERA_AUTH_TOKEN", testAuthToken);
        pb.redirectErrorStream(true);
        Process proc = pb.start();

        try {
            TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ADMIN", "itest-admin"));
            TesseraClient tesseraClient = new TesseraClient(
                    auditLedgerRepository,
                    jdbcTemplate,
                    RestClient.builder(),
                    "http://127.0.0.1:" + port,
                    true,
                    testAuthToken,
                    3000L,
                    10000L
            );
            waitForTesseraHealthy(tesseraClient);

            String chainId = "M5_TESSERA_" + UUID.randomUUID();
            AuditEventRow e1 = auditLedgerService.appendEvent(
                    chainId, "RULE_ACTIVATED", null, "M5_RULE_1", 1, "CENTRAL",
                    "ACTIVE", List.of(), Map.of(), null, Map.of("step", 1)
            );
            AuditEventRow e2 = auditLedgerService.appendEvent(
                    chainId, "DOCUMENT_AUDIT", "ptok_m5_1", "M5_RULE_1", 1, "MH",
                    "PASS", List.of(), Map.of(), LocalDate.of(2031, 1, 1), Map.of("step", 2)
            );

            List<TesseraAnchorRow> anchors = tesseraClient.anchorChain(chainId);
            assertEquals(2, anchors.size());
            assertTrue(anchors.get(1).treeSize() >= 2);
            assertTrue(anchors.get(0).checkpointText().contains("kfs.audit.log"));

            TesseraInclusionProofResponse p1 = tesseraClient.verifyInclusionProofForEvent(e1.eventId());
            TesseraInclusionProofResponse p2 = tesseraClient.verifyInclusionProofForEvent(e2.eventId());
            assertNotNull(p1);
            assertTrue(p1.verified());
            assertTrue(p2.verified());
            assertEquals(p1.leafIndex(), anchors.get(0).leafIndex());
            assertEquals(p2.leafIndex(), anchors.get(1).leafIndex());
        } finally {
            TenantContext.clear();
            proc.destroy();
            proc.waitFor();
            deleteDirQuietly(dataDir);
        }
    }

    private static void waitForTesseraHealthy(TesseraClient client) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(30).toNanos();
        while (System.nanoTime() < deadline) {
            Map<String, Object> h = client.health();
            if ("ok".equals(h.get("status"))) {
                return;
            }
            Thread.sleep(200);
        }
        throw new IllegalStateException("Tessera sidecar did not become healthy within 30s");
    }

    private static void deleteDirQuietly(Path dir) throws IOException {
        if (!Files.exists(dir)) return;
        try (var walk = Files.walk(dir)) {
            walk.sorted((a, b) -> b.compareTo(a)).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {}
            });
        }
    }
}

