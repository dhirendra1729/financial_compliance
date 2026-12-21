package com.kfs.security;

import java.util.Collection;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;

/**
 * Spring Security Authentication holding a verified KfsPrincipal and its backing Jwt.
 */
public class KfsJwtAuthenticationToken extends AbstractAuthenticationToken {

    private final KfsPrincipal principal;
    private final Jwt jwt;

    public KfsJwtAuthenticationToken(
            KfsPrincipal principal,
            Jwt jwt,
            Collection<? extends GrantedAuthority> authorities
    ) {
        super(authorities);
        this.principal = principal;
        this.jwt = jwt;
        setAuthenticated(true);
    }

    @Override
    public Object getCredentials() {
        return jwt;
    }

    @Override
    public Object getPrincipal() {
        return principal;
    }

    @Override
    public String getName() {
        return principal.subject();
    }

    public KfsPrincipal getKfsPrincipal() {
        return principal;
    }

    public Jwt getJwt() {
        return jwt;
    }
}
