package com.kfs.security;

import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * Dual-mode authentication properties:
 * - "dev": Local HS256 JWT issuance + persona switcher for development.
 * - "oidc": Production OIDC/JWKS RS256/ES256 Resource Server.
 *
 * Fail-fast startup guard refuses kfs.auth.mode=dev whenever any 'prod' Spring profile is active.
 */
@Component
@ConfigurationProperties(prefix = "kfs.auth")
public class KfsAuthProperties {

    public static final String MODE_DEV = "dev";
    public static final String MODE_OIDC = "oidc";

    private final Environment environment;

    private String mode = MODE_DEV;
    private String devJwtSecret = "kfs-local-dev-hs256-jwt-secret-must-be-at-least-32-bytes-long";
    private String oidcIssuerUri = "";
    private String oidcJwkSetUri = "";
    private String oidcAudience = "";
    private List<String> allowedOrigins = List.of(
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173"
    );

    public KfsAuthProperties(Environment environment) {
        this.environment = environment;
    }

    @PostConstruct
    public void validateStartupConfiguration() {
        String normalizedMode = getNormalizedMode();
        if (!MODE_DEV.equals(normalizedMode) && !MODE_OIDC.equals(normalizedMode)) {
            throw new IllegalStateException(
                    "Invalid kfs.auth.mode='" + mode + "'. Allowed values are 'dev' or 'oidc'."
            );
        }

        boolean restrictedProfileActive = environment != null && Arrays.stream(environment.getActiveProfiles())
                .map(p -> p.toLowerCase(Locale.ROOT))
                .anyMatch(p -> p.equals("prod") || p.equals("production") || p.startsWith("prod-")
                        || p.equals("staging") || p.equals("stage") || p.startsWith("staging-"));

        if (restrictedProfileActive && MODE_DEV.equals(normalizedMode)) {
            throw new IllegalStateException(
                    "FATAL SECURITY GUARD: kfs.auth.mode=dev is strictly forbidden when the 'prod' or 'staging' profile is active. "
                            + "Set KFS_AUTH_MODE=oidc and configure KFS_OIDC_ISSUER_URI or KFS_OIDC_JWK_SET_URI."
            );
        }

        if (MODE_DEV.equals(normalizedMode)) {
            if (devJwtSecret == null || devJwtSecret.getBytes(StandardCharsets.UTF_8).length < 32) {
                throw new IllegalStateException(
                        "kfs.auth.dev-jwt-secret must be at least 32 bytes for HS256 JWT signing."
                );
            }
        } else {
            boolean hasIssuer = oidcIssuerUri != null && !oidcIssuerUri.isBlank();
            boolean hasJwks = oidcJwkSetUri != null && !oidcJwkSetUri.isBlank();
            if (!hasIssuer && !hasJwks) {
                throw new IllegalStateException(
                        "kfs.auth.mode=oidc requires kfs.auth.oidc-issuer-uri or kfs.auth.oidc-jwk-set-uri."
                );
            }
            if (restrictedProfileActive && (oidcAudience == null || oidcAudience.isBlank())) {
                throw new IllegalStateException(
                        "kfs.auth.mode=oidc requires kfs.auth.oidc-audience in 'prod' or 'staging' profiles."
                );
            }
        }
    }

    public String getNormalizedMode() {
        return mode == null ? MODE_DEV : mode.trim().toLowerCase(Locale.ROOT);
    }

    public boolean isDevMode() {
        return MODE_DEV.equals(getNormalizedMode());
    }

    public boolean isOidcMode() {
        return MODE_OIDC.equals(getNormalizedMode());
    }

    public String getMode() {
        return mode;
    }

    public void setMode(String mode) {
        this.mode = mode;
    }

    public String getDevJwtSecret() {
        return devJwtSecret;
    }

    public void setDevJwtSecret(String devJwtSecret) {
        this.devJwtSecret = devJwtSecret;
    }

    public String getOidcIssuerUri() {
        return oidcIssuerUri;
    }

    public void setOidcIssuerUri(String oidcIssuerUri) {
        this.oidcIssuerUri = oidcIssuerUri;
    }

    public String getOidcJwkSetUri() {
        return oidcJwkSetUri;
    }

    public void setOidcJwkSetUri(String oidcJwkSetUri) {
        this.oidcJwkSetUri = oidcJwkSetUri;
    }

    public String getOidcAudience() {
        return oidcAudience;
    }

    public void setOidcAudience(String oidcAudience) {
        this.oidcAudience = oidcAudience;
    }

    public List<String> getAllowedOrigins() {
        return allowedOrigins;
    }

    public void setAllowedOrigins(List<String> allowedOrigins) {
        if (allowedOrigins != null && !allowedOrigins.isEmpty()) {
            this.allowedOrigins = allowedOrigins.stream()
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .toList();
        }
    }
}
