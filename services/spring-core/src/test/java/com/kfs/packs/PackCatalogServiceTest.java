package com.kfs.packs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.kfs.packs.PackCatalogService.CatalogPackTemplate;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.ObjectMapper;

class PackCatalogServiceTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void discoversAllSixBundledCatalogPacksSortedByPackId() {
        PackCatalogService service = new PackCatalogService(PackCatalogService.DEFAULT_CATALOG_DIR, objectMapper);
        List<CatalogPackTemplate> templates = service.listCatalogTemplates();

        Set<String> expectedStems = Set.of(
                "in_rbi_dl_kfs_2025",
                "in_state_mla_shops",
                "in_rbi_papg_colend",
                "in_meity_dpdp_2025",
                "eu_ccd2_alpha",
                "us_cfpb_baas_alpha"
        );
        Map<String, CatalogPackTemplate> byStem = templates.stream()
                .collect(Collectors.toMap(CatalogPackTemplate::stem, Function.identity()));

        assertThat(byStem.keySet()).containsExactlyInAnyOrderElementsOf(expectedStems);

        List<String> packIds = templates.stream().map(CatalogPackTemplate::packId).toList();
        assertThat(packIds).isSorted();

        for (CatalogPackTemplate t : templates) {
            assertThat(t.packId()).isNotBlank();
            assertThat(t.packVersion()).isNotBlank();
            assertThat(t.countryCode()).isNotBlank();
            assertThat(t.manifestJson()).isNotBlank();
            assertThat(t.schemaJson()).isNotBlank();
            assertThat(t.rulesCount()).isPositive();
        }

        for (String indiaStem : Set.of(
                "in_rbi_dl_kfs_2025",
                "in_state_mla_shops",
                "in_rbi_papg_colend",
                "in_meity_dpdp_2025"
        )) {
            CatalogPackTemplate india = byStem.get(indiaStem);
            assertThat(india.fixturesJson()).isNotBlank();
            assertThat(india.fixturesCount()).isPositive();
        }

        for (String alphaStem : Set.of("eu_ccd2_alpha", "us_cfpb_baas_alpha")) {
            CatalogPackTemplate alpha = byStem.get(alphaStem);
            assertThat(alpha.fixturesJson()).isNull();
            assertThat(alpha.fixturesCount()).isZero();
        }
    }

    @Test
    void ignoresNonAllowlistedFilesAndRejectsTraversalAndSymlinkEscape(@TempDir Path tempDir) throws IOException {
        Path catalogDir = Files.createDirectory(tempDir.resolve("catalog"));
        Path outsideDir = Files.createDirectory(tempDir.resolve("outside"));

        String validManifest = """
                {
                  "pack_id": "TEST_PACK",
                  "pack_version": "1.0.0",
                  "country_code": "IN",
                  "regulator_code": "RBI",
                  "currency_code": "INR",
                  "locale_profile": "LOCALE-IN",
                  "math_kernel_id": "RBI_NOMINAL_IRR",
                  "day_count_convention": "ACT_365",
                  "effective_date": "2026-01-01",
                  "rules_count": 0,
                  "rules": []
                }
                """;
        Files.writeString(catalogDir.resolve("sample_pack.manifest.json"), validManifest, StandardCharsets.UTF_8);
        Files.writeString(catalogDir.resolve("sample_pack.schema.json"), "{\"type\":\"object\"}", StandardCharsets.UTF_8);
        Files.writeString(catalogDir.resolve("sample_pack.fixtures.json"), "{\"fixtures\":[]}", StandardCharsets.UTF_8);

        // Non-allowlisted files that must be ignored by listCatalogTemplates()
        Files.writeString(catalogDir.resolve("UPPER.manifest.json"), validManifest, StandardCharsets.UTF_8);
        Files.writeString(catalogDir.resolve("bad-dash.manifest.json"), validManifest, StandardCharsets.UTF_8);
        Files.writeString(catalogDir.resolve("notes.txt"), "ignored", StandardCharsets.UTF_8);

        // Symlink escaping catalog directory must be ignored/rejected
        Path outsideSecret = outsideDir.resolve("secret.manifest.json");
        Files.writeString(outsideSecret, validManifest, StandardCharsets.UTF_8);
        Files.createSymbolicLink(catalogDir.resolve("escaped_pack.manifest.json"), outsideSecret);

        // Broken manifest symlink must be skipped safely without aborting enumeration
        Files.createSymbolicLink(catalogDir.resolve("broken_pack.manifest.json"), outsideDir.resolve("missing.manifest.json"));

        // Escaping sibling symlink must be rejected when loading its valid manifest
        Path escapingSiblingDir = Files.createDirectory(tempDir.resolve("sibling_escape"));
        Files.writeString(escapingSiblingDir.resolve("sib_pack.manifest.json"), validManifest, StandardCharsets.UTF_8);
        Files.createSymbolicLink(escapingSiblingDir.resolve("sib_pack.schema.json"), outsideSecret);
        PackCatalogService siblingService = new PackCatalogService(escapingSiblingDir.toString(), objectMapper);
        assertThatThrownBy(siblingService::listCatalogTemplates)
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Symlink escape");

        PackCatalogService service = new PackCatalogService(catalogDir.toString(), objectMapper);
        List<CatalogPackTemplate> templates = service.listCatalogTemplates();

        assertThat(templates).hasSize(1);
        assertThat(templates.getFirst().stem()).isEqualTo("sample_pack");
        assertThat(templates.getFirst().schemaJson()).isEqualTo("{\"type\":\"object\"}");
        assertThat(templates.getFirst().fixturesCount()).isZero();

        // Direct validation rejects traversal, non-allowlisted names, and symlink escapes
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "../outside/secret.manifest.json"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "/etc/passwd"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "UPPER.manifest.json"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "bad-dash.manifest.json"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "notes.txt"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "bad\0name.manifest.json"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "escaped_pack.manifest.json"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Symlink escape");
    }

    @Test
    void rejectsOversizedCatalogFile(@TempDir Path tempDir) throws IOException {
        Path catalogDir = Files.createDirectory(tempDir.resolve("catalog"));
        String oversized = "a".repeat((int) PackCatalogService.MAX_FILE_BYTES + 1);
        Files.writeString(catalogDir.resolve("big_pack.manifest.json"), oversized, StandardCharsets.UTF_8);

        PackCatalogService service = new PackCatalogService(catalogDir.toString(), objectMapper);
        assertThatThrownBy(() -> service.readAllowlistedFile(catalogDir, "big_pack.manifest.json"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("maximum allowed size");
    }

    @Test
    void explicitNonexistentDirectoryReturnsEmptyList(@TempDir Path tempDir) {
        Path missing = tempDir.resolve("does_not_exist");
        PackCatalogService service = new PackCatalogService(missing.toString(), objectMapper);
        assertThat(service.listCatalogTemplates()).isEmpty();
    }
}
