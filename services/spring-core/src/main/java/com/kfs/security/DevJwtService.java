package com.kfs.security;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.stereotype.Service;

/**
 * Local development HS256 JWT issuer & verifier.
 * Strictly gated to kfs.auth.mode=dev; refuses token issuance in OIDC mode.
 */
@Service
public class DevJwtService {

    public static final String DEV_ISSUER = "kfs-dev-local";
    private static final Set<String> VALID_ROLES = Set.of(
            "VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO"
    );

    public record DevPersona(
            String personaId,
            String subject,
            String tenantId,
            String role,
            List<String> roles,
            String displayName,
            String description
    ) {}

    public record DevTokenResponse(
            String token,
            String subject,
            String tenantId,
            List<String> roles,
            String displayName,
            Instant expiresAt
    ) {}

    private static final Map<String, DevPersona> BUILT_IN_PERSONAS = buildPersonas();

    private final KfsAuthProperties authProperties;
    private final JwtEncoder jwtEncoder;
    private final JwtDecoder jwtDecoder;

    public DevJwtService(KfsAuthProperties authProperties) {
        this.authProperties = authProperties;
        if (authProperties.isDevMode()) {
            byte[] secretBytes = authProperties.getDevJwtSecret().getBytes(StandardCharsets.UTF_8);
            SecretKey key = new SecretKeySpec(secretBytes, "HmacSHA256");
            this.jwtEncoder = new NimbusJwtEncoder(new ImmutableSecret<>(key));
            NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(key)
                    .macAlgorithm(MacAlgorithm.HS256)
                    .build();
            decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(DEV_ISSUER));
            this.jwtDecoder = decoder;
        } else {
            this.jwtEncoder = null;
            this.jwtDecoder = null;
        }
    }

    public List<DevPersona> listPersonas() {
        if (!authProperties.isDevMode()) {
            return List.of();
        }
        return List.copyOf(BUILT_IN_PERSONAS.values());
    }

    public Optional<DevPersona> findPersona(String personaId) {
        if (personaId == null || personaId.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(BUILT_IN_PERSONAS.get(personaId.trim().toLowerCase(Locale.ROOT)));
    }

    public DevTokenResponse issueForPersona(String personaId) {
        requireDevMode();
        DevPersona persona = findPersona(personaId)
                .orElseThrow(() -> new IllegalArgumentException("Unknown dev personaId: " + personaId));
        return issueToken(persona.subject(), persona.tenantId(), persona.roles(), persona.displayName());
    }

    public DevTokenResponse issueToken(
            String subject,
            String tenantId,
            List<String> rawRoles,
            String displayName
    ) {
        requireDevMode();
        if (subject == null || subject.isBlank()) {
            throw new IllegalArgumentException("subject is required");
        }
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("tenantId is required");
        }
        if (rawRoles == null || rawRoles.isEmpty()) {
            throw new IllegalArgumentException("At least one role is required");
        }

        List<String> roles = rawRoles.stream()
                .filter(r -> r != null && !r.isBlank())
                .map(r -> r.trim().toUpperCase(Locale.ROOT))
                .map(r -> r.startsWith("ROLE_") ? r.substring(5) : r)
                .distinct()
                .toList();

        if (roles.isEmpty()) {
            throw new IllegalArgumentException("At least one valid role is required");
        }
        for (String role : roles) {
            if (!VALID_ROLES.contains(role)) {
                throw new IllegalArgumentException("Unsupported role: " + role);
            }
        }

        String cleanSub = subject.trim();
        String cleanTenant = tenantId.trim();
        String cleanName = (displayName == null || displayName.isBlank()) ? cleanSub : displayName.trim();

        Instant now = Instant.now();
        Instant expiresAt = now.plus(8, ChronoUnit.HOURS);

        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer(DEV_ISSUER)
                .subject(cleanSub)
                .issuedAt(now)
                .expiresAt(expiresAt)
                .claim("tenant_id", cleanTenant)
                .claim("roles", roles)
                .claim("name", cleanName)
                .build();

        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).build();
        String tokenValue = jwtEncoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();

        return new DevTokenResponse(tokenValue, cleanSub, cleanTenant, roles, cleanName, expiresAt);
    }

    public JwtDecoder getJwtDecoder() {
        requireDevMode();
        return jwtDecoder;
    }

    private void requireDevMode() {
        if (!authProperties.isDevMode() || jwtEncoder == null || jwtDecoder == null) {
            throw new AccessDeniedException("Dev token issuance is disabled when kfs.auth.mode=oidc");
        }
    }

    private static Map<String, DevPersona> buildPersonas() {
        Map<String, DevPersona> map = new LinkedHashMap<>();
        put(map, new DevPersona(
                "officer-alpha", "officer-alpha", "TENANT_ALPHA", "COMPLIANCE_OFFICER",
                List.of("COMPLIANCE_OFFICER"), "Compliance Officer (Alpha)",
                "Drafts rules, runs audits/batches, manages BYOK settings, approves peer rules"
        ));
        put(map, new DevPersona(
                "approver-alpha", "approver-alpha", "TENANT_ALPHA", "APPROVER",
                List.of("APPROVER"), "Rule Approver (Alpha)",
                "4-eyes independent reviewer for approving & activating drafted rules"
        ));
        put(map, new DevPersona(
                "dpo-alpha", "dpo-alpha", "TENANT_ALPHA", "DPO",
                List.of("DPO"), "Data Protection Officer (Alpha)",
                "Authorized to reveal vaulted PII and perform post-retention crypto-shredding"
        ));
        put(map, new DevPersona(
                "analyst-alpha", "analyst-alpha", "TENANT_ALPHA", "ANALYST",
                List.of("ANALYST"), "Compliance Analyst (Alpha)",
                "Runs document audits, batch ingestion, change-diff, and rule drafts"
        ));
        put(map, new DevPersona(
                "admin-alpha", "admin-alpha", "TENANT_ALPHA", "ADMIN",
                List.of("ADMIN"), "Tenant Admin (Alpha)",
                "Full tenant administrative privileges within TENANT_ALPHA"
        ));
        put(map, new DevPersona(
                "officer-beta", "officer-beta", "TENANT_BETA", "COMPLIANCE_OFFICER",
                List.of("COMPLIANCE_OFFICER"), "Compliance Officer (Beta)",
                "Isolated TENANT_BETA workspace for cross-tenant RLS verification"
        ));
        return Map.copyOf(map);
    }

    private static void put(Map<String, DevPersona> map, DevPersona persona) {
        map.put(persona.personaId(), persona);
    }
}
