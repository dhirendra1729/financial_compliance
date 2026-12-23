package com.kfs.engine.math;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Pure BigDecimal multi-jurisdiction credit math kernel registry (GAP-14).
 *
 * ZERO IEEE-754 double / float / Math.pow anywhere in solver loops.
 * Supports:
 *  - RBI_NOMINAL_IRR: Equal-period reducing-balance nominal IRR annualized as r * periodsPerYear * 100
 *  - US_REG_Z_ACTUARIAL: CFPB Regulation Z Appendix J actuarial method (supports irregular first period
 *                        and arbitrary dated cash flows with day-count conventions), annualized as i * periodsPerYear * 100
 *  - EU_CCD_EFFECTIVE_APR: EU CCD 2008/48/EC & CCD2 (EU 2023/2225) Annex I effective compound APR
 *                          ((1 + r)^periodsPerYear - 1) * 100 and dated XIRR
 *  - SHARIA_PROFIT_RATE: Murabaha flat-to-reducing equivalent effective profit rate (pure BigDecimal IRR;
 *                        no interest terminology)
 */
@Component
public class MathKernelRegistry {

    public static final String RBI_NOMINAL_IRR = "RBI_NOMINAL_IRR";
    public static final String US_REG_Z_ACTUARIAL = "US_REG_Z_ACTUARIAL";
    public static final String EU_CCD_EFFECTIVE_APR = "EU_CCD_EFFECTIVE_APR";
    public static final String SHARIA_PROFIT_RATE = "SHARIA_PROFIT_RATE";

    private static final Set<String> REGISTERED_KERNELS = Set.of(
            RBI_NOMINAL_IRR,
            US_REG_Z_ACTUARIAL,
            EU_CCD_EFFECTIVE_APR,
            SHARIA_PROFIT_RATE
    );

    public static final int MAX_NUMBER_OF_PAYMENTS = 1200;
    public static final int MAX_CASH_FLOWS = 2000;

    private static final MathContext MC = MathContext.DECIMAL128;
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
    private static final BigDecimal RATE_TOLERANCE = new BigDecimal("1e-22");
    private static final BigDecimal REL_RESIDUAL_TOL = new BigDecimal("1e-16");
    private static final BigDecimal MIN_RESIDUAL_TOL = new BigDecimal("1e-30");
    private static final BigDecimal HALF = new BigDecimal("0.5");
    private static final BigDecimal INITIAL_LO = BigDecimal.ZERO;
    private static final BigDecimal INITIAL_HI = BigDecimal.ONE;
    private static final BigDecimal MAX_HI = new BigDecimal("1000");
    private static final int MAX_BISECTION_ITERS = 200;

    public Set<String> supportedKernels() {
        return REGISTERED_KERNELS;
    }

    public boolean isSupported(String kernelId) {
        if (kernelId == null || kernelId.isBlank()) {
            return false;
        }
        return REGISTERED_KERNELS.contains(kernelId.trim().toUpperCase(Locale.ROOT));
    }

    public MathKernelResult compute(MathKernelRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("MathKernelRequest is required");
        }
        String kernelId = (request.kernelId() == null || request.kernelId().isBlank())
                ? RBI_NOMINAL_IRR
                : request.kernelId().trim().toUpperCase(Locale.ROOT);
        if (!REGISTERED_KERNELS.contains(kernelId)) {
            throw new IllegalArgumentException("Unsupported math kernel: " + request.kernelId());
        }
        PaymentFrequency freq = request.paymentFrequency() != null ? request.paymentFrequency() : PaymentFrequency.MONTHLY;
        DayCountConvention dcc = request.dayCountConvention() != null ? request.dayCountConvention() : DayCountConvention.ACT_365;

        return switch (kernelId) {
            case RBI_NOMINAL_IRR -> computeRbiNominalIrr(request, freq, dcc);
            case US_REG_Z_ACTUARIAL -> computeUsRegZActuarial(request, freq, dcc);
            case EU_CCD_EFFECTIVE_APR -> computeEuCcdEffectiveApr(request, freq, dcc);
            case SHARIA_PROFIT_RATE -> computeShariaProfitRate(request, freq, dcc);
            default -> throw new IllegalArgumentException("Unsupported math kernel: " + kernelId);
        };
    }

    /**
     * Convenience helper for Regulation Z Appendix J dated cash-flow schedules.
     */
    public MathKernelResult computeRegZAprFromCashFlows(
            List<CashFlow> cashFlows,
            PaymentFrequency frequency,
            DayCountConvention dayCountConvention
    ) {
        return compute(MathKernelRequest.fromCashFlows(
                US_REG_Z_ACTUARIAL, cashFlows, frequency, dayCountConvention));
    }

    /**
     * Convenience helper for EU CCD2 dated XIRR cash-flow schedules.
     */
    public MathKernelResult computeEuCcdAprFromCashFlows(
            List<CashFlow> cashFlows,
            DayCountConvention dayCountConvention
    ) {
        return compute(MathKernelRequest.fromCashFlows(
                EU_CCD_EFFECTIVE_APR, cashFlows, PaymentFrequency.IRREGULAR, dayCountConvention));
    }

    /**
     * RBI_NOMINAL_IRR:
     * Equal-period reducing-balance nominal IRR annualized as r_period * periodsPerYear * 100.
     * Verified against RBI KFS Annex B: Rs 20,000 - Rs 400 = Rs 19,600 over 24 x Rs 970 -> 17.10%.
     */
    private static MathKernelResult computeRbiNominalIrr(
            MathKernelRequest req,
            PaymentFrequency freq,
            DayCountConvention dcc
    ) {
        BigDecimal netDisbursed = resolveNetDisbursed(req);
        BigDecimal pmt = requirePositive(req.paymentAmount(), "paymentAmount");
        int n = requirePositiveInt(req.numberOfPayments(), "numberOfPayments");
        BigDecimal totalPayments = pmt.multiply(BigDecimal.valueOf(n), MC);
        BigDecimal financeCharge = totalPayments.subtract(netDisbursed, MC);

        if (financeCharge.compareTo(BigDecimal.ZERO) <= 0) {
            return zeroResult(RBI_NOMINAL_IRR, netDisbursed, totalPayments, financeCharge, dcc, freq);
        }

        SolveOutput solved = solveEqualPeriodRate(netDisbursed, pmt, n, BigDecimal.ONE);
        BigDecimal annualizedExact = solved.rate()
                .multiply(BigDecimal.valueOf(freq.periodsPerYear()), MC)
                .multiply(HUNDRED, MC);
        return buildResult(RBI_NOMINAL_IRR, annualizedExact, solved.rate(), netDisbursed,
                totalPayments, financeCharge, dcc, freq, solved.iterations(), solved.residual());
    }

    /**
     * US_REG_Z_ACTUARIAL (CFPB Regulation Z, 12 CFR Part 1026 Appendix J):
     *   A = sum_{k=1..n} P_k / (1 + i)^(t_k + f_k)
     * Annualized APR = i * periodsPerYear * 100 (or direct effective annual rate for irregular dated flows
     * converted to nominal unit-period actuarial rate matching periodsPerYear).
     */
    private static MathKernelResult computeUsRegZActuarial(
            MathKernelRequest req,
            PaymentFrequency freq,
            DayCountConvention dcc
    ) {
        if (req.cashFlows() != null && !req.cashFlows().isEmpty()) {
            return solveDatedOrIndexedRegZ(req.cashFlows(), freq, dcc);
        }

        BigDecimal netDisbursed = resolveNetDisbursed(req);
        BigDecimal pmt = requirePositive(req.paymentAmount(), "paymentAmount");
        int n = requirePositiveInt(req.numberOfPayments(), "numberOfPayments");
        BigDecimal firstPeriod = requirePositiveOrDefault(req.firstPeriodFraction(), "firstPeriodFraction");
        BigDecimal totalPayments = pmt.multiply(BigDecimal.valueOf(n), MC);
        BigDecimal financeCharge = totalPayments.subtract(netDisbursed, MC);

        if (financeCharge.compareTo(BigDecimal.ZERO) <= 0) {
            return zeroResult(US_REG_Z_ACTUARIAL, netDisbursed, totalPayments, financeCharge, dcc, freq);
        }

        SolveOutput solved = solveEqualPeriodRate(netDisbursed, pmt, n, firstPeriod);
        BigDecimal annualizedExact = solved.rate()
                .multiply(BigDecimal.valueOf(freq.periodsPerYear()), MC)
                .multiply(HUNDRED, MC);
        return buildResult(US_REG_Z_ACTUARIAL, annualizedExact, solved.rate(), netDisbursed,
                totalPayments, financeCharge, dcc, freq, solved.iterations(), solved.residual());
    }

    /**
     * EU_CCD_EFFECTIVE_APR (EU Consumer Credit Directive 2008/48/EC & CCD2 EU 2023/2225 Annex I):
     *   Equal-period: APR = ((1 + r_period)^periodsPerYear - 1) * 100
     *   Dated XIRR:   sum_{k} CF_k / (1 + APR_decimal)^(t_k) = 0,  t_k = dayCount.yearFraction(origin, date_k)
     */
    private static MathKernelResult computeEuCcdEffectiveApr(
            MathKernelRequest req,
            PaymentFrequency freq,
            DayCountConvention dcc
    ) {
        if (req.cashFlows() != null && !req.cashFlows().isEmpty()) {
            return solveDatedXirrEffective(EU_CCD_EFFECTIVE_APR, req.cashFlows(), freq, dcc);
        }

        BigDecimal netDisbursed = resolveNetDisbursed(req);
        BigDecimal pmt = requirePositive(req.paymentAmount(), "paymentAmount");
        int n = requirePositiveInt(req.numberOfPayments(), "numberOfPayments");
        BigDecimal firstPeriod = requirePositiveOrDefault(req.firstPeriodFraction(), "firstPeriodFraction");
        BigDecimal totalPayments = pmt.multiply(BigDecimal.valueOf(n), MC);
        BigDecimal financeCharge = totalPayments.subtract(netDisbursed, MC);

        if (financeCharge.compareTo(BigDecimal.ZERO) <= 0) {
            return zeroResult(EU_CCD_EFFECTIVE_APR, netDisbursed, totalPayments, financeCharge, dcc, freq);
        }

        SolveOutput solved = solveEqualPeriodRate(netDisbursed, pmt, n, firstPeriod);
        BigDecimal effectiveAnnualDecimal = BigDecimalMath.powInt(
                BigDecimal.ONE.add(solved.rate(), MC), freq.periodsPerYear()).subtract(BigDecimal.ONE, MC);
        BigDecimal annualizedExact = effectiveAnnualDecimal.multiply(HUNDRED, MC);
        return buildResult(EU_CCD_EFFECTIVE_APR, annualizedExact, solved.rate(), netDisbursed,
                totalPayments, financeCharge, dcc, freq, solved.iterations(), solved.residual());
    }

    /**
     * SHARIA_PROFIT_RATE (Murabaha / Islamic finance):
     * Computes reducing-balance equivalent effective profit rate via pure BigDecimal IRR.
     * For equal-period schedules, returns the annualized effective equivalent profit rate
     * corresponding to the fixed profit margin (no "interest" framing).
     */
    private static MathKernelResult computeShariaProfitRate(
            MathKernelRequest req,
            PaymentFrequency freq,
            DayCountConvention dcc
    ) {
        if (req.cashFlows() != null && !req.cashFlows().isEmpty()) {
            return solveDatedXirrEffective(SHARIA_PROFIT_RATE, req.cashFlows(), freq, dcc);
        }

        BigDecimal netPrincipal = resolveNetDisbursed(req);
        BigDecimal installment = requirePositive(req.paymentAmount(), "paymentAmount");
        int n = requirePositiveInt(req.numberOfPayments(), "numberOfPayments");
        BigDecimal totalPayments = installment.multiply(BigDecimal.valueOf(n), MC);
        BigDecimal totalProfit = totalPayments.subtract(netPrincipal, MC);

        if (totalProfit.compareTo(BigDecimal.ZERO) <= 0) {
            return zeroResult(SHARIA_PROFIT_RATE, netPrincipal, totalPayments, totalProfit, dcc, freq);
        }

        SolveOutput solved = solveEqualPeriodRate(netPrincipal, installment, n, BigDecimal.ONE);
        BigDecimal annualizedExact = BigDecimalMath.powInt(
                BigDecimal.ONE.add(solved.rate(), MC), freq.periodsPerYear())
                .subtract(BigDecimal.ONE, MC)
                .multiply(HUNDRED, MC);
        return buildResult(SHARIA_PROFIT_RATE, annualizedExact, solved.rate(), netPrincipal,
                totalPayments, totalProfit, dcc, freq, solved.iterations(), solved.residual());
    }

    /**
     * Computes flat annual profit rate (%) for Murabaha disclosures:
     *   (totalProfit / principal) / (numberOfPayments / periodsPerYear) * 100
     */
    public BigDecimal computeFlatShariaProfitRatePercent(
            BigDecimal principal,
            BigDecimal totalProfit,
            int numberOfPayments,
            PaymentFrequency frequency
    ) {
        BigDecimal p = requirePositive(principal, "principal");
        BigDecimal profit = totalProfit != null ? totalProfit : BigDecimal.ZERO;
        int n = requirePositiveInt(numberOfPayments, "numberOfPayments");
        PaymentFrequency freq = frequency != null ? frequency : PaymentFrequency.MONTHLY;
        BigDecimal years = BigDecimal.valueOf(n).divide(BigDecimal.valueOf(freq.periodsPerYear()), MC);
        return profit.divide(p, MC)
                .divide(years, MC)
                .multiply(HUNDRED, MC)
                .setScale(2, RoundingMode.HALF_UP);
    }

    private static MathKernelResult solveDatedOrIndexedRegZ(
            List<CashFlow> rawFlows,
            PaymentFrequency freq,
            DayCountConvention dcc
    ) {
        if (rawFlows.size() > MAX_CASH_FLOWS) {
            throw new IllegalArgumentException("cashFlows exceeds maximum allowed size of " + MAX_CASH_FLOWS);
        }
        boolean allDated = rawFlows.stream().allMatch(cf -> cf.date() != null);
        boolean allIndexed = rawFlows.stream().allMatch(cf -> cf.periodIndex() != null);
        if (!allDated && !allIndexed) {
            throw new IllegalArgumentException("CashFlows must either all specify dates or all specify periodIndex");
        }

        List<IndexedFlow> flows = new ArrayList<>(rawFlows.size());
        BigDecimal netDisbursed = BigDecimal.ZERO;
        BigDecimal totalPayments = BigDecimal.ZERO;

        if (allDated) {
            List<CashFlow> sorted = rawFlows.stream()
                    .sorted(Comparator.comparing(CashFlow::date))
                    .toList();
            LocalDate origin = sorted.getFirst().date();
            BigDecimal periodsPerYear = BigDecimal.valueOf(freq.periodsPerYear());
            for (CashFlow cf : sorted) {
                BigDecimal t = dcc.yearFraction(origin, cf.date()).multiply(periodsPerYear, MC);
                flows.add(new IndexedFlow(t, cf.amount()));
                if (cf.amount().compareTo(BigDecimal.ZERO) < 0) {
                    netDisbursed = netDisbursed.add(cf.amount().negate(), MC);
                } else {
                    totalPayments = totalPayments.add(cf.amount(), MC);
                }
            }
        } else {
            for (CashFlow cf : rawFlows) {
                flows.add(new IndexedFlow(cf.periodIndex(), cf.amount()));
                if (cf.amount().compareTo(BigDecimal.ZERO) < 0) {
                    netDisbursed = netDisbursed.add(cf.amount().negate(), MC);
                } else {
                    totalPayments = totalPayments.add(cf.amount(), MC);
                }
            }
        }

        BigDecimal financeCharge = totalPayments.subtract(netDisbursed, MC);
        if (netDisbursed.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("CashFlow schedule must include at least one negative disbursement");
        }
        if (financeCharge.compareTo(BigDecimal.ZERO) <= 0) {
            return zeroResult(US_REG_Z_ACTUARIAL, netDisbursed, totalPayments, financeCharge, dcc, freq);
        }

        SolveOutput solved = solveNpvZeroPureBigDecimal(flows, netDisbursed);
        BigDecimal annualizedExact = solved.rate()
                .multiply(BigDecimal.valueOf(freq.periodsPerYear()), MC)
                .multiply(HUNDRED, MC);
        return buildResult(US_REG_Z_ACTUARIAL, annualizedExact, solved.rate(), netDisbursed,
                totalPayments, financeCharge, dcc, freq, solved.iterations(), solved.residual());
    }

    private static MathKernelResult solveDatedXirrEffective(
            String kernelId,
            List<CashFlow> rawFlows,
            PaymentFrequency freq,
            DayCountConvention dcc
    ) {
        if (rawFlows.size() > MAX_CASH_FLOWS) {
            throw new IllegalArgumentException("cashFlows exceeds maximum allowed size of " + MAX_CASH_FLOWS);
        }
        if (rawFlows.stream().anyMatch(cf -> cf.date() == null)) {
            throw new IllegalArgumentException(kernelId + " cash-flow mode requires dates on every cash flow");
        }
        List<CashFlow> sorted = rawFlows.stream()
                .sorted(Comparator.comparing(CashFlow::date))
                .toList();
        LocalDate origin = sorted.getFirst().date();

        List<IndexedFlow> flows = new ArrayList<>(sorted.size());
        BigDecimal netDisbursed = BigDecimal.ZERO;
        BigDecimal totalPayments = BigDecimal.ZERO;

        for (CashFlow cf : sorted) {
            BigDecimal yearFrac = dcc.yearFraction(origin, cf.date());
            flows.add(new IndexedFlow(yearFrac, cf.amount()));
            if (cf.amount().compareTo(BigDecimal.ZERO) < 0) {
                netDisbursed = netDisbursed.add(cf.amount().negate(), MC);
            } else {
                totalPayments = totalPayments.add(cf.amount(), MC);
            }
        }

        BigDecimal financeCharge = totalPayments.subtract(netDisbursed, MC);
        if (netDisbursed.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("CashFlow schedule must include at least one negative disbursement");
        }
        if (financeCharge.compareTo(BigDecimal.ZERO) <= 0) {
            return zeroResult(kernelId, netDisbursed, totalPayments, financeCharge, dcc, freq);
        }

        SolveOutput solved = solveNpvZeroPureBigDecimal(flows, netDisbursed);
        BigDecimal annualizedExact = solved.rate().multiply(HUNDRED, MC);
        BigDecimal periodicRate = BigDecimalMath.pow(
                BigDecimal.ONE.add(solved.rate(), MC),
                BigDecimal.ONE.divide(BigDecimal.valueOf(freq.periodsPerYear()), MC)
        ).subtract(BigDecimal.ONE, MC);

        return buildResult(kernelId, annualizedExact, periodicRate, netDisbursed,
                totalPayments, financeCharge, dcc, freq, solved.iterations(), solved.residual());
    }

    /**
     * Pure BigDecimal bisection solver for:
     *   PV(r) = pmt * (1 + r)^(-firstPeriod) * (1 - (1 + r)^(-n)) / (1 - (1 + r)^(-1))
     *         = pmt * (1 + r)^(1 - firstPeriod) * (1 - (1 + r)^(-n)) / r
     * When firstPeriod == 1, simplifies to standard ordinary annuity PV:
     *   PV(r) = pmt * (1 - (1 + r)^(-n)) / r.
     */
    private static SolveOutput solveEqualPeriodRate(
            BigDecimal pvTarget,
            BigDecimal pmt,
            int n,
            BigDecimal firstPeriodFraction
    ) {
        BigDecimal lo = INITIAL_LO;
        BigDecimal hi = INITIAL_HI;
        boolean regularFirst = firstPeriodFraction.compareTo(BigDecimal.ONE) == 0;

        // Expand upper bracket if rate exceeds 100% per period
        while (presentValue(pmt, hi, n, firstPeriodFraction, regularFirst).compareTo(pvTarget) > 0) {
            hi = hi.multiply(BigDecimal.TWO, MC);
            if (hi.compareTo(MAX_HI) > 0) {
                throw new IllegalArgumentException("Cash flows yield rate outside solver bounds (>1000 per period)");
            }
        }

        BigDecimal residualTol = scaledResidualTolerance(pvTarget);
        BigDecimal mid = lo;
        BigDecimal residual = BigDecimal.ZERO;
        int iter = 0;
        for (iter = 1; iter <= MAX_BISECTION_ITERS; iter++) {
            mid = lo.add(hi, MC).multiply(HALF, MC);
            BigDecimal pv = presentValue(pmt, mid, n, firstPeriodFraction, regularFirst);
            residual = pv.subtract(pvTarget, MC);
            if (hi.subtract(lo, MC).compareTo(RATE_TOLERANCE) <= 0
                    || residual.abs().compareTo(residualTol) <= 0) {
                break;
            }
            if (residual.compareTo(BigDecimal.ZERO) > 0) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        return new SolveOutput(mid, iter, residual.abs());
    }

    private static BigDecimal presentValue(
            BigDecimal pmt,
            BigDecimal r,
            int n,
            BigDecimal firstPeriodFraction,
            boolean regularFirst
    ) {
        if (r.compareTo(BigDecimal.ZERO) == 0) {
            return pmt.multiply(BigDecimal.valueOf(n), MC);
        }
        BigDecimal onePlusR = BigDecimal.ONE.add(r, MC);
        BigDecimal discountN = BigDecimalMath.powInt(onePlusR, -n);
        BigDecimal annuity = BigDecimal.ONE.subtract(discountN, MC).divide(r, MC);
        if (!regularFirst) {
            BigDecimal firstAdjust = BigDecimalMath.pow(onePlusR, BigDecimal.ONE.subtract(firstPeriodFraction, MC));
            annuity = annuity.multiply(firstAdjust, MC);
        }
        return pmt.multiply(annuity, MC);
    }

    /**
     * Pure BigDecimal bisection solver for arbitrary exponent NPV(r) = sum CF_k * (1 + r)^(-t_k) = 0.
     * Note: NPV(r) is monotonically decreasing for standard lending schedules (negative disbursement followed by positive repayments).
     */
    private static SolveOutput solveNpvZeroPureBigDecimal(List<IndexedFlow> flows, BigDecimal scaleRef) {
        BigDecimal lo = INITIAL_LO;
        BigDecimal hi = INITIAL_HI;
        BigDecimal residualTol = scaledResidualTolerance(scaleRef);

        while (npv(flows, hi).compareTo(BigDecimal.ZERO) > 0) {
            hi = hi.multiply(BigDecimal.TWO, MC);
            if (hi.compareTo(MAX_HI) > 0) {
                throw new IllegalArgumentException("Cash flows yield rate outside solver bounds");
            }
        }

        BigDecimal mid = lo;
        BigDecimal residual = BigDecimal.ZERO;
        int iter;
        for (iter = 1; iter <= MAX_BISECTION_ITERS; iter++) {
            mid = lo.add(hi, MC).multiply(HALF, MC);
            residual = npv(flows, mid);
            if (hi.subtract(lo, MC).compareTo(RATE_TOLERANCE) <= 0
                    || residual.abs().compareTo(residualTol) <= 0) {
                break;
            }
            if (residual.compareTo(BigDecimal.ZERO) > 0) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        return new SolveOutput(mid, iter, residual.abs());
    }

    private static BigDecimal npv(List<IndexedFlow> flows, BigDecimal rate) {
        BigDecimal onePlusR = BigDecimal.ONE.add(rate, MC);
        BigDecimal sum = BigDecimal.ZERO;
        for (IndexedFlow flow : flows) {
            if (flow.exponent().compareTo(BigDecimal.ZERO) == 0) {
                sum = sum.add(flow.amount(), MC);
            } else {
                BigDecimal factor = BigDecimalMath.pow(onePlusR, flow.exponent().negate());
                sum = sum.add(flow.amount().multiply(factor, MC), MC);
            }
        }
        return sum;
    }

    private static BigDecimal scaledResidualTolerance(BigDecimal target) {
        BigDecimal rel = target.abs().multiply(REL_RESIDUAL_TOL, MC);
        return rel.compareTo(MIN_RESIDUAL_TOL) < 0 ? MIN_RESIDUAL_TOL : rel;
    }

    private static BigDecimal resolveNetDisbursed(MathKernelRequest req) {
        BigDecimal sanctioned = requirePositive(req.sanctionedAmount(), "sanctionedAmount");
        BigDecimal feesLender = req.feesToLender() != null ? req.feesToLender() : BigDecimal.ZERO;
        BigDecimal fees3p = req.feesThirdPartyViaLender() != null ? req.feesThirdPartyViaLender() : BigDecimal.ZERO;
        if (feesLender.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("feesToLender must not be negative");
        }
        if (fees3p.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("feesThirdPartyViaLender must not be negative");
        }
        BigDecimal net = sanctioned.subtract(feesLender, MC).subtract(fees3p, MC);
        if (net.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("Net disbursed amount must be strictly positive");
        }
        return net;
    }

    private static BigDecimal requirePositiveOrDefault(BigDecimal val, String name) {
        if (val == null) {
            return BigDecimal.ONE;
        }
        if (val.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException(name + " must be strictly positive");
        }
        return val;
    }

    private static BigDecimal requirePositive(BigDecimal val, String name) {
        if (val == null || val.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException(name + " must be strictly positive");
        }
        return val;
    }

    private static int requirePositiveInt(Integer val, String name) {
        if (val == null || val <= 0) {
            throw new IllegalArgumentException(name + " must be a positive integer");
        }
        if (val > MAX_NUMBER_OF_PAYMENTS) {
            throw new IllegalArgumentException(name + " exceeds maximum allowed value of " + MAX_NUMBER_OF_PAYMENTS);
        }
        return val;
    }

    private static MathKernelResult zeroResult(
            String kernelId,
            BigDecimal netDisbursed,
            BigDecimal totalPayments,
            BigDecimal financeCharge,
            DayCountConvention dcc,
            PaymentFrequency freq
    ) {
        return new MathKernelResult(
                kernelId,
                BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP),
                BigDecimal.ZERO.setScale(10, RoundingMode.HALF_UP),
                BigDecimal.ZERO.setScale(12, RoundingMode.HALF_UP),
                netDisbursed,
                totalPayments,
                financeCharge,
                dcc,
                freq,
                0,
                BigDecimal.ZERO
        );
    }

    private static MathKernelResult buildResult(
            String kernelId,
            BigDecimal annualizedExact,
            BigDecimal periodicRate,
            BigDecimal netDisbursed,
            BigDecimal totalPayments,
            BigDecimal financeCharge,
            DayCountConvention dcc,
            PaymentFrequency freq,
            int iterations,
            BigDecimal residual
    ) {
        return new MathKernelResult(
                kernelId,
                annualizedExact.setScale(2, RoundingMode.HALF_UP),
                annualizedExact.setScale(10, RoundingMode.HALF_UP),
                periodicRate.setScale(12, RoundingMode.HALF_UP),
                netDisbursed,
                totalPayments,
                financeCharge,
                dcc,
                freq,
                iterations,
                residual.setScale(14, RoundingMode.HALF_UP)
        );
    }

    private record IndexedFlow(BigDecimal exponent, BigDecimal amount) {}

    private record SolveOutput(BigDecimal rate, int iterations, BigDecimal residual) {}
}
