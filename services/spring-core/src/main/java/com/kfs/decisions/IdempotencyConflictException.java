package com.kfs.decisions;

/**
 * Thrown when an Idempotency-Key is reused within the same tenant with a different canonical request payload.
 * Intentionally carries a generic message so neither stored responses nor foreign digests are ever leaked.
 */
public class IdempotencyConflictException extends RuntimeException {

    public IdempotencyConflictException(String message) {
        super(message);
    }
}
