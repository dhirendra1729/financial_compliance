package com.kfs.packs;

import com.kfs.engine.math.DayCountConvention;
import com.kfs.engine.math.MathKernelRegistry;
import com.kfs.packs.Ed25519PackVerifier.VerificationResult;
import com.kfs.packs.Ed25519PackVerifier.VerifiedKey;
import com.kfs.packs.FactSchemaValidator.ValidatedSchema;
import com.kfs.packs.JurisdictionPackRepository.FactSchemaRecord;
import com.kfs.packs.JurisdictionPackRepository.JurisdictionPackRecord;
import com.kfs.packs.JurisdictionPackRepository.PackSigningKeyRecord;
import com.kfs.packs.JurisdictionPackRepository.TenantPackSubscriptionRecord;
import com.kfs.security.KfsSecurityContext;
import com.kfs.security.TenantContext;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Registry service for Ed25519 signing keys, Draft 2020-12 FactSchemas, signed .kfs-pack
 * manifests, and tenant pack subscriptions (GAP-13 & GAP-14).
 *
 * Enforces:
 *  - Active TenantContext (never 'GLOBAL') on all writes.
 *  - Explicit application-layer visibility checks for signing_key_id and fact_schema_id
 *    because PostgreSQL FK referential-integrity checks bypass RLS.
 *  - Zero manifest-to-column drift: every pack column must exactly match the signed JCS manifest.
 *  - Fail-closed revocation and key validity window enforcement.
 */
@Service
public class JurisdictionPackRegistryService {

    private static final Pattern SEMVER = Pattern.compile(
            "^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*)?(\\+[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*)?$");
    private static final Pattern COUNTRY_CODE = Pattern.compile("^[A-Z]{2}$");
    private static final Pattern SUBDIVISION_CODE = Pattern.compile("^[A-Z]{2}-[A-Z0-9]{1,3}$");
    private static final Pattern REGULATOR_CODE = Pattern.compile("^[A-Z0-9][A-Z0-9_-]{1,31}$");
    private static final Pattern CURRENCY_CODE = Pattern.compile("^[A-Z]{3}$");
    private static final Pattern LOCALE_PROFILE = Pattern.compile("^LOCALE-[A-Z0-9]+(-[A-Z0-9]+)*$");
    private static final Pattern MATH_KERNEL_ID = Pattern.compile("^[A-Z0-9][A-Z0-9_]{1,63}$");
    private static final Set<String> VALID_PACK_STATUSES = Set.of("VERIFIED", "DEPRECATED", "REVOKED");
    private static final int MAX_PAGE_SIZE = 200;

    public record RegisterSigningKeyCommand(
            String keyId,
            String algorithm,
            String publicKeyBase64,
            String issuer,
            Instant validFrom,
            Instant validUntil
    ) {}

    public record RegisterFactSchemaCommand(
            String schemaKey,
            String schemaVersion,
            String jsonSchema,
            String localeProfile,
            String currencyCode
    ) {}

    public record RegisterPackCommand(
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

    private final JurisdictionPackRepository repository;
    private final Ed25519PackVerifier packVerifier;
    private final FactSchemaValidator factSchemaValidator;
    private final MathKernelRegistry mathKernelRegistry;
    private final ObjectMapper objectMapper;

    public JurisdictionPackRegistryService(
            JurisdictionPackRepository repository,
            Ed25519PackVerifier packVerifier,
            FactSchemaValidator factSchemaValidator,
            MathKernelRegistry mathKernelRegistry,
            ObjectMapper objectMapper
    ) {
        this.repository = repository;
        this.packVerifier = packVerifier;
        this.factSchemaValidator = factSchemaValidator;
        this.mathKernelRegistry = mathKernelRegistry;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public PackSigningKeyRecord registerSigningKey(RegisterSigningKeyCommand cmd) {
        String tenantId = requireWritableTenantId();
        if (cmd == null) {
            throw new IllegalArgumentException("Signing key payload is required");
        }
        String keyId = requireNonBlank(cmd.keyId(), "keyId");
        String issuer = requireNonBlank(cmd.issuer(), "issuer");
        VerifiedKey verifiedKey = packVerifier.parseAndValidatePublicKey(cmd.algorithm(), cmd.publicKeyBase64());

        Instant validFrom = cmd.validFrom() != null ? cmd.validFrom() : Instant.now();
        if (cmd.validUntil() != null && !cmd.validUntil().isAfter(validFrom)) {
            throw new IllegalArgumentException("validUntil must be strictly after validFrom");
        }

        try {
            return repository.insertTenantSigningKey(
                    keyId,
                    Ed25519PackVerifier.ALGORITHM_ED25519,
                    verifiedKey.normalizedPublicKeyBase64(),
                    verifiedKey.keyFingerprintSha256(),
                    issuer,
                    tenantId,
                    validFrom,
                    cmd.validUntil()
            );
        } catch (DuplicateKeyException ex) {
            throw new IllegalStateException("Signing key ID or fingerprint already exists");
        }
    }

    public List<PackSigningKeyRecord> listVisibleSigningKeys(int limit, int offset) {
        requireReadableTenantId();
        return repository.listVisibleSigningKeys(clampLimit(limit), Math.max(0, offset));
    }

    @Transactional
    public PackSigningKeyRecord revokeSigningKey(String keyId) {
        String tenantId = requireWritableTenantId();
        String cleanKeyId = requireNonBlank(keyId, "keyId");
        PackSigningKeyRecord existing = repository.findVisibleSigningKeyByKeyId(cleanKeyId)
                .orElseThrow(() -> new IllegalArgumentException("Signing key not found"));
        return revokeExistingTenantKey(existing, tenantId);
    }

    @Transactional
    public PackSigningKeyRecord revokeSigningKeyByRowId(UUID keyRowId) {
        String tenantId = requireWritableTenantId();
        if (keyRowId == null) {
            throw new IllegalArgumentException("keyRowId is required");
        }
        PackSigningKeyRecord existing = repository.findVisibleSigningKeyByRowId(keyRowId)
                .orElseThrow(() -> new IllegalArgumentException("Signing key not found"));
        return revokeExistingTenantKey(existing, tenantId);
    }

    private PackSigningKeyRecord revokeExistingTenantKey(PackSigningKeyRecord existing, String tenantId) {
        if (!"TENANT".equals(existing.scope()) || !tenantId.equals(existing.tenantId())) {
            throw new AccessDeniedException("Cannot revoke a global or foreign-tenant signing key");
        }
        if ("REVOKED".equals(existing.status())) {
            return existing;
        }
        repository.revokeTenantSigningKeyByRowId(existing.keyRowId(), tenantId);
        return repository.findVisibleSigningKeyByRowId(existing.keyRowId()).orElseThrow();
    }

    @Transactional
    public FactSchemaRecord registerFactSchema(RegisterFactSchemaCommand cmd) {
        String tenantId = requireWritableTenantId();
        if (cmd == null) {
            throw new IllegalArgumentException("FactSchema payload is required");
        }
        String schemaKey = requireNonBlank(cmd.schemaKey(), "schemaKey");
        String schemaVersion = requirePattern(cmd.schemaVersion(), SEMVER, "schemaVersion");
        String localeProfile = requirePattern(cmd.localeProfile(), LOCALE_PROFILE, "localeProfile");
        String currencyCode = requirePattern(cmd.currencyCode(), CURRENCY_CODE, "currencyCode");

        ValidatedSchema validated = factSchemaValidator.validateSchemaDefinition(cmd.jsonSchema());
        try {
            return repository.insertTenantFactSchema(
                    tenantId,
                    schemaKey,
                    schemaVersion,
                    validated.canonicalJson(),
                    localeProfile,
                    currencyCode,
                    validated.sha256Hex()
            );
        } catch (DuplicateKeyException ex) {
            throw new IllegalStateException("FactSchema version already registered for this tenant");
        }
    }

    public List<FactSchemaRecord> listVisibleFactSchemas(int limit, int offset) {
        requireReadableTenantId();
        return repository.listVisibleFactSchemas(clampLimit(limit), Math.max(0, offset));
    }

    public Optional<FactSchemaRecord> getVisibleFactSchema(UUID schemaId) {
        requireReadableTenantId();
        if (schemaId == null) {
            throw new IllegalArgumentException("schemaId is required");
        }
        return repository.findVisibleFactSchema(schemaId);
    }

    @Transactional
    public JurisdictionPackRecord registerPack(RegisterPackCommand cmd) {
        String tenantId = requireWritableTenantId();
        if (cmd == null) {
            throw new IllegalArgumentException("Pack registration payload is required");
        }
        String packId = requireNonBlank(cmd.packId(), "packId");
        String packVersion = requirePattern(cmd.packVersion(), SEMVER, "packVersion");
        String countryCode = requirePattern(cmd.countryCode(), COUNTRY_CODE, "countryCode");
        String subdivisionCode = normalizeOptionalSubdivision(cmd.subdivisionCode());
        String regulatorCode = requirePattern(cmd.regulatorCode(), REGULATOR_CODE, "regulatorCode");
        String currencyCode = requirePattern(cmd.currencyCode(), CURRENCY_CODE, "currencyCode");
        String localeProfile = requirePattern(cmd.localeProfile(), LOCALE_PROFILE, "localeProfile");
        String mathKernelId = requirePattern(cmd.mathKernelId(), MATH_KERNEL_ID, "mathKernelId");
        if (!mathKernelRegistry.isSupported(mathKernelId)) {
            throw new IllegalArgumentException("Unsupported math_kernel_id: " + mathKernelId);
        }
        DayCountConvention dcc = DayCountConvention.fromCode(requireNonBlank(cmd.dayCountConvention(), "dayCountConvention"));
        if (cmd.effectiveDate() == null) {
            throw new IllegalArgumentException("effectiveDate is required");
        }
        if (cmd.factSchemaId() == null) {
            throw new IllegalArgumentException("factSchemaId is required");
        }
        if (cmd.rulesCount() < 0) {
            throw new IllegalArgumentException("rulesCount must be >= 0");
        }
        String signingKeyId = requireNonBlank(cmd.signingKeyId(), "signingKeyId");

        // Explicit FK visibility check (PostgreSQL FK RI checks bypass RLS)
        PackSigningKeyRecord key = repository.findVisibleSigningKeyByKeyId(signingKeyId)
                .orElseThrow(() -> new IllegalArgumentException("Signing key is not visible or does not exist"));
        assertSigningKeyActiveNow(key);

        // Explicit FK visibility check for fact_schema_id
        FactSchemaRecord schema = repository.findVisibleFactSchema(cmd.factSchemaId())
                .orElseThrow(() -> new IllegalArgumentException("FactSchema is not visible or does not exist"));
        if (!localeProfile.equals(schema.localeProfile()) || !currencyCode.equals(schema.currencyCode())) {
            throw new IllegalArgumentException("FactSchema locale_profile/currency_code does not match pack metadata");
        }

        // Cryptographic JCS + SHA-256 + Ed25519 verification
        VerificationResult verified = packVerifier.verify(
                key.algorithm(),
                key.publicKeyBase64(),
                key.keyFingerprintSha256(),
                cmd.manifestJcsJson(),
                cmd.manifestSha256(),
                cmd.signatureBase64()
        );

        // Enforce zero drift between signed manifest JSON and indexed DB columns
        verifyManifestMatchesColumns(
                verified.canonicalManifestJson(),
                tenantId,
                packId,
                packVersion,
                countryCode,
                subdivisionCode,
                regulatorCode,
                currencyCode,
                localeProfile,
                mathKernelId,
                dcc.name(),
                cmd.effectiveDate(),
                cmd.rulesCount(),
                schema.schemaSha256()
        );

        try {
            return repository.insertTenantPack(
                    packId,
                    packVersion,
                    tenantId,
                    countryCode,
                    subdivisionCode,
                    regulatorCode,
                    currencyCode,
                    localeProfile,
                    mathKernelId,
                    dcc.name(),
                    cmd.effectiveDate(),
                    schema.factSchemaId(),
                    verified.canonicalManifestJson(),
                    verified.manifestSha256(),
                    verified.canonicalSignatureBase64(),
                    key.keyRowId(),
                    key.keyId(),
                    cmd.rulesCount()
            );
        } catch (DuplicateKeyException ex) {
            throw new IllegalStateException("Jurisdiction pack version already registered for this tenant");
        }
    }

    public List<JurisdictionPackRecord> listVisiblePacks(int limit, int offset) {
        requireReadableTenantId();
        return repository.listVisiblePacks(clampLimit(limit), Math.max(0, offset));
    }

    public Optional<JurisdictionPackRecord> getVisiblePack(UUID packRowId) {
        requireReadableTenantId();
        if (packRowId == null) {
            throw new IllegalArgumentException("packRowId is required");
        }
        return repository.findVisiblePack(packRowId);
    }

    @Transactional
    public JurisdictionPackRecord updatePackStatus(UUID packRowId, String newStatus) {
        String tenantId = requireWritableTenantId();
        if (packRowId == null) {
            throw new IllegalArgumentException("packRowId is required");
        }
        String status = requireNonBlank(newStatus, "packStatus");
        if (!VALID_PACK_STATUSES.contains(status)) {
            throw new IllegalArgumentException("Invalid packStatus (expected VERIFIED, DEPRECATED, or REVOKED)");
        }
        JurisdictionPackRecord existing = repository.findVisiblePack(packRowId)
                .orElseThrow(() -> new IllegalArgumentException("Jurisdiction pack not found"));
        if (!"TENANT".equals(existing.scope()) || !tenantId.equals(existing.tenantId())) {
            throw new AccessDeniedException("Cannot modify status of a global or foreign-tenant jurisdiction pack");
        }
        if ("REVOKED".equals(existing.packStatus()) && !"REVOKED".equals(status)) {
            throw new IllegalStateException("Revoked jurisdiction pack cannot be reactivated");
        }
        repository.updateTenantPackStatus(packRowId, tenantId, status);
        return repository.findVisiblePack(packRowId).orElseThrow();
    }

    public List<TenantPackSubscriptionRecord> listSubscriptions(int limit, int offset) {
        requireReadableTenantId();
        return repository.listSubscriptions(clampLimit(limit), Math.max(0, offset));
    }

    @Transactional
    public TenantPackSubscriptionRecord upsertSubscription(UUID packRowId, boolean enabled) {
        String tenantId = requireWritableTenantId();
        if (packRowId == null) {
            throw new IllegalArgumentException("packRowId is required");
        }
        JurisdictionPackRecord pack = repository.findVisiblePack(packRowId)
                .orElseThrow(() -> new IllegalArgumentException("Jurisdiction pack is not visible or does not exist"));
        if (enabled) {
            if (!"VERIFIED".equals(pack.packStatus())) {
                throw new IllegalStateException("Only VERIFIED jurisdiction packs can be enabled");
            }
            PackSigningKeyRecord key = repository.findVisibleSigningKeyByRowId(pack.signingKeyRowId())
                    .orElseThrow(() -> new IllegalStateException("Pack signing key is not visible or does not exist"));
            assertSigningKeyActiveNow(key);
        }
        String actor = KfsSecurityContext.currentSubjectOrFallback("system");
        return repository.upsertSubscription(
                tenantId,
                pack.packRowId(),
                pack.packId(),
                pack.packVersion(),
                enabled,
                actor
        );
    }

    @Transactional
    public boolean deleteSubscription(UUID subscriptionId) {
        String tenantId = requireWritableTenantId();
        if (subscriptionId == null) {
            throw new IllegalArgumentException("subscriptionId is required");
        }
        return repository.deleteSubscription(subscriptionId, tenantId) > 0;
    }

    private static void assertSigningKeyActiveNow(PackSigningKeyRecord key) {
        if (!"ACTIVE".equals(key.status())) {
            throw new IllegalStateException("Signing key is not ACTIVE");
        }
        Instant now = Instant.now();
        if (key.validFrom() != null && now.isBefore(key.validFrom())) {
            throw new IllegalStateException("Signing key is not yet valid");
        }
        if (key.validUntil() != null && !now.isBefore(key.validUntil())) {
            throw new IllegalStateException("Signing key has expired");
        }
    }

    private void verifyManifestMatchesColumns(
            String canonicalManifestJson,
            String tenantId,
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
            int rulesCount,
            String expectedSchemaSha256
    ) {
        JsonNode root;
        try {
            root = objectMapper.readTree(canonicalManifestJson);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Failed to parse verified manifest JSON");
        }
        if (root == null || !root.isObject()) {
            throw new IllegalArgumentException("Manifest JSON root must be an object");
        }

        JsonNode scopeNode = root.get("scope");
        if (scopeNode != null) {
            if (!scopeNode.isTextual() || !"TENANT".equals(scopeNode.asText())) {
                throw new IllegalArgumentException("Manifest field 'scope' does not match TENANT scope");
            }
        }
        JsonNode tenantIdNode = root.get("tenant_id");
        if (tenantIdNode != null) {
            if (!tenantIdNode.isTextual() || !tenantId.equals(tenantIdNode.asText())) {
                throw new IllegalArgumentException("Manifest field 'tenant_id' does not match active tenant");
            }
        }

        assertManifestEquals(root, "pack_id", packId);
        assertManifestEquals(root, "pack_version", packVersion);
        assertManifestEquals(root, "country_code", countryCode);
        assertManifestEquals(root, "regulator_code", regulatorCode);
        assertManifestEquals(root, "currency_code", currencyCode);
        assertManifestEquals(root, "locale_profile", localeProfile);
        assertManifestEquals(root, "math_kernel_id", mathKernelId);
        assertManifestEquals(root, "day_count_convention", dayCountConvention);
        assertManifestEquals(root, "effective_date", effectiveDate.toString());

        JsonNode subNode = root.get("subdivision_code");
        String manifestSub = null;
        if (subNode != null && !subNode.isNull()) {
            if (!subNode.isTextual()) {
                throw new IllegalArgumentException("Manifest field 'subdivision_code' must be a string or null");
            }
            manifestSub = subNode.asText();
            if (manifestSub.isBlank()) {
                manifestSub = null;
            }
        }
        if (subdivisionCode == null ? manifestSub != null : !subdivisionCode.equals(manifestSub)) {
            throw new IllegalArgumentException("Manifest field 'subdivision_code' does not match request column");
        }

        JsonNode rulesCountNode = root.get("rules_count");
        if (rulesCountNode == null || !rulesCountNode.isInt() || rulesCountNode.asInt() != rulesCount) {
            throw new IllegalArgumentException("Manifest field 'rules_count' does not match request column");
        }
        JsonNode rulesArray = root.get("rules");
        if (rulesCount > 0) {
            if (rulesArray == null || !rulesArray.isArray() || rulesArray.size() != rulesCount) {
                throw new IllegalArgumentException("Manifest 'rules' array must be present and match 'rules_count'");
            }
        } else if (rulesArray != null && (!rulesArray.isArray() || rulesArray.size() != 0)) {
            throw new IllegalArgumentException("Manifest 'rules' array length does not match 'rules_count'");
        }

        JsonNode schemaShaNode = root.get("fact_schema_sha256");
        if (schemaShaNode == null || !schemaShaNode.isTextual()) {
            throw new IllegalArgumentException("Manifest field 'fact_schema_sha256' is required and must be a string");
        }
        String manifestSchemaSha = schemaShaNode.asText();
        boolean matches = MessageDigest.isEqual(
                expectedSchemaSha256.getBytes(StandardCharsets.UTF_8),
                manifestSchemaSha.getBytes(StandardCharsets.UTF_8)
        );
        if (!matches) {
            throw new IllegalArgumentException("Manifest 'fact_schema_sha256' does not match referenced FactSchema");
        }
    }

    private static void assertManifestEquals(JsonNode root, String fieldName, String expectedValue) {
        JsonNode node = root.get(fieldName);
        if (node == null || !node.isTextual() || !expectedValue.equals(node.asText())) {
            throw new IllegalArgumentException("Manifest field '" + fieldName + "' does not match request column");
        }
    }

    private static String requireReadableTenantId() {
        return requireNonBlank(TenantContext.requireCurrent().tenantId(), "tenantId");
    }

    private static String requireWritableTenantId() {
        String tenantId = requireReadableTenantId();
        if ("GLOBAL".equals(tenantId)) {
            throw new AccessDeniedException("GLOBAL scope is read-only for tenant operations");
        }
        return tenantId;
    }

    private static String normalizeOptionalSubdivision(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return requirePattern(value, SUBDIVISION_CODE, "subdivisionCode");
    }

    private static String requireNonBlank(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " must not be blank");
        }
        return value.trim();
    }

    private static String requirePattern(String value, Pattern pattern, String fieldName) {
        String clean = requireNonBlank(value, fieldName);
        if (!pattern.matcher(clean).matches()) {
            throw new IllegalArgumentException("Invalid format for " + fieldName);
        }
        return clean;
    }

    private static int clampLimit(int limit) {
        if (limit <= 0) {
            return 50;
        }
        return Math.min(limit, MAX_PAGE_SIZE);
    }
}
