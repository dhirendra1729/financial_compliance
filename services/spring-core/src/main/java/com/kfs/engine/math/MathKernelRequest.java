package com.kfs.engine.math;

import java.math.BigDecimal;
import java.util.List;

/**
 * Input contract for pure BigDecimal multi-jurisdiction math kernels.
 */
public record MathKernelRequest(
        String kernelId,
        BigDecimal sanctionedAmount,
        BigDecimal feesToLender,
        BigDecimal feesThirdPartyViaLender,
        BigDecimal paymentAmount,
        Integer numberOfPayments,
        PaymentFrequency paymentFrequency,
        DayCountConvention dayCountConvention,
        BigDecimal firstPeriodFraction,
        List<CashFlow> cashFlows
) {
    public static MathKernelRequest regularSchedule(
            String kernelId,
            BigDecimal sanctionedAmount,
            BigDecimal feesToLender,
            BigDecimal feesThirdPartyViaLender,
            BigDecimal paymentAmount,
            int numberOfPayments,
            PaymentFrequency paymentFrequency,
            DayCountConvention dayCountConvention
    ) {
        return new MathKernelRequest(
                kernelId,
                sanctionedAmount,
                feesToLender,
                feesThirdPartyViaLender,
                paymentAmount,
                numberOfPayments,
                paymentFrequency != null ? paymentFrequency : PaymentFrequency.MONTHLY,
                dayCountConvention != null ? dayCountConvention : DayCountConvention.ACT_365,
                BigDecimal.ONE,
                null
        );
    }

    public static MathKernelRequest irregularFirstPeriod(
            String kernelId,
            BigDecimal sanctionedAmount,
            BigDecimal feesToLender,
            BigDecimal feesThirdPartyViaLender,
            BigDecimal paymentAmount,
            int numberOfPayments,
            PaymentFrequency paymentFrequency,
            DayCountConvention dayCountConvention,
            BigDecimal firstPeriodFraction
    ) {
        return new MathKernelRequest(
                kernelId,
                sanctionedAmount,
                feesToLender,
                feesThirdPartyViaLender,
                paymentAmount,
                numberOfPayments,
                paymentFrequency != null ? paymentFrequency : PaymentFrequency.MONTHLY,
                dayCountConvention != null ? dayCountConvention : DayCountConvention.ACT_365,
                firstPeriodFraction != null ? firstPeriodFraction : BigDecimal.ONE,
                null
        );
    }

    public static MathKernelRequest fromCashFlows(
            String kernelId,
            List<CashFlow> cashFlows,
            PaymentFrequency paymentFrequency,
            DayCountConvention dayCountConvention
    ) {
        return new MathKernelRequest(
                kernelId,
                null,
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                null,
                null,
                paymentFrequency != null ? paymentFrequency : PaymentFrequency.IRREGULAR,
                dayCountConvention != null ? dayCountConvention : DayCountConvention.ACT_365,
                null,
                cashFlows
        );
    }
}
