package com.kfs.agent;

import com.kfs.agent.AgentAttachmentStore.PayloadTooLargeException;
import com.kfs.agent.AgentAttachmentStore.StoredAttachment;
import com.kfs.agent.AgentDtos.AgentApproveRequest;
import com.kfs.agent.AgentDtos.AgentTurnRequest;
import com.kfs.agent.AgentDtos.AgentTurnResponse;
import com.kfs.agent.AgentDtos.ToolCatalogEntry;
import com.kfs.security.KfsPrincipal;
import com.kfs.security.KfsSecurityContext;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.ObjectMapper;

/**
 * REST API for the toggleable Compliance Agent with RBAC-filtered tool discovery,
 * bounded ReAct orchestration, validated PDF/TXT/CSV attachment uploads,
 * and HMAC-SHA256 signed write-approval execution.
 */
@RestController
@RequestMapping("/api/v1/agent")
public class AgentController {

    private static final String ALL_ROLES =
            "hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')";

    private final AgentToolRegistry toolRegistry;
    private final AgentOrchestratorService orchestratorService;
    private final AgentAttachmentStore attachmentStore;
    private final ObjectMapper objectMapper;

    public AgentController(
            AgentToolRegistry toolRegistry,
            AgentOrchestratorService orchestratorService,
            AgentAttachmentStore attachmentStore,
            ObjectMapper objectMapper
    ) {
        this.toolRegistry = toolRegistry;
        this.orchestratorService = orchestratorService;
        this.attachmentStore = attachmentStore;
        this.objectMapper = objectMapper;
    }

    @GetMapping("/tools")
    @PreAuthorize(ALL_ROLES)
    public List<ToolCatalogEntry> listTools() {
        KfsPrincipal principal = KfsSecurityContext.requirePrincipal();
        return toolRegistry.toCatalogEntries(toolRegistry.toolsForPrincipal(principal));
    }

    @PostMapping("/turn")
    @PreAuthorize(ALL_ROLES)
    public ResponseEntity<AgentTurnResponse> turn(@RequestBody AgentTurnRequest request) {
        KfsPrincipal principal = KfsSecurityContext.requirePrincipal();
        return ResponseEntity.ok(orchestratorService.runTurn(principal, request, null));
    }

    @PostMapping(value = "/turn/multipart", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(ALL_ROLES)
    public ResponseEntity<?> turnMultipart(
            @RequestPart("request") String requestJson,
            @RequestPart(value = "file", required = false) MultipartFile file
    ) throws IOException {
        KfsPrincipal principal = KfsSecurityContext.requirePrincipal();
        AgentTurnRequest parsed;
        try {
            parsed = objectMapper.readValue(requestJson, AgentTurnRequest.class);
        } catch (Exception ex) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", 400,
                    "code", "INVALID_REQUEST_JSON",
                    "error", "Bad Request",
                    "message", "Part 'request' must be valid AgentTurnRequest JSON"
            ));
        }

        StoredAttachment attachment = null;
        if (file != null && !file.isEmpty()) {
            try {
                attachment = attachmentStore.store(principal.tenantId(), principal.subject(), file);
            } catch (PayloadTooLargeException ex) {
                return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(Map.of(
                        "status", 413,
                        "code", "UPLOAD_TOO_LARGE",
                        "error", "Payload Too Large",
                        "message", ex.getMessage()
                ));
            } catch (IllegalArgumentException ex) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", 400,
                        "code", "INVALID_ATTACHMENT",
                        "error", "Bad Request",
                        "message", ex.getMessage()
                ));
            }
        }
        return ResponseEntity.ok(orchestratorService.runTurn(principal, parsed, attachment));
    }

    @PostMapping("/approve")
    @PreAuthorize(ALL_ROLES)
    public ResponseEntity<AgentTurnResponse> approve(@RequestBody AgentApproveRequest request) {
        KfsPrincipal principal = KfsSecurityContext.requirePrincipal();
        return ResponseEntity.ok(orchestratorService.handleApproval(principal, request));
    }
}
