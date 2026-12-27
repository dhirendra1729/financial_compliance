package com.kfs.sdk;

public class KfsSdkException extends RuntimeException {
    private final int status;
    private final String code;

    public KfsSdkException(int status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public KfsSdkException(int status, String code, String message, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.code = code;
    }

    public int getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    public static class IdempotencyConflictException extends KfsSdkException {
        public IdempotencyConflictException(String message) {
            super(409, "IDEMPOTENCY_CONFLICT", message);
        }
    }
}

