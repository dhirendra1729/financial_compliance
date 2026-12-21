package com.kfs.api;

import com.kfs.audit.DocumentAuditRecord;
import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.client.PythonLlmClient.AuditDocumentInputDto;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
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
@RequestMapping("/api/v1/audits/documents")
public class DocumentAuditController {

    public record AuditDocumentsRequest(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            List<AuditDocumentInputDto> documents
    ) {}

    private final DocumentAuditService documentAuditService;

    public DocumentAuditController(DocumentAuditService documentAuditService) {
        this.documentAuditService = documentAuditService;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<DocumentAuditResult> auditDocuments(@RequestBody AuditDocumentsRequest req) {
        DocumentAuditResult res = documentAuditService.auditDocuments(
                req.companyId(),
                req.companyType(),
                req.operatingStates() != null ? req.operatingStates() : List.of(),
                req.targetState(),
                req.asOfDate() != null ? req.asOfDate() : LocalDate.now(),
                req.documents()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(res);
    }

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<DocumentAuditResult> auditUploadedPdfs(
            @RequestParam String companyId,
            @RequestParam String companyType,
            @RequestParam(defaultValue = "MH") String targetState,
            @RequestParam(required = false) LocalDate asOfDate,
            @RequestPart("kfs") MultipartFile kfsPdf,
            @RequestPart(value = "loanAgreement", required = false) MultipartFile loanAgreementPdf
    ) throws IOException {
        Path tmpDir = Files.createTempDirectory("kfs-audit-");
        try {
            List<AuditDocumentInputDto> inputs = new ArrayList<>();
            Path kfsPath = tmpDir.resolve("kfs-" + UUID.randomUUID() + ".pdf");
            kfsPdf.transferTo(kfsPath);
            inputs.add(new AuditDocumentInputDto("KFS", "pdf", null, kfsPath.toAbsolutePath().toString()));

            if (loanAgreementPdf != null && !loanAgreementPdf.isEmpty()) {
                Path laPath = tmpDir.resolve("la-" + UUID.randomUUID() + ".pdf");
                loanAgreementPdf.transferTo(laPath);
                inputs.add(new AuditDocumentInputDto(
                        "LOAN_AGREEMENT", "pdf", null, laPath.toAbsolutePath().toString()));
            }

            DocumentAuditResult res = documentAuditService.auditDocuments(
                    companyId,
                    companyType,
                    List.of(targetState),
                    targetState,
                    asOfDate != null ? asOfDate : LocalDate.now(),
                    inputs
            );
            return ResponseEntity.status(HttpStatus.CREATED).body(res);
        } finally {
            try (var walk = Files.walk(tmpDir)) {
                walk.sorted((a, b) -> b.compareTo(a)).forEach(p -> {
                    try {
                        Files.deleteIfExists(p);
                    } catch (IOException ignored) {}
                });
            }
        }
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<DocumentAuditRecord> listRecentAudits() {
        return documentAuditService.listRecentAudits();
    }

    @GetMapping("/{auditRunId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<DocumentAuditRecord> getAudit(@PathVariable UUID auditRunId) {
        return documentAuditService.getAudit(auditRunId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }
}

