package com.kfs.agent;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.agent.AgentDtos.DeepLink;
import com.kfs.agent.AgentDtos.ToolExecutionResult;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AgentDeepLink;
import com.kfs.client.PythonLlmClient.AgentStepResponse;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@WebMvcTest(AgentController.class)
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class,
        AgentToolRegistry.class,
        AgentAttachmentStore.class,
        AgentApprovalTokenService.class,
        AgentOrchestratorService.class,
        JcsCanonicalizer.class
})
class AgentOrchestratorWebTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private AgentToolExecutor toolExecutor;

    @MockitoBean
    private PythonLlmClient pythonLlmClient;

    @Test
    void agentEndpointsRequireAuthentication() throws Exception {
        mockMvc.perform(get("/api/v1/agent/tools"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        mockMvc.perform(post("/api/v1/agent/turn")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"status\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
    }

    @Test
    void toolsEndpointFiltersByCallerRole() throws Exception {
        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();
        String officerToken = devJwtService.issueForPersona("officer-alpha").token();

        mockMvc.perform(get("/api/v1/agent/tools")
                        .header("Authorization", "Bearer " + viewerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(15));

        mockMvc.perform(get("/api/v1/agent/tools")
                        .header("Authorization", "Bearer " + officerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(23));
    }

    @Test
    void turnExecutesReadOnlyToolLoopAndReturnsFinalAnswer() throws Exception {
        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();

        when(pythonLlmClient.agentStep(any()))
                .thenReturn(new AgentStepResponse(
                        "call_tool",
                        "get_system_health",
                        Map.of(),
                        "Checking service health first.",
                        null,
                        List.of(),
                        List.of(),
                        "qwen2.5:7b"
                ))
                .thenReturn(new AgentStepResponse(
                        "final_answer",
                        null,
                        Map.of(),
                        "Health check returned ok.",
                        "All core services (Postgres and Python LLM) are healthy.",
                        List.of("List active rules"),
                        List.of(new AgentDeepLink("System Health", "health", null)),
                        "qwen2.5:7b"
                ));

        when(toolExecutor.execute(any(), eq("get_system_health"), any(), isNull()))
                .thenReturn(ToolExecutionResult.success(
                        "{\"status\":\"ok\",\"postgres\":\"ok\",\"pythonLlm\":\"ok\"}",
                        Map.of("status", "ok"),
                        List.of(new DeepLink("System Health", "health", null))
                ));

        mockMvc.perform(post("/api/v1/agent/turn")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Is the system healthy?\",\"mode\":\"AGENT_CONFIRM_WRITES\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.answer").value("All core services (Postgres and Python LLM) are healthy."))
                .andExpect(jsonPath("$.steps.length()").value(1))
                .andExpect(jsonPath("$.steps[0].toolName").value("get_system_health"))
                .andExpect(jsonPath("$.steps[0].ok").value(true))
                .andExpect(jsonPath("$.pendingApproval").doesNotExist());
    }

    @Test
    void writeToolPausesForSignedApprovalAndExecutesOnApprove() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();

        when(pythonLlmClient.agentStep(any()))
                .thenReturn(new AgentStepResponse(
                        "call_tool",
                        "triage_exception_case",
                        Map.of("caseId", "11111111-1111-1111-1111-111111111111", "status", "IN_TRIAGE"),
                        "Needs confirmation before updating case status.",
                        "Please confirm triaging case 11111111-1111-1111-1111-111111111111 to IN_TRIAGE.",
                        List.of(),
                        List.of(),
                        "qwen2.5:7b"
                ))
                .thenReturn(new AgentStepResponse(
                        "final_answer",
                        null,
                        Map.of(),
                        "Case updated.",
                        "The exception case has been moved to IN_TRIAGE.",
                        List.of("Show open cases"),
                        List.of(new AgentDeepLink("Exception Cases", "cases", "11111111-1111-1111-1111-111111111111")),
                        "qwen2.5:7b"
                ));

        when(toolExecutor.execute(any(), eq("triage_exception_case"), any(), isNull()))
                .thenReturn(ToolExecutionResult.success(
                        "{\"status\":\"IN_TRIAGE\"}",
                        Map.of("status", "IN_TRIAGE"),
                        List.of(new DeepLink("Exception Cases", "cases", "11111111-1111-1111-1111-111111111111"))
                ));

        MvcResult pauseResult = mockMvc.perform(post("/api/v1/agent/turn")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Move case to triage\",\"mode\":\"AGENT_CONFIRM_WRITES\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AWAITING_APPROVAL"))
                .andExpect(jsonPath("$.pendingApproval.toolName").value("triage_exception_case"))
                .andExpect(jsonPath("$.pendingApproval.approvalToken").isNotEmpty())
                .andReturn();

        JsonNode pausedJson = objectMapper.readTree(pauseResult.getResponse().getContentAsString());
        String approvalToken = pausedJson.get("pendingApproval").get("approvalToken").asText();

        mockMvc.perform(post("/api/v1/agent/approve")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "approvalToken", approvalToken,
                                "approve", true,
                                "mode", "AGENT_CONFIRM_WRITES",
                                "history", List.of()
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.answer").value("The exception case has been moved to IN_TRIAGE."))
                .andExpect(jsonPath("$.steps[0].toolName").value("triage_exception_case"))
                .andExpect(jsonPath("$.steps[0].ok").value(true));

        verify(toolExecutor).execute(any(), eq("triage_exception_case"), any(), isNull());
    }

    @Test
    void multipartUploadAcceptsValidPdfAndRejectsDocxAndExe() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        MockMultipartFile reqPart = new MockMultipartFile(
                "request",
                "",
                MediaType.APPLICATION_JSON_VALUE,
                "{\"message\":\"Audit this KFS\",\"mode\":\"AGENT_CONFIRM_WRITES\"}".getBytes(StandardCharsets.UTF_8)
        );

        // Valid PDF accepted
        when(pythonLlmClient.agentStep(any()))
                .thenReturn(new AgentStepResponse(
                        "call_tool",
                        "audit_attached_document",
                        Map.of("companyId", "NBFC_1", "companyType", "NBFC", "targetState", "MH"),
                        "Need approval to audit attached PDF.",
                        "Ready to audit kfs.pdf.",
                        List.of(),
                        List.of(),
                        "qwen2.5:7b"
                ));

        MockMultipartFile pdfFile = new MockMultipartFile(
                "file",
                "kfs.pdf",
                MediaType.APPLICATION_PDF_VALUE,
                "%PDF-1.7 sample content".getBytes(StandardCharsets.US_ASCII)
        );

        mockMvc.perform(multipart("/api/v1/agent/turn/multipart")
                        .file(reqPart)
                        .file(pdfFile)
                        .header("Authorization", "Bearer " + analystToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AWAITING_APPROVAL"))
                .andExpect(jsonPath("$.pendingApproval.attachmentFilename").value("kfs.pdf"));

        // Reject .docx
        MockMultipartFile docxFile = new MockMultipartFile(
                "file",
                "notes.docx",
                "application/octet-stream",
                "PK\u0003\u0004".getBytes(StandardCharsets.ISO_8859_1)
        );
        mockMvc.perform(multipart("/api/v1/agent/turn/multipart")
                        .file(reqPart)
                        .file(docxFile)
                        .header("Authorization", "Bearer " + analystToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ATTACHMENT"));

        // Reject .exe
        MockMultipartFile exeFile = new MockMultipartFile(
                "file",
                "malware.exe",
                "application/octet-stream",
                "MZ".getBytes(StandardCharsets.US_ASCII)
        );
        mockMvc.perform(multipart("/api/v1/agent/turn/multipart")
                        .file(reqPart)
                        .file(exeFile)
                        .header("Authorization", "Bearer " + analystToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ATTACHMENT"));
    }
}
