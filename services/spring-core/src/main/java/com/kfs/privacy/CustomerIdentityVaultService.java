package com.kfs.privacy;

import com.kfs.customers.IndianDataNormalizer;
import com.kfs.security.KfsSecurityContext;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Separates encrypted PII + customer_salt from immutable audit logs using AES-256-GCM envelope encryption.
 *
 * Security hardening (GAP-05):
 * - Fail-fast startup guard refuses static dev KEK fallback when 'prod' profile is active or allowDevFallback=false.
 * - Binds AES-256-GCM AAD = (tenantId + "|" + token + "|" + kekVersion) for aad_version=2 records,
 *   while maintaining backward-compatible decryption of legacy aad_version=1 rows.
 * - Enforces DPDP statutory retention strictly against server UTC clock (ignores caller-supplied asOfDate).
 * - Emits an immutable audit ledger event on every PII reveal (actor + token, zero raw PII).
 */
@Service
public class CustomerIdentityVaultService {

    private static final Logger log = LoggerFactory.getLogger(CustomerIdentityVaultService.class);
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    public static final short AAD_VERSION_LEGACY = 1;
    public static final short AAD_VERSION_BOUND = 2;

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
    private final ObjectProvider<AuditLedgerService> auditLedgerServiceProvider;
    private final SecretKey masterKek;
    private final String kekVersion;
    private final String pseudonymSecret;
    private final Clock clock;
    private final SecureRandom rng = new SecureRandom();

    @Autowired
    public CustomerIdentityVaultService(
            JdbcTemplate jdbc,
            Environment env,
            ObjectProvider<AuditLedgerService> auditLedgerServiceProvider,
            @Value("${kfs.vault.kek-base64:}") String kekBase64,
            @Value("${kfs.vault.kek-version:v1}") String kekVersion,
            @Value("${kfs.vault.allow-dev-fallback:true}") boolean allowDevFallback,
            @Value("${kfs.batch.pseudonym-secret:dev-p3-hmac-secret-change-in-prod}") String pseudonymSecret
    ) {
        this(jdbc, env, auditLedgerServiceProvider, kekBase64, kekVersion, allowDevFallback, pseudonymSecret, Clock.systemUTC());
    }

    public CustomerIdentityVaultService(
            JdbcTemplate jdbc,
            Environment env,
            ObjectProvider<AuditLedgerService> auditLedgerServiceProvider,
            String kekBase64,
            String kekVersion,
            boolean allowDevFallback,
            String pseudonymSecret,
            Clock clock
    ) {
        this.jdbc = jdbc;
        this.auditLedgerServiceProvider = auditLedgerServiceProvider;
        this.kekVersion = (kekVersion == null || kekVersion.isBlank()) ? "v1" : kekVersion.trim();
        this.pseudonymSecret = pseudonymSecret;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.masterKek = initKek(env, kekBase64, allowDevFallback);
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
        String tenantId = KfsSecurityContext.currentTenantIdOrDefault("TENANT_ALPHA");
        LocalDate retention = legalRetentionUntil != null
                ? legalRetentionUntil
                : LocalDate.now(clock).plusYears(5);
        String token = IndianDataNormalizer.pseudonymizeCustomerId(pseudonymSecret, companyId, rawCustomerId);

        byte[] dekBytes = generateAes256Key();
        byte[] customerSalt = new byte[32];
        rng.nextBytes(customerSalt);
        byte[] aad = buildVaultAad(tenantId, token, kekVersion);

        try {
            byte[] encryptedPii = aesGcmEncrypt(dekBytes, rawPiiJson.getBytes(StandardCharsets.UTF_8), aad);
            byte[] wrappedDek = aesGcmEncrypt(masterKek.getEncoded(), dekBytes, aad);

            jdbc.update("""
                    INSERT INTO privacy.customer_identity_vault (
                        customer_pseudonym_token, company_id, encrypted_pii_blob,
                        customer_salt, wrapped_dek, legal_retention_until,
                        kek_version, aad_version, tenant_id
                    )
                    VALUES (?, ?, ?, ?, ?, ?::date, ?, ?, ?)
                    ON CONFLICT (tenant_id, customer_pseudonym_token) DO UPDATE
                    SET encrypted_pii_blob = EXCLUDED.encrypted_pii_blob,
                        customer_salt = EXCLUDED.customer_salt,
                        wrapped_dek = EXCLUDED.wrapped_dek,
                        legal_retention_until = EXCLUDED.legal_retention_until,
                        kek_version = EXCLUDED.kek_version,
                        aad_version = EXCLUDED.aad_version,
                        erased_at = NULL
                    """,
                    token, companyId, encryptedPii, customerSalt, wrappedDek,
                    java.sql.Date.valueOf(retention), kekVersion, AAD_VERSION_BOUND, tenantId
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
        } finally {
            Arrays.fill(dekBytes, (byte) 0);
        }
    }

    @Transactional
    public DecryptedIdentity resolveIdentity(String token) {
        DecryptedVaultRow row = jdbc.query("""
                SELECT tenant_id, company_id, encrypted_pii_blob, wrapped_dek,
                       legal_retention_until, erased_at, kek_version, aad_version
                FROM privacy.customer_identity_vault
                WHERE customer_pseudonym_token = ?
                """,
                (rs, rn) -> {
                    if (rs.getTimestamp("erased_at") != null) {
                        throw new IllegalStateException("Customer identity has been crypto-shredded: " + token);
                    }
                    String rowTenantId = rs.getString("tenant_id");
                    String companyId = rs.getString("company_id");
                    byte[] wrappedDek = rs.getBytes("wrapped_dek");
                    byte[] encPii = rs.getBytes("encrypted_pii_blob");
                    String rowKekVersion = rs.getString("kek_version");
                    short aadVersion = rs.getShort("aad_version");

                    byte[] aad = aadVersion >= AAD_VERSION_BOUND
                            ? buildVaultAad(rowTenantId, token, rowKekVersion != null ? rowKekVersion : "v1")
                            : null;
                    byte[] dek = aesGcmDecrypt(masterKek.getEncoded(), wrappedDek, aad);
                    try {
                        byte[] plainPii = aesGcmDecrypt(dek, encPii, aad);
                        return new DecryptedVaultRow(
                                rowTenantId,
                                rowKekVersion != null ? rowKekVersion : "v1",
                                aadVersion,
                                new DecryptedIdentity(
                                        token,
                                        companyId,
                                        new String(plainPii, StandardCharsets.UTF_8),
                                        rs.getDate("legal_retention_until").toLocalDate()
                                )
                        );
                    } finally {
                        Arrays.fill(dek, (byte) 0);
                    }
                },
                token
        ).stream().findFirst().orElseThrow(() -> new IllegalArgumentException("Vault token not found: " + token));

        // Emit immutable reveal audit event (strictly zero raw PII in audit payload)
        AuditLedgerService auditLedger = auditLedgerServiceProvider != null
                ? auditLedgerServiceProvider.getIfAvailable()
                : null;
        if (auditLedger != null) {
            String actor = KfsSecurityContext.currentSubjectOrFallback("system");
            auditLedger.appendEvent(
                    "PRIVACY_VAULT:" + row.tenantId(),
                    "PII_VAULT_REVEAL",
                    token,
                    null,
                    null,
                    null,
                    "REVEALED",
                    List.of(),
                    Map.of(),
                    row.identity().legalRetentionUntil(),
                    Map.of(
                            "actor", actor,
                            "companyId", row.identity().companyId(),
                            "kekVersion", row.kekVersion(),
                            "aadVersion", row.aadVersion()
                    )
            );
        }
        return row.identity();
    }

    /**
     * Crypto-shreds vaulted PII ONLY once statutory retention has elapsed against server UTC clock.
     */
    @Transactional
    public void eraseVaultToken(String token) {
        LocalDate serverTodayUtc = LocalDate.now(clock.withZone(ZoneOffset.UTC));
        LocalDate holdUntil = jdbc.query("""
                SELECT legal_retention_until FROM privacy.customer_identity_vault
                WHERE customer_pseudonym_token = ?
                """,
                (rs, rn) -> rs.getDate("legal_retention_until").toLocalDate(),
                token
        ).stream().findFirst().orElseThrow(() -> new IllegalArgumentException("Vault token not found: " + token));

        if (serverTodayUtc.isBefore(holdUntil)) {
            throw new IllegalStateException(
                    "Statutory retention hold prevents erasure until " + holdUntil + " (server UTC date=" + serverTodayUtc + ")"
            );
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

        AuditLedgerService auditLedger = auditLedgerServiceProvider != null
                ? auditLedgerServiceProvider.getIfAvailable()
                : null;
        if (auditLedger != null) {
            String tenantId = KfsSecurityContext.currentTenantIdOrDefault("TENANT_ALPHA");
            String actor = KfsSecurityContext.currentSubjectOrFallback("system");
            auditLedger.appendEvent(
                    "PRIVACY_VAULT:" + tenantId,
                    "PII_VAULT_ERASED",
                    token,
                    null,
                    null,
                    null,
                    "CRYPTO_SHREDDED",
                    List.of(),
                    Map.of(),
                    holdUntil,
                    Map.of("actor", actor, "serverDateUtc", serverTodayUtc.toString())
            );
        }
    }

    /**
     * Backward-compatible method signature: ALWAYS ignores caller-supplied asOfDate
     * and enforces retention strictly against server UTC clock (GAP-05).
     */
    @Transactional
    public void erasePostRetention(String token, LocalDate ignoredCallerAsOfDate) {
        eraseVaultToken(token);
    }

    public static byte[] buildVaultAad(String tenantId, String token, String kekVersion) {
        String t = tenantId != null ? tenantId : "";
        String tok = token != null ? token : "";
        String kv = kekVersion != null ? kekVersion : "v1";
        return (t + "|" + tok + "|" + kv).getBytes(StandardCharsets.UTF_8);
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

    private byte[] aesGcmEncrypt(byte[] rawKey, byte[] plaintext, byte[] aad) {
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            rng.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(rawKey, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
            if (aad != null && aad.length > 0) {
                cipher.updateAAD(aad);
            }
            byte[] ct = cipher.doFinal(plaintext);
            ByteBuffer bb = ByteBuffer.allocate(iv.length + ct.length);
            bb.put(iv);
            bb.put(ct);
            return bb.array();
        } catch (Exception ex) {
            throw new IllegalStateException("AES-GCM encryption failure", ex);
        }
    }

    private byte[] aesGcmDecrypt(byte[] rawKey, byte[] ivAndCiphertext, byte[] aad) {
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
            if (aad != null && aad.length > 0) {
                cipher.updateAAD(aad);
            }
            return cipher.doFinal(ct);
        } catch (Exception ex) {
            throw new IllegalStateException("AES-GCM decryption failure (key shredded, AAD mismatch, or invalid KEK)", ex);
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

    private static SecretKey initKek(Environment env, String kekBase64, boolean allowDevFallback) {
        if (kekBase64 != null && !kekBase64.isBlank()) {
            byte[] decoded = Base64.getDecoder().decode(kekBase64.trim());
            if (decoded.length != 32) {
                throw new IllegalArgumentException("KFS_VAULT_KEK_BASE64 must decode to exactly 32 bytes (256-bit AES)");
            }
            SecretKey key = new SecretKeySpec(decoded, "AES");
            Arrays.fill(decoded, (byte) 0);
            return key;
        }
        boolean prodOrStaging = env != null && Arrays.stream(env.getActiveProfiles())
                .map(p -> p.toLowerCase(Locale.ROOT))
                .anyMatch(p -> p.equals("prod") || p.equals("production") || p.startsWith("prod-") || p.contains("staging"));
        if (prodOrStaging || !allowDevFallback) {
            throw new IllegalStateException(
                    "FATAL SECURITY GUARD: KFS_VAULT_KEK_BASE64 must be configured when 'prod' profile is active or kfs.vault.allow-dev-fallback=false."
            );
        }
        log.warn("Using ephemeral dev KEK derivation for CustomerIdentityVaultService because KFS_VAULT_KEK_BASE64 is blank in dev mode.");
        try {
            byte[] devDigest = MessageDigest.getInstance("SHA-256")
                    .digest("kfs-dev-vault-kek-change-in-prod".getBytes(StandardCharsets.UTF_8));
            return new SecretKeySpec(devDigest, "AES");
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private record DecryptedVaultRow(
            String tenantId,
            String kekVersion,
            short aadVersion,
            DecryptedIdentity identity
    ) {}
}
