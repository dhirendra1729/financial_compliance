package com.kfs.api;

import com.kfs.webhooks.WebhookOutboxWorker;
import com.kfs.webhooks.WebhookOutboxWorker.DispatchSummary;
import com.kfs.webhooks.WebhookService;
import com.kfs.webhooks.WebhookService.CreateSubscriptionCommand;
import com.kfs.webhooks.WebhookService.DeliveryDto;
import com.kfs.webhooks.WebhookService.SubscriptionDto;
import com.kfs.webhooks.WebhookService.SubscriptionWithSecretDto;
import com.kfs.webhooks.WebhookService.UpdateSubscriptionCommand;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v2/webhooks")
public class WebhookController {

    public record CreateSubscriptionRequest(
            String name,
            String targetUrl,
            List<String> eventTypes
    ) {}

    public record UpdateSubscriptionRequest(
            String targetUrl,
            List<String> eventTypes,
            String status
    ) {}

    private final WebhookService webhookService;
    private final WebhookOutboxWorker outboxWorker;

    public WebhookController(WebhookService webhookService, WebhookOutboxWorker outboxWorker) {
        this.webhookService = webhookService;
        this.outboxWorker = outboxWorker;
    }

    @PostMapping("/subscriptions")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public ResponseEntity<SubscriptionWithSecretDto> createSubscription(@RequestBody CreateSubscriptionRequest req) {
        SubscriptionWithSecretDto created = webhookService.createSubscription(
                new CreateSubscriptionCommand(req.name(), req.targetUrl(), req.eventTypes())
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/subscriptions")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<SubscriptionDto> listSubscriptions(
            @RequestParam(defaultValue = "false") boolean includeDeleted,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return webhookService.listSubscriptions(includeDeleted, limit, offset);
    }

    @PatchMapping("/subscriptions/{subscriptionId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public SubscriptionDto updateSubscription(
            @PathVariable UUID subscriptionId,
            @RequestBody UpdateSubscriptionRequest req
    ) {
        return webhookService.updateSubscription(
                subscriptionId,
                new UpdateSubscriptionCommand(req.targetUrl(), req.eventTypes(), req.status())
        );
    }

    @DeleteMapping("/subscriptions/{subscriptionId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public SubscriptionDto deleteSubscription(@PathVariable UUID subscriptionId) {
        return webhookService.deleteSubscription(subscriptionId);
    }

    @PostMapping("/subscriptions/{subscriptionId}/rotate-secret")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public SubscriptionWithSecretDto rotateSecret(@PathVariable UUID subscriptionId) {
        return webhookService.rotateSecret(subscriptionId);
    }

    @GetMapping("/deliveries")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<DeliveryDto> listDeliveries(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) UUID subscriptionId,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return webhookService.listDeliveries(status, subscriptionId, limit, offset);
    }

    @GetMapping("/dlq")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<DeliveryDto> listDeadLetterQueue(
            @RequestParam(required = false) UUID subscriptionId,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return webhookService.listDeliveries("DEAD_LETTERED", subscriptionId, limit, offset);
    }

    @PostMapping("/dlq/{deliveryId}/replay")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public DeliveryDto replayDeadLetter(@PathVariable UUID deliveryId) {
        return webhookService.replayDeadLetter(deliveryId);
    }

    @PostMapping("/dispatch-now")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public DispatchSummary dispatchNow(@RequestParam(defaultValue = "25") int limit) {
        return outboxWorker.dispatchDueForCurrentTenant(limit);
    }
}

