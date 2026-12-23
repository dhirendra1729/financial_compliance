package com.kfs.assistant;

import com.kfs.assistant.KnowledgeBaseRepository.KnowledgeChunkRow;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AssistantChatTurn;
import com.kfs.client.PythonLlmClient.AssistantChunkInput;
import com.kfs.client.PythonLlmClient.AssistantCitationDto;
import com.kfs.client.PythonLlmClient.AssistantSynthesizeRequest;
import com.kfs.client.PythonLlmClient.AssistantSynthesizeResponse;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.ruleset.RuleVersionRecord;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.ObjectMapper;

/**
 * Shared bitemporal FORCE-RLS Employee Q&A orchestrator fusing pgvector HNSW (iterative_scan)
 * and GIN tsvector via RRF, with fail-closed deterministic post-generation citation checking.
 */
@Service
public class KnowledgeBaseService {

    public record AssistantQueryResponse(
            String question,
            String tenantId,
            String role,
            LocalDate asOfDate,
            boolean includeHistory,
            String answer,
            boolean grounded,
            String refusalReason,
            String modelUsed,
            List<AssistantCitationDto> citations,
            List<KnowledgeChunkRow> retrievedChunks
    ) {}

    private static final int MAX_KNOWN_RULE_IDS = 200;

    private final KnowledgeBaseRepository repository;
    private final TextEmbeddingProvider embedder;
    private final PythonLlmClient pythonLlmClient;
    private final AuditLedgerService auditLedgerService;
    private final ObjectMapper objectMapper;
    private final boolean useOllamaSynthesis;

    public KnowledgeBaseService(
            KnowledgeBaseRepository repository,
            EmbeddingProviderSelector embeddingProviderSelector,
            PythonLlmClient pythonLlmClient,
            AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            @Value("${kfs.assistant.use-ollama-synthesis:false}") boolean useOllamaSynthesis
    ) {
        this.repository = repository;
        this.embedder = embeddingProviderSelector.select();
        this.pythonLlmClient = pythonLlmClient;
        this.auditLedgerService = auditLedgerService;
        this.objectMapper = objectMapper;
        this.useOllamaSynthesis = useOllamaSynthesis;
    }

    public UUID syncRuleVersion(RuleVersionRecord rec) {
        if (rec == null) {
            return null;
        }
        String sectionTitle = rec.ruleId() + " v" + rec.versionNum() + " (" + rec.citationRef() + ")";
        String fullText = rec.title() + " — " + rec.citationRef() + ": " + rec.sourceText();
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("ruleVersionId", rec.ruleVersionId().toString());
        meta.put("versionNum", rec.versionNum());
        meta.put("citationRef", rec.citationRef());
        meta.put("jurisdiction", rec.jurisdiction());
        meta.put("issuer", rec.issuer());

        return repository.upsertRegulationChunk(
                rec.ruleVersionId(),
                rec.tenantId(),
                rec.ruleId(),
                rec.versionNum(),
                rec.status(),
                rec.validFrom(),
                rec.validTo(),
                sectionTitle,
                fullText,
                objectMapper.writeValueAsString(meta),
                embedder.toPgVectorLiteral(sectionTitle + " " + fullText)
        );
    }

    public UUID ingestCompanyPolicy(
            String tenantId,
            List<String> roleAcl,
            LocalDate validFrom,
            LocalDate validTo,
            String sectionTitle,
            String content
    ) {
        if (tenantId == null || tenantId.isBlank() || content == null || content.isBlank()) {
            throw new IllegalArgumentException("tenantId and content are required");
        }
        String cleanTenant = tenantId.trim();
        Map<String, Object> meta = Map.of("tenantId", cleanTenant);
        return repository.insertCompanyPolicyChunk(
                cleanTenant,
                roleAcl,
                validFrom != null ? validFrom : LocalDate.now(),
                validTo,
                sectionTitle,
                content,
                objectMapper.writeValueAsString(meta),
                embedder.toPgVectorLiteral((sectionTitle != null ? sectionTitle : "") + " " + content)
        );
    }

    public List<KnowledgeChunkRow> listVisibleChunks(String tenantId, LocalDate asOfDate, boolean includeHistory) {
        return repository.listVisibleChunks(tenantId, asOfDate, includeHistory);
    }

    public AssistantQueryResponse query(
            String question,
            String tenantId,
            String role,
            LocalDate asOfDate,
            Boolean includeHistoryFlag,
            Integer topK
    ) {
        return query(question, tenantId, role, asOfDate, includeHistoryFlag, topK, List.of());
    }

    public AssistantQueryResponse query(
            String question,
            String tenantId,
            String role,
            LocalDate asOfDate,
            Boolean includeHistoryFlag,
            Integer topK,
            List<AssistantChatTurn> history
    ) {
        if (question == null || question.isBlank()) {
            throw new IllegalArgumentException("question must not be blank");
        }
        String effectiveTenant = (tenantId == null || tenantId.isBlank()) ? "GLOBAL" : tenantId.trim();
        String effectiveRole = (role == null || role.isBlank()) ? "ALL" : role.trim();
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        boolean includeHistory = includeHistoryFlag != null
                ? includeHistoryFlag
                : effectiveDate.isBefore(LocalDate.now());
        int limit = topK != null && topK > 0 ? Math.min(topK, 15) : 6;

        List<AssistantChatTurn> safeHistory = history == null ? List.of() : history.stream()
                .filter(t -> t != null && t.role() != null && t.content() != null && !t.content().isBlank())
                .toList();

        // Include recent user turns in hybrid RRF search so conversational follow-ups retain statutory context.
        String retrievalQuery = buildRetrievalQuery(question, safeHistory);
        String qVec = embedder.toPgVectorLiteral(retrievalQuery);
        List<KnowledgeChunkRow> retrieved = repository.searchHybridRrf(
                effectiveTenant, effectiveRole, retrievalQuery, qVec, effectiveDate, includeHistory, limit);

        List<AssistantChunkInput> dtoChunks = retrieved.stream()
                .map(c -> new AssistantChunkInput(
                        c.chunkId().toString(),
                        c.sourceKind(),
                        c.tenantId(),
                        c.ruleId(),
                        c.ruleStatus(),
                        c.validFrom() != null ? c.validFrom().toString() : null,
                        c.validTo() != null ? c.validTo().toString() : null,
                        c.sectionTitle(),
                        c.content(),
                        c.rrfScore()
                ))
                .toList();

        List<String> knownRuleIds = repository.findActiveRuleIds(MAX_KNOWN_RULE_IDS);
        AssistantSynthesizeResponse synth = synthesizeWithOptionalSidecar(
                question, effectiveDate, dtoChunks, retrieved, safeHistory,
                knownRuleIds != null ? knownRuleIds : List.of());

        auditLedgerService.appendEvent(
                "QA:" + effectiveTenant,
                "EMPLOYEE_QA_QUERY",
                null,
                null,
                null,
                effectiveTenant,
                synth.grounded() ? "GROUNDED" : "REFUSED_UNGROUNDED",
                List.of(),
                Map.of(),
                null,
                Map.of(
                        "asOfDate", effectiveDate.toString(),
                        "includeHistory", includeHistory,
                        "retrievedCount", retrieved.size(),
                        "citedCount", synth.citedChunkIds() != null ? synth.citedChunkIds().size() : 0
                )
        );

        return new AssistantQueryResponse(
                question,
                effectiveTenant,
                effectiveRole,
                effectiveDate,
                includeHistory,
                synth.answer(),
                synth.grounded(),
                synth.refusalReason(),
                synth.modelUsed(),
                synth.citations() != null ? synth.citations() : List.of(),
                retrieved
        );
    }

    private static String buildRetrievalQuery(String currentQuestion, List<AssistantChatTurn> history) {
        if (history.isEmpty()) {
            return currentQuestion;
        }
        List<String> recentUserTurns = history.stream()
                .filter(t -> "user".equalsIgnoreCase(t.role()))
                .map(t -> t.content().trim())
                .filter(s -> !s.isBlank())
                .toList();
        if (recentUserTurns.isEmpty()) {
            return currentQuestion;
        }
        int start = Math.max(0, recentUserTurns.size() - 2);
        StringBuilder sb = new StringBuilder(currentQuestion.trim());
        for (int i = start; i < recentUserTurns.size(); i++) {
            sb.append(' ').append(recentUserTurns.get(i));
        }
        return sb.toString();
    }

    private AssistantSynthesizeResponse synthesizeWithOptionalSidecar(
            String question,
            LocalDate effectiveDate,
            List<AssistantChunkInput> dtoChunks,
            List<KnowledgeChunkRow> retrieved,
            List<AssistantChatTurn> history,
            List<String> knownRuleIds
    ) {
        try {
            return pythonLlmClient.synthesizeAssistantAnswer(new AssistantSynthesizeRequest(
                    question, effectiveDate.toString(), useOllamaSynthesis, dtoChunks, history, knownRuleIds));
        } catch (HttpStatusCodeException downstreamHttpError) {
            throw downstreamHttpError;
        } catch (ResourceAccessException offlineOrUnavailable) {
            return localDeterministicGroundedSynthesis(effectiveDate, retrieved);
        } catch (RestClientException offlineOrUnavailable) {
            return localDeterministicGroundedSynthesis(effectiveDate, retrieved);
        }
    }

    private AssistantSynthesizeResponse localDeterministicGroundedSynthesis(
            LocalDate effectiveDate,
            List<KnowledgeChunkRow> retrieved
    ) {
        if (retrieved.isEmpty()) {
            return new AssistantSynthesizeResponse(
                    "No applicable active or date-matched regulatory/policy clauses were found for this tenant, role, and effective date. Cannot answer without grounded citations.",
                    false,
                    "NO_APPLICABLE_GROUNDED_CHUNKS",
                    List.of(),
                    List.of(),
                    "deterministic-local-guard"
            );
        }

        List<KnowledgeChunkRow> top = retrieved.subList(0, Math.min(3, retrieved.size()));
        StringBuilder sb = new StringBuilder();
        sb.append("Verified compliance records as of ").append(effectiveDate).append(":\n");
        List<AssistantCitationDto> citations = new ArrayList<>();
        List<String> citedIds = new ArrayList<>();

        for (KnowledgeChunkRow row : top) {
            String cid = row.chunkId().toString();
            String label = row.ruleId() != null ? row.ruleId() : row.sectionTitle();
            String excerpt = row.content().replaceAll("\\s+", " ").trim();
            if (excerpt.length() > 240) {
                excerpt = excerpt.substring(0, 237) + "...";
            }
            sb.append("- ").append(label)
                    .append(" (").append(row.sourceKind()).append(", ").append(row.ruleStatus()).append("): ")
                    .append(excerpt)
                    .append(" [CIT:").append(cid).append("]\n");
            citedIds.add(cid);
            citations.add(new AssistantCitationDto(
                    cid,
                    row.ruleId(),
                    row.sectionTitle(),
                    row.ruleStatus(),
                    row.validFrom() != null ? row.validFrom().toString() : null,
                    excerpt
            ));
        }

        return new AssistantSynthesizeResponse(
                sb.toString().trim(),
                true,
                null,
                citations,
                citedIds,
                "deterministic-local-guard"
        );
    }
}

