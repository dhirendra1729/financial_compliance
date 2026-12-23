package com.kfs.api;

import com.kfs.jobs.AsyncJobService;
import com.kfs.jobs.AsyncJobService.AsyncJobRecord;
import com.kfs.security.TenantContext;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/**
 * Exposes status polling and enqueueing for durable PostgreSQL SKIP LOCKED async jobs.
 */
@RestController
@RequestMapping("/api/v1/jobs")
public class AsyncJobController {

    public static final int MAX_PAYLOAD_BYTES = 64 * 1024;

    public record EnqueueJobRequest(
            String jobType,
            Map<String, Object> payload,
            Integer maxAttempts
    ) {}

    private final AsyncJobService asyncJobService;
    private final ObjectMapper objectMapper;

    public AsyncJobController(AsyncJobService asyncJobService, ObjectMapper objectMapper) {
        this.asyncJobService = asyncJobService;
        this.objectMapper = objectMapper;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<AsyncJobRecord> enqueueJob(@RequestBody EnqueueJobRequest request) {
        String payloadJson = objectMapper.writeValueAsString(
                request != null && request.payload() != null ? request.payload() : Map.of()
        );
        if (payloadJson.getBytes(StandardCharsets.UTF_8).length > MAX_PAYLOAD_BYTES) {
            throw new ResponseStatusException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "Job payload exceeds maximum allowed size of " + MAX_PAYLOAD_BYTES + " bytes"
            );
        }
        int maxAttempts = (request != null && request.maxAttempts() != null) ? request.maxAttempts() : 3;
        TenantContext.TenantScope scope = TenantContext.current();
        String requestedBy = scope != null ? scope.subject() : null;
        AsyncJobRecord created = asyncJobService.enqueueJob(
                request != null ? request.jobType() : null,
                payloadJson,
                requestedBy,
                maxAttempts,
                null
        );
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(created);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<AsyncJobRecord> listJobs(@RequestParam(defaultValue = "50") int limit) {
        return asyncJobService.listRecentJobs(limit);
    }

    @GetMapping("/{jobId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<AsyncJobRecord> getJob(@PathVariable UUID jobId) {
        return asyncJobService.findJob(jobId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }
}
