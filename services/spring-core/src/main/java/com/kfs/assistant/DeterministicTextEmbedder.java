package com.kfs.assistant;

import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

/**
 * Zero-download deterministic 768-dimension multilingual signed feature-hashing embedder
 * (pgvector compatible). Applies NFKC normalization and Unicode-aware tokenization so
 * Devanagari/Hindi combining marks, Arabic, and accented European scripts embed alongside ASCII.
 */
@Component
@Primary
public class DeterministicTextEmbedder implements TextEmbeddingProvider {

    public static final int DIMENSIONS = DEFAULT_DIMENSIONS;
    public static final String PROVIDER_ID = "local-hash-multilingual-v1";
    private static final int MAX_INPUT_CHARS = 32_768;
    private static final Pattern TOKEN_PATTERN = Pattern.compile("[\\p{L}\\p{M}\\p{N}_]+");

    @Override
    public String providerId() {
        return PROVIDER_ID;
    }

    @Override
    public int dimensions() {
        return DIMENSIONS;
    }

    @Override
    public float[] embed(String text) {
        float[] vec = new float[DIMENSIONS];
        if (text == null || text.isBlank()) {
            vec[0] = 1.0f;
            return vec;
        }

        List<String> tokens = tokenize(text);
        if (tokens.isEmpty()) {
            vec[0] = 1.0f;
            return vec;
        }

        for (int i = 0; i < tokens.size(); i++) {
            String tok = tokens.get(i);
            addFeature(vec, "u:" + tok, 1.5f);
            if (i + 1 < tokens.size()) {
                addFeature(vec, "b:" + tok + "_" + tokens.get(i + 1), 1.2f);
            }
            int[] codePoints = tok.codePoints().toArray();
            if (codePoints.length >= 3) {
                for (int c = 0; c <= codePoints.length - 3; c++) {
                    addFeature(vec, "c:" + new String(codePoints, c, 3), 0.35f);
                }
            }
        }

        double normSq = 0.0;
        for (float v : vec) {
            normSq += (double) v * v;
        }
        if (normSq <= 1e-12) {
            vec[0] = 1.0f;
            return vec;
        }
        float invNorm = (float) (1.0 / Math.sqrt(normSq));
        for (int i = 0; i < vec.length; i++) {
            vec[i] *= invNorm;
        }
        return vec;
    }

    @Override
    public String toPgVectorLiteral(String text) {
        float[] vec = embed(text);
        StringBuilder sb = new StringBuilder(DIMENSIONS * 9 + 2);
        sb.append('[');
        for (int i = 0; i < vec.length; i++) {
            if (i > 0) sb.append(',');
            sb.append(String.format(Locale.ROOT, "%.5f", vec[i]));
        }
        sb.append(']');
        return sb.toString();
    }

    private static List<String> tokenize(String text) {
        String bounded = text;
        if (text.length() > MAX_INPUT_CHARS) {
            int end = MAX_INPUT_CHARS;
            if (Character.isHighSurrogate(text.charAt(end - 1))) {
                end--;
            }
            bounded = text.substring(0, end);
        }
        String normalized = Normalizer.normalize(bounded, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        Matcher m = TOKEN_PATTERN.matcher(normalized);
        List<String> out = new ArrayList<>();
        while (m.find()) {
            out.add(m.group());
        }
        return out;
    }

    private static void addFeature(float[] vec, String feature, float weight) {
        byte[] bytes = feature.getBytes(StandardCharsets.UTF_8);
        long h1 = fnv1a64(bytes, 0xcbf29ce484222325L);
        long h2 = fnv1a64(bytes, 0x9e3779b97f4a7c15L);
        int idx = (int) (Math.floorMod(h1, DIMENSIONS));
        float sign = ((h2 & 1L) == 0L) ? 1.0f : -1.0f;
        vec[idx] += sign * weight;
    }

    private static long fnv1a64(byte[] data, long seed) {
        long h = seed;
        for (byte b : data) {
            h ^= (b & 0xffL);
            h *= 0x100000001b3L;
        }
        return h;
    }
}

