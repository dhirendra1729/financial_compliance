package com.kfs.decisions;

import com.kfs.cases.ExceptionCaseRecord;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.WaiverRequestRecord;
import com.kfs.cases.WaiverService;
import com.kfs.decisions.DecisionGateRepository.DecisionIdempotencyRow;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import com.kfs.webhooks.WebhookService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Deterministic, in-JVM pre-disbursal decision gate with fail-closed verdict aggregation,
 * race-safe per-tenant idempotency (V16), and zero-PII audit ledger recording.
 * Never performs LLM calls or synchronous Tessera HTTP hops.
 */
@Service
public class DecisionGateService {

    public static final Pattern IDEMPOTENCY_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,128}$");
    public static final Pattern CHAIN_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,128}$");
    public static final int MAX_RESPONSE_JSON_BYTES = 2 * 1024 * 1024;

    public record DecisionEvaluateRequest(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            String countryCode,
            String subdivisionCode,
            String regulatorCode,
            String entityTier,
            String currencyCode,
            String sponsorOrgId,
            Boolean holdOnIndeterminate,
            String customerPseudonymToken,
            String chainId,
            Map<String, Object> facts
    ) {}

    public record DecisionEvaluateResponse(
            UUID decisionId,
            String idempotencyKey,
            String overallVerdict,
            boolean replayed,
            int latencyMs,
            LocalDate asOfDate,
            UUID auditEventId,
            String chainId,
            int rulesEvaluated,
            List<RuleEvaluationResult> results,
            List<String> waivedRuleIds,
            List<UUID> activeWaiverIds,
            List<UUID> openedCaseIds
    ) {
        public DecisionEvaluateResponse(
                UUID decisionId,
                String idempotencyKey,
                String overallVerdict,
                boolean replayed,
                int latencyMs,
                LocalDate asOfDate,
                UUID auditEventId,
                String chainId,
                int rulesEvaluated,
                List<RuleEvaluationResult> results
        ) {
            this(
                    decisionId,
                    idempotencyKey,
                    overallVerdict,
                    replayed,
                    latencyMs,
                    asOfDate,
                    auditEventId,
                    chainId,
                    rulesEvaluated,
                    results,
                    List.of(),
                    List.of(),
                    List.of()
            );
        }
    }

    private final DecisionGateRepository repository;
    private final RuleLifecycleService ruleLifecycleService;
    private final AuditLedgerService auditLedgerService;
    private final JcsCanonicalizer canonicalizer;
    private final ObjectMapper objectMapper;
    private final ExceptionCaseService exceptionCaseService;
    private final WaiverService waiverService;
    private final WebhookService webhookService;

    public DecisionGateService(
            DecisionGateRepository repository,
            RuleLifecycleService ruleLifecycleService,
            AuditLedgerService auditLedgerService,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper
    ) {
        this(
                repository,
                ruleLifecycleService,
                auditLedgerService,
                canonicalizer,
                objectMapper,
                (ExceptionCaseService) null,
                (WaiverService) null,
                (WebhookService) null
        );
    }

    @Autowired
    public DecisionGateService(
            DecisionGateRepository repository,
            RuleLifecycleService ruleLifecycleService,
            AuditLedgerService auditLedgerService,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper,
            ObjectProvider<ExceptionCaseService> exceptionCaseServiceProvider,
            ObjectProvider<WaiverService> waiverServiceProvider,
            ObjectProvider<WebhookService> webhookServiceProvider
    ) {
        this(
                repository,
                ruleLifecycleService,
                auditLedgerService,
                canonicalizer,
                objectMapper,
                exceptionCaseServiceProvider != null ? exceptionCaseServiceProvider.getIfAvailable() : null,
                waiverServiceProvider != null ? waiverServiceProvider.getIfAvailable() : null,
                webhookServiceProvider != null ? webhookServiceProvider.getIfAvailable() : null
        );
    }

    public DecisionGateService(
            DecisionGateRepository repository,
            RuleLifecycleService ruleLifecycleService,
            AuditLedgerService auditLedgerService,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper,
            ExceptionCaseService exceptionCaseService,
            WaiverService waiverService
    ) {
        this(repository, ruleLifecycleService, auditLedgerService, canonicalizer, objectMapper, exceptionCaseService, waiverService, null);
    }

    public DecisionGateService(
            DecisionGateRepository repository,
            RuleLifecycleService ruleLifecycleService,
            AuditLedgerService auditLedgerService,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper,
            ExceptionCaseService exceptionCaseService,
            WaiverService waiverService,
            WebhookService webhookService
    ) {
        this.repository = repository;
        this.ruleLifecycleService = ruleLifecycleService;
        this.auditLedgerService = auditLedgerService;
        this.canonicalizer = canonicalizer;
        this.objectMapper = objectMapper;
        this.exceptionCaseService = exceptionCaseService;
        this.waiverService = waiverService;
        this.webhookService = webhookService;
    }

    @Transactional
    public DecisionEvaluateResponse evaluate(String rawIdempotencyKey, DecisionEvaluateRequest request) {
        String idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
        if (request == null) {
            throw new IllegalArgumentException("Decision evaluation request body is required");
        }
        String tenantId = resolveTenantId();
        String effectiveChain = resolveAndValidateChainId(request.chainId(), tenantId);
        String requestSha256 = computeRequestSha256(request);

        // Serialize concurrent retries for the same (tenant, idempotencyKey) so losing callers
        // never commit orphan audit_events / tessera_outbox rows.
        repository.acquireIdempotencyLock(tenantId, idempotencyKey);

        Optional<DecisionIdempotencyRow> existing = repository.findByIdempotencyKey(idempotencyKey);
        if (existing.isPresent()) {
            return verifyAndReplay(existing.get(), requestSha256);
        }

        long startNanos = System.nanoTime();
        LocalDate effectiveAsOfDate = request.asOfDate() != null
                ? request.asOfDate()
                : LocalDate.now(ZoneOffset.UTC);
        boolean holdOnIndeterminate = Boolean.TRUE.equals(request.holdOnIndeterminate());

        EvaluationContext ctx = new EvaluationContext(
                request.companyId(),
                request.companyType(),
                request.operatingStates() != null ? request.operatingStates() : List.of(),
                request.targetState(),
                effectiveAsOfDate,
                request.facts() != null ? request.facts() : Map.of(),
                request.countryCode(),
                request.subdivisionCode(),
                request.regulatorCode(),
                request.entityTier(),
                request.currencyCode(),
                request.sponsorOrgId()
        );

        List<RuleEvaluationResult> results = ruleLifecycleService.evaluateAsOf(ctx);
        UUID decisionId = UUID.randomUUID();
        Set<String> waivedRuleIds = new TreeSet<>();
        Set<UUID> activeWaiverIds = new java.util.LinkedHashSet<>();
        Set<UUID> openedCaseIds = new java.util.LinkedHashSet<>();

        List<RuleEvaluationResult> effectiveForAggregation = new java.util.ArrayList<>(results.size());
        for (RuleEvaluationResult r : results) {
            Verdict v = extractVerdict(r);
            String ruleId = r != null ? trimToNull(r.ruleId()) : null;
            if ((v == Verdict.FAIL || v == Verdict.INDETERMINATE) && ruleId != null) {
                Optional<WaiverRequestRecord> activeWaiver = waiverService != null
                        ? waiverService.findActiveWaiverForEvaluation(ruleId, request.companyId())
                        : Optional.empty();
                if (activeWaiver.isPresent()) {
                    waivedRuleIds.add(ruleId);
                    activeWaiverIds.add(activeWaiver.get().waiverId());
                    continue;
                }
                if (exceptionCaseService != null) {
                    String summary = "Pre-disbursal gate " + v.name() + " on rule " + ruleId;
                    ExceptionCaseRecord opened = exceptionCaseService.openOrDeduplicateCase(
                            "GATE_DECISION",
                            decisionId,
                            request.companyId(),
                            ruleId,
                            r.versionNum(),
                            v.name(),
                            summary
                    );
                    openedCaseIds.add(opened.caseId());
                }
            }
            effectiveForAggregation.add(r);
        }

        String overallVerdict;
        if (!results.isEmpty() && effectiveForAggregation.isEmpty() && !waivedRuleIds.isEmpty()) {
            overallVerdict = "PASS";
        } else {
            overallVerdict = aggregateOverallVerdict(effectiveForAggregation, holdOnIndeterminate);
            if ("NOT_APPLICABLE".equals(overallVerdict) && !waivedRuleIds.isEmpty()) {
                overallVerdict = "PASS";
            }
        }
        int latencyMs = (int) Math.min(Integer.MAX_VALUE, Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L));

        AuditEventRow auditEvent = appendZeroPiiAuditEvent(
                effectiveChain,
                decisionId,
                idempotencyKey,
                request,
                effectiveAsOfDate,
                overallVerdict,
                holdOnIndeterminate,
                requestSha256,
                results,
                waivedRuleIds,
                activeWaiverIds,
                openedCaseIds
        );
        UUID auditEventId = auditEvent != null ? auditEvent.eventId() : null;

        DecisionEvaluateResponse freshResponse = new DecisionEvaluateResponse(
                decisionId,
                idempotencyKey,
                overallVerdict,
                false,
                latencyMs,
                effectiveAsOfDate,
                auditEventId,
                effectiveChain,
                results.size(),
                results,
                List.copyOf(waivedRuleIds),
                List.copyOf(activeWaiverIds),
                List.copyOf(openedCaseIds)
        );
        String responseJson = objectMapper.writeValueAsString(freshResponse);
        int responseBytes = responseJson.getBytes(StandardCharsets.UTF_8).length;
        if (responseBytes > MAX_RESPONSE_JSON_BYTES) {
            throw new IllegalArgumentException(
                    "Serialized decision response exceeds maximum allowed size of " + MAX_RESPONSE_JSON_BYTES + " bytes");
        }

        // Defense-in-depth ON CONFLICT guard against concurrent insert or advisory lock hash collision.
        Optional<DecisionIdempotencyRow> inserted = repository.insertIfAbsent(
                idempotencyKey,
                requestSha256,
                decisionId,
                auditEventId,
                overallVerdict,
                responseJson,
                latencyMs
        );
        if (inserted.isPresent()) {
            emitDecisionWebhook(decisionId, idempotencyKey, overallVerdict, effectiveAsOfDate, requestSha256,
                    results, waivedRuleIds, openedCaseIds);
            return freshResponse;
        }
        DecisionIdempotencyRow winner = repository.findByIdempotencyKey(idempotencyKey)
                .orElseThrow(() -> new IllegalStateException("Idempotency insert conflict without visible row"));
        return verifyAndReplay(winner, requestSha256);
    }

    @Transactional(readOnly = true)
    public Optional<DecisionEvaluateResponse> findStoredDecision(String rawIdempotencyKey) {
        String idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
        return repository.findByIdempotencyKey(idempotencyKey).map(this::deserializeAsReplay);
    }

    public static String validateIdempotencyKey(String rawKey) {
        if (rawKey == null) {
            throw new IllegalArgumentException(
                    "Header 'Idempotency-Key' is required and must match ^[A-Za-z0-9._:-]{1,128}$");
        }
        String trimmed = rawKey.trim();
        if (!IDEMPOTENCY_KEY_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException(
                    "Header 'Idempotency-Key' must match ^[A-Za-z0-9._:-]{1,128}$");
        }
        return trimmed;
    }

    public static String aggregateOverallVerdict(List<RuleEvaluationResult> results, boolean holdOnIndeterminate) {
        if (results == null || results.isEmpty()) {
            return "NOT_APPLICABLE";
        }
        boolean hasIndeterminate = false;
        boolean hasPassOrExempt = false;
        for (RuleEvaluationResult r : results) {
            Verdict v = extractVerdict(r);
            if (v == Verdict.FAIL) {
                return "FAIL";
            }
            if (v == Verdict.INDETERMINATE) {
                hasIndeterminate = true;
            } else if (v == Verdict.PASS || v == Verdict.EXEMPTED) {
                hasPassOrExempt = true;
            }
        }
        if (hasIndeterminate) {
            return holdOnIndeterminate ? "HOLD_FOR_REVIEW" : "INDETERMINATE";
        }
        if (hasPassOrExempt) {
            return "PASS";
        }
        return "NOT_APPLICABLE";
    }

    public String computeRequestSha256(DecisionEvaluateRequest request) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        normalized.put("companyId", request.companyId());
        normalized.put("companyType", request.companyType());
        normalized.put("operatingStates", request.operatingStates() != null ? request.operatingStates() : List.of());
        normalized.put("targetState", request.targetState());
        normalized.put("asOfDate", request.asOfDate() != null ? request.asOfDate().toString() : null);
        normalized.put("countryCode", request.countryCode());
        normalized.put("subdivisionCode", request.subdivisionCode());
        normalized.put("regulatorCode", request.regulatorCode());
        normalized.put("entityTier", request.entityTier());
        normalized.put("currencyCode", request.currencyCode());
        normalized.put("sponsorOrgId", request.sponsorOrgId());
        normalized.put("holdOnIndeterminate", Boolean.TRUE.equals(request.holdOnIndeterminate()));
        normalized.put("customerPseudonymToken", trimToNull(request.customerPseudonymToken()));
        normalized.put("chainId", trimToNull(request.chainId()));
        normalized.put("facts", request.facts() != null ? request.facts() : Map.of());

        String canonical = canonicalizer.canonicalizeObject(normalized);
        return sha256Hex(canonical);
    }

    private DecisionEvaluateResponse verifyAndReplay(DecisionIdempotencyRow stored, String requestSha256) {
        String storedHex = stored.requestSha256() != null
                ? stored.requestSha256().trim().toLowerCase(Locale.ROOT)
                : "";
        byte[] storedBytes = storedHex.getBytes(StandardCharsets.UTF_8);
        byte[] requestBytes = requestSha256.toLowerCase(Locale.ROOT).getBytes(StandardCharsets.UTF_8);
        if (!MessageDigest.isEqual(storedBytes, requestBytes)) {
            throw new IdempotencyConflictException(
                    "Idempotency-Key was already used with a different request payload");
        }
        return deserializeAsReplay(stored);
    }

    private DecisionEvaluateResponse deserializeAsReplay(DecisionIdempotencyRow stored) {
        DecisionEvaluateResponse cached = objectMapper.readValue(
                stored.responseJson(),
                DecisionEvaluateResponse.class
        );
        return new DecisionEvaluateResponse(
                cached.decisionId(),
                cached.idempotencyKey(),
                cached.overallVerdict(),
                true,
                cached.latencyMs(),
                cached.asOfDate(),
                cached.auditEventId(),
                cached.chainId(),
                cached.rulesEvaluated(),
                cached.results() != null ? cached.results() : List.of(),
                cached.waivedRuleIds() != null ? cached.waivedRuleIds() : List.of(),
                cached.activeWaiverIds() != null ? cached.activeWaiverIds() : List.of(),
                cached.openedCaseIds() != null ? cached.openedCaseIds() : List.of()
        );
    }

    private AuditEventRow appendZeroPiiAuditEvent(
            String chainId,
            UUID decisionId,
            String idempotencyKey,
            DecisionEvaluateRequest request,
            LocalDate asOfDate,
            String overallVerdict,
            boolean holdOnIndeterminate,
            String requestSha256,
            List<RuleEvaluationResult> results,
            Set<String> waivedRuleIds,
            Set<UUID> activeWaiverIds,
            Set<UUID> openedCaseIds
    ) {
        Set<String> failedRuleIds = new TreeSet<>();
        Set<String> indeterminateRuleIds = new TreeSet<>();
        Set<String> passedRuleIds = new TreeSet<>();
        Set<String> missingFieldNames = new TreeSet<>();

        for (RuleEvaluationResult r : results) {
            Verdict v = extractVerdict(r);
            String rid = r.ruleId() != null ? r.ruleId() : "";
            if (v == Verdict.FAIL && !rid.isEmpty()) {
                failedRuleIds.add(rid);
            } else if (v == Verdict.INDETERMINATE && !rid.isEmpty()) {
                indeterminateRuleIds.add(rid);
            } else if ((v == Verdict.PASS || v == Verdict.EXEMPTED) && !rid.isEmpty()) {
                passedRuleIds.add(rid);
            }
            collectMissingFieldNames(r.trace(), missingFieldNames);
        }

        // Zero-PII invariant: NEVER embed raw request.facts keys/values or observedValues in audit ledger.
        Map<String, Object> extraDetails = new LinkedHashMap<>();
        extraDetails.put("decisionId", decisionId.toString());
        extraDetails.put("idempotencyKey", idempotencyKey);
        extraDetails.put("overallVerdict", overallVerdict);
        extraDetails.put("asOfDate", asOfDate.toString());
        extraDetails.put("rulesEvaluated", results.size());
        extraDetails.put("failedRuleIds", List.copyOf(failedRuleIds));
        extraDetails.put("indeterminateRuleIds", List.copyOf(indeterminateRuleIds));
        extraDetails.put("passedRuleIds", List.copyOf(passedRuleIds));
        extraDetails.put("holdOnIndeterminate", holdOnIndeterminate);
        extraDetails.put("requestSha256", requestSha256);
        if (waivedRuleIds != null && !waivedRuleIds.isEmpty()) {
            extraDetails.put("waivedRuleIds", List.copyOf(waivedRuleIds));
            extraDetails.put("activeWaiverIds", activeWaiverIds.stream().map(UUID::toString).toList());
        }
        if (openedCaseIds != null && !openedCaseIds.isEmpty()) {
            extraDetails.put("openedCaseIds", openedCaseIds.stream().map(UUID::toString).toList());
        }

        return auditLedgerService.appendEvent(
                chainId,
                "PRE_DISBURSAL_DECISION",
                trimToNull(request.customerPseudonymToken()),
                null,
                null,
                deriveJurisdiction(request),
                overallVerdict,
                List.copyOf(missingFieldNames),
                Map.of(),
                null,
                extraDetails
        );
    }

    private void emitDecisionWebhook(
            UUID decisionId,
            String idempotencyKey,
            String overallVerdict,
            LocalDate asOfDate,
            String requestSha256,
            List<RuleEvaluationResult> results,
            Set<String> waivedRuleIds,
            Set<UUID> openedCaseIds
    ) {
        if (webhookService == null) {
            return;
        }
        String eventType;
        if ("FAIL".equals(overallVerdict)) {
            eventType = "decision.blocked";
        } else if ("INDETERMINATE".equals(overallVerdict) || "HOLD_FOR_REVIEW".equals(overallVerdict)) {
            eventType = "decision.indeterminate";
        } else {
            return;
        }
        // Strictly zero-PII payload: never include facts or observedValues
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("decisionId", decisionId.toString());
        data.put("idempotencyKey", idempotencyKey);
        data.put("overallVerdict", overallVerdict);
        data.put("asOfDate", asOfDate.toString());
        data.put("rulesEvaluated", results.size());
        data.put("requestSha256", requestSha256);
        data.put("waivedRuleIds", List.copyOf(waivedRuleIds));
        data.put("openedCaseIds", openedCaseIds.stream().map(UUID::toString).toList());
        webhookService.enqueueEvent(eventType, data);
    }

    private static Verdict extractVerdict(RuleEvaluationResult result) {
        if (result == null) {
            return Verdict.INDETERMINATE;
        }
        if (result.trace() != null && result.trace().verdict() != null) {
            return result.trace().verdict();
        }
        if (result.applicability() != null && result.applicability().status() != null) {
            return result.applicability().status();
        }
        return Verdict.INDETERMINATE;
    }

    private static void collectMissingFieldNames(TraceNode node, Set<String> out) {
        if (node == null) {
            return;
        }
        if (node.missingFields() != null) {
            for (String f : node.missingFields()) {
                if (f != null && !f.isBlank()) {
                    out.add(f.trim());
                }
            }
        }
        if (node.children() != null) {
            for (TraceNode child : node.children()) {
                collectMissingFieldNames(child, out);
            }
        }
    }

    private static String deriveJurisdiction(DecisionEvaluateRequest request) {
        String country = trimToNull(request.countryCode());
        String subdivision = trimToNull(request.subdivisionCode());
        if (country != null && subdivision != null) {
            return country + "-" + subdivision;
        }
        if (country != null) {
            return country;
        }
        return trimToNull(request.targetState());
    }

    private static String resolveTenantId() {
        String tenantId = KfsSecurityContext.currentTenantIdOrDefault(null);
        if (tenantId == null || tenantId.isBlank()) {
            tenantId = TenantContext.requireCurrent().tenantId();
        }
        return tenantId.trim();
    }

    private static String resolveAndValidateChainId(String requestedChainId, String tenantId) {
        String effective = trimToNull(requestedChainId);
        if (effective == null) {
            effective = "decisions-" + tenantId;
        }
        if (!CHAIN_ID_PATTERN.matcher(effective).matches()) {
            throw new IllegalArgumentException(
                    "chainId must match ^[A-Za-z0-9._:-]{1,128}$");
        }
        return effective;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
