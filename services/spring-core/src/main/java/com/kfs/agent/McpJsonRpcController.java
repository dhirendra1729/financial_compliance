package com.kfs.agent;

import com.kfs.agent.AgentDtos.RiskLevel;
import com.kfs.agent.AgentDtos.ToolExecutionResult;
import com.kfs.agent.AgentDtos.ToolSpec;
import com.kfs.security.KfsPrincipal;
import com.kfs.security.KfsSecurityContext;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

/**
 * Stateless Streamable-HTTP MCP JSON-RPC 2.0 endpoint exposing RBAC-filtered tools
 * with annotations and confirmation gates for HIGH_IMPACT_WRITE operations.
 */
@RestController
@RequestMapping("/api/v1/mcp")
public class McpJsonRpcController {

    public static final String PROTOCOL_VERSION = "2025-03-26";
    public static final String SERVER_NAME = "code-as-auditor-mcp";
    public static final String SERVER_VERSION = "1.0.0";

    private static final int ERR_INVALID_REQUEST = -32600;
    private static final int ERR_METHOD_NOT_FOUND = -32601;
    private static final int ERR_INVALID_PARAMS = -32602;
    private static final int ERR_INTERNAL_ERROR = -32603;

    private static final String ALL_ROLES =
            "hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')";

    private static final Logger log = LoggerFactory.getLogger(McpJsonRpcController.class);

    public record JsonRpcRequest(
            String jsonrpc,
            Object id,
            String method,
            Map<String, Object> params
    ) {}

    private final AgentToolRegistry toolRegistry;
    private final AgentToolExecutor toolExecutor;
    private final ObjectMapper objectMapper;

    public McpJsonRpcController(
            AgentToolRegistry toolRegistry,
            AgentToolExecutor toolExecutor,
            ObjectMapper objectMapper
    ) {
        this.toolRegistry = toolRegistry;
        this.toolExecutor = toolExecutor;
        this.objectMapper = objectMapper;
    }

    @PostMapping
    @PreAuthorize(ALL_ROLES)
    public ResponseEntity<?> handleRpc(@RequestBody(required = false) JsonRpcRequest req) {
        Object id = req != null ? req.id() : null;
        if (req == null || !"2.0".equals(req.jsonrpc()) || req.method() == null || req.method().isBlank()) {
            return ResponseEntity.ok(errorResponse(id, ERR_INVALID_REQUEST, "Invalid JSON-RPC 2.0 request"));
        }

        try {
            return switch (req.method().trim()) {
                case "initialize" -> ResponseEntity.ok(okResponse(id, buildInitializeResult()));
                case "notifications/initialized" -> ResponseEntity.accepted().build();
                case "tools/list" -> {
                    KfsPrincipal principal = KfsSecurityContext.requirePrincipal();
                    yield ResponseEntity.ok(okResponse(id, buildToolsListResult(principal)));
                }
                case "tools/call" -> {
                    KfsPrincipal principal = KfsSecurityContext.requirePrincipal();
                    yield ResponseEntity.ok(handleToolsCall(id, principal, req.params()));
                }
                default -> ResponseEntity.ok(errorResponse(id, ERR_METHOD_NOT_FOUND,
                        "Method not found: " + req.method()));
            };
        } catch (Exception ex) {
            log.warn("MCP JSON-RPC error for method '{}': {}", req.method(), ex.getMessage());
            return ResponseEntity.ok(errorResponse(id, ERR_INTERNAL_ERROR, "Internal MCP error"));
        }
    }

    private Map<String, Object> buildInitializeResult() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("protocolVersion", PROTOCOL_VERSION);
        result.put("serverInfo", Map.of("name", SERVER_NAME, "version", SERVER_VERSION));
        result.put("capabilities", Map.of("tools", Map.of("listChanged", false)));
        return result;
    }

    private Map<String, Object> buildToolsListResult(KfsPrincipal principal) {
        List<Map<String, Object>> tools = toolRegistry.toolsForPrincipal(principal).stream()
                .map(spec -> {
                    Map<String, Object> entry = new LinkedHashMap<>();
                    entry.put("name", spec.name());
                    entry.put("description", spec.description());
                    entry.put("inputSchema", spec.inputSchema());
                    entry.put("annotations", Map.of(
                            "readOnlyHint", spec.riskLevel() == RiskLevel.READ_ONLY,
                            "destructiveHint", spec.riskLevel() == RiskLevel.HIGH_IMPACT_WRITE,
                            "idempotentHint", spec.riskLevel() == RiskLevel.READ_ONLY,
                            "openWorldHint", false
                    ));
                    return entry;
                })
                .toList();
        return Map.of("tools", tools);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> handleToolsCall(
            Object id,
            KfsPrincipal principal,
            Map<String, Object> params
    ) {
        if (params == null) {
            return errorResponse(id, ERR_INVALID_PARAMS, "params object is required for tools/call");
        }
        Object nameObj = params.get("name");
        if (!(nameObj instanceof String toolName) || toolName.isBlank()) {
            return errorResponse(id, ERR_INVALID_PARAMS, "params.name must be a non-empty string");
        }

        Optional<ToolSpec> specOpt = toolRegistry.findTool(toolName.trim());
        if (specOpt.isEmpty()) {
            return errorResponse(id, ERR_INVALID_PARAMS, "Unknown tool: " + toolName.trim());
        }
        ToolSpec spec = specOpt.get();

        Object rawArgsObj = params.get("arguments");
        Map<String, Object> rawArgs;
        if (rawArgsObj == null) {
            rawArgs = new LinkedHashMap<>();
        } else if (rawArgsObj instanceof Map<?, ?> m) {
            rawArgs = new LinkedHashMap<>((Map<String, Object>) m);
        } else {
            return errorResponse(id, ERR_INVALID_PARAMS, "params.arguments must be a JSON object");
        }

        if (!spec.isAllowedFor(principal.roles())) {
            String text = objectMapper.writeValueAsString(Map.of(
                    "error", "FORBIDDEN",
                    "message", "Role '" + principal.primaryRole() + "' is not authorized to invoke tool '" + spec.name() + "'"
            ));
            return okResponse(id, toolContentResult(text, true));
        }

        boolean confirmed = Boolean.TRUE.equals(rawArgs.remove("_confirmed"));
        if (spec.riskLevel() == RiskLevel.HIGH_IMPACT_WRITE && !confirmed) {
            String text = objectMapper.writeValueAsString(Map.of(
                    "error", "CONFIRMATION_REQUIRED",
                    "message", "High-impact write tool '" + spec.name()
                            + "' requires explicit confirmation. Re-invoke with \"_confirmed\": true after human review."
            ));
            return okResponse(id, toolContentResult(text, true));
        }

        ToolExecutionResult execResult = toolExecutor.execute(principal, spec.name(), rawArgs, null);
        String text = objectMapper.writeValueAsString(execResult.ok()
                ? execResult.data()
                : Map.of(
                        "error", execResult.errorCode() != null ? execResult.errorCode() : "TOOL_ERROR",
                        "message", execResult.summary()
                ));
        return okResponse(id, toolContentResult(text, !execResult.ok()));
    }

    private static Map<String, Object> toolContentResult(String text, boolean isError) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("content", List.of(Map.of("type", "text", "text", text)));
        result.put("isError", isError);
        return result;
    }

    private static Map<String, Object> okResponse(Object id, Object result) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("jsonrpc", "2.0");
        body.put("id", id);
        body.put("result", result);
        return body;
    }

    private static Map<String, Object> errorResponse(Object id, int code, String message) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("jsonrpc", "2.0");
        body.put("id", id);
        body.put("error", Map.of("code", code, "message", message));
        return body;
    }
}
