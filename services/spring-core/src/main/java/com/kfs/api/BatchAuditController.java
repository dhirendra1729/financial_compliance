package com.kfs.api;

import com.kfs.batch.BatchComplianceRepository;
import com.kfs.batch.BatchComplianceRepository.BatchRunRecord;
import com.kfs.batch.BatchComplianceRunner;
import com.kfs.batch.BatchComplianceRunner.BatchRunSummary;
import com.kfs.security.TenantContext;
import java.io.UncheckedIOException;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@RestController
@RequestMapping("/api/v1/audits/batches")
public class BatchAuditController {

    private final BatchComplianceRunner runner;
    private final BatchComplianceRepository repository;

    public BatchAuditController(BatchComplianceRunner runner, BatchComplianceRepository repository) {
        this.runner = runner;
        this.repository = repository;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public java.util.List<BatchRunRecord> listBatches() {
        return repository.findRecentBatchRuns(50);
    }

    @PostMapping("/{batchId}/run")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public BatchRunSummary runBatch(@PathVariable UUID batchId) {
        return runner.runBatch(batchId);
    }

    @GetMapping("/{batchId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<BatchRunRecord> getBatch(@PathVariable UUID batchId) {
        return repository.findBatchRun(batchId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping(value = "/{batchId}/export.csv", produces = "text/csv")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<StreamingResponseBody> exportCsv(@PathVariable UUID batchId) {
        TenantContext.TenantScope callerScope = TenantContext.current();
        StreamingResponseBody body = outputStream -> {
            if (callerScope != null) {
                TenantContext.runAs(
                        callerScope.tenantId(),
                        callerScope.role(),
                        callerScope.subject(),
                        () -> {
                            try {
                                runner.streamSafeCsv(batchId, outputStream);
                            } catch (java.io.IOException e) {
                                throw new UncheckedIOException(e);
                            }
                            return null;
                        }
                );
            } else {
                runner.streamSafeCsv(batchId, outputStream);
            }
        };
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"batch-" + batchId + "-verdicts.csv\"")
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(body);
    }
}

