package com.kfs.api;

import com.kfs.cases.ExceptionCaseRecord;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.ExceptionCaseService.AttachEvidenceCommand;
import com.kfs.cases.ExceptionCaseService.CaseDetail;
import com.kfs.cases.ExceptionCaseService.UpdateCaseCommand;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v2/cases")
public class ExceptionCaseController {

    public record PatchCaseRequest(
            String assigneeSubject,
            String status,
            List<String> externalTicketRefs,
            String notes
    ) {}

    public record AttachEvidenceRequest(
            String evidenceType,
            String referenceId,
            String notes,
            Boolean submitForVerification
    ) {}

    public record Z3RemediationProposalRequest(
            Map<String, Object> currentFacts,
            List<String> immutableFields
    ) {}

    public record CloseCaseRequest(
            UUID verifiedReAuditRefId,
            String notes
    ) {}

    private final ExceptionCaseService caseService;

    public ExceptionCaseController(ExceptionCaseService caseService) {
        this.caseService = caseService;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<ExceptionCaseRecord> listCases(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String severity,
            @RequestParam(required = false) String ruleId,
            @RequestParam(defaultValue = "false") boolean slaBreached,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return caseService.listCases(status, severity, ruleId, slaBreached, limit, offset);
    }

    @GetMapping("/{caseId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public CaseDetail getCase(@PathVariable UUID caseId) {
        return caseService.getCaseDetail(caseId);
    }

    @PatchMapping("/{caseId}")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ExceptionCaseRecord updateCase(
            @PathVariable UUID caseId,
            @RequestBody(required = false) PatchCaseRequest request
    ) {
        PatchCaseRequest body = request != null ? request : new PatchCaseRequest(null, null, null, null);
        return caseService.updateCase(
                caseId,
                new UpdateCaseCommand(body.assigneeSubject(), body.status(), body.externalTicketRefs(), body.notes())
        );
    }

    @PostMapping("/{caseId}/evidence")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ExceptionCaseRecord attachEvidence(
            @PathVariable UUID caseId,
            @RequestBody(required = false) AttachEvidenceRequest request
    ) {
        AttachEvidenceRequest body = request != null
                ? request
                : new AttachEvidenceRequest(null, null, null, false);
        return caseService.attachEvidence(
                caseId,
                new AttachEvidenceCommand(
                        body.evidenceType(),
                        body.referenceId(),
                        body.notes(),
                        Boolean.TRUE.equals(body.submitForVerification())
                )
        );
    }

    @PostMapping("/{caseId}/remediation-proposal")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ExceptionCaseRecord requestZ3Remediation(
            @PathVariable UUID caseId,
            @RequestBody(required = false) Z3RemediationProposalRequest request
    ) {
        Map<String, Object> facts = request != null && request.currentFacts() != null ? request.currentFacts() : Map.of();
        List<String> immutable = request != null && request.immutableFields() != null ? request.immutableFields() : List.of();
        return caseService.requestZ3RemediationProposal(caseId, facts, immutable);
    }

    @PostMapping("/{caseId}/close")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ExceptionCaseRecord closeCase(
            @PathVariable UUID caseId,
            @RequestBody(required = false) CloseCaseRequest request
    ) {
        UUID refId = request != null ? request.verifiedReAuditRefId() : null;
        String notes = request != null ? request.notes() : null;
        return caseService.closeCaseVerified(caseId, refId, notes);
    }
}

