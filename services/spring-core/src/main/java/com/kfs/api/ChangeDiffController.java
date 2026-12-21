package com.kfs.api;

import com.kfs.client.PythonLlmClient.SolverRemediateResponse;
import com.kfs.client.PythonLlmClient.SolverVerifyResponse;
import com.kfs.diff.ChangeDiffService;
import com.kfs.diff.ChangeDiffService.ChangeDiffSummary;
import com.kfs.diff.ChangeDiffService.DiffDetailResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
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
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/diff")
public class ChangeDiffController {

    public record RunDiffRequest(
            @NotBlank String ruleId,
            @Min(1) int fromVersion,
            @Min(1) int toVersion,
            LocalDate asOfDate,
            String companyId
    ) {}

    public record AnalyzeRuleRequest(
            @NotBlank String ruleId,
            int fromVersion,
            @Min(1) int toVersion
    ) {}

    public record RemediateRequest(
            @NotNull UUID ruleVersionId,
            @NotNull Map<String, Object> currentFacts,
            List<String> immutableFields
    ) {}

    private final ChangeDiffService changeDiffService;

    public ChangeDiffController(ChangeDiffService changeDiffService) {
        this.changeDiffService = changeDiffService;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<ChangeDiffSummary> runDiff(@Valid @RequestBody RunDiffRequest req) {
        ChangeDiffSummary summary = changeDiffService.runCrossSurfaceDiff(
                req.ruleId(),
                req.fromVersion(),
                req.toVersion(),
                req.asOfDate(),
                req.companyId()
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(summary);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<com.kfs.diff.ChangeDiffRepository.ChangeDiffRunRow> listDiffs() {
        return changeDiffService.listRecentDiffs();
    }

    @GetMapping("/{diffId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<DiffDetailResponse> getDiff(@PathVariable UUID diffId) {
        return ResponseEntity.ok(changeDiffService.getDiff(diffId));
    }

    @PostMapping("/analyze-rule")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<SolverVerifyResponse> analyzeRule(@Valid @RequestBody AnalyzeRuleRequest req) {
        return ResponseEntity.ok(
                changeDiffService.analyzeRuleVersions(req.ruleId(), req.fromVersion(), req.toVersion())
        );
    }

    @PostMapping("/remediate")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<SolverRemediateResponse> remediate(@Valid @RequestBody RemediateRequest req) {
        return ResponseEntity.ok(
                changeDiffService.remediateNonCompliance(
                        req.ruleVersionId(),
                        req.currentFacts(),
                        req.immutableFields()
                )
        );
    }
}

