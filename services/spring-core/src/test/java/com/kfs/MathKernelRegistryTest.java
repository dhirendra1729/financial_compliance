package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.engine.ast.CelLeafEvaluator;
import com.kfs.engine.ast.EvaluationContext;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.engine.ast.RuleNode;
import com.kfs.engine.ast.TraceNode;
import com.kfs.engine.ast.Verdict;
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
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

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

    @Test
    void testExactAnalyticalSixDecimalPlaceVectorsAcrossAllKernels() {
        // Exact analytical payment for P = 10,000, r = 0.01/month, n = 12:
        // PMT = P * r / (1 - (1 + r)^(-12))
        MathContext mc = MathContext.DECIMAL128;
        BigDecimal principal = new BigDecimal("10000");
        BigDecimal monthlyRate = new BigDecimal("0.01");
        BigDecimal exactPmt = principal.multiply(monthlyRate, mc)
                .divide(BigDecimal.ONE.subtract(BigDecimalMath.powInt(BigDecimal.ONE.add(monthlyRate, mc), -12), mc), mc);
        BigDecimal sixDpTol = new BigDecimal("0.000001");
        BigDecimal residualTol = new BigDecimal("1e-10");

        // 1. RBI_NOMINAL_IRR: 0.01 * 12 * 100 = 12.000000%
        MathKernelResult rbi = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR, principal, BigDecimal.ZERO, BigDecimal.ZERO,
                exactPmt, 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365));
        assertTrue(rbi.annualizedRateExact().subtract(new BigDecimal("12.000000"), mc).abs().compareTo(sixDpTol) <= 0,
                "RBI expected 12.000000, got " + rbi.annualizedRateExact());
        assertTrue(rbi.residual().abs().compareTo(residualTol) <= 0);

        // 2. US_REG_Z_ACTUARIAL (monthly): 0.01 * 12 * 100 = 12.000000%
        MathKernelResult regZMonthly = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.US_REG_Z_ACTUARIAL, principal, BigDecimal.ZERO, BigDecimal.ZERO,
                exactPmt, 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365));
        assertTrue(regZMonthly.annualizedRateExact().subtract(new BigDecimal("12.000000"), mc).abs().compareTo(sixDpTol) <= 0,
                "Reg Z monthly expected 12.000000, got " + regZMonthly.annualizedRateExact());
        assertTrue(regZMonthly.residual().abs().compareTo(residualTol) <= 0);

        // 3. US_REG_Z_ACTUARIAL (weekly): exact r = 0.002/week, n = 52 -> 0.002 * 52 * 100 = 10.400000%
        BigDecimal weeklyRate = new BigDecimal("0.002");
        BigDecimal weeklyPmt = principal.multiply(weeklyRate, mc)
                .divide(BigDecimal.ONE.subtract(BigDecimalMath.powInt(BigDecimal.ONE.add(weeklyRate, mc), -52), mc), mc);
        MathKernelResult regZWeekly = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.US_REG_Z_ACTUARIAL, principal, BigDecimal.ZERO, BigDecimal.ZERO,
                weeklyPmt, 52, PaymentFrequency.WEEKLY, DayCountConvention.ACT_365));
        assertTrue(regZWeekly.annualizedRateExact().subtract(new BigDecimal("10.400000"), mc).abs().compareTo(sixDpTol) <= 0,
                "Reg Z weekly expected 10.400000, got " + regZWeekly.annualizedRateExact());
        assertTrue(regZWeekly.residual().abs().compareTo(residualTol) <= 0);

        // 4. EU_CCD_EFFECTIVE_APR: ((1.01)^12 - 1) * 100 = 12.6825030132...%
        BigDecimal expectedEffective = BigDecimalMath.powInt(new BigDecimal("1.01"), 12)
                .subtract(BigDecimal.ONE, mc)
                .multiply(new BigDecimal("100"), mc);
        MathKernelResult eu = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.EU_CCD_EFFECTIVE_APR, principal, BigDecimal.ZERO, BigDecimal.ZERO,
                exactPmt, 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_ACT));
        assertTrue(eu.annualizedRateExact().subtract(expectedEffective, mc).abs().compareTo(sixDpTol) <= 0,
                "EU expected " + expectedEffective + ", got " + eu.annualizedRateExact());
        assertTrue(eu.residual().abs().compareTo(residualTol) <= 0);

        // 5. EU_CCD_EFFECTIVE_APR dated XIRR with ACT_365 (non-leap year 2025: 365 days -> 10.000000% exact)
        MathKernelResult euXirrAct365 = registry.computeEuCcdAprFromCashFlows(
                List.of(
                        new CashFlow(LocalDate.of(2025, 1, 1), new BigDecimal("-10000")),
                        new CashFlow(LocalDate.of(2026, 1, 1), new BigDecimal("11000"))
                ),
                DayCountConvention.ACT_365
        );
        assertTrue(euXirrAct365.annualizedRateExact().subtract(new BigDecimal("10.000000"), mc).abs().compareTo(sixDpTol) <= 0,
                "EU XIRR ACT_365 expected 10.000000, got " + euXirrAct365.annualizedRateExact());
        assertTrue(euXirrAct365.residual().abs().compareTo(residualTol) <= 0);

        // 6. SHARIA_PROFIT_RATE reducing-balance equivalent matches ((1.01)^12 - 1) * 100
        MathKernelResult sharia = registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.SHARIA_PROFIT_RATE, principal, BigDecimal.ZERO, BigDecimal.ZERO,
                exactPmt, 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365));
        assertTrue(sharia.annualizedRateExact().subtract(expectedEffective, mc).abs().compareTo(sixDpTol) <= 0,
                "Sharia expected " + expectedEffective + ", got " + sharia.annualizedRateExact());
        assertTrue(sharia.residual().abs().compareTo(residualTol) <= 0);

        // 7. Flat Sharia profit rate: 1,500 profit on 10,000 over 18 months (1.5 years) = 10.00%
        assertEquals(new BigDecimal("10.00"), registry.computeFlatShariaProfitRatePercent(
                new BigDecimal("10000"), new BigDecimal("1500"), 18, PaymentFrequency.MONTHLY));
    }

    @Test
    void testRuleEvaluatorBackwardCompatibleAndElevenArgAprIrrCheckJson() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        RuleEvaluator evaluator = new RuleEvaluator(new CelLeafEvaluator(), registry, 32, true);

        // Legacy JSON without kernelId / dayCountConvention / paymentFrequency -> defaults to RBI_NOMINAL_IRR
        String legacyJson = """
                {
                  "op": "APR_IRR_CHECK",
                  "nodeId": "legacy-apr",
                  "sanctionedAmountField": "sanctioned_amount",
                  "feesToReField": "fees_to_re",
                  "feesThirdPartyViaReField": "fees_third_party_via_re",
                  "epiAmountField": "epi_amount",
                  "tenureMonthsField": "tenure_months",
                  "statedAprField": "stated_apr_pct",
                  "tolerancePercent": 0.10
                }
                """;
        RuleNode legacyNode = mapper.readValue(legacyJson, RuleNode.class);
        EvaluationContext rbiCtx = new EvaluationContext(
                "CO-1", "RBI_NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of(
                        "sanctioned_amount", 20000,
                        "fees_to_re", 400,
                        "fees_third_party_via_re", 0,
                        "epi_amount", 970,
                        "tenure_months", 24,
                        "stated_apr_pct", 17.10
                )
        );
        TraceNode legacyTrace = evaluator.evaluate(legacyNode, rbiCtx);
        assertEquals(Verdict.PASS, legacyTrace.verdict());
        assertEquals("RBI_NOMINAL_IRR", legacyTrace.observedValues().get("kernelId"));
        assertEquals("ACT_365", legacyTrace.observedValues().get("dayCountConvention"));
        assertEquals("MONTHLY", legacyTrace.observedValues().get("paymentFrequency"));

        // 11-arg constructor / JSON with EU_CCD_EFFECTIVE_APR, ACT_ACT, MONTHLY
        RuleNode.AprIrrCheck elevenArg = new RuleNode.AprIrrCheck(
                "eu-apr", "sanctioned_amount", "fees_to_re", "fees_third_party_via_re",
                "epi_amount", "tenure_months", "stated_apr_pct", new BigDecimal("0.05"),
                "EU_CCD_EFFECTIVE_APR", "ACT_ACT", "MONTHLY"
        );
        EvaluationContext euCtx = new EvaluationContext(
                "CO-EU", "BANK", List.of("DE"), "DE", LocalDate.of(2026, 12, 1),
                Map.of(
                        "sanctioned_amount", 10000,
                        "fees_to_re", 0,
                        "fees_third_party_via_re", 0,
                        "epi_amount", 888.49,
                        "tenure_months", 12,
                        "stated_apr_pct", 12.68
                )
        );
        TraceNode euTrace = evaluator.evaluate(elevenArg, euCtx);
        assertEquals(Verdict.PASS, euTrace.verdict());
        assertEquals("EU_CCD_EFFECTIVE_APR", euTrace.observedValues().get("kernelId"));
        assertEquals("ACT_ACT", euTrace.observedValues().get("dayCountConvention"));

        // Same rule fails if stated APR uses nominal 12.00% instead of effective 12.68%
        EvaluationContext euMismatchCtx = new EvaluationContext(
                "CO-EU", "BANK", List.of("DE"), "DE", LocalDate.of(2026, 12, 1),
                Map.of(
                        "sanctioned_amount", 10000,
                        "fees_to_re", 0,
                        "fees_third_party_via_re", 0,
                        "epi_amount", 888.49,
                        "tenure_months", 12,
                        "stated_apr_pct", 12.00
                )
        );
        assertEquals(Verdict.FAIL, evaluator.evaluate(elevenArg, euMismatchCtx).verdict());

        // Missing field returns INDETERMINATE with missingFields populated
        EvaluationContext missingCtx = new EvaluationContext(
                "CO-EU", "BANK", List.of("DE"), "DE", LocalDate.of(2026, 12, 1),
                Map.of("sanctioned_amount", 10000)
        );
        TraceNode indetTrace = evaluator.evaluate(elevenArg, missingCtx);
        assertEquals(Verdict.INDETERMINATE, indetTrace.verdict());
        assertTrue(indetTrace.missingFields().contains("stated_apr_pct"));
    }

    @Test
    void testSecurityBoundsAndFractionalTenureFailClosed() {
        // BigDecimalMath.ln(1e10000) finishes in O(1) and matches 10000 * ln(10)
        BigDecimal lnHuge = BigDecimalMath.ln(new BigDecimal("1e10000"));
        BigDecimal expected = BigDecimalMath.ln(BigDecimal.TEN).multiply(BigDecimal.valueOf(10_000), MathContext.DECIMAL128);
        assertTrue(lnHuge.subtract(expected, MathContext.DECIMAL128).abs().compareTo(new BigDecimal("1e-25")) < 0);

        // BigDecimalMath.ln(1e20000) rejected
        assertThrows(ArithmeticException.class, () -> BigDecimalMath.ln(new BigDecimal("1e20000")));
        assertThrows(IllegalArgumentException.class, () -> BigDecimalMath.powInt(BigDecimal.TEN, Integer.MIN_VALUE));

        // DayCountConvention.ACT_ACT extreme span (>200 years) rejected
        assertThrows(IllegalArgumentException.class, () -> DayCountConvention.ACT_ACT.yearFraction(
                LocalDate.of(1900, 1, 1), LocalDate.of(2200, 1, 1)));

        // numberOfPayments > 1200 rejected
        assertThrows(IllegalArgumentException.class, () -> registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR, new BigDecimal("10000"), BigDecimal.ZERO, BigDecimal.ZERO,
                new BigDecimal("100"), 1201, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365)));

        // Negative fees rejected
        assertThrows(IllegalArgumentException.class, () -> registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR, new BigDecimal("10000"), new BigDecimal("-10"), BigDecimal.ZERO,
                new BigDecimal("900"), 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365)));
        assertThrows(IllegalArgumentException.class, () -> registry.compute(MathKernelRequest.regularSchedule(
                MathKernelRegistry.RBI_NOMINAL_IRR, new BigDecimal("10000"), BigDecimal.ZERO, new BigDecimal("-1"),
                new BigDecimal("900"), 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365)));

        // Non-positive firstPeriodFraction rejected
        assertThrows(IllegalArgumentException.class, () -> registry.compute(MathKernelRequest.irregularFirstPeriod(
                MathKernelRegistry.US_REG_Z_ACTUARIAL, new BigDecimal("10000"), BigDecimal.ZERO, BigDecimal.ZERO,
                new BigDecimal("888.49"), 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_365, BigDecimal.ZERO)));
        assertThrows(IllegalArgumentException.class, () -> registry.compute(MathKernelRequest.irregularFirstPeriod(
                MathKernelRegistry.EU_CCD_EFFECTIVE_APR, new BigDecimal("10000"), BigDecimal.ZERO, BigDecimal.ZERO,
                new BigDecimal("888.49"), 12, PaymentFrequency.MONTHLY, DayCountConvention.ACT_ACT, new BigDecimal("-0.5"))));

        // RuleEvaluator.evalAprIrr with fractional tenure 12.5 returns INDETERMINATE
        RuleEvaluator evaluator = new RuleEvaluator(new CelLeafEvaluator(), registry, 32, true);
        RuleNode.AprIrrCheck node = new RuleNode.AprIrrCheck(
                "frac-tenure", "sanctioned_amount", "fees_to_re", "fees_third_party_via_re",
                "epi_amount", "tenure_months", "stated_apr_pct", new BigDecimal("0.05"),
                "RBI_NOMINAL_IRR", "ACT_365", "MONTHLY"
        );
        EvaluationContext fracCtx = new EvaluationContext(
                "CO-1", "NBFC", List.of("MH"), "MH", LocalDate.of(2026, 4, 1),
                Map.of(
                        "sanctioned_amount", 10000,
                        "fees_to_re", 0,
                        "fees_third_party_via_re", 0,
                        "epi_amount", 888.49,
                        "tenure_months", new BigDecimal("12.5"),
                        "stated_apr_pct", 12.00
                )
        );
        assertEquals(Verdict.INDETERMINATE, evaluator.evaluate(node, fracCtx).verdict());
    }
}
