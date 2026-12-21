package com.kfs.ruleset;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.kfs.engine.ast.RuleNode;
import com.kfs.security.KfsSecurityContext;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Service;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

/**
 * Tenant-partitioned Caffeine AST cache for zero-redeploy database-loaded rules.
 * Keyed strictly by (tenantId, asOfDate) so custom tenant rules never leak across tenants.
 * Invalidated instantly via PostgreSQL LISTEN/NOTIFY (PostgresRuleNotifyListener).
 */
@Service
public class RuleCacheService {

    public record CacheKey(String tenantId, LocalDate asOfDate) {}

    public record CompiledRuleEntry(
            RuleVersionRecord record,
            RuleNode applicabilityAst,
            RuleNode ruleAst
    ) {}

    private final RuleRepository ruleRepository;
    private final ObjectReader strictAstReader;
    private final Cache<CacheKey, List<CompiledRuleEntry>> activeRulesByTenantAndDate;

    public RuleCacheService(RuleRepository ruleRepository, ObjectMapper objectMapper) {
        this.ruleRepository = ruleRepository;
        this.strictAstReader = objectMapper.readerFor(RuleNode.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        this.activeRulesByTenantAndDate = Caffeine.newBuilder()
                .maximumSize(10_000)
                .expireAfterWrite(Duration.ofMinutes(5))
                .build();
    }

    public List<CompiledRuleEntry> getActiveRulesAsOf(LocalDate asOfDate) {
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        String tenantId = KfsSecurityContext.currentTenantIdOrDefault("GLOBAL");
        return activeRulesByTenantAndDate.get(new CacheKey(tenantId, effectiveDate), key ->
                ruleRepository.findActiveRulesAsOf(key.asOfDate()).stream()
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
        activeRulesByTenantAndDate.invalidateAll();
    }
}
