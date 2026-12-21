package com.kfs.ruleset;

/**
 * Thrown when a rule author attempts to self-approve their own drafted rule version,
 * violating the 4-eyes Maker-Checker segregation of duties control (GAP-04).
 */
public class MakerCheckerViolationException extends IllegalStateException {

    public MakerCheckerViolationException(String message) {
        super(message);
    }
}
