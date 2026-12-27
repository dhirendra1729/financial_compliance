package com.kfs.security;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtDecoders;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * Stateless Bearer-JWT Spring Security configuration supporting:
 * - kfs.auth.mode=dev (local HS256 JWTs for dev persona switching)
 * - kfs.auth.mode=oidc (production OIDC issuer / JWKS Resource Server)
 *
 * Fail-closed default: every endpoint outside the explicit public allowlist requires
 * a verified JWT and method-level @PreAuthorize RBAC checks.
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    @Bean
    public RateLimitFilter rateLimitFilter(
            @Value("${kfs.rate-limit.enabled:true}") boolean enabled,
            @Value("${kfs.rate-limit.requests-per-minute:120}") int requestsPerMinute
    ) {
        return new RateLimitFilter(enabled, requestsPerMinute);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            JwtDecoder jwtDecoder,
            KfsJwtAuthenticationConverter jwtAuthenticationConverter,
            TenantRequestFilter tenantRequestFilter,
            RateLimitFilter rateLimitFilter
    ) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/health/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/info", "/actuator/metrics", "/actuator/metrics/**")
                        .hasAnyRole("ADMIN", "AUDITOR")
                        .requestMatchers(HttpMethod.GET, "/api/v1/system/health").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/mode").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/dev-token").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/demo/presets").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/demo/evaluate").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/packs/subscriptions")
                        .hasAnyRole("COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.DELETE, "/api/v1/packs/subscriptions/**")
                        .hasAnyRole("COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/v1/packs/*/verify-fixtures")
                        .hasAnyRole("COMPLIANCE_OFFICER", "APPROVER", "AUDITOR", "ADMIN")
                        .requestMatchers(HttpMethod.POST,
                                "/api/v1/packs/keys",
                                "/api/v1/packs/keys/*/revoke",
                                "/api/v1/packs/schemas",
                                "/api/v1/packs/register",
                                "/api/v1/packs/*/status",
                                "/api/v1/packs/*/install")
                        .hasAnyRole("COMPLIANCE_OFFICER", "ADMIN")
                        .requestMatchers(HttpMethod.GET, "/api/v1/packs", "/api/v1/packs/**")
                        .hasAnyRole("VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO")
                        .requestMatchers(HttpMethod.GET, "/api/v1/privacy/tessera/bundles/**")
                        .hasAnyRole("COMPLIANCE_OFFICER", "APPROVER", "AUDITOR", "DPO", "ADMIN")
                        .requestMatchers("/api/v1/**").authenticated()
                        .requestMatchers(HttpMethod.POST, "/api/v2/decisions/evaluate")
                        .hasAnyRole("ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.GET, "/api/v2/decisions/idempotency/**")
                        .hasAnyRole("VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO")
                        .requestMatchers(HttpMethod.GET, "/api/v2/cases", "/api/v2/cases/**")
                        .hasAnyRole("VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO")
                        .requestMatchers(HttpMethod.PATCH, "/api/v2/cases/**")
                        .hasAnyRole("ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/v2/cases/**")
                        .hasAnyRole("ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.GET, "/api/v2/waivers", "/api/v2/waivers/**")
                        .hasAnyRole("VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO")
                        .requestMatchers(HttpMethod.POST, "/api/v2/waivers/*/approve", "/api/v2/waivers/*/reject", "/api/v2/waivers/*/revoke")
                        .hasAnyRole("APPROVER", "COMPLIANCE_OFFICER", "ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/v2/waivers", "/api/v2/waivers/sweep-expired")
                        .hasAnyRole("ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.GET, "/api/v2/webhooks/subscriptions", "/api/v2/webhooks/deliveries", "/api/v2/webhooks/dlq")
                        .hasAnyRole("VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO")
                        .requestMatchers(HttpMethod.POST, "/api/v2/webhooks/dlq/*/replay")
                        .hasAnyRole("COMPLIANCE_OFFICER", "APPROVER", "ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/v2/webhooks/subscriptions", "/api/v2/webhooks/subscriptions/*/rotate-secret", "/api/v2/webhooks/dispatch-now")
                        .hasAnyRole("COMPLIANCE_OFFICER", "ADMIN")
                        .requestMatchers(HttpMethod.PATCH, "/api/v2/webhooks/subscriptions/*")
                        .hasAnyRole("COMPLIANCE_OFFICER", "ADMIN")
                        .requestMatchers(HttpMethod.DELETE, "/api/v2/webhooks/subscriptions/*")
                        .hasAnyRole("COMPLIANCE_OFFICER", "ADMIN")
                        .anyRequest().denyAll()
                )
                .oauth2ResourceServer(oauth2 -> oauth2
                        .jwt(jwt -> jwt
                                .decoder(jwtDecoder)
                                .jwtAuthenticationConverter(jwtAuthenticationConverter)
                        )
                        .authenticationEntryPoint((request, response, authException) ->
                                writeJsonError(
                                        response,
                                        HttpServletResponse.SC_UNAUTHORIZED,
                                        "UNAUTHORIZED",
                                        "Unauthorized",
                                        "Valid Bearer JWT token is required"
                                )
                        )
                )
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((request, response, authException) ->
                                writeJsonError(
                                        response,
                                        HttpServletResponse.SC_UNAUTHORIZED,
                                        "UNAUTHORIZED",
                                        "Unauthorized",
                                        "Valid Bearer JWT token is required"
                                )
                        )
                        .accessDeniedHandler((request, response, accessDeniedException) ->
                                writeJsonError(
                                        response,
                                        HttpServletResponse.SC_FORBIDDEN,
                                        "FORBIDDEN",
                                        "Forbidden",
                                        "Insufficient role or permissions for this operation"
                                )
                        )
                )
                .addFilterAfter(tenantRequestFilter, BearerTokenAuthenticationFilter.class)
                .addFilterAfter(rateLimitFilter, TenantRequestFilter.class);

        return http.build();
    }

    @Bean
    public JwtDecoder jwtDecoder(KfsAuthProperties props, DevJwtService devJwtService) {
        if (props.isDevMode()) {
            return devJwtService.getJwtDecoder();
        }
        String jwkSetUri = props.getOidcJwkSetUri();
        String issuerUri = props.getOidcIssuerUri();
        String audience = props.getOidcAudience();

        NimbusJwtDecoder decoder;
        if (jwkSetUri != null && !jwkSetUri.isBlank()) {
            decoder = NimbusJwtDecoder.withJwkSetUri(jwkSetUri.trim()).build();
        } else {
            JwtDecoder discovered = JwtDecoders.fromIssuerLocation(issuerUri.trim());
            if (!(discovered instanceof NimbusJwtDecoder nimbus)) {
                return discovered;
            }
            decoder = nimbus;
        }

        List<OAuth2TokenValidator<Jwt>> validators = new ArrayList<>();
        if (issuerUri != null && !issuerUri.isBlank()) {
            validators.add(JwtValidators.createDefaultWithIssuer(issuerUri.trim()));
        } else {
            validators.add(JwtValidators.createDefault());
        }
        if (audience != null && !audience.isBlank()) {
            String requiredAudience = audience.trim();
            validators.add(jwt -> {
                List<String> aud = jwt.getAudience();
                if (aud != null && aud.contains(requiredAudience)) {
                    return OAuth2TokenValidatorResult.success();
                }
                return OAuth2TokenValidatorResult.failure(
                        new OAuth2Error("invalid_token", "Required audience claim is missing or invalid", null)
                );
            });
        }
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(validators));
        return decoder;
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource(KfsAuthProperties props) {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(props.getAllowedOrigins());
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of(
                "Authorization",
                "Content-Type",
                "Accept",
                "Origin",
                "X-Requested-With",
                "Idempotency-Key"
        ));
        config.setExposedHeaders(List.of("Content-Disposition", "X-Idempotency-Replayed"));
        config.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", config);
        return source;
    }

    private static void writeJsonError(
            HttpServletResponse response,
            int status,
            String code,
            String error,
            String message
    ) throws IOException {
        response.setStatus(status);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        String body = "{\"status\":" + status
                + ",\"code\":\"" + code + "\""
                + ",\"error\":\"" + error + "\""
                + ",\"message\":\"" + message + "\"}";
        response.getWriter().write(body);
    }
}
