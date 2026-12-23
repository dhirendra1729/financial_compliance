package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.customers.LocalePackNormalizer;
import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class LocalePackNormalizerTest {

    @Test
    void testMultiLocaleDecimalNormalization() {
        assertEquals(new BigDecimal("125000.50"), LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "₹1,25,000.50"));
        assertEquals(0, new BigDecimal("250000").compareTo(LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "2.5 lakh")));
        assertEquals(0, new BigDecimal("12500000").compareTo(LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "₹1.25 crore")));
        assertEquals(0, new BigDecimal("300000").compareTo(LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "3 lac")));
        assertEquals(0, new BigDecimal("50000000").compareTo(LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "5 cr")));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-US", "$1,234.56"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-US", "USD 1,234.56"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "€1.234,56"));
        assertEquals(new BigDecimal("1234.56"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "1 234,56 EUR"));
        assertEquals(new BigDecimal("1234"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "1.234"));
        assertEquals(new BigDecimal("0.125"), LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "0.125"));
        assertEquals(new BigDecimal("9876.54"), LocalePackNormalizer.normalizeDecimal("LOCALE-GB", "£9,876.54"));

        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-IN", ""));
        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-US", "  "));
        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "N/A"));
        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-GB", null));
        assertNull(LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "null"));

        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "1e1000000"));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-US", "1e1000000"));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-EU", "1e1000000"));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-GB", "1" + "0".repeat(40)));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-US", "9".repeat(39)));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDecimal("LOCALE-IN", "9".repeat(39)));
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
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDate("LOCALE-EU", "04.12.2026", "dd.MM.uuuu".repeat(5)));
        assertThrows(IllegalArgumentException.class, () -> LocalePackNormalizer.normalizeDate("LOCALE-US", "12/04/2026", "MM/dd/uuuu'BAD'"));
    }

    @Test
    void testSixDimensionalEvaluationContextLookupAndSixArgBackwardCompat() {
        RuleEvaluator evaluator = new RuleEvaluator(new CelLeafEvaluator(), 32, true);

        EvaluationContext ctx6d = new EvaluationContext(
                "CO-US-1",
                "SPONSOR_PROGRAM",
                List.of("US-CA", "US-NY"),
                "US-CA",
                LocalDate.of(2026, 4, 1),
                Map.of(),
                "US",
                "US-CA",
                "CFPB",
                "LARGE_BANK_PARTNER",
                "USD",
                "SPONSOR-BANK-42"
        );

        RuleNode allSix = new RuleNode.AllOf("six-d-check", List.of(
                new RuleNode.StringInSet("d1", "country_code", List.of("US"), false),
                new RuleNode.StringInSet("d2", "subdivision_code", List.of("US-CA"), false),
                new RuleNode.StringInSet("d3", "regulator_code", List.of("CFPB"), false),
                new RuleNode.StringInSet("d4", "entity_tier", List.of("LARGE_BANK_PARTNER"), false),
                new RuleNode.StringInSet("d5", "currency_code", List.of("USD"), false),
                new RuleNode.StringInSet("d6", "sponsor_org_id", List.of("SPONSOR-BANK-42"), false)
        ));

        assertEquals(Verdict.PASS, evaluator.evaluate(allSix, ctx6d).verdict());

        // withAsOfDate must preserve all 6 dimensions
        EvaluationContext shifted = ctx6d.withAsOfDate(LocalDate.of(2027, 1, 1));
        assertEquals(LocalDate.of(2027, 1, 1), shifted.asOfDate());
        assertEquals(Verdict.PASS, evaluator.evaluate(allSix, shifted).verdict());

        // 6-arg constructor backward compatibility: all 6 new dimensions default to null -> INDETERMINATE
        EvaluationContext legacyCtx = new EvaluationContext(
                "CO-IN-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1), Map.of()
        );
        assertNull(legacyCtx.countryCode());
        assertNull(legacyCtx.subdivisionCode());
        assertNull(legacyCtx.regulatorCode());
        assertNull(legacyCtx.entityTier());
        assertNull(legacyCtx.currencyCode());
        assertNull(legacyCtx.sponsorOrgId());

        TraceNode indet = evaluator.evaluate(allSix, legacyCtx);
        assertEquals(Verdict.INDETERMINATE, indet.verdict());
        assertTrue(indet.missingFields().containsAll(List.of(
                "country_code", "subdivision_code", "regulator_code",
                "entity_tier", "currency_code", "sponsor_org_id"
        )));
    }
}
