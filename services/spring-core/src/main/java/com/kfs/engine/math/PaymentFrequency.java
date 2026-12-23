package com.kfs.engine.math;

import java.util.Locale;

/**
 * Payment frequency defining nominal unit-periods per year for credit math kernels.
 */
public enum PaymentFrequency {
    MONTHLY(12),
    SEMI_MONTHLY(24),
    BI_WEEKLY(26),
    WEEKLY(52),
    DAILY(365),
    QUARTERLY(4),
    ANNUALLY(1),
    IRREGULAR(12);

    private final int periodsPerYear;

    PaymentFrequency(int periodsPerYear) {
        this.periodsPerYear = periodsPerYear;
    }

    public int periodsPerYear() {
        return periodsPerYear;
    }

    public static PaymentFrequency fromCode(String raw) {
        if (raw == null || raw.isBlank()) {
            return MONTHLY;
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        try {
            return PaymentFrequency.valueOf(normalized);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(
                    "Unsupported payment_frequency '" + raw + "'"
            );
        }
    }
}
