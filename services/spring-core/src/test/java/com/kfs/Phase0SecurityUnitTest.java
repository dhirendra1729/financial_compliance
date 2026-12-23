package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.client.PythonLlmClient;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.CustomerIdentityVaultService.DecryptedIdentity;
import com.kfs.privacy.CustomerIdentityVaultService.VaultedIdentityReceipt;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.ruleset.RuleRepository;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.AuthController;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.TenantContext;
import com.kfs.security.TenantRlsDataSource;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.context.SecurityContextHolder;
import tools.jackson.databind.ObjectMapper;

class Phase0SecurityUnitTest {

    @AfterEach
    void clearContexts() {
        TenantContext.clear();
        SecurityContextHolder.clearContext();
    }

    @Test
    void authPropertiesFailFastWhenProdProfileRunsWithDevMode() {
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        KfsAuthProperties props = new KfsAuthProperties(prodEnv);
        props.setMode("dev");

        IllegalStateException ex = assertThrows(IllegalStateException.class, props::validateStartupConfiguration);
        assertTrue(ex.getMessage().contains("kfs.auth.mode=dev"));

        // OIDC mode in prod requires oidcAudience
        props.setMode("oidc");
        props.setOidcIssuerUri("https://idp.example.com/realms/kfs");
        IllegalStateException missingAud = assertThrows(IllegalStateException.class, props::validateStartupConfiguration);
        assertTrue(missingAud.getMessage().contains("oidc-audience"));

        // OIDC mode with issuer URI and audience succeeds in prod
        props.setOidcAudience("kfs-spring-core");
        props.validateStartupConfiguration();
        assertTrue(props.isOidcMode());

        // Dev token endpoint refuses issuance in OIDC mode
        DevJwtService devJwtService = new DevJwtService(props);
        AuthController authController = new AuthController(props, devJwtService);
        assertTrue(authController.getAuthMode().personas().isEmpty());
        assertThrows(AccessDeniedException.class, () ->
                authController.issueDevToken(new AuthController.DevTokenRequest("officer-alpha", null, null, null, null, null)));
    }

    @Test
    void makerCheckerBlocksSelfApprovalAndAllowsIndependentApprover() {
        RuleRepository repo = mock(RuleRepository.class);
        ObjectMapper mapper = new ObjectMapper();
        RuleCacheService cache = new RuleCacheService(repo, mapper);
        RuleEvaluator eval = new RuleEvaluator(new CelLeafEvaluator(), 32, false);
        RuleApplicabilityEvaluator appEval = new RuleApplicabilityEvaluator(eval);
        PythonLlmClient python = mock(PythonLlmClient.class);
        AuditLedgerService audit = mock(AuditLedgerService.class);
        KnowledgeBaseService kb = mock(KnowledgeBaseService.class);

        RuleLifecycleService service = new RuleLifecycleService(
                repo, cache, appEval, eval, python, audit, kb, mapper
        );

        UUID vid = UUID.randomUUID();
        String simpleAst = "{\"op\":\"PRESENT\",\"nodeId\":\"p1\",\"fieldPath\":\"x\"}";
        RuleVersionRecord draftedByOfficer = new RuleVersionRecord(
                vid, "R-MC-1", "RBI", "IN", "KFS", "Test Rule", 1, "REVIEW_PENDING",
                LocalDate.of(2026, 1, 1), null, null, "ORIGINAL", "Para 1", "Source",
                simpleAst, simpleAst, "sha", "[]", "{}", null, null, null,
                "TENANT_ALPHA", "officer-alpha", null
        );
        RuleVersionRecord approvedByPeer = new RuleVersionRecord(
                vid, "R-MC-1", "RBI", "IN", "KFS", "Test Rule", 1, "APPROVED",
                LocalDate.of(2026, 1, 1), null, null, "ORIGINAL", "Para 1", "Source",
                simpleAst, simpleAst, "sha", "[]", "{}", "approver-alpha", Instant.now(), "Verified",
                "TENANT_ALPHA", "officer-alpha", null
        );

        when(repo.findVersionById(vid)).thenReturn(Optional.of(draftedByOfficer));

        // Self-approval MUST fail with MakerCheckerViolationException
        assertThrows(MakerCheckerViolationException.class, () ->
                service.approveVersion(vid, "officer-alpha", "self-approving"));

        // Different human reviewer MUST succeed
        when(repo.findVersionById(vid))
                .thenReturn(Optional.of(draftedByOfficer))
                .thenReturn(Optional.of(approvedByPeer));
        RuleVersionRecord res = service.approveVersion(vid, "approver-alpha", "Verified");
        assertEquals("APPROVED", res.status());
        verify(repo).approveVersion(vid, "approver-alpha", "Verified");

        // Activation writes activatedBy without overwriting approvedBy
        when(repo.findVersionById(vid)).thenReturn(Optional.of(approvedByPeer));
        service.activateVersion(vid, "admin-alpha", "Go live");
        verify(repo).activateVersion(vid, "admin-alpha", "Go live");
    }

    @Test
    void ruleCacheIsPartitionedByTenantId() {
        RuleRepository repo = mock(RuleRepository.class);
        ObjectMapper mapper = new ObjectMapper();
        RuleCacheService cache = new RuleCacheService(repo, mapper);

        LocalDate date = LocalDate.of(2026, 5, 1);
        String ast = "{\"op\":\"PRESENT\",\"nodeId\":\"p1\",\"fieldPath\":\"x\"}";
        RuleVersionRecord alphaRule = new RuleVersionRecord(
                UUID.randomUUID(), "ALPHA_ONLY", "CO", "MH", "CUSTOM", "Alpha Rule", 1, "ACTIVE",
                date, null, null, "ORIGINAL", "C1", "S1", ast, ast, "sha1", "[]", "{}",
                "approver", Instant.now(), null, "TENANT_ALPHA", "officer-alpha", "approver"
        );
        RuleVersionRecord betaRule = new RuleVersionRecord(
                UUID.randomUUID(), "BETA_ONLY", "CO", "KA", "CUSTOM", "Beta Rule", 1, "ACTIVE",
                date, null, null, "ORIGINAL", "C2", "S2", ast, ast, "sha2", "[]", "{}",
                "approver", Instant.now(), null, "TENANT_BETA", "officer-beta", "approver"
        );

        when(repo.findActiveRulesAsOf(date))
                .thenReturn(List.of(alphaRule))
                .thenReturn(List.of(betaRule));

        var alphaEntries = TenantContext.runAs("TENANT_ALPHA", "ANALYST", "a1", () -> cache.getActiveRulesAsOf(date));
        var betaEntries = TenantContext.runAs("TENANT_BETA", "ANALYST", "b1", () -> cache.getActiveRulesAsOf(date));

        assertEquals("ALPHA_ONLY", alphaEntries.getFirst().record().ruleId());
        assertEquals("BETA_ONLY", betaEntries.getFirst().record().ruleId());
        verify(repo, times(2)).findActiveRulesAsOf(date);
    }

    @Test
    @SuppressWarnings("unchecked")
    void privacyVaultHardening_ProdKekGuard_AadBinding_RevealAudit_AndServerClockRetention() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ObjectProvider<AuditLedgerService> auditProvider = mock(ObjectProvider.class);
        AuditLedgerService auditLedger = mock(AuditLedgerService.class);
        when(auditProvider.getIfAvailable()).thenReturn(auditLedger);

        // 1. Prod profile with blank KEK fails fast on startup
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        assertThrows(IllegalStateException.class, () ->
                new CustomerIdentityVaultService(jdbc, prodEnv, auditProvider, "", "v1", true, "secret"));

        // 2. Valid 256-bit KEK encrypts with aad_version=2 and rejects cross-tenant AAD tampering
        byte[] kekBytes = new byte[32];
        for (int i = 0; i < 32; i++) kekBytes[i] = (byte) (i + 11);
        String kekB64 = Base64.getEncoder().encodeToString(kekBytes);
        Clock fixedClock = Clock.fixed(Instant.parse("2026-06-01T00:00:00Z"), ZoneOffset.UTC);

        CustomerIdentityVaultService vault = new CustomerIdentityVaultService(
                jdbc, new MockEnvironment(), auditProvider, kekB64, "v2", false, "hmac-secret", fixedClock
        );

        AtomicReference<byte[]> capturedEncPii = new AtomicReference<>();
        AtomicReference<byte[]> capturedWrappedDek = new AtomicReference<>();
        AtomicReference<Short> capturedAadVer = new AtomicReference<>();

        when(jdbc.update(anyString(), any(Object[].class))).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            if (sql.contains("INSERT INTO privacy.customer_identity_vault")) {
                capturedEncPii.set((byte[]) inv.getArgument(3));
                capturedWrappedDek.set((byte[]) inv.getArgument(5));
                capturedAadVer.set((Short) inv.getArgument(8));
            }
            return 1;
        });

        VaultedIdentityReceipt receipt = TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () ->
                vault.vaultIdentity("CO_1", "CUST-1", "{\"pan\":\"ABCDE1234F\"}", LocalDate.of(2026, 6, 15), Map.of())
        );
        assertEquals(CustomerIdentityVaultService.AAD_VERSION_BOUND, capturedAadVer.get());
        assertNotNull(capturedEncPii.get());

        // Matching tenant + kekVersion decrypts cleanly AND emits zero-PII audit event
        when(jdbc.query(anyString(), any(RowMapper.class), eq(receipt.customerPseudonymToken()))).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            RowMapper<?> rm = inv.getArgument(1);
            if (sql.contains("encrypted_pii_blob")) {
                ResultSet rs = mock(ResultSet.class);
                when(rs.getTimestamp("erased_at")).thenReturn(null);
                when(rs.getString("tenant_id")).thenReturn("TENANT_ALPHA");
                when(rs.getString("company_id")).thenReturn("CO_1");
                when(rs.getBytes("wrapped_dek")).thenReturn(capturedWrappedDek.get());
                when(rs.getBytes("encrypted_pii_blob")).thenReturn(capturedEncPii.get());
                when(rs.getString("kek_version")).thenReturn("v2");
                when(rs.getShort("aad_version")).thenReturn((short) 2);
                when(rs.getDate("legal_retention_until")).thenReturn(Date.valueOf(LocalDate.of(2026, 6, 15)));
                return List.of(rm.mapRow(rs, 0));
            }
            return List.of(LocalDate.of(2026, 6, 15));
        });

        DecryptedIdentity revealed = TenantContext.runAs("TENANT_ALPHA", "DPO", "dpo-alpha", () ->
                vault.resolveIdentity(receipt.customerPseudonymToken())
        );
        assertEquals("{\"pan\":\"ABCDE1234F\"}", revealed.piiJson());
        verify(auditLedger).appendEvent(
                eq("PRIVACY_VAULT:TENANT_ALPHA"),
                eq("PII_VAULT_REVEAL"),
                eq(receipt.customerPseudonymToken()),
                any(), any(), any(),
                eq("REVEALED"),
                any(), any(), any(), any()
        );

        // Tampered tenant_id (ciphertext transplant to TENANT_BETA) MUST fail GCM AAD authentication!
        when(jdbc.query(anyString(), any(RowMapper.class), eq(receipt.customerPseudonymToken()))).thenAnswer(inv -> {
            RowMapper<?> rm = inv.getArgument(1);
            ResultSet rs = mock(ResultSet.class);
            when(rs.getTimestamp("erased_at")).thenReturn(null);
            when(rs.getString("tenant_id")).thenReturn("TENANT_BETA");
            when(rs.getString("company_id")).thenReturn("CO_1");
            when(rs.getBytes("wrapped_dek")).thenReturn(capturedWrappedDek.get());
            when(rs.getBytes("encrypted_pii_blob")).thenReturn(capturedEncPii.get());
            when(rs.getString("kek_version")).thenReturn("v2");
            when(rs.getShort("aad_version")).thenReturn((short) 2);
            when(rs.getDate("legal_retention_until")).thenReturn(Date.valueOf(LocalDate.of(2026, 6, 15)));
            return List.of(rm.mapRow(rs, 0));
        });
        assertThrows(IllegalStateException.class, () -> vault.resolveIdentity(receipt.customerPseudonymToken()));

        // 3. Server UTC clock (2026-06-01) blocks erasure before 2026-06-15 EVEN IF caller sends asOfDate=2099-01-01
        when(jdbc.query(anyString(), any(RowMapper.class), eq(receipt.customerPseudonymToken())))
                .thenReturn(List.of(LocalDate.of(2026, 6, 15)));
        IllegalStateException retentionEx = assertThrows(IllegalStateException.class, () ->
                vault.erasePostRetention(receipt.customerPseudonymToken(), LocalDate.of(2099, 1, 1)));
        assertTrue(retentionEx.getMessage().contains("Statutory retention hold"));
    }

    @Test
    void rulePackLoaderRejectsAbsoluteAndTraversalPaths() throws IOException {
        RulePackLoaderService loader = new RulePackLoaderService(
                mock(RuleLifecycleService.class),
                mock(RuleRepository.class),
                new ObjectMapper()
        );

        // Absolute path forbidden
        assertThrows(IllegalArgumentException.class, () ->
                loader.loadPack(Path.of("/etc/passwd"), false, null, null));

        // Relative traversal forbidden
        assertThrows(IllegalArgumentException.class, () ->
                loader.loadPack(Path.of("../../etc/passwd"), false, null, null));

        assertThrows(IllegalArgumentException.class, () ->
                loader.loadPack(Path.of("central/../../../etc/passwd"), false, null, null));

        // Symlink outside allowlisted root forbidden
        Path repoRulePacks = Path.of("../../rule-packs");
        if (Files.isDirectory(repoRulePacks)) {
            Path externalTmp = Files.createTempFile("kfs-escape-", ".yaml");
            Path symlink = repoRulePacks.resolve("tmp_test_escape_" + UUID.randomUUID() + ".yaml");
            try {
                Files.createSymbolicLink(symlink, externalTmp.toAbsolutePath());
                assertThrows(IllegalArgumentException.class, () ->
                        loader.loadPack(Path.of("rule-packs/" + symlink.getFileName()), false, null, null));
            } finally {
                Files.deleteIfExists(symlink);
                Files.deleteIfExists(externalTmp);
            }
        }
    }

    @Test
    void tenantRlsDataSourceSetsRoleAndGucsAndResetsOnClose() throws Exception {
        DataSource rawDs = mock(DataSource.class);
        Connection physical = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        PreparedStatement ps = mock(PreparedStatement.class);

        when(rawDs.getConnection()).thenReturn(physical);
        when(physical.createStatement()).thenReturn(stmt);
        when(physical.prepareStatement(anyString())).thenReturn(ps);
        when(physical.isClosed()).thenReturn(false);
        when(physical.getAutoCommit()).thenReturn(true);

        TenantRlsDataSource rlsDs = new TenantRlsDataSource(rawDs);

        TenantContext.runAs("TENANT_ALPHA", "COMPLIANCE_OFFICER", "officer-alpha", () -> {
            try (Connection conn = rlsDs.getConnection()) {
                assertFalse(conn.isClosed());
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });

        verify(stmt).execute("SET ROLE kfs_app_user");
        verify(ps).setString(1, "TENANT_ALPHA");
        verify(ps).setString(2, "COMPLIANCE_OFFICER");
        verify(ps).execute();
        verify(stmt).execute("RESET ROLE; RESET app.tenant_id; RESET app.role;");
        verify(physical).close();
    }

    @Test
    void tenantRlsDataSourceResetsAndEvictsConnectionWhenBindFailsMidway() throws Exception {
        DataSource rawDs = mock(DataSource.class);
        Connection physical = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        PreparedStatement ps = mock(PreparedStatement.class);

        when(rawDs.getConnection()).thenReturn(physical);
        when(physical.createStatement()).thenReturn(stmt);
        when(physical.prepareStatement(anyString())).thenReturn(ps);
        when(physical.isClosed()).thenReturn(false);
        when(ps.execute()).thenThrow(new java.sql.SQLException("simulated set_config failure"));
        // Also simulate RESET failing so abort() must be invoked
        when(stmt.execute("RESET ROLE; RESET app.tenant_id; RESET app.role;"))
                .thenThrow(new java.sql.SQLException("broken session"));

        TenantRlsDataSource rlsDs = new TenantRlsDataSource(rawDs);

        TenantContext.runAs("TENANT_ALPHA", "ADMIN", "officer-alpha", () ->
                assertThrows(java.sql.SQLException.class, rlsDs::getConnection)
        );

        verify(stmt).execute("SET ROLE kfs_app_user");
        verify(stmt).execute("RESET ROLE; RESET app.tenant_id; RESET app.role;");
        verify(physical).abort(any());
        verify(physical).close();
    }

    @Test
    void tenantCannotMutateGlobalRuleVersionAtServiceLayer() {
        RuleRepository repo = mock(RuleRepository.class);
        ObjectMapper mapper = new ObjectMapper();
        RuleCacheService cache = new RuleCacheService(repo, mapper);
        RuleEvaluator eval = new RuleEvaluator(new CelLeafEvaluator(), 32, false);
        RuleApplicabilityEvaluator appEval = new RuleApplicabilityEvaluator(eval);
        RuleLifecycleService service = new RuleLifecycleService(
                repo, cache, appEval, eval, mock(PythonLlmClient.class),
                mock(AuditLedgerService.class), mock(KnowledgeBaseService.class), mapper
        );

        UUID vid = UUID.randomUUID();
        String ast = "{\"op\":\"PRESENT\",\"nodeId\":\"p1\",\"fieldPath\":\"x\"}";
        RuleVersionRecord globalActive = new RuleVersionRecord(
                vid, "RBI_GLOBAL_1", "RBI", "IN", "KFS", "Global Statutory Rule", 1, "ACTIVE",
                LocalDate.of(2026, 1, 1), null, null, "ORIGINAL", "Sec 1", "Source",
                ast, ast, "sha", "[]", "{}", "global-approver", Instant.now(), "Approved",
                "GLOBAL", "global-author", "global-activator"
        );
        when(repo.findVersionById(vid)).thenReturn(Optional.of(globalActive));

        TenantContext.runAs("TENANT_BETA", "ADMIN", "beta-admin", () ->
                assertThrows(AccessDeniedException.class, () ->
                        service.repealVersion(vid, LocalDate.of(2026, 5, 1), "beta-admin", "tamper"))
        );
    }

    @Test
    void devJwtDecoderRejectsTokenWithWrongIssuerAndRulePackRejectsNonYaml() {
        KfsAuthProperties props = new KfsAuthProperties(new MockEnvironment());
        props.setMode("dev");
        props.validateStartupConfiguration();
        DevJwtService devJwtService = new DevJwtService(props);

        // Sign a token with the same HS256 secret but wrong issuer
        byte[] secretBytes = props.getDevJwtSecret().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        javax.crypto.SecretKey key = new javax.crypto.spec.SecretKeySpec(secretBytes, "HmacSHA256");
        var encoder = new org.springframework.security.oauth2.jwt.NimbusJwtEncoder(
                new com.nimbusds.jose.jwk.source.ImmutableSecret<>(key));
        var claims = org.springframework.security.oauth2.jwt.JwtClaimsSet.builder()
                .issuer("forged-external-issuer")
                .subject("attacker")
                .issuedAt(Instant.now())
                .expiresAt(Instant.now().plusSeconds(300))
                .claim("tenant_id", "TENANT_ALPHA")
                .claim("roles", List.of("ADMIN"))
                .build();
        String wrongIssuerToken = encoder.encode(
                org.springframework.security.oauth2.jwt.JwtEncoderParameters.from(
                        org.springframework.security.oauth2.jwt.JwsHeader.with(
                                org.springframework.security.oauth2.jose.jws.MacAlgorithm.HS256).build(),
                        claims
                )
        ).getTokenValue();

        assertThrows(org.springframework.security.oauth2.jwt.JwtValidationException.class, () ->
                devJwtService.getJwtDecoder().decode(wrongIssuerToken));

        RulePackLoaderService loader = new RulePackLoaderService(
                mock(RuleLifecycleService.class),
                mock(RuleRepository.class),
                new ObjectMapper()
        );
        assertThrows(IllegalArgumentException.class, () ->
                loader.loadPack(Path.of("central/not_a_yaml.txt"), false, null, null));
    }
}
