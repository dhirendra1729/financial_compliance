package com.kfs.api;

import com.kfs.audit.DocumentAuditRecord;
import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AuditDocumentInputDto;
import com.kfs.client.PythonLlmClient.DocumentExtractUploadResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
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

    private static final byte[] PDF_MAGIC_PREFIX = "%PDF-".getBytes(StandardCharsets.US_ASCII);
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of(".pdf", ".txt");

    public record AuditDocumentsRequest(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            List<AuditDocumentInputDto> documents
    ) {}

    private final DocumentAuditService documentAuditService;
    private final PythonLlmClient pythonLlmClient;
    private final long maxUploadBytes;

    public DocumentAuditController(
            DocumentAuditService documentAuditService,
            PythonLlmClient pythonLlmClient,
            @Value("${kfs.audit.max-upload-bytes:15728640}") long maxUploadBytes
    ) {
        this.documentAuditService = documentAuditService;
        this.pythonLlmClient = pythonLlmClient;
        this.maxUploadBytes = Math.max(1024L, maxUploadBytes);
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
    public ResponseEntity<?> auditUploadedPdfs(
            @RequestParam String companyId,
            @RequestParam String companyType,
            @RequestParam(defaultValue = "MH") String targetState,
            @RequestParam(required = false) LocalDate asOfDate,
            @RequestPart("kfs") MultipartFile kfsPdf,
            @RequestPart(value = "loanAgreement", required = false) MultipartFile loanAgreementPdf
    ) throws IOException {
        ResponseEntity<?> kfsError = validateUpload(kfsPdf, "kfs");
        if (kfsError != null) {
            return kfsError;
        }
        if (loanAgreementPdf != null && !loanAgreementPdf.isEmpty()) {
            ResponseEntity<?> laError = validateUpload(loanAgreementPdf, "loanAgreement");
            if (laError != null) {
                return laError;
            }
        }

        List<AuditDocumentInputDto> inputs = new ArrayList<>();
        Set<String> preExtractedIpiFlags = new LinkedHashSet<>();

        DocumentExtractUploadResponse kfsExtracted = extractViaPython(kfsPdf, "kfs-" + UUID.randomUUID());
        inputs.add(new AuditDocumentInputDto("KFS", "text", kfsExtracted.markdownText(), null));
        if (kfsExtracted.ipiFlags() != null) {
            preExtractedIpiFlags.addAll(kfsExtracted.ipiFlags());
        }

        if (loanAgreementPdf != null && !loanAgreementPdf.isEmpty()) {
            DocumentExtractUploadResponse laExtracted = extractViaPython(loanAgreementPdf, "la-" + UUID.randomUUID());
            inputs.add(new AuditDocumentInputDto("LOAN_AGREEMENT", "text", laExtracted.markdownText(), null));
            if (laExtracted.ipiFlags() != null) {
                preExtractedIpiFlags.addAll(laExtracted.ipiFlags());
            }
        }

        DocumentAuditResult res = documentAuditService.auditDocuments(
                companyId,
                companyType,
                List.of(targetState),
                targetState,
                asOfDate != null ? asOfDate : LocalDate.now(),
                inputs,
                List.copyOf(preExtractedIpiFlags),
                kfsExtracted.sha256()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(res);
    }

    private ResponseEntity<?> validateUpload(MultipartFile file, String partName) throws IOException {
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(java.util.Map.of(
                    "status", 400,
                    "code", "EMPTY_UPLOAD",
                    "error", "Bad Request",
                    "message", "Uploaded file '" + partName + "' is empty"
            ));
        }
        if (file.getSize() > maxUploadBytes) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(java.util.Map.of(
                    "status", 413,
                    "code", "UPLOAD_TOO_LARGE",
                    "error", "Payload Too Large",
                    "message", "Uploaded file '" + partName + "' exceeds maximum allowed size of " + maxUploadBytes + " bytes"
            ));
        }
        String safeName = sanitizeFilename(file.getOriginalFilename());
        String ext = extractExtension(safeName);
        if (!ALLOWED_EXTENSIONS.contains(ext)) {
            return ResponseEntity.badRequest().body(java.util.Map.of(
                    "status", 400,
                    "code", "UNSUPPORTED_FILE_TYPE",
                    "error", "Bad Request",
                    "message", "Only .pdf and .txt files are supported for '" + partName + "'"
            ));
        }
        if (".pdf".equals(ext)) {
            byte[] header = new byte[PDF_MAGIC_PREFIX.length];
            int read;
            try (var in = file.getInputStream()) {
                read = in.readNBytes(header, 0, header.length);
            }
            if (read < PDF_MAGIC_PREFIX.length || !java.util.Arrays.equals(header, PDF_MAGIC_PREFIX)) {
                return ResponseEntity.badRequest().body(java.util.Map.of(
                        "status", 400,
                        "code", "INVALID_PDF_MAGIC",
                        "error", "Bad Request",
                        "message", "Uploaded .pdf file '" + partName + "' is not a valid PDF document"
                ));
            }
        }
        return null;
    }

    private DocumentExtractUploadResponse extractViaPython(MultipartFile file, String docId) throws IOException {
        String safeFilename = sanitizeFilename(file.getOriginalFilename());
        byte[] content = file.getBytes();
        if (content.length > maxUploadBytes) {
            throw new IllegalArgumentException("Uploaded file exceeds maximum allowed size");
        }
        Resource namedResource = new ByteArrayResource(content) {
            @Override
            public String getFilename() {
                return safeFilename;
            }
        };
        DocumentExtractUploadResponse extracted = pythonLlmClient.extractUploadedDocument(namedResource, docId, null);
        if (extracted == null) {
            throw new IllegalStateException("Document extraction service returned empty response");
        }
        return extracted;
    }

    public static String sanitizeFilename(String originalFilename) {
        if (originalFilename == null || originalFilename.isBlank()) {
            return "document.pdf";
        }
        String fallback = originalFilename.toLowerCase(Locale.ROOT).endsWith(".txt")
                ? "document.txt"
                : "document.pdf";
        String cleaned = originalFilename
                .replace("\r", "")
                .replace("\n", "")
                .replace("\u0000", "")
                .replace("\"", "")
                .replace('\\', '/');
        String base;
        try {
            Path fileName = Path.of(cleaned).getFileName();
            base = fileName != null ? fileName.toString().trim() : "";
        } catch (InvalidPathException ex) {
            int lastSlash = cleaned.lastIndexOf('/');
            base = (lastSlash >= 0 ? cleaned.substring(lastSlash + 1) : cleaned).trim();
        }
        base = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (base.isEmpty() || ".".equals(base) || "..".equals(base)
                || ".pdf".equalsIgnoreCase(base) || ".txt".equalsIgnoreCase(base)) {
            return fallback;
        }
        return base;
    }

    private static String extractExtension(String filename) {
        int idx = filename.lastIndexOf('.');
        if (idx < 0 || idx == filename.length() - 1) {
            return "";
        }
        return filename.substring(idx).toLowerCase(Locale.ROOT);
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

