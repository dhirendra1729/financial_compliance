package com.kfs.agent;

import com.kfs.privacy.JcsCanonicalizer;
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * HMAC-SHA256 compact signed approval tokens for mutating Compliance Agent actions.
 * Bound to (tenantId, subject, toolName, argsSha256, attachmentId, expiresAt) with
 * constant-time signature verification and single-use consumption tracking.
 */
@Service
public class AgentApprovalTokenService {

    private static final String HMAC_ALGO = "HmacSHA256";
    private static final Base64.Encoder B64_ENC = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder B64_DEC = Base64.getUrlDecoder();
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    public record ApprovalClaims(
            String jti,
            String tenantId,
            String subject,
            String toolName,
            String argsSha256,
            String canonicalArgsJson,
            String attachmentId,
            Instant issuedAt,
            Instant expiresAt
    ) {}

    public record IssuedApproval(
            String token,
            Instant expiresAt,
            String argsSha256
    ) {}

    private final byte[] secretKey;
    private final long ttlSeconds;
    private final JcsCanonicalizer canonicalizer;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final ConcurrentHashMap<String, Instant> consumedJtis = new ConcurrentHashMap<>();

    @Autowired
    public AgentApprovalTokenService(
            @Value("${kfs.agent.approval-secret:}") String configuredSecret,
            @Value("${kfs.agent.approval-ttl-seconds:600}") long ttlSeconds,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper
    ) {
        this(configuredSecret, ttlSeconds, canonicalizer, objectMapper, Clock.systemUTC());
    }

    public AgentApprovalTokenService(
            String configuredSecret,
            long ttlSeconds,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.secretKey = deriveKey(configuredSecret);
        this.ttlSeconds = Math.max(1L, ttlSeconds);
        this.canonicalizer = canonicalizer;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    public IssuedApproval issueToken(
            String tenantId,
            String subject,
            String toolName,
            Map<String, Object> arguments,
            String attachmentId
    ) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required to issue approval token");
        }
        if (subject == null || subject.isBlank()) {
            throw new IllegalArgumentException("subject is required to issue approval token");
        }
        if (toolName == null || toolName.isBlank()) {
            throw new IllegalArgumentException("toolName is required to issue approval token");
        }

        String canonicalArgs = canonicalizer.canonicalizeObject(arguments != null ? arguments : Map.of());
        String argsSha256 = sha256Hex(canonicalArgs);
        Instant issuedAt = clock.instant();
        Instant expiresAt = issuedAt.plusSeconds(ttlSeconds);

        ApprovalClaims claims = new ApprovalClaims(
                UUID.randomUUID().toString(),
                tenantId.trim(),
                subject.trim(),
                toolName.trim(),
                argsSha256,
                canonicalArgs,
                (attachmentId == null || attachmentId.isBlank()) ? null : attachmentId.trim(),
                issuedAt,
                expiresAt
        );

        byte[] payloadBytes = objectMapper.writeValueAsString(claims).getBytes(StandardCharsets.UTF_8);
        String payloadB64 = B64_ENC.encodeToString(payloadBytes);
        String sigB64 = B64_ENC.encodeToString(hmacSha256(payloadB64.getBytes(StandardCharsets.US_ASCII)));
        return new IssuedApproval(payloadB64 + "." + sigB64, expiresAt, argsSha256);
    }

    public ApprovalClaims verifyAndDecode(String token, String expectedTenantId, String expectedSubject) {
        if (token == null || token.isBlank()) {
            throw new IllegalArgumentException("Approval token is required");
        }
        String[] parts = token.trim().split("\\.");
        if (parts.length != 2 || parts[0].isEmpty() || parts[1].isEmpty()) {
            throw new IllegalArgumentException("Malformed approval token");
        }

        byte[] providedSig;
        try {
            providedSig = B64_DEC.decode(parts[1]);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Malformed approval token signature");
        }

        byte[] expectedSig = hmacSha256(parts[0].getBytes(StandardCharsets.US_ASCII));
        if (!MessageDigest.isEqual(expectedSig, providedSig)) {
            throw new AccessDeniedException("Approval token signature verification failed");
        }

        ApprovalClaims claims;
        try {
            byte[] payloadBytes = B64_DEC.decode(parts[0]);
            claims = objectMapper.readValue(payloadBytes, ApprovalClaims.class);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Malformed approval token payload");
        }
        if (claims == null || claims.jti() == null || claims.expiresAt() == null
                || claims.tenantId() == null || claims.subject() == null
                || claims.toolName() == null || claims.argsSha256() == null) {
            throw new IllegalArgumentException("Approval token missing required claims");
        }

        Instant now = clock.instant();
        if (!claims.expiresAt().isAfter(now)) {
            throw new IllegalArgumentException("Approval token has expired");
        }
        if (expectedTenantId == null || !claims.tenantId().equals(expectedTenantId.trim())) {
            throw new AccessDeniedException("Approval token does not belong to the active tenant");
        }
        if (expectedSubject == null || !claims.subject().equals(expectedSubject.trim())) {
            throw new AccessDeniedException("Approval token does not belong to the active user");
        }

        String recomputedCanonical = claims.canonicalArgsJson() != null
                ? canonicalizer.canonicalizeJson(claims.canonicalArgsJson())
                : canonicalizer.canonicalizeObject(Map.of());
        String recomputedSha = sha256Hex(recomputedCanonical);
        if (!MessageDigest.isEqual(
                claims.argsSha256().getBytes(StandardCharsets.US_ASCII),
                recomputedSha.getBytes(StandardCharsets.US_ASCII)
        )) {
            throw new AccessDeniedException("Approval token argument digest mismatch");
        }

        return claims;
    }

    public ApprovalClaims verifyAndConsume(String token, String expectedTenantId, String expectedSubject) {
        ApprovalClaims claims = verifyAndDecode(token, expectedTenantId, expectedSubject);
        purgeExpiredConsumed();
        Instant existing = consumedJtis.putIfAbsent(claims.jti(), claims.expiresAt());
        if (existing != null) {
            throw new IllegalStateException("Approval token has already been used");
        }
        return claims;
    }

    public Map<String, Object> decodeSignedArguments(ApprovalClaims claims) {
        if (claims == null || claims.canonicalArgsJson() == null || claims.canonicalArgsJson().isBlank()) {
            return Map.of();
        }
        return objectMapper.readValue(claims.canonicalArgsJson(), MAP_TYPE);
    }

    public String canonicalHash(Map<String, Object> arguments) {
        return sha256Hex(canonicalizer.canonicalizeObject(arguments != null ? arguments : Map.of()));
    }

    private void purgeExpiredConsumed() {
        Instant now = clock.instant();
        consumedJtis.entrySet().removeIf(entry -> !entry.getValue().isAfter(now));
    }

    private byte[] hmacSha256(byte[] data) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGO);
            mac.init(new SecretKeySpec(secretKey, HMAC_ALGO));
            return mac.doFinal(data);
        } catch (NoSuchAlgorithmException | InvalidKeyException ex) {
            throw new IllegalStateException("HMAC-SHA256 signing unavailable", ex);
        }
    }

    private static byte[] deriveKey(String configuredSecret) {
        if (configuredSecret == null || configuredSecret.isBlank()) {
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            return random;
        }
        byte[] raw = configuredSecret.trim().getBytes(StandardCharsets.UTF_8);
        if (raw.length >= 32) {
            return raw;
        }
        try {
            return MessageDigest.getInstance("SHA-256").digest(raw);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static String sha256Hex(String input) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}
