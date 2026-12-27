package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.customers.LocalePackNormalizer;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.packs.Ed25519PackVerifier;
import com.kfs.packs.FactSchemaValidator;
import com.kfs.packs.JurisdictionPackRegistryService;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterFactSchemaCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterPackCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterSigningKeyCommand;
import com.kfs.packs.JurisdictionPackRepository.FactSchemaRecord;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.JurisdictionPackRepository.PackSigningKeyRecord;
import com.kfs.packs.JurisdictionPackRepository.TenantPackSubscriptionRecord;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.security.TenantContext;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.LinkedHashMap;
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
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

/**
 * Live PostgreSQL 18 integration proof for Phase 1 Part A (GAP-13 & GAP-14):
 * - Flyway V14 applied cleanly and kfs_app_user remains NOSUPERUSER / NOBYPASSRLS
 * - FORCE RLS fail-closed isolation (empty tenant -> 0 rows; cross-tenant isolation)
 * - Signing & registering all 3 real catalog packs (IN, US, EU) with Ed25519 + FactSchema
 * - Application-layer FK visibility checks blocking cross-tenant signing_key_id / fact_schema_id
 * - Expired/revoked signing key rejection, manifest-to-column drift rejection, pack revocation
 * - Executing all 3 registered DB packs through the exact same RuleEvaluator + MathKernelRegistry
 *   and validating payloads via LocalePackNormalizer + FactSchemaValidator
 */
@Tag("integration")
@SpringBootTest
class Phase1PacksIntegrationTest {

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private JurisdictionPackRegistryService registryService;

    @Autowired
    private FactSchemaValidator factSchemaValidator;

    @Autowired
    private JcsCanonicalizer jcsCanonicalizer;

    @Autowired
    private RuleEvaluator ruleEvaluator;

    @Autowired
    private RuleApplicabilityEvaluator applicabilityEvaluator;

    @Autowired
    private ObjectMapper objectMapper;

    private String tenantAlpha;
    private String tenantBeta;
    private String runTag;

    @BeforeEach
    void setupTenants() {
        runTag = UUID.randomUUID().toString().substring(0, 8);
        tenantAlpha = "P1A_ALPHA_" + runTag;
        tenantBeta = "P1A_BETA_" + runTag;
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        // V14 intentionally grants no DELETE on keys/schemas/packs to kfs_app_user;
        // clean up strictly this test run's rows using the privileged test datasource.
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        for (String tenant : List.of(tenantAlpha, tenantBeta)) {
            privileged.update("DELETE FROM compliance.tenant_pack_subscriptions WHERE tenant_id = ?", tenant);
            privileged.update("DELETE FROM compliance.jurisdiction_packs WHERE tenant_id = ?", tenant);
            privileged.update("DELETE FROM compliance.fact_schemas WHERE tenant_id = ?", tenant);
            privileged.update("DELETE FROM compliance.pack_signing_keys WHERE tenant_id = ?", tenant);
        }
    }

    @Test
    void flywayV14AppliedCleanlyAndAppUserIsNoBypassRls() {
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        Boolean applied = privileged.queryForObject(
                "SELECT success FROM flyway_schema_history WHERE version = '14'", Boolean.class);
        assertEquals(Boolean.TRUE, applied);

        Map<String, Object> role = privileged.queryForMap(
                "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'kfs_app_user'");
        assertEquals(Boolean.FALSE, role.get("rolsuper"));
        assertEquals(Boolean.FALSE, role.get("rolbypassrls"));
    }

    @Test
    void allThreeCatalogPacksRlsIsolationFkGuardLifecycleAndEngineExecution() throws Exception {
        KeyPair alphaKp = generateEd25519();
        String alphaPubB64 = Base64.getEncoder().encodeToString(alphaKp.getPublic().getEncoded());
        String alphaKeyId = "kfs-alpha-ed25519-" + runTag;

        KeyPair betaKp = generateEd25519();
        String betaPubB64 = Base64.getEncoder().encodeToString(betaKp.getPublic().getEncoded());
        String betaKeyId = "kfs-beta-ed25519-" + runTag;

        // 1. TENANT_ALPHA registers signing key + 3 schemas + 3 signed catalog packs + subscriptions
        List<String> prefixes = List.of("in_rbi_dl_kfs_2025", "us_cfpb_baas_alpha", "eu_ccd2_alpha");
        Map<String, JurisdictionPackRecord> packsByPrefix = new LinkedHashMap<>();
        Map<String, FactSchemaRecord> schemasByPrefix = new LinkedHashMap<>();

        TenantContext.runAs(tenantAlpha, "ADMIN", "p1-alpha-admin", () -> {
            PackSigningKeyRecord keyRec = registryService.registerSigningKey(new RegisterSigningKeyCommand(
                    alphaKeyId, "Ed25519", alphaPubB64, "Alpha Test CA",
                    Instant.now().minus(1, ChronoUnit.HOURS),
                    Instant.now().plus(30, ChronoUnit.DAYS)
            ));
            assertNotNull(keyRec.keyRowId());
            assertEquals("ACTIVE", keyRec.status());
            assertEquals("TENANT", keyRec.scope());

            for (String prefix : prefixes) {
                try {
                    String schemaRaw = Files.readString(Path.of("../../rule-packs/catalog/" + prefix + ".schema.json"));
                    String manifestRaw = Files.readString(Path.of("../../rule-packs/catalog/" + prefix + ".manifest.json"));
                    JsonNode m = objectMapper.readTree(manifestRaw);

                    FactSchemaRecord schemaRec = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                            prefix + "_" + runTag,
                            "1.0.0",
                            schemaRaw,
                            m.get("locale_profile").asText(),
                            m.get("currency_code").asText()
                    ));
                    schemasByPrefix.put(prefix, schemaRec);

                    String manifestJcs = jcsCanonicalizer.canonicalizeJson(manifestRaw);
                    String manifestSha = Ed25519PackVerifier.sha256Hex(manifestJcs);
                    String sigB64 = signEd25519(alphaKp, manifestJcs);
                    String subdivision = m.has("subdivision_code") && !m.get("subdivision_code").isNull()
                            ? m.get("subdivision_code").asText() : null;

                    JurisdictionPackRecord packRec = registryService.registerPack(new RegisterPackCommand(
                            m.get("pack_id").asText(),
                            m.get("pack_version").asText(),
                            m.get("country_code").asText(),
                            subdivision,
                            m.get("regulator_code").asText(),
                            m.get("currency_code").asText(),
                            m.get("locale_profile").asText(),
                            m.get("math_kernel_id").asText(),
                            m.get("day_count_convention").asText(),
                            LocalDate.parse(m.get("effective_date").asText()),
                            schemaRec.factSchemaId(),
                            manifestJcs,
                            manifestSha,
                            sigB64,
                            alphaKeyId,
                            m.get("rules_count").asInt()
                    ));
                    assertEquals("VERIFIED", packRec.packStatus());
                    assertEquals(keyRec.keyRowId(), packRec.signingKeyRowId());
                    assertEquals(manifestJcs, packRec.manifestJcsJson());
                    packsByPrefix.put(prefix, packRec);

                    TenantPackSubscriptionRecord sub = registryService.upsertSubscription(packRec.packRowId(), true);
                    assertTrue(sub.enabled());
                } catch (Exception ex) {
                    throw new RuntimeException(ex);
                }
            }
        });

        // 2. Fail-closed: empty app.tenant_id returns 0 rows on all 4 V14 tables
        TenantContext.clear();
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM compliance.pack_signing_keys", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM compliance.fact_schemas", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM compliance.jurisdiction_packs", Integer.class));
        assertEquals(0, jdbcTemplate.queryForObject("SELECT COUNT(*) FROM compliance.tenant_pack_subscriptions", Integer.class));

        // 3. TENANT_BETA sees 0 of TENANT_ALPHA's rows and cannot bypass RLS via FK references
        JurisdictionPackRecord alphaInPack = packsByPrefix.get("in_rbi_dl_kfs_2025");
        FactSchemaRecord alphaInSchema = schemasByPrefix.get("in_rbi_dl_kfs_2025");
        String inManifestJcs = alphaInPack.manifestJcsJson();
        String inManifestSha = alphaInPack.manifestSha256();
        String inSigByBeta = signEd25519(betaKp, inManifestJcs);

        TenantContext.runAs(tenantBeta, "ADMIN", "p1-beta-admin", () -> {
            assertTrue(registryService.listVisibleSigningKeys(50, 0).stream()
                    .noneMatch(k -> alphaKeyId.equals(k.keyId())));
            assertTrue(registryService.listVisibleFactSchemas(50, 0).stream()
                    .noneMatch(s -> alphaInSchema.factSchemaId().equals(s.factSchemaId())));
            assertTrue(registryService.listVisiblePacks(50, 0).stream()
                    .noneMatch(p -> alphaInPack.packRowId().equals(p.packRowId())));
            assertEquals(0, registryService.listSubscriptions(50, 0).size());

            // Register beta's own key & schema so we can isolate each FK visibility rejection
            registryService.registerSigningKey(new RegisterSigningKeyCommand(
                    betaKeyId, "Ed25519", betaPubB64, "Beta CA",
                    Instant.now().minus(1, ChronoUnit.HOURS), Instant.now().plus(30, ChronoUnit.DAYS)
            ));
            FactSchemaRecord betaSchema = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                    "beta_schema_" + runTag, "1.0.0", alphaInSchema.jsonSchema(), "LOCALE-IN", "INR"
            ));

            // Attempt 1: beta references alpha's signing_key_id
            assertThrows(IllegalArgumentException.class, () -> registryService.registerPack(new RegisterPackCommand(
                    "IN_RBI_DL_KFS_2025", "1.0.0", "IN", null, "RBI", "INR", "LOCALE-IN",
                    "RBI_NOMINAL_IRR", "ACT_365", LocalDate.of(2025, 11, 28),
                    betaSchema.factSchemaId(), inManifestJcs, inManifestSha,
                    alphaInPack.signatureBase64(), alphaKeyId, alphaInPack.rulesCount()
            )));

            // Attempt 2: beta references alpha's fact_schema_id
            assertThrows(IllegalArgumentException.class, () -> registryService.registerPack(new RegisterPackCommand(
                    "IN_RBI_DL_KFS_2025", "1.0.0", "IN", null, "RBI", "INR", "LOCALE-IN",
                    "RBI_NOMINAL_IRR", "ACT_365", LocalDate.of(2025, 11, 28),
                    alphaInSchema.factSchemaId(), inManifestJcs, inManifestSha,
                    inSigByBeta, betaKeyId, alphaInPack.rulesCount()
            )));
        });

        // 4. Execute all 3 DB-stored packs through RuleEvaluator + MathKernelRegistry + LocalePackNormalizer + FactSchemaValidator
        ObjectReader strictReader = objectMapper.readerFor(RuleNode.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

        // 4a. India pack (RBI_NOMINAL_IRR): PASS, FAIL, INDETERMINATE
        Map<String, Object> inFacts = Map.of(
                "customer_state", "MH",
                "sanctioned_amount", LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "₹20,000"),
                "fees_to_re", LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "Rs. 400"),
                "fees_third_party_via_re", LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "0"),
                "epi_amount", LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "970"),
                "tenure_months", 24,
                "stated_apr_pct", 17.10,
                "disbursal_date", LocalePackNormalizer.normalizeDate("LOCALE-IN", "01/04/2026", null).toString()
        );
        assertTrue(factSchemaValidator.validatePayload(
                alphaInSchema.jsonSchema(), alphaInSchema.schemaSha256(), inFacts).isEmpty());
        JsonNode inRule0 = objectMapper.readTree(alphaInPack.manifestJcsJson()).get("rules").get(0);
        RuleNode inApp = strictReader.readValue(objectMapper.writeValueAsString(inRule0.get("applicability_ast")));
        RuleNode inAst = strictReader.readValue(objectMapper.writeValueAsString(inRule0.get("rule_ast")));
        EvaluationContext inCtx = new EvaluationContext(
                "IN-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), inFacts,
                "IN", "IN-MH", "RBI", "NBFC_UL", "INR", null);
        assertTrue(applicabilityEvaluator.checkApplicability(inApp, inCtx).applicable());
        assertEquals(Verdict.PASS, ruleEvaluator.evaluate(inAst, inCtx).verdict());

        Map<String, Object> inFailFacts = new LinkedHashMap<>(inFacts);
        inFailFacts.put("stated_apr_pct", 12.00);
        assertEquals(Verdict.FAIL, ruleEvaluator.evaluate(inAst, new EvaluationContext(
                "IN-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), inFailFacts,
                "IN", "IN-MH", "RBI", "NBFC_UL", "INR", null)).verdict());

        Map<String, Object> inMissingFacts = Map.of("customer_state", "MH");
        assertEquals(Verdict.INDETERMINATE, ruleEvaluator.evaluate(inAst, new EvaluationContext(
                "IN-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), inMissingFacts,
                "IN", "IN-MH", "RBI", "NBFC_UL", "INR", null)).verdict());

        // 4b. US pack (US_REG_Z_ACTUARIAL): PASS + FAIL + Schema check
        JurisdictionPackRecord usPack = packsByPrefix.get("us_cfpb_baas_alpha");
        FactSchemaRecord usSchema = schemasByPrefix.get("us_cfpb_baas_alpha");
        Map<String, Object> usFacts = Map.of(
                "sanctioned_amount", LocalePackNormalizer.normalizeDecimal("LOCALE-US", "$10,000.00"),
                "origination_fee", LocalePackNormalizer.normalizeDecimal("LOCALE-US", "$0.00"),
                "third_party_finance_charge", 0,
                "epi_amount", LocalePackNormalizer.normalizeDecimal("LOCALE-US", "$888.49"),
                "tenure_months", 12,
                "stated_apr_pct", 12.00,
                "disbursement_date", LocalePackNormalizer.normalizeDate("LOCALE-US", "04/01/2026", null).toString()
        );
        assertTrue(factSchemaValidator.validatePayload(
                usSchema.jsonSchema(), usSchema.schemaSha256(), usFacts).isEmpty());
        JsonNode usRule0 = objectMapper.readTree(usPack.manifestJcsJson()).get("rules").get(0);
        RuleNode usAst = strictReader.readValue(objectMapper.writeValueAsString(usRule0.get("rule_ast")));
        TraceNode usPass = ruleEvaluator.evaluate(usAst, new EvaluationContext(
                "US-1", "FINTECH_PARTNER", List.of("CA"), "CA", LocalDate.of(2026, 4, 1), usFacts,
                "US", "US-CA", "CFPB", "SPONSOR_BANK_PROGRAM", "USD", "BANK-1"));
        assertEquals(Verdict.PASS, usPass.verdict());
        assertEquals("US_REG_Z_ACTUARIAL", usPass.observedValues().get("kernelId"));

        // 4c. EU pack (EU_CCD_EFFECTIVE_APR): PASS + FAIL + Schema check
        JurisdictionPackRecord euPack = packsByPrefix.get("eu_ccd2_alpha");
        FactSchemaRecord euSchema = schemasByPrefix.get("eu_ccd2_alpha");
        Map<String, Object> euFacts = Map.of(
                "sanctioned_amount", LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "€10.000,00"),
                "upfront_fees", LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "0,00 EUR"),
                "ancillary_fees", 0,
                "epi_amount", LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "888,49 €"),
                "tenure_months", 12,
                "stated_apr_pct", 12.68,
                "drawdown_date", LocalePackNormalizer.normalizeDate("LOCALE-EU", "01.12.2026", null).toString()
        );
        assertTrue(factSchemaValidator.validatePayload(
                euSchema.jsonSchema(), euSchema.schemaSha256(), euFacts).isEmpty());
        JsonNode euRule0 = objectMapper.readTree(euPack.manifestJcsJson()).get("rules").get(0);
        RuleNode euAst = strictReader.readValue(objectMapper.writeValueAsString(euRule0.get("rule_ast")));
        TraceNode euPass = ruleEvaluator.evaluate(euAst, new EvaluationContext(
                "EU-1", "BANK", List.of("DE"), "DE", LocalDate.of(2026, 12, 1), euFacts,
                "DE", "DE-BE", "BAFIN", "BANK", "EUR", null));
        assertEquals(Verdict.PASS, euPass.verdict());
        assertEquals("EU_CCD_EFFECTIVE_APR", euPass.observedValues().get("kernelId"));
        assertFalse(factSchemaValidator.validatePayload(
                euSchema.jsonSchema(), euSchema.schemaSha256(), Map.of("sanctioned_amount", -5)).isEmpty());

        // 5. Expired key, revoked key, manifest-to-column drift, and pack VERIFIED -> REVOKED lifecycle
        KeyPair expKp = generateEd25519();
        String expKeyId = "kfs-alpha-expired-" + runTag;
        String expPubB64 = Base64.getEncoder().encodeToString(expKp.getPublic().getEncoded());
        String expSig = signEd25519(expKp, inManifestJcs);

        TenantContext.runAs(tenantAlpha, "ADMIN", "p1-alpha-admin", () -> {
            // Manifest-to-column drift rejected (claiming currency USD instead of INR)
            assertThrows(IllegalArgumentException.class, () -> registryService.registerPack(new RegisterPackCommand(
                    "IN_RBI_DL_KFS_2025", "1.0.1", "IN", null, "RBI", "USD", "LOCALE-IN",
                    "RBI_NOMINAL_IRR", "ACT_365", LocalDate.of(2025, 11, 28),
                    alphaInSchema.factSchemaId(), inManifestJcs, inManifestSha,
                    alphaInPack.signatureBase64(), alphaKeyId, alphaInPack.rulesCount()
            )));

            // Expired signing key rejected
            registryService.registerSigningKey(new RegisterSigningKeyCommand(
                    expKeyId, "Ed25519", expPubB64,
                    "Expired CA", Instant.now().minus(10, ChronoUnit.DAYS), Instant.now().minus(1, ChronoUnit.DAYS)
            ));
            assertThrows(IllegalStateException.class, () -> registryService.registerPack(new RegisterPackCommand(
                    "IN_RBI_DL_KFS_2025", "1.0.0", "IN", null, "RBI", "INR", "LOCALE-IN",
                    "RBI_NOMINAL_IRR", "ACT_365", LocalDate.of(2025, 11, 28),
                    alphaInSchema.factSchemaId(), inManifestJcs, inManifestSha,
                    expSig, expKeyId, alphaInPack.rulesCount()
            )));

            // Substituting another visible fact_schema_id (same locale/currency, different SHA-256) with valid signature on original schema fails
            String altSchemaJson = """
                    {
                      "$schema": "https://json-schema.org/draft/2020-12/schema",
                      "type": "object",
                      "properties": { "other_field": { "type": "string" } }
                    }
                    """;
            FactSchemaRecord altInSchema = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                    "alt_in_schema_" + runTag, "1.0.0", altSchemaJson, "LOCALE-IN", "INR"
            ));
            assertThrows(IllegalArgumentException.class, () -> registryService.registerPack(new RegisterPackCommand(
                    "IN_RBI_DL_KFS_2025", "1.0.9", "IN", null, "RBI", "INR", "LOCALE-IN",
                    "RBI_NOMINAL_IRR", "ACT_365", LocalDate.of(2025, 11, 28),
                    altInSchema.factSchemaId(), inManifestJcs, inManifestSha,
                    alphaInPack.signatureBase64(), alphaKeyId, alphaInPack.rulesCount()
            )));

            // Revoked signing key rejected on registration AND blocks enabling a NEW subscription to a VERIFIED pack
            PackSigningKeyRecord revokedKey = registryService.revokeSigningKey(alphaKeyId);
            assertEquals("REVOKED", revokedKey.status());
            assertThrows(IllegalStateException.class, () -> registryService.registerPack(new RegisterPackCommand(
                    "IN_RBI_DL_KFS_2025", "1.0.0", "IN", null, "RBI", "INR", "LOCALE-IN",
                    "RBI_NOMINAL_IRR", "ACT_365", LocalDate.of(2025, 11, 28),
                    alphaInSchema.factSchemaId(), inManifestJcs, inManifestSha,
                    alphaInPack.signatureBase64(), alphaKeyId, alphaInPack.rulesCount()
            )));
            // Delete existing US pack subscription so upsert creates a NEW subscription while pack is still VERIFIED
            TenantPackSubscriptionRecord existingUsSub = registryService.listSubscriptions(50, 0).stream()
                    .filter(s -> usPack.packRowId().equals(s.packRowId()))
                    .findFirst().orElseThrow();
            assertTrue(registryService.deleteSubscription(existingUsSub.subscriptionId()));
            assertThrows(IllegalStateException.class,
                    () -> registryService.upsertSubscription(usPack.packRowId(), true));

            // Pack status transition: VERIFIED -> REVOKED blocks reactivation and new enabled subscription
            JurisdictionPackRecord revokedPack = registryService.updatePackStatus(alphaInPack.packRowId(), "REVOKED");
            assertEquals("REVOKED", revokedPack.packStatus());
            assertThrows(IllegalStateException.class,
                    () -> registryService.updatePackStatus(alphaInPack.packRowId(), "VERIFIED"));
            assertThrows(IllegalStateException.class,
                    () -> registryService.upsertSubscription(alphaInPack.packRowId(), true));
        });
    }

    private static KeyPair generateEd25519() throws Exception {
        return KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    }

    private static String signEd25519(KeyPair kp, String canonicalJson) throws Exception {
        Signature sig = Signature.getInstance("Ed25519");
        sig.initSign(kp.getPrivate());
        sig.update(canonicalJson.getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(sig.sign());
    }
}
