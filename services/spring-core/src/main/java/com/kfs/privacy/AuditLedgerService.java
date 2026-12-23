package com.kfs.privacy;

import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Append-only P^3 cryptographic audit ledger backed by RFC 8785 JCS + pg_advisory_xact_lock.
 * Never embeds raw PII; stores customer_pseudonym_token + salted HMAC provenance hashes.
 */
@Service
public class AuditLedgerService {

    public static final String GENESIS_PREV_HASH = "0".repeat(64);
    private static final String DOMAIN_PREFIX = "kfs.audit.v1";

    public record ChainVerificationResult(
            String chainId,
            boolean valid,
            int totalEvents,
            Long brokenSeq,
            String detail
    ) {}

    private final AuditLedgerRepository repository;
    private final JcsCanonicalizer canonicalizer;
    private final ObjectMapper objectMapper;
    private final TesseraOutboxService outboxService;

    public AuditLedgerService(
            AuditLedgerRepository repository,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper
    ) {
        this(repository, canonicalizer, objectMapper, (TesseraOutboxService) null);
    }

    @Autowired
    public AuditLedgerService(
            AuditLedgerRepository repository,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper,
            ObjectProvider<TesseraOutboxService> outboxServiceProvider
    ) {
        this(
                repository,
                canonicalizer,
                objectMapper,
                outboxServiceProvider != null ? outboxServiceProvider.getIfAvailable() : null
        );
    }

    public AuditLedgerService(
            AuditLedgerRepository repository,
            JcsCanonicalizer canonicalizer,
            ObjectMapper objectMapper,
            TesseraOutboxService outboxService
    ) {
        this.repository = repository;
        this.canonicalizer = canonicalizer;
        this.objectMapper = objectMapper;
        this.outboxService = outboxService;
    }

    @Transactional
    public AuditEventRow appendEvent(
            String chainId,
            String eventType,
            String customerPseudonymToken,
            String ruleId,
            Integer ruleVersionNum,
            String jurisdiction,
            String verdict,
            List<String> missingFields,
            Map<String, String> fieldHmacs,
            LocalDate legalRetentionUntil,
            Map<String, Object> extraDetails
    ) {
        String effectiveChain = (chainId == null || chainId.isBlank()) ? "default" : chainId.trim();
        repository.acquireChainLock(effectiveChain);

        String prevHash = repository.findLatestEntryHash(effectiveChain).orElse(GENESIS_PREV_HASH);
        Instant occurredAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        UUID eventId = UUID.randomUUID();

        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventId", eventId.toString());
        envelope.put("chainId", effectiveChain);
        envelope.put("eventType", eventType);
        if (customerPseudonymToken != null) envelope.put("customerPseudonymToken", customerPseudonymToken);
        if (ruleId != null) envelope.put("ruleId", ruleId);
        if (ruleVersionNum != null) envelope.put("ruleVersionNum", ruleVersionNum);
        if (jurisdiction != null) envelope.put("jurisdiction", jurisdiction);
        if (verdict != null) envelope.put("verdict", verdict);
        if (missingFields != null && !missingFields.isEmpty()) envelope.put("missingFields", missingFields);
        if (fieldHmacs != null && !fieldHmacs.isEmpty()) envelope.put("fieldHmacs", fieldHmacs);
        if (legalRetentionUntil != null) envelope.put("legalRetentionUntil", legalRetentionUntil.toString());
        if (extraDetails != null && !extraDetails.isEmpty()) envelope.put("details", extraDetails);

        String canonicalJcs = canonicalizer.canonicalizeObject(envelope);
        String entryHash = computeEntryHash(effectiveChain, prevHash, occurredAt, canonicalJcs);

        AuditEventRow row = repository.insertEvent(
                eventId,
                effectiveChain,
                eventType,
                customerPseudonymToken,
                ruleId,
                ruleVersionNum,
                jurisdiction,
                verdict,
                objectMapper.writeValueAsString(missingFields != null ? missingFields : List.of()),
                objectMapper.writeValueAsString(fieldHmacs != null ? fieldHmacs : Map.of()),
                canonicalJcs,
                prevHash,
                entryHash,
                legalRetentionUntil,
                occurredAt
        );
        if (outboxService != null) {
            outboxService.enqueue(row.chainId(), row.eventId(), row.entryHash());
        }
        return row;
    }

    public ChainVerificationResult verifyChain(String chainId) {
        String effectiveChain = (chainId == null || chainId.isBlank()) ? "default" : chainId.trim();
        List<AuditEventRow> events = repository.findChainEvents(effectiveChain);
        String expectedPrev = GENESIS_PREV_HASH;

        for (AuditEventRow row : events) {
            if (!expectedPrev.equals(row.prevHash())) {
                return new ChainVerificationResult(
                        effectiveChain, false, events.size(), row.seq(),
                        "prev_hash mismatch at seq=" + row.seq()
                );
            }
            Instant truncated = row.occurredAt().truncatedTo(ChronoUnit.MILLIS);
            String expectedEntry = computeEntryHash(
                    effectiveChain, row.prevHash(), truncated, row.canonicalJcsJson());
            if (!expectedEntry.equals(row.entryHash())) {
                return new ChainVerificationResult(
                        effectiveChain, false, events.size(), row.seq(),
                        "entry_hash mismatch at seq=" + row.seq()
                );
            }
            expectedPrev = row.entryHash();
        }
        return new ChainVerificationResult(effectiveChain, true, events.size(), null, "Hash chain intact");
    }

    public static String computeEntryHash(
            String chainId, String prevHash, Instant occurredAt, String canonicalJcsJson
    ) {
        String isoTs = DateTimeFormatter.ISO_INSTANT.format(occurredAt.truncatedTo(ChronoUnit.MILLIS));
        String material = DOMAIN_PREFIX + "|" + chainId + "|" + prevHash + "|" + isoTs + "|" + canonicalJcsJson;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(material.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}

