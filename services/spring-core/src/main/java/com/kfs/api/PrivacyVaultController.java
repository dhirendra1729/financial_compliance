package com.kfs.api;

import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.AuditLedgerService.ChainVerificationResult;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.CustomerIdentityVaultService.DecryptedIdentity;
import com.kfs.privacy.CustomerIdentityVaultService.VaultedIdentityReceipt;
import java.time.LocalDate;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class PrivacyVaultController {

    public record VaultIdentityRequest(
            String companyId,
            String rawCustomerId,
            String rawPiiJson,
            LocalDate legalRetentionUntil,
            Map<String, String> provenanceFields
    ) {}

    public record EraseRequest(LocalDate asOfDate) {}

    private final CustomerIdentityVaultService vaultService;
    private final AuditLedgerService ledgerService;

    public PrivacyVaultController(
            CustomerIdentityVaultService vaultService,
            AuditLedgerService ledgerService
    ) {
        this.vaultService = vaultService;
        this.ledgerService = ledgerService;
    }

    @PostMapping("/privacy/vault")
    public ResponseEntity<VaultedIdentityReceipt> vault(@RequestBody VaultIdentityRequest req) {
        return ResponseEntity.status(HttpStatus.CREATED).body(
                vaultService.vaultIdentity(
                        req.companyId(),
                        req.rawCustomerId(),
                        req.rawPiiJson(),
                        req.legalRetentionUntil(),
                        req.provenanceFields()
                )
        );
    }

    @GetMapping("/privacy/vault/{token}")
    public DecryptedIdentity resolve(@PathVariable String token) {
        return vaultService.resolveIdentity(token);
    }

    @PostMapping("/privacy/vault/{token}/erase")
    public ResponseEntity<Map<String, String>> erase(
            @PathVariable String token,
            @RequestBody(required = false) EraseRequest req
    ) {
        vaultService.erasePostRetention(token, req != null ? req.asOfDate() : LocalDate.now());
        return ResponseEntity.ok(Map.of("status", "CRYPTO_SHREDDED", "token", token));
    }

    @GetMapping("/audit/chains/{chainId}/verify")
    public ChainVerificationResult verifyChain(@PathVariable String chainId) {
        return ledgerService.verifyChain(chainId);
    }
}

