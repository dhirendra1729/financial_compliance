package com.kfs.engine.math;

import java.math.BigDecimal;

/**
 * Pure BigDecimal reducing-balance IRR solver for RBI KFS Annex B APR checks.
 * Delegates to {@link MathKernelRegistry} ({@code RBI_NOMINAL_IRR}) with zero IEEE-754 double usage.
 */
public final class AprCalculator {

    private static final MathKernelRegistry DEFAULT_REGISTRY = new MathKernelRegistry();

    private AprCalculator() {}

    /**
     * Computes annualized reducing-balance IRR (%) on net disbursed amount for equal monthly EPIs.
     * For Rs 20,000 - Rs 400 = Rs 19,600 over 24 x Rs 970, exact monthly IRR * 12 = 17.10%.
     */
    public static BigDecimal computeMonthlyIrrAprPercent(
            BigDecimal sanctionedAmount,
            BigDecimal feesToRe,
            BigDecimal feesThirdPartyViaRe,
            BigDecimal epiAmount,
            int tenureMonths
    ) {
        if (sanctionedAmount == null || epiAmount == null || tenureMonths <= 0) {
            throw new IllegalArgumentException("Sanctioned amount, EPI, and positive tenure are required");
        }
        MathKernelResult result = DEFAULT_REGISTRY.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR,
                sanctionedAmount,
                feesToRe,
                feesThirdPartyViaRe,
                epiAmount,
                tenureMonths,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_365
        ));
        return result.annualizedRatePercent();
    }
}
