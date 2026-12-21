package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.batch.BatchComplianceRunner;
import com.kfs.batch.BatchComplianceRunner.BatchRunSummary;
import com.kfs.customers.CustomerMappingRepository;
import com.kfs.customers.MappingService;
import com.kfs.customers.MappingService.IngestionResult;
import com.kfs.customers.MappingService.RegisterMappingCommand;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.CustomerIdentityVaultService.DecryptedIdentity;
import com.kfs.privacy.CustomerIdentityVaultService.VaultedIdentityReceipt;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.TenantContext;
import com.kfs.security.TenantRlsDataSource;
import com.kfs.settings.LlmSettingsVaultService;
import com.kfs.settings.LlmSettingsVaultService.LlmSettingsViewDto;
import com.kfs.settings.LlmSettingsVaultService.SaveKeyCommand;
import com.kfs.settings.LlmSettingsVaultService.SavedApiKeyDto;
import com.kfs.settings.LlmSettingsVaultService.SetModeCommand;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Live PostgreSQL 18 integration proof for Phase 0 Security & Universal Multi-Tenancy:
 * - TenantRlsDataSource (SET ROLE kfs_app_user + fail-closed unbound context)
 * - Universal FORCE ROW LEVEL SECURITY across rules, audits, batches, vault, and settings
 * - Shared GLOBAL statutory rules visible across tenants alongside isolated tenant custom rules
 * - Independent per-tenant settings.llm_runtime_state
 * - 4-Eyes Maker-Checker DB CHECK constraint + service enforcement + preserved approved_by
 * - Privacy Vault server-clock retention hold & AES-GCM AAD tamper rejection
 * - audit.tessera_anchors WORM immutability (UPDATE & DELETE rejected even for privileged role)
 */
@Tag("integration")
@SpringBootTest
class Phase0TenancyAndRlsIntegrationTest {

    private static final String SIMPLE_APP_AST = """
            {"op":"IN_SET","nodeId":"p0-app","fieldPath":"target_state","allowedValues":["MH"],"negate":false}
            """;
    private static final String SIMPLE_RULE_AST = """
            {"op":"DECIMAL_CMP","nodeId":"p0-cap","leftFieldPath":"stated_apr_pct","operator":"LTE","rightLiteral":24.0}
            """;

    @Autowired
    private DataSource dataSource;

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private RuleLifecycleService ruleLifecycleService;

    @Autowired
    private RuleCacheService ruleCacheService;

    @Autowired
    private DocumentAuditService documentAuditService;

    @Autowired
    private MappingService mappingService;

    @Autowired
    private CustomerMappingRepository mappingRepository;

    @Autowired
    private BatchComplianceRunner batchRunner;

    @Autowired
    private CustomerIdentityVaultService vaultService;

    @Autowired
    private LlmSettingsVaultService llmSettingsVaultService;

    @Autowired
    private AuditLedgerService auditLedgerService;

    @BeforeEach
    @AfterEach
    void cleanupPhase0Artifacts() {
        try {
            TenantContext.runAs("TENANT_ALPHA", "ADMIN", "p0-cleanup", () -> {
                jdbcTemplate.update(
                        "DELETE FROM customers.record_verdicts WHERE rule_id LIKE 'P0_%' OR record_id IN (SELECT record_id FROM customers.canonical_records WHERE company_id LIKE 'P0_%')");
                jdbcTemplate.update("DELETE FROM customers.canonical_records WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM customers.batch_runs WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM customers.pg18_copy_staging WHERE customer_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM customers.company_data_mappings WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM cases.document_audits WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM privacy.customer_identity_vault WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM rag.knowledge_chunks WHERE rule_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM compliance.rules WHERE rule_id LIKE 'P0_%'");
                llmSettingsVaultService.revokeAllKeys();
            });
            TenantContext.runAs("TENANT_BETA", "ADMIN", "p0-cleanup", () -> {
                jdbcTemplate.update(
                        "DELETE FROM customers.record_verdicts WHERE rule_id LIKE 'P0_%' OR record_id IN (SELECT record_id FROM customers.canonical_records WHERE company_id LIKE 'P0_%')");
                jdbcTemplate.update("DELETE FROM customers.canonical_records WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM customers.batch_runs WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM customers.pg18_copy_staging WHERE customer_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM customers.company_data_mappings WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM cases.document_audits WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM privacy.customer_identity_vault WHERE company_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM rag.knowledge_chunks WHERE rule_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM compliance.rules WHERE rule_id LIKE 'P0_%'");
                llmSettingsVaultService.revokeAllKeys();
            });
            TenantContext.runAs("GLOBAL", "ADMIN", "p0-cleanup", () -> {
                jdbcTemplate.update("DELETE FROM rag.knowledge_chunks WHERE rule_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM compliance.rule_versions WHERE rule_id LIKE 'P0_%'");
                jdbcTemplate.update("DELETE FROM compliance.rules WHERE rule_id LIKE 'P0_%'");
            });
            ruleCacheService.invalidateAll();
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void testUnboundTenantContextFailsClosedWithZeroRowsUnderKfsAppUser() {
        assertInstanceOf(TenantRlsDataSource.class, dataSource);

        // Seed rows in TENANT_ALPHA so non-zero data actually exists in every table
        TenantContext.runAs("TENANT_ALPHA", "ADMIN", "alpha-seeder", () -> {
            assertEquals("kfs_app_user", jdbcTemplate.queryForObject("SELECT current_user", String.class));
            ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "P0_UNBOUND_RULE", "Alpha Corp", "MH", "CUSTOM", "Alpha Rule",
                    "Sec 1", LocalDate.of(2026, 1, 1), null, "ORIGINAL", null,
                    "Alpha custom rule text", SIMPLE_APP_AST, SIMPLE_RULE_AST, "[]", "{}"
            ));
            documentAuditService.auditPreExtractedFacts(
                    "P0_UNBOUND_CO", "STATE_LENDER", List.of("MH"), "MH",
                    LocalDate.of(2026, 4, 1), null, Map.of("stated_apr_pct", 18.0),
                    List.of(), List.of(), List.of()
            );
            llmSettingsVaultService.createKey(new SaveKeyCommand(
                    "Alpha Key", "openai", "https://api.openai.com/v1", "gpt-4o-mini", "sk-alpha-unbound-123456"
            ));
            vaultService.vaultIdentity(
                    "P0_UNBOUND_CO", "CUST-UNBOUND", "{\"name\":\"Unbound Test\"}",
                    LocalDate.now(ZoneOffset.UTC).plusDays(30), Map.of()
            );
        });

        // Clear TenantContext -> MUST execute as kfs_app_user with RESET app.tenant_id and return 0 rows everywhere
        TenantContext.clear();
        assertEquals("kfs_app_user", jdbcTemplate.queryForObject("SELECT current_user", String.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM cases.document_audits", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM settings.llm_api_keys", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM privacy.customer_identity_vault", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM compliance.rules", Integer.class));
    }

    @Test
    void testCrossTenantForceRlsIsolationAndSharedGlobalStatutoryRead() {
        // 1. Seed a shared GLOBAL statutory rule
        TenantContext.runAs("GLOBAL", "ADMIN", "global-author", () -> {
            RuleVersionRecord draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "P0_GLOBAL_STATUTE", "RBI", "MH", "CENTRAL_STATUTE", "Global Statutory APR Cap",
                    "RBI Master Direction Sec 1", LocalDate.of(2026, 1, 1), null, "ORIGINAL", null,
                    "Global APR ceiling 24%", SIMPLE_APP_AST, SIMPLE_RULE_AST, "[]", "{}"
            ));
            ruleLifecycleService.approveVersion(draft.ruleVersionId(), "global-approver", "Verified");
            ruleLifecycleService.activateVersion(draft.ruleVersionId(), "global-activator", "Active");
        });

        // 2. TENANT_ALPHA creates custom rule, document audit, batch run + PG18 temp-table COPY, vault token, LLM key
        record AlphaArtifacts(UUID auditId, UUID batchId, String vaultToken, UUID keyId) {}

        AlphaArtifacts alpha = TenantContext.runAs("TENANT_ALPHA", "ADMIN", "alpha-author", () -> {
            RuleVersionRecord customDraft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "P0_ALPHA_CUSTOM_RULE", "Alpha Internal", "MH", "CUSTOM", "Alpha Custom Rule",
                    "Internal Policy 7", LocalDate.of(2026, 1, 1), null, "ORIGINAL", null,
                    "Alpha proprietary cap", SIMPLE_APP_AST, SIMPLE_RULE_AST, "[]", "{}"
            ));
            ruleLifecycleService.approveVersion(customDraft.ruleVersionId(), "alpha-approver", "Approved");
            ruleLifecycleService.activateVersion(customDraft.ruleVersionId(), "alpha-activator", "Live");

            DocumentAuditResult auditRes = documentAuditService.auditPreExtractedFacts(
                    "P0_ALPHA_CO", "STATE_LENDER", List.of("MH"), "MH",
                    LocalDate.of(2026, 4, 1), null, Map.of("stated_apr_pct", 18.0),
                    List.of(), List.of(), List.of()
            );

            // PG18 temp-table COPY ... ON_ERROR 'ignore' under FORCE RLS
            UUID stagingBatch = UUID.randomUUID();
            String stagingCsv = stagingBatch + ",1,P0_STG_1,MH,20000,17.5,2026-04-01,{}\n"
                    + "INVALID_UUID,2,P0_STG_BAD,MH,bad,bad,bad,{}\n";
            long staged = mappingRepository.copyIntoPg18StagingWithOnErrorIgnore(stagingCsv, 10);
            assertEquals(1L, staged);

            // Batch run + CopyManager temp-table COPY into customers.record_verdicts
            mappingService.registerMapping(new RegisterMappingCommand(
                    "P0_ALPHA_CO", "CSV",
                    Map.of("Cust", "customer_id", "State", "customer_state", "APR", "stated_apr_pct"),
                    "dd/MM/yyyy", null
            ));
            IngestionResult ingested;
            try {
                ingested = mappingService.ingestCsv(
                        "P0_ALPHA_CO", "STATE_LENDER", LocalDate.of(2026, 4, 1),
                        "Cust,State,APR\nALPHA-C1,MH,19.0\n"
                );
            } catch (java.io.IOException ex) {
                throw new java.io.UncheckedIOException(ex);
            }
            BatchRunSummary batchSummary = batchRunner.runBatch(ingested.batchId());
            assertEquals(1, batchSummary.evaluatedRecords());
            assertTrue(batchSummary.totalVerdictsPersisted() >= 2L);

            VaultedIdentityReceipt vaulted = vaultService.vaultIdentity(
                    "P0_ALPHA_CO", "ALPHA-C1", "{\"pan\":\"ALPHA1234A\"}",
                    LocalDate.now(ZoneOffset.UTC).plusDays(90), Map.of("pan", "ALPHA1234A")
            );
            SavedApiKeyDto key = llmSettingsVaultService.createKey(new SaveKeyCommand(
                    "Alpha Secret Key", "openai", "https://api.openai.com/v1", "gpt-4o-mini", "sk-alpha-secret-99999"
            ));

            return new AlphaArtifacts(auditRes.auditRunId(), ingested.batchId(), vaulted.customerPseudonymToken(), key.keyId());
        });

        // 3. TENANT_BETA sees ZERO of TENANT_ALPHA's records across EVERY surface, while reading GLOBAL statutory rules!
        TenantContext.runAs("TENANT_BETA", "ADMIN", "beta-admin", () -> {
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM compliance.rules WHERE rule_id = 'P0_ALPHA_CUSTOM_RULE'", Integer.class));
            assertEquals(1, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM compliance.rules WHERE rule_id = 'P0_GLOBAL_STATUTE'", Integer.class));

            List<RuleVersionRecord> betaActive = ruleLifecycleService.getActiveRulesAsOf(LocalDate.of(2026, 4, 1));
            assertTrue(betaActive.stream().anyMatch(r -> "P0_GLOBAL_STATUTE".equals(r.ruleId())));
            assertTrue(betaActive.stream().noneMatch(r -> "P0_ALPHA_CUSTOM_RULE".equals(r.ruleId())));

            assertTrue(documentAuditService.getAudit(alpha.auditId()).isEmpty());
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM cases.document_audits WHERE company_id = 'P0_ALPHA_CO'", Integer.class));

            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM customers.batch_runs WHERE batch_id = ?", Integer.class, alpha.batchId()));
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM customers.canonical_records WHERE batch_id = ?", Integer.class, alpha.batchId()));
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM customers.record_verdicts WHERE batch_id = ?", Integer.class, alpha.batchId()));
            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM customers.pg18_copy_staging WHERE customer_id = 'P0_STG_1'", Integer.class));

            assertEquals(0, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM privacy.customer_identity_vault WHERE customer_pseudonym_token = ?",
                    Integer.class, alpha.vaultToken()));
            assertThrows(IllegalArgumentException.class, () -> vaultService.resolveIdentity(alpha.vaultToken()));

            LlmSettingsViewDto betaSettings = llmSettingsVaultService.getSettingsView();
            assertTrue(betaSettings.keys().stream().noneMatch(k -> k.keyId().equals(alpha.keyId())));
        });
    }

    @Test
    void testPerTenantLlmRuntimeStateIsCompletelyIndependent() {
        // TENANT_ALPHA adds key and switches to BYOK_API
        TenantContext.runAs("TENANT_ALPHA", "COMPLIANCE_OFFICER", "officer-alpha", () -> {
            SavedApiKeyDto alphaKey = llmSettingsVaultService.createKey(new SaveKeyCommand(
                    "Alpha OpenAI", "openai", "https://api.openai.com/v1", "gpt-4o-mini", "sk-alpha-byok-key-1234"
            ));
            LlmSettingsViewDto switched = llmSettingsVaultService.setRuntimeMode(
                    new SetModeCommand("BYOK_API", alphaKey.keyId(), true)
            );
            assertEquals("BYOK_API", switched.activeMode());
            assertEquals(alphaKey.keyId(), switched.activeKeyId());
        });

        // TENANT_BETA remains unaffected in LOCAL_OLLAMA with zero keys
        TenantContext.runAs("TENANT_BETA", "COMPLIANCE_OFFICER", "officer-beta", () -> {
            LlmSettingsViewDto betaView = llmSettingsVaultService.getSettingsView();
            assertEquals("LOCAL_OLLAMA", betaView.activeMode());
            assertNull(betaView.activeKeyId());
            assertTrue(betaView.keys().isEmpty());
        });

        // Switching TENANT_ALPHA back to LOCAL_OLLAMA works independently
        TenantContext.runAs("TENANT_ALPHA", "COMPLIANCE_OFFICER", "officer-alpha", () -> {
            LlmSettingsViewDto backLocal = llmSettingsVaultService.setRuntimeMode(
                    new SetModeCommand("LOCAL_OLLAMA", null, null)
            );
            assertEquals("LOCAL_OLLAMA", backLocal.activeMode());
            assertEquals(1, backLocal.keys().size());
        });
    }

    @Test
    void testFourEyesMakerCheckerEnforcedByServiceAndPostgresCheckConstraint() {
        UUID versionId = TenantContext.runAs("TENANT_ALPHA", "COMPLIANCE_OFFICER", "author-1", () -> {
            RuleVersionRecord draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "P0_FOUR_EYES_RULE", "Alpha Corp", "MH", "CUSTOM", "Four Eyes Rule",
                    "Sec 9", LocalDate.of(2026, 1, 1), null, "ORIGINAL", null,
                    "Requires independent human approval", SIMPLE_APP_AST, SIMPLE_RULE_AST, "[]", "{}"
            ));
            assertEquals("author-1", draft.createdBy());

            // 1. Service-level maker-checker blocks self-approval
            assertThrows(MakerCheckerViolationException.class, () ->
                    ruleLifecycleService.approveVersion(draft.ruleVersionId(), "author-1", "self-approving"));

            // 2. DB-level CHECK constraint (chk_rule_versions_four_eyes) ALSO blocks self-approval directly
            assertThrows(DataIntegrityViolationException.class, () ->
                    jdbcTemplate.update(
                            "UPDATE compliance.rule_versions SET approved_by = 'author-1' WHERE rule_version_id = ?",
                            draft.ruleVersionId()
                    ));
            return draft.ruleVersionId();
        });

        // 3. Independent approver-2 succeeds
        TenantContext.runAs("TENANT_ALPHA", "APPROVER", "approver-2", () -> {
            RuleVersionRecord approved = ruleLifecycleService.approveVersion(versionId, "approver-2", "Peer checked");
            assertEquals("APPROVED", approved.status());
            assertEquals("approver-2", approved.approvedBy());
        });

        // 4. activator-3 activates WITHOUT overwriting approved_by
        TenantContext.runAs("TENANT_ALPHA", "ADMIN", "activator-3", () -> {
            RuleVersionRecord active = ruleLifecycleService.activateVersion(versionId, "activator-3", "Production rollout");
            assertEquals("ACTIVE", active.status());
            assertEquals("approver-2", active.approvedBy());
            assertEquals("activator-3", active.activatedBy());
        });
    }

    @Test
    void testPrivacyVaultServerClockRetentionAadTamperAndCrossTenantBlock() {
        // 1. Future retention hold rejects erasure even when caller passes far-future asOfDate
        String futureToken = TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () -> {
            VaultedIdentityReceipt receipt = vaultService.vaultIdentity(
                    "P0_VAULT_CO", "CUST-FUTURE", "{\"pan\":\"FUTUR1234F\"}",
                    LocalDate.now(ZoneOffset.UTC).plusDays(60), Map.of("pan", "FUTUR1234F")
            );
            IllegalStateException ex = assertThrows(IllegalStateException.class, () ->
                    vaultService.erasePostRetention(receipt.customerPseudonymToken(), LocalDate.of(2099, 12, 31)));
            assertTrue(ex.getMessage().contains("Statutory retention hold"));

            DecryptedIdentity ok = vaultService.resolveIdentity(receipt.customerPseudonymToken());
            assertEquals("{\"pan\":\"FUTUR1234F\"}", ok.piiJson());
            return receipt.customerPseudonymToken();
        });

        // 2. Cross-tenant reveal fails closed
        TenantContext.runAs("TENANT_BETA", "DPO", "dpo-beta", () ->
                assertThrows(IllegalArgumentException.class, () -> vaultService.resolveIdentity(futureToken)));

        // 3. Tampering AAD-bound metadata (kek_version) causes AES-GCM authentication failure
        TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () -> {
            jdbcTemplate.update(
                    "UPDATE privacy.customer_identity_vault SET kek_version = 'v999-tampered' WHERE customer_pseudonym_token = ?",
                    futureToken
            );
            assertThrows(IllegalStateException.class, () -> vaultService.resolveIdentity(futureToken));
        });

        // 4. Past retention allows erasure against server UTC clock even if caller passes old asOfDate
        TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () -> {
            VaultedIdentityReceipt past = vaultService.vaultIdentity(
                    "P0_VAULT_CO", "CUST-PAST", "{\"pan\":\"PASTR1234P\"}",
                    LocalDate.now(ZoneOffset.UTC).minusDays(2), Map.of()
            );
            vaultService.erasePostRetention(past.customerPseudonymToken(), LocalDate.of(2000, 1, 1));
            IllegalStateException shredded = assertThrows(IllegalStateException.class, () ->
                    vaultService.resolveIdentity(past.customerPseudonymToken()));
            assertTrue(shredded.getMessage().contains("crypto-shredded"));
        });
    }

    @Test
    void testTesseraAnchorsWormRejectsUpdateAndDelete() {
        UUID anchorId = TenantContext.runAs("TENANT_ALPHA", "ADMIN", "alpha-admin", () -> {
            String chainId = "P0_WORM_" + UUID.randomUUID();
            AuditEventRow event = auditLedgerService.appendEvent(
                    chainId, "RULE_ACTIVATED", null, "P0_WORM_RULE", 1, "MH",
                    "ACTIVE", List.of(), Map.of(), null, Map.of("purpose", "worm-test")
            );
            UUID id = jdbcTemplate.queryForObject("""
                    INSERT INTO audit.tessera_anchors (
                        audit_event_id, chain_id, entry_hash, leaf_index, tree_size, root_hash, checkpoint_text
                    )
                    VALUES (?, ?, ?, 0, 1, ?, 'kfs.audit.log\\n1\\nabc==\\n')
                    RETURNING anchor_id
                    """, UUID.class, event.eventId(), chainId, event.entryHash(), event.entryHash());

            // Runtime role kfs_app_user is blocked from UPDATE & DELETE (both privilege revocation and WORM trigger)
            assertThrows(DataAccessException.class, () ->
                    jdbcTemplate.update("UPDATE audit.tessera_anchors SET checkpoint_text = 'TAMPERED' WHERE anchor_id = ?", id));
            assertThrows(DataAccessException.class, () ->
                    jdbcTemplate.update("DELETE FROM audit.tessera_anchors WHERE anchor_id = ?", id));
            return id;
        });

        // Even privileged kfs_admin (rawDataSource) is blocked by trg_tessera_anchors_no_update_delete WORM trigger!
        JdbcTemplate privilegedJdbc = new JdbcTemplate(rawDataSource);
        DataAccessException updEx = assertThrows(DataAccessException.class, () ->
                privilegedJdbc.update("UPDATE audit.tessera_anchors SET checkpoint_text = 'ADMIN_TAMPER' WHERE anchor_id = ?", anchorId));
        assertTrue(updEx.getMessage().contains("append-only and tamper-evident"));

        DataAccessException delEx = assertThrows(DataAccessException.class, () ->
                privilegedJdbc.update("DELETE FROM audit.tessera_anchors WHERE anchor_id = ?", anchorId));
        assertTrue(delEx.getMessage().contains("append-only and tamper-evident"));
    }

    @Test
    void testTenantCannotMutateGlobalRulesAndTenantsVaultIdenticalCustomerWithoutOracle() {
        // 1. Seed a GLOBAL statutory rule
        UUID globalVersionId = TenantContext.runAs("GLOBAL", "ADMIN", "global-author", () -> {
            RuleVersionRecord draft = ruleLifecycleService.submitReviewPendingDraft(new ManualDraftCommand(
                    "P0_GLOBAL_IMMUTABLE", "RBI", "MH", "CENTRAL_STATUTE", "Global Immutable Rule",
                    "RBI Master Direction Sec 99", LocalDate.of(2026, 1, 1), null, "ORIGINAL", null,
                    "Global statutory ceiling 24%", SIMPLE_APP_AST, SIMPLE_RULE_AST, "[]", "{}"
            ));
            ruleLifecycleService.approveVersion(draft.ruleVersionId(), "global-approver", "Verified");
            return ruleLifecycleService.activateVersion(draft.ruleVersionId(), "global-activator", "Active").ruleVersionId();
        });

        // 2. TENANT_BETA ADMIN can read GLOBAL rule, but CANNOT repeal/update/delete it via service OR SQL RLS!
        TenantContext.runAs("TENANT_BETA", "ADMIN", "beta-admin", () -> {
            assertEquals(1, jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM compliance.rule_versions WHERE rule_version_id = ?",
                    Integer.class, globalVersionId));

            // Service-layer defense-in-depth blocks mutation with AccessDeniedException
            assertThrows(org.springframework.security.access.AccessDeniedException.class, () ->
                    ruleLifecycleService.repealVersion(globalVersionId, LocalDate.of(2026, 5, 1), "beta-admin", "tamper"));

            // Direct SQL UPDATE & DELETE under kfs_app_user RLS affect 0 rows (strict tenant_id = app.tenant_id)
            assertEquals(0, jdbcTemplate.update(
                    "UPDATE compliance.rule_versions SET status = 'REPEALED' WHERE rule_version_id = ?",
                    globalVersionId));
            assertEquals(0, jdbcTemplate.update(
                    "DELETE FROM compliance.rules WHERE rule_id = 'P0_GLOBAL_IMMUTABLE'"));
        });

        // Confirm GLOBAL rule is still ACTIVE for TENANT_ALPHA
        TenantContext.runAs("TENANT_ALPHA", "VIEWER", "alpha-viewer", () -> {
            String status = jdbcTemplate.queryForObject(
                    "SELECT status FROM compliance.rule_versions WHERE rule_version_id = ?",
                    String.class, globalVersionId);
            assertEquals("ACTIVE", status);
        });

        // 3. Cross-tenant vaulting of identical (companyId, rawCustomerId) succeeds independently with zero PK collision
        String alphaToken = TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () ->
                vaultService.vaultIdentity(
                        "P0_SHARED_CO", "SHARED-CUST-1", "{\"tenant\":\"ALPHA\",\"pan\":\"ALPHA1111A\"}",
                        LocalDate.now(ZoneOffset.UTC).plusDays(30), Map.of()
                ).customerPseudonymToken()
        );
        String betaToken = TenantContext.runAs("TENANT_BETA", "DPO", "dpo-beta", () ->
                vaultService.vaultIdentity(
                        "P0_SHARED_CO", "SHARED-CUST-1", "{\"tenant\":\"BETA\",\"pan\":\"BETA2222B\"}",
                        LocalDate.now(ZoneOffset.UTC).plusDays(30), Map.of()
                ).customerPseudonymToken()
        );
        assertEquals(alphaToken, betaToken);

        DecryptedIdentity alphaDec = TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () ->
                vaultService.resolveIdentity(alphaToken));
        DecryptedIdentity betaDec = TenantContext.runAs("TENANT_BETA", "DPO", "dpo-beta", () ->
                vaultService.resolveIdentity(betaToken));
        assertTrue(alphaDec.piiJson().contains("ALPHA1111A"));
        assertTrue(betaDec.piiJson().contains("BETA2222B"));
    }
}
