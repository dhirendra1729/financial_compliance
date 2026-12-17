package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(LlmSettingsController.class)
class LlmSettingsControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private LlmSettingsVaultService vaultService;

    @Test
    void getSettingsReturnsMaskedHintsOnly() throws Exception {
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

        mockMvc.perform(get("/api/v1/settings/llm"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeMode").value("LOCAL_OLLAMA"))
                .andExpect(jsonPath("$.keys[0].keyHint").value("sk-pro...9999"));
    }

    @Test
    void modeSwitchTypedExceptionsMapTo409And428And503() throws Exception {
        when(vaultService.setRuntimeMode(any()))
                .thenThrow(new MissingActiveKeyException("No saved key"))
                .thenThrow(new RetentionAckRequiredException("Consent required"));

        mockMvc.perform(put("/api/v1/settings/llm/mode")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"BYOK_API\",\"ackExternalRetention\":true}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MISSING_ACTIVE_API_KEY"));

        mockMvc.perform(put("/api/v1/settings/llm/mode")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"BYOK_API\",\"ackExternalRetention\":false}"))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("RETENTION_ACK_REQUIRED"));

        when(vaultService.createKey(any()))
                .thenThrow(new VaultNotConfiguredException("KEK missing"));

        mockMvc.perform(post("/api/v1/settings/llm/keys")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"providerDialect\":\"openai\",\"apiKey\":\"sk-abc123456789\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("KEK_NOT_CONFIGURED"));
    }
}

