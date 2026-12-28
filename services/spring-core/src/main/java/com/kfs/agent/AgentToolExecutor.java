package com.kfs.agent;

import com.kfs.agent.AgentAttachmentStore.StoredAttachment;
import com.kfs.agent.AgentDtos.DeepLink;
import com.kfs.agent.AgentDtos.ToolExecutionResult;
import com.kfs.agent.AgentDtos.ToolSpec;
import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.audit.DocumentAuditRecord;
import com.kfs.audit.DocumentAuditService;
import com.kfs.audit.DocumentAuditService.DocumentAuditResult;
import com.kfs.cases.ExceptionCaseRecord;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.ExceptionCaseService.CaseDetail;
import com.kfs.cases.ExceptionCaseService.UpdateCaseCommand;
import com.kfs.cases.NonWaivableRuleException;
import com.kfs.cases.ResourceNotFoundException;
import com.kfs.cases.WaiverRequestRecord;
import com.kfs.cases.WaiverService;
import com.kfs.cases.WaiverService.RequestWaiverCommand;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AuditDocumentInputDto;
import com.kfs.client.PythonLlmClient.DocumentExtractUploadResponse;
import com.kfs.decisions.DecisionGateService;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateRequest;
import com.kfs.decisions.DecisionGateService.DecisionEvaluateResponse;
import com.kfs.decisions.IdempotencyConflictException;
import com.kfs.demo.DemoSandboxService;
import com.kfs.demo.DemoSandboxService.DemoEvaluationRequest;
import com.kfs.demo.DemoSandboxService.DemoEvaluationResponse;
import com.kfs.demo.DemoSandboxService.DemoInputMode;
import com.kfs.diff.ChangeDiffRepository.ChangeDiffRunRow;
import com.kfs.diff.ChangeDiffService;
import com.kfs.jobs.AsyncJobService;
import com.kfs.jobs.AsyncJobService.AsyncJobRecord;
import com.kfs.packs.JurisdictionPackRegistryService;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.PackCatalogService;
import com.kfs.packs.PackCatalogService.CatalogPackTemplate;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerRepository.ChainSummaryRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.AuditLedgerService.ChainVerificationResult;
import com.kfs.privacy.TesseraClient;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.IngestCommand;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.KfsPrincipal;
import com.kfs.security.KfsSecurityContext;
import com.kfs.webhooks.WebhookService;
import com.kfs.webhooks.WebhookService.DeliveryDto;
import com.kfs.webhooks.WebhookService.SubscriptionDto;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Defense-in-depth executor for the 23 canonical Compliance Agent & MCP tools.
 * Re-validates authenticated principal, RBAC role membership, allowlists, and domain invariants
 * before invoking real Spring Core services. Never bypasses FORCE RLS, 4-eyes, or IPI hard stops.
 */
@Service
public class AgentToolExecutor {

    public static final int MAX_SUMMARY_CHARS = 3000;
    private static final Logger log = LoggerFactory.getLogger(AgentToolExecutor.class);

    private final AgentToolRegistry registry;
    private final ObjectMapper objectMapper;
    private final JdbcTemplate jdbcTemplate;
    private final PythonLlmClient pythonLlmClient;
    private final TesseraClient tesseraClient;
    private final RuleLifecycleService ruleLifecycleService;
    private final RulePackLoaderService rulePackLoaderService;
    private final DecisionGateService decisionGateService;
    private final DocumentAuditService documentAuditService;
    private final ExceptionCaseService exceptionCaseService;
    private final WaiverService waiverService;
    private final KnowledgeBaseService knowledgeBaseService;
    private final AuditLedgerService auditLedgerService;
    private final AuditLedgerRepository auditLedgerRepository;
    private final JurisdictionPackRegistryService jurisdictionPackService;
    private final PackCatalogService packCatalogService;
    private final WebhookService webhookService;
    private final AsyncJobService asyncJobService;
    private final ChangeDiffService changeDiffService;
    private final DemoSandboxService demoSandboxService;

    @Autowired
    public AgentToolExecutor(
            AgentToolRegistry registry,
            ObjectMapper objectMapper,
            ObjectProvider<JdbcTemplate> jdbcTemplateProvider,
            PythonLlmClient pythonLlmClient,
            ObjectProvider<TesseraClient> tesseraClientProvider,
            RuleLifecycleService ruleLifecycleService,
            RulePackLoaderService rulePackLoaderService,
            DecisionGateService decisionGateService,
            DocumentAuditService documentAuditService,
            ExceptionCaseService exceptionCaseService,
            WaiverService waiverService,
            KnowledgeBaseService knowledgeBaseService,
            AuditLedgerService auditLedgerService,
            AuditLedgerRepository auditLedgerRepository,
            JurisdictionPackRegistryService jurisdictionPackService,
            ObjectProvider<PackCatalogService> packCatalogServiceProvider,
            WebhookService webhookService,
            AsyncJobService asyncJobService,
            ChangeDiffService changeDiffService,
            DemoSandboxService demoSandboxService
    ) {
        this(
                registry,
                objectMapper,
                jdbcTemplateProvider != null ? jdbcTemplateProvider.getIfAvailable() : null,
                pythonLlmClient,
                tesseraClientProvider != null ? tesseraClientProvider.getIfAvailable() : null,
                ruleLifecycleService,
                rulePackLoaderService,
                decisionGateService,
                documentAuditService,
                exceptionCaseService,
                waiverService,
                knowledgeBaseService,
                auditLedgerService,
                auditLedgerRepository,
                jurisdictionPackService,
                packCatalogServiceProvider != null ? packCatalogServiceProvider.getIfAvailable() : null,
                webhookService,
                asyncJobService,
                changeDiffService,
                demoSandboxService
        );
    }

    public AgentToolExecutor(
            AgentToolRegistry registry,
            ObjectMapper objectMapper,
            JdbcTemplate jdbcTemplate,
            PythonLlmClient pythonLlmClient,
            TesseraClient tesseraClient,
            RuleLifecycleService ruleLifecycleService,
            RulePackLoaderService rulePackLoaderService,
            DecisionGateService decisionGateService,
            DocumentAuditService documentAuditService,
            ExceptionCaseService exceptionCaseService,
            WaiverService waiverService,
            KnowledgeBaseService knowledgeBaseService,
            AuditLedgerService auditLedgerService,
            AuditLedgerRepository auditLedgerRepository,
            JurisdictionPackRegistryService jurisdictionPackService,
            PackCatalogService packCatalogService,
            WebhookService webhookService,
            AsyncJobService asyncJobService,
            ChangeDiffService changeDiffService,
            DemoSandboxService demoSandboxService
    ) {
        this.registry = registry;
        this.objectMapper = objectMapper;
        this.jdbcTemplate = jdbcTemplate;
        this.pythonLlmClient = pythonLlmClient;
        this.tesseraClient = tesseraClient;
        this.ruleLifecycleService = ruleLifecycleService;
        this.rulePackLoaderService = rulePackLoaderService;
        this.decisionGateService = decisionGateService;
        this.documentAuditService = documentAuditService;
        this.exceptionCaseService = exceptionCaseService;
        this.waiverService = waiverService;
        this.knowledgeBaseService = knowledgeBaseService;
        this.auditLedgerService = auditLedgerService;
        this.auditLedgerRepository = auditLedgerRepository;
        this.jurisdictionPackService = jurisdictionPackService;
        this.packCatalogService = packCatalogService;
        this.webhookService = webhookService;
        this.asyncJobService = asyncJobService;
        this.changeDiffService = changeDiffService;
        this.demoSandboxService = demoSandboxService;
    }

    public ToolExecutionResult execute(
            KfsPrincipal caller,
            String toolName,
            Map<String, Object> rawArgs,
            StoredAttachment attachment
    ) {
        Optional<ToolSpec> specOpt = registry.findTool(toolName);
        if (specOpt.isEmpty()) {
            return ToolExecutionResult.failure("UNKNOWN_TOOL", "Unknown tool: " + toolName, List.of());
        }
        ToolSpec spec = specOpt.get();

        // Mandatory defense-in-depth principal + RBAC check before any service invocation
        KfsPrincipal principal = resolveAndVerifyPrincipal(caller);
        if (principal == null) {
            return ToolExecutionResult.failure("UNAUTHORIZED", "Authenticated principal is required", List.of());
        }
        if (!spec.isAllowedFor(principal.roles())) {
            return ToolExecutionResult.failure(
                    "FORBIDDEN",
                    "Role '" + principal.primaryRole() + "' is not authorized to invoke tool '" + spec.name() + "'",
                    List.of()
            );
        }

        Map<String, Object> args = rawArgs != null ? rawArgs : Map.of();
        List<DeepLink> defaultLinks = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), null));

        try {
            return switch (spec.name()) {
                // 15 READ_ONLY tools
                case "get_system_health" -> execGetSystemHealth(defaultLinks);
                case "list_active_rules" -> execListActiveRules(args, defaultLinks);
                case "list_review_queue" -> execListReviewQueue(defaultLinks);
                case "list_jurisdiction_packs" -> execListJurisdictionPacks(args, defaultLinks);
                case "list_catalog_packs" -> execListCatalogPacks(defaultLinks);
                case "query_policy_qa" -> execQueryPolicyQa(principal, args, defaultLinks);
                case "list_exception_cases" -> execListExceptionCases(args, defaultLinks);
                case "get_case_detail" -> execGetCaseDetail(args, spec);
                case "lookup_decision_receipt" -> execLookupDecisionReceipt(args, defaultLinks);
                case "list_recent_document_audits" -> execListRecentDocumentAudits(args, defaultLinks);
                case "list_rule_diffs" -> execListRuleDiffs(args, defaultLinks);
                case "verify_audit_chain" -> execVerifyAuditChain(args, spec);
                case "list_webhooks_and_dlq" -> execListWebhooksAndDlq(args, defaultLinks);
                case "list_async_jobs" -> execListAsyncJobs(args, defaultLinks);
                case "evaluate_demo_rule" -> execEvaluateDemoRule(args, defaultLinks);

                // 8 Mutating tools
                case "evaluate_decision_gate" -> execEvaluateDecisionGate(args, spec);
                case "audit_attached_document" -> execAuditAttachedDocument(args, attachment, spec);
                case "draft_and_compile_rule" -> execDraftAndCompileRule(args, spec);
                case "load_builtin_rule_pack" -> execLoadBuiltinRulePack(principal, args, defaultLinks);
                case "triage_exception_case" -> execTriageExceptionCase(args, spec);
                case "request_case_waiver" -> execRequestCaseWaiver(args, spec);
                case "replay_webhook_dlq" -> execReplayWebhookDlq(args, defaultLinks);
                case "enqueue_async_job" -> execEnqueueAsyncJob(principal, args, spec);
                default -> ToolExecutionResult.failure("UNKNOWN_TOOL", "Unsupported tool: " + spec.name(), List.of());
            };
        } catch (NonWaivableRuleException ex) {
            return ToolExecutionResult.failure("NON_WAIVABLE_RULE", safeMessage(ex, "Rule is non-waivable"), defaultLinks);
        } catch (MakerCheckerViolationException ex) {
            return ToolExecutionResult.failure("MAKER_CHECKER_VIOLATION", safeMessage(ex, "4-eyes segregation violation"), defaultLinks);
        } catch (IdempotencyConflictException ex) {
            return ToolExecutionResult.failure("IDEMPOTENCY_CONFLICT", safeMessage(ex, "Idempotency key conflict"), defaultLinks);
        } catch (ResourceNotFoundException ex) {
            return ToolExecutionResult.failure("NOT_FOUND", safeMessage(ex, "Requested resource not found"), defaultLinks);
        } catch (AccessDeniedException ex) {
            return ToolExecutionResult.failure("FORBIDDEN", safeMessage(ex, "Insufficient permissions"), defaultLinks);
        } catch (IllegalArgumentException ex) {
            return ToolExecutionResult.failure("BAD_REQUEST", safeMessage(ex, "Invalid tool arguments"), defaultLinks);
        } catch (IllegalStateException ex) {
            return ToolExecutionResult.failure("CONFLICT", safeMessage(ex, "Operation conflicts with current state"), defaultLinks);
        } catch (Exception ex) {
            log.warn("Tool '{}' execution failed: {}", spec.name(), ex.getMessage());
            return ToolExecutionResult.failure(
                    "TOOL_EXECUTION_ERROR",
                    "Tool '" + spec.name() + "' failed to complete safely",
                    defaultLinks
            );
        }
    }

    private KfsPrincipal resolveAndVerifyPrincipal(KfsPrincipal caller) {
        if (KfsSecurityContext.isAuthenticatedHttpUser()) {
            KfsPrincipal ctxPrincipal = KfsSecurityContext.requirePrincipal();
            if (caller != null) {
                if (!ctxPrincipal.tenantId().equals(caller.tenantId())
                        || !ctxPrincipal.subject().equals(caller.subject())) {
                    throw new AccessDeniedException("Principal mismatch with active security context");
                }
            }
            return ctxPrincipal;
        }
        return caller != null ? caller : KfsSecurityContext.currentPrincipal().orElse(null);
    }

    // ---- READ_ONLY tool implementations ----

    private ToolExecutionResult execGetSystemHealth(List<DeepLink> links) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("service", "spring-core");

        boolean dbOk = false;
        if (jdbcTemplate != null) {
            try {
                Integer one = jdbcTemplate.queryForObject("SELECT 1", Integer.class);
                dbOk = Integer.valueOf(1).equals(one);
                body.put("postgres", dbOk ? "ok" : "error");
            } catch (Exception ex) {
                body.put("postgres", "error");
            }
        } else {
            body.put("postgres", "unknown");
        }

        boolean pythonOk = false;
        try {
            Map<String, String> py = pythonLlmClient.health();
            pythonOk = py != null && "ok".equals(py.get("status"));
            body.put("pythonLlm", pythonOk ? "ok" : "degraded");
        } catch (Exception ex) {
            body.put("pythonLlm", "error");
        }

        if (tesseraClient != null) {
            try {
                Map<String, Object> th = tesseraClient.health();
                body.put("tessera", th != null ? th.getOrDefault("status", "unknown") : "unknown");
            } catch (Exception ex) {
                body.put("tessera", "degraded");
            }
        }

        body.put("status", (dbOk && pythonOk) ? "ok" : "degraded");
        return success(body, links);
    }

    private ToolExecutionResult execListActiveRules(Map<String, Object> args, List<DeepLink> links) {
        LocalDate asOfDate = optionalLocalDate(args, "asOfDate");
        List<RuleVersionRecord> rules = ruleLifecycleService.getActiveRulesAsOf(asOfDate);
        List<Map<String, Object>> compact = rules.stream().limit(40).map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("ruleVersionId", r.ruleVersionId());
            m.put("ruleId", r.ruleId());
            m.put("versionNum", r.versionNum());
            m.put("jurisdiction", r.jurisdiction());
            m.put("title", r.title());
            m.put("status", r.status());
            m.put("validFrom", r.validFrom());
            m.put("citationRef", r.citationRef());
            return m;
        }).toList();
        return success(Map.of("count", rules.size(), "rules", compact), links);
    }

    private ToolExecutionResult execListReviewQueue(List<DeepLink> links) {
        List<RuleVersionRecord> queue = ruleLifecycleService.getReviewQueue();
        List<Map<String, Object>> compact = queue.stream().limit(40).map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("ruleVersionId", r.ruleVersionId());
            m.put("ruleId", r.ruleId());
            m.put("versionNum", r.versionNum());
            m.put("status", r.status());
            m.put("title", r.title());
            m.put("createdBy", r.createdBy());
            return m;
        }).toList();
        return success(Map.of("count", queue.size(), "queue", compact), links);
    }

    private ToolExecutionResult execListJurisdictionPacks(Map<String, Object> args, List<DeepLink> links) {
        int limit = boundedInt(args, "limit", 25, 1, 100);
        List<JurisdictionPackRecord> packs = jurisdictionPackService.listVisiblePacks(limit, 0);
        List<Map<String, Object>> compact = packs.stream().map(p -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("packRowId", p.packRowId());
            m.put("packId", p.packId());
            m.put("packVersion", p.packVersion());
            m.put("countryCode", p.countryCode());
            m.put("subdivisionCode", p.subdivisionCode());
            m.put("regulatorCode", p.regulatorCode());
            m.put("packStatus", p.packStatus());
            m.put("rulesCount", p.rulesCount());
            return m;
        }).toList();
        return success(Map.of("count", packs.size(), "packs", compact), links);
    }

    private ToolExecutionResult execListCatalogPacks(List<DeepLink> links) {
        if (packCatalogService == null) {
            return ToolExecutionResult.failure("NOT_CONFIGURED", "Pack catalog service is unavailable", links);
        }
        List<CatalogPackTemplate> templates = packCatalogService.listCatalogTemplates();
        List<Map<String, Object>> compact = templates.stream().map(t -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("packId", t.packId());
            m.put("packVersion", t.packVersion());
            m.put("countryCode", t.countryCode());
            m.put("subdivisionCode", t.subdivisionCode());
            m.put("regulatorCode", t.regulatorCode());
            m.put("rulesCount", t.rulesCount());
            m.put("fixturesCount", t.fixturesCount());
            m.put("legalReviewStatus", t.legalReviewStatus());
            return m;
        }).toList();
        return success(Map.of("count", templates.size(), "catalog", compact), links);
    }

    private ToolExecutionResult execQueryPolicyQa(
            KfsPrincipal principal,
            Map<String, Object> args,
            List<DeepLink> links
    ) {
        String question = requireString(args, "question");
        LocalDate asOfDate = optionalLocalDate(args, "asOfDate");
        Boolean includeHistory = optionalBoolean(args, "includeHistory");
        Integer topK = args.containsKey("topK") ? boundedInt(args, "topK", 6, 1, 15) : null;
        KnowledgeBaseService.AssistantQueryResponse res = knowledgeBaseService.query(
                question,
                principal.tenantId(),
                principal.primaryRole(),
                asOfDate,
                includeHistory,
                topK,
                List.of()
        );
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("answer", res.answer());
        out.put("grounded", res.grounded());
        out.put("refusalReason", res.refusalReason());
        out.put("modelUsed", res.modelUsed());
        out.put("citations", res.citations());
        return success(out, links);
    }

    private ToolExecutionResult execListExceptionCases(Map<String, Object> args, List<DeepLink> links) {
        String status = optionalString(args, "status");
        String severity = optionalString(args, "severity");
        String ruleId = optionalString(args, "ruleId");
        boolean slaBreached = Boolean.TRUE.equals(optionalBoolean(args, "slaBreached"));
        int limit = boundedInt(args, "limit", 20, 1, 50);
        List<ExceptionCaseRecord> cases = exceptionCaseService.listCases(status, severity, ruleId, slaBreached, limit, 0);
        List<Map<String, Object>> compact = cases.stream().map(c -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("caseId", c.caseId());
            m.put("ruleId", c.ruleId());
            m.put("companyId", c.companyId());
            m.put("verdictOutcome", c.verdictOutcome());
            m.put("severity", c.severity());
            m.put("waivable", c.waivable());
            m.put("status", c.status());
            m.put("slaDueAt", c.slaDueAt());
            m.put("occurrenceCount", c.occurrenceCount());
            return m;
        }).toList();
        return success(Map.of("count", cases.size(), "cases", compact), links);
    }

    private ToolExecutionResult execGetCaseDetail(Map<String, Object> args, ToolSpec spec) {
        UUID caseId = requireUuid(args, "caseId");
        CaseDetail detail = exceptionCaseService.getCaseDetail(caseId);
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), caseId.toString()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("exceptionCase", detail.exceptionCase());
        out.put("activityCount", detail.activity().size());
        out.put("recentActivity", detail.activity().stream().limit(10).toList());
        out.put("waivers", detail.waivers());
        return success(out, links);
    }

    private ToolExecutionResult execLookupDecisionReceipt(Map<String, Object> args, List<DeepLink> links) {
        String key = requireString(args, "idempotencyKey");
        Optional<DecisionEvaluateResponse> found = decisionGateService.findStoredDecision(key);
        if (found.isEmpty()) {
            return ToolExecutionResult.failure("NOT_FOUND", "No stored decision found for idempotencyKey: " + key, links);
        }
        DecisionEvaluateResponse r = found.get();
        List<DeepLink> outLinks = List.of(new DeepLink("Decision Gate", "gate", r.decisionId().toString()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("decisionId", r.decisionId());
        out.put("idempotencyKey", r.idempotencyKey());
        out.put("overallVerdict", r.overallVerdict());
        out.put("asOfDate", r.asOfDate());
        out.put("rulesEvaluated", r.rulesEvaluated());
        out.put("chainId", r.chainId());
        out.put("waivedRuleIds", r.waivedRuleIds());
        out.put("openedCaseIds", r.openedCaseIds());
        return success(out, outLinks);
    }

    private ToolExecutionResult execListRecentDocumentAudits(Map<String, Object> args, List<DeepLink> links) {
        int limit = boundedInt(args, "limit", 20, 1, 50);
        List<DocumentAuditRecord> audits = documentAuditService.listRecentAudits();
        List<Map<String, Object>> compact = audits.stream().limit(limit).map(a -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("auditRunId", a.auditRunId());
            m.put("companyId", a.companyId());
            m.put("companyType", a.companyType());
            m.put("targetState", a.targetState());
            m.put("overallVerdict", a.overallVerdict());
            m.put("asOfDate", a.asOfDate());
            m.put("ipiFlagsJson", a.ipiFlagsJson());
            return m;
        }).toList();
        return success(Map.of("count", audits.size(), "audits", compact), links);
    }

    private ToolExecutionResult execListRuleDiffs(Map<String, Object> args, List<DeepLink> links) {
        int limit = boundedInt(args, "limit", 20, 1, 50);
        List<ChangeDiffRunRow> diffs = changeDiffService.listRecentDiffs();
        List<ChangeDiffRunRow> bounded = diffs.stream().limit(limit).toList();
        return success(Map.of("count", diffs.size(), "diffs", bounded), links);
    }

    private ToolExecutionResult execVerifyAuditChain(Map<String, Object> args, ToolSpec spec) {
        String chainId = optionalString(args, "chainId");
        if (chainId == null) {
            List<ChainSummaryRow> summaries = auditLedgerRepository.listChainSummaries();
            List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), null));
            return success(Map.of("count", summaries.size(), "chains", summaries.stream().limit(25).toList()), links);
        }
        ChainVerificationResult res = auditLedgerService.verifyChain(chainId);
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), chainId));
        return success(res, links);
    }

    private ToolExecutionResult execListWebhooksAndDlq(Map<String, Object> args, List<DeepLink> links) {
        int limit = boundedInt(args, "limit", 25, 1, 50);
        List<SubscriptionDto> subs = webhookService.listSubscriptions(false, limit, 0);
        List<DeliveryDto> dlq = webhookService.listDeliveries("DEAD_LETTERED", null, limit, 0);
        return success(Map.of(
                "subscriptionCount", subs.size(),
                "subscriptions", subs,
                "dlqCount", dlq.size(),
                "dlq", dlq
        ), links);
    }

    private ToolExecutionResult execListAsyncJobs(Map<String, Object> args, List<DeepLink> links) {
        int limit = boundedInt(args, "limit", 25, 1, 50);
        List<AsyncJobRecord> jobs = asyncJobService.listRecentJobs(limit);
        return success(Map.of("count", jobs.size(), "jobs", jobs), links);
    }

    @SuppressWarnings("unchecked")
    private ToolExecutionResult execEvaluateDemoRule(Map<String, Object> args, List<DeepLink> links) {
        String rawMode = optionalString(args, "inputMode");
        DemoInputMode mode;
        if (rawMode != null) {
            mode = DemoInputMode.valueOf(rawMode.toUpperCase(Locale.ROOT));
        } else if (args.get("ruleAst") instanceof Map<?, ?>) {
            mode = DemoInputMode.STRUCTURED;
        } else {
            mode = DemoInputMode.PLAIN_ENGLISH;
        }
        Map<String, Object> ruleAst = args.get("ruleAst") instanceof Map<?, ?> m
                ? (Map<String, Object>) m : null;
        Map<String, Object> facts = args.get("facts") instanceof Map<?, ?> m
                ? (Map<String, Object>) m : null;
        DemoEvaluationResponse res = demoSandboxService.evaluate(new DemoEvaluationRequest(
                mode,
                optionalString(args, "plainRuleText"),
                optionalString(args, "plainScenarioText"),
                ruleAst,
                facts,
                optionalString(args, "companyType")
        ));
        return success(res, links);
    }

    // ---- Mutating tool implementations ----

    @SuppressWarnings("unchecked")
    private ToolExecutionResult execEvaluateDecisionGate(Map<String, Object> args, ToolSpec spec) {
        String idempotencyKey = requireString(args, "idempotencyKey");
        String companyType = requireString(args, "companyType");
        Map<String, Object> facts = args.get("facts") instanceof Map<?, ?> m
                ? (Map<String, Object>) m
                : Map.of();
        String targetState = optionalString(args, "targetState");
        String companyId = optionalString(args, "companyId");
        LocalDate asOfDate = optionalLocalDate(args, "asOfDate");

        DecisionEvaluateRequest req = new DecisionEvaluateRequest(
                companyId != null ? companyId : "AGENT_ENTITY",
                companyType,
                targetState != null ? List.of(targetState) : List.of(),
                targetState,
                asOfDate,
                null,
                targetState,
                null,
                null,
                null,
                null,
                true,
                null,
                null,
                facts
        );
        DecisionEvaluateResponse res = decisionGateService.evaluate(idempotencyKey, req);
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), res.decisionId().toString()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("decisionId", res.decisionId());
        out.put("idempotencyKey", res.idempotencyKey());
        out.put("overallVerdict", res.overallVerdict());
        out.put("replayed", res.replayed());
        out.put("rulesEvaluated", res.rulesEvaluated());
        out.put("waivedRuleIds", res.waivedRuleIds());
        out.put("openedCaseIds", res.openedCaseIds());
        return success(out, links);
    }

    private ToolExecutionResult execAuditAttachedDocument(
            Map<String, Object> args,
            StoredAttachment attachment,
            ToolSpec spec
    ) {
        String companyId = requireString(args, "companyId");
        String companyType = requireString(args, "companyType");
        String targetState = requireString(args, "targetState");
        LocalDate asOfDate = optionalLocalDate(args, "asOfDate");
        String docKind = optionalString(args, "docKind");
        if (docKind == null) {
            docKind = "KFS";
        }

        List<AuditDocumentInputDto> inputs = new ArrayList<>();
        Set<String> preExtractedIpiFlags = new LinkedHashSet<>();
        String primarySha = null;

        if (attachment != null) {
            String safeFilename = attachment.filename();
            byte[] content = attachment.bytes();
            Resource namedResource = new ByteArrayResource(content) {
                @Override
                public String getFilename() {
                    return safeFilename;
                }
            };
            DocumentExtractUploadResponse extracted = pythonLlmClient.extractUploadedDocument(
                    namedResource, "agent-" + UUID.randomUUID(), null);
            if (extracted == null) {
                throw new IllegalStateException("Document extraction returned empty response");
            }
            inputs.add(new AuditDocumentInputDto(docKind, "text", extracted.markdownText(), null));
            if (extracted.ipiFlags() != null) {
                preExtractedIpiFlags.addAll(extracted.ipiFlags());
            }
            primarySha = extracted.sha256();
        } else {
            String rawText = requireString(args, "rawText");
            inputs.add(new AuditDocumentInputDto(docKind, "text", rawText, null));
        }

        DocumentAuditResult res = documentAuditService.auditDocuments(
                companyId,
                companyType,
                List.of(targetState),
                targetState,
                asOfDate != null ? asOfDate : LocalDate.now(),
                inputs,
                List.copyOf(preExtractedIpiFlags),
                primarySha
        );
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), res.auditRunId().toString()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("auditRunId", res.auditRunId());
        out.put("overallVerdict", res.overallVerdict());
        out.put("docSha256", res.docSha256());
        out.put("ipiFlags", res.ipiFlags());
        out.put("unverifiedFields", res.unverifiedFields());
        out.put("missingFields", res.missingFields());
        out.put("rulesEvaluated", res.ruleResults().size());
        return success(out, links);
    }

    private ToolExecutionResult execDraftAndCompileRule(Map<String, Object> args, ToolSpec spec) {
        String ruleId = requireString(args, "ruleId");
        String issuer = requireString(args, "issuer");
        String jurisdiction = requireString(args, "jurisdiction");
        String title = requireString(args, "title");
        String rawContent = requireString(args, "rawContent");
        String domainPack = optionalString(args, "domainPack");
        String citationRef = optionalString(args, "citationRef");
        LocalDate validFrom = optionalLocalDate(args, "validFrom");

        IngestCommand cmd = new IngestCommand(
                ruleId,
                issuer,
                jurisdiction,
                domainPack != null ? domainPack : "general",
                title,
                citationRef != null ? citationRef : title,
                validFrom != null ? validFrom : LocalDate.now(),
                null,
                "ORIGINAL",
                null,
                "text",
                rawContent,
                null
        );
        List<RuleVersionRecord> created = ruleLifecycleService.ingestRegulation(cmd);
        String entityId = created.isEmpty() ? ruleId : created.getFirst().ruleVersionId().toString();
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), entityId));
        List<Map<String, Object>> compact = created.stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("ruleVersionId", r.ruleVersionId());
            m.put("ruleId", r.ruleId());
            m.put("versionNum", r.versionNum());
            m.put("status", r.status());
            return m;
        }).toList();
        return success(Map.of("count", created.size(), "drafts", compact), links);
    }

    private ToolExecutionResult execLoadBuiltinRulePack(
            KfsPrincipal principal,
            Map<String, Object> args,
            List<DeepLink> links
    ) throws Exception {
        String rawPath = requireString(args, "yamlPath");
        String normalized = rawPath.replace('\\', '/').trim();
        if (normalized.indexOf('\0') >= 0
                || normalized.startsWith("/")
                || normalized.contains("..")
                || !AgentToolRegistry.ALLOWED_BUILTIN_PACKS.contains(normalized)) {
            return ToolExecutionResult.failure(
                    "PATH_NOT_ALLOWED",
                    "Rule pack path must match the strict allowlist: " + AgentToolRegistry.ALLOWED_BUILTIN_PACKS,
                    links
            );
        }
        boolean activateWithApproval = Boolean.TRUE.equals(optionalBoolean(args, "activateWithApproval"));
        String reviewNotes = optionalString(args, "reviewNotes");
        List<RuleVersionRecord> loaded = rulePackLoaderService.loadPack(
                Path.of(normalized),
                activateWithApproval,
                principal.subject(),
                reviewNotes
        );
        return success(Map.of(
                "yamlPath", normalized,
                "loadedCount", loaded.size(),
                "ruleIds", loaded.stream().map(RuleVersionRecord::ruleId).toList()
        ), links);
    }

    @SuppressWarnings("unchecked")
    private ToolExecutionResult execTriageExceptionCase(Map<String, Object> args, ToolSpec spec) {
        UUID caseId = requireUuid(args, "caseId");
        List<String> ticketRefs = args.get("externalTicketRefs") instanceof List<?> rawList
                ? rawList.stream().filter(java.util.Objects::nonNull).map(Object::toString).toList()
                : null;
        ExceptionCaseRecord updated = exceptionCaseService.updateCase(
                caseId,
                new UpdateCaseCommand(
                        optionalString(args, "assigneeSubject"),
                        optionalString(args, "status"),
                        ticketRefs,
                        optionalString(args, "notes")
                )
        );
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), caseId.toString()));
        return success(Map.of(
                "caseId", updated.caseId(),
                "status", updated.status(),
                "assigneeSubject", updated.assigneeSubject() != null ? updated.assigneeSubject() : "",
                "ruleId", updated.ruleId()
        ), links);
    }

    private ToolExecutionResult execRequestCaseWaiver(Map<String, Object> args, ToolSpec spec) {
        UUID caseId = requireUuid(args, "caseId");
        String justification = requireString(args, "justification");
        String compensatingControl = requireString(args, "compensatingControl");
        String expiresAtRaw = requireString(args, "expiresAt");
        Instant expiresAt = Instant.parse(expiresAtRaw);
        WaiverRequestRecord created = waiverService.requestWaiver(new RequestWaiverCommand(
                caseId,
                optionalString(args, "scopeKey"),
                justification,
                compensatingControl,
                expiresAt
        ));
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), caseId.toString()));
        return success(Map.of(
                "waiverId", created.waiverId(),
                "caseId", created.caseId(),
                "status", created.status(),
                "expiresAt", created.expiresAt()
        ), links);
    }

    private ToolExecutionResult execReplayWebhookDlq(Map<String, Object> args, List<DeepLink> links) {
        UUID deliveryId = requireUuid(args, "deliveryId");
        DeliveryDto replayed = webhookService.replayDeadLetter(deliveryId);
        return success(replayed, links);
    }

    @SuppressWarnings("unchecked")
    private ToolExecutionResult execEnqueueAsyncJob(
            KfsPrincipal principal,
            Map<String, Object> args,
            ToolSpec spec
    ) {
        String jobType = requireString(args, "jobType");
        Map<String, Object> payload = args.get("payload") instanceof Map<?, ?> m
                ? (Map<String, Object>) m
                : Map.of();
        int maxAttempts = boundedInt(args, "maxAttempts", 3, 1, 10);
        String payloadJson = objectMapper.writeValueAsString(payload);
        AsyncJobRecord job = asyncJobService.enqueueJob(
                jobType,
                payloadJson,
                principal.subject(),
                maxAttempts,
                null
        );
        List<DeepLink> links = List.of(new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), job.jobId().toString()));
        return success(job, links);
    }

    // ---- helpers ----

    private ToolExecutionResult success(Object payload, List<DeepLink> links) {
        String json = objectMapper.writeValueAsString(payload);
        return ToolExecutionResult.success(truncate(json, MAX_SUMMARY_CHARS), payload, links);
    }

    private static String truncate(String s, int maxLen) {
        if (s == null) {
            return "";
        }
        return s.length() <= maxLen ? s : s.substring(0, maxLen) + "...[truncated]";
    }

    private static String requireString(Map<String, Object> args, String key) {
        Object val = args.get(key);
        if (val == null || val.toString().isBlank()) {
            throw new IllegalArgumentException("Required argument '" + key + "' is missing or blank");
        }
        return val.toString().trim();
    }

    private static String optionalString(Map<String, Object> args, String key) {
        Object val = args.get(key);
        if (val == null) {
            return null;
        }
        String s = val.toString().trim();
        return s.isEmpty() ? null : s;
    }

    private static UUID requireUuid(Map<String, Object> args, String key) {
        String raw = requireString(args, key);
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Argument '" + key + "' must be a valid UUID");
        }
    }

    private static LocalDate optionalLocalDate(Map<String, Object> args, String key) {
        String raw = optionalString(args, key);
        if (raw == null) {
            return null;
        }
        return LocalDate.parse(raw);
    }

    private static Boolean optionalBoolean(Map<String, Object> args, String key) {
        Object val = args.get(key);
        if (val instanceof Boolean b) {
            return b;
        }
        if (val instanceof String s && !s.isBlank()) {
            return Boolean.parseBoolean(s.trim());
        }
        return null;
    }

    private static int boundedInt(Map<String, Object> args, String key, int defaultVal, int min, int max) {
        Object val = args.get(key);
        int parsed = defaultVal;
        if (val instanceof Number n) {
            parsed = n.intValue();
        } else if (val instanceof String s && !s.isBlank()) {
            parsed = Integer.parseInt(s.trim());
        }
        return Math.max(min, Math.min(parsed, max));
    }

    private static String safeMessage(Exception ex, String fallback) {
        String msg = ex.getMessage();
        return (msg == null || msg.isBlank()) ? fallback : truncate(msg, 400);
    }
}
