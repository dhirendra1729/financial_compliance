package com.kfs.api;

import com.kfs.settings.LlmSettingsVaultService;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.ResourceAccessException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Maps domain and downstream client exceptions cleanly to structured HTTP responses
 * rather than leaking opaque 500 stack traces.
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    private final ObjectMapper objectMapper;

    public ApiExceptionHandler(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @ExceptionHandler(LlmSettingsVaultService.MissingActiveKeyException.class)
    public ResponseEntity<Map<String, Object>> handleMissingActiveKey(
            LlmSettingsVaultService.MissingActiveKeyException ex
    ) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of(
                        "status", 409,
                        "code", "MISSING_ACTIVE_API_KEY",
                        "error", "Missing Active API Key",
                        "message", ex.getMessage()
                ));
    }

    @ExceptionHandler(LlmSettingsVaultService.RetentionAckRequiredException.class)
    public ResponseEntity<Map<String, Object>> handleRetentionAckRequired(
            LlmSettingsVaultService.RetentionAckRequiredException ex
    ) {
        return ResponseEntity.status(HttpStatus.PRECONDITION_REQUIRED)
                .body(Map.of(
                        "status", 428,
                        "code", "RETENTION_ACK_REQUIRED",
                        "error", "External Data Retention Acknowledgement Required",
                        "message", ex.getMessage()
                ));
    }

    @ExceptionHandler(LlmSettingsVaultService.VaultNotConfiguredException.class)
    public ResponseEntity<Map<String, Object>> handleVaultNotConfigured(
            LlmSettingsVaultService.VaultNotConfiguredException ex
    ) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of(
                        "status", 503,
                        "code", "KEK_NOT_CONFIGURED",
                        "error", "Vault Key Not Configured",
                        "message", ex.getMessage()
                ));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, Object>> handleBadArgument(IllegalArgumentException ex) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of("status", 400, "error", "Bad Request", "message", ex.getMessage()));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, Object>> handleIllegalState(IllegalStateException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("status", 409, "error", "Conflict", "message", ex.getMessage()));
    }

    @ExceptionHandler(HttpStatusCodeException.class)
    public ResponseEntity<Map<String, Object>> handleUpstreamError(HttpStatusCodeException ex) {
        String raw = ex.getResponseBodyAsString();
        String message = raw;
        String code = "DOWNSTREAM_ERROR";
        if (raw != null && !raw.isBlank() && raw.trim().startsWith("{")) {
            try {
                JsonNode node = objectMapper.readTree(raw);
                if (node.hasNonNull("detail") && !node.get("detail").asText().isBlank()) {
                    message = node.get("detail").asText();
                } else if (node.hasNonNull("message") && !node.get("message").asText().isBlank()) {
                    message = node.get("message").asText();
                }
                if (node.hasNonNull("error_code") && !node.get("error_code").asText().isBlank()) {
                    code = node.get("error_code").asText();
                }
            } catch (Exception ignored) {
                // Keep raw response body when downstream response is not valid JSON
            }
        }
        return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                .body(Map.of(
                        "status", 502,
                        "code", code,
                        "error", "Downstream Service Error",
                        "message", message == null || message.isBlank() ? ex.getStatusText() : message
                ));
    }

    @ExceptionHandler(ResourceAccessException.class)
    public ResponseEntity<Map<String, Object>> handleUpstreamNetworkError(ResourceAccessException ex) {
        return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                .body(Map.of(
                        "status", 502,
                        "code", "DOWNSTREAM_UNREACHABLE",
                        "error", "Downstream Service Unreachable",
                        "message", "Unable to reach Python LLM gateway or upstream provider: " + ex.getMessage()
                ));
    }
}

