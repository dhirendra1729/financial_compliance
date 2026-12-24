package com.kfs.privacy;

import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService.ChainVerificationResult;
import com.kfs.privacy.TesseraClient.TesseraAnchorRow;
import com.kfs.privacy.TesseraClient.TesseraCheckpointResponse;
import com.kfs.privacy.TesseraClient.TesseraInclusionProofResponse;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/**
 * Exports self-contained, offline-verifiable {@code kfsproof.v1} attestation bundles
 * matching the Go {@code kfs-verify} CLI and Tessera {@code anchor.LeafRecord} wire contract.
 */
@Service
public class KfsProofBundleService {

    public static final String FORMAT_VERSION = "kfsproof.v1";
    public static final String DEFAULT_ORIGIN = "kfs.audit.log";
    public static final Pattern CHAIN_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,128}$");
    private static final Pattern HEX64_PATTERN = Pattern.compile("^[0-9a-f]{64}$");

    public record KfsProofBundle(
            String formatVersion,
            String exportedAt,
            String chainId,
            String origin,
            String verifierKey,
            String checkpointText,
            long treeSize,
            String rootHashHex,
            List<BundleEvent> events
    ) {}

    public record BundleEvent(
            long seq,
            String eventId,
            String prevHash,
            String entryHash,
            String occurredAt,
            String canonicalJcsJson,
            long leafIndex,
            String leafHashHex,
            List<String> proofHashesHex,
            String leafDataJson
    ) {}

    private final AuditLedgerRepository ledgerRepository;
    private final AuditLedgerService ledgerService;
    private final TesseraClient tesseraClient;

    public KfsProofBundleService(
            AuditLedgerRepository ledgerRepository,
            AuditLedgerService ledgerService,
            TesseraClient tesseraClient
    ) {
        this.ledgerRepository = ledgerRepository;
        this.ledgerService = ledgerService;
        this.tesseraClient = tesseraClient;
    }

    public KfsProofBundle exportBundle(String rawChainId) {
        return exportBundle(rawChainId, true);
    }

    public KfsProofBundle exportBundle(String rawChainId, boolean requireAllAnchored) {
        String chainId = validateChainId(rawChainId);

        // Strictly RLS-scoped under active tenant context (FORCE RLS on audit.audit_events).
        List<AuditEventRow> events = ledgerRepository.findChainEvents(chainId);
        if (events.isEmpty()) {
            throw new IllegalArgumentException("No audit events found for chainId: " + chainId);
        }

        ChainVerificationResult verification = ledgerService.verifyChain(chainId);
        if (verification == null || !verification.valid()) {
            String detail = verification != null ? verification.detail() : "unknown verification failure";
            throw new IllegalStateException("Audit chain integrity check failed for chainId=" + chainId + ": " + detail);
        }

        TesseraCheckpointResponse checkpoint = tesseraClient.fetchLatestCheckpoint();
        if (checkpoint == null
                || isBlank(checkpoint.checkpointText())
                || isBlank(checkpoint.verifierKey())
                || isBlank(checkpoint.rootHashHex())
                || checkpoint.treeSize() <= 0) {
            throw new IllegalStateException("Tessera signed checkpoint is unavailable or incomplete");
        }
        String origin = !isBlank(checkpoint.origin()) ? checkpoint.origin().trim() : DEFAULT_ORIGIN;

        List<BundleEvent> bundleEvents = new ArrayList<>(events.size());
        for (AuditEventRow ev : events) {
            Optional<TesseraAnchorRow> anchorOpt = tesseraClient.findAnchorForEvent(ev.eventId());
            if (anchorOpt.isEmpty()) {
                if (requireAllAnchored) {
                    throw new IllegalStateException("Chain contains unanchored event: " + ev.eventId());
                }
                // Stop at the first unanchored event to preserve a contiguous prevHash chain prefix.
                break;
            }
            TesseraAnchorRow anchor = anchorOpt.get();
            if (!ev.entryHash().equals(anchor.entryHash()) || !ev.chainId().equals(anchor.chainId())) {
                throw new IllegalStateException("Tessera anchor metadata mismatch for event: " + ev.eventId());
            }

            TesseraInclusionProofResponse proof = tesseraClient.verifyInclusionProofForEvent(ev.eventId());
            if (proof == null || !proof.verified()) {
                throw new IllegalStateException("Inclusion proof failed verification for event: " + ev.eventId());
            }
            if (proof.treeSize() != checkpoint.treeSize()
                    || !checkpoint.rootHashHex().equals(proof.rootHashHex())) {
                throw new IllegalStateException("Checkpoint advanced during bundle export; retry");
            }
            if (proof.leafIndex() != anchor.leafIndex()) {
                throw new IllegalStateException("Inclusion proof leafIndex mismatch for event: " + ev.eventId());
            }
            if (isBlank(proof.leafHashHex()) || !HEX64_PATTERN.matcher(proof.leafHashHex()).matches()) {
                throw new IllegalStateException("Invalid leafHashHex returned for event: " + ev.eventId());
            }

            String occurredAtIso = DateTimeFormatter.ISO_INSTANT.format(
                    ev.occurredAt().truncatedTo(ChronoUnit.MILLIS));
            String leafDataJson = serializeLeafRecordJson(ev.chainId(), ev.seq(), ev.eventId(), ev.entryHash());

            bundleEvents.add(new BundleEvent(
                    ev.seq(),
                    ev.eventId().toString(),
                    ev.prevHash(),
                    ev.entryHash(),
                    occurredAtIso,
                    ev.canonicalJcsJson(),
                    proof.leafIndex(),
                    proof.leafHashHex(),
                    proof.proofHashesHex() != null ? List.copyOf(proof.proofHashesHex()) : List.of(),
                    leafDataJson
            ));
        }

        if (bundleEvents.isEmpty()) {
            throw new IllegalStateException("No anchored audit events available for chainId: " + chainId);
        }

        String exportedAt = DateTimeFormatter.ISO_INSTANT.format(Instant.now().truncatedTo(ChronoUnit.SECONDS));
        return new KfsProofBundle(
                FORMAT_VERSION,
                exportedAt,
                chainId,
                origin,
                checkpoint.verifierKey(),
                checkpoint.checkpointText(),
                checkpoint.treeSize(),
                checkpoint.rootHashHex(),
                List.copyOf(bundleEvents)
        );
    }

    /**
     * Produces the exact compact JSON byte layout emitted by Go {@code encoding/json.Marshal}
     * on {@code anchor.LeafRecord{ChainID, Seq, EventID, EntryHash}}.
     */
    public static String serializeLeafRecordJson(String chainId, long seq, UUID eventId, String entryHash) {
        String validChain = validateChainId(chainId);
        if (eventId == null) {
            throw new IllegalArgumentException("eventId is required");
        }
        if (entryHash == null || !HEX64_PATTERN.matcher(entryHash).matches()) {
            throw new IllegalArgumentException("entryHash must be 64 lowercase hex characters");
        }
        return "{\"chainId\":\"" + validChain
                + "\",\"seq\":" + seq
                + ",\"eventId\":\"" + eventId
                + "\",\"entryHash\":\"" + entryHash + "\"}";
    }

    public static String validateChainId(String rawChainId) {
        if (rawChainId == null) {
            throw new IllegalArgumentException("chainId must match ^[A-Za-z0-9._:-]{1,128}$");
        }
        String trimmed = rawChainId.trim();
        if (!CHAIN_ID_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("chainId must match ^[A-Za-z0-9._:-]{1,128}$");
        }
        return trimmed;
    }

    public static String sanitizeFilename(String chainId) {
        String valid = validateChainId(chainId);
        return valid.replaceAll("[^A-Za-z0-9._-]", "_");
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
