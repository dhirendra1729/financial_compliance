package com.kfs.api;

import com.kfs.engine.ast.EvaluationContext;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.IngestCommand;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.ruleset.RuleVersionRecord;
import com.kfs.security.KfsSecurityContext;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/rules")
public class RuleLifecycleController {

    public record ReviewDecisionRequest(
            String approvedBy,
            String reviewNotes,
            LocalDate repealDate
    ) {}

    public record EvaluateRequest(
            String companyId,
            String companyType,
            List<String> operatingStates,
            String targetState,
            LocalDate asOfDate,
            Map<String, Object> facts
    ) {}

    public record LoadPackRequest(
            String yamlPath,
            boolean activateWithApproval,
            String approvedBy,
            String reviewNotes
    ) {}

    private final RuleLifecycleService lifecycleService;
    private final RulePackLoaderService packLoaderService;

    public RuleLifecycleController(
            RuleLifecycleService lifecycleService,
            RulePackLoaderService packLoaderService
    ) {
        this.lifecycleService = lifecycleService;
        this.packLoaderService = packLoaderService;
    }

    @PostMapping("/packs/load")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<List<RuleVersionRecord>> loadPack(@RequestBody LoadPackRequest request) throws IOException {
        if (request == null || request.yamlPath() == null || request.yamlPath().isBlank()) {
            throw new IllegalArgumentException("yamlPath is required");
        }
        String actor = KfsSecurityContext.currentSubjectOrFallback(request.approvedBy());
        List<RuleVersionRecord> loaded = packLoaderService.loadPack(
                Path.of(request.yamlPath()),
                request.activateWithApproval(),
                actor,
                request.reviewNotes()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(loaded);
    }

    @PostMapping("/ingest")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<List<RuleVersionRecord>> ingest(@RequestBody IngestCommand cmd) {
        List<RuleVersionRecord> created = lifecycleService.ingestRegulation(cmd);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PostMapping("/draft")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<RuleVersionRecord> submitManualDraft(@RequestBody ManualDraftCommand cmd) {
        RuleVersionRecord created = lifecycleService.submitReviewPendingDraft(cmd);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/review-queue")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<RuleVersionRecord> reviewQueue() {
        return lifecycleService.getReviewQueue();
    }

    @GetMapping("/active")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<RuleVersionRecord> activeRules(
            @RequestParam(required = false) LocalDate asOfDate
    ) {
        return lifecycleService.getActiveRulesAsOf(asOfDate);
    }

    @PostMapping("/versions/{versionId}/approve")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public RuleVersionRecord approve(
            @PathVariable UUID versionId,
            @RequestBody(required = false) ReviewDecisionRequest request
    ) {
        String actor = KfsSecurityContext.currentSubjectOrFallback(request != null ? request.approvedBy() : null);
        String notes = request != null ? request.reviewNotes() : null;
        return lifecycleService.approveVersion(versionId, actor, notes);
    }

    @PostMapping("/versions/{versionId}/activate")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public RuleVersionRecord activate(
            @PathVariable UUID versionId,
            @RequestBody(required = false) ReviewDecisionRequest request
    ) {
        String actor = KfsSecurityContext.currentSubjectOrFallback(request != null ? request.approvedBy() : null);
        String notes = request != null ? request.reviewNotes() : null;
        return lifecycleService.activateVersion(versionId, actor, notes);
    }

    @PostMapping("/versions/{versionId}/repeal")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public RuleVersionRecord repeal(
            @PathVariable UUID versionId,
            @RequestBody(required = false) ReviewDecisionRequest request
    ) {
        String actor = KfsSecurityContext.currentSubjectOrFallback(request != null ? request.approvedBy() : null);
        LocalDate repealDate = request != null ? request.repealDate() : null;
        String notes = request != null ? request.reviewNotes() : null;
        return lifecycleService.repealVersion(versionId, repealDate, actor, notes);
    }

    @PostMapping("/evaluate")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<RuleEvaluationResult> evaluate(@RequestBody EvaluateRequest request) {
        EvaluationContext ctx = new EvaluationContext(
                request.companyId(),
                request.companyType(),
                request.operatingStates() != null ? request.operatingStates() : List.of(),
                request.targetState(),
                request.asOfDate() != null ? request.asOfDate() : LocalDate.now(),
                request.facts() != null ? request.facts() : Map.of()
        );
        return lifecycleService.evaluateAsOf(ctx);
    }
}
