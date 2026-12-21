package com.kfs.api;

import com.kfs.assistant.KnowledgeBaseRepository.KnowledgeChunkRow;
import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.assistant.KnowledgeBaseService.AssistantQueryResponse;
import com.kfs.client.PythonLlmClient;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/assistant")
public class AssistantController {

    public record AssistantQueryRequest(
            @NotBlank String question,
            String tenantId,
            String role,
            LocalDate asOfDate,
            Boolean includeHistory,
            Integer topK,
            List<PythonLlmClient.AssistantChatTurn> history
    ) {}

    public record IngestPolicyChunkRequest(
            @NotBlank String tenantId,
            List<String> roleAcl,
            LocalDate validFrom,
            LocalDate validTo,
            @NotBlank String sectionTitle,
            @NotBlank String content
    ) {}

    private final KnowledgeBaseService knowledgeBaseService;

    public AssistantController(KnowledgeBaseService knowledgeBaseService) {
        this.knowledgeBaseService = knowledgeBaseService;
    }

    @PostMapping("/query")
    public ResponseEntity<AssistantQueryResponse> query(@Valid @RequestBody AssistantQueryRequest req) {
        return ResponseEntity.ok(knowledgeBaseService.query(
                req.question(),
                req.tenantId(),
                req.role(),
                req.asOfDate(),
                req.includeHistory(),
                req.topK(),
                req.history()
        ));
    }

    @PostMapping("/chunks/policy")
    public ResponseEntity<Map<String, Object>> ingestPolicy(@Valid @RequestBody IngestPolicyChunkRequest req) {
        UUID id = knowledgeBaseService.ingestCompanyPolicy(
                req.tenantId(),
                req.roleAcl(),
                req.validFrom(),
                req.validTo(),
                req.sectionTitle(),
                req.content()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "chunkId", id,
                "tenantId", req.tenantId().trim(),
                "sourceKind", "COMPANY_POLICY"
        ));
    }

    @GetMapping("/chunks")
    public List<KnowledgeChunkRow> listChunks(
            @RequestParam(defaultValue = "GLOBAL") String tenantId,
            @RequestParam(required = false) LocalDate asOfDate,
            @RequestParam(defaultValue = "false") boolean includeHistory
    ) {
        return knowledgeBaseService.listVisibleChunks(tenantId, asOfDate, includeHistory);
    }
}

