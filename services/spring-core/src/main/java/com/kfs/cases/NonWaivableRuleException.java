package com.kfs.cases;

/**
 * Thrown when a waiver is requested on an IPI_ALERT case or a non-waivable statutory rule.
 */
public class NonWaivableRuleException extends RuntimeException {
    public NonWaivableRuleException(String message) {
        super(message);
    }
}

