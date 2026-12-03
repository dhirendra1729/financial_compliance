package com.kfs.client;

import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.RequestBody;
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

    @GetExchange("/v1/health")
    Map<String, String> health();

    @PostExchange("/v1/internal/ingest-regulation")
    IngestRegulationResponse ingestRegulation(@RequestBody IngestRegulationRequest request);
}
