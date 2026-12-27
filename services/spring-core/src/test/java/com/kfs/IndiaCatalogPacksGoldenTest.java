package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.packs.Ed25519PackVerifier;
import com.kfs.packs.FactSchemaValidator;
import com.kfs.packs.FactSchemaValidator.ValidatedSchema;
import com.kfs.packs.PackFixtureVerifier;
import com.kfs.packs.PackFixtureVerifier.FixtureVerificationReport;
import com.kfs.packs.PackFixtureVerifier.GoldenFixture;
import com.kfs.privacy.JcsCanonicalizer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class IndiaCatalogPacksGoldenTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JcsCanonicalizer jcs = new JcsCanonicalizer(objectMapper);
    private final Ed25519PackVerifier packVerifier = new Ed25519PackVerifier(jcs);
    private final FactSchemaValidator schemaValidator = new FactSchemaValidator(jcs);
    private final RuleEvaluator ruleEvaluator = new RuleEvaluator(new CelLeafEvaluator(), 32, true);
    private final RuleApplicabilityEvaluator appEvaluator = new RuleApplicabilityEvaluator(ruleEvaluator);
    private final PackFixtureVerifier fixtureVerifier = new PackFixtureVerifier(
            ruleEvaluator, appEvaluator, schemaValidator, objectMapper);

    @Test
    void allFourIndiaPacksVerifyCryptographicallyAndPass100PercentGoldenFixtures() throws Exception {
        List<String> indiaPrefixes = List.of(
                "in_rbi_dl_kfs_2025",
                "in_state_mla_shops",
                "in_rbi_papg_colend",
                "in_meity_dpdp_2025"
        );
        KeyPair kp = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        String pubB64 = Base64.getEncoder().encodeToString(kp.getPublic().getEncoded());
        String fp = packVerifier.computeSpkiFingerprintSha256(pubB64);

        int totalRules = 0;
        int totalFixtures = 0;

        for (String prefix : indiaPrefixes) {
            Path base = Path.of("../../rule-packs/catalog");
            String schemaRaw = Files.readString(base.resolve(prefix + ".schema.json"), StandardCharsets.UTF_8);
            String manifestRaw = Files.readString(base.resolve(prefix + ".manifest.json"), StandardCharsets.UTF_8);
            String fixturesRaw = Files.readString(base.resolve(prefix + ".fixtures.json"), StandardCharsets.UTF_8);

            // 1. Validate Draft 2020-12 schema & exact RFC 8785 JCS SHA-256 binding
            ValidatedSchema validatedSchema = schemaValidator.validateSchemaDefinition(schemaRaw);
            JsonNode manifestNode = objectMapper.readTree(manifestRaw);
            assertEquals(
                    validatedSchema.sha256Hex(),
                    manifestNode.get("fact_schema_sha256").asText(),
                    "fact_schema_sha256 mismatch for " + prefix
            );
            assertEquals(
                    "ENGINEERING_DRAFT_PENDING_COUNSEL",
                    manifestNode.get("legal_review_status").asText(),
                    "Expected legal_review_status disclaimer on " + prefix
            );
            assertEquals(manifestNode.get("rules_count").asInt(), manifestNode.get("rules").size());
            totalRules += manifestNode.get("rules").size();

            // 2. Canonicalize manifest via JCS, sign with Ed25519, and verify signature
            String manifestJcs = jcs.canonicalizeJson(manifestRaw);
            String manifestSha = Ed25519PackVerifier.sha256Hex(manifestJcs);
            Signature sig = Signature.getInstance("Ed25519");
            sig.initSign(kp.getPrivate());
            sig.update(manifestJcs.getBytes(StandardCharsets.UTF_8));
            String sigB64 = Base64.getEncoder().encodeToString(sig.sign());

            Ed25519PackVerifier.VerificationResult sigRes = packVerifier.verify(
                    "Ed25519", pubB64, fp, manifestJcs, manifestSha, sigB64);
            assertEquals(manifestSha, sigRes.manifestSha256());

            // 3. Execute 100% of golden fixtures (PASS, FAIL, INDETERMINATE, NOT_APPLICABLE_EXEMPT)
            List<GoldenFixture> fixtures = fixtureVerifier.parseFixturesJson(fixturesRaw);
            assertTrue(fixtures.size() >= 10, "Expected comprehensive fixtures for " + prefix);
            FixtureVerificationReport report = fixtureVerifier.verify(
                    manifestJcs, schemaRaw, validatedSchema.sha256Hex(), fixtures);
            assertTrue(
                    report.allPassed(),
                    "Fixture failures in " + prefix + ": " + report.failures()
            );
            assertEquals(1.0, report.passRate(), 0.0001);
            totalFixtures += report.totalFixtures();
        }

        assertEquals(23, totalRules, "Expected 7 + 6 + 5 + 5 = 23 India commercial pack rules");
        assertTrue(totalFixtures >= 50, "Expected >= 50 total golden fixtures across India packs");
    }

    @Test
    void globalAlphaPacksStillValidateCleanly() throws Exception {
        for (String prefix : List.of("us_cfpb_baas_alpha", "eu_ccd2_alpha")) {
            Path base = Path.of("../../rule-packs/catalog");
            String schemaRaw = Files.readString(base.resolve(prefix + ".schema.json"), StandardCharsets.UTF_8);
            String manifestRaw = Files.readString(base.resolve(prefix + ".manifest.json"), StandardCharsets.UTF_8);
            ValidatedSchema validated = schemaValidator.validateSchemaDefinition(schemaRaw);
            JsonNode manifestNode = objectMapper.readTree(manifestRaw);
            assertEquals(validated.sha256Hex(), manifestNode.get("fact_schema_sha256").asText());
        }
    }
}

