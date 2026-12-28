package com.kfs.agent;

import com.kfs.agent.AgentApprovalTokenService.ApprovalClaims;
import com.kfs.agent.AgentApprovalTokenService.IssuedApproval;
import com.kfs.agent.AgentAttachmentStore.StoredAttachment;
import com.kfs.agent.AgentDtos.AgentApproveRequest;
import com.kfs.agent.AgentDtos.AgentTurnRequest;
import com.kfs.agent.AgentDtos.AgentTurnResponse;
import com.kfs.agent.AgentDtos.ChatTurn;
import com.kfs.agent.AgentDtos.DeepLink;
import com.kfs.agent.AgentDtos.PendingApproval;
import com.kfs.agent.AgentDtos.ToolExecutionResult;
import com.kfs.agent.AgentDtos.ToolSpec;
import com.kfs.agent.AgentDtos.ToolTraceStep;
import com.kfs.client.PythonLlmClient;
import com.kfs.client.PythonLlmClient.AgentAttachmentSummary;
import com.kfs.client.PythonLlmClient.AgentDeepLink;
import com.kfs.client.PythonLlmClient.AgentHistoryTurn;
import com.kfs.client.PythonLlmClient.AgentObservation;
import com.kfs.client.PythonLlmClient.AgentStepRequest;
import com.kfs.client.PythonLlmClient.AgentStepResponse;
import com.kfs.client.PythonLlmClient.AgentToolSchema;
import com.kfs.security.KfsPrincipal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;

/**
 * Bounded ReAct orchestrator for the Compliance Agent (max 5 tool steps per turn).
 * Auto-executes READ_ONLY tools; pauses mutating tools behind HMAC-SHA256 signed approval tokens.
 */
@Service
public class AgentOrchestratorService {

    public static final int MAX_STEPS = 5;
    public static final int MAX_DEEP_LINKS = 6;
    public static final String MODE_AGENT_CONFIRM_WRITES = "AGENT_CONFIRM_WRITES";
    public static final String MODE_ASK_ONLY = "ASK_ONLY";

    private static final Logger log = LoggerFactory.getLogger(AgentOrchestratorService.class);

    private final AgentToolRegistry registry;
    private final AgentToolExecutor executor;
    private final AgentApprovalTokenService approvalTokenService;
    private final AgentAttachmentStore attachmentStore;
    private final PythonLlmClient pythonLlmClient;

    public AgentOrchestratorService(
            AgentToolRegistry registry,
            AgentToolExecutor executor,
            AgentApprovalTokenService approvalTokenService,
            AgentAttachmentStore attachmentStore,
            PythonLlmClient pythonLlmClient
    ) {
        this.registry = registry;
        this.executor = executor;
        this.approvalTokenService = approvalTokenService;
        this.attachmentStore = attachmentStore;
        this.pythonLlmClient = pythonLlmClient;
    }

    public AgentTurnResponse runTurn(KfsPrincipal principal, AgentTurnRequest req, StoredAttachment attachment) {
        if (req == null || req.message() == null || req.message().isBlank()) {
            throw new IllegalArgumentException("message must not be blank");
        }
        String mode = normalizeMode(req.mode());
        List<AgentHistoryTurn> history = toLlmHistory(req.history());
        List<ToolSpec> allowedSpecs = registry.toolsForPrincipal(principal);
        List<AgentToolSchema> llmTools = registry.toLlmSchemas(allowedSpecs);
        AgentAttachmentSummary attachmentSummary = attachment != null ? attachment.toSummary() : null;

        List<AgentObservation> observations = new ArrayList<>();
        List<ToolTraceStep> traceSteps = new ArrayList<>();
        Map<String, DeepLink> deepLinks = new LinkedHashMap<>();
        String lastReasoning = "";
        String modelUsed = "unknown";
        boolean keepAttachment = false;

        try {
            for (int step = 0; step < MAX_STEPS; step++) {
                AgentStepResponse llmRes;
                try {
                    llmRes = pythonLlmClient.agentStep(new AgentStepRequest(
                            req.message().trim(),
                            mode,
                            principal.tenantId(),
                            principal.primaryRole(),
                            history,
                            attachmentSummary,
                            llmTools,
                            observations
                    ));
                } catch (RestClientException ex) {
                    log.warn("Python agent planner call failed: {}", ex.getMessage());
                    return new AgentTurnResponse(
                            "ERROR",
                            "The compliance agent planner is currently unavailable. Please try again shortly.",
                            lastReasoning,
                            modelUsed,
                            traceSteps,
                            null,
                            List.copyOf(deepLinks.values()),
                            List.of()
                    );
                }

                if (llmRes == null) {
                    return new AgentTurnResponse(
                            "ERROR",
                            "The compliance agent planner returned an empty response.",
                            lastReasoning,
                            modelUsed,
                            traceSteps,
                            null,
                            List.copyOf(deepLinks.values()),
                            List.of()
                    );
                }

                if (llmRes.modelUsed() != null && !llmRes.modelUsed().isBlank()) {
                    modelUsed = llmRes.modelUsed();
                }
                if (llmRes.reasoning() != null && !llmRes.reasoning().isBlank()) {
                    lastReasoning = llmRes.reasoning();
                }
                mergeLlmLinks(deepLinks, llmRes.deepLinks());

                if (!"call_tool".equals(llmRes.action())) {
                    String answer = (llmRes.answer() != null && !llmRes.answer().isBlank())
                            ? llmRes.answer()
                            : "Completed.";
                    return new AgentTurnResponse(
                            "COMPLETED",
                            answer,
                            lastReasoning,
                            modelUsed,
                            traceSteps,
                            null,
                            limitLinks(deepLinks),
                            safeFollowUps(llmRes.suggestedFollowUps())
                    );
                }

                String toolName = llmRes.toolName();
                Map<String, Object> toolArgs = llmRes.arguments() != null ? llmRes.arguments() : Map.of();
                Optional<ToolSpec> specOpt = registry.findTool(toolName);

                if (specOpt.isEmpty() || !specOpt.get().isAllowedFor(principal.roles())) {
                    String msg = specOpt.isEmpty()
                            ? "Unknown tool requested: " + toolName
                            : "Tool '" + toolName + "' is forbidden for role " + principal.primaryRole();
                    observations.add(new AgentObservation(
                            toolName != null ? toolName : "unknown",
                            toolArgs,
                            false,
                            msg
                    ));
                    traceSteps.add(new ToolTraceStep(
                            toolName != null ? toolName : "unknown",
                            specOpt.map(s -> s.riskLevel().name()).orElse("UNKNOWN"),
                            toolArgs,
                            false,
                            0L,
                            msg
                    ));
                    continue;
                }

                ToolSpec spec = specOpt.get();
                if (spec.isMutating()) {
                    String attachmentId = attachment != null ? attachment.attachmentId() : null;
                    String attachmentFilename = attachment != null ? attachment.filename() : null;
                    IssuedApproval issued = approvalTokenService.issueToken(
                            principal.tenantId(),
                            principal.subject(),
                            spec.name(),
                            toolArgs,
                            attachmentId
                    );
                    PendingApproval pending = new PendingApproval(
                            issued.token(),
                            spec.name(),
                            spec.category(),
                            spec.riskLevel().name(),
                            toolArgs,
                            lastReasoning,
                            issued.expiresAt(),
                            attachmentFilename
                    );
                    keepAttachment = attachment != null;
                    addLink(deepLinks, new DeepLink(spec.defaultRouteLabel(), spec.defaultRoute(), null));

                    if (MODE_ASK_ONLY.equals(mode)) {
                        String explanation = (llmRes.answer() != null && !llmRes.answer().isBlank())
                                ? llmRes.answer()
                                : "Ask-Only mode will not run mutating action '" + spec.name()
                                        + "' automatically. You may review and explicitly approve it below.";
                        return new AgentTurnResponse(
                                "COMPLETED",
                                explanation,
                                lastReasoning,
                                modelUsed,
                                traceSteps,
                                pending,
                                limitLinks(deepLinks),
                                safeFollowUps(llmRes.suggestedFollowUps())
                        );
                    }

                    String prompt = (llmRes.answer() != null && !llmRes.answer().isBlank())
                            ? llmRes.answer()
                            : "Approval required before executing '" + spec.name() + "' (" + spec.riskLevel().name() + ").";
                    return new AgentTurnResponse(
                            "AWAITING_APPROVAL",
                            prompt,
                            lastReasoning,
                            modelUsed,
                            traceSteps,
                            pending,
                            limitLinks(deepLinks),
                            safeFollowUps(llmRes.suggestedFollowUps())
                    );
                }

                long startMs = System.currentTimeMillis();
                ToolExecutionResult result = executor.execute(principal, spec.name(), toolArgs, null);
                long latencyMs = Math.max(0L, System.currentTimeMillis() - startMs);

                observations.add(new AgentObservation(spec.name(), toolArgs, result.ok(), result.summary()));
                traceSteps.add(new ToolTraceStep(
                        spec.name(),
                        spec.riskLevel().name(),
                        toolArgs,
                        result.ok(),
                        latencyMs,
                        result.summary()
                ));
                mergeLinks(deepLinks, result.deepLinks());
            }

            return new AgentTurnResponse(
                    "COMPLETED",
                    synthesizeFallbackSummary(traceSteps),
                    lastReasoning,
                    modelUsed,
                    traceSteps,
                    null,
                    limitLinks(deepLinks),
                    List.of()
            );
        } finally {
            if (attachment != null && !keepAttachment) {
                attachmentStore.evict(attachment.attachmentId(), principal.tenantId(), principal.subject());
            }
        }
    }

    public AgentTurnResponse handleApproval(KfsPrincipal principal, AgentApproveRequest req) {
        if (req == null || req.approvalToken() == null || req.approvalToken().isBlank()) {
            throw new IllegalArgumentException("approvalToken is required");
        }
        String mode = normalizeMode(req.mode());
        ApprovalClaims claims = approvalTokenService.verifyAndConsume(
                req.approvalToken(),
                principal.tenantId(),
                principal.subject()
        );

        if (!req.approve()) {
            if (claims.attachmentId() != null) {
                attachmentStore.evict(claims.attachmentId(), principal.tenantId(), principal.subject());
            }
            return new AgentTurnResponse(
                    "CANCELLED",
                    "Action '" + claims.toolName() + "' was cancelled. No changes were applied.",
                    "User declined pending write approval.",
                    "deterministic",
                    List.of(),
                    null,
                    List.of(),
                    List.of()
            );
        }

        Optional<ToolSpec> specOpt = registry.findTool(claims.toolName());
        if (specOpt.isEmpty() || !specOpt.get().isAllowedFor(principal.roles())) {
            if (claims.attachmentId() != null) {
                attachmentStore.evict(claims.attachmentId(), principal.tenantId(), principal.subject());
            }
            return new AgentTurnResponse(
                    "ERROR",
                    "Action '" + claims.toolName() + "' is no longer permitted for role " + principal.primaryRole() + ".",
                    "RBAC re-check blocked execution.",
                    "deterministic",
                    List.of(),
                    null,
                    List.of(),
                    List.of()
            );
        }

        ToolSpec spec = specOpt.get();
        Map<String, Object> signedArgs = approvalTokenService.decodeSignedArguments(claims);
        StoredAttachment attachment = claims.attachmentId() != null
                ? attachmentStore.consume(claims.attachmentId(), principal.tenantId(), principal.subject()).orElse(null)
                : null;

        long startMs = System.currentTimeMillis();
        ToolExecutionResult result = executor.execute(principal, spec.name(), signedArgs, attachment);
        long latencyMs = Math.max(0L, System.currentTimeMillis() - startMs);

        ToolTraceStep step = new ToolTraceStep(
                spec.name(),
                spec.riskLevel().name(),
                signedArgs,
                result.ok(),
                latencyMs,
                result.summary()
        );
        Map<String, DeepLink> deepLinks = new LinkedHashMap<>();
        mergeLinks(deepLinks, result.deepLinks());

        AgentObservation obs = new AgentObservation(spec.name(), signedArgs, result.ok(), result.summary());
        String answer;
        String reasoning = "Executed user-approved action '" + spec.name() + "'.";
        String modelUsed = "deterministic";
        List<String> followUps = List.of();

        try {
            AgentStepResponse synth = pythonLlmClient.agentStep(new AgentStepRequest(
                    "Summarize the outcome of the approved action '" + spec.name() + "' for the user.",
                    mode,
                    principal.tenantId(),
                    principal.primaryRole(),
                    toLlmHistory(req.history()),
                    null,
                    List.of(),
                    List.of(obs)
            ));
            if (synth != null) {
                if (synth.modelUsed() != null && !synth.modelUsed().isBlank()) {
                    modelUsed = synth.modelUsed();
                }
                if (synth.reasoning() != null && !synth.reasoning().isBlank()) {
                    reasoning = synth.reasoning();
                }
                mergeLlmLinks(deepLinks, synth.deepLinks());
                followUps = safeFollowUps(synth.suggestedFollowUps());
                answer = (synth.answer() != null && !synth.answer().isBlank())
                        ? synth.answer()
                        : defaultOutcomeMessage(spec.name(), result);
            } else {
                answer = defaultOutcomeMessage(spec.name(), result);
            }
        } catch (RestClientException ex) {
            log.warn("Post-approval synthesis failed, using deterministic summary: {}", ex.getMessage());
            answer = defaultOutcomeMessage(spec.name(), result);
        }

        return new AgentTurnResponse(
                result.ok() ? "COMPLETED" : "ERROR",
                answer,
                reasoning,
                modelUsed,
                List.of(step),
                null,
                limitLinks(deepLinks),
                followUps
        );
    }

    private static String normalizeMode(String rawMode) {
        if (rawMode == null || rawMode.isBlank()) {
            return MODE_AGENT_CONFIRM_WRITES;
        }
        String norm = rawMode.trim().toUpperCase(Locale.ROOT);
        if (MODE_ASK_ONLY.equals(norm)) {
            return MODE_ASK_ONLY;
        }
        return MODE_AGENT_CONFIRM_WRITES;
    }

    private static List<AgentHistoryTurn> toLlmHistory(List<ChatTurn> history) {
        if (history == null || history.isEmpty()) {
            return List.of();
        }
        List<AgentHistoryTurn> out = new ArrayList<>();
        for (ChatTurn turn : history) {
            if (turn == null || turn.role() == null || turn.content() == null || turn.content().isBlank()) {
                continue;
            }
            out.add(new AgentHistoryTurn(turn.role().trim(), turn.content().trim()));
        }
        return out;
    }

    private static void mergeLinks(Map<String, DeepLink> target, List<DeepLink> incoming) {
        if (incoming == null) {
            return;
        }
        for (DeepLink link : incoming) {
            addLink(target, link);
        }
    }

    private static void mergeLlmLinks(Map<String, DeepLink> target, List<AgentDeepLink> incoming) {
        if (incoming == null) {
            return;
        }
        for (AgentDeepLink link : incoming) {
            if (link != null && link.route() != null && link.label() != null) {
                addLink(target, DeepLink.fromLlm(link));
            }
        }
    }

    private static void addLink(Map<String, DeepLink> target, DeepLink link) {
        if (link == null || link.route() == null || link.label() == null || target.size() >= MAX_DEEP_LINKS) {
            return;
        }
        String key = link.route() + "|" + (link.entityId() != null ? link.entityId() : "");
        target.putIfAbsent(key, link);
    }

    private static List<DeepLink> limitLinks(Map<String, DeepLink> target) {
        return List.copyOf(target.values());
    }

    private static List<String> safeFollowUps(List<String> incoming) {
        if (incoming == null) {
            return List.of();
        }
        return incoming.stream()
                .filter(s -> s != null && !s.isBlank())
                .limit(4)
                .toList();
    }

    private static String defaultOutcomeMessage(String toolName, ToolExecutionResult result) {
        if (result.ok()) {
            return "Approved action '" + toolName + "' succeeded: " + result.summary();
        }
        return "Approved action '" + toolName + "' failed (" + result.errorCode() + "): " + result.summary();
    }

    private static String synthesizeFallbackSummary(List<ToolTraceStep> steps) {
        if (steps.isEmpty()) {
            return "I reached the maximum step limit before reaching a final answer.";
        }
        ToolTraceStep last = steps.getLast();
        return "Reached maximum step limit (" + MAX_STEPS + "). Last tool '" + last.toolName()
                + "' returned: " + last.summary();
    }
}
