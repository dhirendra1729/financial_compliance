package com.kfs.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Populates TenantContext strictly from the verified Spring Security KfsPrincipal
 * after JWT authentication completes, and always clears it in a finally block.
 */
@Component
public class TenantRequestFilter extends OncePerRequestFilter {

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        try {
            if (KfsSecurityContext.isAuthenticatedHttpUser()) {
                KfsSecurityContext.currentPrincipal().ifPresentOrElse(
                        p -> TenantContext.set(new TenantContext.TenantScope(
                                p.tenantId(), p.primaryRole(), p.subject())),
                        TenantContext::clear
                );
            } else {
                TenantContext.clear();
            }
            filterChain.doFilter(request, response);
        } finally {
            TenantContext.clear();
        }
    }
}
