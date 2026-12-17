package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.kfs.client.PythonLlmClient;
import com.kfs.demo.DemoSandboxService;
import com.kfs.demo.DemoSandboxService.DemoEvaluationRequest;
import com.kfs.demo.DemoSandboxService.DemoEvaluationResponse;
import com.kfs.demo.DemoSandboxService.DemoInputMode;
import com.kfs.demo.DemoSandboxService.DemoPreset;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.settings.LlmSettingsVaultService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.ObjectMapper;

class DemoSandboxServiceTest {

    @SuppressWarnings("unchecked")
    private DemoSandboxService buildService(PythonLlmClient client) {
        RuleEvaluator evaluator = new RuleEvaluator(new CelLeafEvaluator(), 32, false);
        ObjectProvider<PythonLlmClient> clientProvider = mock(ObjectProvider.class);
        when(clientProvider.getIfAvailable()).thenReturn(client);
        ObjectProvider<LlmSettingsVaultService> vaultProvider = mock(ObjectProvider.class);
        return new DemoSandboxService(evaluator, new ObjectMapper(), clientProvider, vaultProvider);
    }

    @Test
    void structuredPresetsEvaluateWithExactFailingDiagnosticsAndMissingFields() {
        DemoSandboxService service = buildService(null);
        List<DemoPreset> presets = service.getPresets();
        assertEquals(4, presets.size());

        // 1. Failing interest cap preset
        DemoPreset capPreset = presets.get(0);
        DemoEvaluationResponse failResp = service.evaluate(new DemoEvaluationRequest(
                DemoInputMode.STRUCTURED, null, null, capPreset.ruleAst(), capPreset.facts(), "NBFC"
        ));
        assertTrue(failResp.supported());
        assertEquals("FAIL", failResp.verdict());
        assertTrue(failResp.backTranslation().startsWith("ALL OF:"));
        assertEquals(1, failResp.failingClauses().size());
        assertTrue(failResp.failingClauses().getFirst().observedSummary().contains("26.5"));

        // 2. Missing disclosure preset -> INDETERMINATE with missingFields
        DemoPreset missingPreset = presets.get(3);
        DemoEvaluationResponse indResp = service.evaluate(new DemoEvaluationRequest(
                DemoInputMode.STRUCTURED, null, null, missingPreset.ruleAst(), missingPreset.facts(), "NBFC"
        ));
        assertEquals("INDETERMINATE", indResp.verdict());
        assertEquals(List.of("grievance_officer_contact"), indResp.missingFields());
    }

    @Test
    void rejectsCelLeafInDemoSandbox() {
        DemoSandboxService service = buildService(null);
        Map<String, Object> celAst = Map.of(
                "op", "CEL_LEAF",
                "nodeId", "bad",
                "expression", "facts.rate <= 24"
        );
        assertThrows(IllegalArgumentException.class, () -> service.evaluate(new DemoEvaluationRequest(
                DemoInputMode.STRUCTURED, null, null, celAst, Map.of("rate", 20), "NBFC"
        )));
    }

    @Test
    void plainEnglishModeParsesViaPythonClientAndEvaluates() {
        PythonLlmClient client = mock(PythonLlmClient.class);
        when(client.parseDemoRule(any())).thenReturn(new PythonLlmClient.DemoParseResponse(
                true,
                null,
                "Parsed annual rate cap <= 24%",
                Map.of("op", "DECIMAL_CMP", "nodeId", "n1", "leftFieldPath", "rate", "operator", "LTE", "rightLiteral", 24),
                Map.of("rate", 28),
                "byok:gpt-4o-mini"
        ));

        DemoSandboxService service = buildService(client);
        DemoEvaluationResponse resp = service.evaluate(new DemoEvaluationRequest(
                DemoInputMode.PLAIN_ENGLISH,
                "Interest rate must be <= 24%",
                "rate is 28%",
                null,
                null,
                "NBFC"
        ));
        assertTrue(resp.supported());
        assertEquals("FAIL", resp.verdict());
        assertEquals("byok:gpt-4o-mini", resp.modelUsed());
        assertFalse(resp.failingClauses().isEmpty());
    }
}

