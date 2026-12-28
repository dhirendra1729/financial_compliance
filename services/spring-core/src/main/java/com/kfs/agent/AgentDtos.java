package com.kfs.agent;

import com.kfs.client.PythonLlmClient.AgentDeepLink;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Shared DTOs and metadata records for the Compliance Agent and MCP JSON-RPC 2.0 platform.
 */
public final class AgentDtos {

    private AgentDtos() {}

    public enum RiskLevel {
        READ_ONLY,
        SAFE_WRITE,
        HIGH_IMPACT_WRITE
    }

    public record ToolSpec(
            String name,
            String description,
            String category,
            RiskLevel riskLevel,
            Set<String> allowedRoles,
            Map<String, Object> inputSchema,
            String defaultRoute,
            String defaultRouteLabel
    ) {
        public boolean isMutating() {
            return riskLevel != RiskLevel.READ_ONLY;
        }

        public boolean isAllowedFor(Set<String> callerRoles) {
            if (callerRoles == null || callerRoles.isEmpty() || allowedRoles == null || allowedRoles.isEmpty()) {
                return false;
            }
            for (String raw : callerRoles) {
                if (raw == null || raw.isBlank()) {
                    continue;
                }
                String normalized = raw.trim().toUpperCase(Locale.ROOT);
                if (normalized.startsWith("ROLE_")) {
                    normalized = normalized.substring(5);
                }
                if (allowedRoles.contains(normalized)) {
                    return true;
                }
            }
            return false;
        }
    }

    public record ToolCatalogEntry(
            String name,
            String description,
            String category,
            String riskLevel,
            Map<String, Object> inputSchema
    ) {}

    public record ChatTurn(
            String role,
            String content
    ) {}

    public record DeepLink(
            String label,
            String route,
            String entityId
    ) {
        public static DeepLink fromLlm(AgentDeepLink dto) {
            return new DeepLink(dto.label(), dto.route(), dto.entityId());
        }
    }

    public record ToolTraceStep(
            String toolName,
            String riskLevel,
            Map<String, Object> arguments,
            boolean ok,
            long latencyMs,
            String summary
    ) {}

    public record PendingApproval(
            String approvalToken,
            String toolName,
            String category,
            String riskLevel,
            Map<String, Object> arguments,
            String reasoning,
            Instant expiresAt,
            String attachmentFilename
    ) {}

    public record AgentTurnRequest(
            String message,
            String mode,
            List<ChatTurn> history
    ) {}

    public record AgentApproveRequest(
            String approvalToken,
            boolean approve,
            List<ChatTurn> history,
            String mode
    ) {}

    public record AgentTurnResponse(
            String status,
            String answer,
            String reasoning,
            String modelUsed,
            List<ToolTraceStep> steps,
            PendingApproval pendingApproval,
            List<DeepLink> deepLinks,
            List<String> suggestedFollowUps
    ) {}

    public record ToolExecutionResult(
            boolean ok,
            String summary,
            Object data,
            List<DeepLink> deepLinks,
            String errorCode
    ) {
        public static ToolExecutionResult success(String summary, Object data, List<DeepLink> deepLinks) {
            return new ToolExecutionResult(true, summary, data, deepLinks != null ? deepLinks : List.of(), null);
        }

        public static ToolExecutionResult failure(String errorCode, String message, List<DeepLink> deepLinks) {
            return new ToolExecutionResult(false, message, Map.of("error", errorCode, "message", message),
                    deepLinks != null ? deepLinks : List.of(), errorCode);
        }
    }
}
