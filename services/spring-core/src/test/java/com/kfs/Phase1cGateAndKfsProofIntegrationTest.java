package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.decisions.DecisionGateRepository;
import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateRequest;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import com.kfs.decisions.IdempotencyConflictException;
import com.kfs.engine.ast.Verdict;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.KfsProofBundleService;
import com.kfs.privacy.KfsProofBundleService.KfsProofBundle;
import com.kfs.privacy.TesseraClient;
import com.kfs.privacy.TesseraClient.TesseraAnchorRow;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import java.io.IOException;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Live PostgreSQL 18 + live Go tessera-anchor + compiled Go kfs-verify end-to-end integration test
 * for Phase 1 Part C (GAP-17 core: pre-disbursal decision gate, V16 FORCE RLS idempotency,
 * zero-PII audit ledger, and offline-verifiable kfsproof.v1 attestation bundles).
 */
@Tag("integration")
@SpringBootTest
class Phase1cGateAndKfsProofIntegrationTest {

    private static final String TENANT_ALPHA = "TENANT_ALPHA";
    private static final String TENANT_BETA = "TENANT_BETA";
    private static final String SHARED_IDEMPOTENCY_KEY = "idem-shared-123";

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private DecisionGateService decisionGateService;

    @Autowired
    private DecisionGateRepository decisionGateRepository;

    @Autowired
    private RuleLifecycleService ruleLifecycleService;

    @Autowired
    private RuleCacheService ruleCacheService;

    @Autowired
    private AuditLedgerRepository auditLedgerRepository;

    @Autowired
    private AuditLedgerService auditLedgerService;

    @Autowired
    private ObjectMapper objectMapper;

    private String runTag;
    private String rulePrefix;
    private String chainPrefix;

    @BeforeEach
    void setUp() {
        runTag = UUID.randomUUID().toString().substring(0, 8);
        rulePrefix = "P1C_ITEST_" + runTag + "_";
        chainPrefix = "P1C_CHAIN_" + runTag + "_";
        cleanupDbArtifacts();
    }

    @AfterEach
    void tearDown() {
        try {
            cleanupDbArtifacts();
        } finally {
            TenantContext.clear();
        }
    }

    private void cleanupDbArtifacts() {
        TenantContext.clear();
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        for (String tenant : List.of(TENANT_ALPHA, TENANT_BETA)) {
            privileged.update(
                    "DELETE FROM compliance.decision_idempotency WHERE tenant_id = ? AND (idempotency_key = ? OR idempotency_key LIKE ?)",
                    tenant, SHARED_IDEMPOTENCY_KEY, "p1c-" + runTag + "-%");
            privileged.update(
                    "DELETE FROM rag.knowledge_chunks WHERE tenant_id = ? AND rule_id LIKE ?",
                    tenant, "P1C_ITEST_" + runTag + "_%");
            privileged.update(
                    "DELETE FROM compliance.rule_versions WHERE tenant_id = ? AND rule_id LIKE ?",
                    tenant, "P1C_ITEST_" + runTag + "_%");
            privileged.update(
                    "DELETE FROM compliance.rules WHERE tenant_id = ? AND rule_id LIKE ?",
                    tenant, "P1C_ITEST_" + runTag + "_%");
            privileged.update(
                    "DELETE FROM audit.tessera_outbox WHERE tenant_id = ? AND chain_id LIKE ?",
                    tenant, chainPrefix + "%");
        }
        ruleCacheService.invalidateAll();
    }

    @Test
    void flywayV16AppliedCleanlyAndRlsIsolatesDecisionIdempotency() {
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);

        // 1. Flyway V16 applied cleanly on PG18 and runtime role remains NOSUPERUSER / NOBYPASSRLS
        Boolean v16Applied = privileged.queryForObject(
                "SELECT success FROM flyway_schema_history WHERE version = '16'", Boolean.class);
        assertEquals(Boolean.TRUE, v16Applied);

        Map<String, Object> role = privileged.queryForMap(
                "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'kfs_app_user'");
        assertEquals(Boolean.FALSE, role.get("rolsuper"));
        assertEquals(Boolean.FALSE, role.get("rolbypassrls"));

        Boolean hasUpdateGrant = privileged.queryForObject(
                "SELECT has_table_privilege('kfs_app_user', 'compliance.decision_idempotency', 'UPDATE')",
                Boolean.class);
        assertEquals(Boolean.FALSE, hasUpdateGrant,
                "compliance.decision_idempotency must remain immutable (no UPDATE grant for kfs_app_user)");

        // 2. Empty app.tenant_id under kfs_app_user sees 0 rows (fail-closed FORCE RLS)
        TenantContext.clear();
        assertEquals("kfs_app_user", jdbcTemplate.queryForObject("SELECT current_user", String.class));
        assertEquals(0, jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM compliance.decision_idempotency", Integer.class));

        // 3. Activate a 6D-scoped rule under TENANT_ALPHA requiring annual_income_inr & stated_apr_pct <= 24
        String ruleId = rulePrefix + "6D_HOLD";
        String appAstJson = """
                {
                  "op": "ALL_OF",
                  "nodeId": "app-6d",
                  "children": [
                    {"op": "IN_SET", "nodeId": "c", "fieldPath": "country_code", "allowedValues": ["IN"], "negate": false},
                    {"op": "IN_SET", "nodeId": "s", "fieldPath": "subdivision_code", "allowedValues": ["MH"], "negate": false},
                    {"op": "IN_SET", "nodeId": "r", "fieldPath": "regulator_code", "allowedValues": ["RBI"], "negate": false},
                    {"op": "IN_SET", "nodeId": "e", "fieldPath": "entity_tier", "allowedValues": ["NBFC_ML"], "negate": false},
                    {"op": "IN_SET", "nodeId": "cur", "fieldPath": "currency_code", "allowedValues": ["INR"], "negate": false},
                    {"op": "IN_SET", "nodeId": "sp", "fieldPath": "sponsor_org_id", "allowedValues": ["SPONSOR_P1C"], "negate": false}
                  ]
                }
                """;
        String ruleAstJson = """
                {
                  "op": "ALL_OF",
                  "nodeId": "rule-6d",
                  "children": [
                    {"op": "PRESENT", "nodeId": "inc", "fieldPath": "annual_income_inr"},
                    {"op": "DECIMAL_CMP", "nodeId": "apr", "leftFieldPath": "stated_apr_pct", "operator": "LTE", "rightLiteral": 24.0}
                  ]
                }
                """;

        TenantContext.runAs(TENANT_ALPHA, "COMPLIANCE_OFFICER", "maker-alpha-" + runTag, () -> {
            RuleVersionRecord draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    ruleId,
                    "RBI",
                    "IN-MH",
                    "P1C_TEST",
                    "Phase 1C 6D Pre-Disbursal Gate Rule",
                    "RBI_DL_2025_P1C",
                    LocalDate.of(2025, 1, 1),
                    null,
                    "ORIGINAL",
                    null,
                    "Requires annual_income_inr and stated_apr_pct <= 24% for matching 6D scope.",
                    appAstJson,
                    ruleAstJson,
                    "[]",
                    "{}"
            ));
            TenantContext.runAs(TENANT_ALPHA, "ADMIN", "checker-alpha-" + runTag, () -> {
                ruleLifecycleService.approveVersion(draft.ruleVersionId(), "checker-alpha-" + runTag, "approve 6d");
                ruleLifecycleService.activateVersion(draft.ruleVersionId(), "checker-alpha-" + runTag, "activate 6d");
            });
        });

        String alphaChainId = chainPrefix + "ALPHA_IDEM";
        String betaChainId = chainPrefix + "BETA_IDEM";
        String piiSentinel = "PAN_SECRET_9999X";
        String alphaOnlyKey = "p1c-" + runTag + "-alpha-only";
        LocalDate asOf = LocalDate.of(2026, 6, 15);

        // 4. TENANT_ALPHA evaluates with distinctive PII sentinel inside facts -> PASS & zero raw PII in audit ledger
        DecisionEvaluateRequest alphaPassReq = new DecisionEvaluateRequest(
                "CO_ALPHA",
                "NBFC",
                List.of("MH"),
                "MH",
                asOf,
                "IN",
                "MH",
                "RBI",
                "NBFC_ML",
                "INR",
                "SPONSOR_P1C",
                true,
                "ptok_alpha_001",
                alphaChainId,
                Map.of(
                        "annual_income_inr", 850000,
                        "stated_apr_pct", 18.5,
                        "raw_pan_number", piiSentinel
                )
        );

        DecisionEvaluateResponse alphaFirst = TenantContext.runAs(
                TENANT_ALPHA, "ANALYST", "analyst-alpha",
                () -> decisionGateService.evaluate(SHARED_IDEMPOTENCY_KEY, alphaPassReq));

        assertFalse(alphaFirst.replayed());
        assertNotNull(alphaFirst.decisionId());
        assertNotNull(alphaFirst.auditEventId());
        assertEquals(alphaChainId, alphaFirst.chainId());
        RuleEvaluationResult alpha6dResult = alphaFirst.results().stream()
                .filter(r -> ruleId.equals(r.ruleId()))
                .findFirst()
                .orElseThrow();
        assertTrue(alpha6dResult.applicability().applicable(), "6D EvaluationContext must match applicability AST");
        assertEquals(Verdict.PASS, alpha6dResult.trace().verdict());

        // Assert zero raw PII sentinel anywhere in audit.audit_events for alphaChainId
        TenantContext.runAs(TENANT_ALPHA, "AUDITOR", "auditor-alpha", () -> {
            List<Map<String, Object>> auditRows = jdbcTemplate.queryForList("""
                    SELECT canonical_jcs_json, missing_fields_jsonb::text AS missing_fields,
                           field_hmacs_jsonb::text AS field_hmacs
                    FROM audit.audit_events
                    WHERE chain_id = ?
                    """, alphaChainId);
            assertEquals(1, auditRows.size());
            String canonicalJson = String.valueOf(auditRows.getFirst().get("canonical_jcs_json"));
            String missingJson = String.valueOf(auditRows.getFirst().get("missing_fields"));
            String hmacsJson = String.valueOf(auditRows.getFirst().get("field_hmacs"));
            assertFalse(canonicalJson.contains(piiSentinel), "PII sentinel leaked into canonical_jcs_json");
            assertFalse(canonicalJson.contains("raw_pan_number"), "Raw fact key leaked into canonical_jcs_json");
            assertFalse(missingJson.contains(piiSentinel), "PII sentinel leaked into missing_fields_jsonb");
            assertFalse(hmacsJson.contains(piiSentinel), "PII sentinel leaked into field_hmacs_jsonb");
        });

        // 5. Replay same request + same Idempotency-Key under TENANT_ALPHA -> replayed=true, no duplicate audit row
        DecisionEvaluateResponse alphaReplay = TenantContext.runAs(
                TENANT_ALPHA, "ANALYST", "analyst-alpha",
                () -> decisionGateService.evaluate(SHARED_IDEMPOTENCY_KEY, alphaPassReq));

        assertTrue(alphaReplay.replayed());
        assertEquals(alphaFirst.decisionId(), alphaReplay.decisionId());
        assertEquals(alphaFirst.auditEventId(), alphaReplay.auditEventId());
        assertEquals(alphaFirst.overallVerdict(), alphaReplay.overallVerdict());

        Integer alphaEventCount = TenantContext.runAs(TENANT_ALPHA, "AUDITOR", "auditor-alpha",
                () -> jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM audit.audit_events WHERE chain_id = ?",
                        Integer.class, alphaChainId));
        assertEquals(1, alphaEventCount, "Idempotent replay must not append duplicate audit rows");

        // 6. Replay same Idempotency-Key with DIFFERENT facts payload under TENANT_ALPHA -> IdempotencyConflictException (409)
        DecisionEvaluateRequest alphaTamperedFactsReq = new DecisionEvaluateRequest(
                "CO_ALPHA",
                "NBFC",
                List.of("MH"),
                "MH",
                asOf,
                "IN",
                "MH",
                "RBI",
                "NBFC_ML",
                "INR",
                "SPONSOR_P1C",
                true,
                "ptok_alpha_001",
                alphaChainId,
                Map.of(
                        "annual_income_inr", 850000,
                        "stated_apr_pct", 29.0,
                        "raw_pan_number", piiSentinel
                )
        );
        assertThrows(IdempotencyConflictException.class, () -> TenantContext.runAs(
                TENANT_ALPHA, "ANALYST", "analyst-alpha",
                () -> decisionGateService.evaluate(SHARED_IDEMPOTENCY_KEY, alphaTamperedFactsReq)));

        // 7. TENANT_BETA uses the EXACT SAME Idempotency-Key independently & sees 0 TENANT_ALPHA rows
        DecisionEvaluateRequest betaReq = new DecisionEvaluateRequest(
                "CO_BETA",
                "NBFC",
                List.of("KA"),
                "KA",
                asOf,
                "IN",
                "KA",
                "RBI",
                "NBFC_BL",
                "INR",
                "SPONSOR_BETA",
                false,
                "ptok_beta_001",
                betaChainId,
                Map.of("stated_apr_pct", 16.0)
        );
        DecisionEvaluateResponse betaFirst = TenantContext.runAs(
                TENANT_BETA, "ANALYST", "analyst-beta",
                () -> decisionGateService.evaluate(SHARED_IDEMPOTENCY_KEY, betaReq));

        assertFalse(betaFirst.replayed());
        assertNotEquals(alphaFirst.decisionId(), betaFirst.decisionId());
        assertNotEquals(alphaFirst.auditEventId(), betaFirst.auditEventId());

        Integer betaVisibleAlphaRows = TenantContext.runAs(TENANT_BETA, "VIEWER", "viewer-beta",
                () -> jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM compliance.decision_idempotency WHERE decision_id = ?",
                        Integer.class, alphaFirst.decisionId()));
        assertEquals(0, betaVisibleAlphaRows, "FORCE RLS must isolate TENANT_ALPHA idempotency rows from TENANT_BETA");

        // 8. 6D rule with missing fact rolls INDETERMINATE up to HOLD_FOR_REVIEW when holdOnIndeterminate=true
        DecisionEvaluateRequest alphaHoldReq = new DecisionEvaluateRequest(
                "CO_ALPHA",
                "NBFC",
                List.of("MH"),
                "MH",
                asOf,
                "IN",
                "MH",
                "RBI",
                "NBFC_ML",
                "INR",
                "SPONSOR_P1C",
                true,
                "ptok_alpha_002",
                alphaChainId,
                Map.of("stated_apr_pct", 18.0) // annual_income_inr intentionally omitted -> INDETERMINATE
        );
        DecisionEvaluateResponse alphaHold = TenantContext.runAs(
                TENANT_ALPHA, "ANALYST", "analyst-alpha",
                () -> decisionGateService.evaluate(alphaOnlyKey, alphaHoldReq));

        assertFalse(alphaHold.replayed());
        RuleEvaluationResult hold6dResult = alphaHold.results().stream()
                .filter(r -> ruleId.equals(r.ruleId()))
                .findFirst()
                .orElseThrow();
        assertEquals(Verdict.INDETERMINATE, hold6dResult.trace().verdict());
        assertTrue(hold6dResult.trace().missingFields().contains("annual_income_inr"));
        assertEquals("HOLD_FOR_REVIEW", alphaHold.overallVerdict());

        // 9. GET lookup (findStoredDecision & repository findByIdempotencyKey) is strictly tenant-scoped
        TenantContext.runAs(TENANT_ALPHA, "VIEWER", "viewer-alpha", () -> {
            Optional<DecisionEvaluateResponse> foundShared = decisionGateService.findStoredDecision(SHARED_IDEMPOTENCY_KEY);
            assertTrue(foundShared.isPresent());
            assertEquals(alphaFirst.decisionId(), foundShared.get().decisionId());
            assertTrue(decisionGateRepository.findByIdempotencyKey(alphaOnlyKey).isPresent());
        });

        TenantContext.runAs(TENANT_BETA, "VIEWER", "viewer-beta", () -> {
            Optional<DecisionEvaluateResponse> foundShared = decisionGateService.findStoredDecision(SHARED_IDEMPOTENCY_KEY);
            assertTrue(foundShared.isPresent());
            assertEquals(betaFirst.decisionId(), foundShared.get().decisionId());
            assertTrue(decisionGateService.findStoredDecision(alphaOnlyKey).isEmpty(),
                    "TENANT_BETA must not see TENANT_ALPHA-only idempotency key");
            assertTrue(decisionGateRepository.findByIdempotencyKey(alphaOnlyKey).isEmpty(),
                    "Repository findByIdempotencyKey must remain RLS-scoped");
        });
    }

    @Test
    void liveTesseraBundleExportVerifiesOfflineWithKfsVerifyCli() throws Exception {
        Path tesseraDir = Path.of("../tessera-anchor").toAbsolutePath().normalize();
        Path tempDir = Files.createTempDirectory("kfs-p1c-e2e-");
        Path dataDir = tempDir.resolve("tessera-data");
        Files.createDirectories(dataDir);
        Path kfsVerifyBin = tempDir.resolve("kfs-verify");
        Path tesseraBin = tempDir.resolve("tessera-anchor");

        Process proc = null;
        try {
            // 1. Compile real Go kfs-verify and tessera-anchor binaries into tempDir
            runBuildCommand(tesseraDir, List.of("go", "build", "-o", kfsVerifyBin.toString(), "./cmd/kfs-verify"));
            runBuildCommand(tesseraDir, List.of("go", "build", "-o", tesseraBin.toString(), "."));
            assertTrue(Files.isExecutable(kfsVerifyBin));
            assertTrue(Files.isExecutable(tesseraBin));

            int port;
            try (ServerSocket sock = new ServerSocket(0)) {
                port = sock.getLocalPort();
            }
            String testAuthToken = "p1c-e2e-token-" + UUID.randomUUID();

            ProcessBuilder pb = new ProcessBuilder(tesseraBin.toString());
            pb.directory(tesseraDir.toFile());
            pb.environment().put("TESSERA_PORT", String.valueOf(port));
            pb.environment().put("TESSERA_DATA_DIR", dataDir.toString());
            pb.environment().put("TESSERA_AUTH_TOKEN", testAuthToken);
            pb.redirectErrorStream(true);
            proc = pb.start();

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

            KfsProofBundleService bundleService = new KfsProofBundleService(
                    auditLedgerRepository,
                    auditLedgerService,
                    tesseraClient
            );

            // 2. Evaluate 2 real pre-disbursal decisions under TENANT_ALPHA on a unique chainId,
            //    with an interleaved TENANT_BETA decision in between so TENANT_ALPHA's global seq has a real gap!
            String chainId = chainPrefix + "BUNDLE";
            String betaChainId = chainPrefix + "BETA_INTERLEAVE";
            String key1 = "p1c-" + runTag + "-bundle-1";
            String keyBeta = "p1c-" + runTag + "-beta-interleave";
            String key2 = "p1c-" + runTag + "-bundle-2";
            LocalDate asOf = LocalDate.of(2026, 6, 15);

            DecisionEvaluateRequest req1 = new DecisionEvaluateRequest(
                    "CO_ALPHA", "NBFC", List.of("MH"), "MH", asOf,
                    "IN", "MH", "RBI", "NBFC_ML", "INR", "SPONSOR_P1C",
                    true, "ptok_bundle_1", chainId, Map.of("stated_apr_pct", 17.5)
            );
            DecisionEvaluateRequest betaInterleaveReq = new DecisionEvaluateRequest(
                    "CO_BETA", "NBFC", List.of("KA"), "KA", asOf,
                    "IN", "KA", "RBI", "NBFC_BL", "INR", "SPONSOR_BETA",
                    false, "ptok_beta_interleave", betaChainId, Map.of("stated_apr_pct", 16.0)
            );
            DecisionEvaluateRequest req2 = new DecisionEvaluateRequest(
                    "CO_ALPHA", "NBFC", List.of("MH"), "MH", asOf,
                    "IN", "MH", "RBI", "NBFC_ML", "INR", "SPONSOR_P1C",
                    false, "ptok_bundle_2", chainId, Map.of("stated_apr_pct", 19.25)
            );

            DecisionEvaluateResponse d1 = TenantContext.runAs(TENANT_ALPHA, "ADMIN", "p1c-bundle-alpha",
                    () -> decisionGateService.evaluate(key1, req1));
            DecisionEvaluateResponse dBeta = TenantContext.runAs(TENANT_BETA, "ADMIN", "p1c-bundle-beta",
                    () -> decisionGateService.evaluate(keyBeta, betaInterleaveReq));
            assertNotNull(dBeta.auditEventId());

            KfsProofBundle bundle = TenantContext.runAs(TENANT_ALPHA, "ADMIN", "p1c-bundle-alpha", () -> {
                DecisionEvaluateResponse d2 = decisionGateService.evaluate(key2, req2);
                assertNotNull(d1.auditEventId());
                assertNotNull(d2.auditEventId());
                assertNotEquals(d1.auditEventId(), d2.auditEventId());

                // 3. Anchor both events in the live Tessera transparency log
                List<TesseraAnchorRow> anchors = tesseraClient.anchorChain(chainId);
                assertEquals(2, anchors.size());
                assertTrue(anchors.get(1).treeSize() >= 2);

                // 4. Export real .kfsproof.v1 bundle
                return bundleService.exportBundle(chainId);
            });

            assertEquals("kfsproof.v1", bundle.formatVersion());
            assertEquals(chainId, bundle.chainId());
            assertEquals(2, bundle.events().size());
            long seq0 = bundle.events().get(0).seq();
            long seq1 = bundle.events().get(1).seq();
            assertTrue(seq1 > seq0 + 1,
                    "Expected real global seq gap between interleaved TENANT_ALPHA events, got seq0=" + seq0 + ", seq1=" + seq1);

            // 5. Verify TENANT_BETA fails closed and cannot export TENANT_ALPHA's chain
            assertThrows(IllegalArgumentException.class, () ->
                    TenantContext.runAs(TENANT_BETA, "ADMIN", "p1c-bundle-beta",
                            () -> bundleService.exportBundle(chainId)));

            // 6. Stop tessera-anchor BEFORE running kfs-verify to prove zero-network offline verification
            proc.destroy();
            proc.waitFor(10, TimeUnit.SECONDS);
            proc = null;

            Path bundleFile = tempDir.resolve("bundle.kfsproof.json");
            String bundleJson = objectMapper.writeValueAsString(bundle);
            Files.writeString(bundleFile, bundleJson, StandardCharsets.UTF_8);

            // 6a. Running WITHOUT --verifier-key must fail closed (exit 1, valid=false)
            CliResult unpinnedRes = runKfsVerify(kfsVerifyBin, bundleFile, null);
            assertEquals(1, unpinnedRes.exitCode(), "Expected kfs-verify exit 1 without --verifier-key, stdout=" + unpinnedRes.stdout() + " stderr=" + unpinnedRes.stderr());
            JsonNode unpinnedReport = objectMapper.readTree(unpinnedRes.stdout());
            assertFalse(unpinnedReport.get("valid").asBoolean(), "Expected valid=false without --verifier-key: " + unpinnedRes.stdout());

            // 6b. Running WITH pinned --verifier-key verifies gapped interleaved chain offline
            CliResult validRes = runKfsVerify(kfsVerifyBin, bundleFile, bundle.verifierKey());
            assertEquals(0, validRes.exitCode(), "Expected kfs-verify exit 0, stdout=" + validRes.stdout() + " stderr=" + validRes.stderr());
            JsonNode validReport = objectMapper.readTree(validRes.stdout());
            assertTrue(validReport.get("valid").asBoolean(), "Expected valid=true: " + validRes.stdout());
            assertTrue(validReport.get("keyPinned").asBoolean(), "Expected keyPinned=true: " + validRes.stdout());
            assertTrue(validReport.get("genesisVerified").asBoolean(), "Expected genesisVerified=true: " + validRes.stdout());
            assertEquals(2, validReport.get("eventsVerified").asInt());

            // 7. Tamper a single character inside canonicalJcsJson and verify offline rejection (exit 1, valid=false)
            ObjectNode tamperedRoot = (ObjectNode) objectMapper.readTree(bundleJson);
            ArrayNode eventsNode = (ArrayNode) tamperedRoot.get("events");
            ObjectNode firstEvent = (ObjectNode) eventsNode.get(0);
            String origCanonical = firstEvent.get("canonicalJcsJson").asText();
            String tamperedCanonical = origCanonical.contains("PRE_DISBURSAL_DECISION")
                    ? origCanonical.replaceFirst("PRE_DISBURSAL_DECISION", "PRE_DISBURSAL_DECISI0N")
                    : origCanonical.replaceFirst("}", " }");
            assertNotEquals(origCanonical, tamperedCanonical);
            firstEvent.put("canonicalJcsJson", tamperedCanonical);

            Path tamperedFile = tempDir.resolve("tampered.kfsproof.json");
            Files.writeString(tamperedFile, objectMapper.writeValueAsString(tamperedRoot), StandardCharsets.UTF_8);

            CliResult tamperedRes = runKfsVerify(kfsVerifyBin, tamperedFile, bundle.verifierKey());
            assertEquals(1, tamperedRes.exitCode(), "Expected kfs-verify exit 1 on tampered bundle, stdout=" + tamperedRes.stdout() + " stderr=" + tamperedRes.stderr());
            JsonNode tamperedReport = objectMapper.readTree(tamperedRes.stdout());
            assertFalse(tamperedReport.get("valid").asBoolean(), "Expected valid=false on tampered bundle: " + tamperedRes.stdout());
        } finally {
            if (proc != null) {
                proc.destroyForcibly();
                proc.waitFor(10, TimeUnit.SECONDS);
            }
            deleteDirQuietly(tempDir);
        }
    }

    private record CliResult(int exitCode, String stdout, String stderr) {}

    private static void runBuildCommand(Path workDir, List<String> command) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(command);
        pb.directory(workDir.toFile());
        pb.redirectErrorStream(true);
        Process p = pb.start();
        String output = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int code = p.waitFor();
        if (code != 0) {
            throw new IllegalStateException("Command failed (" + code + "): " + command + "\n" + output);
        }
    }

    private static CliResult runKfsVerify(Path kfsVerifyBin, Path bundleFile, String verifierKey) throws Exception {
        java.util.ArrayList<String> cmd = new java.util.ArrayList<>();
        cmd.add(kfsVerifyBin.toString());
        cmd.add("--bundle");
        cmd.add(bundleFile.toString());
        if (verifierKey != null && !verifierKey.isBlank()) {
            cmd.add("--verifier-key");
            cmd.add(verifierKey);
        }
        cmd.add("--json");
        ProcessBuilder pb = new ProcessBuilder(cmd);
        Process p = pb.start();
        String stdout = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        String stderr = new String(p.getErrorStream().readAllBytes(), StandardCharsets.UTF_8);
        boolean finished = p.waitFor(15, TimeUnit.SECONDS);
        if (!finished) {
            p.destroyForcibly();
            throw new IllegalStateException("kfs-verify timed out");
        }
        return new CliResult(p.exitValue(), stdout, stderr);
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
        if (dir == null || !Files.exists(dir)) {
            return;
        }
        try (var walk = Files.walk(dir)) {
            walk.sorted((a, b) -> b.compareTo(a)).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {}
            });
        }
    }
}
