package com.kfs.cases;

/**
 * Thrown when a requested tenant-scoped case or waiver resource is not found or not visible under RLS.
 */
public class ResourceNotFoundException extends RuntimeException {
    public ResourceNotFoundException(String message) {
        super(message);
    }
}

