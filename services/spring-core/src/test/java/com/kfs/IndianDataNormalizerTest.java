package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.customers.IndianDataNormalizer;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class IndianDataNormalizerTest {

    @Test
    void testIndianCurrencyAndScaleBombNormalization() {
        assertEquals(new BigDecimal("125000.50"), IndianDataNormalizer.normalizeInrDecimal("₹1,25,000.50"));
        assertEquals(0, new BigDecimal("250000").compareTo(IndianDataNormalizer.normalizeInrDecimal("Rs. 2.5 Lakh")));
        assertEquals(0, new BigDecimal("12000000").compareTo(IndianDataNormalizer.normalizeInrDecimal("1.2 Cr")));
        assertNull(IndianDataNormalizer.normalizeInrDecimal(""));
        assertNull(IndianDataNormalizer.normalizeInrDecimal("N/A"));
        assertThrows(IllegalArgumentException.class, () -> IndianDataNormalizer.normalizeInrDecimal("1e1000000"));
        assertThrows(IllegalArgumentException.class, () -> IndianDataNormalizer.normalizeInrDecimal("not_a_number"));
    }

    @Test
    void testIndianDateFormatsStrictResolver() {
        assertEquals(LocalDate.of(2026, 12, 4), IndianDataNormalizer.normalizeDate("04/12/2026", "dd/MM/yyyy"));
        assertEquals(LocalDate.of(2026, 12, 4), IndianDataNormalizer.normalizeDate("04-12-2026", "dd/MM/yyyy"));
        assertEquals(LocalDate.of(2026, 12, 4), IndianDataNormalizer.normalizeDate("04-Dec-2026", "dd/MM/yyyy"));
        assertEquals(LocalDate.of(2026, 12, 4), IndianDataNormalizer.normalizeDate("2026-12-04", "dd/MM/yyyy"));
        assertNull(IndianDataNormalizer.normalizeDate("  ", "dd/MM/yyyy"));
        // Feb 31 rejected strictly
        assertThrows(IllegalArgumentException.class, () -> IndianDataNormalizer.normalizeDate("31/02/2026", "dd/MM/yyyy"));
    }

    @Test
    void testBooleanSetsAndPseudonymToken() {
        assertEquals("true", IndianDataNormalizer.normalizeBooleanString("YES"));
        assertEquals("false", IndianDataNormalizer.normalizeBooleanString("no"));
        assertNull(IndianDataNormalizer.normalizeBooleanString(""));
        assertEquals(List.of("processing_fee", "insurance"),
                IndianDataNormalizer.normalizeStringSet("Processing_Fee; Insurance"));

        String ptok = IndianDataNormalizer.pseudonymizeCustomerId("secret", "COMP-1", "PAN12345X");
        assertTrue(ptok.startsWith("ptok_"));
        assertFalse(ptok.contains("PAN12345X"));
    }
}

