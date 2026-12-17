package com.kfs.demo;

import com.kfs.demo.DemoSandboxService.DemoEvaluationRequest;
import com.kfs.demo.DemoSandboxService.DemoEvaluationResponse;
import com.kfs.demo.DemoSandboxService.DemoPreset;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Interactive Rule & Condition Demo endpoints (strictly ephemeral / zero DB mutation).
 */
@RestController
@RequestMapping("/api/v1/demo")
public class DemoSandboxController {

    private final DemoSandboxService demoSandboxService;

    public DemoSandboxController(DemoSandboxService demoSandboxService) {
        this.demoSandboxService = demoSandboxService;
    }

    @GetMapping("/presets")
    public List<DemoPreset> getPresets() {
        return demoSandboxService.getPresets();
    }

    @PostMapping("/evaluate")
    public DemoEvaluationResponse evaluate(@RequestBody DemoEvaluationRequest request) {
        return demoSandboxService.evaluate(request);
    }
}

