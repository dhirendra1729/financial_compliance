package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.demo.DemoSandboxController;
import com.kfs.demo.DemoSandboxService;
import com.kfs.demo.DemoSandboxService.DemoEvaluationResponse;
import com.kfs.demo.DemoSandboxService.DemoPreset;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(DemoSandboxController.class)
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class
})
class DemoSandboxControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private DemoSandboxService demoSandboxService;

    @Test
    void returnsPresetsAndEvaluatesDemoRequests() throws Exception {
        when(demoSandboxService.getPresets()).thenReturn(List.of(new DemoPreset(
                "kfs-apr-cap", "RBI KFS Cap", "Fair Practice", "rate <= 24", "rate = 28",
                Map.of("op", "DECIMAL_CMP", "nodeId", "n1"), Map.of("rate", 28), "Fails cap"
        )));

        mockMvc.perform(get("/api/v1/demo/presets"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].presetId").value("kfs-apr-cap"));

        when(demoSandboxService.evaluate(any())).thenReturn(new DemoEvaluationResponse(
                true, null, "FAIL", "Evaluated", "rate <= 24",
                Map.of("op", "DECIMAL_CMP"), Map.of("rate", 28), List.of(), List.of(), null,
                "LOCAL_OLLAMA", "deterministic-ast"
        ));

        mockMvc.perform(post("/api/v1/demo/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"inputMode\":\"STRUCTURED\",\"ruleAst\":{\"op\":\"DECIMAL_CMP\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.verdict").value("FAIL"));
    }
}

