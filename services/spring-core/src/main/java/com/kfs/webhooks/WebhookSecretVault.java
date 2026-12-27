package com.kfs.webhooks;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * AES-256-GCM envelope vault for per-subscription HMAC webhook signing secrets.
 * Binds ciphertext via GCM AAD = tenantId|subscriptionId|kekVersion.
 * Fails closed if KFS_VAULT_KEK_BASE64 is absent outside explicit dev/test fallback.
 */
@Component
public class WebhookSecretVault {

    private static final Logger log = LoggerFactory.getLogger(WebhookSecretVault.class);
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;

    public record EncryptedSecret(
            byte[] ciphertext,
            byte[] iv,
            String kekVersion,
            String prefix
    ) {}

    private final SecretKey masterKek;
    private final String kekVersion;
    private final SecureRandom rng = new SecureRandom();

    public WebhookSecretVault(
            Environment env,
            @Value("${kfs.vault.kek-base64:}") String kekBase64,
            @Value("${kfs.vault.kek-version:v1}") String kekVersion,
            @Value("${kfs.vault.allow-dev-fallback:true}") boolean allowDevFallback
    ) {
        this.kekVersion = (kekVersion == null || kekVersion.isBlank()) ? "v1" : kekVersion.trim();
        this.masterKek = initKek(env, kekBase64, allowDevFallback);
    }

    public String generateSecret() {
        byte[] raw = new byte[32];
        rng.nextBytes(raw);
        return "whsec_" + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }

    public EncryptedSecret encrypt(String tenantId, UUID subscriptionId, String plaintextSecret) {
        if (plaintextSecret == null || plaintextSecret.isBlank()) {
            throw new IllegalArgumentException("Webhook secret must not be blank");
        }
        byte[] iv = new byte[GCM_IV_BYTES];
        rng.nextBytes(iv);
        byte[] aad = buildAad(tenantId, subscriptionId, kekVersion);
        byte[] pt = plaintextSecret.getBytes(StandardCharsets.UTF_8);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, masterKek, new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(aad);
            byte[] ct = cipher.doFinal(pt);
            String prefix = plaintextSecret.length() >= 12
                    ? plaintextSecret.substring(0, 12) + "..."
                    : "whsec_...";
            return new EncryptedSecret(ct, iv, kekVersion, prefix);
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to encrypt webhook signing secret", ex);
        } finally {
            Arrays.fill(pt, (byte) 0);
        }
    }

    public String decrypt(
            String tenantId,
            UUID subscriptionId,
            byte[] ciphertext,
            byte[] iv,
            String rowKekVersion
    ) {
        String kv = (rowKekVersion == null || rowKekVersion.isBlank()) ? kekVersion : rowKekVersion.trim();
        byte[] aad = buildAad(tenantId, subscriptionId, kv);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, masterKek, new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(aad);
            byte[] pt = cipher.doFinal(ciphertext);
            try {
                return new String(pt, StandardCharsets.UTF_8);
            } finally {
                Arrays.fill(pt, (byte) 0);
            }
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to decrypt webhook signing secret (AAD or key mismatch)", ex);
        }
    }

    public static byte[] buildAad(String tenantId, UUID subscriptionId, String kekVersion) {
        String t = tenantId != null ? tenantId : "";
        String sid = subscriptionId != null ? subscriptionId.toString() : "";
        String kv = kekVersion != null ? kekVersion : "v1";
        return (t + "|" + sid + "|" + kv).getBytes(StandardCharsets.UTF_8);
    }

    private static SecretKey initKek(Environment env, String kekBase64, boolean allowDevFallback) {
        if (kekBase64 != null && !kekBase64.isBlank()) {
            byte[] decoded = Base64.getDecoder().decode(kekBase64.trim());
            if (decoded.length != 32) {
                throw new IllegalStateException("KFS_VAULT_KEK_BASE64 must decode to exactly 32 bytes (AES-256)");
            }
            return new SecretKeySpec(decoded, "AES");
        }
        boolean prodActive = env != null && Arrays.stream(env.getActiveProfiles())
                .anyMatch(p -> "prod".equalsIgnoreCase(p) || "production".equalsIgnoreCase(p));
        if (!allowDevFallback || prodActive) {
            throw new IllegalStateException(
                    "KFS_VAULT_KEK_BASE64 is required when kfs.vault.allow-dev-fallback=false or prod profile is active");
        }
        try {
            KeyGenerator kg = KeyGenerator.getInstance("AES");
            kg.init(256);
            log.warn("WebhookSecretVault initialized with ephemeral dev AES-256 KEK (dev/test only)");
            return kg.generateKey();
        } catch (Exception ex) {
            throw new IllegalStateException("AES KeyGenerator unavailable", ex);
        }
    }
}

