package com.kfs.agent;

import com.kfs.agent.AgentDtos.RiskLevel;
import com.kfs.agent.AgentDtos.ToolCatalogEntry;
import com.kfs.agent.AgentDtos.ToolSpec;
import com.kfs.client.PythonLlmClient.AgentToolSchema;
import com.kfs.security.KfsPrincipal;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Canonical registry of the 23 Compliance Agent & MCP tools (15 READ_ONLY, 8 mutating).
 * Enforces exact RBAC role sets matching Spring Core REST controllers.
 */
@Component
public class AgentToolRegistry {

    public static final Set<String> ALL_AUTHENTICATED_ROLES = Set.of(
            "VIEWER", "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN", "AUDITOR", "DPO"
    );

    public static final Set<String> ANALYST_AND_ABOVE = Set.of(
            "ANALYST", "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"
    );

    public static final Set<String> PACK_LOADER_ROLES = Set.of(
            "COMPLIANCE_OFFICER", "APPROVER", "ADMIN"
    );

    public static final Set<String> WEBHOOK_REPLAY_ROLES = Set.of(
            "COMPLIANCE_OFFICER", "ADMIN"
    );

    public static final Set<String> ALLOWED_BUILTIN_PACKS = Set.of(
            "rule-packs/central/rbi_kfs_2025.yaml",
            "rule-packs/states/mh_mla_2014.yaml",
            "rule-packs/states/mh_shops_2017.yaml"
    );

    private final List<ToolSpec> canonicalTools;
    private final Map<String, ToolSpec> toolsByName;

    public AgentToolRegistry() {
        List<ToolSpec> list = List.of(
                // ---- 15 READ_ONLY tools ----
                new ToolSpec(
                        "get_system_health",
                        "Check Spring Core, PostgreSQL, Python LLM, and Tessera transparency log health.",
                        "system",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(), List.of()),
                        "health",
                        "System Health"
                ),
                new ToolSpec(
                        "list_active_rules",
                        "List currently active compliance rules as of an optional ISO date (YYYY-MM-DD).",
                        "rules",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "asOfDate", prop("string", "Optional ISO date (YYYY-MM-DD)")
                        ), List.of()),
                        "rules",
                        "Active Rules"
                ),
                new ToolSpec(
                        "list_review_queue",
                        "List rule versions currently awaiting human review and approval.",
                        "rules",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(), List.of()),
                        "rules",
                        "Rule Review Queue"
                ),
                new ToolSpec(
                        "list_jurisdiction_packs",
                        "List registered signed jurisdiction packs visible to the current tenant.",
                        "packs",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "limit", prop("integer", "Max packs to return (1-100)")
                        ), List.of()),
                        "packs",
                        "Jurisdiction Packs"
                ),
                new ToolSpec(
                        "list_catalog_packs",
                        "List bundled regulatory catalog pack templates available for installation.",
                        "packs",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(), List.of()),
                        "packs",
                        "Pack Catalog"
                ),
                new ToolSpec(
                        "query_policy_qa",
                        "Search bitemporal regulatory and company policy chunks with grounded citation checking.",
                        "knowledge",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "question", prop("string", "Compliance or policy question"),
                                "asOfDate", prop("string", "Optional ISO date (YYYY-MM-DD)"),
                                "includeHistory", prop("boolean", "Include superseded/historical versions"),
                                "topK", prop("integer", "Number of chunks to retrieve (1-15)")
                        ), List.of("question")),
                        "qa",
                        "Policy Q&A"
                ),
                new ToolSpec(
                        "list_exception_cases",
                        "List open or historical compliance exception cases filtered by status, severity, or ruleId.",
                        "cases",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "status", prop("string", "Filter by case status (e.g. OPEN, IN_TRIAGE)"),
                                "severity", prop("string", "Filter by severity (CRITICAL, HIGH, MEDIUM, LOW)"),
                                "ruleId", prop("string", "Filter by rule ID"),
                                "slaBreached", prop("boolean", "If true, return only SLA-breached cases"),
                                "limit", prop("integer", "Max records (1-50)")
                        ), List.of()),
                        "cases",
                        "Exception Cases"
                ),
                new ToolSpec(
                        "get_case_detail",
                        "Fetch full details, activity timeline, and waiver requests for an exception case UUID.",
                        "cases",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "caseId", prop("string", "Exception case UUID")
                        ), List.of("caseId")),
                        "cases",
                        "Case Detail"
                ),
                new ToolSpec(
                        "lookup_decision_receipt",
                        "Look up a previously evaluated pre-disbursal decision gate receipt by idempotency key.",
                        "decisions",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "idempotencyKey", prop("string", "Idempotency key used in decision gate call")
                        ), List.of("idempotencyKey")),
                        "gate",
                        "Decision Gate"
                ),
                new ToolSpec(
                        "list_recent_document_audits",
                        "List recent document compliance audits executed for the current tenant.",
                        "audits",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "limit", prop("integer", "Max audit records to include (1-50)")
                        ), List.of()),
                        "docs",
                        "Document Audits"
                ),
                new ToolSpec(
                        "list_rule_diffs",
                        "List recent cross-surface regulatory change-diff runs for the current tenant.",
                        "diff",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "limit", prop("integer", "Max diff runs to include (1-50)")
                        ), List.of()),
                        "diff",
                        "Regulatory Diff"
                ),
                new ToolSpec(
                        "verify_audit_chain",
                        "Verify SHA-256 hash chain integrity for an audit chainId, or list chains if omitted.",
                        "trust",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "chainId", prop("string", "Optional audit chain ID to verify")
                        ), List.of()),
                        "trust",
                        "Trust Center"
                ),
                new ToolSpec(
                        "list_webhooks_and_dlq",
                        "List tenant webhook subscriptions and dead-lettered webhook deliveries (DLQ).",
                        "webhooks",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "limit", prop("integer", "Max items per list (1-50)")
                        ), List.of()),
                        "webhooks",
                        "Webhooks & DLQ"
                ),
                new ToolSpec(
                        "list_async_jobs",
                        "List recent background async jobs (BATCH_AUDIT, CHANGE_DIFF, RULE_COMPILE, DOCUMENT_AUDIT).",
                        "jobs",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "limit", prop("integer", "Max jobs to return (1-50)")
                        ), List.of()),
                        "jobs",
                        "Async Jobs"
                ),
                new ToolSpec(
                        "evaluate_demo_rule",
                        "Ephemerally evaluate a rule AST or plain-English rule against facts with zero DB mutation.",
                        "sandbox",
                        RiskLevel.READ_ONLY,
                        ALL_AUTHENTICATED_ROLES,
                        schema(Map.of(
                                "inputMode", propEnum("PLAIN_ENGLISH or STRUCTURED", List.of("PLAIN_ENGLISH", "STRUCTURED")),
                                "plainRuleText", prop("string", "Plain-English rule text"),
                                "plainScenarioText", prop("string", "Plain-English loan/entity scenario"),
                                "ruleAst", prop("object", "Structured RuleNode AST JSON"),
                                "facts", prop("object", "Structured facts map"),
                                "companyType", prop("string", "Entity type, e.g. NBFC")
                        ), List.of()),
                        "rules",
                        "Rule Sandbox"
                ),

                // ---- 8 Mutating tools ----
                new ToolSpec(
                        "evaluate_decision_gate",
                        "Run deterministic pre-disbursal decision gate evaluation and record zero-PII audit receipt.",
                        "decisions",
                        RiskLevel.SAFE_WRITE,
                        ANALYST_AND_ABOVE,
                        schema(Map.of(
                                "idempotencyKey", prop("string", "Unique key (1-128 chars, [A-Za-z0-9._:-])"),
                                "companyId", prop("string", "Company identifier"),
                                "companyType", prop("string", "Entity type (e.g. NBFC, BANK)"),
                                "targetState", prop("string", "State/subdivision code (e.g. MH)"),
                                "asOfDate", prop("string", "Optional ISO date (YYYY-MM-DD)"),
                                "facts", prop("object", "Loan/product facts map for deterministic evaluation")
                        ), List.of("idempotencyKey", "companyType", "facts")),
                        "gate",
                        "Decision Gate"
                ),
                new ToolSpec(
                        "audit_attached_document",
                        "Extract facts and run IPI-hardened compliance audit on an attached PDF/TXT file or pasted text.",
                        "audits",
                        RiskLevel.SAFE_WRITE,
                        ANALYST_AND_ABOVE,
                        schema(Map.of(
                                "companyId", prop("string", "Company identifier"),
                                "companyType", prop("string", "Entity type (e.g. NBFC)"),
                                "targetState", prop("string", "State code (e.g. MH)"),
                                "asOfDate", prop("string", "Optional ISO date (YYYY-MM-DD)"),
                                "docKind", prop("string", "Document kind (e.g. KFS, LOAN_AGREEMENT)"),
                                "rawText", prop("string", "Optional pasted text if no file is attached")
                        ), List.of("companyId", "companyType", "targetState")),
                        "docs",
                        "Document Audits"
                ),
                new ToolSpec(
                        "draft_and_compile_rule",
                        "Compile a regulatory text into a REVIEW_PENDING rule draft (never auto-activates).",
                        "rules",
                        RiskLevel.SAFE_WRITE,
                        ANALYST_AND_ABOVE,
                        schema(Map.of(
                                "ruleId", prop("string", "Unique rule identifier"),
                                "issuer", prop("string", "Issuing regulator (e.g. RBI)"),
                                "jurisdiction", prop("string", "Jurisdiction code (e.g. IN-CENTRAL, IN-MH)"),
                                "domainPack", prop("string", "Domain pack identifier"),
                                "title", prop("string", "Human-readable rule title"),
                                "citationRef", prop("string", "Regulatory circular/section citation"),
                                "rawContent", prop("string", "Source regulation text to compile"),
                                "validFrom", prop("string", "Optional effective start date (YYYY-MM-DD)")
                        ), List.of("ruleId", "issuer", "jurisdiction", "title", "rawContent")),
                        "rules",
                        "Rule Review Queue"
                ),
                new ToolSpec(
                        "load_builtin_rule_pack",
                        "Load an allowlisted bundled YAML rule pack into REVIEW_PENDING (or activate with approval).",
                        "packs",
                        RiskLevel.SAFE_WRITE,
                        PACK_LOADER_ROLES,
                        schema(Map.of(
                                "yamlPath", propEnum("Allowlisted bundled YAML rule pack path",
                                        List.copyOf(ALLOWED_BUILTIN_PACKS.stream().sorted().toList())),
                                "activateWithApproval", prop("boolean", "Approve and activate immediately if true"),
                                "reviewNotes", prop("string", "Optional reviewer notes")
                        ), List.of("yamlPath")),
                        "packs",
                        "Jurisdiction Packs"
                ),
                new ToolSpec(
                        "triage_exception_case",
                        "Update assignee, status, ticket refs, or triage notes on an open exception case.",
                        "cases",
                        RiskLevel.SAFE_WRITE,
                        ANALYST_AND_ABOVE,
                        schema(Map.of(
                                "caseId", prop("string", "Exception case UUID"),
                                "assigneeSubject", prop("string", "Optional assignee username/subject"),
                                "status", propEnum("Manual triage status",
                                        List.of("OPEN", "IN_TRIAGE", "REMEDIATION_IN_PROGRESS", "VERIFICATION_PENDING")),
                                "externalTicketRefs", propArray("string", "Optional external ticket IDs"),
                                "notes", prop("string", "Triage notes")
                        ), List.of("caseId")),
                        "cases",
                        "Exception Cases"
                ),
                new ToolSpec(
                        "request_case_waiver",
                        "Submit a dual-control waiver request for a waivable exception case (non-waivable IPI/statutory rules blocked).",
                        "cases",
                        RiskLevel.HIGH_IMPACT_WRITE,
                        ANALYST_AND_ABOVE,
                        schema(Map.of(
                                "caseId", prop("string", "Exception case UUID"),
                                "scopeKey", prop("string", "Optional scope key (defaults to case companyId)"),
                                "justification", prop("string", "Business/regulatory justification for waiver"),
                                "compensatingControl", prop("string", "Compensating control during waiver window"),
                                "expiresAt", prop("string", "ISO-8601 UTC expiry timestamp (future, <= 90 days)")
                        ), List.of("caseId", "justification", "compensatingControl", "expiresAt")),
                        "cases",
                        "Waivers & Cases"
                ),
                new ToolSpec(
                        "replay_webhook_dlq",
                        "Re-queue a DEAD_LETTERED webhook delivery back into the outbox for retry.",
                        "webhooks",
                        RiskLevel.SAFE_WRITE,
                        WEBHOOK_REPLAY_ROLES,
                        schema(Map.of(
                                "deliveryId", prop("string", "Dead-lettered webhook delivery UUID")
                        ), List.of("deliveryId")),
                        "webhooks",
                        "Webhooks & DLQ"
                ),
                new ToolSpec(
                        "enqueue_async_job",
                        "Enqueue a durable PostgreSQL SKIP LOCKED async job for background execution.",
                        "jobs",
                        RiskLevel.SAFE_WRITE,
                        ANALYST_AND_ABOVE,
                        schema(Map.of(
                                "jobType", propEnum("Allowed job type",
                                        List.of("BATCH_AUDIT", "CHANGE_DIFF", "RULE_COMPILE", "DOCUMENT_AUDIT")),
                                "payload", prop("object", "Job payload JSON object"),
                                "maxAttempts", prop("integer", "Max retry attempts (1-10)")
                        ), List.of("jobType")),
                        "jobs",
                        "Async Jobs"
                )
        );

        this.canonicalTools = List.copyOf(list);
        Map<String, ToolSpec> map = new LinkedHashMap<>();
        for (ToolSpec spec : list) {
            map.put(spec.name(), spec);
        }
        this.toolsByName = Collections.unmodifiableMap(map);
    }

    public List<ToolSpec> allTools() {
        return canonicalTools;
    }

    public Optional<ToolSpec> findTool(String name) {
        if (name == null || name.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(toolsByName.get(name.trim()));
    }

    public List<ToolSpec> toolsForPrincipal(KfsPrincipal principal) {
        if (principal == null) {
            return List.of();
        }
        return toolsForRoles(principal.roles());
    }

    public List<ToolSpec> toolsForRoles(Set<String> roles) {
        if (roles == null || roles.isEmpty()) {
            return List.of();
        }
        return canonicalTools.stream()
                .filter(spec -> spec.isAllowedFor(roles))
                .toList();
    }

    public List<AgentToolSchema> toLlmSchemas(List<ToolSpec> specs) {
        return specs.stream()
                .map(s -> new AgentToolSchema(
                        s.name(),
                        s.description(),
                        s.category(),
                        s.riskLevel().name(),
                        s.inputSchema()
                ))
                .toList();
    }

    public List<ToolCatalogEntry> toCatalogEntries(List<ToolSpec> specs) {
        return specs.stream()
                .map(s -> new ToolCatalogEntry(
                        s.name(),
                        s.description(),
                        s.category(),
                        s.riskLevel().name(),
                        s.inputSchema()
                ))
                .toList();
    }

    private static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "object");
        out.put("properties", properties);
        out.put("required", required);
        out.put("additionalProperties", false);
        return out;
    }

    private static Map<String, Object> prop(String type, String description) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", type);
        out.put("description", description);
        return out;
    }

    private static Map<String, Object> propEnum(String description, List<String> values) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "string");
        out.put("description", description);
        out.put("enum", values);
        return out;
    }

    private static Map<String, Object> propArray(String itemType, String description) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "array");
        out.put("description", description);
        out.put("items", Map.of("type", itemType));
        return out;
    }
}
