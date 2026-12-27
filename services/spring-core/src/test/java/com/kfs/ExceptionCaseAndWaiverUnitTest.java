package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.kfs.audit.DocumentAuditRepository;
import com.kfs.audit.DocumentAuditService;
import com.kfs.cases.ExceptionCaseRecord;
import com.kfs.cases.ExceptionCaseRepository;
import com.kfs.cases.ExceptionCaseRepository.RuleGovernanceMetadata;
import com.kfs.cases.ExceptionCaseRepository.UpsertResult;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.NonWaivableRuleException;
import com.kfs.cases.WaiverRepository;
import com.kfs.cases.WaiverRequestRecord;
import com.kfs.cases.WaiverService;
import com.kfs.cases.WaiverService.RequestWaiverCommand;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AuditDocumentInputDto;
import com.kfs.client.PythonLlmClient.AuditExtractResponse;
import com.kfs.decisions.DecisionGateRepository;
import com.kfs.decisions.DecisionGateRepository.DecisionIdempotencyRow;
import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateRequest;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator.ApplicabilityDecision;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.ruleset.RuleRepository;
import com.kfs.security.TenantContext;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.access.AccessDeniedException;
import tools.jackson.databind.ObjectMapper;

class ExceptionCaseAndWaiverUnitTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-27T12:00:00Z");

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JcsCanonicalizer canonicalizer = new JcsCanonicalizer(objectMapper);

    private ExceptionCaseRepository caseRepo;
    private WaiverRepository waiverRepo;
    private RuleRepository ruleRepo;
    private PythonLlmClient pythonClient;
    private AuditLedgerService auditLedgerService;
    private ExceptionCaseService caseService;
    private WaiverService waiverService;

    @BeforeEach
    void setUp() {
        TenantContext.set(new TenantContext.TenantScope("TENANT_ALPHA", "ANALYST", "analyst-alpha"));
        caseRepo = mock(ExceptionCaseRepository.class);
        waiverRepo = mock(WaiverRepository.class);
        ruleRepo = mock(RuleRepository.class);
        pythonClient = mock(PythonLlmClient.class);
        auditLedgerService = mock(AuditLedgerService.class);
        Clock fixedClock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

        caseService = new ExceptionCaseService(
                caseRepo, waiverRepo, ruleRepo, pythonClient, auditLedgerService, objectMapper, fixedClock);
        waiverService = new WaiverService(
                waiverRepo, caseRepo, auditLedgerService, objectMapper, fixedClock);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    @Test
    void slaWindowFollowsSeverityMatrix() {
        assertEquals(Duration.ofHours(4), ExceptionCaseService.slaWindowForSeverity("CRITICAL"));
        assertEquals(Duration.ofHours(24), ExceptionCaseService.slaWindowForSeverity("HIGH"));
        assertEquals(Duration.ofDays(5), ExceptionCaseService.slaWindowForSeverity("MEDIUM"));
        assertEquals(Duration.ofDays(15), ExceptionCaseService.slaWindowForSeverity("LOW"));
    }

    @Test
    void ipiAlertForcesCriticalNonWaivableAndRejectsWaiverWith422DomainError() {
        UUID runId = UUID.randomUUID();
        UUID caseId = UUID.randomUUID();
        ExceptionCaseRecord expected = sampleCase(
                caseId, "IPI_ALERT", runId, "PDF_IPI_GUARD", "IPI_THREAT", "CRITICAL", false, "OPEN");

        when(caseRepo.findRuleGovernanceMetadata("PDF_IPI_GUARD")).thenReturn(Optional.empty());
        when(caseRepo.upsertActiveCase(
                eq("IPI_ALERT"), eq(runId), anyString(), eq("NBFC_1"),
                eq("PDF_IPI_GUARD"), any(), eq("IPI_THREAT"), eq("CRITICAL"), eq(false),
                eq(FIXED_NOW.plus(Duration.ofHours(4))), eq(1), anyString(), eq(FIXED_NOW)
        )).thenReturn(new UpsertResult(expected, true));

        ExceptionCaseRecord created = caseService.openOrDeduplicateCase(
                "IPI_ALERT", runId, "NBFC_1", "PDF_IPI_GUARD", null, "FAIL", "Hidden text");
        assertFalse(created.waivable());
        assertEquals("CRITICAL", created.severity());

        when(caseRepo.findById(caseId)).thenReturn(Optional.of(expected));
        assertThrows(NonWaivableRuleException.class, () -> waiverService.requestWaiver(
                new RequestWaiverCommand(
                        caseId,
                        "NBFC_1",
                        "Urgent business need for onboarding",
                        "Manual compliance analyst double-check",
                        FIXED_NOW.plus(Duration.ofDays(7))
                )
        ));
    }

    @Test
    void waiverEnforces90DayMaxTtlFourEyesAndExpiryReopening() {
        UUID caseId = UUID.randomUUID();
        UUID waiverId = UUID.randomUUID();
        ExceptionCaseRecord openCase = sampleCase(
                caseId, "GATE_DECISION", UUID.randomUUID(), "IN-RBI-KFS-APR-01", "FAIL", "HIGH", true, "OPEN");

        when(caseRepo.findById(caseId)).thenReturn(Optional.of(openCase));
        when(caseRepo.findRuleGovernanceMetadata("IN-RBI-KFS-APR-01"))
                .thenReturn(Optional.of(new RuleGovernanceMetadata("IN-RBI-KFS-APR-01", "HIGH", true)));

        // > 90 days rejected
        assertThrows(IllegalArgumentException.class, () -> waiverService.requestWaiver(
                new RequestWaiverCommand(
                        caseId,
                        "NBFC_1",
                        "Exceeds maximum policy window",
                        "Senior control supervision on account",
                        FIXED_NOW.plus(Duration.ofDays(91))
                )
        ));

        WaiverRequestRecord pending = new WaiverRequestRecord(
                waiverId, "TENANT_ALPHA", caseId, "IN-RBI-KFS-APR-01", "NBFC_1",
                "Temporary APR rounding variance", "Daily reconciliation + refund reserve",
                "analyst-alpha", null, null, "PENDING", FIXED_NOW, null, FIXED_NOW.plus(Duration.ofDays(30))
        );
        when(waiverRepo.insertRequest(any(), any(), any(), any(), any(), eq("analyst-alpha"), any(), eq(FIXED_NOW)))
                .thenReturn(pending);

        WaiverRequestRecord created = waiverService.requestWaiver(new RequestWaiverCommand(
                caseId,
                "NBFC_1",
                "Temporary APR rounding variance",
                "Daily reconciliation + refund reserve",
                FIXED_NOW.plus(Duration.ofDays(30))
        ));
        assertEquals("PENDING", created.status());

        // Self-approval fails closed with MakerCheckerViolationException
        when(waiverRepo.findById(waiverId)).thenReturn(Optional.of(pending));
        assertThrows(MakerCheckerViolationException.class, () ->
                waiverService.approveWaiver(waiverId, "Self check"));

        // Distinct approver succeeds
        WaiverRequestRecord approved = new WaiverRequestRecord(
                waiverId, "TENANT_ALPHA", caseId, "IN-RBI-KFS-APR-01", "NBFC_1",
                pending.justification(), pending.compensatingControl(),
                "analyst-alpha", "approver-alpha", "Verified control", "APPROVED",
                FIXED_NOW, FIXED_NOW, FIXED_NOW.plus(Duration.ofDays(30))
        );
        when(waiverRepo.transitionStatusAtomic(
                eq(waiverId), eq("PENDING"), eq("APPROVED"), eq("approver-alpha"), anyString(), eq(FIXED_NOW)))
                .thenReturn(Optional.of(approved));

        TenantContext.runAs("TENANT_ALPHA", "APPROVER", "approver-alpha", () -> {
            WaiverRequestRecord res = waiverService.approveWaiver(waiverId, "Verified control");
            assertEquals("APPROVED", res.status());
            assertEquals("approver-alpha", res.approverSubject());
            verify(caseRepo).updateStatus(caseId, "WAIVED_ACTIVE", null, FIXED_NOW);
            return null;
        });

        // Expired sweep reopens WAIVED_ACTIVE cases
        WaiverRequestRecord expired = new WaiverRequestRecord(
                waiverId, "TENANT_ALPHA", caseId, "IN-RBI-KFS-APR-01", "NBFC_1",
                pending.justification(), pending.compensatingControl(),
                "analyst-alpha", "approver-alpha", "Expired", "EXPIRED",
                FIXED_NOW, FIXED_NOW, FIXED_NOW.minusSeconds(10)
        );
        when(waiverRepo.expireOverdueApprovedWaivers(FIXED_NOW)).thenReturn(List.of(expired));
        List<WaiverRequestRecord> swept = waiverService.expireOverdueWaiversForCurrentTenant();
        assertEquals(1, swept.size());
        verify(caseRepo).reopenIfWaivedActive(caseId, FIXED_NOW);
    }

    @Test
    void closureGuardRequiresVerifiedRefOrSeniorEvidenceSignOff() {
        UUID caseId = UUID.randomUUID();
        ExceptionCaseRecord noEvidence = sampleCase(
                caseId, "GATE_DECISION", UUID.randomUUID(), "RULE-1", "FAIL", "HIGH", true, "OPEN");
        when(caseRepo.findById(caseId)).thenReturn(Optional.of(noEvidence));

        assertThrows(AccessDeniedException.class, () -> caseService.closeCaseVerified(caseId, null, "close anyway"));

        UUID verifiedRef = UUID.randomUUID();
        ExceptionCaseRecord closedCase = sampleCase(
                caseId, "GATE_DECISION", UUID.randomUUID(), "RULE-1", "FAIL", "HIGH", true, "REMEDIATED_CLOSED");
        when(caseRepo.markClosed(caseId, verifiedRef, "analyst-alpha", FIXED_NOW)).thenReturn(1);
        when(caseRepo.findById(caseId)).thenReturn(Optional.of(noEvidence), Optional.of(closedCase));

        ExceptionCaseRecord closed = caseService.closeCaseVerified(caseId, verifiedRef, "Passing re-eval");
        assertEquals("REMEDIATED_CLOSED", closed.status());
    }

    @Test
    void decisionGateHonorsActiveWaiverAndAutoOpensUnwaivedFailure() {
        DecisionGateRepository decisionRepo = mock(DecisionGateRepository.class);
        RuleLifecycleService ruleLifecycleService = mock(RuleLifecycleService.class);
        WaiverService mockWaiverService = mock(WaiverService.class);
        ExceptionCaseService mockCaseService = mock(ExceptionCaseService.class);

        DecisionGateService gateService = new DecisionGateService(
                decisionRepo, ruleLifecycleService, auditLedgerService, canonicalizer, objectMapper,
                mockCaseService, mockWaiverService);

        UUID ruleVerId = UUID.randomUUID();
        RuleEvaluationResult failingResult = new RuleEvaluationResult(
                "RULE-WAIVABLE", ruleVerId, 1, "IN", "RBI",
                new ApplicabilityDecision(true, Verdict.PASS, null),
                new TraceNode("n1", "GTE", Verdict.FAIL, "Too low", List.of(), Map.of(), List.of())
        );

        when(decisionRepo.findByIdempotencyKey(anyString())).thenReturn(Optional.empty());
        when(ruleLifecycleService.evaluateAsOf(any())).thenReturn(List.of(failingResult));
        when(auditLedgerService.appendEvent(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(new AuditEventRow(1L, UUID.randomUUID(), "decisions-TENANT_ALPHA", "PRE_DISBURSAL_DECISION",
                        null, null, null, null, "PASS", "[]", "{}", "{}", "0".repeat(64), "a".repeat(64), null, FIXED_NOW));
        when(decisionRepo.insertIfAbsent(anyString(), anyString(), any(), any(), anyString(), anyString(), anyInt()))
                .thenReturn(Optional.of(mock(DecisionIdempotencyRow.class)));

        // Case 1: Active waiver present -> overall PASS and no case opened
        UUID waiverId = UUID.randomUUID();
        when(mockWaiverService.findActiveWaiverForEvaluation("RULE-WAIVABLE", "NBFC_1"))
                .thenReturn(Optional.of(new WaiverRequestRecord(
                        waiverId, "TENANT_ALPHA", UUID.randomUUID(), "RULE-WAIVABLE", "NBFC_1",
                        "Justified exception", "Daily checks", "analyst-alpha", "approver-alpha",
                        "Approved", "APPROVED", FIXED_NOW, FIXED_NOW, FIXED_NOW.plus(Duration.ofDays(10))
                )));

        DecisionEvaluateResponse waivedResp = gateService.evaluate(
                "k-waived",
                new DecisionEvaluateRequest("NBFC_1", "NBFC", List.of("MH"), "MH", LocalDate.of(2026, 12, 27),
                        "IN", "IN-MH", "RBI", null, "INR", null, true, null, null, Map.of("apr", 22))
        );
        assertEquals("PASS", waivedResp.overallVerdict());
        assertEquals(List.of("RULE-WAIVABLE"), waivedResp.waivedRuleIds());
        assertEquals(List.of(waiverId), waivedResp.activeWaiverIds());
        assertTrue(waivedResp.openedCaseIds().isEmpty());

        // Case 2: No waiver -> overall FAIL and auto-opens case
        UUID openedCaseId = UUID.randomUUID();
        when(mockWaiverService.findActiveWaiverForEvaluation("RULE-WAIVABLE", "NBFC_1")).thenReturn(Optional.empty());
        when(mockCaseService.openOrDeduplicateCase(eq("GATE_DECISION"), any(), eq("NBFC_1"),
                eq("RULE-WAIVABLE"), eq(1), eq("FAIL"), anyString()))
                .thenReturn(sampleCase(openedCaseId, "GATE_DECISION", UUID.randomUUID(), "RULE-WAIVABLE", "FAIL", "HIGH", true, "OPEN"));

        DecisionEvaluateResponse failedResp = gateService.evaluate(
                "k-fail",
                new DecisionEvaluateRequest("NBFC_1", "NBFC", List.of("MH"), "MH", LocalDate.of(2026, 12, 27),
                        "IN", "IN-MH", "RBI", null, "INR", null, true, null, null, Map.of("apr", 22))
        );
        assertEquals("FAIL", failedResp.overallVerdict());
        assertEquals(List.of(openedCaseId), failedResp.openedCaseIds());
        assertTrue(failedResp.waivedRuleIds().isEmpty());
    }

    @Test
    void documentAuditAutoOpensIpiAlertAndRuleFailureCases() {
        DocumentAuditRepository docRepo = mock(DocumentAuditRepository.class);
        RuleLifecycleService ruleLifecycleService = mock(RuleLifecycleService.class);
        ExceptionCaseService mockCaseService = mock(ExceptionCaseService.class);
        DocumentAuditService docService = new DocumentAuditService(
                pythonClient, ruleLifecycleService, docRepo, auditLedgerService, objectMapper, mockCaseService);

        UUID runId = UUID.randomUUID();
        when(pythonClient.extractDocumentFacts(any())).thenReturn(new AuditExtractResponse(
                "f".repeat(64),
                List.of("WHITE_TEXT_ON_WHITE"),
                "text",
                Map.of(),
                Map.of(),
                List.of(),
                List.of(),
                "qwen2.5:7b"
        ));
        when(ruleLifecycleService.evaluateAsOf(any())).thenReturn(List.of(new RuleEvaluationResult(
                "DOC-RULE-1", UUID.randomUUID(), 1, "IN", "RBI",
                new ApplicabilityDecision(true, Verdict.PASS, null),
                new TraceNode("r1", "GTE", Verdict.FAIL, "Too high", List.of(), Map.of(), List.of())
        )));
        when(docRepo.insertAudit(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(runId);

        docService.auditDocuments("NBFC_1", "NBFC", List.of("MH"), "MH", LocalDate.of(2026, 12, 27),
                List.of(new AuditDocumentInputDto("KFS", "text", "raw", null)));

        verify(mockCaseService).openOrDeduplicateCase(
                eq("IPI_ALERT"), eq(runId), eq("NBFC_1"), eq("PDF_IPI_GUARD"), eq(null), eq("IPI_THREAT"), anyString());
        verify(mockCaseService).openOrDeduplicateCase(
                eq("DOCUMENT_AUDIT"), eq(runId), eq("NBFC_1"), eq("DOC-RULE-1"), eq(1), eq("FAIL"), anyString());
    }

    private static ExceptionCaseRecord sampleCase(
            UUID caseId,
            String originType,
            UUID originRefId,
            String ruleId,
            String outcome,
            String severity,
            boolean waivable,
            String status
    ) {
        return new ExceptionCaseRecord(
                caseId,
                "TENANT_ALPHA",
                originType,
                originRefId,
                originType + ":NBFC_1:" + ruleId,
                "NBFC_1",
                ruleId,
                1,
                outcome,
                severity,
                waivable,
                status,
                FIXED_NOW.plus(Duration.ofHours(24)),
                null,
                null,
                1,
                "Sample summary",
                null,
                "[]",
                "[]",
                null,
                null,
                null,
                FIXED_NOW,
                FIXED_NOW,
                FIXED_NOW
        );
    }
}
