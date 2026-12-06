package com.kfs.privacy;

import java.io.IOException;
import org.erdtman.jcs.JsonCanonicalizer;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS) wrapper ensuring deterministic byte serialization.
 */
@Component
public class JcsCanonicalizer {

    private final ObjectMapper objectMapper;

    public JcsCanonicalizer(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public String canonicalizeObject(Object payload) {
        String rawJson = objectMapper.writeValueAsString(payload);
        return canonicalizeJson(rawJson);
    }

    public String canonicalizeJson(String rawJson) {
        try {
            return new JsonCanonicalizer(rawJson).getEncodedString();
        } catch (IOException ex) {
            throw new IllegalArgumentException("RFC 8785 JCS canonicalization failed: " + ex.getMessage(), ex);
        }
    }
}

