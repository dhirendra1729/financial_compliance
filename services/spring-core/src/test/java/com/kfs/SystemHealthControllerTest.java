package com.kfs;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.api.SystemHealthController;
import com.kfs.client.PythonLlmClient;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(SystemHealthController.class)
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class
})
class SystemHealthControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private PythonLlmClient pythonLlmClient;

    @MockitoBean
    private JdbcTemplate jdbcTemplate;

    @Test
    void systemHealthReturnsOkWhenDbAndPythonHealthy() throws Exception {
        when(jdbcTemplate.queryForObject("SELECT 1", Integer.class)).thenReturn(1);
        when(pythonLlmClient.health()).thenReturn(Map.of("status", "ok", "service", "python-llm"));

        mockMvc.perform(get("/api/v1/system/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"))
                .andExpect(jsonPath("$.postgres").value("ok"))
                .andExpect(jsonPath("$.pythonLlm.status").value("ok"));
    }

    @Test
    void systemHealthReturns503WhenPythonDown() throws Exception {
        when(jdbcTemplate.queryForObject("SELECT 1", Integer.class)).thenReturn(1);
        when(pythonLlmClient.health()).thenThrow(new RuntimeException("connection refused"));

        mockMvc.perform(get("/api/v1/system/health"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("degraded"))
                .andExpect(jsonPath("$.postgres").value("ok"))
                .andExpect(jsonPath("$.pythonLlm.status").value("error"));
    }
}

