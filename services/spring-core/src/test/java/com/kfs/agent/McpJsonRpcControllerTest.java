package com.kfs.agent;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.agent.AgentDtos.ToolExecutionResult;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(McpJsonRpcController.class)
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class,
        AgentToolRegistry.class
})
class McpJsonRpcControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @MockitoBean
    private AgentToolExecutor toolExecutor;

    @Test
    void mcpRequiresAuthAndHandlesInitializeAndNotification() throws Exception {
        mockMvc.perform(post("/api/v1/mcp")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.jsonrpc").value("2.0"))
                .andExpect(jsonPath("$.id").value(1))
                .andExpect(jsonPath("$.result.protocolVersion").value("2025-03-26"))
                .andExpect(jsonPath("$.result.serverInfo.name").value("code-as-auditor-mcp"))
                .andExpect(jsonPath("$.result.capabilities.tools.listChanged").value(false));

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}"))
                .andExpect(status().isAccepted());
    }

    @Test
    void toolsListFiltersByRole() throws Exception {
        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();
        String officerToken = devJwtService.issueForPersona("officer-alpha").token();

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.tools.length()").value(15))
                .andExpect(jsonPath("$.result.tools[0].annotations.readOnlyHint").value(true));

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + officerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/list\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.tools.length()").value(23));
    }

    @Test
    void toolsCallExecutesReadOnlyDeniesViewerWritesAndGatesHighImpactWrite() throws Exception {
        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();

        // 1. Read-only tool executes
        when(toolExecutor.execute(any(), eq("get_system_health"), any(), isNull()))
                .thenReturn(ToolExecutionResult.success("{\"status\":\"ok\"}", Map.of("status", "ok"), List.of()));

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"jsonrpc":"2.0","id":10,"method":"tools/call",
                                 "params":{"name":"get_system_health","arguments":{}}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.isError").value(false))
                .andExpect(jsonPath("$.result.content[0].type").value("text"));

        // 2. Unauthorized write tool denied for VIEWER
        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"jsonrpc":"2.0","id":11,"method":"tools/call",
                                 "params":{"name":"triage_exception_case","arguments":{"caseId":"11111111-1111-1111-1111-111111111111"}}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.isError").value(true))
                .andExpect(jsonPath("$.result.content[0].text").value(org.hamcrest.Matchers.containsString("FORBIDDEN")));

        // 3. HIGH_IMPACT_WRITE blocked without _confirmed: true
        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"jsonrpc":"2.0","id":12,"method":"tools/call",
                                 "params":{"name":"request_case_waiver","arguments":{
                                   "caseId":"11111111-1111-1111-1111-111111111111",
                                   "justification":"Temp",
                                   "compensatingControl":"Daily audit",
                                   "expiresAt":"2027-01-10T00:00:00Z"
                                 }}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.isError").value(true))
                .andExpect(jsonPath("$.result.content[0].text")
                        .value(org.hamcrest.Matchers.containsString("CONFIRMATION_REQUIRED")));

        // 4. HIGH_IMPACT_WRITE succeeds when _confirmed: true, and _confirmed is stripped
        when(toolExecutor.execute(any(), eq("request_case_waiver"), any(), isNull()))
                .thenReturn(ToolExecutionResult.success("{\"status\":\"PENDING\"}", Map.of("status", "PENDING"), List.of()));

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"jsonrpc":"2.0","id":13,"method":"tools/call",
                                 "params":{"name":"request_case_waiver","arguments":{
                                   "_confirmed":true,
                                   "caseId":"11111111-1111-1111-1111-111111111111",
                                   "justification":"Temp",
                                   "compensatingControl":"Daily audit",
                                   "expiresAt":"2027-01-10T00:00:00Z"
                                 }}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.isError").value(false));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> argsCaptor = ArgumentCaptor.forClass(Map.class);
        verify(toolExecutor).execute(any(), eq("request_case_waiver"), argsCaptor.capture(), isNull());
        org.assertj.core.api.Assertions.assertThat(argsCaptor.getValue()).doesNotContainKey("_confirmed");
    }

    @Test
    void invalidMethodAndUnknownToolReturnStandardJsonRpcErrors() throws Exception {
        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":99,\"method\":\"unknown/method\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32601));

        mockMvc.perform(post("/api/v1/mcp")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"jsonrpc":"2.0","id":100,"method":"tools/call",
                                 "params":{"name":"does_not_exist","arguments":{}}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32602));
        verifyNoInteractions(toolExecutor);
    }
}
