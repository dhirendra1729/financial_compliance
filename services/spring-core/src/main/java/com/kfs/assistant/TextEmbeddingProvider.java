package com.kfs.assistant;

/**
 * Abstraction for local/pluggable text embedding providers aligned with PostgreSQL pgvector schema.
 */
public interface TextEmbeddingProvider {

    int DEFAULT_DIMENSIONS = 768;

    float[] embed(String text);

    String toPgVectorLiteral(String text);

    String providerId();

    default int dimensions() {
        return DEFAULT_DIMENSIONS;
    }
}
