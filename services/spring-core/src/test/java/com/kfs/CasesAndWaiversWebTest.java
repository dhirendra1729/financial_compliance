package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.api.ExceptionCaseController;
import com.kfs.api.WaiverController;
import com.kfs.cases.ExceptionCaseRecord;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.ExceptionCaseService.CaseDetail;
import com.kfs.cases.NonWaivableRuleException;
import com.kfs.cases.ResourceNotFoundException;
import com.kfs.cases.WaiverRequestRecord;
import com.kfs.cases.WaiverService;
import com.kfs.ruleset.MakerCheckerViolationException;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest({
        ExceptionCaseController.class,
        WaiverController.class
})
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class
})
class CasesAndWaiversWebTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @MockitoBean
    private ExceptionCaseService caseService;

    @MockitoBean
    private WaiverService waiverService;

    @Test
    void casesAndWaiversEndpointsEnforceAuthAndRbac() throws Exception {
        mockMvc.perform(get("/api/v2/cases"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        String viewerToken = devJwtService.issueToken("viewer-1", "TENANT_ALPHA", List.of("VIEWER"), "Viewer").token();
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        String approverToken = devJwtService.issueForPersona("approver-alpha").token();

        UUID caseId = UUID.randomUUID();
        UUID waiverId = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-27T12:00:00Z");

        ExceptionCaseRecord sampleCase = new ExceptionCaseRecord(
                caseId, "TENANT_ALPHA", "GATE_DECISION", UUID.randomUUID(), "GATE:NBFC:R1",
                "NBFC_1", "IN-RBI-KFS-APR-01", 1, "FAIL", "HIGH", true, "OPEN",
                now.plusSeconds(86400), null, null, 1, "Summary", null, "[]", "[]",
                null, null, null, now, now, now
        );
        when(caseService.listCases(any(), any(), any(), eq(false), eq(50), eq(0)))
                .thenReturn(List.of(sampleCase));
        when(caseService.getCaseDetail(caseId))
                .thenReturn(new CaseDetail(sampleCase, List.of(), List.of()));

        mockMvc.perform(get("/api/v2/cases")
                        .header("Authorization", "Bearer " + viewerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].ruleId").value("IN-RBI-KFS-APR-01"));

        mockMvc.perform(patch("/api/v2/cases/" + caseId)
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"assigneeSubject\":\"analyst-alpha\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v2/waivers/" + waiverId + "/approve")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isForbidden());

        WaiverRequestRecord createdWaiver = new WaiverRequestRecord(
                waiverId, "TENANT_ALPHA", caseId, "IN-RBI-KFS-APR-01", "NBFC_1",
                "Rounding adjustment", "Daily escrow cap review", "analyst-alpha", null, null,
                "PENDING", now, null, now.plusSeconds(86400 * 14L)
        );
        when(waiverService.requestWaiver(any())).thenReturn(createdWaiver);

        mockMvc.perform(post("/api/v2/waivers")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "caseId": "%s",
                                  "scopeKey": "NBFC_1",
                                  "justification": "Rounding adjustment",
                                  "compensatingControl": "Daily escrow cap review",
                                  "expiresAt": "2027-01-10T12:00:00Z"
                                }
                                """.formatted(caseId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING"));

        WaiverRequestRecord approvedWaiver = new WaiverRequestRecord(
                waiverId, "TENANT_ALPHA", caseId, "IN-RBI-KFS-APR-01", "NBFC_1",
                "Rounding adjustment", "Daily escrow cap review", "analyst-alpha", "approver-alpha", "OK",
                "APPROVED", now, now, now.plusSeconds(86400 * 14L)
        );
        when(waiverService.approveWaiver(eq(waiverId), any())).thenReturn(approvedWaiver);

        mockMvc.perform(post("/api/v2/waivers/" + waiverId + "/approve")
                        .header("Authorization", "Bearer " + approverToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reviewNotes\":\"OK\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("APPROVED"));
    }

    @Test
    void domainExceptionsMapTo422NonWaivable409FourEyesAnd404NotFound() throws Exception {
        String analystToken = devJwtService.issueForPersona("analyst-alpha").token();
        String approverToken = devJwtService.issueForPersona("approver-alpha").token();
        UUID caseId = UUID.randomUUID();
        UUID waiverId = UUID.randomUUID();

        when(waiverService.requestWaiver(any()))
                .thenThrow(new NonWaivableRuleException("IPI alerts are non-waivable"));
        mockMvc.perform(post("/api/v2/waivers")
                        .header("Authorization", "Bearer " + analystToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "caseId": "%s",
                                  "scopeKey": "NBFC_1",
                                  "justification": "Attempt override",
                                  "compensatingControl": "Manual inspection",
                                  "expiresAt": "2027-01-10T12:00:00Z"
                                }
                                """.formatted(caseId)))
                .andExpect(status().is(422))
                .andExpect(jsonPath("$.code").value("NON_WAIVABLE_RULE"));

        when(waiverService.approveWaiver(eq(waiverId), any()))
                .thenThrow(new MakerCheckerViolationException("Self approval forbidden"));
        mockMvc.perform(post("/api/v2/waivers/" + waiverId + "/approve")
                        .header("Authorization", "Bearer " + approverToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MAKER_CHECKER_VIOLATION"));

        when(caseService.getCaseDetail(caseId))
                .thenThrow(new ResourceNotFoundException("Case not found"));
        mockMvc.perform(get("/api/v2/cases/" + caseId)
                        .header("Authorization", "Bearer " + analystToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }
}

