package com.kfs.engine.math;

import java.math.BigDecimal;

/**
 * Deterministic pure BigDecimal result emitted by a registered MathKernel.
 */
public record MathKernelResult(
        String kernelId,
        BigDecimal annualizedRatePercent,
        BigDecimal annualizedRateExact,
        BigDecimal periodicRate,
        BigDecimal netDisbursedAmount,
        BigDecimal totalPayments,
        BigDecimal totalFinanceCharge,
        DayCountConvention dayCountConvention,
        PaymentFrequency paymentFrequency,
        int iterations,
        BigDecimal residual
) {
}
