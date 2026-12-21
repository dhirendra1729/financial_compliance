package com.kfs.security;

import com.kfs.security.DevJwtService.DevPersona;
import com.kfs.security.DevJwtService.DevTokenResponse;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Authentication mode discovery, dev-only HS256 token issuance, and verified principal introspection.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    public record AuthModeResponse(
            String mode,
            boolean oidcConfigured,
            String oidcIssuerUri,
            List<DevPersona> personas
    ) {}

    public record DevTokenRequest(
            String personaId,
            String subject,
            String tenantId,
            String role,
            List<String> roles,
            String displayName
    ) {}

    private final KfsAuthProperties authProperties;
    private final DevJwtService devJwtService;

    public AuthController(KfsAuthProperties authProperties, DevJwtService devJwtService) {
        this.authProperties = authProperties;
        this.devJwtService = devJwtService;
    }

    @GetMapping("/mode")
    public AuthModeResponse getAuthMode() {
        boolean oidcConfigured = (authProperties.getOidcIssuerUri() != null && !authProperties.getOidcIssuerUri().isBlank())
                || (authProperties.getOidcJwkSetUri() != null && !authProperties.getOidcJwkSetUri().isBlank());
        return new AuthModeResponse(
                authProperties.getNormalizedMode(),
                oidcConfigured,
                authProperties.isOidcMode() ? authProperties.getOidcIssuerUri() : "",
                authProperties.isDevMode() ? devJwtService.listPersonas() : List.of()
        );
    }

    @PostMapping("/dev-token")
    public ResponseEntity<DevTokenResponse> issueDevToken(@RequestBody(required = false) DevTokenRequest request) {
        if (!authProperties.isDevMode()) {
            throw new AccessDeniedException("Dev token issuance is forbidden when kfs.auth.mode=oidc");
        }
        if (request == null) {
            return ResponseEntity.ok(devJwtService.issueForPersona("officer-alpha"));
        }
        if (request.personaId() != null && !request.personaId().isBlank()) {
            return ResponseEntity.ok(devJwtService.issueForPersona(request.personaId()));
        }
        List<String> requestedRoles = (request.roles() != null && !request.roles().isEmpty())
                ? request.roles()
                : (request.role() != null && !request.role().isBlank() ? List.of(request.role()) : List.of());
        DevTokenResponse response = devJwtService.issueToken(
                request.subject(),
                request.tenantId(),
                requestedRoles,
                request.displayName()
        );
        return ResponseEntity.ok(response);
    }

    @GetMapping("/me")
    @PreAuthorize("isAuthenticated()")
    public KfsPrincipal currentUser() {
        return KfsSecurityContext.requirePrincipal();
    }
}
