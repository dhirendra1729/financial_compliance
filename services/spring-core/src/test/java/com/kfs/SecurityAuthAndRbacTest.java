package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.api.AssistantController;
import com.kfs.api.PrivacyVaultController;
import com.kfs.api.RuleLifecycleController;
import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.assistant.KnowledgeBaseService.AssistantQueryResponse;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.CustomerIdentityVaultService.DecryptedIdentity;
import com.kfs.privacy.KfsProofBundleService;
import com.kfs.privacy.TesseraClient;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.AuthController;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest({
        AuthController.class,
        RuleLifecycleController.class,
        PrivacyVaultController.class,
        AssistantController.class
})
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class
})
class SecurityAuthAndRbacTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @MockitoBean
    private RuleLifecycleService ruleLifecycleService;

    @MockitoBean
    private RulePackLoaderService rulePackLoaderService;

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

    @MockitoBean
    private KnowledgeBaseService knowledgeBaseService;

    @Test
    void devModeDiscoveryAndTokenIssuanceWorkEndToEnd() throws Exception {
        mockMvc.perform(get("/api/v1/auth/mode"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("dev"))
                .andExpect(jsonPath("$.personas.length()").value(6));

        mockMvc.perform(post("/api/v1/auth/dev-token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"personaId\":\"officer-alpha\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.subject").value("officer-alpha"))
                .andExpect(jsonPath("$.tenantId").value("TENANT_ALPHA"))
                .andExpect(jsonPath("$.roles[0]").value("COMPLIANCE_OFFICER"));

        String token = devJwtService.issueForPersona("dpo-alpha").token();
        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.subject").value("dpo-alpha"))
                .andExpect(jsonPath("$.tenantId").value("TENANT_ALPHA"))
                .andExpect(jsonPath("$.primaryRole").value("DPO"));
    }

    @Test
    void protectedEndpointsFailClosedWith401WithoutBearerToken() throws Exception {
        mockMvc.perform(get("/api/v1/rules/active"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        mockMvc.perform(get("/api/v1/privacy/vault/ptok_123"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
    }

    @Test
    void enforcesRoleMatrixAcrossRulesAndPrivacyVault() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        String officerToken = devJwtService.issueForPersona("officer-alpha").token();
        String dpoToken = devJwtService.issueForPersona("dpo-alpha").token();
        UUID versionId = UUID.randomUUID();

        // Analyst cannot approve rules -> 403
        mockMvc.perform(post("/api/v1/rules/versions/" + versionId + "/approve")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reviewNotes\":\"attempt\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        // Compliance Officer cannot reveal or erase PII vault -> 403 (DPO / ADMIN only)
        mockMvc.perform(get("/api/v1/privacy/vault/ptok_abc")
                        .header("Authorization", "Bearer " + officerToken))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mockMvc.perform(post("/api/v1/privacy/vault/ptok_abc/erase")
                        .header("Authorization", "Bearer " + officerToken))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        // DPO CAN reveal and erase PII vault -> 200
        when(vaultService.resolveIdentity("ptok_abc"))
                .thenReturn(new DecryptedIdentity("ptok_abc", "CO_1", "{\"name\":\"Redacted\"}", LocalDate.of(2030, 1, 1)));
        mockMvc.perform(get("/api/v1/privacy/vault/ptok_abc")
                        .header("Authorization", "Bearer " + dpoToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.customerPseudonymToken").value("ptok_abc"));

        mockMvc.perform(post("/api/v1/privacy/vault/ptok_abc/erase")
                        .header("Authorization", "Bearer " + dpoToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"asOfDate\":\"2099-01-01\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CRYPTO_SHREDDED"));
        verify(vaultService).eraseVaultToken("ptok_abc");
    }

    @Test
    void assistantIgnoresSpoofedTenantAndRoleInRequestBody() throws Exception {
        String analystAlphaToken = devJwtService.issueForPersona("analyst-alpha").token();
        when(knowledgeBaseService.query(any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(new AssistantQueryResponse(
                        "What is the APR cap?", "TENANT_ALPHA", "ANALYST",
                        LocalDate.now(), false, "Grounded answer", true, null,
                        "deterministic", List.of(), List.of()
                ));

        // Caller attempts to spoof TENANT_BETA + ADMIN in JSON body
        mockMvc.perform(post("/api/v1/assistant/query")
                        .header("Authorization", "Bearer " + analystAlphaToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "question": "What is the APR cap?",
                                  "tenantId": "TENANT_BETA",
                                  "role": "ADMIN"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tenantId").value("TENANT_ALPHA"))
                .andExpect(jsonPath("$.role").value("ANALYST"));

        // Must have forwarded verified JWT claims, NOT the spoofed body values
        verify(knowledgeBaseService).query(
                eq("What is the APR cap?"),
                eq("TENANT_ALPHA"),
                eq("ANALYST"),
                any(), any(), any(), any()
        );
    }

    @Test
    void makerCheckerViolationMapsTo409ConflictWithStableCode() throws Exception {
        String officerToken = devJwtService.issueForPersona("officer-alpha").token();
        UUID versionId = UUID.randomUUID();
        when(ruleLifecycleService.approveVersion(eq(versionId), eq("officer-alpha"), any()))
                .thenThrow(new MakerCheckerViolationException(
                        "MAKER_CHECKER_VIOLATION: Rule author cannot approve their own draft"
                ));

        mockMvc.perform(post("/api/v1/rules/versions/" + versionId + "/approve")
                        .header("Authorization", "Bearer " + officerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvedBy\":\"spoofed-other-user\",\"reviewNotes\":\"self-approve\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MAKER_CHECKER_VIOLATION"));

        // Must have used JWT subject 'officer-alpha', ignoring spoofed 'approvedBy'
        verify(ruleLifecycleService).approveVersion(eq(versionId), eq("officer-alpha"), eq("self-approve"));
    }

    @Test
    void approverCanApproveRuleVersion() throws Exception {
        String approverToken = devJwtService.issueForPersona("approver-alpha").token();
        UUID versionId = UUID.randomUUID();
        when(ruleLifecycleService.approveVersion(eq(versionId), eq("approver-alpha"), any()))
                .thenReturn(new RuleVersionRecord(
                        versionId, "R1", "RBI", "IN", "KFS", "Title", 1, "APPROVED",
                        LocalDate.of(2026, 1, 1), null, null, "ORIGINAL", "Para 1", "Src",
                        "{}", "{}", "sha", "[]", "{}", "approver-alpha", Instant.now(), "LGTM",
                        "TENANT_ALPHA", "officer-alpha", null
                ));

        mockMvc.perform(post("/api/v1/rules/versions/" + versionId + "/approve")
                        .header("Authorization", "Bearer " + approverToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reviewNotes\":\"LGTM\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("APPROVED"))
                .andExpect(jsonPath("$.approvedBy").value("approver-alpha"));
    }
}
