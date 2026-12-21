package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import com.kfs.settings.LlmSettingsController;
import com.kfs.settings.LlmSettingsVaultService;
import com.kfs.settings.LlmSettingsVaultService.LlmSettingsViewDto;
import com.kfs.settings.LlmSettingsVaultService.MissingActiveKeyException;
import com.kfs.settings.LlmSettingsVaultService.RetentionAckRequiredException;
import com.kfs.settings.LlmSettingsVaultService.SavedApiKeyDto;
import com.kfs.settings.LlmSettingsVaultService.VaultNotConfiguredException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(LlmSettingsController.class)
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class
})
class LlmSettingsControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @MockitoBean
    private LlmSettingsVaultService vaultService;

    @Test
    void getSettingsReturnsMaskedHintsOnlyForAuthenticatedUsers() throws Exception {
        UUID id = UUID.randomUUID();
        when(vaultService.getSettingsView()).thenReturn(new LlmSettingsViewDto(
                "LOCAL_OLLAMA",
                id,
                true,
                Instant.now(),
                "qwen2.5:7b",
                List.of(new SavedApiKeyDto(
                        id, "OpenAI", "openai", "https://api.openai.com/v1", "gpt-4o-mini",
                        "sk-pro...9999", "v1", "VERIFIED", null, Instant.now(), Instant.now()
                ))
        ));

        // Unauthenticated fails closed with 401
        mockMvc.perform(get("/api/v1/settings/llm"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        mockMvc.perform(get("/api/v1/settings/llm")
                        .header("Authorization", "Bearer " + analystToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeMode").value("LOCAL_OLLAMA"))
                .andExpect(jsonPath("$.keys[0].keyHint").value("sk-pro...9999"));

        // Zero-role JWT fails closed with 403 on GET /api/v1/settings/llm
        mockMvc.perform(get("/api/v1/settings/llm")
                        .with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt()
                                .jwt(j -> j.subject("no-role-user").claim("tenant_id", "TENANT_ALPHA"))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void modeSwitchTypedExceptionsMapTo409And428And503AndEnforceRbac() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        String officerToken = devJwtService.issueForPersona("officer-alpha").token();

        // Analyst cannot mutate BYOK settings -> 403
        mockMvc.perform(put("/api/v1/settings/llm/mode")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"BYOK_API\",\"ackExternalRetention\":true}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        when(vaultService.setRuntimeMode(any()))
                .thenThrow(new MissingActiveKeyException("No saved key"))
                .thenThrow(new RetentionAckRequiredException("Consent required"));

        mockMvc.perform(put("/api/v1/settings/llm/mode")
                        .header("Authorization", "Bearer " + officerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"BYOK_API\",\"ackExternalRetention\":true}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MISSING_ACTIVE_API_KEY"));

        mockMvc.perform(put("/api/v1/settings/llm/mode")
                        .header("Authorization", "Bearer " + officerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"BYOK_API\",\"ackExternalRetention\":false}"))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("RETENTION_ACK_REQUIRED"));

        when(vaultService.createKey(any()))
                .thenThrow(new VaultNotConfiguredException("KEK missing"));

        mockMvc.perform(post("/api/v1/settings/llm/keys")
                        .header("Authorization", "Bearer " + officerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"providerDialect\":\"openai\",\"apiKey\":\"sk-abc123456789\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("KEK_NOT_CONFIGURED"));
    }
}
