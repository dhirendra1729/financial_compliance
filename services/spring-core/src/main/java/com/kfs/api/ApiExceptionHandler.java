package com.kfs.api;

import com.kfs.cases.NonWaivableRuleException;
import com.kfs.cases.ResourceNotFoundException;
import com.kfs.decisions.IdempotencyConflictException;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.settings.LlmSettingsVaultService;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Maps domain, security, and downstream client exceptions cleanly to structured HTTP responses
 * without leaking stack traces, JDBC URLs, internal hostnames, or PII.
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);
    private static final Pattern INTERNAL_LEAK_PATTERN = Pattern.compile(
            "(?i)(jdbc:|postgresql://|postgres:|python-llm:|tessera-anchor:|sqlstate|org\\.postgresql|psqlexception|connection refused|"
                    + "localhost:\\d+|127\\.0\\.0\\.1:\\d+|stacktrace|traceback|exception in thread|"
                    + "caused by:|/home/|/app/|/tmp/|select\\s+.*from\\s+|insert\\s+into\\s+|update\\s+.*set\\s+)"
    );

    private final ObjectMapper objectMapper;

    public ApiExceptionHandler(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<Map<String, Object>> handleUnauthorized(AuthenticationException ex) {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(Map.of(
                        "status", 401,
                        "code", "UNAUTHORIZED",
                        "error", "Unauthorized",
                        "message", "Valid Bearer JWT token is required"
                ));
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<Map<String, Object>> handleAccessDenied(AccessDeniedException ex) {
        String msg = (ex.getMessage() == null || ex.getMessage().isBlank())
                ? "Insufficient permissions for this operation"
                : ex.getMessage();
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(Map.of(
                        "status", 403,
                        "code", "FORBIDDEN",
                        "error", "Forbidden",
                        "message", msg
                ));
    }

    @ExceptionHandler(NonWaivableRuleException.class)
    public ResponseEntity<Map<String, Object>> handleNonWaivableRule(NonWaivableRuleException ex) {
        return ResponseEntity.status(422)
                .body(Map.of(
                        "status", 422,
                        "code", "NON_WAIVABLE_RULE",
                        "error", "Non-Waivable Statutory Rule",
                        "message", ex.getMessage()
                ));
    }

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<Map<String, Object>> handleResourceNotFound(ResourceNotFoundException ex) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(Map.of(
                        "status", 404,
                        "code", "NOT_FOUND",
                        "error", "Not Found",
                        "message", ex.getMessage()
                ));
    }

    @ExceptionHandler(IdempotencyConflictException.class)
    public ResponseEntity<Map<String, Object>> handleIdempotencyConflict(IdempotencyConflictException ex) {
        String correlationId = UUID.randomUUID().toString();
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of(
                        "status", 409,
                        "code", "IDEMPOTENCY_CONFLICT",
                        "error", "IDEMPOTENCY_CONFLICT",
                        "message", ex.getMessage(),
                        "correlationId", correlationId
                ));
    }

    @ExceptionHandler(MakerCheckerViolationException.class)
    public ResponseEntity<Map<String, Object>> handleMakerCheckerViolation(MakerCheckerViolationException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of(
                        "status", 409,
                        "code", "MAKER_CHECKER_VIOLATION",
                        "error", "Maker-Checker Segregation of Duties Violation",
                        "message", ex.getMessage()
                ));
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

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, Object>> handleValidation(MethodArgumentNotValidException ex) {
        String detail = ex.getBindingResult().getFieldErrors().stream()
                .map(fe -> fe.getField() + ": " + fe.getDefaultMessage())
                .collect(Collectors.joining("; "));
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of(
                        "status", 400,
                        "code", "VALIDATION_ERROR",
                        "error", "Bad Request",
                        "message", detail.isBlank() ? "Invalid request payload" : detail
                ));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, Object>> handleBadArgument(IllegalArgumentException ex) {
        String raw = ex.getMessage();
        if (containsInternalDetail(raw)) {
            String correlationId = UUID.randomUUID().toString();
            log.warn("Sanitized IllegalArgumentException correlationId={} detail={}", correlationId, raw);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of(
                            "status", 400,
                            "code", "BAD_REQUEST",
                            "error", "Bad Request",
                            "message", "Invalid request argument",
                            "correlationId", correlationId
                    ));
        }
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of(
                        "status", 400,
                        "code", "BAD_REQUEST",
                        "error", "Bad Request",
                        "message", (raw == null || raw.isBlank()) ? "Invalid request argument" : raw
                ));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, Object>> handleIllegalState(IllegalStateException ex) {
        String correlationId = UUID.randomUUID().toString();
        String raw = ex.getMessage();
        if (containsInternalDetail(raw)) {
            log.warn("Sanitized IllegalStateException correlationId={} detail={}", correlationId, raw);
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of(
                            "status", 409,
                            "code", "CONFLICT",
                            "error", "Conflict",
                            "message", "Operation conflicts with current state",
                            "correlationId", correlationId
                    ));
        }
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of(
                        "status", 409,
                        "code", "CONFLICT",
                        "error", "Conflict",
                        "message", (raw == null || raw.isBlank()) ? "Operation conflicts with current state" : raw
                ));
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, Object>> handleMaxUploadSize(MaxUploadSizeExceededException ex) {
        log.warn("Rejected oversized multipart upload: {}", ex.getMessage());
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(Map.of(
                        "status", 413,
                        "code", "UPLOAD_TOO_LARGE",
                        "error", "Payload Too Large",
                        "message", "Uploaded file exceeds the maximum allowed size"
                ));
    }

    @ExceptionHandler(HttpStatusCodeException.class)
    public ResponseEntity<Map<String, Object>> handleUpstreamError(HttpStatusCodeException ex) {
        String correlationId = UUID.randomUUID().toString();
        String raw = ex.getResponseBodyAsString();
        int bodyLength = raw != null ? raw.length() : 0;
        log.warn(
                "Downstream HTTP error correlationId={} status={} bodyLength={}",
                correlationId, ex.getStatusCode().value(), bodyLength
        );
        String code = "DOWNSTREAM_ERROR";
        String safeMessage = "Downstream service rejected the request";
        if (raw != null && !raw.isBlank() && raw.trim().startsWith("{")) {
            try {
                JsonNode node = objectMapper.readTree(raw);
                if (node.hasNonNull("error_code") && !node.get("error_code").asText().isBlank()) {
                    code = node.get("error_code").asText();
                }
                String candidate = null;
                if (node.hasNonNull("detail") && !node.get("detail").asText().isBlank()) {
                    candidate = node.get("detail").asText();
                } else if (node.hasNonNull("message") && !node.get("message").asText().isBlank()) {
                    candidate = node.get("message").asText();
                }
                if (candidate != null && !containsInternalDetail(candidate)) {
                    safeMessage = candidate;
                }
            } catch (Exception ignored) {
                // Never forward non-JSON downstream response bodies
            }
        }
        HttpStatus outStatus = ex.getStatusCode().value() == 413
                ? HttpStatus.PAYLOAD_TOO_LARGE
                : HttpStatus.BAD_GATEWAY;
        return ResponseEntity.status(outStatus)
                .body(Map.of(
                        "status", outStatus.value(),
                        "code", code,
                        "error", outStatus.getReasonPhrase(),
                        "message", safeMessage,
                        "correlationId", correlationId
                ));
    }

    @ExceptionHandler(ResourceAccessException.class)
    public ResponseEntity<Map<String, Object>> handleUpstreamNetworkError(ResourceAccessException ex) {
        String correlationId = UUID.randomUUID().toString();
        log.warn("Downstream network error correlationId={} detail={}", correlationId, ex.getMessage());
        return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                .body(Map.of(
                        "status", 502,
                        "code", "DOWNSTREAM_UNREACHABLE",
                        "error", "Downstream Service Unreachable",
                        "message", "Unable to reach downstream service",
                        "correlationId", correlationId
                ));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> handleUnexpected(Exception ex) {
        String correlationId = UUID.randomUUID().toString();
        log.error("Unhandled internal exception correlationId={}", correlationId, ex);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(Map.of(
                        "status", 500,
                        "code", "INTERNAL_ERROR",
                        "error", "Internal Server Error",
                        "message", "An unexpected internal error occurred",
                        "correlationId", correlationId
                ));
    }

    private static boolean containsInternalDetail(String message) {
        return message != null && INTERNAL_LEAK_PATTERN.matcher(message).find();
    }
}
