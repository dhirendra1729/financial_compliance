package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.packs.Ed25519PackVerifier;
import com.kfs.packs.FactSchemaValidator;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.ruleset.RulePackLoaderService;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.LocalDate;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.error.YAMLException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

class Ed25519PackVerifierAndSchemaTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JcsCanonicalizer jcs = new JcsCanonicalizer(objectMapper);
    private final Ed25519PackVerifier verifier = new Ed25519PackVerifier(jcs);
    private final FactSchemaValidator schemaValidator = new FactSchemaValidator(jcs);
    private final RuleEvaluator evaluator = new RuleEvaluator(new CelLeafEvaluator(), 32, true);
    private final RuleApplicabilityEvaluator appEvaluator = new RuleApplicabilityEvaluator(evaluator);

    @Test
    void testEd25519VerifyAndFailClosedChecks() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("Ed25519");
        KeyPair kp = kpg.generateKeyPair();
        String pubB64 = Base64.getEncoder().encodeToString(kp.getPublic().getEncoded());
        String fingerprint = verifier.computeSpkiFingerprintSha256(pubB64);

        String manifestJcs = jcs.canonicalizeJson("""
                {"pack_version":"1.0.0","pack_id":"TEST_PACK","rules_count":0}
                """);
        String manifestSha = Ed25519PackVerifier.sha256Hex(manifestJcs);

        Signature sig = Signature.getInstance("Ed25519");
        sig.initSign(kp.getPrivate());
        sig.update(manifestJcs.getBytes(StandardCharsets.UTF_8));
        String sigB64 = Base64.getEncoder().encodeToString(sig.sign());

        Ed25519PackVerifier.VerificationResult ok = verifier.verify(
                "Ed25519", pubB64, fingerprint, manifestJcs, manifestSha, sigB64);
        assertEquals(fingerprint, ok.keyFingerprintSha256());
        assertEquals(manifestSha, ok.manifestSha256());

        // Algorithm confusion rejected
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("RSA", pubB64, fingerprint, manifestJcs, manifestSha, sigB64));
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("NONE", pubB64, fingerprint, manifestJcs, manifestSha, sigB64));
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("ed25519", pubB64, fingerprint, manifestJcs, manifestSha, sigB64));

        // Non-canonical whitespace rejected
        String nonCanonical = "{ \"pack_id\": \"TEST_PACK\", \"pack_version\": \"1.0.0\", \"rules_count\": 0 }";
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, fingerprint, nonCanonical,
                        Ed25519PackVerifier.sha256Hex(nonCanonical), sigB64));

        // Non-canonical key ordering (compact JSON, wrong RFC 8785 lexicographical order) rejected
        String wrongKeyOrder = "{\"rules_count\":0,\"pack_id\":\"TEST_PACK\",\"pack_version\":\"1.0.0\"}";
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, fingerprint, wrongKeyOrder,
                        Ed25519PackVerifier.sha256Hex(wrongKeyOrder), sigB64));

        // Tampered manifest bytes rejected (both with original digest and recomputed digest)
        String tamperedManifestJcs = jcs.canonicalizeJson("""
                {"pack_version":"1.0.0","pack_id":"TEST_PACK","rules_count":99}
                """);
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, fingerprint, tamperedManifestJcs, manifestSha, sigB64));
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, fingerprint, tamperedManifestJcs,
                        Ed25519PackVerifier.sha256Hex(tamperedManifestJcs), sigB64));

        // Unknown / untrusted signing key rejected
        KeyPair otherKp = kpg.generateKeyPair();
        String otherPubB64 = Base64.getEncoder().encodeToString(otherKp.getPublic().getEncoded());
        String otherFingerprint = verifier.computeSpkiFingerprintSha256(otherPubB64);
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", otherPubB64, otherFingerprint, manifestJcs, manifestSha, sigB64));
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, otherFingerprint, manifestJcs, manifestSha, sigB64));

        // Tampered digest / signature / key / blank rejected
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, fingerprint, manifestJcs, "0".repeat(64), sigB64));
        byte[] badSig = Base64.getDecoder().decode(sigB64);
        badSig[0] ^= 0x01;
        String tamperedSigB64 = Base64.getEncoder().encodeToString(badSig);
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", pubB64, fingerprint, manifestJcs, manifestSha, tamperedSigB64));
        assertThrows(IllegalArgumentException.class, () ->
                verifier.verify("Ed25519", "", fingerprint, manifestJcs, manifestSha, sigB64));
    }

    @Test
    void testFactSchemaValidatorBlocksExternalRefsAndSsrf() {
        String ssrfHttp = """
                {
                  "$schema": "https://json-schema.org/draft/2020-12/schema",
                  "type": "object",
                  "properties": {
                    "x": { "$ref": "https://evil.example/schema.json" }
                  }
                }
                """;
        assertThrows(IllegalArgumentException.class, () -> schemaValidator.validateSchemaDefinition(ssrfHttp));

        String ssrfFile = """
                {
                  "$schema": "https://json-schema.org/draft/2020-12/schema",
                  "type": "object",
                  "$dynamicRef": "file:///etc/passwd"
                }
                """;
        assertThrows(IllegalArgumentException.class, () -> schemaValidator.validateSchemaDefinition(ssrfFile));

        String ssrfRecursive = """
                {
                  "$schema": "https://json-schema.org/draft/2020-12/schema",
                  "type": "object",
                  "$recursiveRef": "http://169.254.169.254/latest/meta-data/"
                }
                """;
        assertThrows(IllegalArgumentException.class, () -> schemaValidator.validateSchemaDefinition(ssrfRecursive));

        // Excessive nesting depth (>32) rejected
        StringBuilder deep = new StringBuilder();
        for (int i = 0; i < 40; i++) {
            deep.append("{\"properties\":{\"a\":");
        }
        deep.append("{\"type\":\"string\"}");
        for (int i = 0; i < 40; i++) {
            deep.append("}}");
        }
        assertThrows(IllegalArgumentException.class, () -> schemaValidator.validateSchemaDefinition(deep.toString()));

        // Local fragment $ref is allowed
        String localRef = """
                {
                  "$schema": "https://json-schema.org/draft/2020-12/schema",
                  "type": "object",
                  "$defs": { "amt": { "type": "number", "minimum": 0 } },
                  "properties": { "principal": { "$ref": "#/$defs/amt" } }
                }
                """;
        FactSchemaValidator.ValidatedSchema validated = schemaValidator.validateSchemaDefinition(localRef);
        assertTrue(schemaValidator.validatePayload(localRef, validated.sha256Hex(), Map.of("principal", 5000)).isEmpty());
        assertEquals(1, schemaValidator.validatePayload(localRef, validated.sha256Hex(), Map.of("principal", -1)).size());
    }

    @Test
    void testStarterCatalogPacksValidateAndExecuteOnSameEngineBinary() throws Exception {
        ObjectReader strictReader = objectMapper.readerFor(RuleNode.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

        List<String> prefixes = List.of("in_rbi_dl_kfs_2025", "us_cfpb_baas_alpha", "eu_ccd2_alpha");
        for (String prefix : prefixes) {
            String schemaJson = Files.readString(Path.of("../../rule-packs/catalog/" + prefix + ".schema.json"));
            FactSchemaValidator.ValidatedSchema validated = schemaValidator.validateSchemaDefinition(schemaJson);
            assertEquals(64, validated.sha256Hex().length());

            String manifestJson = Files.readString(Path.of("../../rule-packs/catalog/" + prefix + ".manifest.json"));
            JsonNode manifest = objectMapper.readTree(manifestJson);
            assertEquals(manifest.get("rules_count").asInt(), manifest.get("rules").size());
            for (JsonNode rule : manifest.get("rules")) {
                strictReader.readValue(objectMapper.writeValueAsString(rule.get("applicability_ast")));
                strictReader.readValue(objectMapper.writeValueAsString(rule.get("rule_ast")));
            }
        }

        // Execute RBI pack rule (RBI_NOMINAL_IRR) via 6D EvaluationContext
        JsonNode inManifest = objectMapper.readTree(
                Files.readString(Path.of("../../rule-packs/catalog/in_rbi_dl_kfs_2025.manifest.json")));
        JsonNode inRule = inManifest.get("rules").get(0);
        RuleNode inApp = strictReader.readValue(objectMapper.writeValueAsString(inRule.get("applicability_ast")));
        RuleNode inAst = strictReader.readValue(objectMapper.writeValueAsString(inRule.get("rule_ast")));
        EvaluationContext inCtx = new EvaluationContext(
                "RE-IN-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of(
                        "sanctioned_amount", 20000,
                        "fees_to_re", 400,
                        "fees_third_party_via_re", 0,
                        "epi_amount", 970,
                        "tenure_months", 24,
                        "stated_apr_pct", 17.10
                ),
                "IN", "IN-MH", "RBI", "NBFC_UL", "INR", null
        );
        assertTrue(appEvaluator.checkApplicability(inApp, inCtx).applicable());
        TraceNode inTrace = evaluator.evaluate(inAst, inCtx);
        assertEquals(Verdict.PASS, inTrace.verdict());
        assertEquals("RBI_NOMINAL_IRR", inTrace.observedValues().get("kernelId"));

        // Execute US pack rule (US_REG_Z_ACTUARIAL) via same engine binary
        JsonNode usManifest = objectMapper.readTree(
                Files.readString(Path.of("../../rule-packs/catalog/us_cfpb_baas_alpha.manifest.json")));
        JsonNode usRule = usManifest.get("rules").get(0);
        RuleNode usApp = strictReader.readValue(objectMapper.writeValueAsString(usRule.get("applicability_ast")));
        RuleNode usAst = strictReader.readValue(objectMapper.writeValueAsString(usRule.get("rule_ast")));
        EvaluationContext usCtx = new EvaluationContext(
                "BAAS-US-1", "FINTECH_PARTNER", List.of("CA"), "CA", LocalDate.of(2026, 4, 1),
                Map.of(
                        "sanctioned_amount", 10000,
                        "origination_fee", 0,
                        "third_party_finance_charge", 0,
                        "epi_amount", 888.49,
                        "tenure_months", 12,
                        "stated_apr_pct", 12.00
                ),
                "US", "US-CA", "CFPB", "SPONSOR_BANK_PROGRAM", "USD", "SPONSOR-BANK-1"
        );
        assertTrue(appEvaluator.checkApplicability(usApp, usCtx).applicable());
        TraceNode usTrace = evaluator.evaluate(usAst, usCtx);
        assertEquals(Verdict.PASS, usTrace.verdict());
        assertEquals("US_REG_Z_ACTUARIAL", usTrace.observedValues().get("kernelId"));

        // Execute EU pack rule (EU_CCD_EFFECTIVE_APR) via same engine binary
        JsonNode euManifest = objectMapper.readTree(
                Files.readString(Path.of("../../rule-packs/catalog/eu_ccd2_alpha.manifest.json")));
        JsonNode euRule = euManifest.get("rules").get(0);
        RuleNode euApp = strictReader.readValue(objectMapper.writeValueAsString(euRule.get("applicability_ast")));
        RuleNode euAst = strictReader.readValue(objectMapper.writeValueAsString(euRule.get("rule_ast")));
        EvaluationContext euCtx = new EvaluationContext(
                "EU-FIN-1", "CREDIT_INSTITUTION", List.of("DE"), "DE", LocalDate.of(2026, 12, 1),
                Map.of(
                        "sanctioned_amount", 10000,
                        "upfront_fees", 0,
                        "ancillary_fees", 0,
                        "epi_amount", 888.49,
                        "tenure_months", 12,
                        "stated_apr_pct", 12.68
                ),
                "DE", "DE-BE", "BAFIN", "BANK", "EUR", null
        );
        assertTrue(appEvaluator.checkApplicability(euApp, euCtx).applicable());
        TraceNode euTrace = evaluator.evaluate(euAst, euCtx);
        assertEquals(Verdict.PASS, euTrace.verdict());
        assertEquals("EU_CCD_EFFECTIVE_APR", euTrace.observedValues().get("kernelId"));
    }

    @Test
    void testRulePackLoaderRejectsYamlAliasBombDuplicateKeysAndDeepNesting() throws Exception {
        RulePackLoaderService loader = new RulePackLoaderService(null, null, objectMapper);
        Path rulePacksDir = Path.of("../../rule-packs").toRealPath();
        String suffix = UUID.randomUUID().toString().substring(0, 8);

        // 1. Billion-laughs alias expansion bomb (exceeds maxAliasesForCollections=50)
        Path aliasBomb = rulePacksDir.resolve(".tmp_alias_bomb_" + suffix + ".yaml");
        String manyAliases = "[" + String.join(", ", java.util.Collections.nCopies(55, "*a")) + "]";
        String aliasYaml = """
                issuer: RBI
                jurisdiction: IN
                domainPack: TEST
                effectiveDate: "2026-01-01"
                a: &a ["x", "x"]
                rules: %s
                """.formatted(manyAliases);
        // 2. Duplicate key (allowDuplicateKeys=false)
        Path dupKey = rulePacksDir.resolve(".tmp_dup_key_" + suffix + ".yaml");
        String dupYaml = """
                issuer: RBI
                issuer: EVIL
                rules: []
                """;
        // 3. Nesting depth > 32 (nestingDepthLimit=32)
        Path deepNest = rulePacksDir.resolve(".tmp_deep_" + suffix + ".yaml");
        String deepYaml = "rules: " + "[".repeat(45) + "1" + "]".repeat(45) + "\n";

        try {
            Files.writeString(aliasBomb, aliasYaml, StandardCharsets.UTF_8);
            assertThrows(YAMLException.class, () ->
                    loader.loadPack(Path.of("rule-packs/" + aliasBomb.getFileName()), false, null, null));

            Files.writeString(dupKey, dupYaml, StandardCharsets.UTF_8);
            assertThrows(YAMLException.class, () ->
                    loader.loadPack(Path.of("rule-packs/" + dupKey.getFileName()), false, null, null));

            Files.writeString(deepNest, deepYaml, StandardCharsets.UTF_8);
            assertThrows(YAMLException.class, () ->
                    loader.loadPack(Path.of("rule-packs/" + deepNest.getFileName()), false, null, null));
        } finally {
            Files.deleteIfExists(aliasBomb);
            Files.deleteIfExists(dupKey);
            Files.deleteIfExists(deepNest);
        }
    }
}
