package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.assistant.DeterministicTextEmbedder;
import org.junit.jupiter.api.Test;

class DeterministicTextEmbedderTest {

    private final DeterministicTextEmbedder embedder = new DeterministicTextEmbedder();

    @Test
    void producesNormalized768DimensionVectorWithHigherOverlapSimilarity() {
        float[] q = embedder.embed("Maharashtra money lending interest rate cap");
        float[] close = embedder.embed("Maharashtra money lender cap on simple interest rate percentage");
        float[] far = embedder.embed("Kubernetes container network subnet CIDR allocation");

        assertEquals(DeterministicTextEmbedder.DIMENSIONS, q.length);
        double norm = 0.0;
        for (float v : q) norm += v * v;
        assertEquals(1.0, norm, 1e-4);

        double simClose = cosine(q, close);
        double simFar = cosine(q, far);
        assertTrue(simClose > simFar + 0.15,
                () -> "Expected closer similarity (" + simClose + ") > far (" + simFar + ")");

        String pgLiteral = embedder.toPgVectorLiteral("RBI KFS disclosure");
        assertTrue(pgLiteral.startsWith("[") && pgLiteral.endsWith("]"));
        assertEquals(768, pgLiteral.split(",").length);
    }

    private static double cosine(float[] a, float[] b) {
        double dot = 0.0;
        for (int i = 0; i < a.length; i++) dot += a[i] * b[i];
        return dot;
    }
}

