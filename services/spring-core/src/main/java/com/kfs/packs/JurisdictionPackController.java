package com.kfs.packs;

import com.kfs.packs.JurisdictionPackRegistryService.RegisterFactSchemaCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterPackCommand;
import com.kfs.packs.JurisdictionPackRegistryService.RegisterSigningKeyCommand;
import com.kfs.packs.JurisdictionPackRepository.FactSchemaRecord;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.JurisdictionPackRepository.PackSigningKeyRecord;
import com.kfs.packs.JurisdictionPackRepository.TenantPackSubscriptionRecord;
import com.kfs.packs.PackCatalogService.CatalogPackTemplate;
import com.kfs.packs.PackFixtureVerifier.FixtureVerificationReport;
import com.kfs.packs.PackFixtureVerifier.GoldenFixture;
import com.kfs.packs.PackInstallService.PackInstallResult;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST API for signed .kfs-pack registry, Ed25519 signing keys, Draft 2020-12 FactSchemas,
 * and tenant pack subscriptions (GAP-13 & GAP-14).
 *
 * Uses repository-standard RBAC roles from KfsSecurityContext:
 *  - Read: VIEWER, ANALYST, COMPLIANCE_OFFICER, APPROVER, ADMIN, AUDITOR, DPO
 *  - Mutate keys/schemas/packs: COMPLIANCE_OFFICER, ADMIN
 *  - Mutate subscriptions: COMPLIANCE_OFFICER, APPROVER, ADMIN
 */
@RestController
@RequestMapping("/api/v1/packs")
public class JurisdictionPackController {

    public record RegisterSigningKeyRequest(
            String keyId,
            String algorithm,
            String publicKeyBase64,
            String issuer,
            Instant validFrom,
            Instant validUntil
    ) {}

    public record RegisterFactSchemaRequest(
            String schemaKey,
            String schemaVersion,
            String jsonSchema,
            String localeProfile,
            String currencyCode
    ) {}

    public record RegisterPackRequest(
            String packId,
            String packVersion,
            String countryCode,
            String subdivisionCode,
            String regulatorCode,
            String currencyCode,
            String localeProfile,
            String mathKernelId,
            String dayCountConvention,
            LocalDate effectiveDate,
            UUID factSchemaId,
            String manifestJcsJson,
            String manifestSha256,
            String signatureBase64,
            String signingKeyId,
            int rulesCount
    ) {}

    public record UpdatePackStatusRequest(String packStatus) {}

    public record UpsertSubscriptionRequest(UUID packRowId, boolean enabled) {}

    public record PackFixturesRequest(List<GoldenFixture> fixtures) {}

    private final JurisdictionPackRegistryService registryService;
    private final PackInstallService packInstallService;
    private final PackCatalogService packCatalogService;

    public JurisdictionPackController(JurisdictionPackRegistryService registryService) {
        this(registryService, (PackInstallService) null, (PackCatalogService) null);
    }

    @Autowired
    public JurisdictionPackController(
            JurisdictionPackRegistryService registryService,
            ObjectProvider<PackInstallService> packInstallServiceProvider,
            ObjectProvider<PackCatalogService> packCatalogServiceProvider
    ) {
        this(
                registryService,
                packInstallServiceProvider != null ? packInstallServiceProvider.getIfAvailable() : null,
                packCatalogServiceProvider != null ? packCatalogServiceProvider.getIfAvailable() : null
        );
    }

    public JurisdictionPackController(
            JurisdictionPackRegistryService registryService,
            PackInstallService packInstallService
    ) {
        this(registryService, packInstallService, null);
    }

    public JurisdictionPackController(
            JurisdictionPackRegistryService registryService,
            PackInstallService packInstallService,
            PackCatalogService packCatalogService
    ) {
        this.registryService = registryService;
        this.packInstallService = packInstallService;
        this.packCatalogService = packCatalogService;
    }

    // ---- Signing keys ----

    @PostMapping("/keys")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public ResponseEntity<PackSigningKeyRecord> registerSigningKey(@RequestBody RegisterSigningKeyRequest req) {
        PackSigningKeyRecord created = registryService.registerSigningKey(new RegisterSigningKeyCommand(
                req.keyId(),
                req.algorithm(),
                req.publicKeyBase64(),
                req.issuer(),
                req.validFrom(),
                req.validUntil()
        ));
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/keys")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<PackSigningKeyRecord> listSigningKeys(
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return registryService.listVisibleSigningKeys(limit, offset);
    }

    @PostMapping("/keys/{keyId}/revoke")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public PackSigningKeyRecord revokeSigningKey(@PathVariable String keyId) {
        return registryService.revokeSigningKey(keyId);
    }

    // ---- Fact schemas ----

    @PostMapping("/schemas")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public ResponseEntity<FactSchemaRecord> registerFactSchema(@RequestBody RegisterFactSchemaRequest req) {
        FactSchemaRecord created = registryService.registerFactSchema(new RegisterFactSchemaCommand(
                req.schemaKey(),
                req.schemaVersion(),
                req.jsonSchema(),
                req.localeProfile(),
                req.currencyCode()
        ));
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/schemas")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<FactSchemaRecord> listFactSchemas(
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return registryService.listVisibleFactSchemas(limit, offset);
    }

    @GetMapping("/schemas/{schemaId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<FactSchemaRecord> getFactSchema(@PathVariable UUID schemaId) {
        return registryService.getVisibleFactSchema(schemaId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    // ---- Subscriptions (declared before /{packRowId} for explicit precedence) ----

    @GetMapping("/subscriptions")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<TenantPackSubscriptionRecord> listSubscriptions(
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return registryService.listSubscriptions(limit, offset);
    }

    @PostMapping("/subscriptions")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<TenantPackSubscriptionRecord> upsertSubscription(
            @RequestBody UpsertSubscriptionRequest req
    ) {
        TenantPackSubscriptionRecord sub = registryService.upsertSubscription(req.packRowId(), req.enabled());
        return ResponseEntity.ok(sub);
    }

    @DeleteMapping("/subscriptions/{subscriptionId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','ADMIN')")
    public ResponseEntity<Void> deleteSubscription(@PathVariable UUID subscriptionId) {
        boolean deleted = registryService.deleteSubscription(subscriptionId);
        return deleted ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    // ---- Catalog templates (declared before /{packRowId} for explicit precedence) ----

    @GetMapping("/catalog")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<CatalogPackTemplate> listCatalogTemplates() {
        if (packCatalogService == null) {
            throw new IllegalStateException("PackCatalogService is not configured");
        }
        return packCatalogService.listCatalogTemplates();
    }

    // ---- Packs ----

    @PostMapping("/register")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public ResponseEntity<JurisdictionPackRecord> registerPack(@RequestBody RegisterPackRequest req) {
        JurisdictionPackRecord created = registryService.registerPack(new RegisterPackCommand(
                req.packId(),
                req.packVersion(),
                req.countryCode(),
                req.subdivisionCode(),
                req.regulatorCode(),
                req.currencyCode(),
                req.localeProfile(),
                req.mathKernelId(),
                req.dayCountConvention(),
                req.effectiveDate(),
                req.factSchemaId(),
                req.manifestJcsJson(),
                req.manifestSha256(),
                req.signatureBase64(),
                req.signingKeyId(),
                req.rulesCount()
        ));
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public List<JurisdictionPackRecord> listPacks(
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "0") int offset
    ) {
        return registryService.listVisiblePacks(limit, offset);
    }

    @GetMapping("/{packRowId}")
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public ResponseEntity<JurisdictionPackRecord> getPack(@PathVariable UUID packRowId) {
        return registryService.getVisiblePack(packRowId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @PostMapping("/{packRowId}/status")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public JurisdictionPackRecord updatePackStatus(
            @PathVariable UUID packRowId,
            @RequestBody UpdatePackStatusRequest req
    ) {
        return registryService.updatePackStatus(packRowId, req.packStatus());
    }

    @PostMapping("/{packRowId}/verify-fixtures")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','APPROVER','AUDITOR','ADMIN')")
    public FixtureVerificationReport verifyPackFixtures(
            @PathVariable UUID packRowId,
            @RequestBody(required = false) PackFixturesRequest req
    ) {
        if (packInstallService == null) {
            throw new IllegalStateException("PackInstallService is not configured");
        }
        return packInstallService.verifyPackFixtures(packRowId, req != null ? req.fixtures() : List.of());
    }

    @PostMapping("/{packRowId}/install")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public PackInstallResult installPack(
            @PathVariable UUID packRowId,
            @RequestBody(required = false) PackFixturesRequest req
    ) {
        if (packInstallService == null) {
            throw new IllegalStateException("PackInstallService is not configured");
        }
        return packInstallService.installPack(packRowId, req != null ? req.fixtures() : List.of());
    }
}
