package com.kfs.ruleset;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.kfs.engine.ast.RuleNode;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Service;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

/**
 * Caffeine AST cache for zero-redeploy database-loaded rules.
 * Invalidated instantly via PostgreSQL LISTEN/NOTIFY (PostgresRuleNotifyListener).
 */
@Service
public class RuleCacheService {

    public record CompiledRuleEntry(
            RuleVersionRecord record,
            RuleNode applicabilityAst,
            RuleNode ruleAst
    ) {}

    private final RuleRepository ruleRepository;
    private final ObjectReader strictAstReader;
    private final Cache<LocalDate, List<CompiledRuleEntry>> activeRulesByDate;

    public RuleCacheService(RuleRepository ruleRepository, ObjectMapper objectMapper) {
        this.ruleRepository = ruleRepository;
        this.strictAstReader = objectMapper.readerFor(RuleNode.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        this.activeRulesByDate = Caffeine.newBuilder()
                .maximumSize(10_000)
                .expireAfterWrite(Duration.ofMinutes(5))
                .build();
    }

    public List<CompiledRuleEntry> getActiveRulesAsOf(LocalDate asOfDate) {
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        return activeRulesByDate.get(effectiveDate, d ->
                ruleRepository.findActiveRulesAsOf(d).stream()
                        .map(this::deserialize)
                        .toList()
        );
    }

    public CompiledRuleEntry deserialize(RuleVersionRecord rec) {
        RuleNode appNode = parseAst(rec.applicabilityAstJson());
        RuleNode ruleNode = parseAst(rec.ruleAstJson());
        return new CompiledRuleEntry(rec, appNode, ruleNode);
    }

    public RuleNode parseAst(String json) {
        return strictAstReader.readValue(json);
    }

    public void invalidateAll() {
        activeRulesByDate.invalidateAll();
    }
}
