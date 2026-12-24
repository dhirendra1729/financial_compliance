package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.kfs.decisions.DecisionGateRepository;
import com.kfs.decisions.DecisionGateRepository.DecisionIdempotencyRow;
import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateRequest;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import com.kfs.decisions.IdempotencyConflictException;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.AuditLedgerService.ChainVerificationResult;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.privacy.KfsProofBundleService;
import com.kfs.privacy.KfsProofBundleService.KfsProofBundle;
import com.kfs.privacy.TesseraClient;
import com.kfs.privacy.TesseraClient.TesseraAnchorRow;
import com.kfs.privacy.TesseraClient.TesseraCheckpointResponse;
import com.kfs.privacy.TesseraClient.TesseraInclusionProofResponse;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.security.TenantContext;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import tools.jackson.databind.ObjectMapper;

class DecisionGateAndBundleUnitTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JcsCanonicalizer canonicalizer = new JcsCanonicalizer(objectMapper);

    private DecisionGateRepository decisionRepo;
    private RuleLifecycleService ruleLifecycleService;
    private AuditLedgerService auditLedgerService;
    private DecisionGateService decisionGateService;

    private AuditLedgerRepository auditLedgerRepository;
    private TesseraClient tesseraClient;
    private KfsProofBundleService bundleService;

    @BeforeEach
    void setUp() {
        TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ANALYST", "analyst-alpha"));
        decisionRepo = mock(DecisionGateRepository.class);
        ruleLifecycleService = mock(RuleLifecycleService.class);
        auditLedgerService = mock(AuditLedgerService.class);
        decisionGateService = new DecisionGateService(
                decisionRepo, ruleLifecycleService, auditLedgerService, canonicalizer, objectMapper);

        auditLedgerRepository = mock(AuditLedgerRepository.class);
        tesseraClient = mock(TesseraClient.class);
        bundleService = new KfsProofBundleService(auditLedgerRepository, auditLedgerService, tesseraClient);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    void idempotencyKeyValidationRejectsMissingBlankAndIllegalChars() {
        assertThrows(IllegalArgumentException.class, () -> DecisionGateService.validateIdempotencyKey(null));
        assertThrows(IllegalArgumentException.class, () -> DecisionGateService.validateIdempotencyKey("   "));
        assertThrows(IllegalArgumentException.class, () -> DecisionGateService.validateIdempotencyKey("bad key!"));
        assertThrows(IllegalArgumentException.class, () -> DecisionGateService.validateIdempotencyKey("a".repeat(129)));
        assertEquals("idem:v1_2026.12-24", DecisionGateService.validateIdempotencyKey("idem:v1_2026.12-24"));
    }

    @Test
    void canonicalDigestIsIndependentOfFactsKeyOrder() {
        Map<String, Object> factsA = new LinkedHashMap<>();
        factsA.put("apr", 18.5);
        factsA.put("tenureMonths", 12);

        Map<String, Object> factsB = new LinkedHashMap<>();
        factsB.put("tenureMonths", 12);
        factsB.put("apr", 18.5);

        DecisionEvaluateRequest reqA = baseRequest(factsA, false);
        DecisionEvaluateRequest reqB = baseRequest(factsB, false);

        assertEquals(
                decisionGateService.computeRequestSha256(reqA),
                decisionGateService.computeRequestSha256(reqB)
        );
    }

    @Test
    void evaluatePreservesAllSixGlobalDimensionsAndWritesZeroPiiAuditEvent() {
        UUID ruleVerId = UUID.randomUUID();
        UUID auditEventId = UUID.randomUUID();
        TraceNode trace = new TraceNode(
                "root", "GTE", Verdict.INDETERMINATE, "Missing income",
                List.of("annual_income"), Map.of("pan", "ABCDE1234F"), List.of());
        RuleEvaluationResult evalResult = new RuleEvaluationResult(
                "R_APR_01", ruleVerId, 1, "IN-MH", "Sec 4",
                new ApplicabilityDecision(true, Verdict.PASS, trace), trace);

        when(decisionRepo.findByIdempotencyKey("key-1")).thenReturn(Optional.empty());
        when(ruleLifecycleService.evaluateAsOf(any())).thenReturn(List.of(evalResult));
        when(auditLedgerService.appendEvent(
                any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(sampleAuditEvent(auditEventId, "decisions-TENANT_ALPHA", 1L));
        when(decisionRepo.insertIfAbsent(any(), any(), any(), any(), any(), any(), anyInt()))
                .thenAnswer(inv -> Optional.of(new DecisionIdempotencyRow(
                        UUID.randomUUID(), "TENANT_ALPHA", inv.getArgument(0), inv.getArgument(1),
                        inv.getArgument(2), inv.getArgument(3), inv.getArgument(4), inv.getArgument(5),
                        inv.getArgument(6), Instant.now(), Instant.now().plusSeconds(86400))));

        Map<String, Object> facts = Map.of("pan", "ABCDE1234F", "fullName", "Alice Secret");
        DecisionEvaluateRequest req = baseRequest(facts, true);

        DecisionEvaluateResponse res = decisionGateService.evaluate("key-1", req);

        assertEquals("HOLD_FOR_REVIEW", res.overallVerdict());
        assertFalse(res.replayed());
        assertEquals(auditEventId, res.auditEventId());
        assertEquals("decisions-TENANT_ALPHA", res.chainId());
        assertEquals(1, res.rulesEvaluated());
        assertTrue(res.latencyMs() >= 0);

        ArgumentCaptor<EvaluationContext> ctxCaptor = ArgumentCaptor.forClass(EvaluationContext.class);
        verify(ruleLifecycleService).evaluateAsOf(ctxCaptor.capture());
        EvaluationContext captured = ctxCaptor.getValue();
        assertEquals("IN", captured.countryCode());
        assertEquals("MH", captured.subdivisionCode());
        assertEquals("RBI", captured.regulatorCode());
        assertEquals("NBFC_ML", captured.entityTier());
        assertEquals("INR", captured.currencyCode());
        assertEquals("SPONSOR_99", captured.sponsorOrgId());

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> detailsCaptor = ArgumentCaptor.forClass(Map.class);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<String>> missingCaptor = ArgumentCaptor.forClass(List.class);
        verify(auditLedgerService).appendEvent(
                eq("decisions-TENANT_ALPHA"),
                eq("PRE_DISBURSAL_DECISION"),
                eq("ptok_anon_1"),
                eq(null),
                eq(null),
                eq("IN-MH"),
                eq("HOLD_FOR_REVIEW"),
                missingCaptor.capture(),
                eq(Map.of()),
                eq(null),
                detailsCaptor.capture()
        );
        assertEquals(List.of("annual_income"), missingCaptor.getValue());
        String serializedDetails = objectMapper.writeValueAsString(detailsCaptor.getValue());
        assertFalse(serializedDetails.contains("ABCDE1234F"), "Raw PII must never enter audit ledger");
        assertFalse(serializedDetails.contains("Alice Secret"), "Raw PII must never enter audit ledger");
        assertFalse(serializedDetails.contains("\"facts\""), "Raw facts map must never enter audit ledger");
    }

    @Test
    void evaluateReplaysStoredResponseOnMatchingDigestAndRejectsMismatch() {
        DecisionEvaluateRequest req = baseRequest(Map.of("apr", 12), false);
        String sha = decisionGateService.computeRequestSha256(req);
        UUID decisionId = UUID.randomUUID();
        UUID auditEventId = UUID.randomUUID();
        DecisionEvaluateResponse storedResp = new DecisionEvaluateResponse(
                decisionId, "key-replay", "PASS", false, 2, LocalDate.of(2026, 12, 24),
                auditEventId, "decisions-TENANT_ALPHA", 1, List.of());
        DecisionIdempotencyRow storedRow = new DecisionIdempotencyRow(
                UUID.randomUUID(), "TENANT_ALPHA", "key-replay", sha, decisionId, auditEventId,
                "PASS", objectMapper.writeValueAsString(storedResp), 2, Instant.now(), Instant.now().plusSeconds(3600));

        when(decisionRepo.findByIdempotencyKey("key-replay")).thenReturn(Optional.of(storedRow));

        DecisionEvaluateResponse replayed = decisionGateService.evaluate("key-replay", req);
        assertTrue(replayed.replayed());
        assertEquals(decisionId, replayed.decisionId());
        assertEquals("PASS", replayed.overallVerdict());
        verify(ruleLifecycleService, never()).evaluateAsOf(any());
        verify(auditLedgerService, never()).appendEvent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());

        DecisionEvaluateRequest tampered = baseRequest(Map.of("apr", 99), false);
        IdempotencyConflictException conflict = assertThrows(
                IdempotencyConflictException.class,
                () -> decisionGateService.evaluate("key-replay", tampered)
        );
        assertFalse(conflict.getMessage().contains(sha), "Conflict error must not leak stored digest");
        assertFalse(conflict.getMessage().contains(decisionId.toString()), "Conflict error must not leak stored payload");
    }

    @Test
    void evaluateHandlesConcurrentRaceConflictGracefully() {
        DecisionEvaluateRequest req = baseRequest(Map.of("apr", 14), false);
        String sha = decisionGateService.computeRequestSha256(req);
        UUID winnerDecisionId = UUID.randomUUID();
        UUID winnerAuditId = UUID.randomUUID();
        DecisionEvaluateResponse winnerResp = new DecisionEvaluateResponse(
                winnerDecisionId, "key-race", "PASS", false, 1, LocalDate.of(2026, 12, 24),
                winnerAuditId, "decisions-TENANT_ALPHA", 0, List.of());
        DecisionIdempotencyRow winnerRow = new DecisionIdempotencyRow(
                UUID.randomUUID(), "TENANT_ALPHA", "key-race", sha, winnerDecisionId, winnerAuditId,
                "PASS", objectMapper.writeValueAsString(winnerResp), 1, Instant.now(), Instant.now().plusSeconds(3600));

        when(decisionRepo.findByIdempotencyKey("key-race"))
                .thenReturn(Optional.empty())
                .thenReturn(Optional.of(winnerRow));
        when(ruleLifecycleService.evaluateAsOf(any())).thenReturn(List.of());
        when(auditLedgerService.appendEvent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(sampleAuditEvent(UUID.randomUUID(), "decisions-TENANT_ALPHA", 1L));
        when(decisionRepo.insertIfAbsent(any(), any(), any(), any(), any(), any(), anyInt()))
                .thenReturn(Optional.empty());

        DecisionEvaluateResponse out = decisionGateService.evaluate("key-race", req);
        assertTrue(out.replayed());
        assertEquals(winnerDecisionId, out.decisionId());
    }

    @Test
    void overallVerdictAggregationFollowsFailClosedPrecedence() {
        assertEquals("NOT_APPLICABLE", DecisionGateService.aggregateOverallVerdict(List.of(), false));

        RuleEvaluationResult pass = evalWith(Verdict.PASS);
        RuleEvaluationResult exempt = evalWith(Verdict.EXEMPTED);
        RuleEvaluationResult oos = evalWith(Verdict.NOT_APPLICABLE_OUT_OF_SCOPE);
        RuleEvaluationResult indet = evalWith(Verdict.INDETERMINATE);
        RuleEvaluationResult fail = evalWith(Verdict.FAIL);

        assertEquals("NOT_APPLICABLE", DecisionGateService.aggregateOverallVerdict(List.of(oos), true));
        assertEquals("PASS", DecisionGateService.aggregateOverallVerdict(List.of(pass, exempt, oos), true));
        assertEquals("INDETERMINATE", DecisionGateService.aggregateOverallVerdict(List.of(pass, indet), false));
        assertEquals("HOLD_FOR_REVIEW", DecisionGateService.aggregateOverallVerdict(List.of(pass, indet), true));
        assertEquals("FAIL", DecisionGateService.aggregateOverallVerdict(List.of(pass, indet, fail), true));
    }

    @Test
    void bundleExporterProducesExactKfsProofV1ContractAndLeafRecordParity() {
        UUID evId = UUID.fromString("11111111-2222-3333-4444-555555555555");
        AuditEventRow ev = sampleAuditEvent(evId, "decisions-alpha", 1L);
        String rootHex = "a".repeat(64);
        String leafHex = "b".repeat(64);
        String proofHex = "c".repeat(64);

        when(auditLedgerRepository.findChainEvents("decisions-alpha")).thenReturn(List.of(ev));
        when(auditLedgerService.verifyChain("decisions-alpha"))
                .thenReturn(new ChainVerificationResult("decisions-alpha", true, 1, null, "ok"));
        when(tesseraClient.fetchLatestCheckpoint()).thenReturn(new TesseraCheckpointResponse(
                "kfs.audit.log", 1L, rootHex, "kfs.audit.log\n1\nAAAA\n\n— kfs.audit.log sig", "kfs.audit.log+1234+key"));
        when(tesseraClient.findAnchorForEvent(evId)).thenReturn(Optional.of(new TesseraAnchorRow(
                UUID.randomUUID(), evId, "decisions-alpha", ev.entryHash(), 0L, 1L, rootHex, "cp", ev.occurredAt())));
        when(tesseraClient.verifyInclusionProofForEvent(evId)).thenReturn(new TesseraInclusionProofResponse(
                true, 0L, 1L, rootHex, leafHex, List.of(proofHex), "cp"));

        KfsProofBundle bundle = bundleService.exportBundle("decisions-alpha");
        assertEquals("kfsproof.v1", bundle.formatVersion());
        assertEquals("decisions-alpha", bundle.chainId());
        assertEquals("kfs.audit.log", bundle.origin());
        assertEquals("kfs.audit.log+1234+key", bundle.verifierKey());
        assertEquals(1L, bundle.treeSize());
        assertEquals(rootHex, bundle.rootHashHex());
        assertEquals(1, bundle.events().size());

        var be = bundle.events().getFirst();
        assertEquals(1L, be.seq());
        assertEquals(evId.toString(), be.eventId());
        assertEquals(
                "{\"chainId\":\"decisions-alpha\",\"seq\":1,\"eventId\":\"11111111-2222-3333-4444-555555555555\",\"entryHash\":\""
                        + ev.entryHash() + "\"}",
                be.leafDataJson()
        );
        assertEquals(List.of(proofHex), be.proofHashesHex());
    }

    @Test
    void bundleExporterFailsClosedOnInvalidChainEmptyBrokenUnanchoredAndCheckpointDrift() {
        assertThrows(IllegalArgumentException.class, () -> bundleService.exportBundle("../evil"));

        when(auditLedgerRepository.findChainEvents("empty-chain")).thenReturn(List.of());
        assertThrows(IllegalArgumentException.class, () -> bundleService.exportBundle("empty-chain"));

        UUID evId = UUID.randomUUID();
        AuditEventRow ev = sampleAuditEvent(evId, "broken-chain", 1L);
        when(auditLedgerRepository.findChainEvents("broken-chain")).thenReturn(List.of(ev));
        when(auditLedgerService.verifyChain("broken-chain"))
                .thenReturn(new ChainVerificationResult("broken-chain", false, 1, 1L, "hash mismatch"));
        assertThrows(IllegalStateException.class, () -> bundleService.exportBundle("broken-chain"));

        String root1 = "a".repeat(64);
        String root2 = "d".repeat(64);
        AuditEventRow unanchoredEv = sampleAuditEvent(evId, "unanchored-chain", 1L);
        when(auditLedgerRepository.findChainEvents("unanchored-chain")).thenReturn(List.of(unanchoredEv));
        when(auditLedgerService.verifyChain("unanchored-chain"))
                .thenReturn(new ChainVerificationResult("unanchored-chain", true, 1, null, "ok"));
        when(tesseraClient.fetchLatestCheckpoint()).thenReturn(new TesseraCheckpointResponse(
                "kfs.audit.log", 2L, root1, "cp", "vk"));
        when(tesseraClient.findAnchorForEvent(evId)).thenReturn(Optional.empty());
        assertThrows(IllegalStateException.class, () -> bundleService.exportBundle("unanchored-chain"));

        // Mismatched anchor chainId must fail closed
        when(tesseraClient.findAnchorForEvent(evId)).thenReturn(Optional.of(new TesseraAnchorRow(
                UUID.randomUUID(), evId, "other-chain", unanchoredEv.entryHash(), 0L, 2L, root1, "cp", unanchoredEv.occurredAt())));
        assertThrows(IllegalStateException.class, () -> bundleService.exportBundle("unanchored-chain"));

        // Checkpoint drift mid-export must fail closed
        when(tesseraClient.findAnchorForEvent(evId)).thenReturn(Optional.of(new TesseraAnchorRow(
                UUID.randomUUID(), evId, "unanchored-chain", unanchoredEv.entryHash(), 0L, 2L, root1, "cp", unanchoredEv.occurredAt())));
        when(tesseraClient.verifyInclusionProofForEvent(evId)).thenReturn(new TesseraInclusionProofResponse(
                true, 0L, 3L, root2, "b".repeat(64), List.of(), "cp2"));
        IllegalStateException drift = assertThrows(
                IllegalStateException.class,
                () -> bundleService.exportBundle("unanchored-chain")
        );
        assertTrue(drift.getMessage().contains("Checkpoint advanced"));
    }

    @Test
    void sanitizeFilenameStripsColonsAndUnsafeChars() {
        assertEquals("decisions_tenant_alpha-1.0", KfsProofBundleService.sanitizeFilename("decisions:tenant_alpha-1.0"));
    }

    @Test
    void evaluateRejectsOversizedSerializedResponseJson() {
        String hugeReason = "x".repeat(DecisionGateService.MAX_RESPONSE_JSON_BYTES + 1024);
        TraceNode hugeTrace = new TraceNode(
                "root", "GTE", Verdict.PASS, hugeReason, List.of(), Map.of(), List.of());
        RuleEvaluationResult evalResult = new RuleEvaluationResult(
                "R_HUGE", UUID.randomUUID(), 1, "IN-MH", "Sec 1",
                new ApplicabilityDecision(true, Verdict.PASS, hugeTrace), hugeTrace);

        when(decisionRepo.findByIdempotencyKey("key-huge")).thenReturn(Optional.empty());
        when(ruleLifecycleService.evaluateAsOf(any())).thenReturn(List.of(evalResult));
        when(auditLedgerService.appendEvent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(sampleAuditEvent(UUID.randomUUID(), "decisions-TENANT_ALPHA", 1L));

        IllegalArgumentException ex = assertThrows(
                IllegalArgumentException.class,
                () -> decisionGateService.evaluate("key-huge", baseRequest(Map.of("apr", 12), false))
        );
        assertTrue(ex.getMessage().contains(String.valueOf(DecisionGateService.MAX_RESPONSE_JSON_BYTES)));
        verify(decisionRepo, never()).insertIfAbsent(any(), any(), any(), any(), any(), any(), anyInt());
    }

    @Test
    @SuppressWarnings("unchecked")
    void findByIdempotencyKeyFiltersOutExpiredEntries() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.query(any(String.class), any(RowMapper.class), eq("idem-exp"))).thenReturn(List.of());
        DecisionGateRepository realRepo = new DecisionGateRepository(jdbc);

        assertTrue(realRepo.findByIdempotencyKey("idem-exp").isEmpty());

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sqlCaptor.capture(), any(RowMapper.class), eq("idem-exp"));
        assertTrue(sqlCaptor.getValue().contains("expires_at > now()"),
                "Expected findByIdempotencyKey SQL to exclude expired rows: " + sqlCaptor.getValue());
    }

    @Test
    void partialBundleExportBreaksAtFirstUnanchoredEventToKeepContiguousPrefix() {
        UUID ev1Id = UUID.fromString("11111111-1111-1111-1111-111111111111");
        UUID ev2Id = UUID.fromString("22222222-2222-2222-2222-222222222222");
        UUID ev3Id = UUID.fromString("33333333-3333-3333-3333-333333333333");
        AuditEventRow ev1 = sampleAuditEvent(ev1Id, "partial-chain", 1L);
        AuditEventRow ev2 = sampleAuditEvent(ev2Id, "partial-chain", 2L);
        AuditEventRow ev3 = sampleAuditEvent(ev3Id, "partial-chain", 3L);
        String rootHex = "a".repeat(64);
        String leafHex = "b".repeat(64);

        when(auditLedgerRepository.findChainEvents("partial-chain")).thenReturn(List.of(ev1, ev2, ev3));
        when(auditLedgerService.verifyChain("partial-chain"))
                .thenReturn(new ChainVerificationResult("partial-chain", true, 3, null, "ok"));
        when(tesseraClient.fetchLatestCheckpoint()).thenReturn(new TesseraCheckpointResponse(
                "kfs.audit.log", 2L, rootHex, "cp", "vk"));
        when(tesseraClient.findAnchorForEvent(ev1Id)).thenReturn(Optional.of(new TesseraAnchorRow(
                UUID.randomUUID(), ev1Id, "partial-chain", ev1.entryHash(), 0L, 2L, rootHex, "cp", ev1.occurredAt())));
        when(tesseraClient.findAnchorForEvent(ev2Id)).thenReturn(Optional.empty());
        when(tesseraClient.findAnchorForEvent(ev3Id)).thenReturn(Optional.of(new TesseraAnchorRow(
                UUID.randomUUID(), ev3Id, "partial-chain", ev3.entryHash(), 1L, 2L, rootHex, "cp", ev3.occurredAt())));
        when(tesseraClient.verifyInclusionProofForEvent(ev1Id)).thenReturn(new TesseraInclusionProofResponse(
                true, 0L, 2L, rootHex, leafHex, List.of(), "cp"));

        KfsProofBundle bundle = bundleService.exportBundle("partial-chain", false);
        assertEquals(1, bundle.events().size(), "Must stop at first unanchored event instead of skipping");
        assertEquals(1L, bundle.events().getFirst().seq());
        verify(tesseraClient, never()).findAnchorForEvent(ev3Id);
    }

    private static DecisionEvaluateRequest baseRequest(Map<String, Object> facts, boolean holdOnIndeterminate) {
        return new DecisionEvaluateRequest(
                "CO_1", "NBFC", List.of("MH"), "MH", LocalDate.of(2026, 12, 24),
                "IN", "MH", "RBI", "NBFC_ML", "INR", "SPONSOR_99",
                holdOnIndeterminate, "ptok_anon_1", null, facts
        );
    }

    private static RuleEvaluationResult evalWith(Verdict verdict) {
        TraceNode trace = new TraceNode("n1", "OP", verdict, "d", List.of(), Map.of(), List.of());
        boolean applicable = verdict == Verdict.PASS || verdict == Verdict.FAIL || verdict == Verdict.EXEMPTED;
        return new RuleEvaluationResult(
                "R1", UUID.randomUUID(), 1, "IN", "Sec 1",
                new ApplicabilityDecision(applicable, verdict, trace), trace);
    }

    private static AuditEventRow sampleAuditEvent(UUID eventId, String chainId, long seq) {
        return new AuditEventRow(
                seq, eventId, chainId, "PRE_DISBURSAL_DECISION", "ptok_anon_1",
                null, null, "IN-MH", "PASS", "[]", "{}", "{\"a\":1}",
                "0".repeat(64), "e".repeat(64), null,
                Instant.parse("2026-12-24T08:50:12.345Z")
        );
    }
}
