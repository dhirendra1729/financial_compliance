package com.kfs.api;

import com.kfs.engine.ast.EvaluationContext;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RuleLifecycleService.IngestCommand;
import com.kfs.ruleset.RuleLifecycleService.ManualDraftCommand;
import com.kfs.ruleset.RuleLifecycleService.RuleEvaluationResult;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.ruleset.RuleVersionRecord;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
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
    public ResponseEntity<List<RuleVersionRecord>> loadPack(@RequestBody LoadPackRequest request) throws IOException {
        List<RuleVersionRecord> loaded = packLoaderService.loadPack(
                Path.of(request.yamlPath()),
                request.activateWithApproval(),
                request.approvedBy(),
                request.reviewNotes()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(loaded);
    }

    @PostMapping("/ingest")
    public ResponseEntity<List<RuleVersionRecord>> ingest(@RequestBody IngestCommand cmd) {
        List<RuleVersionRecord> created = lifecycleService.ingestRegulation(cmd);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PostMapping("/draft")
    public ResponseEntity<RuleVersionRecord> submitManualDraft(@RequestBody ManualDraftCommand cmd) {
        RuleVersionRecord created = lifecycleService.submitReviewPendingDraft(cmd);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/review-queue")
    public List<RuleVersionRecord> reviewQueue() {
        return lifecycleService.getReviewQueue();
    }

    @GetMapping("/active")
    public List<RuleVersionRecord> activeRules(
            @org.springframework.web.bind.annotation.RequestParam(required = false) LocalDate asOfDate
    ) {
        return lifecycleService.getActiveRulesAsOf(asOfDate);
    }

    @PostMapping("/versions/{versionId}/approve")
    public RuleVersionRecord approve(
            @PathVariable UUID versionId,
            @RequestBody ReviewDecisionRequest request
    ) {
        return lifecycleService.approveVersion(versionId, request.approvedBy(), request.reviewNotes());
    }

    @PostMapping("/versions/{versionId}/activate")
    public RuleVersionRecord activate(
            @PathVariable UUID versionId,
            @RequestBody ReviewDecisionRequest request
    ) {
        return lifecycleService.activateVersion(versionId, request.approvedBy(), request.reviewNotes());
    }

    @PostMapping("/versions/{versionId}/repeal")
    public RuleVersionRecord repeal(
            @PathVariable UUID versionId,
            @RequestBody ReviewDecisionRequest request
    ) {
        return lifecycleService.repealVersion(
                versionId, request.repealDate(), request.approvedBy(), request.reviewNotes());
    }

    @PostMapping("/evaluate")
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

