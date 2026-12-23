package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.math.AprCalculator;
import com.kfs.engine.math.BigDecimalMath;
import com.kfs.engine.math.CashFlow;
import com.kfs.engine.math.DayCountConvention;
import com.kfs.engine.math.MathKernelRegistry;
import com.kfs.engine.math.MathKernelRequest;
import com.kfs.engine.math.MathKernelResult;
import com.kfs.engine.math.PaymentFrequency;
import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class MathKernelRegistryTest {

    private final MathKernelRegistry registry = new MathKernelRegistry();

    @Test
    void testRbiNominalIrrMatchesAnnexBAndZeroDoubleResidual() {
        BigDecimal apr = AprCalculator.computeMonthlyIrrAprPercent(
                new BigDecimal("20000"),
                new BigDecimal("400"),
                BigDecimal.ZERO,
                new BigDecimal("970"),
                24
        );
        assertEquals(new BigDecimal("17.10"), apr);

        MathKernelResult res = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR,
                new BigDecimal("20000"),
                new BigDecimal("400"),
                BigDecimal.ZERO,
                new BigDecimal("970"),
                24,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_365
        ));
        assertEquals(new BigDecimal("17.10"), res.annualizedRatePercent());
        assertTrue(res.residual().abs().compareTo(new BigDecimal("1e-10")) <= 0);
        assertEquals(new BigDecimal("19600"), res.netDisbursedAmount());
        assertEquals(new BigDecimal("23280"), res.totalPayments());
        assertEquals(new BigDecimal("3680"), res.totalFinanceCharge());
    }

    @Test
    void testUsRegZActuarialRegularIrregularAndBiWeekly() {
        // Regular monthly schedule (matches nominal actuarial i * 12 * 100)
        MathKernelResult regMonthly = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.US_REG_Z_ACTUARIAL,
                new BigDecimal("10000"),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                new BigDecimal("888.49"),
                12,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_365
        ));
        assertEquals(new BigDecimal("12.00"), regMonthly.annualizedRatePercent());
        assertTrue(regMonthly.residual().abs().compareTo(new BigDecimal("1e-10")) <= 0);

        // Irregular longer first period (1.5 unit-periods) yields lower APR for identical payments
        MathKernelResult longFirst = registry.compute(MathKernelRequest.irregularFirstPeriod(
                MathKernelRegistry.US_REG_Z_ACTUARIAL,
                new BigDecimal("10000"),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                new BigDecimal("888.49"),
                12,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_365,
                new BigDecimal("1.5")
        ));
        assertTrue(longFirst.annualizedRateExact().compareTo(regMonthly.annualizedRateExact()) < 0);
        assertTrue(longFirst.residual().abs().compareTo(new BigDecimal("1e-10")) <= 0);

        // Dated Reg Z cash flow schedule with 12-month exact $10,000 -> 12% nominal
        List<CashFlow> flows = List.of(
                new CashFlow(LocalDate.of(2026, 1, 1), new BigDecimal("-10000")),
                new CashFlow(LocalDate.of(2026, 2, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 3, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 4, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 5, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 6, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 7, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 8, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 9, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 10, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 11, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2026, 12, 1), new BigDecimal("888.49")),
                new CashFlow(LocalDate.of(2027, 1, 1), new BigDecimal("888.49"))
        );
        MathKernelResult dated = registry.computeRegZAprFromCashFlows(
                flows, PaymentFrequency.MONTHLY, DayCountConvention.THIRTY_360);
        assertEquals(new BigDecimal("12.00"), dated.annualizedRatePercent());

        // Bi-weekly schedule (26 periods/year)
        MathKernelResult biWeekly = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.US_REG_Z_ACTUARIAL,
                new BigDecimal("5000"),
                new BigDecimal("100"),
                BigDecimal.ZERO,
                new BigDecimal("215"),
                26,
                PaymentFrequency.BI_WEEKLY,
                DayCountConvention.ACT_365
        ));
        assertTrue(biWeekly.annualizedRatePercent().compareTo(new BigDecimal("20.00")) > 0);
        assertTrue(biWeekly.residual().abs().compareTo(new BigDecimal("1e-10")) <= 0);
    }

    @Test
    void testEuCcdEffectiveAprExceedsNominalAndMatchesXirr() {
        // 1% monthly nominal = 12.00% nominal, ((1.01)^12 - 1) * 100 = 12.6825% effective
        MathKernelResult nominal = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR,
                new BigDecimal("10000"),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                new BigDecimal("888.49"),
                12,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_365
        ));
        MathKernelResult effective = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.EU_CCD_EFFECTIVE_APR,
                new BigDecimal("10000"),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                new BigDecimal("888.49"),
                12,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_ACT
        ));
        assertEquals(new BigDecimal("12.00"), nominal.annualizedRatePercent());
        assertEquals(new BigDecimal("12.68"), effective.annualizedRatePercent());
        assertTrue(effective.annualizedRateExact().compareTo(nominal.annualizedRateExact()) > 0);

        // Single bullet repayment of 11,000 after exactly 1 year on 10,000 -> 10.00% EU CCD2 XIRR
        MathKernelResult bullet = registry.computeEuCcdAprFromCashFlows(
                List.of(
                        new CashFlow(LocalDate.of(2024, 1, 1), new BigDecimal("-10000")),
                        new CashFlow(LocalDate.of(2025, 1, 1), new BigDecimal("11000"))
                ),
                DayCountConvention.ACT_ACT
        );
        assertEquals(new BigDecimal("10.00"), bullet.annualizedRatePercent());
        assertTrue(bullet.residual().abs().compareTo(new BigDecimal("1e-10")) <= 0);
    }

    @Test
    void testShariaProfitRateAndFlatHelper() {
        BigDecimal flat = registry.computeFlatShariaProfitRatePercent(
                new BigDecimal("10000"),
                new BigDecimal("1000"),
                12,
                PaymentFrequency.MONTHLY
        );
        assertEquals(new BigDecimal("10.00"), flat);

        // Monthly installment = 11,000 / 12 = 916.67 -> reducing-balance effective profit rate ~ 19.56%
        MathKernelResult sharia = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.SHARIA_PROFIT_RATE,
                new BigDecimal("10000"),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                new BigDecimal("916.67"),
                12,
                PaymentFrequency.MONTHLY,
                DayCountConvention.ACT_365
        ));
        assertTrue(sharia.annualizedRatePercent().compareTo(new BigDecimal("19.00")) > 0);
        assertTrue(sharia.annualizedRatePercent().compareTo(new BigDecimal("20.00")) < 0);
        assertTrue(sharia.residual().abs().compareTo(new BigDecimal("1e-10")) <= 0);
    }

    @Test
    void testBigDecimalMathIdentitiesAndUnsupportedKernelRejected() {
        BigDecimal base = new BigDecimal("1.0725");
        BigDecimal exp = new BigDecimal("0.3333333333333333333333333333333333");
        BigDecimal root = BigDecimalMath.pow(base, exp);
        BigDecimal back = root.pow(3, MathContext.DECIMAL128);
        assertTrue(back.subtract(base, MathContext.DECIMAL128).abs().compareTo(new BigDecimal("1e-28")) < 0);

        BigDecimal roundTrip = BigDecimalMath.exp(BigDecimalMath.ln(new BigDecimal("2.718281828459045")));
        assertTrue(roundTrip.subtract(new BigDecimal("2.718281828459045"), MathContext.DECIMAL128)
                .abs().compareTo(new BigDecimal("1e-28")) < 0);

        assertThrows(IllegalArgumentException.class, () -> registry.compute(MathKernelRequest.regularSchedule(
                "UNKNOWN_KERNEL", new BigDecimal("1000"), BigDecimal.ZERO, BigDecimal.ZERO,
                new BigDecimal("100"), 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365
        )));
    }
}
