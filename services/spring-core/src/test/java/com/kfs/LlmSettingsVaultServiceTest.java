package com.kfs;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.kfs.client.PythonLlmClient;
import com.kfs.settings.LlmSettingsVaultService;
import com.kfs.settings.LlmSettingsVaultService.DispatchBundle;
import com.kfs.settings.LlmSettingsVaultService.LlmSettingsViewDto;
import com.kfs.settings.LlmSettingsVaultService.MissingActiveKeyException;
import com.kfs.settings.LlmSettingsVaultService.RetentionAckRequiredException;
import com.kfs.settings.LlmSettingsVaultService.SaveKeyCommand;
import com.kfs.settings.LlmSettingsVaultService.SavedApiKeyDto;
import com.kfs.settings.LlmSettingsVaultService.SetModeCommand;
import com.kfs.settings.LlmSettingsVaultService.VaultNotConfiguredException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.mock.env.MockEnvironment;

class LlmSettingsVaultServiceTest {

    private static String randomKekBase64() {
        byte[] key = new byte[32];
        for (int i = 0; i < key.length; i++) {
            key[i] = (byte) (i + 7);
        }
        return Base64.getEncoder().encodeToString(key);
    }

    @SuppressWarnings("unchecked")
    private static ObjectProvider<PythonLlmClient> emptyProvider() {
        return mock(ObjectProvider.class);
    }

    @Test
    void failClosedInProdWhenKekMissing() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        MockEnvironment prodEnv = new MockEnvironment().withProperty("dummy", "1");
        prodEnv.setActiveProfiles("prod");

        LlmSettingsVaultService service = new LlmSettingsVaultService(
                jdbc, emptyProvider(), prodEnv, "", "v1", true
        );

        assertThrows(VaultNotConfiguredException.class, () ->
                service.createKey(new SaveKeyCommand("OpenAI", "openai", null, "gpt-4o-mini", "sk-test-1234567890"))
        );
        assertThrows(VaultNotConfiguredException.class, () ->
                service.setRuntimeMode(new SetModeCommand("BYOK_API", null, true))
        );
    }

    @Test
    void masksKeyHintAndZeroesDispatchBundleSecret() {
        assertEquals("************", LlmSettingsVaultService.computeKeyHint("short"));
        assertEquals("sk-pro...7890", LlmSettingsVaultService.computeKeyHint("sk-proj-abc1234567890"));

        byte[] raw = "sk-super-secret-value".getBytes(StandardCharsets.UTF_8);
        DispatchBundle bundle = new DispatchBundle("BYOK_API", "openai", "https://api.openai.com/v1", "gpt-4o-mini", raw);
        bundle.clearSecret();
        assertArrayEquals(new byte[raw.length], raw);
    }

    @Test
    void rejectsSsrfInternalAndHttpBaseUrls() {
        assertThrows(IllegalArgumentException.class, () ->
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "http://api.openai.com/v1")
        );
        assertThrows(IllegalArgumentException.class, () ->
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "https://localhost:8443/v1")
        );
        assertThrows(IllegalArgumentException.class, () ->
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "https://127.0.0.1/v1")
        );
        assertThrows(IllegalArgumentException.class, () ->
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "https://169.254.169.254/latest")
        );
        assertThrows(IllegalArgumentException.class, () ->
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "https://user@api.groq.com/openai/v1")
        );
        assertThrows(IllegalArgumentException.class, () ->
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "https://[64:ff9b::1]/v1")
        );

        assertEquals(
                "https://api.groq.com/openai/v1",
                LlmSettingsVaultService.validateAndCanonicalizeBaseUrl("openai_compatible", "https://api.groq.com/openai/v1/")
        );
    }

    @Test
    @SuppressWarnings("unchecked")
    void enforcesMissingActiveKeyAndRetentionConsentOnModeSwitch() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        MockEnvironment env = new MockEnvironment();
        LlmSettingsVaultService service = new LlmSettingsVaultService(
                jdbc, emptyProvider(), env, randomKekBase64(), "v1", false
        );

        UUID keyId = UUID.randomUUID();
        AtomicReference<List<SavedApiKeyDto>> keysRef = new AtomicReference<>(List.of());

        when(jdbc.query(anyString(), any(RowMapper.class))).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            if (sql.contains("FROM settings.llm_runtime_state")) {
                return List.<Object[]>of(new Object[]{"LOCAL_OLLAMA", null, null});
            }
            return keysRef.get();
        });

        assertThrows(MissingActiveKeyException.class, () ->
                service.setRuntimeMode(new SetModeCommand("BYOK_API", null, true))
        );

        keysRef.set(List.of(new SavedApiKeyDto(
                keyId, "OpenAI Prod", "openai", "https://api.openai.com/v1",
                "gpt-4o-mini", "sk-pro...1234", "v1", "UNVERIFIED", null, null, Instant.now()
        )));

        assertThrows(RetentionAckRequiredException.class, () ->
                service.setRuntimeMode(new SetModeCommand("BYOK_API", keyId, false))
        );

        LlmSettingsViewDto ok = service.setRuntimeMode(new SetModeCommand("BYOK_API", keyId, true));
        assertNotEquals(null, ok);
    }

    @Test
    @SuppressWarnings("unchecked")
    void createKeyEncryptsWithoutPlaintextLeakAndRespectsHiddenSentinel() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        MockEnvironment env = new MockEnvironment();
        LlmSettingsVaultService service = new LlmSettingsVaultService(
                jdbc, emptyProvider(), env, randomKekBase64(), "v1", false
        );

        AtomicReference<byte[]> storedCipher = new AtomicReference<>();
        AtomicReference<byte[]> storedIv = new AtomicReference<>();
        AtomicReference<UUID> storedId = new AtomicReference<>();

        when(jdbc.update(anyString(), any(Object[].class))).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            if (sql.contains("INSERT INTO settings.llm_api_keys")) {
                storedId.set((UUID) inv.getArgument(1));
                storedCipher.set((byte[]) inv.getArgument(8));
                storedIv.set((byte[]) inv.getArgument(9));
            }
            return 1;
        });

        when(jdbc.query(anyString(), any(RowMapper.class), any())).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            if (sql.contains("FROM settings.llm_api_keys WHERE key_id")) {
                return List.of(new SavedApiKeyDto(
                        storedId.get(), "Groq Key", "openai_compatible", "https://api.groq.com/openai/v1",
                        "llama-3.3-70b-versatile", "gsk_12...abcd", "v1", "UNVERIFIED", null, null, Instant.now()
                ));
            }
            return List.of();
        });

        String rawKey = "gsk_1234567890secretabcd";
        SavedApiKeyDto created = service.createKey(new SaveKeyCommand(
                "Groq Key", "openai_compatible", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile", rawKey
        ));

        assertEquals("gsk_12...abcd", created.keyHint());
        assertFalse(new String(storedCipher.get(), StandardCharsets.UTF_8).contains("secret"));
        assertTrue(storedCipher.get().length > rawKey.length());
        assertEquals(16, storedIv.get().length);
    }
}

