package com.kfs.packs;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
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
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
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
    private static final int MAX_SCHEMA_BYTES = 64 * 1024;
    private static final int MAX_SCHEMA_NODES = 1024;
    private static final int MAX_PATTERN_LENGTH = 256;

    private final ObjectMapper jackson2Mapper = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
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
        if (schemaJson.getBytes(StandardCharsets.UTF_8).length > MAX_SCHEMA_BYTES) {
            throw new IllegalArgumentException("FactSchema exceeds maximum allowed size of " + MAX_SCHEMA_BYTES + " bytes");
        }
        JsonNode root;
        try {
            root = jackson2Mapper.readTree(schemaJson);
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid JSON syntax or duplicate key in FactSchema definition");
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
        assertSchemaSafe(root, 0, new int[] {0});
        return root;
    }

    private static void assertSchemaSafe(JsonNode node, int depth, int[] nodeCount) {
        if (depth > MAX_SCHEMA_DEPTH) {
            throw new IllegalArgumentException("FactSchema nesting depth exceeds maximum allowed limit of " + MAX_SCHEMA_DEPTH);
        }
        if (node == null) {
            return;
        }
        if (++nodeCount[0] > MAX_SCHEMA_NODES) {
            throw new IllegalArgumentException("FactSchema total node count exceeds maximum allowed limit of " + MAX_SCHEMA_NODES);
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
                } else if ("pattern".equals(key)) {
                    if (!val.isTextual()) {
                        throw new IllegalArgumentException("FactSchema 'pattern' must be a string");
                    }
                    assertSafeRegex(val.asText(), "pattern");
                    assertSchemaSafe(val, depth + 1, nodeCount);
                } else if ("patternProperties".equals(key)) {
                    if (!val.isObject()) {
                        throw new IllegalArgumentException("FactSchema 'patternProperties' must be an object");
                    }
                    Iterator<Map.Entry<String, JsonNode>> ppFields = val.fields();
                    while (ppFields.hasNext()) {
                        Map.Entry<String, JsonNode> pp = ppFields.next();
                        assertSafeRegex(pp.getKey(), "patternProperties key");
                        assertSchemaSafe(pp.getValue(), depth + 2, nodeCount);
                    }
                } else {
                    assertSchemaSafe(val, depth + 1, nodeCount);
                }
            }
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                assertSchemaSafe(child, depth + 1, nodeCount);
            }
        }
    }

    private static void assertSafeRegex(String regex, String label) {
        if (regex == null || regex.length() > MAX_PATTERN_LENGTH) {
            throw new IllegalArgumentException("FactSchema " + label + " exceeds max length of " + MAX_PATTERN_LENGTH);
        }
        if (hasNestedQuantifiers(regex)) {
            throw new IllegalArgumentException("FactSchema " + label + " contains unsafe nested quantifiers");
        }
        try {
            Pattern.compile(regex);
        } catch (PatternSyntaxException ex) {
            throw new IllegalArgumentException("Invalid regex syntax in FactSchema " + label);
        }
    }

    private static boolean hasNestedQuantifiers(String regex) {
        Deque<Boolean> groupQuantified = new ArrayDeque<>();
        boolean inCharClass = false;
        boolean escaped = false;
        for (int i = 0; i < regex.length(); i++) {
            char ch = regex.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (ch == '\\') {
                escaped = true;
                continue;
            }
            if (inCharClass) {
                if (ch == ']') {
                    inCharClass = false;
                }
                continue;
            }
            if (ch == '[') {
                inCharClass = true;
            } else if (ch == '(') {
                groupQuantified.push(false);
            } else if (ch == ')') {
                boolean innerQuant = !groupQuantified.isEmpty() && groupQuantified.pop();
                if (i + 1 < regex.length()) {
                    char next = regex.charAt(i + 1);
                    boolean outerQuant = next == '+' || next == '*' || next == '{';
                    if (innerQuant && outerQuant) {
                        return true;
                    }
                    if (outerQuant && !groupQuantified.isEmpty()) {
                        groupQuantified.pop();
                        groupQuantified.push(true);
                    }
                }
                if (innerQuant && !groupQuantified.isEmpty()) {
                    groupQuantified.pop();
                    groupQuantified.push(true);
                }
            } else if (ch == '+' || ch == '*' || ch == '{') {
                if (!groupQuantified.isEmpty()) {
                    groupQuantified.pop();
                    groupQuantified.push(true);
                }
            }
        }
        return false;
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
