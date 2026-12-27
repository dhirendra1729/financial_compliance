package com.kfs.cases;

import com.kfs.cases.ExceptionCaseRepository.RuleGovernanceMetadata;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.security.KfsPrincipal;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import com.kfs.webhooks.WebhookService;
import org.springframework.beans.factory.ObjectProvider;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * BC7 Dual-Control Waiver Service:
 * - Enforces non-waivable statutory & IPI hard stops (HTTP 422 NON_WAIVABLE_RULE)
 * - Enforces 4-eyes approval (approver <> requester)
 * - Enforces server UTC Clock expiry bounds (<= 90 days) and automatic case reopening
 */
@Service
public class WaiverService {

    public static final Duration MAX_WAIVER_TTL = Duration.ofDays(90);
    public static final int MAX_PAGE_SIZE = 200;
    private static final Pattern SCOPE_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9._:*-]{1,128}$");

    public record RequestWaiverCommand(
            UUID caseId,
            String scopeKey,
            String justification,
            String compensatingControl,
            Instant expiresAt
    ) {}

    private final WaiverRepository waiverRepository;
    private final ExceptionCaseRepository caseRepository;
    private final AuditLedgerService auditLedgerService;
    private final WebhookService webhookService;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    @Autowired
    public WaiverService(
            WaiverRepository waiverRepository,
            ExceptionCaseRepository caseRepository,
            AuditLedgerService auditLedgerService,
            ObjectProvider<WebhookService> webhookServiceProvider,
            ObjectMapper objectMapper
    ) {
        this(waiverRepository, caseRepository, auditLedgerService,
                webhookServiceProvider != null ? webhookServiceProvider.getIfAvailable() : null,
                objectMapper, Clock.systemUTC());
    }

    public WaiverService(
            WaiverRepository waiverRepository,
            ExceptionCaseRepository caseRepository,
            AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper
    ) {
        this(waiverRepository, caseRepository, auditLedgerService, null, objectMapper, Clock.systemUTC());
    }

    public WaiverService(
            WaiverRepository waiverRepository,
            ExceptionCaseRepository caseRepository,
            AuditLedgerService auditLedgerService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this(waiverRepository, caseRepository, auditLedgerService, null, objectMapper, clock);
    }

    public WaiverService(
            WaiverRepository waiverRepository,
            ExceptionCaseRepository caseRepository,
            AuditLedgerService auditLedgerService,
            WebhookService webhookService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.waiverRepository = waiverRepository;
        this.caseRepository = caseRepository;
        this.auditLedgerService = auditLedgerService;
        this.webhookService = webhookService;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional(readOnly = true)
    public List<WaiverRequestRecord> listWaivers(String status, String ruleId, int limit, int offset) {
        int clampedLimit = Math.max(1, Math.min(limit, MAX_PAGE_SIZE));
        int safeOffset = Math.max(0, offset);
        return waiverRepository.listWaivers(status, ruleId, clampedLimit, safeOffset);
    }

    @Transactional
    public WaiverRequestRecord requestWaiver(RequestWaiverCommand cmd) {
        if (cmd == null || cmd.caseId() == null) {
            throw new IllegalArgumentException("caseId is required");
        }
        String justification = validateControlText(cmd.justification(), "justification");
        String compensatingControl = validateControlText(cmd.compensatingControl(), "compensatingControl");
        if (cmd.expiresAt() == null) {
            throw new IllegalArgumentException("expiresAt is required");
        }

        Instant now = clock.instant();
        if (!cmd.expiresAt().isAfter(now)) {
            throw new IllegalArgumentException("expiresAt must be strictly in the future");
        }
        if (cmd.expiresAt().isAfter(now.plus(MAX_WAIVER_TTL))) {
            throw new IllegalArgumentException("expiresAt cannot exceed 90 days from creation");
        }

        ExceptionCaseRecord targetCase = caseRepository.findById(cmd.caseId())
                .orElseThrow(() -> new ResourceNotFoundException("Exception case not found: " + cmd.caseId()));
        if ("REMEDIATED_CLOSED".equals(targetCase.status())) {
            throw new IllegalStateException("Cannot request a waiver for a closed exception case");
        }
        assertCaseIsWaivable(targetCase);

        String requestedBy = resolveActor();
        String scopeKey = resolveScopeKey(cmd.scopeKey(), targetCase.companyId());

        WaiverRequestRecord created = waiverRepository.insertRequest(
                targetCase.caseId(),
                targetCase.ruleId(),
                scopeKey,
                justification,
                compensatingControl,
                requestedBy,
                cmd.expiresAt(),
                now
        );

        caseRepository.updateStatus(targetCase.caseId(), "WAIVER_PENDING", null, now);
        caseRepository.insertActivityEvent(
                targetCase.caseId(),
                "WAIVER_REQUESTED",
                requestedBy,
                objectMapper.writeValueAsString(Map.of(
                        "waiverId", created.waiverId().toString(),
                        "ruleId", created.ruleId(),
                        "scopeKey", scopeKey,
                        "expiresAt", created.expiresAt().toString()
                )),
                now
        );
        appendAuditEvent(created, "WAIVER_REQUESTED");
        return created;
    }

    @Transactional
    public WaiverRequestRecord approveWaiver(UUID waiverId, String reviewNotes) {
        String approver = resolveActor();
        WaiverRequestRecord existing = waiverRepository.findById(waiverId)
                .orElseThrow(() -> new ResourceNotFoundException("Waiver request not found: " + waiverId));

        if (approver.equalsIgnoreCase(existing.requestedBy().trim())) {
            throw new MakerCheckerViolationException(
                    "MAKER_CHECKER_VIOLATION: Waiver requester cannot approve their own waiver request");
        }
        if (!"PENDING".equals(existing.status())) {
            throw new IllegalStateException("Only PENDING waiver requests can be approved (status=" + existing.status() + ")");
        }

        ExceptionCaseRecord linkedCase = caseRepository.findById(existing.caseId())
                .orElseThrow(() -> new ResourceNotFoundException("Linked exception case not found: " + existing.caseId()));
        assertCaseIsWaivable(linkedCase);

        Instant now = clock.instant();
        if (!existing.expiresAt().isAfter(now)) {
            throw new IllegalStateException("Waiver request already expired prior to approval");
        }

        String cleanNotes = truncate(reviewNotes, 1000);
        WaiverRequestRecord approved = waiverRepository.transitionStatusAtomic(
                waiverId,
                "PENDING",
                "APPROVED",
                approver,
                cleanNotes,
                now
        ).orElseThrow(() -> new IllegalStateException("Concurrent state change prevented waiver approval"));

        caseRepository.updateStatus(linkedCase.caseId(), "WAIVED_ACTIVE", null, now);
        caseRepository.insertActivityEvent(
                linkedCase.caseId(),
                "WAIVER_APPROVED",
                approver,
                objectMapper.writeValueAsString(Map.of(
                        "waiverId", approved.waiverId().toString(),
                        "scopeKey", approved.scopeKey(),
                        "expiresAt", approved.expiresAt().toString()
                )),
                now
        );
        appendAuditEvent(approved, "WAIVER_APPROVED");
        if (webhookService != null) {
            webhookService.enqueueEvent("waiver.approved", Map.of(
                    "waiverId", approved.waiverId().toString(),
                    "caseId", approved.caseId().toString(),
                    "ruleId", approved.ruleId(),
                    "scopeKey", approved.scopeKey(),
                    "expiresAt", approved.expiresAt().toString()
            ));
        }
        return approved;
    }

    @Transactional
    public WaiverRequestRecord rejectWaiver(UUID waiverId, String reviewNotes) {
        String actor = resolveActor();
        WaiverRequestRecord existing = waiverRepository.findById(waiverId)
                .orElseThrow(() -> new ResourceNotFoundException("Waiver request not found: " + waiverId));
        if (!"PENDING".equals(existing.status())) {
            throw new IllegalStateException("Only PENDING waiver requests can be rejected (status=" + existing.status() + ")");
        }

        Instant now = clock.instant();
        WaiverRequestRecord rejected = waiverRepository.transitionStatusAtomic(
                waiverId,
                "PENDING",
                "REJECTED",
                actor,
                truncate(reviewNotes, 1000),
                now
        ).orElseThrow(() -> new IllegalStateException("Concurrent state change prevented waiver rejection"));

        caseRepository.updateStatus(existing.caseId(), "IN_TRIAGE", null, now);
        caseRepository.insertActivityEvent(
                existing.caseId(),
                "WAIVER_REJECTED",
                actor,
                objectMapper.writeValueAsString(Map.of("waiverId", rejected.waiverId().toString())),
                now
        );
        appendAuditEvent(rejected, "WAIVER_REJECTED");
        return rejected;
    }

    @Transactional
    public WaiverRequestRecord revokeWaiver(UUID waiverId, String reviewNotes) {
        String actor = resolveActor();
        WaiverRequestRecord existing = waiverRepository.findById(waiverId)
                .orElseThrow(() -> new ResourceNotFoundException("Waiver request not found: " + waiverId));
        if (!"APPROVED".equals(existing.status())) {
            throw new IllegalStateException("Only APPROVED waivers can be revoked (status=" + existing.status() + ")");
        }

        Instant now = clock.instant();
        WaiverRequestRecord revoked = waiverRepository.transitionStatusAtomic(
                waiverId,
                "APPROVED",
                "REVOKED",
                null,
                truncate(reviewNotes, 1000),
                now
        ).orElseThrow(() -> new IllegalStateException("Concurrent state change prevented waiver revocation"));

        caseRepository.reopenIfWaivedActive(existing.caseId(), now);
        caseRepository.insertActivityEvent(
                existing.caseId(),
                "WAIVER_REVOKED",
                actor,
                objectMapper.writeValueAsString(Map.of("waiverId", revoked.waiverId().toString())),
                now
        );
        appendAuditEvent(revoked, "WAIVER_REVOKED");
        return revoked;
    }

    /**
     * Sweeps any APPROVED waivers past server UTC clock expiry for the current tenant,
     * transitioning them to EXPIRED and automatically reopening WAIVED_ACTIVE cases to OPEN.
     */
    @Transactional
    public List<WaiverRequestRecord> expireOverdueWaiversForCurrentTenant() {
        Instant now = clock.instant();
        List<WaiverRequestRecord> expired = waiverRepository.expireOverdueApprovedWaivers(now);
        for (WaiverRequestRecord w : expired) {
            caseRepository.reopenIfWaivedActive(w.caseId(), now);
            caseRepository.insertActivityEvent(
                    w.caseId(),
                    "WAIVER_EXPIRED",
                    "SYSTEM_CLOCK",
                    objectMapper.writeValueAsString(Map.of(
                            "waiverId", w.waiverId().toString(),
                            "expiredAt", w.expiresAt().toString()
                    )),
                    now
            );
            appendAuditEvent(w, "WAIVER_EXPIRED");
            if (webhookService != null) {
                webhookService.enqueueEvent("waiver.expired", Map.of(
                        "waiverId", w.waiverId().toString(),
                        "caseId", w.caseId().toString(),
                        "ruleId", w.ruleId(),
                        "scopeKey", w.scopeKey(),
                        "expiredAt", w.expiresAt().toString()
                ));
            }
        }
        return expired;
    }

    @Transactional
    public Optional<WaiverRequestRecord> findActiveWaiverForEvaluation(String ruleId, String companyId) {
        if (ruleId == null || ruleId.isBlank()) {
            return Optional.empty();
        }
        expireOverdueWaiversForCurrentTenant();
        Optional<RuleGovernanceMetadata> governance = caseRepository.findRuleGovernanceMetadata(ruleId.trim());
        if (governance.isPresent() && !governance.get().waivable()) {
            return Optional.empty();
        }
        return waiverRepository.findActiveApprovedWaiver(ruleId.trim(), companyId, clock.instant());
    }

    private void assertCaseIsWaivable(ExceptionCaseRecord targetCase) {
        if ("IPI_ALERT".equals(targetCase.originType()) || !targetCase.waivable()) {
            throw new NonWaivableRuleException(
                    "Non-waivable statutory hard stop on rule '" + targetCase.ruleId()
                            + "' (originType=" + targetCase.originType() + ")"
            );
        }
        Optional<RuleGovernanceMetadata> metadata = caseRepository.findRuleGovernanceMetadata(targetCase.ruleId());
        if (metadata.isPresent() && !metadata.get().waivable()) {
            throw new NonWaivableRuleException(
                    "Rule '" + targetCase.ruleId() + "' is flagged non-waivable in compliance.rules");
        }
    }

    private void appendAuditEvent(WaiverRequestRecord waiver, String eventType) {
        if (auditLedgerService == null) {
            return;
        }
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("waiverId", waiver.waiverId().toString());
        details.put("caseId", waiver.caseId().toString());
        details.put("scopeKey", waiver.scopeKey());
        details.put("status", waiver.status());
        details.put("requestedBy", waiver.requestedBy());
        if (waiver.approverSubject() != null) {
            details.put("approverSubject", waiver.approverSubject());
        }
        details.put("expiresAt", waiver.expiresAt().toString());

        auditLedgerService.appendEvent(
                "WAIVERS:" + waiver.tenantId(),
                eventType,
                null,
                waiver.ruleId(),
                null,
                null,
                waiver.status(),
                List.of(),
                Map.of(),
                null,
                details
        );
    }

    private static String resolveActor() {
        Optional<KfsPrincipal> principal = KfsSecurityContext.currentPrincipal();
        if (principal.isPresent() && !principal.get().subject().isBlank()) {
            return principal.get().subject().trim();
        }
        TenantContext.TenantScope scope = TenantContext.current();
        if (scope != null && scope.subject() != null && !scope.subject().isBlank()) {
            return scope.subject().trim();
        }
        throw new IllegalStateException("Authenticated principal subject is required for waiver governance");
    }

    private static String resolveScopeKey(String requestedScope, String caseCompanyId) {
        String candidate = (requestedScope != null && !requestedScope.isBlank())
                ? requestedScope.trim()
                : (caseCompanyId != null && !caseCompanyId.isBlank() ? caseCompanyId.trim() : "*");
        if (!SCOPE_KEY_PATTERN.matcher(candidate).matches()) {
            throw new IllegalArgumentException("scopeKey must match ^[A-Za-z0-9._:*-]{1,128}$");
        }
        return candidate;
    }

    private static String validateControlText(String raw, String fieldName) {
        if (raw == null || raw.trim().length() < 10) {
            throw new IllegalArgumentException(fieldName + " must be at least 10 characters");
        }
        String trimmed = raw.trim();
        if (trimmed.length() > 4000) {
            throw new IllegalArgumentException(fieldName + " exceeds max length 4000");
        }
        return trimmed;
    }

    private static String truncate(String value, int maxLen) {
        if (value == null) return null;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return null;
        return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen);
    }
}

