package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.api.DecisionGateController;
import com.kfs.api.PrivacyVaultController;
import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import com.kfs.decisions.IdempotencyConflictException;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.KfsProofBundleService;
import com.kfs.privacy.KfsProofBundleService.KfsProofBundle;
import com.kfs.privacy.TesseraClient;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest({
        DecisionGateController.class,
        PrivacyVaultController.class
})
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class
})
class DecisionGateAndBundleWebTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @MockitoBean
    private DecisionGateService decisionGateService;

    @MockitoBean
    private CustomerIdentityVaultService vaultService;

    @MockitoBean
    private AuditLedgerService auditLedgerService;

    @MockitoBean
    private AuditLedgerRepository auditLedgerRepository;

    @MockitoBean
    private TesseraClient tesseraClient;

    @MockitoBean
    private KfsProofBundleService kfsProofBundleService;

    @Test
    void v2DecisionsEvaluateRequiresAuthAndEnforcesRoleMatrix() throws Exception {
        mockMvc.perform(post("/api/v2/decisions/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();
        String auditorToken = devJwtService.issueToken("auditor-1", "TENANT_ALPHA", List.of("AUDITOR"), "Auditor").token();
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();

        mockMvc.perform(post("/api/v2/decisions/evaluate")
                        .header("Authorization", "Bearer " + viewerToken)
                        .header("Idempotency-Key", "k-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyType\":\"NBFC\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v2/decisions/evaluate")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("Idempotency-Key", "k-2")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyType\":\"NBFC\"}"))
                .andExpect(status().isForbidden());

        UUID decisionId = UUID.randomUUID();
        UUID auditEventId = UUID.randomUUID();
        when(decisionGateService.evaluate(eq("k-ok"), any()))
                .thenReturn(new DecisionEvaluateResponse(
                        decisionId, "k-ok", "PASS", false, 3, LocalDate.of(2026, 12, 24),
                        auditEventId, "decisions-TENANT_ALPHA", 2, List.of()));

        mockMvc.perform(post("/api/v2/decisions/evaluate")
                        .header("Authorization", "Bearer " + analystToken)
                        .header("Idempotency-Key", "k-ok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyType\":\"NBFC\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Idempotency-Replayed", "false"))
                .andExpect(jsonPath("$.overallVerdict").value("PASS"))
                .andExpect(jsonPath("$.decisionId").value(decisionId.toString()));
    }

    @Test
    void v2DecisionsConflictMapsTo409WithSanitizedBodyAndCorrelationId() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        when(decisionGateService.evaluate(eq("k-conflict"), any()))
                .thenThrow(new IdempotencyConflictException(
                        "Idempotency-Key was already used with a different request payload"));

        mockMvc.perform(post("/api/v2/decisions/evaluate")
                        .header("Authorization", "Bearer " + analystToken)
                        .header("Idempotency-Key", "k-conflict")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"companyType\":\"NBFC\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("IDEMPOTENCY_CONFLICT"))
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"))
                .andExpect(jsonPath("$.correlationId").isNotEmpty());
    }

    @Test
    void v2IdempotencyLookupAllowsReadOnlyViewerAndReturns404WhenMissing() throws Exception {
        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();
        when(decisionGateService.findStoredDecision("missing")).thenReturn(Optional.empty());

        mockMvc.perform(get("/api/v2/decisions/idempotency/missing")
                        .header("Authorization", "Bearer " + viewerToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void proofBundleEndpointEnforcesRbacAndSanitizesContentDisposition() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        String auditorToken = devJwtService.issueToken("auditor-1", "TENANT_ALPHA", List.of("AUDITOR"), "Auditor").token();

        mockMvc.perform(get("/api/v1/privacy/tessera/bundles/decisions:alpha")
                        .header("Authorization", "Bearer " + analystToken))
                .andExpect(status().isForbidden());

        when(kfsProofBundleService.exportBundle("decisions:alpha"))
                .thenReturn(new KfsProofBundle(
                        "kfsproof.v1", "2026-12-24T00:00:00Z", "decisions:alpha",
                        "kfs.audit.log", "vk", "cp", 1L, "a".repeat(64), List.of()));

        mockMvc.perform(get("/api/v1/privacy/tessera/bundles/decisions:alpha")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"decisions_alpha.kfsproof.json\""))
                .andExpect(jsonPath("$.formatVersion").value("kfsproof.v1"))
                .andExpect(jsonPath("$.origin").value("kfs.audit.log"));
    }
}
