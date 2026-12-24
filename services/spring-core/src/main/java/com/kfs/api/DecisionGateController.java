package com.kfs.api;

import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateRequest;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v2/decisions")
public class DecisionGateController {

    public static final String IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
    public static final String IDEMPOTENCY_REPLAYED_HEADER = "X-Idempotency-Replayed";

    private final DecisionGateService decisionGateService;

    public DecisionGateController(DecisionGateService decisionGateService) {
        this.decisionGateService = decisionGateService;
    }

    @PostMapping("/evaluate")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<DecisionEvaluateResponse> evaluate(
            @RequestHeader(value = IDEMPOTENCY_KEY_HEADER, required = false) String idempotencyKey,
            @RequestBody(required = false) DecisionEvaluateRequest request
    ) {
        DecisionEvaluateResponse response = decisionGateService.evaluate(idempotencyKey, request);
        return ResponseEntity.ok()
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(response.replayed()))
                .body(response);
    }

    @GetMapping("/idempotency/{idempotencyKey}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<?> lookupByIdempotencyKey(@PathVariable String idempotencyKey) {
        Optional<DecisionEvaluateResponse> found = decisionGateService.findStoredDecision(idempotencyKey);
        if (found.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of(
                            "status", 404,
                            "code", "NOT_FOUND",
                            "error", "Not Found",
                            "message", "No stored decision found for the given idempotency key",
                            "correlationId", UUID.randomUUID().toString()
                    ));
        }
        return ResponseEntity.ok()
                .header(IDEMPOTENCY_REPLAYED_HEADER, "true")
                .body(found.get());
    }
}
