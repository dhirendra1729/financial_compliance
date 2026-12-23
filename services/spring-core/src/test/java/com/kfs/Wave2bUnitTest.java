package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.kfs.assistant.DeterministicTextEmbedder;
import com.kfs.assistant.EmbeddingProviderSelector;
import com.kfs.assistant.KnowledgeBaseRepository;
import com.kfs.assistant.KnowledgeBaseRepository.KnowledgeChunkRow;
import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AssistantSynthesizeRequest;
import com.kfs.client.PythonLlmClient.AssistantSynthesizeResponse;
import com.kfs.client.PythonLlmClient.SolverRemediateResponse;
import com.kfs.client.PythonLlmClient.SolverVerifyResponse;
import com.kfs.customers.CustomerMappingRepository;
import com.kfs.customers.QuarantinePurgeService;
import com.kfs.engine.math.MathKernelRegistry;
import com.kfs.packs.Ed25519PackVerifier;
import com.kfs.packs.FactSchemaValidator;
import com.kfs.packs.JurisdictionPackRegistryService;
import com.kfs.packs.JurisdictionPackRepository;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.JurisdictionPackRepository.PackSigningKeyRecord;
import com.kfs.packs.JurisdictionPackRepository.TenantPackSubscriptionRecord;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.privacy.TesseraClient;
import com.kfs.privacy.TesseraOutboxService;
import com.kfs.security.TenantContext;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import tools.jackson.databind.ObjectMapper;

class Wave2bUnitTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void assistantServiceForwardsTenantScopedKnownRuleIds() {
        KnowledgeBaseRepository repo = mock(KnowledgeBaseRepository.class);
        PythonLlmClient llm = mock(PythonLlmClient.class);
        AuditLedgerService audit = mock(AuditLedgerService.class);

        UUID chunkId = UUID.randomUUID();
        when(repo.searchHybridRrf(anyString(), anyString(), anyString(), anyString(), any(), any(Boolean.class), anyInt()))
                .thenReturn(List.of(new KnowledgeChunkRow(
                        chunkId, "REGULATION", "TENANT_A", List.of("ALL"),
                        "US_CFPB_01", "ACTIVE", LocalDate.of(2026, 1, 1), null,
                        "US_CFPB_01", "Truth in lending cap.", "{}", 0.03
                )));
        when(repo.findActiveRuleIds(200)).thenReturn(List.of("EU-CCD2-04", "US_CFPB_01"));
        when(llm.synthesizeAssistantAnswer(any(AssistantSynthesizeRequest.class)))
                .thenReturn(new AssistantSynthesizeResponse("Answer [CIT:" + chunkId + "]", true, null, List.of(), List.of(chunkId.toString()), "test"));

        KnowledgeBaseService svc = new KnowledgeBaseService(
                repo,
                new EmbeddingProviderSelector(new DeterministicTextEmbedder(), "local-hash-multilingual-v1", "AIRGAPPED"),
                llm,
                audit,
                objectMapper,
                false
        );

        svc.query("What is US_CFPB_01?", "TENANT_A", "VIEWER", LocalDate.of(2026, 4, 1), false, 5);

        ArgumentCaptor<AssistantSynthesizeRequest> captor = ArgumentCaptor.forClass(AssistantSynthesizeRequest.class);
        verify(llm).synthesizeAssistantAnswer(captor.capture());
        assertEquals(List.of("EU-CCD2-04", "US_CFPB_01"), captor.getValue().knownRuleIds());
    }

    @Test
    void tesseraOutboxReclaimStaleProcessingValidatesAndRunsInTenantContext() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        AuditLedgerRepository ledger = mock(AuditLedgerRepository.class);
        TesseraClient client = mock(TesseraClient.class);

        AtomicReference<String> seenTenant = new AtomicReference<>();
        when(jdbc.update(anyString(), eq(300.0))).thenAnswer(inv -> {
            seenTenant.set(TenantContext.requireCurrent().tenantId());
            String sql = inv.getArgument(0);
            assertTrue(sql.contains("locked_at = NULL"));
            assertTrue(sql.contains("lock_owner = NULL"));
            assertTrue(sql.contains("status = 'PROCESSING'"));
            return 3;
        });

        TesseraOutboxService outbox = new TesseraOutboxService(jdbc, ledger, client, null, false, "");
        assertThrows(IllegalArgumentException.class, () -> outbox.reclaimStaleProcessing("", Duration.ofSeconds(10)));
        assertThrows(IllegalArgumentException.class, () -> outbox.reclaimStaleProcessing("T1", Duration.ZERO));
        assertThrows(IllegalArgumentException.class, () -> outbox.reclaimStaleProcessing("T1", Duration.ofSeconds(-5)));

        int reclaimed = outbox.reclaimStaleProcessing("TENANT_ALPHA", Duration.ofSeconds(300));
        assertEquals(3, reclaimed);
        assertEquals("TENANT_ALPHA", seenTenant.get());
        assertNull(TenantContext.current());
    }

    @Test
    void quarantinePurgeServiceRunsUnderTenantContext() {
        CustomerMappingRepository repo = mock(CustomerMappingRepository.class);
        Instant cutoff = Instant.parse("2026-12-23T00:00:00Z");
        AtomicReference<String> seenTenant = new AtomicReference<>();
        when(repo.deleteExpiredQuarantineRows("TENANT_BETA", cutoff)).thenAnswer(inv -> {
            seenTenant.set(TenantContext.requireCurrent().tenantId());
            return 7;
        });

        QuarantinePurgeService svc = new QuarantinePurgeService(repo, null, false, "");
        assertThrows(IllegalArgumentException.class, () -> svc.purgeExpiredForTenant("  "));
        assertEquals(7, svc.purgeExpiredForTenant("TENANT_BETA", cutoff));
        assertEquals("TENANT_BETA", seenTenant.get());
        assertNull(TenantContext.current());
    }

    @Test
    void packRegistryUsesSurrogateKeyRowIdForSubscriptionAndRevocation() {
        JurisdictionPackRepository repo = mock(JurisdictionPackRepository.class);
        JcsCanonicalizer jcs = new JcsCanonicalizer(objectMapper);
        JurisdictionPackRegistryService svc = new JurisdictionPackRegistryService(
                repo, new Ed25519PackVerifier(jcs), new FactSchemaValidator(jcs),
                new MathKernelRegistry(), objectMapper
        );

        UUID globalKeyRowId = UUID.randomUUID();
        UUID tenantKeyRowId = UUID.randomUUID();
        UUID packRowId = UUID.randomUUID();
        UUID subId = UUID.randomUUID();

        PackSigningKeyRecord globalKey = new PackSigningKeyRecord(
                globalKeyRowId, "shared-key", "Ed25519", "pub", "a".repeat(64),
                "Global CA", "GLOBAL", null, "ACTIVE",
                Instant.now().minus(1, ChronoUnit.DAYS), Instant.now().plus(30, ChronoUnit.DAYS),
                Instant.now(), null
        );
        PackSigningKeyRecord tenantKey = new PackSigningKeyRecord(
                tenantKeyRowId, "shared-key", "Ed25519", "pub2", "b".repeat(64),
                "Tenant CA", "TENANT", "TENANT_A", "ACTIVE",
                Instant.now().minus(1, ChronoUnit.DAYS), Instant.now().plus(30, ChronoUnit.DAYS),
                Instant.now(), null
        );
        PackSigningKeyRecord revokedTenantKey = new PackSigningKeyRecord(
                tenantKeyRowId, "shared-key", "Ed25519", "pub2", "b".repeat(64),
                "Tenant CA", "TENANT", "TENANT_A", "REVOKED",
                Instant.now().minus(1, ChronoUnit.DAYS), Instant.now().plus(30, ChronoUnit.DAYS),
                Instant.now(), Instant.now()
        );
        JurisdictionPackRecord pack = new JurisdictionPackRecord(
                packRowId, "US_PACK", "1.0.0", "TENANT", "TENANT_A",
                "US", null, "CFPB", "USD", "LOCALE-US", "US_REG_Z_ACTUARIAL", "ACT_365",
                LocalDate.of(2026, 1, 1), UUID.randomUUID(), "{}", "c".repeat(64), "sig",
                tenantKeyRowId, "shared-key", "VERIFIED", 1, Instant.now()
        );

        when(repo.findVisibleSigningKeyByKeyId("shared-key")).thenReturn(Optional.of(globalKey));
        TenantContext.runAs("TENANT_A", "ADMIN", "admin-a", () ->
                assertThrows(AccessDeniedException.class, () -> svc.revokeSigningKey("shared-key")));

        when(repo.findVisibleSigningKeyByKeyId("shared-key")).thenReturn(Optional.of(tenantKey));
        when(repo.findVisibleSigningKeyByRowId(tenantKeyRowId))
                .thenReturn(Optional.of(revokedTenantKey))
                .thenReturn(Optional.of(tenantKey));
        when(repo.findVisiblePack(packRowId)).thenReturn(Optional.of(pack));
        when(repo.upsertSubscription(eq("TENANT_A"), eq(packRowId), eq("US_PACK"), eq("1.0.0"), eq(true), anyString()))
                .thenReturn(new TenantPackSubscriptionRecord(subId, "TENANT_A", packRowId, "US_PACK", "1.0.0", true, "admin-a", Instant.now(), Instant.now()));

        TenantContext.runAs("TENANT_A", "ADMIN", "admin-a", () -> {
            PackSigningKeyRecord res = svc.revokeSigningKey("shared-key");
            assertEquals(tenantKeyRowId, res.keyRowId());
            assertEquals("REVOKED", res.status());
            verify(repo).revokeTenantSigningKeyByRowId(tenantKeyRowId, "TENANT_A");

            TenantPackSubscriptionRecord sub = svc.upsertSubscription(packRowId, true);
            assertTrue(sub.enabled());
            verify(repo, times(2)).findVisibleSigningKeyByRowId(tenantKeyRowId);
        });
    }

    @Test
    void solverResponseDtosMapOptionalCoverageFields() {
        SolverVerifyResponse withCoverage = objectMapper.readValue("""
                {
                  "status": "SAT",
                  "satisfiable": true,
                  "conflictingRuleIds": [],
                  "witnessModel": {},
                  "regressionWitness": null,
                  "detail": "ok",
                  "solverCoverage": "OVER_APPROXIMATED",
                  "overApproximatedOps": ["APR_IRR_CHECK"]
                }
                """, SolverVerifyResponse.class);
        assertEquals("OVER_APPROXIMATED", withCoverage.solverCoverage());
        assertEquals(List.of("APR_IRR_CHECK"), withCoverage.overApproximatedOps());

        SolverRemediateResponse withoutCoverage = objectMapper.readValue("""
                {
                  "status": "SOLVED",
                  "recommendedChanges": {},
                  "remediatedFacts": {},
                  "detail": "ok"
                }
                """, SolverRemediateResponse.class);
        assertNull(withoutCoverage.solverCoverage());
        assertNull(withoutCoverage.overApproximatedOps());
    }
}
