package com.kfs;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kfs.api.ApiExceptionHandler;
import com.kfs.api.WebhookController;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.KfsJwtAuthenticationConverter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantRequestFilter;
import com.kfs.webhooks.WebhookOutboxWorker;
import com.kfs.webhooks.WebhookService;
import com.kfs.webhooks.WebhookService.DeliveryDto;
import com.kfs.webhooks.WebhookService.SubscriptionDto;
import com.kfs.webhooks.WebhookService.SubscriptionWithSecretDto;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(controllers = WebhookController.class)
@Import({
        SecurityConfig.class,
        KfsAuthProperties.class,
        DevJwtService.class,
        KfsJwtAuthenticationConverter.class,
        TenantRequestFilter.class,
        ApiExceptionHandler.class
})
@TestPropertySource(properties = {
        "kfs.auth.mode=dev",
        "kfs.auth.dev-jwt-secret=test-webhook-web-hs256-jwt-secret-at-least-32-bytes",
        "kfs.rate-limit.enabled=false"
})
class WebhookWebTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DevJwtService devJwtService;

    @MockitoBean
    private WebhookService webhookService;

    @MockitoBean
    private WebhookOutboxWorker outboxWorker;

    @Test
    void enforcesRbacAndMasksSecretsOnGet() throws Exception {
        UUID subId = UUID.randomUUID();
        UUID deliveryId = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-27T18:00:00Z");

        SubscriptionDto subDto = new SubscriptionDto(
                subId, "Primary LOS Hook", "https://hooks.example.com/kfs",
                List.of("decision.blocked"), "whsec_abcdef...", "ACTIVE",
                "admin-1", now, now, null
        );
        when(webhookService.createSubscription(any()))
                .thenReturn(new SubscriptionWithSecretDto(subDto, "whsec_onetime_secret_value"));
        when(webhookService.listSubscriptions(anyBoolean(), anyInt(), anyInt()))
                .thenReturn(List.of(subDto));
        when(webhookService.replayDeadLetter(eq(deliveryId)))
                .thenReturn(new DeliveryDto(
                        deliveryId, subId, UUID.randomUUID(), "decision.blocked",
                        "{}", "PENDING", 0, 8, now, null, null, null, null, now, now
                ));

        String viewerJwt = devJwtService.issueToken("viewer-1", "TENANT_A", List.of("VIEWER"), "Viewer").token();
        String analystJwt = devJwtService.issueToken("analyst-1", "TENANT_A", List.of("ANALYST"), "Analyst").token();
        String approverJwt = devJwtService.issueToken("approver-1", "TENANT_A", List.of("APPROVER"), "Approver").token();
        String adminJwt = devJwtService.issueToken("admin-1", "TENANT_A", List.of("ADMIN"), "Admin").token();

        // Unauthenticated -> 401
        mockMvc.perform(get("/api/v2/webhooks/subscriptions"))
                .andExpect(status().isUnauthorized());

        // VIEWER can list subscriptions, and response contains NO plaintext signingSecret
        mockMvc.perform(get("/api/v2/webhooks/subscriptions")
                        .header("Authorization", "Bearer " + viewerJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].secretPrefix").value("whsec_abcdef..."))
                .andExpect(jsonPath("$[0].signingSecret").doesNotExist());

        // ANALYST cannot create or delete subscriptions
        mockMvc.perform(post("/api/v2/webhooks/subscriptions")
                        .header("Authorization", "Bearer " + analystJwt)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"H\",\"targetUrl\":\"https://hooks.example.com/kfs\",\"eventTypes\":[\"decision.blocked\"]}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(delete("/api/v2/webhooks/subscriptions/" + subId)
                        .header("Authorization", "Bearer " + analystJwt))
                .andExpect(status().isForbidden());

        // ADMIN can create subscription and receives one-time signingSecret
        mockMvc.perform(post("/api/v2/webhooks/subscriptions")
                        .header("Authorization", "Bearer " + adminJwt)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Primary LOS Hook\",\"targetUrl\":\"https://hooks.example.com/kfs\",\"eventTypes\":[\"decision.blocked\"]}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.signingSecret").value("whsec_onetime_secret_value"));

        // APPROVER can replay DLQ
        mockMvc.perform(post("/api/v2/webhooks/dlq/" + deliveryId + "/replay")
                        .header("Authorization", "Bearer " + approverJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING"));
    }
}
