package com.kfs;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.assistant.DeterministicTextEmbedder;
import com.kfs.assistant.EmbeddingProviderSelector;
import com.kfs.assistant.TextEmbeddingProvider;
import org.junit.jupiter.api.Test;

class DeterministicTextEmbedderTest {

    private final DeterministicTextEmbedder embedder = new DeterministicTextEmbedder();

    @Test
    void producesNormalized768DimensionVectorWithHigherOverlapSimilarity() {
        assertEquals("local-hash-multilingual-v1", embedder.providerId());
        assertEquals(768, embedder.dimensions());

        float[] q = embedder.embed("Maharashtra money lending interest rate cap");
        float[] close = embedder.embed("Maharashtra money lender cap on simple interest rate percentage");
        float[] far = embedder.embed("Kubernetes container network subnet CIDR allocation");

        assertEquals(DeterministicTextEmbedder.DIMENSIONS, q.length);
        assertUnitNorm(q);

        double simClose = cosine(q, close);
        double simFar = cosine(q, far);
        assertTrue(simClose > simFar + 0.15,
                () -> "Expected closer similarity (" + simClose + ") > far (" + simFar + ")");

        String pgLiteral = embedder.toPgVectorLiteral("RBI KFS disclosure");
        assertTrue(pgLiteral.startsWith("[") && pgLiteral.endsWith("]"));
        assertEquals(768, pgLiteral.split(",").length);
    }

    @Test
    void embedsMultilingualScriptsAndNfkcAndSurrogatePairs() {
        // Devanagari/Hindi combining marks preserved
        float[] hi1 = embedder.embed("ब्याज दर सीमा महाराष्ट्र");
        float[] hi2 = embedder.embed("ब्याज दर अधिकतम सीमा");
        float[] hiFar = embedder.embed("Kubernetes subnet allocation");
        assertUnitNorm(hi1);
        assertTrue(cosine(hi1, hi2) > cosine(hi1, hiFar) + 0.15);

        // Arabic & accented EU terms
        float[] ar1 = embedder.embed("سعر الفائدة السنوية");
        float[] ar2 = embedder.embed("الحد الأقصى لسعر الفائدة");
        assertUnitNorm(ar1);
        assertTrue(cosine(ar1, ar2) > 0.1);

        float[] eu1 = embedder.embed("Überziehung kreditzins café");
        float[] eu2 = embedder.embed("Überziehung kreditzins gesetz");
        assertUnitNorm(eu1);
        assertTrue(cosine(eu1, eu2) > 0.2);

        // NFKC normalization collapses fullwidth characters onto ASCII equivalents
        float[] ascii = embedder.embed("US_CFPB_01");
        float[] fullwidth = embedder.embed("\uFF35\uFF33\uFF3F\uFF23\uFF26\uFF30\uFF22\uFF3F\uFF10\uFF11");
        assertArrayEquals(ascii, fullwidth, 1e-6f);

        // Code-point safe trigrams do not choke on supplementary plane surrogate pairs
        float[] emoji = embedder.embed("A\uD83D\uDE00B\uD83D\uDE01C compliance");
        assertUnitNorm(emoji);
    }

    @Test
    void embeddingProviderSelectorEnforcesAirGapHardReject() {
        TextEmbeddingProvider selected = new EmbeddingProviderSelector(
                embedder, "local-hash-multilingual-v1", "AIRGAPPED").select();
        assertSame(embedder, selected);

        assertThrows(IllegalStateException.class, () ->
                new EmbeddingProviderSelector(embedder, "openai-text-embedding-3", "AIRGAPPED").select());

        assertThrows(IllegalArgumentException.class, () ->
                new EmbeddingProviderSelector(embedder, "openai-text-embedding-3", "LOCAL_OLLAMA").select());
    }

    private static void assertUnitNorm(float[] v) {
        double norm = 0.0;
        for (float x : v) norm += x * x;
        assertEquals(1.0, norm, 1e-4);
    }

    private static double cosine(float[] a, float[] b) {
        double dot = 0.0;
        for (int i = 0; i < a.length; i++) dot += a[i] * b[i];
        return dot;
    }
}

