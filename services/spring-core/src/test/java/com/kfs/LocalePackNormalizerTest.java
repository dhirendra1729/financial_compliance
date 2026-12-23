package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.kfs.customers.LocalePackNormalizer;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

class LocalePackNormalizerTest {

    @Test
    void testMultiLocaleDecimalNormalization() {
        assertEquals(new BigDecimal("125000.50"), LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "₹1,25,000.50"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-US", "$1,234.56"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-US", "USD 1,234.56"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "€1.234,56"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "1 234,56 EUR"));
        assertEquals(new BigDecimal("1234"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "1.234"));
        assertEquals(new BigDecimal("9876.54"), LocalePackNormalizer.normalizeDecimal("LOCALE-GB", "£9,876.54"));

        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-US", "  "));
        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "N/A"));
        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-GB", null));

        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-US", "1e1000000"));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-JP", "1000"));
    }

    @Test
    void testMultiLocaleStrictDateNormalization() {
        assertEquals(LocalDate.of(2026, 12, 4), LocalePackNormalizer.normalizeDate("LOCALE-IN", "04/12/2026", null));
        assertEquals(LocalDate.of(2026, 12, 4), LocalePackNormalizer.normalizeDate("LOCALE-US", "12/04/2026", null));
        assertEquals(LocalDate.of(2026, 12, 4), LocalePackNormalizer.normalizeDate("LOCALE-EU", "04.12.2026", null));
        assertEquals(LocalDate.of(2026, 12, 4), LocalePackNormalizer.normalizeDate("LOCALE-EU", "04/12/2026", null));
        assertEquals(LocalDate.of(2026, 12, 4), LocalePackNormalizer.normalizeDate("LOCALE-GB", "04/12/2026", null));
        assertEquals(LocalDate.of(2026, 12, 4), LocalePackNormalizer.normalizeDate("LOCALE-EU", "2026-12-04", null));

        assertNull(LocalePackNormalizer.normalizeDate("LOCALE-EU", "N/A", null));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDate("LOCALE-US", "02/30/2026", null));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDate("LOCALE-EU", "31.02.2026", null));
    }
}
