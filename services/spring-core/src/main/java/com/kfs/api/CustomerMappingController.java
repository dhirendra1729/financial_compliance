package com.kfs.api;

import com.kfs.customers.CustomerMappingRecord;
import com.kfs.customers.CustomerMappingRepository;
import com.kfs.customers.MappingService;
import com.kfs.customers.MappingService.IngestionResult;
import com.kfs.customers.MappingService.RegisterMappingCommand;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/customers/mappings")
public class CustomerMappingController {

    public record IngestCsvRequest(
            String companyType,
            LocalDate asOfDate,
            String csvContent
    ) {}

    public record IngestJsonRequest(
            String companyType,
            LocalDate asOfDate,
            Object payload
    ) {}

    private final MappingService mappingService;
    private final CustomerMappingRepository repository;

    public CustomerMappingController(MappingService mappingService, CustomerMappingRepository repository) {
        this.mappingService = mappingService;
        this.repository = repository;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<CustomerMappingRecord> registerMapping(@RequestBody RegisterMappingCommand cmd) {
        return ResponseEntity.status(HttpStatus.CREATED).body(mappingService.registerMapping(cmd));
    }

    @PostMapping("/{companyId}/ingest-csv")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<IngestionResult> ingestCsv(
            @PathVariable String companyId,
            @RequestBody IngestCsvRequest request
    ) throws IOException {
        return ResponseEntity.status(HttpStatus.CREATED).body(
                mappingService.ingestCsv(
                        companyId,
                        request.companyType(),
                        request.asOfDate(),
                        request.csvContent()
                )
        );
    }

    @PostMapping(value = "/{companyId}/ingest-csv-file", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<IngestionResult> ingestCsvFile(
            @PathVariable String companyId,
            @RequestParam String companyType,
            @RequestParam(required = false) LocalDate asOfDate,
            @RequestPart("file") MultipartFile csvFile
    ) throws IOException {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(csvFile.getInputStream(), StandardCharsets.UTF_8))) {
            return ResponseEntity.status(HttpStatus.CREATED).body(
                    mappingService.ingestCsv(companyId, companyType, asOfDate, reader)
            );
        }
    }

    @PostMapping("/{companyId}/ingest-json")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<IngestionResult> ingestJson(
            @PathVariable String companyId,
            @RequestBody IngestJsonRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(
                mappingService.ingestJsonApi(
                        companyId,
                        request.companyType(),
                        request.asOfDate(),
                        request.payload()
                )
        );
    }

    @GetMapping("/batches/{batchId}/quarantine")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<Map<String, Object>> quarantinedRows(@PathVariable UUID batchId) {
        return repository.findQuarantinedRows(batchId);
    }
}

