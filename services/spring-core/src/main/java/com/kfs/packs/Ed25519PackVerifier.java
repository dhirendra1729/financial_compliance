package com.kfs.packs;

import com.kfs.privacy.JcsCanonicalizer;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HexFormat;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * Fail-closed Ed25519 verifier for signed .kfs-pack manifests (GAP-13).
 *
 * Security invariants:
 *  - Strictly enforces algorithm == "Ed25519" (no algorithm confusion).
 *  - Computes RFC 8785 JCS canonicalization via {@link JcsCanonicalizer} and rejects
 *    non-canonical manifest strings so signed bytes cannot diverge from stored TEXT.
 *  - Verifies SHA-256 lowercase 64-hex digest with constant-time comparison.
 *  - Verifies Base64 Ed25519 signature over exact UTF-8 bytes of manifest_jcs_json using
 *    Java 25 stdlib {@code Signature.getInstance("Ed25519")}.
 *  - Computes X.509 SPKI DER SHA-256 fingerprint (no caller-trusted fingerprint).
 *  - No hardcoded keys or empty-trust fallback.
 */
@Component
public class Ed25519PackVerifier {

    public static final String ALGORITHM_ED25519 = "Ed25519";
    private static final Pattern SHA256_HEX = Pattern.compile("^[0-9a-f]{64}$");

    private final JcsCanonicalizer jcsCanonicalizer;

    public Ed25519PackVerifier(JcsCanonicalizer jcsCanonicalizer) {
        this.jcsCanonicalizer = jcsCanonicalizer;
    }

    public record VerifiedKey(
            PublicKey publicKey,
            String normalizedPublicKeyBase64,
            String keyFingerprintSha256
    ) {}

    public record VerificationResult(
            String keyFingerprintSha256,
            String manifestSha256,
            String canonicalManifestJson,
            String canonicalSignatureBase64
    ) {}

    /**
     * Parses and validates a Base64-encoded X.509 SPKI DER Ed25519 public key and computes
     * its lowercase 64-hex SHA-256 fingerprint.
     */
    public VerifiedKey parseAndValidatePublicKey(String algorithm, String publicKeyBase64) {
        requireEd25519Algorithm(algorithm);
        if (publicKeyBase64 == null || publicKeyBase64.isBlank()) {
            throw new IllegalArgumentException("Ed25519 public key must not be blank");
        }
        String trimmed = publicKeyBase64.trim();
        byte[] spkiDer;
        try {
            spkiDer = Base64.getDecoder().decode(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Invalid Base64 encoding for Ed25519 public key");
        }
        if (spkiDer.length == 0) {
            throw new IllegalArgumentException("Decoded Ed25519 public key is empty");
        }
        String canonicalPubB64 = Base64.getEncoder().encodeToString(spkiDer);
        if (!canonicalPubB64.equals(trimmed)) {
            throw new IllegalArgumentException("Non-canonical Base64 encoding for Ed25519 public key");
        }
        PublicKey publicKey;
        try {
            KeyFactory kf = KeyFactory.getInstance(ALGORITHM_ED25519);
            publicKey = kf.generatePublic(new X509EncodedKeySpec(spkiDer));
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid X.509 SPKI DER Ed25519 public key");
        }
        String keyAlg = publicKey.getAlgorithm();
        if (!ALGORITHM_ED25519.equals(keyAlg) && !"EdDSA".equals(keyAlg)) {
            throw new IllegalArgumentException("Public key algorithm must be Ed25519");
        }
        String fingerprint = sha256Hex(spkiDer);
        return new VerifiedKey(publicKey, canonicalPubB64, fingerprint);
    }

    /**
     * Computes X.509 SPKI DER SHA-256 fingerprint for an Ed25519 public key.
     */
    public String computeSpkiFingerprintSha256(String publicKeyBase64) {
        return parseAndValidatePublicKey(ALGORITHM_ED25519, publicKeyBase64).keyFingerprintSha256();
    }

    /**
     * Verifies manifest JCS canonical integrity, SHA-256 digest, key fingerprint (when provided),
     * and Ed25519 signature over the exact UTF-8 bytes of {@code manifestJcsJson}.
     */
    public VerificationResult verify(
            String algorithm,
            String publicKeyBase64,
            String expectedKeyFingerprintSha256,
            String manifestJcsJson,
            String expectedManifestSha256,
            String signatureBase64
    ) {
        VerifiedKey verifiedKey = parseAndValidatePublicKey(algorithm, publicKeyBase64);
        if (expectedKeyFingerprintSha256 != null && !expectedKeyFingerprintSha256.isBlank()) {
            requireSha256Hex(expectedKeyFingerprintSha256, "key_fingerprint_sha256");
            if (!constantTimeEqualsHex(verifiedKey.keyFingerprintSha256(), expectedKeyFingerprintSha256)) {
                throw new IllegalArgumentException("Signing key fingerprint mismatch");
            }
        }
        if (manifestJcsJson == null || manifestJcsJson.isBlank()) {
            throw new IllegalArgumentException("manifest_jcs_json must not be blank");
        }
        requireSha256Hex(expectedManifestSha256, "manifest_sha256");
        if (signatureBase64 == null || signatureBase64.isBlank()) {
            throw new IllegalArgumentException("signature_base64 must not be blank");
        }

        // Enforce exact RFC 8785 JCS canonical serialization (no whitespace/key-order drift)
        String canonicalJson = jcsCanonicalizer.canonicalizeJson(manifestJcsJson);
        if (!canonicalJson.equals(manifestJcsJson)) {
            throw new IllegalArgumentException("manifest_jcs_json is not exact RFC 8785 JCS canonical JSON");
        }

        byte[] manifestBytes = manifestJcsJson.getBytes(StandardCharsets.UTF_8);
        String actualManifestSha256 = sha256Hex(manifestBytes);
        if (!constantTimeEqualsHex(actualManifestSha256, expectedManifestSha256)) {
            throw new IllegalArgumentException("manifest_sha256 digest mismatch");
        }

        String trimmedSig = signatureBase64.trim();
        byte[] signatureBytes;
        try {
            signatureBytes = Base64.getDecoder().decode(trimmedSig);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Invalid Base64 encoding for signature_base64");
        }
        if (signatureBytes.length != 64) {
            throw new IllegalArgumentException("Invalid Ed25519 signature length (expected 64 bytes)");
        }
        String canonicalSigB64 = Base64.getEncoder().encodeToString(signatureBytes);
        if (!canonicalSigB64.equals(trimmedSig)) {
            throw new IllegalArgumentException("Non-canonical Base64 encoding for signature_base64");
        }

        boolean valid;
        try {
            Signature sig = Signature.getInstance(ALGORITHM_ED25519);
            sig.initVerify(verifiedKey.publicKey());
            sig.update(manifestBytes);
            valid = sig.verify(signatureBytes);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Ed25519 signature verification failed");
        }
        if (!valid) {
            throw new IllegalArgumentException("Ed25519 signature verification failed");
        }

        return new VerificationResult(
                verifiedKey.keyFingerprintSha256(),
                actualManifestSha256,
                canonicalJson,
                canonicalSigB64
        );
    }

    public static void requireEd25519Algorithm(String algorithm) {
        if (!ALGORITHM_ED25519.equals(algorithm)) {
            throw new IllegalArgumentException("Unsupported signing algorithm (only 'Ed25519' is permitted)");
        }
    }

    public static void requireSha256Hex(String value, String fieldName) {
        if (value == null || !SHA256_HEX.matcher(value).matches()) {
            throw new IllegalArgumentException(fieldName + " must be a 64-character lowercase hex SHA-256 digest");
        }
    }

    public static String sha256Hex(String utf8) {
        return sha256Hex(utf8.getBytes(StandardCharsets.UTF_8));
    }

    public static String sha256Hex(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(data));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static boolean constantTimeEqualsHex(String a, String b) {
        return MessageDigest.isEqual(
                a.getBytes(StandardCharsets.US_ASCII),
                b.getBytes(StandardCharsets.US_ASCII)
        );
    }
}
