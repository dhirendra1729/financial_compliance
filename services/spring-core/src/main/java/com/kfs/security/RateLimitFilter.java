package com.kfs.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Lightweight per-tenant/IP in-memory token-bucket rate limiter (GAP-12).
 * Zero external dependencies; returns 429 Too Many Requests with Retry-After header.
 */
public class RateLimitFilter extends OncePerRequestFilter {

    public static final int MAX_TRACKED_KEYS = 10_000;
    public static final String OVERFLOW_BUCKET_KEY = "__overflow__";
    private static final long WINDOW_MS = 60_000L;
    private static final long OVERFLOW_CLEANUP_INTERVAL_MS = 5_000L;

    private static final class Bucket {
        final AtomicLong windowStartMs;
        final AtomicInteger count;

        Bucket(long nowMs) {
            this.windowStartMs = new AtomicLong(nowMs);
            this.count = new AtomicInteger(0);
        }
    }

    private final boolean enabled;
    private final int requestsPerMinute;
    private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();
    private final AtomicLong lastCleanupMs = new AtomicLong(System.currentTimeMillis());

    public RateLimitFilter(boolean enabled, int requestsPerMinute) {
        this.enabled = enabled;
        this.requestsPerMinute = Math.max(1, requestsPerMinute);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled) {
            return true;
        }
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        String path = request.getRequestURI();
        return path == null
                || "/actuator/health".equals(path)
                || path.startsWith("/actuator/health/")
                || "/api/v1/system/health".equals(path);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        long nowMs = System.currentTimeMillis();
        maybeEvictExpired(nowMs, WINDOW_MS);

        String key = resolveBucketKey(request);
        Bucket bucket = resolveOrAllocateBucket(key, nowMs);

        long windowStart = bucket.windowStartMs.get();
        if (nowMs - windowStart >= WINDOW_MS) {
            if (bucket.windowStartMs.compareAndSet(windowStart, nowMs)) {
                bucket.count.set(0);
            }
        }

        int current = bucket.count.incrementAndGet();
        if (current > requestsPerMinute) {
            long elapsedMs = Math.max(0L, nowMs - bucket.windowStartMs.get());
            long retryAfterSeconds = Math.max(1L, (WINDOW_MS - elapsedMs + 999L) / 1000L);
            response.setStatus(429);
            response.setHeader("Retry-After", String.valueOf(retryAfterSeconds));
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.getWriter().write(
                    "{\"status\":429,\"code\":\"RATE_LIMIT_EXCEEDED\",\"error\":\"Too Many Requests\","
                            + "\"message\":\"Rate limit exceeded. Retry after " + retryAfterSeconds + " seconds.\"}"
            );
            return;
        }

        filterChain.doFilter(request, response);
    }

    private String resolveBucketKey(HttpServletRequest request) {
        TenantContext.TenantScope scope = TenantContext.current();
        if (scope != null && scope.tenantId() != null && !scope.tenantId().isBlank()) {
            return "tenant:" + scope.tenantId();
        }
        String remote = request.getRemoteAddr();
        return "ip:" + (remote != null ? remote : "unknown");
    }

    private Bucket resolveOrAllocateBucket(String key, long nowMs) {
        Bucket existing = buckets.get(key);
        if (existing != null) {
            return existing;
        }
        synchronized (buckets) {
            existing = buckets.get(key);
            if (existing != null) {
                return existing;
            }
            if (buckets.size() >= MAX_TRACKED_KEYS) {
                maybeEvictExpired(nowMs, OVERFLOW_CLEANUP_INTERVAL_MS);
                if (buckets.size() >= MAX_TRACKED_KEYS) {
                    return buckets.computeIfAbsent(OVERFLOW_BUCKET_KEY, k -> new Bucket(nowMs));
                }
            }
            return buckets.computeIfAbsent(key, k -> new Bucket(nowMs));
        }
    }

    private void maybeEvictExpired(long nowMs, long minIntervalMs) {
        long last = lastCleanupMs.get();
        if (nowMs - last < minIntervalMs) {
            return;
        }
        if (!lastCleanupMs.compareAndSet(last, nowMs)) {
            return;
        }
        Iterator<Map.Entry<String, Bucket>> it = buckets.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Bucket> entry = it.next();
            if (nowMs - entry.getValue().windowStartMs.get() >= WINDOW_MS * 2) {
                it.remove();
            }
        }
    }
}
