package com.kfs.security;

import java.util.List;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;

/**
 * Converts a verified OIDC or Dev HS256 JWT into a KfsJwtAuthenticationToken with ROLE_* authorities.
 * Fail-closed: rejects tokens missing 'sub' or 'tenant_id'.
 */
@Component
public class KfsJwtAuthenticationConverter implements Converter<Jwt, AbstractAuthenticationToken> {

    @Override
    public AbstractAuthenticationToken convert(Jwt jwt) {
        try {
            KfsPrincipal principal = KfsSecurityContext.fromJwt(jwt);
            List<SimpleGrantedAuthority> authorities = principal.roles().stream()
                    .map(role -> new SimpleGrantedAuthority("ROLE_" + role))
                    .toList();
            return new KfsJwtAuthenticationToken(principal, jwt, authorities);
        } catch (IllegalArgumentException ex) {
            throw new BadCredentialsException(ex.getMessage(), ex);
        }
    }
}
