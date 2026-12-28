package com.kfs.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.kfs.agent.AgentApprovalTokenService.ApprovalClaims;
import com.kfs.agent.AgentApprovalTokenService.IssuedApproval;
import com.kfs.agent.AgentAttachmentStore.PayloadTooLargeException;
import com.kfs.agent.AgentAttachmentStore.StoredAttachment;
import com.kfs.agent.AgentDtos.RiskLevel;
import com.kfs.agent.AgentDtos.ToolExecutionResult;
import com.kfs.agent.AgentDtos.ToolSpec;
import com.kfs.assistant.KnowledgeBaseService;
import com.kfs.audit.DocumentAuditService;
import com.kfs.cases.ExceptionCaseService;
import com.kfs.cases.WaiverService;
import com.kfs.client.PythonLlmClient;
import com.kfs.decisions.DecisionGateService;
import com.kfs.demo.DemoSandboxService;
import com.kfs.diff.ChangeDiffService;
import com.kfs.jobs.AsyncJobService;
import com.kfs.packs.JurisdictionPackRegistryService;
import com.kfs.packs.PackCatalogService;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.JcsCanonicalizer;
import com.kfs.privacy.TesseraClient;
import com.kfs.ruleset.RuleLifecycleService;
import com.kfs.ruleset.RulePackLoaderService;
import com.kfs.security.KfsPrincipal;
import com.kfs.webhooks.WebhookService;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;
import tools.jackson.databind.ObjectMapper;

class AgentToolRegistryAndRbacTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JcsCanonicalizer canonicalizer = new JcsCanonicalizer(objectMapper);
    private final AgentToolRegistry registry = new AgentToolRegistry();

    @Test
    void rbacMatrixFiltersToolsCorrectly() {
        assertThat(registry.allTools()).hasSize(23);
        long readCount = registry.allTools().stream()
                .filter(t -> t.riskLevel() == RiskLevel.READ_ONLY)
                .count();
        long writeCount = registry.allTools().stream()
                .filter(ToolSpec::isMutating)
                .count();
        assertThat(readCount).isEqualTo(15);
        assertThat(writeCount).isEqualTo(8);

        List<ToolSpec> viewerTools = registry.toolsForRoles(Set.of("VIEWER"));
        assertThat(viewerTools).hasSize(15);
        assertThat(viewerTools).allMatch(t -> t.riskLevel() == RiskLevel.READ_ONLY);

        List<ToolSpec> analystTools = registry.toolsForRoles(Set.of("ANALYST"));
        assertThat(analystTools).hasSize(21);
        assertThat(analystTools.stream().map(ToolSpec::name))
                .doesNotContain("load_builtin_rule_pack", "replay_webhook_dlq");

        List<ToolSpec> officerTools = registry.toolsForRoles(Set.of("COMPLIANCE_OFFICER"));
        assertThat(officerTools).hasSize(23);
        assertThat(officerTools.stream().map(ToolSpec::name))
                .contains("load_builtin_rule_pack", "replay_webhook_dlq", "request_case_waiver");
    }

    @Test
    void approvalTokenValidatesRoundtripAndRejectsTamperScopeAndExpiry() {
        Instant base = Instant.parse("2026-12-28T06:00:00Z");
        Clock fixedClock = Clock.fixed(base, ZoneOffset.UTC);
        AgentApprovalTokenService tokenService = new AgentApprovalTokenService(
                "unit-test-hmac-secret-at-least-32-bytes-long",
                600,
                canonicalizer,
                objectMapper,
                fixedClock
        );

        Map<String, Object> args = Map.of("caseId", "11111111-1111-1111-1111-111111111111", "status", "IN_TRIAGE");
        IssuedApproval issued = tokenService.issueToken(
                "TENANT_ALPHA", "analyst-alpha", "triage_exception_case", args, "att-1"
        );
        assertThat(issued.token()).contains(".");
        assertThat(issued.expiresAt()).isEqualTo(base.plusSeconds(600));

        // Valid roundtrip
        ApprovalClaims claims = tokenService.verifyAndDecode(issued.token(), "TENANT_ALPHA", "analyst-alpha");
        assertThat(claims.toolName()).isEqualTo("triage_exception_case");
        assertThat(claims.attachmentId()).isEqualTo("att-1");
        assertThat(claims.argsSha256()).isEqualTo(tokenService.canonicalHash(args));

        // Wrong tenant
        assertThatThrownBy(() -> tokenService.verifyAndDecode(issued.token(), "TENANT_BETA", "analyst-alpha"))
                .isInstanceOf(AccessDeniedException.class);

        // Wrong subject
        assertThatThrownBy(() -> tokenService.verifyAndDecode(issued.token(), "TENANT_ALPHA", "other-user"))
                .isInstanceOf(AccessDeniedException.class);

        // Tampered signature
        String[] parts = issued.token().split("\\.");
        char last = parts[1].charAt(parts[1].length() - 1);
        String badSig = parts[1].substring(0, parts[1].length() - 1) + (last == 'A' ? 'B' : 'A');
        String tamperedSigToken = parts[0] + "." + badSig;
        assertThatThrownBy(() -> tokenService.verifyAndDecode(tamperedSigToken, "TENANT_ALPHA", "analyst-alpha"))
                .isInstanceOf(AccessDeniedException.class);

        // Tampered args in payload (signature will fail)
        String rawPayload = new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8);
        String tamperedPayload = rawPayload.replace("IN_TRIAGE", "OPEN");
        String tamperedPayloadB64 = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(tamperedPayload.getBytes(StandardCharsets.UTF_8));
        assertThatThrownBy(() -> tokenService.verifyAndDecode(
                tamperedPayloadB64 + "." + parts[1], "TENANT_ALPHA", "analyst-alpha"))
                .isInstanceOf(AccessDeniedException.class);

        // Expired token
        AgentApprovalTokenService expiredClockService = new AgentApprovalTokenService(
                "unit-test-hmac-secret-at-least-32-bytes-long",
                600,
                canonicalizer,
                objectMapper,
                Clock.offset(fixedClock, Duration.ofSeconds(601))
        );
        assertThatThrownBy(() -> expiredClockService.verifyAndDecode(issued.token(), "TENANT_ALPHA", "analyst-alpha"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("expired");

        // Single-use consume rejects replay
        tokenService.verifyAndConsume(issued.token(), "TENANT_ALPHA", "analyst-alpha");
        assertThatThrownBy(() -> tokenService.verifyAndConsume(issued.token(), "TENANT_ALPHA", "analyst-alpha"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("already been used");
    }

    @Test
    void attachmentStoreValidatesFormatsSizesIsolationAndEviction() {
        Instant base = Instant.parse("2026-12-28T06:00:00Z");
        AgentAttachmentStore store = new AgentAttachmentStore(600, Clock.fixed(base, ZoneOffset.UTC));

        // Accepts valid PDF, TXT, CSV
        StoredAttachment pdf = store.storeBytes("TENANT_ALPHA", "u1", "../../kfs.pdf",
                "%PDF-1.7 fake body".getBytes(StandardCharsets.US_ASCII));
        assertThat(pdf.filename()).isEqualTo("kfs.pdf");
        assertThat(pdf.kind()).isEqualTo("pdf");

        StoredAttachment txt = store.storeBytes("TENANT_ALPHA", "u1", "notes.txt",
                "APR is 18.5%".getBytes(StandardCharsets.UTF_8));
        assertThat(txt.kind()).isEqualTo("txt");
        assertThat(txt.previewText()).contains("18.5%");

        StoredAttachment csv = store.storeBytes("TENANT_ALPHA", "u1", "loans.csv",
                "loan_id,apr\nL1,14.2".getBytes(StandardCharsets.UTF_8));
        assertThat(csv.kind()).isEqualTo("csv");

        // Rejects unsupported extensions
        assertThatThrownBy(() -> store.storeBytes("TENANT_ALPHA", "u1", "doc.docx", "abc".getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> store.storeBytes("TENANT_ALPHA", "u1", "bad.exe", "MZ".getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalArgumentException.class);

        // Rejects fake PDF without %PDF- magic
        assertThatThrownBy(() -> store.storeBytes("TENANT_ALPHA", "u1", "spoof.pdf",
                "NOT A PDF".getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("%PDF-");

        // Rejects oversized file (> 15 MiB)
        byte[] tooBig = new byte[(int) AgentAttachmentStore.MAX_FILE_BYTES + 1];
        assertThatThrownBy(() -> store.storeBytes("TENANT_ALPHA", "u1", "huge.txt", tooBig))
                .isInstanceOf(PayloadTooLargeException.class);

        // Cross-tenant and cross-user isolation (must not leak OR evict owner's entry)
        assertThat(store.consume(pdf.attachmentId(), "TENANT_BETA", "u1")).isEmpty();
        assertThat(store.consume(pdf.attachmentId(), "TENANT_ALPHA", "u2")).isEmpty();
        assertThat(store.peek(pdf.attachmentId(), "TENANT_ALPHA", "u1")).isPresent();

        // Evicts on consume
        assertThat(store.consume(pdf.attachmentId(), "TENANT_ALPHA", "u1")).isPresent();
        assertThat(store.peek(pdf.attachmentId(), "TENANT_ALPHA", "u1")).isEmpty();

        // Bounded capacity <= 20
        for (int i = 0; i < 25; i++) {
            store.storeBytes("TENANT_ALPHA", "u1", "f" + i + ".txt",
                    ("content " + i).getBytes(StandardCharsets.UTF_8));
        }
        assertThat(store.size()).isLessThanOrEqualTo(AgentAttachmentStore.MAX_ENTRIES);
    }

    @Test
    void loadBuiltinRulePackBlocksPathTraversalAndUnlistedPaths() {
        RulePackLoaderService packLoader = mock(RulePackLoaderService.class);
        AgentToolExecutor executor = new AgentToolExecutor(
                registry,
                objectMapper,
                null,
                mock(PythonLlmClient.class),
                mock(TesseraClient.class),
                mock(RuleLifecycleService.class),
                packLoader,
                mock(DecisionGateService.class),
                mock(DocumentAuditService.class),
                mock(ExceptionCaseService.class),
                mock(WaiverService.class),
                mock(KnowledgeBaseService.class),
                mock(AuditLedgerService.class),
                mock(AuditLedgerRepository.class),
                mock(JurisdictionPackRegistryService.class),
                mock(PackCatalogService.class),
                mock(WebhookService.class),
                mock(AsyncJobService.class),
                mock(ChangeDiffService.class),
                mock(DemoSandboxService.class)
        );
        KfsPrincipal officer = new KfsPrincipal("officer-alpha", "TENANT_ALPHA", "COMPLIANCE_OFFICER",
                Set.of("COMPLIANCE_OFFICER"), "Officer");

        for (String malicious : List.of(
                "../secret.yaml",
                "rule-packs/../secret.yaml",
                "/etc/passwd",
                "rule-packs/central/unlisted_pack.yaml"
        )) {
            ToolExecutionResult res = executor.execute(
                    officer,
                    "load_builtin_rule_pack",
                    Map.of("yamlPath", malicious),
                    null
            );
            assertThat(res.ok()).isFalse();
            assertThat(res.errorCode()).isEqualTo("PATH_NOT_ALLOWED");
        }
        verifyNoInteractions(packLoader);

        // Also verifies defense-in-depth RBAC block inside executor for VIEWER
        KfsPrincipal viewer = new KfsPrincipal("viewer-1", "TENANT_ALPHA", "VIEWER", Set.of("VIEWER"), "Viewer");
        ToolExecutionResult denied = executor.execute(
                viewer,
                "load_builtin_rule_pack",
                Map.of("yamlPath", "rule-packs/central/rbi_kfs_2025.yaml"),
                null
        );
        assertThat(denied.ok()).isFalse();
        assertThat(denied.errorCode()).isEqualTo("FORBIDDEN");
        verifyNoInteractions(packLoader);
    }
}
