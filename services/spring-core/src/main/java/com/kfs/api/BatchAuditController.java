package com.kfs.api;

import com.kfs.batch.BatchComplianceRepository;
import com.kfs.batch.BatchComplianceRepository.BatchRunRecord;
import com.kfs.batch.BatchComplianceRunner;
import com.kfs.batch.BatchComplianceRunner.BatchRunSummary;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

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
    public java.util.List<BatchRunRecord> listBatches() {
        return repository.findRecentBatchRuns(50);
    }

    @PostMapping("/{batchId}/run")
    public BatchRunSummary runBatch(@PathVariable UUID batchId) {
        return runner.runBatch(batchId);
    }

    @GetMapping("/{batchId}")
    public ResponseEntity<BatchRunRecord> getBatch(@PathVariable UUID batchId) {
        return repository.findBatchRun(batchId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping(value = "/{batchId}/export.csv", produces = "text/csv")
    public ResponseEntity<String> exportCsv(@PathVariable UUID batchId) {
        String csv = runner.exportSafeCsv(batchId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"batch-" + batchId + "-verdicts.csv\"")
                .contentType(MediaType.parseMediaType("text/csv"))
                .body(csv);
    }
}

