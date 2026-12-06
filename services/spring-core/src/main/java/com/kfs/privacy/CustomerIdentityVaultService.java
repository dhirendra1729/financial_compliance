package com.kfs.privacy;

import com.kfs.customers.IndianDataNormalizer;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Separates encrypted PII + customer_salt from immutable audit logs using AES-256-GCM envelope encryption.
 * Supports lawful DPDP Section 12 crypto-shredding after statutory legal_retention_until expires.
 */
@Service
public class CustomerIdentityVaultService {

    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;

    public record VaultedIdentityReceipt(
            String customerPseudonymToken,
            LocalDate legalRetentionUntil,
            Map<String, String> fieldHmacs
    ) {}

    public record DecryptedIdentity(
            String customerPseudonymToken,
            String companyId,
            String piiJson,
            LocalDate legalRetentionUntil
    ) {}

    private final JdbcTemplate jdbc;
    private final SecretKey masterKek;
    private final String pseudonymSecret;
    private final SecureRandom rng = new SecureRandom();

    public CustomerIdentityVaultService(
            JdbcTemplate jdbc,
            @Value("${kfs.vault.kek-base64:}") String kekBase64,
            @Value("${kfs.batch.pseudonym-secret:dev-p3-hmac-secret-change-in-prod}") String pseudonymSecret
    ) {
        this.jdbc = jdbc;
        this.pseudonymSecret = pseudonymSecret;
        this.masterKek = initKek(kekBase64);
    }

    @Transactional
    public VaultedIdentityReceipt vaultIdentity(
            String companyId,
            String rawCustomerId,
            String rawPiiJson,
            LocalDate legalRetentionUntil,
            Map<String, String> provenanceFields
    ) {
        if (companyId == null || companyId.isBlank() || rawCustomerId == null || rawCustomerId.isBlank()) {
            throw new IllegalArgumentException("companyId and rawCustomerId are required");
        }
        LocalDate retention = legalRetentionUntil != null ? legalRetentionUntil : LocalDate.now().plusYears(5);
        String token = IndianDataNormalizer.pseudonymizeCustomerId(pseudonymSecret, companyId, rawCustomerId);

        byte[] dekBytes = generateAes256Key();
        byte[] customerSalt = new byte[32];
        rng.nextBytes(customerSalt);

        byte[] encryptedPii = aesGcmEncrypt(dekBytes, rawPiiJson.getBytes(StandardCharsets.UTF_8));
        byte[] wrappedDek = aesGcmEncrypt(masterKek.getEncoded(), dekBytes);

        jdbc.update("""
                INSERT INTO privacy.customer_identity_vault (
                    customer_pseudonym_token, company_id, encrypted_pii_blob,
                    customer_salt, wrapped_dek, legal_retention_until
                )
                VALUES (?, ?, ?, ?, ?, ?::date)
                ON CONFLICT (customer_pseudonym_token) DO UPDATE
                SET encrypted_pii_blob = EXCLUDED.encrypted_pii_blob,
                    customer_salt = EXCLUDED.customer_salt,
                    wrapped_dek = EXCLUDED.wrapped_dek,
                    legal_retention_until = EXCLUDED.legal_retention_until,
                    erased_at = NULL
                """,
                token, companyId, encryptedPii, customerSalt, wrappedDek, java.sql.Date.valueOf(retention)
        );

        Map<String, String> hmacs = new LinkedHashMap<>();
        if (provenanceFields != null) {
            for (Map.Entry<String, String> e : provenanceFields.entrySet()) {
                if (e.getValue() != null) {
                    hmacs.put(e.getKey(), computeSaltedHmac(customerSalt, e.getValue()));
                }
            }
        }
        return new VaultedIdentityReceipt(token, retention, hmacs);
    }

    public DecryptedIdentity resolveIdentity(String token) {
        return jdbc.query("""
                SELECT company_id, encrypted_pii_blob, wrapped_dek, legal_retention_until, erased_at
                FROM privacy.customer_identity_vault
                WHERE customer_pseudonym_token = ?
                """,
                (rs, rn) -> {
                    if (rs.getTimestamp("erased_at") != null) {
                        throw new IllegalStateException("Customer identity has been crypto-shredded: " + token);
                    }
                    byte[] wrappedDek = rs.getBytes("wrapped_dek");
                    byte[] encPii = rs.getBytes("encrypted_pii_blob");
                    byte[] dek = aesGcmDecrypt(masterKek.getEncoded(), wrappedDek);
                    byte[] plainPii = aesGcmDecrypt(dek, encPii);
                    return new DecryptedIdentity(
                            token,
                            rs.getString("company_id"),
                            new String(plainPii, StandardCharsets.UTF_8),
                            rs.getDate("legal_retention_until").toLocalDate()
                    );
                },
                token
        ).stream().findFirst().orElseThrow(() -> new IllegalArgumentException("Vault token not found: " + token));
    }

    @Transactional
    public void erasePostRetention(String token, LocalDate asOfDate) {
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        LocalDate holdUntil = jdbc.query("""
                SELECT legal_retention_until FROM privacy.customer_identity_vault
                WHERE customer_pseudonym_token = ?
                """,
                (rs, rn) -> rs.getDate("legal_retention_until").toLocalDate(),
                token
        ).stream().findFirst().orElseThrow(() -> new IllegalArgumentException("Vault token not found: " + token));

        if (effectiveDate.isBefore(holdUntil)) {
            throw new IllegalStateException(
                    "Statutory retention hold prevents erasure until " + holdUntil);
        }

        byte[] shredded = new byte[]{0};
        jdbc.update("""
                UPDATE privacy.customer_identity_vault
                SET encrypted_pii_blob = ?,
                    customer_salt = ?,
                    wrapped_dek = ?,
                    erased_at = now()
                WHERE customer_pseudonym_token = ?
                """,
                shredded, shredded, shredded, token
        );
    }

    public static String computeSaltedHmac(byte[] salt, String fieldValue) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(salt, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(fieldValue.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Salted HMAC failed", e);
        }
    }

    private byte[] aesGcmEncrypt(byte[] rawKey, byte[] plaintext) {
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            rng.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(rawKey, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] ct = cipher.doFinal(plaintext);
            ByteBuffer bb = ByteBuffer.allocate(iv.length + ct.length);
            bb.put(iv);
            bb.put(ct);
            return bb.array();
        } catch (Exception ex) {
            throw new IllegalStateException("AES-GCM encryption failure", ex);
        }
    }

    private byte[] aesGcmDecrypt(byte[] rawKey, byte[] ivAndCiphertext) {
        try {
            if (ivAndCiphertext == null || ivAndCiphertext.length <= GCM_IV_BYTES) {
                throw new IllegalStateException("Corrupted or shredded ciphertext");
            }
            byte[] iv = new byte[GCM_IV_BYTES];
            byte[] ct = new byte[ivAndCiphertext.length - GCM_IV_BYTES];
            System.arraycopy(ivAndCiphertext, 0, iv, 0, GCM_IV_BYTES);
            System.arraycopy(ivAndCiphertext, GCM_IV_BYTES, ct, 0, ct.length);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(rawKey, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
            return cipher.doFinal(ct);
        } catch (Exception ex) {
            throw new IllegalStateException("AES-GCM decryption failure (key shredded or invalid)", ex);
        }
    }

    private static byte[] generateAes256Key() {
        try {
            KeyGenerator kg = KeyGenerator.getInstance("AES");
            kg.init(256);
            return kg.generateKey().getEncoded();
        } catch (Exception ex) {
            throw new IllegalStateException("AES KeyGenerator unavailable", ex);
        }
    }

    private static SecretKey initKek(String kekBase64) {
        if (kekBase64 == null || kekBase64.isBlank()) {
            try {
                byte[] devDigest = MessageDigest.getInstance("SHA-256")
                        .digest("kfs-dev-vault-kek-change-in-prod".getBytes(StandardCharsets.UTF_8));
                return new SecretKeySpec(devDigest, "AES");
            } catch (Exception ex) {
                throw new IllegalStateException(ex);
            }
        }
        byte[] decoded = Base64.getDecoder().decode(kekBase64.trim());
        if (decoded.length != 32) {
            throw new IllegalArgumentException("KFS_VAULT_KEK_BASE64 must decode to exactly 32 bytes (256-bit AES)");
        }
        return new SecretKeySpec(decoded, "AES");
    }
}

