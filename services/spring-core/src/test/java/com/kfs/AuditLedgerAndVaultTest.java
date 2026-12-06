package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.CustomerIdentityVaultService;
import com.kfs.privacy.JcsCanonicalizer;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import tools.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

class AuditLedgerAndVaultTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final JcsCanonicalizer canonicalizer = new JcsCanonicalizer(objectMapper);

    @Test
    void jcsCanonicalizerProducesIdenticalOutputRegardlessOfKeyOrder() {
        Map<String, Object> first = new LinkedHashMap<>();
        first.put("zKey", "alpha");
        first.put("aKey", 42);
        first.put("nested", Map.of("b", 2, "a", 1));

        Map<String, Object> second = new LinkedHashMap<>();
        second.put("nested", Map.of("a", 1, "b", 2));
        second.put("aKey", 42);
        second.put("zKey", "alpha");

        String c1 = canonicalizer.canonicalizeObject(first);
        String c2 = canonicalizer.canonicalizeObject(second);

        assertEquals(c1, c2);
        assertEquals("{\"aKey\":42,\"nested\":{\"a\":1,\"b\":2},\"zKey\":\"alpha\"}", c1);
    }

    @Test
    void jcsNormalizesNegativeZeroAndHashIsDomainSeparated() {
        String c = canonicalizer.canonicalizeJson("{\"rate\":-0.0,\"b\":1.0}");
        assertFalse(c.contains("-0"));
        assertTrue(c.contains("\"rate\":0"));

        Instant ts = Instant.parse("2026-06-01T10:15:30.123456Z");
        String h1 = AuditLedgerService.computeEntryHash(
                "CHAIN_A", AuditLedgerService.GENESIS_PREV_HASH, ts, c);
        String h2 = AuditLedgerService.computeEntryHash(
                "CHAIN_A", AuditLedgerService.GENESIS_PREV_HASH, Instant.parse("2026-06-01T10:15:30.123999Z"), c);
        String hOtherChain = AuditLedgerService.computeEntryHash(
                "CHAIN_B", AuditLedgerService.GENESIS_PREV_HASH, ts, c);

        // Truncated to millis so sub-ms DB round-trip stays bit-identical
        assertEquals(64, h1.length());
        assertEquals(h1, h2);
        assertNotEquals(h1, hOtherChain);
    }

    @Test
    void saltedHmacUsesCustomerSaltAndChangesWhenSaltChanges() {
        byte[] salt1 = "customer-salt-0001".getBytes(StandardCharsets.UTF_8);
        byte[] salt2 = "customer-salt-0002".getBytes(StandardCharsets.UTF_8);

        String mac1a = CustomerIdentityVaultService.computeSaltedHmac(salt1, "ABCDE1234F");
        String mac1b = CustomerIdentityVaultService.computeSaltedHmac(salt1, "ABCDE1234F");
        String mac2 = CustomerIdentityVaultService.computeSaltedHmac(salt2, "ABCDE1234F");

        assertEquals(64, mac1a.length());
        assertEquals(mac1a, mac1b);
        assertNotEquals(mac1a, mac2);
    }
}

