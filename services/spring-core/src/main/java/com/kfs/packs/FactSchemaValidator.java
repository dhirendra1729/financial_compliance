package com.kfs.packs;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.kfs.privacy.JcsCanonicalizer;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;
import com.networknt.schema.ValidationMessage;
import com.networknt.schema.resource.DisallowSchemaLoader;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * DB-backed JSON Schema Draft 2020-12 validator with strict SSRF protection (GAP-14).
 *
 * Security invariants:
 *  - Clears all default schema loaders and installs {@link DisallowSchemaLoader} so remote
 *    {@code $ref} fetching (http://, https://, file://, classpath:, etc.) is completely disabled.
 *  - Recursively rejects any schema containing external {@code $ref} / {@code $dynamicRef} /
 *    {@code $recursiveRef} (anything not starting with {@code #}) fail-closed before compilation.
 *  - Caches compiled {@link JsonSchema} instances in a bounded Caffeine cache keyed by schema_sha256.
 */
@Component
public class FactSchemaValidator {

    private static final String DRAFT_2020_12_META = "https://json-schema.org/draft/2020-12/schema";
    private static final Set<String> REF_KEYWORDS = Set.of("$ref", "$dynamicRef", "$recursiveRef");
    private static final int MAX_SCHEMA_DEPTH = 32;

    private final ObjectMapper jackson2Mapper = new ObjectMapper();
    private final JsonSchemaFactory schemaFactory;
    private final JcsCanonicalizer jcsCanonicalizer;
    private final Cache<String, JsonSchema> schemaCache;

    public record ValidatedSchema(
            String canonicalJson,
            String sha256Hex,
            Set<String> allowedFields
    ) {}

    public FactSchemaValidator(JcsCanonicalizer jcsCanonicalizer) {
        this.jcsCanonicalizer = jcsCanonicalizer;
        this.schemaFactory = JsonSchemaFactory.getInstance(
                SpecVersion.VersionFlag.V202012,
                builder -> builder.schemaLoaders(loaders -> loaders.values(list -> {
                    list.clear();
                    list.add(DisallowSchemaLoader.getInstance());
                }))
        );
        this.schemaCache = Caffeine.newBuilder()
                .maximumSize(256)
                .expireAfterAccess(Duration.ofHours(1))
                .build();
    }

    /**
     * Validates a raw JSON Schema Draft 2020-12 definition (object root, no external refs,
     * compiles cleanly) and returns its RFC 8785 JCS canonical form, SHA-256 hex digest, and
     * top-level property names.
     */
    public ValidatedSchema validateSchemaDefinition(String schemaJson) {
        JsonNode root = parseAndGuardSchema(schemaJson);
        String canonicalJson = jcsCanonicalizer.canonicalizeJson(schemaJson);
        String sha256 = Ed25519PackVerifier.sha256Hex(canonicalJson);

        // Compile via Draft 2020-12 factory with DisallowSchemaLoader and cache by digest
        JsonSchema compiled = schemaFactory.getSchema(root);
        compiled.initializeValidators();
        schemaCache.put(sha256, compiled);

        return new ValidatedSchema(canonicalJson, sha256, extractAllowedFields(root));
    }

    /**
     * Validates a fact payload against a DB-stored JSON Schema Draft 2020-12 definition,
     * reusing the bounded cache keyed by {@code schemaSha256}.
     */
    public List<String> validatePayload(String schemaJson, String schemaSha256, Map<String, Object> payload) {
        Ed25519PackVerifier.requireSha256Hex(schemaSha256, "schema_sha256");
        JsonSchema compiled = schemaCache.get(schemaSha256, key -> {
            JsonNode root = parseAndGuardSchema(schemaJson);
            JsonSchema schema = schemaFactory.getSchema(root);
            schema.initializeValidators();
            return schema;
        });

        JsonNode payloadNode = jackson2Mapper.valueToTree(payload != null ? payload : Map.of());
        Set<ValidationMessage> errors = compiled.validate(payloadNode);
        if (errors.isEmpty()) {
            return List.of();
        }
        List<String> messages = new ArrayList<>(errors.size());
        for (ValidationMessage msg : errors) {
            messages.add(msg.getMessage());
        }
        return messages;
    }

    /**
     * Returns top-level {@code properties} field names declared by the schema.
     */
    public Set<String> allowedFieldNames(String schemaJson) {
        JsonNode root = parseAndGuardSchema(schemaJson);
        return extractAllowedFields(root);
    }

    private JsonNode parseAndGuardSchema(String schemaJson) {
        if (schemaJson == null || schemaJson.isBlank()) {
            throw new IllegalArgumentException("JSON Schema definition must not be blank");
        }
        JsonNode root;
        try {
            root = jackson2Mapper.readTree(schemaJson);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid JSON syntax in FactSchema definition");
        }
        if (root == null || !root.isObject()) {
            throw new IllegalArgumentException("FactSchema definition must be a JSON object");
        }
        if (root.has("$schema")) {
            String meta = root.get("$schema").asText("");
            if (!DRAFT_2020_12_META.equals(meta) && !"https://json-schema.org/draft/2020-12/schema#".equals(meta)) {
                throw new IllegalArgumentException("FactSchema $schema must target JSON Schema Draft 2020-12");
            }
        }
        assertNoExternalRefs(root, 0);
        return root;
    }

    private static void assertNoExternalRefs(JsonNode node, int depth) {
        if (depth > MAX_SCHEMA_DEPTH) {
            throw new IllegalArgumentException("FactSchema nesting depth exceeds maximum allowed limit of " + MAX_SCHEMA_DEPTH);
        }
        if (node == null) {
            return;
        }
        if (node.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> entry = fields.next();
                String key = entry.getKey();
                JsonNode val = entry.getValue();
                if (REF_KEYWORDS.contains(key)) {
                    if (!val.isTextual()) {
                        throw new IllegalArgumentException("FactSchema " + key + " must be a local fragment string");
                    }
                    String ref = val.asText().trim();
                    if (ref.isEmpty() || !ref.startsWith("#")) {
                        throw new IllegalArgumentException(
                                "External or remote " + key + " references are forbidden in FactSchema definitions"
                        );
                    }
                } else {
                    assertNoExternalRefs(val, depth + 1);
                }
            }
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                assertNoExternalRefs(child, depth + 1);
            }
        }
    }

    private static Set<String> extractAllowedFields(JsonNode root) {
        JsonNode props = root.get("properties");
        if (props == null || !props.isObject()) {
            return Set.of();
        }
        Set<String> names = new LinkedHashSet<>();
        props.fieldNames().forEachRemaining(names::add);
        return Set.copyOf(names);
    }
}
