package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.cases.ExceptionCaseRecord;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.NonWaivableRuleException;
import com.kfs.cases.WaiverService;
import com.kfs.cases.WaiverService.RequestWaiverCommand;
import com.kfs.packs.Ed25519PackVerifier;
import com.kfs.packs.JurisdictionPackRegistryService;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterFactSchemaCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterPackCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterSigningKeyCommand;
import com.kfs.packs.JurisdictionPackRepository.FactSchemaRecord;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.PackFixtureVerifier;
import com.kfs.packs.PackFixtureVerifier.FixtureContext;
import com.kfs.packs.PackFixtureVerifier.GoldenFixture;
import com.kfs.packs.PackInstallService;
import com.kfs.packs.PackInstallService.PackInstallResult;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleVersionRecord;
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
import java.util.ArrayList;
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

@Tag("integration")
@SpringBootTest
class Phase1fIndiaPacksIntegrationTest {

    @Autowired
    @Qualifier("rawDataSource")
    private DataSource rawDataSource;

    @Autowired
    private JurisdictionPackRegistryService registryService;

    @Autowired
    private PackInstallService packInstallService;

    @Autowired
    private PackFixtureVerifier fixtureVerifier;

    @Autowired
    private RuleLifecycleService ruleLifecycleService;

    @Autowired
    private ExceptionCaseService exceptionCaseService;

    @Autowired
    private WaiverService waiverService;

    @Autowired
    private JcsCanonicalizer jcsCanonicalizer;

    @Autowired
    private ObjectMapper objectMapper;

    private String runTag;
    private String tenantId;
    private final List<String> stagedRuleIds = new ArrayList<>();

    @BeforeEach
    void setup() {
        runTag = UUID.randomUUID().toString().substring(0, 8);
        tenantId = "P1F_INDIA_" + runTag;
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        JdbcTemplate privileged = new JdbcTemplate(rawDataSource);
        privileged.update("DELETE FROM compliance.tenant_pack_subscriptions WHERE tenant_id = ?", tenantId);
        privileged.update("DELETE FROM compliance.jurisdiction_packs WHERE tenant_id = ?", tenantId);
        privileged.update("DELETE FROM compliance.fact_schemas WHERE tenant_id = ?", tenantId);
        privileged.update("DELETE FROM compliance.pack_signing_keys WHERE tenant_id = ?", tenantId);
        for (String rid : stagedRuleIds) {
            privileged.update("DELETE FROM compliance.rule_versions WHERE rule_id = ? AND tenant_id = ?", rid, tenantId);
        }
        privileged.update("DELETE FROM audit.tessera_outbox WHERE tenant_id = ?", tenantId);
    }

    @Test
    void installsAllFourIndiaPacksAsReviewPendingWithGovernanceAndBlocksSelfApprovalAndWaivers() throws Exception {
        KeyPair kp = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        String pubB64 = Base64.getEncoder().encodeToString(kp.getPublic().getEncoded());
        String keyId = "p1f-in-ca-" + runTag;

        List<String> prefixes = List.of(
                "in_rbi_dl_kfs_2025",
                "in_state_mla_shops",
                "in_rbi_papg_colend",
                "in_meity_dpdp_2025"
        );

        TenantContext.runAs(tenantId, "ADMIN", "pack-installer-1", () -> {
            registryService.registerSigningKey(new RegisterSigningKeyCommand(
                    keyId, "Ed25519", pubB64, "India Pack CA",
                    Instant.now().minus(1, ChronoUnit.HOURS),
                    Instant.now().plus(30, ChronoUnit.DAYS)
            ));

            for (String prefix : prefixes) {
                try {
                    Path base = Path.of("../../rule-packs/catalog");
                    String schemaRaw = Files.readString(base.resolve(prefix + ".schema.json"), StandardCharsets.UTF_8);
                    String manifestRaw = Files.readString(base.resolve(prefix + ".manifest.json"), StandardCharsets.UTF_8);
                    String fixturesRaw = Files.readString(base.resolve(prefix + ".fixtures.json"), StandardCharsets.UTF_8);
                    JsonNode m = objectMapper.readTree(manifestRaw);

                    FactSchemaRecord schemaRec = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                            prefix + "_" + runTag, "1.0.0", schemaRaw,
                            m.get("locale_profile").asText(), m.get("currency_code").asText()
                    ));
                    String manifestJcs = jcsCanonicalizer.canonicalizeJson(manifestRaw);
                    String manifestSha = Ed25519PackVerifier.sha256Hex(manifestJcs);
                    Signature sig = Signature.getInstance("Ed25519");
                    sig.initSign(kp.getPrivate());
                    sig.update(manifestJcs.getBytes(StandardCharsets.UTF_8));
                    String sigB64 = Base64.getEncoder().encodeToString(sig.sign());

                    JurisdictionPackRecord packRec = registryService.registerPack(new RegisterPackCommand(
                            m.get("pack_id").asText(),
                            m.get("pack_version").asText(),
                            m.get("country_code").asText(),
                            null,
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
                            keyId,
                            m.get("rules_count").asInt()
                    ));

                    // Failing fixture aborts installation fail-closed
                    List<GoldenFixture> badFixture = List.of(new GoldenFixture(
                            "bad-1",
                            m.get("rules").get(0).get("rule_id").asText(),
                            new FixtureContext("C1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 6, 1),
                                    "IN", "IN-MH", "RBI", "NBFC_ML", "INR", null),
                            Map.of("customer_state", "MH"),
                            "PASS",
                            false
                    ));
                    assertThrows(IllegalStateException.class,
                            () -> packInstallService.installPack(packRec.packRowId(), badFixture));

                    // Full valid golden fixtures install all rules strictly as REVIEW_PENDING
                    List<GoldenFixture> fixtures = fixtureVerifier.parseFixturesJson(fixturesRaw);
                    PackInstallResult installed = packInstallService.installPack(packRec.packRowId(), fixtures);
                    assertTrue(installed.fixtureReport().allPassed());
                    assertEquals(m.get("rules_count").asInt(), installed.stagedRuleIds().size());
                    stagedRuleIds.addAll(installed.stagedRuleIds());

                    // Maker-Checker guard: installer cannot self-approve staged rule
                    UUID firstVersionId = installed.stagedRuleVersionIds().getFirst();
                    RuleVersionRecord staged = ruleLifecycleService.getReviewQueue().stream()
                            .filter(rv -> firstVersionId.equals(rv.ruleVersionId()))
                            .findFirst().orElseThrow();
                    assertEquals("REVIEW_PENDING", staged.status());
                    assertThrows(MakerCheckerViolationException.class,
                            () -> ruleLifecycleService.approveVersion(firstVersionId, "pack-installer-1", "self"));
                } catch (RuntimeException re) {
                    throw re;
                } catch (Exception ex) {
                    throw new RuntimeException(ex);
                }
            }

            // Confirm non-waivable governance propagated to compliance.rules and rejects waivers
            ExceptionCaseRecord nonWaivableCase = exceptionCaseService.openOrDeduplicateCase(
                    "GATE_DECISION", UUID.randomUUID(), "NBFC-P1F",
                    "IN-RBI-KFS-APR-01", 1, "FAIL", "APR mismatch on non-waivable rule"
            );
            assertEquals("CRITICAL", nonWaivableCase.severity());
            assertEquals(false, nonWaivableCase.waivable());
            assertThrows(NonWaivableRuleException.class, () -> waiverService.requestWaiver(new RequestWaiverCommand(
                    nonWaivableCase.caseId(), "NBFC-P1F",
                    "Trying to waive mandatory APR parity",
                    "Manual review by committee",
                    Instant.now().plus(7, ChronoUnit.DAYS)
            )));
        });

        assertEquals(23, stagedRuleIds.size());
    }
}

