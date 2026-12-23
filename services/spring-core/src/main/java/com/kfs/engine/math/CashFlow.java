package com.kfs.engine.math;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * Immutable cash flow entry for dated XIRR / Regulation Z / EU CCD2 schedules.
 * Sign convention for dated schedules:
 *   - negative amount = net advance/disbursement from lender perspective (outflow from lender, inflow to borrower)
 *   - positive amount = repayment/fee paid by borrower (inflow to lender, outflow from borrower)
 * For period-indexed schedules, periodIndex is in unit-periods (e.g., 1, 2, ..., n, or 1.5 for irregular first period).
 */
public record CashFlow(
        LocalDate date,
        BigDecimal amount,
        BigDecimal periodIndex
) {
    public CashFlow {
        if (amount == null) {
            throw new IllegalArgumentException("CashFlow amount is required");
        }
        if (date == null && periodIndex == null) {
            throw new IllegalArgumentException("CashFlow requires either date or periodIndex");
        }
    }

    public CashFlow(LocalDate date, BigDecimal amount) {
        this(date, amount, null);
    }

    public CashFlow(BigDecimal periodIndex, BigDecimal amount) {
        this(null, amount, periodIndex);
    }

    public CashFlow(int periodIndex, BigDecimal amount) {
        this(null, amount, BigDecimal.valueOf(periodIndex));
    }
}
