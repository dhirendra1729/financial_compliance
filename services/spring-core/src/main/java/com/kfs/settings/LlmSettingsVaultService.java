package com.kfs.settings;

import com.kfs.client.PythonLlmClient;
import com.kfs.security.KfsSecurityContext;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Fail-closed AES-256-GCM BYOK Settings keystore with GCM AAD binding, Dify-style masked GETs,
 * and transient memory clearing for runtime Local LLM <-> External API Key switching.
 */
@Service
public class LlmSettingsVaultService {

    private static final Logger log = LoggerFactory.getLogger(LlmSettingsVaultService.class);
    private static final int GCM_IV_BYTES = 16;
    private static final int GCM_TAG_BITS = 128;
    public static final String HIDDEN_VALUE = "__HIDDEN__";
    public static final String MODE_LOCAL = "LOCAL_OLLAMA";
    public static final String MODE_BYOK = "BYOK_API";

    private static final Set<String> VALID_DIALECTS = Set.of(
            "openai", "anthropic", "gemini", "openai_compatible"
    );

    public static class MissingActiveKeyException extends IllegalStateException {
        public MissingActiveKeyException(String msg) { super(msg); }
    }

    public static class RetentionAckRequiredException extends IllegalStateException {
        public RetentionAckRequiredException(String msg) { super(msg); }
    }

    public static class VaultNotConfiguredException extends IllegalStateException {
        public VaultNotConfiguredException(String msg) { super(msg); }
    }

    public record SavedApiKeyDto(
            UUID keyId,
            String label,
            String providerDialect,
            String baseUrl,
            String modelId,
            String keyHint,
            String kekVersion,
            String lastProbeStatus,
            String lastProbeError,
            Instant lastProbedAt,
            Instant updatedAt
    ) {}

    public record LlmSettingsViewDto(
            String activeMode,
            UUID activeKeyId,
            boolean consentAccepted,
            Instant consentAcceptedAt,
            String defaultLocalModel,
            List<SavedApiKeyDto> keys
    ) {}

    public record SaveKeyCommand(
            String label,
            String providerDialect,
            String baseUrl,
            String modelId,
            String apiKey
    ) {}

    public record SetModeCommand(
            String mode,
            UUID activeKeyId,
            Boolean ackExternalRetention
    ) {}

    public record ConnectionProbeResult(
            boolean ok,
            String status,
            String message,
            List<String> availableModels
    ) {}

    public record DispatchBundle(
            String mode,
            String providerDialect,
            String baseUrl,
            String modelId,
            byte[] decryptedKeyUtf8
    ) {
        public void clearSecret() {
            if (decryptedKeyUtf8 != null) {
                Arrays.fill(decryptedKeyUtf8, (byte) 0);
            }
        }
    }

    private final JdbcTemplate jdbcTemplate;
    private final ObjectProvider<PythonLlmClient> pythonLlmClientProvider;
    private final SecretKey kek;
    private final String kekVersion;
    private final SecureRandom rng = new SecureRandom();

    public LlmSettingsVaultService(
            JdbcTemplate jdbcTemplate,
            ObjectProvider<PythonLlmClient> pythonLlmClientProvider,
            Environment env,
            @Value("${kfs.vault.kek-base64:}") String kekBase64,
            @Value("${kfs.vault.kek-version:v1}") String kekVersion,
            @Value("${kfs.vault.allow-dev-fallback:true}") boolean allowDevFallback
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.pythonLlmClientProvider = pythonLlmClientProvider;
        this.kekVersion = (kekVersion == null || kekVersion.isBlank()) ? "v1" : kekVersion.trim();
        this.kek = resolveKek(env, kekBase64, allowDevFallback);
    }

    private static SecretKey resolveKek(Environment env, String kekBase64, boolean allowDevFallback) {
        if (kekBase64 != null && !kekBase64.isBlank()) {
            byte[] decoded = Base64.getDecoder().decode(kekBase64.trim());
            if (decoded.length != 32) {
                throw new IllegalArgumentException("KFS_VAULT_KEK_BASE64 must decode to 32 bytes (256-bit AES)");
            }
            SecretKey key = new SecretKeySpec(decoded, "AES");
            Arrays.fill(decoded, (byte) 0);
            return key;
        }
        String[] activeProfiles = env.getActiveProfiles();
        boolean nonDevProfile = Arrays.stream(activeProfiles)
                .map(p -> p.toLowerCase(Locale.ROOT))
                .anyMatch(p -> p.contains("prod") || p.contains("staging"));
        if (nonDevProfile || !allowDevFallback) {
            log.error("KFS_VAULT_KEK_BASE64 is missing in non-dev/fail-closed mode; BYOK vault operations will refuse.");
            return null;
        }
        log.warn("Using ephemeral dev KEK derivation because KFS_VAULT_KEK_BASE64 is blank in dev mode.");
        try {
            byte[] devBytes = MessageDigest.getInstance("SHA-256")
                    .digest("kfs-dev-settings-vault-kek-local-only".getBytes(StandardCharsets.UTF_8));
            return new SecretKeySpec(devBytes, "AES");
        } catch (Exception ex) {
            throw new IllegalStateException("Unable to derive dev KEK", ex);
        }
    }

    private SecretKey requireKek() {
        if (this.kek == null) {
            throw new VaultNotConfiguredException(
                    "KFS_VAULT_KEK_BASE64 must be configured in production before storing or using BYOK API keys."
            );
        }
        return this.kek;
    }

    public LlmSettingsViewDto getSettingsView() {
        String tenantId = resolveTenantId();
        var stateRows = jdbcTemplate.query(
                "SELECT active_mode, active_key_id, byok_consent_accepted_at FROM settings.llm_runtime_state WHERE tenant_id = ?",
                (rs, rowNum) -> {
                    String mode = rs.getString("active_mode");
                    String rawActiveId = rs.getString("active_key_id");
                    UUID activeId = rawActiveId != null ? UUID.fromString(rawActiveId) : null;
                    Timestamp consentTs = rs.getTimestamp("byok_consent_accepted_at");
                    return new Object[]{mode, activeId, consentTs != null ? consentTs.toInstant() : null};
                },
                tenantId
        );

        String mode = MODE_LOCAL;
        UUID activeKeyId = null;
        Instant consentAt = null;
        if (!stateRows.isEmpty()) {
            Object[] row = stateRows.getFirst();
            mode = (String) row[0];
            activeKeyId = (UUID) row[1];
            consentAt = (Instant) row[2];
        }

        List<SavedApiKeyDto> keys = jdbcTemplate.query(
                """
                SELECT key_id, label, provider_dialect, base_url, model_id, key_hint, kek_version,
                       last_probe_status, last_probe_error, last_probed_at, updated_at
                FROM settings.llm_api_keys
                ORDER BY created_at ASC
                """,
                (rs, rowNum) -> mapSavedKeyDto(rs)
        );

        return new LlmSettingsViewDto(mode, activeKeyId, consentAt != null, consentAt, "qwen2.5:7b", keys);
    }

    @Transactional
    public SavedApiKeyDto createKey(SaveKeyCommand cmd) {
        SecretKey key = requireKek();
        String dialect = normalizeDialect(cmd.providerDialect());
        String baseUrl = validateAndCanonicalizeBaseUrl(dialect, cmd.baseUrl());
        String modelId = normalizeModel(dialect, cmd.modelId());
        String label = (cmd.label() == null || cmd.label().isBlank())
                ? dialect.toUpperCase(Locale.ROOT) + " Key"
                : cmd.label().trim();
        if (cmd.apiKey() == null || cmd.apiKey().isBlank() || HIDDEN_VALUE.equals(cmd.apiKey())) {
            throw new IllegalArgumentException("A non-empty API key is required.");
        }

        UUID keyId = UUID.randomUUID();
        byte[] rawSecret = cmd.apiKey().trim().getBytes(StandardCharsets.UTF_8);
        try {
            String hint = computeKeyHint(cmd.apiKey().trim());
            byte[] iv = new byte[GCM_IV_BYTES];
            rng.nextBytes(iv);
            byte[] aad = buildAad(keyId, dialect, kekVersion);
            byte[] cipherBytes = aesGcmEncrypt(key, iv, aad, rawSecret);

            jdbcTemplate.update(
                    """
                    INSERT INTO settings.llm_api_keys (
                        key_id, label, provider_dialect, base_url, model_id, key_hint, kek_version,
                        encrypted_key, iv_bytes, last_probe_status, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNVERIFIED', NOW(), NOW())
                    """,
                    keyId, label, dialect, baseUrl, modelId, hint, kekVersion, cipherBytes, iv
            );

            // Auto-select first added key as activeKeyId if none is selected yet (stays in current mode)
            String tenantId = resolveTenantId();
            jdbcTemplate.update(
                    """
                    INSERT INTO settings.llm_runtime_state (tenant_id, active_mode, active_key_id, updated_at)
                    VALUES (?, 'LOCAL_OLLAMA', ?, NOW())
                    ON CONFLICT (tenant_id) DO UPDATE
                    SET active_key_id = COALESCE(settings.llm_runtime_state.active_key_id, EXCLUDED.active_key_id),
                        updated_at = NOW()
                    """,
                    tenantId, keyId
            );
            return getKeyDtoOrThrow(keyId);
        } finally {
            Arrays.fill(rawSecret, (byte) 0);
        }
    }

    @Transactional
    public SavedApiKeyDto updateKey(UUID keyId, SaveKeyCommand cmd) {
        SecretKey key = requireKek();
        SavedApiKeyDto existing = getKeyDtoOrThrow(keyId);
        String dialect = normalizeDialect(cmd.providerDialect() != null ? cmd.providerDialect() : existing.providerDialect());
        String baseUrl = validateAndCanonicalizeBaseUrl(dialect, cmd.baseUrl() != null ? cmd.baseUrl() : existing.baseUrl());
        String modelId = normalizeModel(dialect, cmd.modelId() != null ? cmd.modelId() : existing.modelId());
        String label = (cmd.label() == null || cmd.label().isBlank()) ? existing.label() : cmd.label().trim();

        boolean keepExistingSecret = cmd.apiKey() == null || cmd.apiKey().isBlank() || HIDDEN_VALUE.equals(cmd.apiKey());
        byte[] existingRaw = null;
        byte[] newRaw = null;
        try {
            // Re-encrypt under latest AAD if dialect changed or secret replaced cleanly
            byte[] secretToStore;
            String newHint = existing.keyHint();
            if (keepExistingSecret) {
                existingRaw = decryptKeyBytes(keyId);
                secretToStore = existingRaw;
            } else {
                newRaw = cmd.apiKey().trim().getBytes(StandardCharsets.UTF_8);
                secretToStore = newRaw;
                newHint = computeKeyHint(cmd.apiKey().trim());
            }
            byte[] iv = new byte[GCM_IV_BYTES];
            rng.nextBytes(iv);
            byte[] aad = buildAad(keyId, dialect, kekVersion);
            byte[] cipherBytes = aesGcmEncrypt(key, iv, aad, secretToStore);

            jdbcTemplate.update(
                    """
                    UPDATE settings.llm_api_keys
                    SET label = ?, provider_dialect = ?, base_url = ?, model_id = ?, key_hint = ?,
                        kek_version = ?, encrypted_key = ?, iv_bytes = ?, last_probe_status = 'UNVERIFIED',
                        last_probe_error = NULL, updated_at = NOW()
                    WHERE key_id = ?
                    """,
                    label, dialect, baseUrl, modelId, newHint, kekVersion, cipherBytes, iv, keyId
            );
            return getKeyDtoOrThrow(keyId);
        } finally {
            if (existingRaw != null) Arrays.fill(existingRaw, (byte) 0);
            if (newRaw != null) Arrays.fill(newRaw, (byte) 0);
        }
    }

    @Transactional
    public ConnectionProbeResult testKeyConnection(UUID keyId, boolean runFallbackChat) {
        SavedApiKeyDto dto = getKeyDtoOrThrow(keyId);
        PythonLlmClient client = pythonLlmClientProvider.getIfAvailable();
        if (client == null) {
            throw new IllegalStateException("Python LLM client unavailable for connection probe");
        }
        byte[] secretBytes = decryptKeyBytes(keyId);
        try {
            String keyStr = new String(secretBytes, StandardCharsets.UTF_8);
            var req = new PythonLlmClient.TestConnectionRequest(
                    dto.providerDialect(),
                    dto.baseUrl(),
                    dto.modelId(),
                    keyStr,
                    runFallbackChat
            );
            var res = client.testConnection(req);
            jdbcTemplate.update(
                    """
                    UPDATE settings.llm_api_keys
                    SET last_probe_status = ?, last_probe_error = ?, last_probed_at = NOW(), updated_at = NOW()
                    WHERE key_id = ?
                    """,
                    res.ok() ? res.status() : "FAILED",
                    res.ok() ? null : truncate(res.message(), 250),
                    keyId
            );
            return new ConnectionProbeResult(res.ok(), res.status(), res.message(), res.availableModels());
        } finally {
            Arrays.fill(secretBytes, (byte) 0);
        }
    }

    @Transactional
    public LlmSettingsViewDto setRuntimeMode(SetModeCommand cmd) {
        String tenantId = resolveTenantId();
        String targetMode = cmd.mode() == null ? "" : cmd.mode().trim().toUpperCase(Locale.ROOT);
        if (!MODE_LOCAL.equals(targetMode) && !MODE_BYOK.equals(targetMode)) {
            throw new IllegalArgumentException("mode must be LOCAL_OLLAMA or BYOK_API");
        }
        if (MODE_LOCAL.equals(targetMode)) {
            jdbcTemplate.update(
                    """
                    INSERT INTO settings.llm_runtime_state (tenant_id, active_mode, updated_at)
                    VALUES (?, 'LOCAL_OLLAMA', NOW())
                    ON CONFLICT (tenant_id) DO UPDATE
                    SET active_mode = 'LOCAL_OLLAMA', updated_at = NOW()
                    """,
                    tenantId
            );
            return getSettingsView();
        }

        requireKek();
        LlmSettingsViewDto current = getSettingsView();
        UUID chosenKey = cmd.activeKeyId() != null ? cmd.activeKeyId() : current.activeKeyId();
        if (chosenKey == null && !current.keys().isEmpty()) {
            chosenKey = current.keys().getFirst().keyId();
        }
        final UUID targetKeyId = chosenKey;
        if (targetKeyId == null || current.keys().stream().noneMatch(k -> k.keyId().equals(targetKeyId))) {
            throw new MissingActiveKeyException("Add an API key in Settings before switching to BYOK_API mode.");
        }

        boolean consentAccepted = current.consentAccepted() || Boolean.TRUE.equals(cmd.ackExternalRetention());
        if (!consentAccepted) {
            throw new RetentionAckRequiredException(
                    "Switching to external API mode sends prompts and documents outside your machine; explicit acknowledgement is required."
            );
        }

        jdbcTemplate.update(
                """
                INSERT INTO settings.llm_runtime_state (tenant_id, active_mode, active_key_id, byok_consent_accepted_at, updated_at)
                VALUES (?, 'BYOK_API', ?, NOW(), NOW())
                ON CONFLICT (tenant_id) DO UPDATE
                SET active_mode = 'BYOK_API',
                    active_key_id = EXCLUDED.active_key_id,
                    byok_consent_accepted_at = COALESCE(settings.llm_runtime_state.byok_consent_accepted_at, NOW()),
                    updated_at = NOW()
                """,
                tenantId, targetKeyId
        );
        return getSettingsView();
    }

    @Transactional
    public LlmSettingsViewDto deleteKey(UUID keyId) {
        String tenantId = resolveTenantId();
        jdbcTemplate.update("DELETE FROM settings.llm_api_keys WHERE key_id = ?", keyId);
        List<UUID> remaining = jdbcTemplate.query(
                "SELECT key_id FROM settings.llm_api_keys ORDER BY created_at ASC",
                (rs, rn) -> UUID.fromString(rs.getString("key_id"))
        );
        LlmSettingsViewDto current = getSettingsView();
        if (remaining.isEmpty()) {
            jdbcTemplate.update(
                    """
                    INSERT INTO settings.llm_runtime_state (tenant_id, active_mode, active_key_id, updated_at)
                    VALUES (?, 'LOCAL_OLLAMA', NULL, NOW())
                    ON CONFLICT (tenant_id) DO UPDATE
                    SET active_mode = 'LOCAL_OLLAMA', active_key_id = NULL, updated_at = NOW()
                    """,
                    tenantId
            );
        } else if (keyId.equals(current.activeKeyId())) {
            jdbcTemplate.update(
                    """
                    INSERT INTO settings.llm_runtime_state (tenant_id, active_mode, active_key_id, updated_at)
                    VALUES (?, 'LOCAL_OLLAMA', ?, NOW())
                    ON CONFLICT (tenant_id) DO UPDATE
                    SET active_key_id = EXCLUDED.active_key_id, updated_at = NOW()
                    """,
                    tenantId, remaining.getFirst()
            );
        }
        return getSettingsView();
    }

    @Transactional
    public LlmSettingsViewDto revokeAllKeys() {
        String tenantId = resolveTenantId();
        jdbcTemplate.update("DELETE FROM settings.llm_api_keys");
        jdbcTemplate.update(
                """
                INSERT INTO settings.llm_runtime_state (tenant_id, active_mode, active_key_id, updated_at)
                VALUES (?, 'LOCAL_OLLAMA', NULL, NOW())
                ON CONFLICT (tenant_id) DO UPDATE
                SET active_mode = 'LOCAL_OLLAMA', active_key_id = NULL, updated_at = NOW()
                """,
                tenantId
        );
        return getSettingsView();
    }

    /**
     * Resolves transient runtime headers for outgoing PythonLlmClient requests.
     * Caller MUST invoke bundle.clearSecret() in a finally block after building HTTP headers.
     */
    public DispatchBundle resolveDispatchBundle() {
        String tenantId = resolveTenantId();
        var rows = jdbcTemplate.query(
                """
                SELECT s.active_mode, k.key_id, k.provider_dialect, k.base_url, k.model_id,
                       k.kek_version, k.encrypted_key, k.iv_bytes
                FROM settings.llm_runtime_state s
                LEFT JOIN settings.llm_api_keys k ON s.active_key_id = k.key_id
                WHERE s.tenant_id = ?
                """,
                (rs, rowNum) -> {
                    String mode = rs.getString("active_mode");
                    String rawKeyId = rs.getString("key_id");
                    if (!MODE_BYOK.equals(mode) || rawKeyId == null) {
                        return new DispatchBundle(MODE_LOCAL, null, null, null, null);
                    }
                    UUID kid = UUID.fromString(rawKeyId);
                    String dialect = rs.getString("provider_dialect");
                    String baseUrl = rs.getString("base_url");
                    String modelId = rs.getString("model_id");
                    String kVer = rs.getString("kek_version");
                    byte[] ct = rs.getBytes("encrypted_key");
                    byte[] iv = rs.getBytes("iv_bytes");
                    byte[] pt = aesGcmDecrypt(requireKek(), iv, buildAad(kid, dialect, kVer), ct);
                    return new DispatchBundle(MODE_BYOK, dialect, baseUrl, modelId, pt);
                },
                tenantId
        );
        return rows.isEmpty() ? new DispatchBundle(MODE_LOCAL, null, null, null, null) : rows.getFirst();
    }

    private static String resolveTenantId() {
        return KfsSecurityContext.currentTenantIdOrDefault("TENANT_ALPHA");
    }

    private SavedApiKeyDto getKeyDtoOrThrow(UUID keyId) {
        List<SavedApiKeyDto> rows = jdbcTemplate.query(
                """
                SELECT key_id, label, provider_dialect, base_url, model_id, key_hint, kek_version,
                       last_probe_status, last_probe_error, last_probed_at, updated_at
                FROM settings.llm_api_keys WHERE key_id = ?
                """,
                (rs, rowNum) -> mapSavedKeyDto(rs),
                keyId
        );
        if (rows.isEmpty()) {
            throw new IllegalArgumentException("API key profile not found: " + keyId);
        }
        return rows.getFirst();
    }

    private byte[] decryptKeyBytes(UUID keyId) {
        SecretKey key = requireKek();
        List<byte[]> rows = jdbcTemplate.query(
                "SELECT provider_dialect, kek_version, encrypted_key, iv_bytes FROM settings.llm_api_keys WHERE key_id = ?",
                (rs, rn) -> {
                    String dialect = rs.getString("provider_dialect");
                    String kVer = rs.getString("kek_version");
                    byte[] ct = rs.getBytes("encrypted_key");
                    byte[] iv = rs.getBytes("iv_bytes");
                    return aesGcmDecrypt(key, iv, buildAad(keyId, dialect, kVer), ct);
                },
                keyId
        );
        if (rows.isEmpty()) {
            throw new IllegalArgumentException("API key profile not found: " + keyId);
        }
        return rows.getFirst();
    }

    public static String computeKeyHint(String rawKey) {
        String s = rawKey == null ? "" : rawKey.trim();
        if (s.length() <= 8) {
            return "************";
        }
        return s.substring(0, 6) + "..." + s.substring(s.length() - 4);
    }

    public static String validateAndCanonicalizeBaseUrl(String dialect, String rawUrl) {
        String candidate = (rawUrl == null || rawUrl.isBlank()) ? defaultBaseUrl(dialect) : rawUrl.trim();
        if (candidate == null || candidate.isBlank()) {
            throw new IllegalArgumentException("Custom OpenAI-compatible endpoints require an https:// base_url.");
        }
        if (candidate.contains("\\") || candidate.contains("@") || candidate.contains("?") || candidate.contains("#")) {
            throw new IllegalArgumentException("Invalid characters in base_url (userinfo, backslashes, queries, fragments forbidden).");
        }
        URI uri;
        try {
            uri = URI.create(candidate);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Malformed base_url: " + candidate);
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            throw new IllegalArgumentException("External BYOK base_url must start with https://");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("base_url must contain a valid hostname.");
        }
        String lowerHost = host.toLowerCase(Locale.ROOT).replaceAll("^\\[|\\]$", "");
        if (lowerHost.equals("localhost")
                || lowerHost.equals("host.docker.internal")
                || lowerHost.equals("metadata.google.internal")
                || lowerHost.endsWith(".local")
                || lowerHost.endsWith(".internal")
                || lowerHost.endsWith(".localhost")) {
            throw new IllegalArgumentException("Blocked internal hostname in base_url: " + lowerHost);
        }
        if (uri.getRawPath() != null && Arrays.asList(uri.getRawPath().split("/")).contains("..")) {
            throw new IllegalArgumentException("Path traversal '..' forbidden in base_url");
        }
        // Reject literal internal/link-local/NAT64 IPs immediately
        if (lowerHost.startsWith("127.") || lowerHost.startsWith("10.") || lowerHost.startsWith("169.254.")
                || lowerHost.startsWith("192.168.") || lowerHost.startsWith("0.")
                || lowerHost.startsWith("64:ff9b:") || lowerHost.startsWith("::ffff:")
                || lowerHost.startsWith("fc") || lowerHost.startsWith("fd") || lowerHost.startsWith("fe80:")
                || lowerHost.equals("::1") || lowerHost.equals("::")) {
            throw new IllegalArgumentException("Blocked internal/reserved IP literal in base_url.");
        }
        // Check numeric IPv4 private 172.16/12 or CGNAT 100.64/10 if literal digits
        if (lowerHost.matches("\\d+\\.\\d+\\.\\d+\\.\\d+")) {
            try {
                InetAddress addr = InetAddress.getByName(lowerHost);
                if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isLinkLocalAddress()
                        || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
                    throw new IllegalArgumentException("Blocked non-public IP literal in base_url.");
                }
            } catch (IllegalArgumentException ex) {
                throw ex;
            } catch (Exception ignored) {
                throw new IllegalArgumentException("Invalid IP literal in base_url.");
            }
        }
        String path = uri.getRawPath() == null ? "" : uri.getRawPath().replaceAll("/+$", "");
        int port = uri.getPort();
        String portSuffix = (port == -1 || port == 443) ? "" : ":" + port;
        return "https://" + lowerHost + portSuffix + path;
    }

    private static String normalizeDialect(String raw) {
        String d = (raw == null ? "openai_compatible" : raw.trim().toLowerCase(Locale.ROOT));
        if (!VALID_DIALECTS.contains(d)) {
            throw new IllegalArgumentException("Unsupported providerDialect: " + raw);
        }
        return d;
    }

    private static String defaultBaseUrl(String dialect) {
        return switch (dialect) {
            case "openai" -> "https://api.openai.com/v1";
            case "anthropic" -> "https://api.anthropic.com";
            case "gemini" -> "https://generativelanguage.googleapis.com/v1beta";
            default -> null;
        };
    }

    private static String normalizeModel(String dialect, String rawModel) {
        if (rawModel != null && !rawModel.isBlank()) {
            return rawModel.trim();
        }
        return switch (dialect) {
            case "openai" -> "gpt-4o-mini";
            case "anthropic" -> "claude-3-5-sonnet-latest";
            case "gemini" -> "gemini-2.5-flash";
            default -> "gpt-4o-mini";
        };
    }

    private static byte[] buildAad(UUID keyId, String dialect, String kekVer) {
        return (keyId + "|" + dialect + "|" + kekVer).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] aesGcmEncrypt(SecretKey key, byte[] iv, byte[] aad, byte[] plaintext) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(aad);
            return cipher.doFinal(plaintext);
        } catch (Exception ex) {
            throw new IllegalStateException("AES-256-GCM encryption failed", ex);
        }
    }

    private static byte[] aesGcmDecrypt(SecretKey key, byte[] iv, byte[] aad, byte[] ciphertext) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(aad);
            return cipher.doFinal(ciphertext);
        } catch (Exception ex) {
            throw new IllegalStateException("AES-256-GCM decryption failed (tampered AAD or invalid KEK)", ex);
        }
    }

    private static SavedApiKeyDto mapSavedKeyDto(ResultSet rs) throws SQLException {
        Timestamp probed = rs.getTimestamp("last_probed_at");
        Timestamp updated = rs.getTimestamp("updated_at");
        return new SavedApiKeyDto(
                UUID.fromString(rs.getString("key_id")),
                rs.getString("label"),
                rs.getString("provider_dialect"),
                rs.getString("base_url"),
                rs.getString("model_id"),
                rs.getString("key_hint"),
                rs.getString("kek_version"),
                rs.getString("last_probe_status"),
                rs.getString("last_probe_error"),
                probed != null ? probed.toInstant() : null,
                updated != null ? updated.toInstant() : Instant.now()
        );
    }

    private static String truncate(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }
}
