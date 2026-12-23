package com.kfs.packs;

import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * JDBC repository for V14 jurisdiction pack tables under FORCE ROW LEVEL SECURITY.
 *
 * Strictly obeys V14 column-level grants and invariants:
 *  - kfs_app_user can ONLY insert scope='TENANT' with explicit tenant_id.
 *  - compliance.jurisdiction_packs.manifest_jcs_json is bound/read as raw TEXT (never JSONB).
 *  - UPDATE on pack_signing_keys touches only (status, valid_until, revoked_at).
 *  - UPDATE on jurisdiction_packs touches only (pack_status).
 *  - UPDATE on tenant_pack_subscriptions explicitly sets updated_at = now().
 */
@Repository
public class JurisdictionPackRepository {

    public record PackSigningKeyRecord(
            UUID keyRowId,
            String keyId,
            String algorithm,
            String publicKeyBase64,
            String keyFingerprintSha256,
            String issuer,
            String scope,
            String tenantId,
            String status,
            Instant validFrom,
            Instant validUntil,
            Instant createdAt,
            Instant revokedAt
    ) {}

    public record FactSchemaRecord(
            UUID factSchemaId,
            String scope,
            String tenantId,
            String schemaKey,
            String schemaVersion,
            String jsonSchema,
            String localeProfile,
            String currencyCode,
            String schemaSha256,
            Instant createdAt
    ) {}

    public record JurisdictionPackRecord(
            UUID packRowId,
            String packId,
            String packVersion,
            String scope,
            String tenantId,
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
            UUID signingKeyRowId,
            String signingKeyId,
            String packStatus,
            int rulesCount,
            Instant createdAt
    ) {}

    public record TenantPackSubscriptionRecord(
            UUID subscriptionId,
            String tenantId,
            UUID packRowId,
            String packId,
            String packVersion,
            boolean enabled,
            String subscribedBy,
            Instant subscribedAt,
            Instant updatedAt
    ) {}

    private final JdbcTemplate jdbc;

    public JurisdictionPackRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ---- Signing keys ----

    public PackSigningKeyRecord insertTenantSigningKey(
            String keyId,
            String algorithm,
            String publicKeyBase64,
            String keyFingerprintSha256,
            String issuer,
            String tenantId,
            Instant validFrom,
            Instant validUntil
    ) {
        return jdbc.queryForObject("""
                INSERT INTO compliance.pack_signing_keys (
                    key_id, algorithm, public_key_base64, key_fingerprint_sha256,
                    issuer, scope, tenant_id, status, valid_from, valid_until
                )
                VALUES (?, ?, ?, ?, ?, 'TENANT', ?, 'ACTIVE', COALESCE(?, now()), ?)
                RETURNING *
                """,
                this::mapSigningKey,
                keyId,
                algorithm,
                publicKeyBase64,
                keyFingerprintSha256,
                issuer,
                tenantId,
                toTimestamp(validFrom),
                toTimestamp(validUntil));
    }

    public List<PackSigningKeyRecord> listVisibleSigningKeys(int limit, int offset) {
        return jdbc.query("""
                SELECT * FROM compliance.pack_signing_keys
                ORDER BY created_at DESC, key_id ASC
                LIMIT ? OFFSET ?
                """, this::mapSigningKey, limit, offset);
    }

    public Optional<PackSigningKeyRecord> findVisibleSigningKeyByKeyId(String keyId) {
        List<PackSigningKeyRecord> rows = jdbc.query("""
                SELECT * FROM compliance.pack_signing_keys
                WHERE key_id = ?
                ORDER BY (tenant_id IS NULL) ASC, created_at DESC
                LIMIT 1
                """, this::mapSigningKey, keyId);
        return rows.stream().findFirst();
    }

    public Optional<PackSigningKeyRecord> findVisibleSigningKeyByRowId(UUID keyRowId) {
        List<PackSigningKeyRecord> rows = jdbc.query("""
                SELECT * FROM compliance.pack_signing_keys
                WHERE key_row_id = ?
                LIMIT 1
                """, this::mapSigningKey, keyRowId);
        return rows.stream().findFirst();
    }

    public int revokeTenantSigningKeyByRowId(UUID keyRowId, String tenantId) {
        // Respects V14/V15 column-level GRANT UPDATE (status, valid_until, revoked_at)
        return jdbc.update("""
                UPDATE compliance.pack_signing_keys
                SET status = 'REVOKED', revoked_at = now()
                WHERE key_row_id = ? AND scope = 'TENANT' AND tenant_id = ? AND status = 'ACTIVE'
                """, keyRowId, tenantId);
    }

    public int revokeTenantSigningKey(String keyId, String tenantId) {
        // Respects V14/V15 column-level GRANT UPDATE (status, valid_until, revoked_at)
        return jdbc.update("""
                UPDATE compliance.pack_signing_keys
                SET status = 'REVOKED', revoked_at = now()
                WHERE key_id = ? AND scope = 'TENANT' AND tenant_id = ? AND status = 'ACTIVE'
                """, keyId, tenantId);
    }

    // ---- Fact schemas ----

    public FactSchemaRecord insertTenantFactSchema(
            String tenantId,
            String schemaKey,
            String schemaVersion,
            String jsonSchema,
            String localeProfile,
            String currencyCode,
            String schemaSha256
    ) {
        return jdbc.queryForObject("""
                INSERT INTO compliance.fact_schemas (
                    scope, tenant_id, schema_key, schema_version,
                    json_schema, locale_profile, currency_code, schema_sha256
                )
                VALUES ('TENANT', ?, ?, ?, ?::jsonb, ?, ?, ?)
                RETURNING *
                """,
                this::mapFactSchema,
                tenantId, schemaKey, schemaVersion, jsonSchema, localeProfile, currencyCode, schemaSha256);
    }

    public List<FactSchemaRecord> listVisibleFactSchemas(int limit, int offset) {
        return jdbc.query("""
                SELECT * FROM compliance.fact_schemas
                ORDER BY created_at DESC, schema_key ASC, schema_version DESC
                LIMIT ? OFFSET ?
                """, this::mapFactSchema, limit, offset);
    }

    public Optional<FactSchemaRecord> findVisibleFactSchema(UUID factSchemaId) {
        List<FactSchemaRecord> rows = jdbc.query(
                "SELECT * FROM compliance.fact_schemas WHERE fact_schema_id = ?",
                this::mapFactSchema, factSchemaId);
        return rows.stream().findFirst();
    }

    // ---- Jurisdiction packs ----

    public JurisdictionPackRecord insertTenantPack(
            String packId,
            String packVersion,
            String tenantId,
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
            UUID signingKeyRowId,
            String signingKeyId,
            int rulesCount
    ) {
        // manifest_jcs_json is TEXT (never JSONB) to preserve exact Ed25519 signed bytes.
        return jdbc.queryForObject("""
                INSERT INTO compliance.jurisdiction_packs (
                    pack_id, pack_version, scope, tenant_id, country_code, subdivision_code,
                    regulator_code, currency_code, locale_profile, math_kernel_id,
                    day_count_convention, effective_date, fact_schema_id,
                    manifest_jcs_json, manifest_sha256, signature_base64,
                    signing_key_row_id, signing_key_id, pack_status, rules_count
                )
                VALUES (?, ?, 'TENANT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VERIFIED', ?)
                RETURNING *
                """,
                this::mapPack,
                packId,
                packVersion,
                tenantId,
                countryCode,
                subdivisionCode,
                regulatorCode,
                currencyCode,
                localeProfile,
                mathKernelId,
                dayCountConvention,
                Date.valueOf(effectiveDate),
                factSchemaId,
                manifestJcsJson,
                manifestSha256,
                signatureBase64,
                signingKeyRowId,
                signingKeyId,
                rulesCount);
    }

    public List<JurisdictionPackRecord> listVisiblePacks(int limit, int offset) {
        return jdbc.query("""
                SELECT * FROM compliance.jurisdiction_packs
                ORDER BY effective_date DESC, created_at DESC, pack_id ASC
                LIMIT ? OFFSET ?
                """, this::mapPack, limit, offset);
    }

    public Optional<JurisdictionPackRecord> findVisiblePack(UUID packRowId) {
        List<JurisdictionPackRecord> rows = jdbc.query(
                "SELECT * FROM compliance.jurisdiction_packs WHERE pack_row_id = ?",
                this::mapPack, packRowId);
        return rows.stream().findFirst();
    }

    public int updateTenantPackStatus(UUID packRowId, String tenantId, String newStatus) {
        // Respects V14 column-level GRANT UPDATE (pack_status)
        return jdbc.update("""
                UPDATE compliance.jurisdiction_packs
                SET pack_status = ?
                WHERE pack_row_id = ? AND scope = 'TENANT' AND tenant_id = ?
                """, newStatus, packRowId, tenantId);
    }

    // ---- Subscriptions ----

    public List<TenantPackSubscriptionRecord> listSubscriptions(int limit, int offset) {
        return jdbc.query("""
                SELECT * FROM compliance.tenant_pack_subscriptions
                ORDER BY updated_at DESC, pack_id ASC
                LIMIT ? OFFSET ?
                """, this::mapSubscription, limit, offset);
    }

    public TenantPackSubscriptionRecord upsertSubscription(
            String tenantId,
            UUID packRowId,
            String packId,
            String packVersion,
            boolean enabled,
            String subscribedBy
    ) {
        return jdbc.queryForObject("""
                INSERT INTO compliance.tenant_pack_subscriptions (
                    tenant_id, pack_row_id, pack_id, pack_version, enabled, subscribed_by, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, now())
                ON CONFLICT (tenant_id, pack_id, pack_version) DO UPDATE
                SET pack_row_id = EXCLUDED.pack_row_id,
                    enabled = EXCLUDED.enabled,
                    subscribed_by = EXCLUDED.subscribed_by,
                    updated_at = now()
                RETURNING *
                """,
                this::mapSubscription,
                tenantId, packRowId, packId, packVersion, enabled, subscribedBy);
    }

    public int deleteSubscription(UUID subscriptionId, String tenantId) {
        return jdbc.update("""
                DELETE FROM compliance.tenant_pack_subscriptions
                WHERE subscription_id = ? AND tenant_id = ?
                """, subscriptionId, tenantId);
    }

    // ---- Row mappers ----

    private PackSigningKeyRecord mapSigningKey(ResultSet rs, int rowNum) throws SQLException {
        return new PackSigningKeyRecord(
                rs.getObject("key_row_id", UUID.class),
                rs.getString("key_id"),
                rs.getString("algorithm"),
                rs.getString("public_key_base64"),
                rs.getString("key_fingerprint_sha256").trim(),
                rs.getString("issuer"),
                rs.getString("scope"),
                rs.getString("tenant_id"),
                rs.getString("status"),
                toInstant(rs.getTimestamp("valid_from")),
                toInstant(rs.getTimestamp("valid_until")),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("revoked_at"))
        );
    }

    private FactSchemaRecord mapFactSchema(ResultSet rs, int rowNum) throws SQLException {
        return new FactSchemaRecord(
                rs.getObject("fact_schema_id", UUID.class),
                rs.getString("scope"),
                rs.getString("tenant_id"),
                rs.getString("schema_key"),
                rs.getString("schema_version"),
                rs.getString("json_schema"),
                rs.getString("locale_profile"),
                rs.getString("currency_code").trim(),
                rs.getString("schema_sha256").trim(),
                toInstant(rs.getTimestamp("created_at"))
        );
    }

    private JurisdictionPackRecord mapPack(ResultSet rs, int rowNum) throws SQLException {
        Date eff = rs.getDate("effective_date");
        return new JurisdictionPackRecord(
                rs.getObject("pack_row_id", UUID.class),
                rs.getString("pack_id"),
                rs.getString("pack_version"),
                rs.getString("scope"),
                rs.getString("tenant_id"),
                rs.getString("country_code").trim(),
                rs.getString("subdivision_code"),
                rs.getString("regulator_code"),
                rs.getString("currency_code").trim(),
                rs.getString("locale_profile"),
                rs.getString("math_kernel_id"),
                rs.getString("day_count_convention"),
                eff != null ? eff.toLocalDate() : null,
                rs.getObject("fact_schema_id", UUID.class),
                rs.getString("manifest_jcs_json"),
                rs.getString("manifest_sha256").trim(),
                rs.getString("signature_base64"),
                rs.getObject("signing_key_row_id", UUID.class),
                rs.getString("signing_key_id"),
                rs.getString("pack_status"),
                rs.getInt("rules_count"),
                toInstant(rs.getTimestamp("created_at"))
        );
    }

    private TenantPackSubscriptionRecord mapSubscription(ResultSet rs, int rowNum) throws SQLException {
        return new TenantPackSubscriptionRecord(
                rs.getObject("subscription_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getObject("pack_row_id", UUID.class),
                rs.getString("pack_id"),
                rs.getString("pack_version"),
                rs.getBoolean("enabled"),
                rs.getString("subscribed_by"),
                toInstant(rs.getTimestamp("subscribed_at")),
                toInstant(rs.getTimestamp("updated_at"))
        );
    }

    private static Timestamp toTimestamp(Instant instant) {
        return instant != null ? Timestamp.from(instant) : null;
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
