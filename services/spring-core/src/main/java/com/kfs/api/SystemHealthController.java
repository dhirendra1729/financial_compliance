package com.kfs.api;

import com.kfs.client.PythonLlmClient;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/system")
public class SystemHealthController {

    private static final Logger log = LoggerFactory.getLogger(SystemHealthController.class);

    private final PythonLlmClient pythonLlmClient;
    private final JdbcTemplate jdbcTemplate;

    public SystemHealthController(PythonLlmClient pythonLlmClient, JdbcTemplate jdbcTemplate) {
        this.pythonLlmClient = pythonLlmClient;
        this.jdbcTemplate = jdbcTemplate;
    }

    @GetMapping("/health")
    public ResponseEntity<Map<String, Object>> systemHealth() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("service", "spring-core");

        boolean dbOk = false;
        try {
            Integer one = jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            dbOk = Integer.valueOf(1).equals(one);
            body.put("postgres", dbOk ? "ok" : "error");
        } catch (Exception ex) {
            log.warn("System health postgres check failed: {}", ex.getMessage());
            body.put("postgres", "error");
        }

        boolean pythonOk = false;
        try {
            Map<String, String> pyHealth = pythonLlmClient.health();
            pythonOk = pyHealth != null && "ok".equals(pyHealth.get("status"));
            body.put("pythonLlm", pythonOk ? Map.of("status", "ok") : Map.of("status", "degraded"));
        } catch (Exception ex) {
            log.warn("System health python-llm check failed: {}", ex.getMessage());
            body.put("pythonLlm", Map.of("status", "error"));
        }

        boolean healthy = dbOk && pythonOk;
        body.put("status", healthy ? "ok" : "degraded");
        return ResponseEntity.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).body(body);
    }
}

