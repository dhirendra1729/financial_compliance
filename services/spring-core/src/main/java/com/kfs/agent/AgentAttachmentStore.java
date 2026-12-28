package com.kfs.agent;

import com.kfs.client.PythonLlmClient.AgentAttachmentSummary;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

/**
 * Bounded, tenant/subject-scoped in-memory attachment store for Compliance Agent uploads.
 * Enforces max 20 entries, max 15 MiB per file, strict extension allowlist (.pdf, .txt, .csv),
 * filename sanitization, %PDF- magic prefix validation, and 10-minute TTL eviction.
 */
@Service
public class AgentAttachmentStore {

    public static final int MAX_ENTRIES = 20;
    public static final long MAX_FILE_BYTES = 15L * 1024L * 1024L;
    public static final int MAX_PREVIEW_CHARS = 4000;

    private static final byte[] PDF_MAGIC_PREFIX = "%PDF-".getBytes(StandardCharsets.US_ASCII);
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of(".pdf", ".txt", ".csv");

    public static class PayloadTooLargeException extends IllegalArgumentException {
        public PayloadTooLargeException(String message) {
            super(message);
        }
    }

    public record StoredAttachment(
            String attachmentId,
            String tenantId,
            String subject,
            String filename,
            String kind,
            long sizeBytes,
            byte[] bytes,
            String previewText,
            Instant createdAt,
            Instant expiresAt
    ) {
        public AgentAttachmentSummary toSummary() {
            return new AgentAttachmentSummary(filename, kind, sizeBytes, previewText);
        }
    }

    private final long ttlSeconds;
    private final Clock clock;
    private final ConcurrentHashMap<String, StoredAttachment> entries = new ConcurrentHashMap<>();

    @Autowired
    public AgentAttachmentStore(
            @Value("${kfs.agent.attachment-ttl-seconds:600}") long ttlSeconds
    ) {
        this(ttlSeconds, Clock.systemUTC());
    }

    public AgentAttachmentStore(long ttlSeconds, Clock clock) {
        this.ttlSeconds = Math.max(1L, ttlSeconds);
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    public StoredAttachment store(String tenantId, String subject, MultipartFile file) throws IOException {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Uploaded file is empty");
        }
        if (file.getSize() > MAX_FILE_BYTES) {
            throw new PayloadTooLargeException(
                    "Uploaded file exceeds maximum allowed size of " + MAX_FILE_BYTES + " bytes");
        }
        return storeBytes(tenantId, subject, file.getOriginalFilename(), file.getBytes());
    }

    public StoredAttachment storeBytes(String tenantId, String subject, String originalFilename, byte[] content) {
        if (tenantId == null || tenantId.isBlank() || subject == null || subject.isBlank()) {
            throw new IllegalArgumentException("tenantId and subject are required for attachment storage");
        }
        if (content == null || content.length == 0) {
            throw new IllegalArgumentException("Uploaded file is empty");
        }
        if (content.length > MAX_FILE_BYTES) {
            throw new PayloadTooLargeException(
                    "Uploaded file exceeds maximum allowed size of " + MAX_FILE_BYTES + " bytes");
        }

        String safeName = sanitizeFilename(originalFilename);
        String ext = extractExtension(safeName);
        if (!ALLOWED_EXTENSIONS.contains(ext)) {
            throw new IllegalArgumentException("Only .pdf, .txt, and .csv files are supported");
        }

        if (".pdf".equals(ext)) {
            if (content.length < PDF_MAGIC_PREFIX.length
                    || !Arrays.equals(Arrays.copyOf(content, PDF_MAGIC_PREFIX.length), PDF_MAGIC_PREFIX)) {
                throw new IllegalArgumentException("Uploaded .pdf file is missing valid %PDF- header");
            }
        }

        String kind = ext.substring(1); // "pdf", "txt", or "csv"
        String previewText = buildPreview(kind, safeName, content);
        Instant now = clock.instant();
        Instant expiresAt = now.plusSeconds(ttlSeconds);
        String attachmentId = UUID.randomUUID().toString();

        StoredAttachment stored = new StoredAttachment(
                attachmentId,
                tenantId.trim(),
                subject.trim(),
                safeName,
                kind,
                content.length,
                Arrays.copyOf(content, content.length),
                previewText,
                now,
                expiresAt
        );

        synchronized (this) {
            evictExpiredLocked(now);
            while (entries.size() >= MAX_ENTRIES) {
                Optional<Map.Entry<String, StoredAttachment>> oldest = entries.entrySet().stream()
                        .min(Comparator.comparing(e -> e.getValue().createdAt()));
                if (oldest.isEmpty()) {
                    break;
                }
                entries.remove(oldest.get().getKey());
            }
            entries.put(attachmentId, stored);
        }
        return stored;
    }

    public Optional<StoredAttachment> peek(String attachmentId, String tenantId, String subject) {
        if (isBlank(attachmentId) || isBlank(tenantId) || isBlank(subject)) {
            return Optional.empty();
        }
        StoredAttachment found = entries.get(attachmentId.trim());
        if (found == null) {
            return Optional.empty();
        }
        if (!found.expiresAt().isAfter(clock.instant())) {
            entries.remove(attachmentId.trim(), found);
            return Optional.empty();
        }
        if (!found.tenantId().equals(tenantId.trim()) || !found.subject().equals(subject.trim())) {
            return Optional.empty();
        }
        return Optional.of(found);
    }

    public Optional<StoredAttachment> consume(String attachmentId, String tenantId, String subject) {
        if (isBlank(attachmentId) || isBlank(tenantId) || isBlank(subject)) {
            return Optional.empty();
        }
        synchronized (this) {
            String key = attachmentId.trim();
            StoredAttachment found = entries.get(key);
            if (found == null) {
                return Optional.empty();
            }
            if (!found.expiresAt().isAfter(clock.instant())) {
                entries.remove(key, found);
                return Optional.empty();
            }
            if (!found.tenantId().equals(tenantId.trim()) || !found.subject().equals(subject.trim())) {
                return Optional.empty();
            }
            entries.remove(key, found);
            return Optional.of(found);
        }
    }

    public void evict(String attachmentId, String tenantId, String subject) {
        if (isBlank(attachmentId) || isBlank(tenantId) || isBlank(subject)) {
            return;
        }
        synchronized (this) {
            String key = attachmentId.trim();
            StoredAttachment found = entries.get(key);
            if (found != null
                    && found.tenantId().equals(tenantId.trim())
                    && found.subject().equals(subject.trim())) {
                entries.remove(key, found);
            }
        }
    }

    public int size() {
        synchronized (this) {
            evictExpiredLocked(clock.instant());
            return entries.size();
        }
    }

    private void evictExpiredLocked(Instant now) {
        entries.entrySet().removeIf(entry -> !entry.getValue().expiresAt().isAfter(now));
    }

    public static String sanitizeFilename(String originalFilename) {
        if (originalFilename == null || originalFilename.isBlank()) {
            return "document.txt";
        }
        String cleaned = originalFilename
                .replace("\r", "")
                .replace("\n", "")
                .replace("\u0000", "")
                .replace("\"", "")
                .replace('\\', '/');
        String base;
        try {
            Path fileName = Path.of(cleaned).getFileName();
            base = fileName != null ? fileName.toString().trim() : "";
        } catch (InvalidPathException ex) {
            int lastSlash = cleaned.lastIndexOf('/');
            base = (lastSlash >= 0 ? cleaned.substring(lastSlash + 1) : cleaned).trim();
        }
        base = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (base.isEmpty() || ".".equals(base) || "..".equals(base)) {
            return "document.txt";
        }
        String ext = extractExtension(base);
        if (ext.equals(base.toLowerCase(Locale.ROOT))) {
            return "document" + ext;
        }
        return base;
    }

    private static String extractExtension(String filename) {
        int idx = filename.lastIndexOf('.');
        if (idx < 0 || idx == filename.length() - 1) {
            return "";
        }
        return filename.substring(idx).toLowerCase(Locale.ROOT);
    }

    private static String buildPreview(String kind, String safeName, byte[] content) {
        if ("pdf".equals(kind)) {
            return "[PDF attached: " + safeName + " (" + content.length + " bytes). Call audit_attached_document to extract text and run compliance checks.]";
        }
        String decoded = new String(content, StandardCharsets.UTF_8).replace("\u0000", "");
        if (decoded.length() > MAX_PREVIEW_CHARS) {
            return decoded.substring(0, MAX_PREVIEW_CHARS) + "\n...[truncated]";
        }
        return decoded;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
