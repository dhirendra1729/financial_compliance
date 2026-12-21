package com.kfs.security;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/**
 * Helper to resolve the verified KfsPrincipal from Spring SecurityContextHolder,
 * falling back to explicit TenantContext.runAs(...) ONLY in non-HTTP internal/test contexts.
 */
public final class KfsSecurityContext {

    private static final List<String> ROLE_PRECEDENCE = List.of(
            "ADMIN", "DPO", "APPROVER", "COMPLIANCE_OFFICER", "AUDITOR", "ANALYST", "VIEWER"
    );

    private KfsSecurityContext() {}

    public static boolean isAuthenticatedHttpUser() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.isAuthenticated() && !(auth instanceof AnonymousAuthenticationToken);
    }

    public static Optional<KfsPrincipal> currentPrincipal() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.isAuthenticated() && !(auth instanceof AnonymousAuthenticationToken)) {
            Object principalObj = auth.getPrincipal();
            if (principalObj instanceof KfsPrincipal kfsPrincipal) {
                return Optional.of(kfsPrincipal);
            }
            if (auth instanceof JwtAuthenticationToken jwtAuth) {
                return Optional.of(fromJwt(jwtAuth.getToken()));
            }
            Set<String> roles = new LinkedHashSet<>();
            for (GrantedAuthority authority : auth.getAuthorities()) {
                String raw = authority.getAuthority();
                if (raw != null && !raw.isBlank()) {
                    String norm = raw.trim().toUpperCase(Locale.ROOT);
                    if (norm.startsWith("ROLE_")) {
                        norm = norm.substring(5);
                    }
                    roles.add(norm);
                }
            }
            TenantContext.TenantScope scope = TenantContext.current();
            String tenantId = (scope != null && !scope.tenantId().isBlank()) ? scope.tenantId() : "TENANT_ALPHA";
            String primary = pickPrimaryRole(roles);
            String subject = auth.getName() != null ? auth.getName() : "unknown";
            return Optional.of(new KfsPrincipal(subject, tenantId, primary, Set.copyOf(roles), subject));
        }

        TenantContext.TenantScope scope = TenantContext.current();
        if (scope != null && scope.tenantId() != null && !scope.tenantId().isBlank()) {
            String role = (scope.role() != null && !scope.role().isBlank()) ? scope.role() : "VIEWER";
            String subject = (scope.subject() != null && !scope.subject().isBlank()) ? scope.subject() : "system";
            return Optional.of(new KfsPrincipal(subject, scope.tenantId(), role, Set.of(role), subject));
        }
        return Optional.empty();
    }

    public static KfsPrincipal requirePrincipal() {
        return currentPrincipal().orElseThrow(() ->
                new IllegalStateException("Authenticated principal is required for this operation"));
    }

    public static String currentSubjectOrFallback(String fallback) {
        return currentPrincipal()
                .map(KfsPrincipal::subject)
                .filter(s -> !s.isBlank())
                .orElse(fallback);
    }

    public static String currentTenantIdOrDefault(String defaultTenant) {
        return currentPrincipal()
                .map(KfsPrincipal::tenantId)
                .filter(t -> !t.isBlank())
                .orElse(defaultTenant);
    }

    public static String currentRoleOrDefault(String defaultRole) {
        return currentPrincipal()
                .map(KfsPrincipal::primaryRole)
                .filter(r -> !r.isBlank())
                .orElse(defaultRole);
    }

    public static KfsPrincipal fromJwt(Jwt jwt) {
        String subject = jwt.getSubject();
        if (subject == null || subject.isBlank()) {
            throw new IllegalArgumentException("JWT missing required 'sub' claim");
        }
        String tenantId = jwt.getClaimAsString("tenant_id");
        if (tenantId == null || tenantId.isBlank()) {
            tenantId = jwt.getClaimAsString("tenantId");
        }
        if (tenantId == null || tenantId.isBlank()) {
            throw new IllegalArgumentException("JWT missing required 'tenant_id' claim");
        }

        Set<String> roles = new LinkedHashSet<>();
        Object rolesClaim = jwt.getClaim("roles");
        collectRoleValues(rolesClaim, roles);

        Object realmAccess = jwt.getClaim("realm_access");
        if (realmAccess instanceof java.util.Map<?, ?> realmMap) {
            collectRoleValues(realmMap.get("roles"), roles);
        }

        String singleRole = jwt.getClaimAsString("role");
        if (singleRole != null && !singleRole.isBlank()) {
            collectRoleValues(singleRole, roles);
        }

        String displayName = jwt.getClaimAsString("name");
        if (displayName == null || displayName.isBlank()) {
            displayName = jwt.getClaimAsString("preferred_username");
        }
        if (displayName == null || displayName.isBlank()) {
            displayName = subject;
        }

        String primaryRole = pickPrimaryRole(roles);
        return new KfsPrincipal(
                subject.trim(),
                tenantId.trim(),
                primaryRole,
                Set.copyOf(roles),
                displayName.trim()
        );
    }

    static String pickPrimaryRole(Set<String> roles) {
        if (roles == null || roles.isEmpty()) {
            return "NONE";
        }
        for (String candidate : ROLE_PRECEDENCE) {
            if (roles.contains(candidate)) {
                return candidate;
            }
        }
        return roles.iterator().next();
    }

    private static void collectRoleValues(Object claim, Set<String> target) {
        if (claim == null) {
            return;
        }
        if (claim instanceof String s) {
            for (String part : s.split(",")) {
                normalizeAndAddRole(part, target);
            }
        } else if (claim instanceof Iterable<?> iterable) {
            for (Object item : iterable) {
                if (item != null) {
                    normalizeAndAddRole(item.toString(), target);
                }
            }
        }
    }

    private static void normalizeAndAddRole(String raw, Set<String> target) {
        if (raw == null || raw.isBlank()) {
            return;
        }
        String norm = raw.trim().toUpperCase(Locale.ROOT);
        if (norm.startsWith("ROLE_")) {
            norm = norm.substring(5);
        }
        if (!norm.isEmpty()) {
            target.add(norm);
        }
    }
}
