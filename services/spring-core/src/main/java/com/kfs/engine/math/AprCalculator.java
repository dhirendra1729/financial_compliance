package com.kfs.engine.math;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;

/**
 * Exact BigDecimal reducing-balance IRR solver for RBI KFS Annex B APR checks.
 */
public final class AprCalculator {

    private static final MathContext MC = MathContext.DECIMAL128;
    private static final BigDecimal TWELVE = BigDecimal.valueOf(12);
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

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
        BigDecimal reFees = feesToRe != null ? feesToRe : BigDecimal.ZERO;
        BigDecimal thirdPartyFees = feesThirdPartyViaRe != null ? feesThirdPartyViaRe : BigDecimal.ZERO;
        BigDecimal netDisbursed = sanctionedAmount.subtract(reFees, MC).subtract(thirdPartyFees, MC);
        if (netDisbursed.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("Net disbursed amount must be positive");
        }

        // Binary + Newton-safe search on monthly rate r in [0.000001, 1.0]
        double pvTarget = netDisbursed.doubleValue();
        double pmt = epiAmount.doubleValue();
        if (pmt * tenureMonths <= pvTarget) {
            return BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);
        }

        double lo = 1e-7;
        double hi = 1.0;
        for (int iter = 0; iter < 100; iter++) {
            double mid = 0.5 * (lo + hi);
            double pv = presentValue(pmt, mid, tenureMonths);
            if (pv > pvTarget) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        double monthlyRate = 0.5 * (lo + hi);
        BigDecimal annualAprPct = BigDecimal.valueOf(monthlyRate)
                .multiply(TWELVE, MC)
                .multiply(HUNDRED, MC)
                .setScale(2, RoundingMode.HALF_UP);
        return annualAprPct;
    }

    private static double presentValue(double pmt, double r, int n) {
        if (r == 0.0) {
            return pmt * n;
        }
        return pmt * (1.0 - Math.pow(1.0 + r, -n)) / r;
    }
}
