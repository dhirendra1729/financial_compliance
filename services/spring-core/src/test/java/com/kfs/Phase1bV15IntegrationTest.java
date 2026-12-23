package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.assistant.DeterministicTextEmbedder;
import com.kfs.assistant.KnowledgeBaseRepository;
import com.kfs.assistant.KnowledgeBaseRepository.KnowledgeChunkRow;
import com.kfs.customers.QuarantinePurgeService;
import com.kfs.packs.Ed25519PackVerifier;
import com.kfs.packs.JurisdictionPackRegistryService;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterFactSchemaCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterPackCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterSigningKeyCommand;
import com.kfs.packs.JurisdictionPackRepository.FactSchemaRecord;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.JurisdictionPackRepository.PackSigningKeyRecord;
import com.kfs.packs.JurisdictionPackRepository.TenantPackSubscriptionRecord;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.privacy.TesseraOutboxService;
import com.kfs.security.TenantContext;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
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
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Live PostgreSQL 18 integration proof for Phase 1 Part B & Flyway V15 hardening:
 * - Flyway V15 applied cleanly and kfs_app_user remains NOSUPERUSER / NOBYPASSRLS
 * - Multilingual FTS (fts_multilingual GIN) recalls Hindi, Arabic, German, and rule codes under FORCE RLS
 * - Surrogate UUID PK on compliance.pack_signing_keys closes cross-tenant 409 key_id/fingerprint oracle
 * - TesseraOutboxService.reclaimStaleProcessing reclaims only stale PROCESSING leases for the active tenant
 * - QuarantinePurgeService.purgeExpiredForTenant deletes only expired quarantine rows for the active tenant
 */
@Tag("integration")
@SpringBootTest
class Phase1bV15IntegrationTest {

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private KnowledgeBaseRepository knowledgeBaseRepository;

    @Autowired
    private DeterministicTextEmbedder embedder;

    @Autowired
    private JurisdictionPackRegistryService registryService;

    @Autowired
    private JcsCanonicalizer jcsCanonicalizer;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private TesseraOutboxService tesseraOutboxService;

    @Autowired
    private QuarantinePurgeService quarantinePurgeService;

    private String runTag;
    private String tenantAlpha;
    private String tenantBeta;

    @BeforeEach
    void setupTenants() {
        runTag = UUID.randomUUID().toString().substring(0, 8);
        tenantAlpha = "TENANT_ALPHA";
        tenantBeta = "TENANT_BETA";
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        for (String tenant : List.of(tenantAlpha, tenantBeta)) {
            privileged.update(
                    "DELETE FROM rag.knowledge_chunks WHERE tenant_id = ? AND metadata->>'p1bRunTag' = ?",
                    tenant, runTag);
            privileged.update("DELETE FROM compliance.tenant_pack_subscriptions WHERE tenant_id = ?", tenant);
            privileged.update("DELETE FROM compliance.jurisdiction_packs WHERE tenant_id = ?", tenant);
            privileged.update("DELETE FROM compliance.fact_schemas WHERE tenant_id = ?", tenant);
            privileged.update("DELETE FROM compliance.pack_signing_keys WHERE tenant_id = ?", tenant);
            privileged.update(
                    "DELETE FROM audit.tessera_outbox WHERE tenant_id = ? AND chain_id LIKE ?",
                    tenant, "P1B_" + runTag + "%");
            privileged.update(
                    "DELETE FROM customers.mapping_quarantine_rows WHERE tenant_id = ? AND reason LIKE ?",
                    tenant, "P1B_" + runTag + "%");
        }
    }

    @Test
    void flywayV15AppliedCleanlyAndAppUserIsNoBypassRls() {
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        Boolean applied = privileged.queryForObject(
                "SELECT success FROM flyway_schema_history WHERE version = '15'", Boolean.class);
        assertEquals(Boolean.TRUE, applied);

        Map<String, Object> role = privileged.queryForMap(
                "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'kfs_app_user'");
        assertEquals(Boolean.FALSE, role.get("rolsuper"));
        assertEquals(Boolean.FALSE, role.get("rolbypassrls"));

        Integer idxCount = privileged.queryForObject("""
                SELECT COUNT(*) FROM pg_indexes
                WHERE schemaname = 'rag'
                  AND tablename = 'knowledge_chunks'
                  AND indexname = 'idx_rag_chunks_fts_multilingual'
                """, Integer.class);
        assertEquals(1, idxCount);
    }

    @Test
    void multilingualFtsRecallsHindiArabicGermanAndRuleCodeWithForceRls() {
        String meta = "{\"p1bRunTag\":\"" + runTag + "\"}";
        LocalDate validFrom = LocalDate.of(2025, 1, 1);
        LocalDate asOf = LocalDate.of(2026, 6, 1);

        Map<String, String> termsAndDocs = Map.of(
                "ब्याज", "ऋण समझौते में वार्षिक ब्याज दर स्पष्ट रूप से बताई जानी चाहिए।",
                "فائدة", "يجب الإفصاح عن معدل فائدة القرض السنوي بوضوح للمستهلك.",
                "Zinssatz", "Der effektive Zinssatz ist gemäß Verbraucherkreditrichtlinie anzugeben.",
                "US_CFPB_01", "Compliance control US_CFPB_01 requires accurate APR parity disclosure."
        );

        Map<String, UUID> insertedIds = new java.util.LinkedHashMap<>();
        TenantContext.runAs(tenantAlpha, "COMPLIANCE_OFFICER", "p1b-fts-alpha", () -> {
            for (var entry : termsAndDocs.entrySet()) {
                String term = entry.getKey();
                String content = entry.getValue();
                UUID id = knowledgeBaseRepository.insertCompanyPolicyChunk(
                        tenantAlpha,
                        List.of("ALL"),
                        validFrom,
                        null,
                        "Policy " + term,
                        content,
                        meta,
                        embedder.toPgVectorLiteral(content)
                );
                insertedIds.put(term, id);
            }
        });

        // Non-matching valid unit vector avoids pgvector cosine NaN on zero vectors while proving
        // recall works via fts_multilingual GIN as well as hybrid RRF.
        String orthogonalVec = embedder.toPgVectorLiteral("zzzz_unrelated_token_98765");

        for (var entry : termsAndDocs.entrySet()) {
            String term = entry.getKey();
            UUID expectedId = insertedIds.get(term);

            TenantContext.runAs(tenantAlpha, "VIEWER", "p1b-fts-reader-a", () -> {
                Integer ftsHits = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM rag.knowledge_chunks WHERE chunk_id = ? AND fts_multilingual @@ plainto_tsquery('simple', ?)",
                        Integer.class, expectedId, term);
                assertEquals(1, ftsHits, "Expected fts_multilingual match for term: " + term);

                List<KnowledgeChunkRow> rows = knowledgeBaseRepository.searchHybridRrf(
                        tenantAlpha, "VIEWER", term, orthogonalVec, asOf, false, 10);
                assertTrue(
                        rows.stream().anyMatch(r -> expectedId.equals(r.chunkId())),
                        "Expected searchHybridRrf to recall chunk for term: " + term);
            });

            TenantContext.runAs(tenantBeta, "VIEWER", "p1b-fts-reader-b", () -> {
                List<KnowledgeChunkRow> betaRows = knowledgeBaseRepository.searchHybridRrf(
                        tenantBeta, "VIEWER", term, embedder.toPgVectorLiteral(term), asOf, false, 10);
                assertTrue(
                        betaRows.stream().noneMatch(r -> expectedId.equals(r.chunkId())),
                        "FORCE RLS must block TENANT_BETA from seeing TENANT_ALPHA chunk for term: " + term);
            });
        }
    }

    @Test
    void crossTenantPackSigningKeyOracleClosedAndRevocationIsTenantScoped() throws Exception {
        KeyPair sharedKp = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        String sharedPubB64 = Base64.getEncoder().encodeToString(sharedKp.getPublic().getEncoded());
        String sharedKeyId = "shared-key-id";

        String schemaRaw = Files.readString(Path.of("../../rule-packs/catalog/in_rbi_dl_kfs_2025.schema.json"));
        String manifestRaw = Files.readString(Path.of("../../rule-packs/catalog/in_rbi_dl_kfs_2025.manifest.json"));
        JsonNode m = objectMapper.readTree(manifestRaw);
        String manifestJcs = jcsCanonicalizer.canonicalizeJson(manifestRaw);
        String manifestSha = Ed25519PackVerifier.sha256Hex(manifestJcs);
        String sigB64 = signEd25519(sharedKp, manifestJcs);

        Instant validFrom = Instant.now().minus(1, ChronoUnit.HOURS);
        Instant validUntil = Instant.now().plus(30, ChronoUnit.DAYS);

        // TENANT_ALPHA registers shared-key-id, rejects duplicate (tenant_id, key_id), registers pack + subscription
        PackSigningKeyRecord[] alphaKeyRef = new PackSigningKeyRecord[1];
        JurisdictionPackRecord[] alphaPackRef = new JurisdictionPackRecord[1];
        TenantContext.runAs(tenantAlpha, "ADMIN", "p1b-key-alpha", () -> {
            PackSigningKeyRecord alphaKey = registryService.registerSigningKey(new RegisterSigningKeyCommand(
                    sharedKeyId, "Ed25519", sharedPubB64, "Shared Test CA", validFrom, validUntil
            ));
            assertNotNull(alphaKey.keyRowId());
            alphaKeyRef[0] = alphaKey;

            // Duplicate (TENANT_ALPHA, "shared-key-id") must be rejected
            assertThrows(IllegalStateException.class, () -> registryService.registerSigningKey(
                    new RegisterSigningKeyCommand(
                            sharedKeyId, "Ed25519", sharedPubB64, "Shared Test CA", validFrom, validUntil
                    )));

            FactSchemaRecord schema = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                    "p1b_alpha_schema_" + runTag, "1.0.0", schemaRaw,
                    m.get("locale_profile").asText(), m.get("currency_code").asText()
            ));
            JurisdictionPackRecord pack = registryService.registerPack(new RegisterPackCommand(
                    m.get("pack_id").asText(), m.get("pack_version").asText(),
                    m.get("country_code").asText(), null, m.get("regulator_code").asText(),
                    m.get("currency_code").asText(), m.get("locale_profile").asText(),
                    m.get("math_kernel_id").asText(), m.get("day_count_convention").asText(),
                    LocalDate.parse(m.get("effective_date").asText()),
                    schema.factSchemaId(), manifestJcs, manifestSha, sigB64,
                    sharedKeyId, m.get("rules_count").asInt()
            ));
            assertEquals(alphaKey.keyRowId(), pack.signingKeyRowId());
            alphaPackRef[0] = pack;
        });

        // TENANT_BETA registers IDENTICAL key_id AND IDENTICAL public key/fingerprint with NO 409/conflict!
        PackSigningKeyRecord[] betaKeyRef = new PackSigningKeyRecord[1];
        JurisdictionPackRecord[] betaPackRef = new JurisdictionPackRecord[1];
        TenantContext.runAs(tenantBeta, "ADMIN", "p1b-key-beta", () -> {
            PackSigningKeyRecord betaKey = registryService.registerSigningKey(new RegisterSigningKeyCommand(
                    sharedKeyId, "Ed25519", sharedPubB64, "Shared Test CA", validFrom, validUntil
            ));
            assertNotNull(betaKey.keyRowId());
            assertNotEquals(alphaKeyRef[0].keyRowId(), betaKey.keyRowId());
            assertEquals(alphaKeyRef[0].keyFingerprintSha256(), betaKey.keyFingerprintSha256());
            betaKeyRef[0] = betaKey;

            FactSchemaRecord schema = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                    "p1b_beta_schema_" + runTag, "1.0.0", schemaRaw,
                    m.get("locale_profile").asText(), m.get("currency_code").asText()
            ));
            JurisdictionPackRecord pack = registryService.registerPack(new RegisterPackCommand(
                    m.get("pack_id").asText(), m.get("pack_version").asText(),
                    m.get("country_code").asText(), null, m.get("regulator_code").asText(),
                    m.get("currency_code").asText(), m.get("locale_profile").asText(),
                    m.get("math_kernel_id").asText(), m.get("day_count_convention").asText(),
                    LocalDate.parse(m.get("effective_date").asText()),
                    schema.factSchemaId(), manifestJcs, manifestSha, sigB64,
                    sharedKeyId, m.get("rules_count").asInt()
            ));
            assertEquals(betaKey.keyRowId(), pack.signingKeyRowId());
            betaPackRef[0] = pack;
        });

        // Revoking TENANT_ALPHA's key blocks ONLY TENANT_ALPHA's subscription
        TenantContext.runAs(tenantAlpha, "ADMIN", "p1b-key-alpha", () -> {
            PackSigningKeyRecord revoked = registryService.revokeSigningKey(sharedKeyId);
            assertEquals("REVOKED", revoked.status());
            assertEquals(alphaKeyRef[0].keyRowId(), revoked.keyRowId());
            assertThrows(IllegalStateException.class,
                    () -> registryService.upsertSubscription(alphaPackRef[0].packRowId(), true));
        });

        // TENANT_BETA's key remains ACTIVE and its pack subscription succeeds cleanly
        TenantContext.runAs(tenantBeta, "ADMIN", "p1b-key-beta", () -> {
            PackSigningKeyRecord betaKeyAfter = registryService.listVisibleSigningKeys(50, 0).stream()
                    .filter(k -> betaKeyRef[0].keyRowId().equals(k.keyRowId()))
                    .findFirst().orElseThrow();
            assertEquals("ACTIVE", betaKeyAfter.status());

            JurisdictionPackRecord betaPackAfter = registryService.getVisiblePack(betaPackRef[0].packRowId())
                    .orElseThrow();
            assertEquals("VERIFIED", betaPackAfter.packStatus());

            TenantPackSubscriptionRecord sub = registryService.upsertSubscription(betaPackRef[0].packRowId(), true);
            assertTrue(sub.enabled());
        });
    }

    @Test
    void tesseraOutboxReclaimStaleProcessingIsLeaseAndTenantScoped() {
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        String chainPrefix = "P1B_" + runTag + "_";
        String sha = "a".repeat(64);

        UUID alphaStaleId = UUID.randomUUID();
        UUID alphaOrphanNullLockId = UUID.randomUUID();
        UUID alphaExhaustedId = UUID.randomUUID();
        UUID alphaFreshId = UUID.randomUUID();
        UUID betaStaleId = UUID.randomUUID();

        privileged.update("""
                INSERT INTO audit.tessera_outbox
                    (tenant_id, chain_id, event_id, payload_sha256, status, attempts, locked_at, lock_owner)
                VALUES (?, ?, ?, ?, 'PROCESSING', 1, now() - interval '10 minutes', 'dead-worker')
                """, tenantAlpha, chainPrefix + "alpha_stale", alphaStaleId, sha);
        privileged.update("""
                INSERT INTO audit.tessera_outbox
                    (tenant_id, chain_id, event_id, payload_sha256, status, attempts, locked_at, lock_owner)
                VALUES (?, ?, ?, ?, 'PROCESSING', 1, NULL, NULL)
                """, tenantAlpha, chainPrefix + "alpha_orphan_null", alphaOrphanNullLockId, sha);
        privileged.update("""
                INSERT INTO audit.tessera_outbox
                    (tenant_id, chain_id, event_id, payload_sha256, status, attempts, max_attempts, locked_at, lock_owner)
                VALUES (?, ?, ?, ?, 'PROCESSING', 10, 10, now() - interval '10 minutes', 'crash-loop-worker')
                """, tenantAlpha, chainPrefix + "alpha_exhausted", alphaExhaustedId, sha);
        privileged.update("""
                INSERT INTO audit.tessera_outbox
                    (tenant_id, chain_id, event_id, payload_sha256, status, attempts, locked_at, lock_owner)
                VALUES (?, ?, ?, ?, 'PROCESSING', 1, now() - interval '5 seconds', 'live-worker')
                """, tenantAlpha, chainPrefix + "alpha_fresh", alphaFreshId, sha);
        privileged.update("""
                INSERT INTO audit.tessera_outbox
                    (tenant_id, chain_id, event_id, payload_sha256, status, attempts, locked_at, lock_owner)
                VALUES (?, ?, ?, ?, 'PROCESSING', 1, now() - interval '10 minutes', 'beta-dead-worker')
                """, tenantBeta, chainPrefix + "beta_stale", betaStaleId, sha);

        int reclaimed = tesseraOutboxService.reclaimStaleProcessing(tenantAlpha, Duration.ofMinutes(5));
        assertEquals(3, reclaimed);

        Map<String, Object> alphaStale = privileged.queryForMap(
                "SELECT status, locked_at, lock_owner FROM audit.tessera_outbox WHERE event_id = ?", alphaStaleId);
        assertEquals("PENDING", alphaStale.get("status"));
        assertNull(alphaStale.get("locked_at"));
        assertNull(alphaStale.get("lock_owner"));

        Map<String, Object> alphaOrphan = privileged.queryForMap(
                "SELECT status, locked_at, lock_owner FROM audit.tessera_outbox WHERE event_id = ?", alphaOrphanNullLockId);
        assertEquals("PENDING", alphaOrphan.get("status"));
        assertNull(alphaOrphan.get("locked_at"));
        assertNull(alphaOrphan.get("lock_owner"));

        Map<String, Object> alphaExhausted = privileged.queryForMap(
                "SELECT status, locked_at, lock_owner, last_error FROM audit.tessera_outbox WHERE event_id = ?", alphaExhaustedId);
        assertEquals("FAILED", alphaExhausted.get("status"));
        assertNull(alphaExhausted.get("locked_at"));
        assertNull(alphaExhausted.get("lock_owner"));
        assertNotNull(alphaExhausted.get("last_error"));

        Map<String, Object> alphaFresh = privileged.queryForMap(
                "SELECT status, locked_at, lock_owner FROM audit.tessera_outbox WHERE event_id = ?", alphaFreshId);
        assertEquals("PROCESSING", alphaFresh.get("status"));
        assertNotNull(alphaFresh.get("locked_at"));
        assertEquals("live-worker", alphaFresh.get("lock_owner"));

        Map<String, Object> betaStale = privileged.queryForMap(
                "SELECT status, locked_at, lock_owner FROM audit.tessera_outbox WHERE event_id = ?", betaStaleId);
        assertEquals("PROCESSING", betaStale.get("status"));
        assertNotNull(betaStale.get("locked_at"));
        assertEquals("beta-dead-worker", betaStale.get("lock_owner"));
    }

    @Test
    void quarantinePurgeExpiredForTenantIsTtlAndTenantScoped() {
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        String reasonTag = "P1B_" + runTag + "_";
        UUID alphaBatchId = UUID.randomUUID();
        UUID betaBatchId = UUID.randomUUID();

        UUID alphaExpiredId = privileged.queryForObject("""
                INSERT INTO customers.mapping_quarantine_rows
                    (tenant_id, batch_id, row_number, reason, raw_line, pii_redacted, expires_at)
                VALUES (?, ?, 1, ?, '[REDACTED]', true, now() - interval '1 day')
                RETURNING quarantine_id
                """, UUID.class, tenantAlpha, alphaBatchId, reasonTag + "alpha_expired");

        UUID alphaLiveId = privileged.queryForObject("""
                INSERT INTO customers.mapping_quarantine_rows
                    (tenant_id, batch_id, row_number, reason, raw_line, pii_redacted, expires_at)
                VALUES (?, ?, 2, ?, '[REDACTED]', true, now() + interval '10 days')
                RETURNING quarantine_id
                """, UUID.class, tenantAlpha, alphaBatchId, reasonTag + "alpha_live");

        UUID betaExpiredId = privileged.queryForObject("""
                INSERT INTO customers.mapping_quarantine_rows
                    (tenant_id, batch_id, row_number, reason, raw_line, pii_redacted, expires_at)
                VALUES (?, ?, 1, ?, '[REDACTED]', true, now() - interval '1 day')
                RETURNING quarantine_id
                """, UUID.class, tenantBeta, betaBatchId, reasonTag + "beta_expired");

        int deleted = quarantinePurgeService.purgeExpiredForTenant(tenantAlpha, Instant.now());
        assertEquals(1, deleted);

        assertEquals(0, privileged.queryForObject(
                "SELECT COUNT(*) FROM customers.mapping_quarantine_rows WHERE quarantine_id = ?",
                Integer.class, alphaExpiredId));
        assertEquals(1, privileged.queryForObject(
                "SELECT COUNT(*) FROM customers.mapping_quarantine_rows WHERE quarantine_id = ?",
                Integer.class, alphaLiveId));
        assertEquals(1, privileged.queryForObject(
                "SELECT COUNT(*) FROM customers.mapping_quarantine_rows WHERE quarantine_id = ?",
                Integer.class, betaExpiredId));
        assertFalse(deleted > 1);
    }

    private static String signEd25519(KeyPair kp, String canonicalJson) throws Exception {
        Signature sig = Signature.getInstance("Ed25519");
        sig.initSign(kp.getPrivate());
        sig.update(canonicalJson.getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(sig.sign());
    }
}
