package com.kfs.security;

import java.util.Locale;
import java.util.Set;

/**
 * Verified authenticated principal extracted from an OIDC or dev HS256 JWT.
 */
public record KfsPrincipal(
        String subject,
        String tenantId,
        String primaryRole,
        Set<String> roles,
        String displayName
) {
    public boolean hasRole(String role) {
        if (role == null || roles == null) {
            return false;
        }
        String normalized = role.trim().toUpperCase(Locale.ROOT);
        if (normalized.startsWith("ROLE_")) {
            normalized = normalized.substring(5);
        }
        return roles.contains(normalized);
    }
}
