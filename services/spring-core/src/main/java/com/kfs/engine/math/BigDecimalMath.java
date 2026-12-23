package com.kfs.engine.math;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;

/**
 * Pure BigDecimal transcendental math helpers (ln, exp, pow) with ZERO IEEE-754 double/float usage.
 * Operates at internal precision (42 significant digits) to deliver DECIMAL128 (34-digit) results
 * accurate to well beyond 1e-12 for fractional-exponent credit equations (Reg Z App J, EU CCD2).
 */
public final class BigDecimalMath {

    private static final MathContext WORK_MC = new MathContext(42, RoundingMode.HALF_EVEN);
    private static final MathContext OUT_MC = MathContext.DECIMAL128;
    private static final BigDecimal TWO = BigDecimal.valueOf(2);
    private static final BigDecimal HALF = new BigDecimal("0.5");
    private static final BigDecimal EPSILON = new BigDecimal("1e-38");
    private static final BigDecimal SQRT_2 = sqrt(TWO, WORK_MC);
    private static final BigDecimal INV_SQRT_2 = BigDecimal.ONE.divide(SQRT_2, WORK_MC);
    private static final BigDecimal LN_2 = computeLn2();
    private static final BigDecimal LN_10 = computeLn10();
    private static final int MAX_SERIES_TERMS = 400;
    private static final long MAX_EXP10 = 10_000L;

    private BigDecimalMath() {}

    /**
     * Exact pure BigDecimal natural logarithm ln(x) for x > 0.
     * Uses range reduction x = m * 2^k with m in [1/sqrt(2), sqrt(2)], then atanh series:
     *   ln(m) = 2 * sum_{j=0..inf} u^(2j+1) / (2j+1),  u = (m - 1) / (m + 1).
     */
    public static BigDecimal ln(BigDecimal x) {
        if (x == null || x.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("ln domain error: argument must be strictly positive");
        }
        long exp10 = (long) x.precision() - (long) x.scale() - 1L;
        if (Math.abs(exp10) > MAX_EXP10) {
            throw new ArithmeticException("ln argument magnitude out of supported bounds");
        }
        BigDecimal m = (exp10 == 0 ? x : x.scaleByPowerOfTen((int) -exp10)).round(WORK_MC);
        if (exp10 == 0 && m.compareTo(BigDecimal.ONE) == 0) {
            return BigDecimal.ZERO;
        }

        int k = 0;
        while (m.compareTo(SQRT_2) > 0) {
            m = m.divide(TWO, WORK_MC);
            k++;
        }
        while (m.compareTo(INV_SQRT_2) < 0) {
            m = m.multiply(TWO, WORK_MC);
            k--;
        }

        BigDecimal result = lnNearOne(m);
        if (k != 0) {
            result = result.add(LN_2.multiply(BigDecimal.valueOf(k), WORK_MC), WORK_MC);
        }
        if (exp10 != 0) {
            result = result.add(LN_10.multiply(BigDecimal.valueOf(exp10), WORK_MC), WORK_MC);
        }
        return result.round(OUT_MC);
    }

    /**
     * Exact pure BigDecimal exponential exp(x).
     * Uses argument halving |r| <= 0.0625 so Taylor series converges rapidly, then repeated squaring.
     */
    public static BigDecimal exp(BigDecimal x) {
        if (x == null) {
            throw new IllegalArgumentException("exp argument must not be null");
        }
        BigDecimal r = x.round(WORK_MC);
        if (r.compareTo(BigDecimal.ZERO) == 0) {
            return BigDecimal.ONE;
        }

        BigDecimal threshold = new BigDecimal("0.0625");
        int squarings = 0;
        while (r.abs().compareTo(threshold) > 0) {
            r = r.multiply(HALF, WORK_MC);
            squarings++;
            if (squarings > 60) {
                throw new ArithmeticException("exp argument magnitude out of supported bounds");
            }
        }

        BigDecimal sum = BigDecimal.ONE;
        BigDecimal term = BigDecimal.ONE;
        for (int n = 1; n <= MAX_SERIES_TERMS; n++) {
            term = term.multiply(r, WORK_MC).divide(BigDecimal.valueOf(n), WORK_MC);
            sum = sum.add(term, WORK_MC);
            if (term.abs().compareTo(EPSILON) <= 0) {
                break;
            }
        }

        for (int i = 0; i < squarings; i++) {
            sum = sum.multiply(sum, WORK_MC);
        }
        return sum.round(OUT_MC);
    }

    /**
     * Exact pure BigDecimal power base^exponent for base > 0.
     * Uses integer exponentiation when exponent is an exact integer within int range;
     * otherwise computes exp(exponent * ln(base)).
     */
    public static BigDecimal pow(BigDecimal base, BigDecimal exponent) {
        if (base == null || exponent == null) {
            throw new IllegalArgumentException("pow base and exponent must not be null");
        }
        if (exponent.compareTo(BigDecimal.ZERO) == 0) {
            return BigDecimal.ONE;
        }
        if (base.compareTo(BigDecimal.ZERO) <= 0) {
            if (base.compareTo(BigDecimal.ZERO) == 0 && exponent.compareTo(BigDecimal.ZERO) > 0) {
                return BigDecimal.ZERO;
            }
            throw new IllegalArgumentException("pow domain error: base must be strictly positive for real exponent");
        }
        if (base.compareTo(BigDecimal.ONE) == 0) {
            return BigDecimal.ONE;
        }

        // Fast exact path for integer exponents
        BigDecimal stripped = exponent.stripTrailingZeros();
        if (stripped.scale() <= 0) {
            try {
                int intExp = stripped.intValueExact();
                if (intExp >= -999_999 && intExp <= 999_999) {
                    return powInt(base, intExp);
                }
            } catch (ArithmeticException ignored) {
                // fall through to exp(exponent * ln(base))
            }
        }

        BigDecimal lnBase = ln(base).round(WORK_MC);
        BigDecimal product = exponent.round(WORK_MC).multiply(lnBase, WORK_MC);
        return exp(product);
    }

    /**
     * Exact integer exponentiation (supports negative exponents) using pure BigDecimal.
     */
    public static BigDecimal powInt(BigDecimal base, int exponent) {
        if (exponent == Integer.MIN_VALUE || Math.abs(exponent) > 999_999) {
            throw new IllegalArgumentException("powInt exponent out of supported bounds");
        }
        if (exponent == 0) {
            return BigDecimal.ONE;
        }
        if (exponent < 0) {
            BigDecimal positive = base.pow(-exponent, WORK_MC);
            return BigDecimal.ONE.divide(positive, OUT_MC);
        }
        return base.pow(exponent, OUT_MC);
    }

    private static BigDecimal computeLn2() {
        // ln(2) = 2 * atanh(1/3)
        return lnNearOne(TWO);
    }

    private static BigDecimal computeLn10() {
        // ln(10) = 3 * ln(2) + ln(1.25)
        return LN_2.multiply(BigDecimal.valueOf(3), WORK_MC)
                .add(lnNearOne(new BigDecimal("1.25")), WORK_MC);
    }

    private static BigDecimal lnNearOne(BigDecimal m) {
        BigDecimal u = m.subtract(BigDecimal.ONE, WORK_MC)
                .divide(m.add(BigDecimal.ONE, WORK_MC), WORK_MC);
        BigDecimal uSquared = u.multiply(u, WORK_MC);
        BigDecimal termPower = u;
        BigDecimal sum = u;

        for (int j = 1; j <= MAX_SERIES_TERMS; j++) {
            termPower = termPower.multiply(uSquared, WORK_MC);
            BigDecimal denom = BigDecimal.valueOf(2L * j + 1L);
            BigDecimal term = termPower.divide(denom, WORK_MC);
            sum = sum.add(term, WORK_MC);
            if (term.abs().compareTo(EPSILON) <= 0) {
                break;
            }
        }
        return sum.multiply(TWO, WORK_MC);
    }

    private static BigDecimal sqrt(BigDecimal value, MathContext mc) {
        return value.sqrt(mc);
    }
}
