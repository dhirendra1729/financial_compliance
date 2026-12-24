package com.kfs.api;

import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerRepository.ChainSummaryRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.AuditLedgerService.ChainVerificationResult;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.CustomerIdentityVaultService.DecryptedIdentity;
import com.kfs.privacy.CustomerIdentityVaultService.VaultedIdentityReceipt;
import com.kfs.privacy.KfsProofBundleService;
import com.kfs.privacy.KfsProofBundleService.KfsProofBundle;
import com.kfs.privacy.TesseraClient;
import com.kfs.privacy.TesseraClient.TesseraAnchorRow;
import com.kfs.privacy.TesseraClient.TesseraCheckpointResponse;
import com.kfs.privacy.TesseraClient.TesseraInclusionProofResponse;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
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

    public record EraseRequest(String token, LocalDate asOfDate) {}

    private final CustomerIdentityVaultService vaultService;
    private final AuditLedgerService ledgerService;
    private final AuditLedgerRepository ledgerRepository;
    private final TesseraClient tesseraClient;
    private final KfsProofBundleService kfsProofBundleService;

    public PrivacyVaultController(
            CustomerIdentityVaultService vaultService,
            AuditLedgerService ledgerService,
            AuditLedgerRepository ledgerRepository,
            TesseraClient tesseraClient,
            KfsProofBundleService kfsProofBundleService
    ) {
        this.vaultService = vaultService;
        this.ledgerService = ledgerService;
        this.ledgerRepository = ledgerRepository;
        this.tesseraClient = tesseraClient;
        this.kfsProofBundleService = kfsProofBundleService;
    }

    @PostMapping("/privacy/vault")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','DPO','ADMIN')")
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
    @PreAuthorize("hasAnyRole('DPO','ADMIN')")
    public DecryptedIdentity resolve(@PathVariable String token) {
        return vaultService.resolveIdentity(token);
    }

    @PostMapping("/privacy/vault/{token}/erase")
    @PreAuthorize("hasAnyRole('DPO','ADMIN')")
    public ResponseEntity<Map<String, String>> erase(
            @PathVariable String token,
            @RequestBody(required = false) EraseRequest req
    ) {
        // Always enforce retention strictly against server UTC clock (ignores caller asOfDate)
        vaultService.eraseVaultToken(token);
        return ResponseEntity.ok(Map.of("status", "CRYPTO_SHREDDED", "token", token));
    }

    @PostMapping("/privacy/vault/erase")
    @PreAuthorize("hasAnyRole('DPO','ADMIN')")
    public ResponseEntity<Map<String, String>> eraseByBody(@RequestBody EraseRequest req) {
        if (req == null || req.token() == null || req.token().isBlank()) {
            throw new IllegalArgumentException("token is required");
        }
        vaultService.eraseVaultToken(req.token().trim());
        return ResponseEntity.ok(Map.of("status", "CRYPTO_SHREDDED", "token", req.token().trim()));
    }

    @GetMapping("/audit/chains")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<ChainSummaryRow> listChains() {
        return ledgerRepository.listChainSummaries();
    }

    @GetMapping("/audit/chains/{chainId}/events")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<AuditEventRow> chainEvents(@PathVariable String chainId) {
        return ledgerRepository.findChainEvents(chainId);
    }

    @GetMapping("/audit/chains/{chainId}/verify")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ChainVerificationResult verifyChain(@PathVariable String chainId) {
        return ledgerService.verifyChain(chainId);
    }

    @PostMapping("/privacy/tessera/anchor/{chainId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','DPO','ADMIN')")
    public ResponseEntity<List<TesseraAnchorRow>> anchorChainToTessera(@PathVariable String chainId) {
        return ResponseEntity.status(HttpStatus.CREATED).body(tesseraClient.anchorChain(chainId));
    }

    @GetMapping("/privacy/tessera/checkpoint")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<TesseraCheckpointResponse> tesseraCheckpoint() {
        return ResponseEntity.ok(tesseraClient.fetchLatestCheckpoint());
    }

    @GetMapping("/privacy/tessera/proof/{eventId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<TesseraInclusionProofResponse> tesseraProof(@PathVariable UUID eventId) {
        return ResponseEntity.ok(tesseraClient.verifyInclusionProofForEvent(eventId));
    }

    @GetMapping("/privacy/tessera/bundles/{chainId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','AUDITOR','DPO','ADMIN')")
    public ResponseEntity<KfsProofBundle> exportKfsProofBundle(@PathVariable String chainId) {
        KfsProofBundle bundle = kfsProofBundleService.exportBundle(chainId);
        String filename = KfsProofBundleService.sanitizeFilename(chainId) + ".kfsproof.json";
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .body(bundle);
    }

    @GetMapping("/privacy/tessera/health")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public Map<String, Object> tesseraHealth() {
        return tesseraClient.health();
    }
}
