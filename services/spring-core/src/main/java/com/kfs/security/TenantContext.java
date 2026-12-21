package com.kfs.security;

import java.util.Locale;
import java.util.function.Supplier;

/**
 * Thread-scoped tenant & role context bound to PostgreSQL session variables
 * (app.tenant_id, app.role) under FORCE ROW LEVEL SECURITY.
 */
public final class TenantContext {

    public record TenantScope(
            String tenantId,
            String role,
            String subject
    ) {}

    private static final ThreadLocal<TenantScope> CURRENT = new ThreadLocal<>();

    private TenantContext() {}

    public static TenantScope current() {
        return CURRENT.get();
    }

    public static TenantScope requireCurrent() {
        TenantScope scope = CURRENT.get();
        if (scope == null || scope.tenantId() == null || scope.tenantId().isBlank()) {
            throw new IllegalStateException("TenantContext is not bound to the current execution thread");
        }
        return scope;
    }

    public static void set(TenantScope scope) {
        if (scope == null) {
            CURRENT.remove();
            return;
        }
        String cleanTenant = scope.tenantId() == null ? "" : scope.tenantId().trim();
        String cleanRole = scope.role() == null ? "" : scope.role().trim().toUpperCase(Locale.ROOT);
        String cleanSubject = scope.subject() == null ? "" : scope.subject().trim();
        if (cleanTenant.isEmpty()) {
            CURRENT.remove();
            return;
        }
        CURRENT.set(new TenantScope(cleanTenant, cleanRole, cleanSubject));
    }

    public static void clear() {
        CURRENT.remove();
    }

    public static <T> T runAs(String tenantId, String role, String subject, Supplier<T> action) {
        TenantScope previous = CURRENT.get();
        try {
            set(new TenantScope(tenantId, role, subject));
            return action.get();
        } finally {
            if (previous == null) {
                CURRENT.remove();
            } else {
                CURRENT.set(previous);
            }
        }
    }

    public static void runAs(String tenantId, String role, String subject, Runnable action) {
        runAs(tenantId, role, subject, () -> {
            action.run();
            return null;
        });
    }
}
