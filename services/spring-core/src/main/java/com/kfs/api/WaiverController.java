package com.kfs.api;

import com.kfs.cases.WaiverRequestRecord;
import com.kfs.cases.WaiverService;
import com.kfs.cases.WaiverService.RequestWaiverCommand;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v2/waivers")
public class WaiverController {

    public record CreateWaiverRequest(
            UUID caseId,
            String scopeKey,
            String justification,
            String compensatingControl,
            Instant expiresAt
    ) {}

    public record WaiverDecisionRequest(
            String reviewNotes
    ) {}

    private final WaiverService waiverService;

    public WaiverController(WaiverService waiverService) {
        this.waiverService = waiverService;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<WaiverRequestRecord> listWaivers(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String ruleId,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return waiverService.listWaivers(status, ruleId, limit, offset);
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public WaiverRequestRecord createWaiver(@RequestBody(required = false) CreateWaiverRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("Waiver request body is required");
        }
        return waiverService.requestWaiver(new RequestWaiverCommand(
                request.caseId(),
                request.scopeKey(),
                request.justification(),
                request.compensatingControl(),
                request.expiresAt()
        ));
    }

    @PostMapping("/{waiverId}/approve")
    @PreAuthorize("hasAnyRole('APPROVER','COMPLIANCE_OFFICER','ADMIN')")
    public WaiverRequestRecord approveWaiver(
            @PathVariable UUID waiverId,
            @RequestBody(required = false) WaiverDecisionRequest request
    ) {
        return waiverService.approveWaiver(waiverId, request != null ? request.reviewNotes() : null);
    }

    @PostMapping("/{waiverId}/reject")
    @PreAuthorize("hasAnyRole('APPROVER','COMPLIANCE_OFFICER','ADMIN')")
    public WaiverRequestRecord rejectWaiver(
            @PathVariable UUID waiverId,
            @RequestBody(required = false) WaiverDecisionRequest request
    ) {
        return waiverService.rejectWaiver(waiverId, request != null ? request.reviewNotes() : null);
    }

    @PostMapping("/{waiverId}/revoke")
    @PreAuthorize("hasAnyRole('APPROVER','COMPLIANCE_OFFICER','ADMIN')")
    public WaiverRequestRecord revokeWaiver(
            @PathVariable UUID waiverId,
            @RequestBody(required = false) WaiverDecisionRequest request
    ) {
        return waiverService.revokeWaiver(waiverId, request != null ? request.reviewNotes() : null);
    }

    @PostMapping("/sweep-expired")
    @PreAuthorize("hasAnyRole('ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public List<WaiverRequestRecord> sweepExpired() {
        return waiverService.expireOverdueWaiversForCurrentTenant();
    }
}

