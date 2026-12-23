package com.kfs.privacy;

import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

/**
 * Integrates immutable audit.audit_events with the Go transparency-dev/tessera v1.0 C2SP checkpoint sidecar.
 */
@Service
public class TesseraClient {

    public static final String AUTH_HEADER = "X-Tessera-Token";
    private static final Logger log = LoggerFactory.getLogger(TesseraClient.class);

    public record TesseraLeafRequest(
            String chainId,
            long seq,
            String eventId,
            String entryHash
    ) {}

    public record TesseraAnchorReceipt(
            long leafIndex,
            long treeSize,
            String rootHashHex,
            String leafHashHex,
            String checkpointText
    ) {}

    public record TesseraAnchorRow(
            UUID anchorId,
            UUID auditEventId,
            String chainId,
            String entryHash,
            long leafIndex,
            long treeSize,
            String rootHash,
            String checkpointText,
            Instant createdAt
    ) {}

    public record TesseraCheckpointResponse(
            String origin,
            long treeSize,
            String rootHashHex,
            String checkpointText,
            String verifierKey
    ) {}

    public record TesseraInclusionProofResponse(
            boolean verified,
            long leafIndex,
            long treeSize,
            String rootHashHex,
            String leafHashHex,
            List<String> proofHashesHex,
            String checkpointText
    ) {}

    private final AuditLedgerRepository ledgerRepository;
    private final JdbcTemplate jdbc;
    private final RestClient restClient;
    private final boolean enabled;
    private final String authToken;

    public TesseraClient(
            AuditLedgerRepository ledgerRepository,
            JdbcTemplate jdbc,
            RestClient.Builder restClientBuilder,
            String baseUrl,
            boolean enabled
    ) {
        this(ledgerRepository, jdbc, restClientBuilder, baseUrl, enabled, "", 3000L, 10000L);
    }

    @Autowired
    public TesseraClient(
            AuditLedgerRepository ledgerRepository,
            JdbcTemplate jdbc,
            RestClient.Builder restClientBuilder,
            @Value("${kfs.tessera.base-url:http://localhost:8090}") String baseUrl,
            @Value("${kfs.tessera.enabled:false}") boolean enabled,
            @Value("${kfs.tessera.auth-token:}") String authToken,
            @Value("${kfs.tessera.connect-timeout-ms:3000}") long connectTimeoutMs,
            @Value("${kfs.tessera.read-timeout-ms:10000}") long readTimeoutMs
    ) {
        this.ledgerRepository = ledgerRepository;
        this.jdbc = jdbc;
        this.enabled = enabled;
        this.authToken = authToken != null ? authToken.trim() : "";

        long safeConnectMs = Math.max(250L, connectTimeoutMs);
        long safeReadMs = Math.max(500L, readTimeoutMs);
        HttpClient jdkHttpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(safeConnectMs))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(jdkHttpClient);
        requestFactory.setReadTimeout(Duration.ofMillis(safeReadMs));

        this.restClient = restClientBuilder
                .baseUrl(baseUrl)
                .requestFactory(requestFactory)
                .build();
    }

    public boolean isEnabled() {
        return enabled;
    }

    public TesseraAnchorRow anchorEvent(AuditEventRow ev) {
        var existing = findAnchorForEvent(ev.eventId());
        if (existing.isPresent()) {
            return existing.get();
        }
        RestClient.RequestBodySpec req = restClient.post().uri("/v1/entries");
        if (!authToken.isEmpty()) {
            req = req.header(AUTH_HEADER, authToken);
        }
        TesseraAnchorReceipt receipt = req
                .body(new TesseraLeafRequest(ev.chainId(), ev.seq(), ev.eventId().toString(), ev.entryHash()))
                .retrieve()
                .body(TesseraAnchorReceipt.class);
        if (receipt == null) {
            throw new IllegalStateException("Tessera sidecar returned empty anchor receipt");
        }
        List<TesseraAnchorRow> inserted = jdbc.query("""
                INSERT INTO audit.tessera_anchors (
                    audit_event_id, chain_id, entry_hash, leaf_index, tree_size, root_hash, checkpoint_text
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (audit_event_id) DO NOTHING
                RETURNING anchor_id, audit_event_id, chain_id, entry_hash, leaf_index, tree_size, root_hash, checkpoint_text, created_at
                """,
                (rs, rn) -> new TesseraAnchorRow(
                        rs.getObject("anchor_id", UUID.class),
                        rs.getObject("audit_event_id", UUID.class),
                        rs.getString("chain_id"),
                        rs.getString("entry_hash"),
                        rs.getLong("leaf_index"),
                        rs.getLong("tree_size"),
                        rs.getString("root_hash"),
                        rs.getString("checkpoint_text"),
                        rs.getTimestamp("created_at").toInstant()
                ),
                ev.eventId(),
                ev.chainId(),
                ev.entryHash(),
                receipt.leafIndex(),
                receipt.treeSize(),
                receipt.rootHashHex(),
                receipt.checkpointText()
        );
        if (!inserted.isEmpty()) {
            return inserted.getFirst();
        }
        return findAnchorForEvent(ev.eventId())
                .orElseThrow(() -> new IllegalStateException("Tessera anchor conflict for event: " + ev.eventId()));
    }

    public List<TesseraAnchorRow> anchorChain(String chainId) {
        List<AuditEventRow> events = ledgerRepository.findChainEvents(chainId);
        List<TesseraAnchorRow> anchored = new ArrayList<>(events.size());
        for (AuditEventRow ev : events) {
            anchored.add(anchorEvent(ev));
        }
        return anchored;
    }

    public TesseraCheckpointResponse fetchLatestCheckpoint() {
        return restClient.get()
                .uri("/v1/checkpoint")
                .retrieve()
                .body(TesseraCheckpointResponse.class);
    }

    public TesseraInclusionProofResponse verifyInclusionProofForEvent(UUID eventId) {
        TesseraAnchorRow anchor = findAnchorForEvent(eventId)
                .orElseThrow(() -> new IllegalArgumentException("Event is not anchored in Tessera: " + eventId));
        return restClient.get()
                .uri(uriBuilder -> uriBuilder.path("/v1/proofs/inclusion").queryParam("index", anchor.leafIndex()).build())
                .retrieve()
                .body(TesseraInclusionProofResponse.class);
    }

    public java.util.Optional<TesseraAnchorRow> findAnchorForEvent(UUID eventId) {
        return jdbc.query("""
                SELECT anchor_id, audit_event_id, chain_id, entry_hash, leaf_index, tree_size, root_hash, checkpoint_text, created_at
                FROM audit.tessera_anchors
                WHERE audit_event_id = ?
                """,
                (rs, rn) -> new TesseraAnchorRow(
                        rs.getObject("anchor_id", UUID.class),
                        rs.getObject("audit_event_id", UUID.class),
                        rs.getString("chain_id"),
                        rs.getString("entry_hash"),
                        rs.getLong("leaf_index"),
                        rs.getLong("tree_size"),
                        rs.getString("root_hash"),
                        rs.getString("checkpoint_text"),
                        rs.getTimestamp("created_at").toInstant()
                ),
                eventId
        ).stream().findFirst();
    }

    public Map<String, Object> health() {
        try {
            return restClient.get().uri("/v1/health").retrieve().body(Map.class);
        } catch (Exception ex) {
            log.warn("Tessera health check failed: {}", ex.getMessage());
            return Map.of("status", "unreachable");
        }
    }
}

