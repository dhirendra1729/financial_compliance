package com.kfs.packs;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Read-only loader for bundled jurisdiction pack catalog templates under
 * {@code rule-packs/catalog}. Strictly allowlists filenames, rejects path
 * traversal and escaping symlinks, and bounds individual file reads.
 */
@Service
public class PackCatalogService {

    public static final String DEFAULT_CATALOG_DIR = "rule-packs/catalog";
    public static final long MAX_FILE_BYTES = 2L * 1024L * 1024L;

    private static final Pattern MANIFEST_FILE_PATTERN =
            Pattern.compile("^([a-z0-9_]+)\\.manifest\\.json$");
    private static final Pattern ALLOWLISTED_FILE_PATTERN =
            Pattern.compile("^[a-z0-9_]+\\.(manifest|schema|fixtures)\\.json$");

    public record CatalogPackTemplate(
            String stem,
            String packId,
            String packVersion,
            String countryCode,
            String subdivisionCode,
            String regulatorCode,
            String currencyCode,
            String localeProfile,
            String mathKernelId,
            String dayCountConvention,
            String effectiveDate,
            String legalReviewStatus,
            String factSchemaSha256,
            int rulesCount,
            int fixturesCount,
            String manifestJson,
            String schemaJson,
            String fixturesJson
    ) {}

    private final String configuredCatalogDir;
    private final ObjectMapper objectMapper;

    public PackCatalogService(
            @Value("${kfs.packs.catalog-dir:" + DEFAULT_CATALOG_DIR + "}") String configuredCatalogDir,
            ObjectMapper objectMapper
    ) {
        this.configuredCatalogDir = configuredCatalogDir;
        this.objectMapper = objectMapper;
    }

    public List<CatalogPackTemplate> listCatalogTemplates() {
        Path root = resolveCatalogRoot();
        if (root == null) {
            return List.of();
        }
        Path realRoot;
        try {
            realRoot = root.toRealPath();
        } catch (IOException ex) {
            throw new UncheckedIOException("Failed to resolve catalog directory", ex);
        }

        List<CatalogPackTemplate> templates = new ArrayList<>();
        try (Stream<Path> entries = Files.list(realRoot)) {
            List<Path> sorted = entries.sorted(Comparator.comparing(p -> p.getFileName().toString())).toList();
            for (Path entry : sorted) {
                String fileName = entry.getFileName().toString();
                Matcher matcher = MANIFEST_FILE_PATTERN.matcher(fileName);
                if (!matcher.matches()) {
                    continue;
                }
                if (Files.isSymbolicLink(entry)) {
                    if (!Files.exists(entry)) {
                        continue;
                    }
                    Path target = entry.toRealPath();
                    if (!target.startsWith(realRoot)) {
                        continue;
                    }
                }
                if (!Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS) && !Files.isRegularFile(entry)) {
                    continue;
                }

                String stem = matcher.group(1);
                String manifestJson = readAllowlistedFile(realRoot, fileName);
                String schemaJson = readOptionalSibling(realRoot, stem + ".schema.json");
                String fixturesJson = readOptionalSibling(realRoot, stem + ".fixtures.json");

                templates.add(parseTemplate(stem, manifestJson, schemaJson, fixturesJson));
            }
        } catch (IOException ex) {
            throw new UncheckedIOException("Failed to enumerate jurisdiction pack catalog", ex);
        }

        templates.sort(Comparator.comparing(
                CatalogPackTemplate::packId,
                Comparator.nullsLast(String::compareTo)
        ));
        return List.copyOf(templates);
    }

    /**
     * Reads a single allowlisted catalog file inside {@code realRoot}.
     * Rejects path traversal, null bytes, non-allowlisted names, symlink escapes, and oversized files.
     */
    String readAllowlistedFile(Path catalogRoot, String fileName) {
        if (catalogRoot == null) {
            throw new IllegalArgumentException("catalogRoot is required");
        }
        if (fileName == null || fileName.isBlank() || fileName.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Invalid catalog filename");
        }
        if (fileName.contains("/") || fileName.contains("\\") || fileName.contains("..")) {
            throw new IllegalArgumentException("Path traversal is forbidden in catalog filename: " + fileName);
        }
        if (!ALLOWLISTED_FILE_PATTERN.matcher(fileName).matches()) {
            throw new IllegalArgumentException("Catalog filename is not allowlisted: " + fileName);
        }

        try {
            Path realRoot = catalogRoot.toRealPath();
            Path candidate = realRoot.resolve(fileName).normalize();
            if (!candidate.startsWith(realRoot) || !candidate.getParent().equals(realRoot)) {
                throw new IllegalArgumentException("Catalog path escapes root directory: " + fileName);
            }
            if (!Files.exists(candidate, LinkOption.NOFOLLOW_LINKS) && !Files.exists(candidate)) {
                throw new IllegalArgumentException("Catalog file not found: " + fileName);
            }
            Path realCandidate = candidate.toRealPath();
            if (!realCandidate.startsWith(realRoot)) {
                throw new IllegalArgumentException("Symlink escape outside catalog directory is forbidden: " + fileName);
            }
            if (!Files.isRegularFile(realCandidate)) {
                throw new IllegalArgumentException("Catalog entry is not a regular file: " + fileName);
            }
            long size = Files.size(realCandidate);
            if (size > MAX_FILE_BYTES) {
                throw new IllegalArgumentException(
                        "Catalog file exceeds maximum allowed size of " + MAX_FILE_BYTES + " bytes: " + fileName
                );
            }
            return readBoundedUtf8(realCandidate, fileName);
        } catch (IOException ex) {
            throw new UncheckedIOException("Failed to read catalog file: " + fileName, ex);
        }
    }

    private String readOptionalSibling(Path realRoot, String siblingName) throws IOException {
        Path candidate = realRoot.resolve(siblingName).normalize();
        if (!candidate.startsWith(realRoot)) {
            throw new IllegalArgumentException("Catalog sibling escapes root directory: " + siblingName);
        }
        if (!Files.exists(candidate) && !Files.isSymbolicLink(candidate)) {
            return null;
        }
        if (Files.isSymbolicLink(candidate)) {
            if (!Files.exists(candidate)) {
                return null;
            }
            Path target = candidate.toRealPath();
            if (!target.startsWith(realRoot)) {
                throw new IllegalArgumentException("Symlink escape outside catalog directory is forbidden: " + siblingName);
            }
        }
        if (!Files.isRegularFile(candidate)) {
            return null;
        }
        return readAllowlistedFile(realRoot, siblingName);
    }

    private CatalogPackTemplate parseTemplate(
            String stem,
            String manifestJson,
            String schemaJson,
            String fixturesJson
    ) {
        JsonNode manifest;
        try {
            manifest = objectMapper.readTree(manifestJson);
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to parse catalog manifest JSON for stem: " + stem, ex);
        }
        if (manifest == null || !manifest.isObject()) {
            throw new IllegalStateException("Catalog manifest root must be a JSON object for stem: " + stem);
        }

        String packId = textOrNull(manifest, "pack_id");
        if (packId == null) {
            throw new IllegalStateException("Catalog manifest missing required pack_id for stem: " + stem);
        }

        int rulesCount = 0;
        JsonNode rulesCountNode = manifest.get("rules_count");
        JsonNode rulesArray = manifest.get("rules");
        if (rulesCountNode != null && rulesCountNode.isInt()) {
            rulesCount = rulesCountNode.asInt();
        } else if (rulesArray != null && rulesArray.isArray()) {
            rulesCount = rulesArray.size();
        }

        int fixturesCount = countFixtures(fixturesJson, stem);

        return new CatalogPackTemplate(
                stem,
                packId,
                textOrNull(manifest, "pack_version"),
                textOrNull(manifest, "country_code"),
                textOrNull(manifest, "subdivision_code"),
                textOrNull(manifest, "regulator_code"),
                textOrNull(manifest, "currency_code"),
                textOrNull(manifest, "locale_profile"),
                textOrNull(manifest, "math_kernel_id"),
                textOrNull(manifest, "day_count_convention"),
                textOrNull(manifest, "effective_date"),
                textOrNull(manifest, "legal_review_status"),
                textOrNull(manifest, "fact_schema_sha256"),
                rulesCount,
                fixturesCount,
                manifestJson,
                schemaJson,
                fixturesJson
        );
    }

    private int countFixtures(String fixturesJson, String stem) {
        if (fixturesJson == null || fixturesJson.isBlank()) {
            return 0;
        }
        JsonNode root;
        try {
            root = objectMapper.readTree(fixturesJson);
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to parse catalog fixtures JSON for stem: " + stem, ex);
        }
        if (root == null) {
            return 0;
        }
        if (root.isArray()) {
            return root.size();
        }
        JsonNode arr = root.get("fixtures");
        if (arr != null && arr.isArray()) {
            return arr.size();
        }
        return 0;
    }

    private Path resolveCatalogRoot() {
        String configured = configuredCatalogDir != null ? configuredCatalogDir.trim() : "";
        boolean isDefaultOrBlank = configured.isEmpty() || DEFAULT_CATALOG_DIR.equals(configured);

        if (!configured.isEmpty()) {
            Path explicit = Path.of(configured);
            if (Files.isDirectory(explicit)) {
                return explicit;
            }
            if (!isDefaultOrBlank) {
                return null;
            }
        }

        for (Path fallback : List.of(Path.of("../../rule-packs/catalog"), Path.of("/app/rule-packs/catalog"))) {
            if (Files.isDirectory(fallback)) {
                return fallback;
            }
        }
        return null;
    }

    private static String readBoundedUtf8(Path realCandidate, String fileName) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        long total = 0;
        try (InputStream in = Files.newInputStream(realCandidate, LinkOption.NOFOLLOW_LINKS)) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                total += n;
                if (total > MAX_FILE_BYTES) {
                    throw new IllegalArgumentException(
                            "Catalog file exceeds maximum allowed size of " + MAX_FILE_BYTES + " bytes: " + fileName
                    );
                }
                out.write(buffer, 0, n);
            }
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    private static String textOrNull(JsonNode node, String field) {
        JsonNode child = node.get(field);
        if (child == null || child.isNull() || !child.isTextual()) {
            return null;
        }
        String trimmed = child.asText().trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
