package com.kfs.engine.math;

import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Locale;

/**
 * Day-count conventions for annualized credit cost / APR / profit-rate calculations.
 * Matches V14 compliance.jurisdiction_packs.day_count_convention CHECK constraint.
 */
public enum DayCountConvention {
    ACT_365,
    ACT_360,
    THIRTY_360,
    ACT_ACT;

    private static final MathContext MC = MathContext.DECIMAL128;
    private static final BigDecimal BD_365 = BigDecimal.valueOf(365);
    private static final BigDecimal BD_366 = BigDecimal.valueOf(366);
    private static final BigDecimal BD_360 = BigDecimal.valueOf(360);
    private static final BigDecimal BD_30 = BigDecimal.valueOf(30);

    public static DayCountConvention fromCode(String raw) {
        if (raw == null || raw.isBlank()) {
            return ACT_365;
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        try {
            return DayCountConvention.valueOf(normalized);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(
                    "Unsupported day_count_convention '" + raw + "' (expected ACT_365, ACT_360, THIRTY_360, or ACT_ACT)"
            );
        }
    }

    /**
     * Exact BigDecimal year fraction between start (inclusive) and end (exclusive).
     * Negative if end is before start.
     */
    public BigDecimal yearFraction(LocalDate start, LocalDate end) {
        if (start == null || end == null) {
            throw new IllegalArgumentException("start and end dates are required for day-count calculation");
        }
        if (start.equals(end)) {
            return BigDecimal.ZERO;
        }
        if (end.isBefore(start)) {
            return yearFraction(end, start).negate();
        }

        return switch (this) {
            case ACT_365 -> BigDecimal.valueOf(ChronoUnit.DAYS.between(start, end)).divide(BD_365, MC);
            case ACT_360 -> BigDecimal.valueOf(ChronoUnit.DAYS.between(start, end)).divide(BD_360, MC);
            case THIRTY_360 -> thirty360Fraction(start, end);
            case ACT_ACT -> actActFraction(start, end);
        };
    }

    /**
     * Standard US/NASD 30/360 convention.
     */
    private static BigDecimal thirty360Fraction(LocalDate start, LocalDate end) {
        int d1 = start.getDayOfMonth();
        int m1 = start.getMonthValue();
        int y1 = start.getYear();

        int d2 = end.getDayOfMonth();
        int m2 = end.getMonthValue();
        int y2 = end.getYear();

        if (d1 == 31) {
            d1 = 30;
        }
        if (d2 == 31 && d1 == 30) {
            d2 = 30;
        }

        BigDecimal dayCount = BD_360.multiply(BigDecimal.valueOf(y2 - y1), MC)
                .add(BD_30.multiply(BigDecimal.valueOf(m2 - m1), MC), MC)
                .add(BigDecimal.valueOf(d2 - d1), MC);
        return dayCount.divide(BD_360, MC);
    }

    private static final int MAX_YEAR_SPAN = 200;

    /**
     * Actual/Actual (ISDA) convention splitting across calendar years in O(1).
     */
    private static BigDecimal actActFraction(LocalDate start, LocalDate end) {
        int yearSpan = end.getYear() - start.getYear();
        if (yearSpan > MAX_YEAR_SPAN) {
            throw new IllegalArgumentException("Date span exceeds maximum supported limit of " + MAX_YEAR_SPAN + " years");
        }
        if (yearSpan == 0) {
            BigDecimal denom = start.isLeapYear() ? BD_366 : BD_365;
            return BigDecimal.valueOf(ChronoUnit.DAYS.between(start, end)).divide(denom, MC);
        }

        LocalDate firstYearEnd = LocalDate.of(start.getYear() + 1, 1, 1);
        BigDecimal startDenom = start.isLeapYear() ? BD_366 : BD_365;
        BigDecimal total = BigDecimal.valueOf(ChronoUnit.DAYS.between(start, firstYearEnd)).divide(startDenom, MC);

        if (yearSpan > 1) {
            total = total.add(BigDecimal.valueOf(yearSpan - 1), MC);
        }

        LocalDate lastYearStart = LocalDate.of(end.getYear(), 1, 1);
        BigDecimal endDenom = end.isLeapYear() ? BD_366 : BD_365;
        total = total.add(BigDecimal.valueOf(ChronoUnit.DAYS.between(lastYearStart, end)).divide(endDenom, MC), MC);
        return total;
    }
}
