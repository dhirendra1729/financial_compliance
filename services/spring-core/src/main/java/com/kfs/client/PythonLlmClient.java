package com.kfs.client;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import java.util.Map;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.annotation.HttpExchange;
import org.springframework.web.service.annotation.PostExchange;

@HttpExchange
public interface PythonLlmClient {

    record IngestRegulationRequest(
            String ruleId,
            String issuer,
            String jurisdiction,
            String domainPack,
            String title,
            String citationRef,
            String sourceType,
            String rawContent,
            String filePath
    ) {}

    record CompiledClauseDto(
            String clauseId,
            String citationRef,
            String sourceText,
            Map<String, Object> applicabilityAst,
            Map<String, Object> ruleAst,
            String astSha256,
            List<Map<String, Object>> deoGenFixtures,
            List<Map<String, String>> citationEdges
    ) {}

    record CompileMetricsDto(
            int totalClauses,
            double schemaValidRate,
            double boundaryFixturePassRate,
            double astRoundTripRate,
            double citationGroundednessRate,
            double humanEditDistanceRatio
    ) {}

    record IngestRegulationResponse(
            String status,
            String modelUsed,
            String parsedText,
            List<CompiledClauseDto> clauses,
            CompileMetricsDto metrics
    ) {}

    record AuditDocumentInputDto(
            String docKind,
            String sourceType,
            String rawContent,
            String filePath
    ) {}

    record AuditExtractRequest(
            String companyId,
            List<AuditDocumentInputDto> documents
    ) {}

    record AuditExtractResponse(
            String docSha256,
            List<String> ipiFlags,
            String parsedText,
            Map<String, Object> facts,
            Map<String, String> verifiedQuotes,
            List<String> unverifiedFields,
            List<String> missingFields,
            String modelUsed,
            Integer chunksProcessed,
            Boolean truncated
    ) {
        public AuditExtractResponse(
                String docSha256,
                List<String> ipiFlags,
                String parsedText,
                Map<String, Object> facts,
                Map<String, String> verifiedQuotes,
                List<String> unverifiedFields,
                List<String> missingFields,
                String modelUsed
        ) {
            this(docSha256, ipiFlags, parsedText, facts, verifiedQuotes, unverifiedFields, missingFields, modelUsed, null, null);
        }
    }

    record SolverRuleAstInput(
            String ruleId,
            int versionNum,
            String jurisdiction,
            Map<String, Object> applicabilityAst,
            Map<String, Object> ruleAst
    ) {}

    record SolverVerifyRequest(
            List<SolverRuleAstInput> rules,
            List<SolverRuleAstInput> baselineRules,
            boolean assumeApplicable
    ) {}

    record SolverVerifyResponse(
            String status,
            boolean satisfiable,
            List<String> conflictingRuleIds,
            Map<String, Object> witnessModel,
            Map<String, Object> regressionWitness,
            String detail,
            String solverCoverage,
            List<String> overApproximatedOps
    ) {
        public SolverVerifyResponse(
                String status,
                boolean satisfiable,
                List<String> conflictingRuleIds,
                Map<String, Object> witnessModel,
                Map<String, Object> regressionWitness,
                String detail
        ) {
            this(status, satisfiable, conflictingRuleIds, witnessModel, regressionWitness, detail, null, null);
        }
    }

    record SolverRemediateRequest(
            List<SolverRuleAstInput> rules,
            Map<String, Object> currentFacts,
            List<String> immutableFields
    ) {}

    record SolverRemediateResponse(
            String status,
            Map<String, Map<String, Object>> recommendedChanges,
            Map<String, Object> remediatedFacts,
            String detail,
            String solverCoverage,
            List<String> overApproximatedOps
    ) {
        public SolverRemediateResponse(
                String status,
                Map<String, Map<String, Object>> recommendedChanges,
                Map<String, Object> remediatedFacts,
                String detail
        ) {
            this(status, recommendedChanges, remediatedFacts, detail, null, null);
        }
    }

    record AssistantChunkInput(
            String chunkId,
            String sourceKind,
            String tenantId,
            String ruleId,
            String ruleStatus,
            String validFrom,
            String validTo,
            String sectionTitle,
            String content,
            double rrfScore
    ) {}

    record AssistantChatTurn(
            String role,
            String content
    ) {}

    record AssistantSynthesizeRequest(
            String question,
            String asOfDate,
            boolean useLlm,
            List<AssistantChunkInput> chunks,
            List<AssistantChatTurn> history,
            List<String> knownRuleIds
    ) {
        public AssistantSynthesizeRequest(
                String question,
                String asOfDate,
                boolean useLlm,
                List<AssistantChunkInput> chunks
        ) {
            this(question, asOfDate, useLlm, chunks, List.of(), List.of());
        }

        public AssistantSynthesizeRequest(
                String question,
                String asOfDate,
                boolean useLlm,
                List<AssistantChunkInput> chunks,
                List<AssistantChatTurn> history
        ) {
            this(question, asOfDate, useLlm, chunks, history, List.of());
        }
    }

    record AssistantCitationDto(
            String chunkId,
            String ruleId,
            String sectionTitle,
            String ruleStatus,
            String validFrom,
            String excerpt
    ) {}

    record AssistantSynthesizeResponse(
            String answer,
            boolean grounded,
            String refusalReason,
            List<AssistantCitationDto> citations,
            List<String> citedChunkIds,
            String modelUsed
    ) {}

    @GetExchange("/v1/health")
    Map<String, String> health();

    @PostExchange("/v1/internal/ingest-regulation")
    IngestRegulationResponse ingestRegulation(@RequestBody IngestRegulationRequest request);

    @PostExchange("/v1/internal/audit-extract")
    AuditExtractResponse extractDocumentFacts(@RequestBody AuditExtractRequest request);

    @PostExchange("/v1/internal/solver/verify")
    SolverVerifyResponse verifyRulesConsistency(@RequestBody SolverVerifyRequest request);

    record TestConnectionRequest(
            String providerDialect,
            String baseUrl,
            String modelId,
            String apiKey,
            boolean runFallbackChat
    ) {}

    record TestConnectionResponse(
            boolean ok,
            String status,
            String message,
            List<String> availableModels
    ) {}

    record DemoParseRequest(
            String plainRuleText,
            String plainScenarioText
    ) {}

    record DemoParseResponse(
            boolean supported,
            String unsupportedReason,
            String reasoningSummary,
            Map<String, Object> ruleAst,
            Map<String, Object> facts,
            String modelUsed
    ) {}

    record DocumentExtractUploadResponse(
            String documentId,
            String filename,
            String sourceType,
            String sha256,
            long byteSize,
            int pageCount,
            int charCount,
            boolean truncated,
            String extractionBackend,
            List<String> ipiFlags,
            String markdownText
    ) {}

    @PostExchange(url = "/internal/v1/documents/extract-upload", contentType = MediaType.MULTIPART_FORM_DATA_VALUE)
    DocumentExtractUploadResponse extractUploadedDocument(
            @RequestPart("file") Resource file,
            @RequestPart(value = "document_id", required = false) String documentId,
            @RequestPart(value = "max_chars", required = false) String maxChars
    );

    @PostExchange("/v1/internal/solver/remediate")
    SolverRemediateResponse remediateFacts(@RequestBody SolverRemediateRequest request);

    @PostExchange("/v1/internal/assistant/synthesize")
    AssistantSynthesizeResponse synthesizeAssistantAnswer(@RequestBody AssistantSynthesizeRequest request);

    @PostExchange("/v1/internal/llm/test-connection")
    TestConnectionResponse testConnection(@RequestBody TestConnectionRequest request);

    @PostExchange("/v1/internal/demo/parse")
    DemoParseResponse parseDemoRule(@RequestBody DemoParseRequest request);

    record AgentHistoryTurn(
            @JsonProperty("role") String role,
            @JsonProperty("content") String content
    ) {}

    record AgentAttachmentSummary(
            @JsonProperty("filename") String filename,
            @JsonProperty("kind") String kind,
            @JsonProperty("size_bytes") long sizeBytes,
            @JsonProperty("preview_text") String previewText
    ) {}

    record AgentToolSchema(
            @JsonProperty("name") String name,
            @JsonProperty("description") String description,
            @JsonProperty("category") String category,
            @JsonProperty("risk_level") String riskLevel,
            @JsonProperty("input_schema") Map<String, Object> inputSchema
    ) {}

    record AgentObservation(
            @JsonProperty("tool_name") String toolName,
            @JsonProperty("arguments") Map<String, Object> arguments,
            @JsonProperty("ok") boolean ok,
            @JsonProperty("result_summary") String resultSummary
    ) {}

    record AgentDeepLink(
            @JsonProperty("label") String label,
            @JsonProperty("route") String route,
            @JsonProperty("entity_id") String entityId
    ) {}

    record AgentStepRequest(
            @JsonProperty("user_message") String userMessage,
            @JsonProperty("mode") String mode,
            @JsonProperty("tenant_id") String tenantId,
            @JsonProperty("role") String role,
            @JsonProperty("history") List<AgentHistoryTurn> history,
            @JsonProperty("attachment") AgentAttachmentSummary attachment,
            @JsonProperty("tools") List<AgentToolSchema> tools,
            @JsonProperty("observations") List<AgentObservation> observations
    ) {}

    record AgentStepResponse(
            @JsonProperty("action") String action,
            @JsonProperty("tool_name") String toolName,
            @JsonProperty("arguments") Map<String, Object> arguments,
            @JsonProperty("reasoning") String reasoning,
            @JsonProperty("answer") String answer,
            @JsonProperty("suggested_follow_ups") List<String> suggestedFollowUps,
            @JsonProperty("deep_links") List<AgentDeepLink> deepLinks,
            @JsonProperty("model_used") String modelUsed
    ) {}

    @PostExchange("/v1/internal/agent/step")
    AgentStepResponse agentStep(@RequestBody AgentStepRequest request);
}
