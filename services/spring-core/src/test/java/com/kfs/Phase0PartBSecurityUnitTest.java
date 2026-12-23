package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.kfs.api.ApiExceptionHandler;
import com.kfs.api.AsyncJobController;
import com.kfs.api.DocumentAuditController;
import com.kfs.api.SystemHealthController;
import com.kfs.jobs.AsyncJobService;
import com.kfs.audit.DocumentAuditService;
import com.kfs.batch.BatchComplianceRepository;
import com.kfs.batch.BatchComplianceRepository.VerdictExportRow;
import com.kfs.batch.BatchComplianceRunner;
import com.kfs.batch.SafeCsvExporter;
import com.kfs.client.PythonLlmClient;
import com.kfs.customers.CanonicalCustomerSchema;
import com.kfs.customers.CustomerMappingRecord;
import com.kfs.customers.CustomerMappingRepository;
import com.kfs.customers.CustomerMappingRepository.QuarantineRow;
import com.kfs.customers.MappingService;
import com.kfs.engine.applicability.RuleApplicabilityEvaluator;
import com.kfs.engine.ast.RuleEvaluator;
import com.kfs.privacy.AuditLedgerRepository;
import com.kfs.privacy.AuditLedgerRepository.AuditEventRow;
import com.kfs.privacy.AuditLedgerService;
import com.kfs.privacy.TesseraClient;
import com.kfs.ruleset.RuleCacheService;
import com.kfs.security.DevJwtService;
import com.kfs.security.KfsAuthProperties;
import com.kfs.security.RateLimitFilter;
import com.kfs.security.SecurityConfig;
import com.kfs.security.TenantContext;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtValidationException;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.HttpServerErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class Phase0PartBSecurityUnitTest {

    @AfterEach
    void clearTenantContext() {
        TenantContext.clear();
    }

    @Test
    @SuppressWarnings("unchecked")
    void tesseraClientSendsAuthHeaderAndSanitizesHealthErrorsAndEnforcesReadTimeout() throws IOException {
        AtomicReference<String> capturedToken = new AtomicReference<>();
        AtomicReference<Boolean> simulateDelay = new AtomicReference<>(false);

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/entries", exchange -> {
            capturedToken.set(exchange.getRequestHeaders().getFirst(TesseraClient.AUTH_HEADER));
            byte[] body = """
                    {"leafIndex":7,"treeSize":8,"rootHashHex":"abcd","leafHashHex":"1234","checkpointText":"kfs\\n8\\nabcd\\n"}
                    """.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.createContext("/v1/health", exchange -> {
            if (simulateDelay.get()) {
                try {
                    Thread.sleep(1500L);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
            byte[] body = "{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            AuditLedgerRepository ledgerRepo = mock(AuditLedgerRepository.class);
            JdbcTemplate jdbc = mock(JdbcTemplate.class);
            UUID eventId = UUID.randomUUID();
            AuditEventRow ev = new AuditEventRow(
                    1L, eventId, "CHAIN-1", "RULE_ACTIVATED", null, "R1", 1, "MH",
                    "ACTIVE", "[]", "{}", "{}", "0".repeat(64), "a".repeat(64),
                    null, Instant.now()
            );

            when(jdbc.query(anyString(), any(RowMapper.class), eq(eventId))).thenReturn(List.of());
            when(jdbc.query(anyString(), any(RowMapper.class),
                    eq(eventId), eq("CHAIN-1"), eq("a".repeat(64)),
                    eq(7L), eq(8L), eq("abcd"), anyString()))
                    .thenReturn(List.of(new TesseraClient.TesseraAnchorRow(
                            UUID.randomUUID(), eventId, "CHAIN-1", "a".repeat(64),
                            7L, 8L, "abcd", "kfs\n8\nabcd\n", Instant.now()
                    )));

            TesseraClient client = new TesseraClient(
                    ledgerRepo, jdbc, RestClient.builder(), baseUrl, true,
                    "tessera-loopback-secret", 500L, 500L
            );

            TesseraClient.TesseraAnchorRow anchored = client.anchorEvent(ev);
            assertEquals("tessera-loopback-secret", capturedToken.get());
            assertEquals(7L, anchored.leafIndex());

            // Slow sidecar triggers read timeout; health() returns sanitized {"status": "unreachable"}
            simulateDelay.set(true);
            Map<String, Object> health = client.health();
            assertEquals(Map.of("status", "unreachable"), health);
            assertFalse(health.toString().contains("127.0.0.1"));
        } finally {
            server.stop(0);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"prod", "production", "prod-ap", "staging", "stage", "staging-eu"})
    void mappingServiceValidatePseudonymSecretFailsClosedInProdAndStaging(String profile) {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles(profile);

        MappingService withDefault = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                MappingService.DEFAULT_DEV_PSEUDONYM_SECRET,
                env,
                "dev"
        );
        assertThrows(IllegalStateException.class, withDefault::validatePseudonymSecret);

        MappingService withBlank = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                "   ",
                env,
                "dev"
        );
        assertThrows(IllegalStateException.class, withBlank::validatePseudonymSecret);

        MappingService withStrongSecret = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                "strong-prod-hmac-secret-9876543210",
                env,
                "oidc"
        );
        withStrongSecret.validatePseudonymSecret();

        MappingService withShortSecret = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                "short-non-default-secret",
                env,
                "oidc"
        );
        assertThrows(IllegalStateException.class, withShortSecret::validatePseudonymSecret);
    }

    @Test
    void mappingServiceValidatePseudonymSecretFailsClosedInOidcModeAndAllowsDev() {
        MockEnvironment devEnv = new MockEnvironment();
        devEnv.setActiveProfiles("dev");

        MappingService oidcDefault = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                MappingService.DEFAULT_DEV_PSEUDONYM_SECRET,
                devEnv,
                "oidc"
        );
        assertThrows(IllegalStateException.class, oidcDefault::validatePseudonymSecret);

        MappingService oidcShort = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                "too-short-secret-20b",
                devEnv,
                "oidc"
        );
        assertThrows(IllegalStateException.class, oidcShort::validatePseudonymSecret);

        MappingService devDefault = new MappingService(
                mock(CustomerMappingRepository.class),
                new CanonicalCustomerSchema(),
                new ObjectMapper(),
                MappingService.DEFAULT_DEV_PSEUDONYM_SECRET,
                devEnv,
                "dev"
        );
        devDefault.validatePseudonymSecret();
    }

    @Test
    @SuppressWarnings("unchecked")
    void mappingServiceHeaderlessCsvExcludesPiiFromRedactedSummaryColumns() throws IOException {
        CustomerMappingRepository repo = mock(CustomerMappingRepository.class);
        ObjectMapper mapper = new ObjectMapper();
        UUID mappingId = UUID.randomUUID();
        Map<String, String> allowMap = Map.of(
                "CustID", "customer_id",
                "State", "customer_state",
                "APR", "stated_apr_pct"
        );
        CustomerMappingRecord rec = new CustomerMappingRecord(
                mappingId, "CO_HDRLESS", 1, "CSV",
                mapper.writeValueAsString(allowMap), "dd/MM/yyyy", null, "1.0", Instant.now()
        );
        when(repo.findLatestMapping("CO_HDRLESS")).thenReturn(Optional.of(rec));

        MappingService service = new MappingService(
                repo, new CanonicalCustomerSchema(), mapper, "unit-test-hmac-secret-0123456789abcdef"
        );

        String headerlessCsv = """
                ABCDE1234F,alice@secretbank.in,9876543210,MH
                FGHIJ5678K,bob@secretbank.in,9123456789,KA
                """;
        MappingService.IngestionResult result = service.ingestCsv(
                "CO_HDRLESS", "RBI_NBFC", LocalDate.of(2026, 4, 1), headerlessCsv
        );
        assertEquals(1, result.totalRows());
        assertEquals(2, result.quarantinedRows());

        ArgumentCaptor<List<QuarantineRow>> captor = ArgumentCaptor.forClass(List.class);
        verify(repo).insertQuarantineRows(eq(result.batchId()), captor.capture());
        List<QuarantineRow> rows = captor.getValue();

        QuarantineRow headerDrift = rows.get(0);
        JsonNode headerSummary = mapper.readTree(headerDrift.redactedSummaryJson());
        assertEquals("CSV_HEADER", headerSummary.get("stage").asText());
        assertEquals(0, headerSummary.get("columns").size());
        assertEquals(4, headerSummary.get("unknownColumnCount").asInt());

        for (QuarantineRow q : rows) {
            for (String pii : List.of("ABCDE1234F", "alice@secretbank.in", "9876543210", "FGHIJ5678K", "bob@secretbank.in")) {
                assertFalse(q.redactedSummaryJson().contains(pii), "redactedSummary leaked headerless PII: " + pii);
                assertFalse(q.reason().contains(pii), "reason leaked headerless PII: " + pii);
            }
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void mappingServiceRedactsPiiInQuarantineRowsAndSummary() throws IOException {
        CustomerMappingRepository repo = mock(CustomerMappingRepository.class);
        ObjectMapper mapper = new ObjectMapper();
        UUID mappingId = UUID.randomUUID();
        Map<String, String> allowMap = Map.of(
                "CustID", "customer_id",
                "State", "customer_state",
                "APR", "stated_apr_pct",
                "DisbDate", "disbursal_date"
        );
        CustomerMappingRecord rec = new CustomerMappingRecord(
                mappingId, "CO_PII", 1, "CSV",
                mapper.writeValueAsString(allowMap), "dd/MM/yyyy", null, "1.0", Instant.now()
        );
        when(repo.findLatestMapping("CO_PII")).thenReturn(Optional.of(rec));

        MappingService service = new MappingService(
                repo, new CanonicalCustomerSchema(), mapper, "unit-test-hmac-secret"
        );

        String csv = """
                CustID,State,APR,DisbDate
                PAN-SECRET-1234F,MH,BAD_APR_PHONE_9876543210,15/04/2026
                ,KA,18.0,NOT_A_DATE_ALICE@BANK.IN
                PAN-SECRET-5678G,DL,19.5,DOB-1990-01-31
                """;

        MappingService.IngestionResult result = service.ingestCsv(
                "CO_PII", "RBI_NBFC", LocalDate.of(2026, 4, 1), csv
        );
        assertEquals(3, result.totalRows());
        assertEquals(0, result.validRows());
        assertEquals(3, result.quarantinedRows());

        ArgumentCaptor<List<QuarantineRow>> captor = ArgumentCaptor.forClass(List.class);
        verify(repo).insertQuarantineRows(eq(result.batchId()), captor.capture());
        List<QuarantineRow> rows = captor.getValue();
        assertEquals(3, rows.size());

        List<String> rawPiiTokens = List.of(
                "PAN-SECRET-1234F",
                "BAD_APR_PHONE_9876543210",
                "9876543210",
                "NOT_A_DATE_ALICE@BANK.IN",
                "ALICE@BANK.IN",
                "PAN-SECRET-5678G",
                "DOB-1990-01-31"
        );
        for (QuarantineRow q : rows) {
            assertEquals(MappingService.REDACTED_PLACEHOLDER, q.rawLine());
            assertTrue(q.piiRedacted());
            assertNotNull(q.redactedSummaryJson());
            JsonNode summary = mapper.readTree(q.redactedSummaryJson());
            assertTrue(summary.has("columns"));
            assertTrue(summary.has("reasonCode"));
            for (String secret : rawPiiTokens) {
                assertFalse(q.rawLine().contains(secret));
                assertFalse(q.redactedSummaryJson().contains(secret),
                        "redactedSummary leaked raw PII token: " + secret);
                assertFalse(q.reason().contains(secret),
                        "quarantine reason leaked raw PII token: " + secret);
            }
        }
    }

    @Test
    void systemHealthAndApiExceptionHandlerSanitizeInternalDetailsAndIncludeCorrelationIds() {
        PythonLlmClient python = mock(PythonLlmClient.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject("SELECT 1", Integer.class))
                .thenThrow(new RuntimeException("Connection to jdbc:postgresql://db-internal.prod:5432/kfs refused"));
        when(python.health())
                .thenThrow(new RuntimeException("I/O error on http://python-llm.internal:8000/v1/health"));

        SystemHealthController healthCtrl = new SystemHealthController(python, jdbc);
        ResponseEntity<Map<String, Object>> healthResp = healthCtrl.systemHealth();
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, healthResp.getStatusCode());
        assertEquals("error", healthResp.getBody().get("postgres"));
        assertEquals(Map.of("status", "error"), healthResp.getBody().get("pythonLlm"));
        assertEquals("degraded", healthResp.getBody().get("status"));
        String healthBodyStr = healthResp.getBody().toString();
        assertFalse(healthBodyStr.contains("jdbc:"));
        assertFalse(healthBodyStr.contains("db-internal.prod"));
        assertFalse(healthBodyStr.contains("python-llm.internal"));

        ApiExceptionHandler advice = new ApiExceptionHandler(new ObjectMapper());

        ResponseEntity<Map<String, Object>> stateResp = advice.handleIllegalState(
                new IllegalStateException("PSQLException: SQLSTATE 42501 on SELECT * FROM privacy.vault at 127.0.0.1:5432")
        );
        assertEquals(HttpStatus.CONFLICT, stateResp.getStatusCode());
        assertNotNull(stateResp.getBody().get("correlationId"));
        assertFalse(stateResp.getBody().get("message").toString().contains("PSQLException"));
        assertFalse(stateResp.getBody().get("message").toString().contains("127.0.0.1"));

        ResponseEntity<Map<String, Object>> upstreamResp = advice.handleUpstreamError(
                HttpServerErrorException.create(
                        HttpStatus.INTERNAL_SERVER_ERROR,
                        "Internal Server Error",
                        HttpHeaders.EMPTY,
                        "{\"error_code\":\"EXTRACT_ERR\",\"detail\":\"Traceback at /app/services/python-llm/main.py\"}".getBytes(StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8
                )
        );
        assertEquals(HttpStatus.BAD_GATEWAY, upstreamResp.getStatusCode());
        assertEquals("EXTRACT_ERR", upstreamResp.getBody().get("code"));
        assertNotNull(upstreamResp.getBody().get("correlationId"));
        assertFalse(upstreamResp.getBody().get("message").toString().contains("Traceback"));
        assertFalse(upstreamResp.getBody().get("message").toString().contains("/app/"));

        ResponseEntity<Map<String, Object>> upstream413 = advice.handleUpstreamError(
                HttpClientErrorException.create(
                        HttpStatus.PAYLOAD_TOO_LARGE,
                        "Payload Too Large",
                        HttpHeaders.EMPTY,
                        "{\"error_code\":\"UPLOAD_TOO_LARGE\",\"detail\":\"File exceeds 20 MB limit\"}".getBytes(StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8
                )
        );
        assertEquals(HttpStatus.PAYLOAD_TOO_LARGE, upstream413.getStatusCode());
        assertEquals("UPLOAD_TOO_LARGE", upstream413.getBody().get("code"));

        ResponseEntity<Map<String, Object>> netResp = advice.handleUpstreamNetworkError(
                new ResourceAccessException("Connection refused: localhost:8000")
        );
        assertEquals(HttpStatus.BAD_GATEWAY, netResp.getStatusCode());
        assertNotNull(netResp.getBody().get("correlationId"));
        assertFalse(netResp.getBody().get("message").toString().contains("localhost"));

        ResponseEntity<Map<String, Object>> unexpectedResp = advice.handleUnexpected(
                new RuntimeException("jdbc:postgresql://secret-host/kfs")
        );
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, unexpectedResp.getStatusCode());
        assertNotNull(unexpectedResp.getBody().get("correlationId"));
        assertFalse(unexpectedResp.getBody().get("message").toString().contains("secret-host"));

        ResponseEntity<Map<String, Object>> maxUploadResp = advice.handleMaxUploadSize(
                new MaxUploadSizeExceededException(15_728_640L)
        );
        assertEquals(HttpStatus.PAYLOAD_TOO_LARGE, maxUploadResp.getStatusCode());
        assertEquals("UPLOAD_TOO_LARGE", maxUploadResp.getBody().get("code"));

        for (String leak : List.of(
                "python-llm: internal traceback",
                "tessera-anchor: bad signer path",
                "postgres: relation secret_table denied"
        )) {
            ResponseEntity<Map<String, Object>> argResp = advice.handleBadArgument(new IllegalArgumentException(leak));
            assertEquals(HttpStatus.BAD_REQUEST, argResp.getStatusCode());
            assertEquals("Invalid request argument", argResp.getBody().get("message"));
            assertNotNull(argResp.getBody().get("correlationId"));
        }

        AsyncJobController jobsCtrl = new AsyncJobController(mock(AsyncJobService.class), new ObjectMapper());
        String hugeValue = "x".repeat(AsyncJobController.MAX_PAYLOAD_BYTES + 1024);
        ResponseStatusException payloadEx = assertThrows(
                ResponseStatusException.class,
                () -> jobsCtrl.enqueueJob(new AsyncJobController.EnqueueJobRequest("RULE_COMPILE", Map.of("blob", hugeValue), 1))
        );
        assertEquals(HttpStatus.PAYLOAD_TOO_LARGE, payloadEx.getStatusCode());
    }

    @Test
    void rateLimitFilterReturns429WithRetryAfterAndBypassesHealthEndpoints() throws Exception {
        RateLimitFilter filter = new RateLimitFilter(true, 2);

        // First two requests for TENANT_ALPHA pass
        for (int i = 0; i < 2; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/rules/active");
            MockHttpServletResponse resp = new MockHttpServletResponse();
            TenantContext.runAs("TENANT_ALPHA", "VIEWER", "u1", () -> {
                try {
                    filter.doFilter(req, resp, new MockFilterChain());
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            });
            assertEquals(200, resp.getStatus());
        }

        // Third request for TENANT_ALPHA hits 429 with Retry-After header
        MockHttpServletRequest limitedReq = new MockHttpServletRequest("GET", "/api/v1/rules/active");
        MockHttpServletResponse limitedResp = new MockHttpServletResponse();
        TenantContext.runAs("TENANT_ALPHA", "VIEWER", "u1", () -> {
            try {
                filter.doFilter(limitedReq, limitedResp, new MockFilterChain());
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        assertEquals(429, limitedResp.getStatus());
        assertNotNull(limitedResp.getHeader("Retry-After"));
        assertTrue(Long.parseLong(limitedResp.getHeader("Retry-After")) >= 1L);
        assertTrue(limitedResp.getContentAsString().contains("RATE_LIMIT_EXCEEDED"));

        // Independent bucket for TENANT_BETA still passes
        MockHttpServletRequest betaReq = new MockHttpServletRequest("GET", "/api/v1/rules/active");
        MockHttpServletResponse betaResp = new MockHttpServletResponse();
        TenantContext.runAs("TENANT_BETA", "VIEWER", "u2", () -> {
            try {
                filter.doFilter(betaReq, betaResp, new MockFilterChain());
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });
        assertEquals(200, betaResp.getStatus());

        // Health endpoints bypass rate limiting even after bucket exhaustion
        for (String healthPath : List.of("/api/v1/system/health", "/actuator/health", "/actuator/health/readiness")) {
            MockHttpServletRequest hReq = new MockHttpServletRequest("GET", healthPath);
            MockHttpServletResponse hResp = new MockHttpServletResponse();
            TenantContext.runAs("TENANT_ALPHA", "VIEWER", "u1", () -> {
                try {
                    filter.doFilter(hReq, hResp, new MockFilterChain());
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            });
            assertEquals(200, hResp.getStatus(), "Health path should bypass rate limit: " + healthPath);
        }

        // /actuator/info and /actuator/metrics must NOT bypass rate limiting
        for (String nonHealthActuator : List.of("/actuator/info", "/actuator/metrics")) {
            MockHttpServletRequest aReq = new MockHttpServletRequest("GET", nonHealthActuator);
            MockHttpServletResponse aResp = new MockHttpServletResponse();
            TenantContext.runAs("TENANT_ALPHA", "VIEWER", "u1", () -> {
                try {
                    filter.doFilter(aReq, aResp, new MockFilterChain());
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            });
            assertEquals(429, aResp.getStatus(), "Non-health actuator path must be rate-limited: " + nonHealthActuator);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void rateLimitFilterCapsTrackedBucketsWithOverflowBucket() throws Exception {
        RateLimitFilter filter = new RateLimitFilter(true, 100);
        for (int i = 0; i < RateLimitFilter.MAX_TRACKED_KEYS + 50; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/rules/active");
            req.setRemoteAddr("10.0." + (i / 256) + "." + (i % 256));
            MockHttpServletResponse resp = new MockHttpServletResponse();
            filter.doFilter(req, resp, new MockFilterChain());
            assertEquals(200, resp.getStatus());
        }

        java.lang.reflect.Field bucketsField = RateLimitFilter.class.getDeclaredField("buckets");
        bucketsField.setAccessible(true);
        Map<String, ?> buckets = (Map<String, ?>) bucketsField.get(filter);
        assertEquals(RateLimitFilter.MAX_TRACKED_KEYS + 1, buckets.size());
        assertTrue(buckets.containsKey(RateLimitFilter.OVERFLOW_BUCKET_KEY));
    }

    @ParameterizedTest
    @ValueSource(strings = {"staging", "stage", "staging-in", "prod", "production", "prod-ap"})
    void kfsAuthPropertiesRejectsDevModeInStagingAndProdProfiles(String profile) {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles(profile);
        KfsAuthProperties props = new KfsAuthProperties(env);
        props.setMode("dev");

        IllegalStateException ex = assertThrows(IllegalStateException.class, props::validateStartupConfiguration);
        assertTrue(ex.getMessage().contains("kfs.auth.mode=dev"));
    }

    @Test
    void securityConfigJwtDecoderValidatesConfiguredOidcAudience() throws Exception {
        RSAKey rsaKey = new RSAKeyGenerator(2048).keyID("kfs-test-key-1").generate();
        String jwkSetJson = new JWKSet(rsaKey.toPublicJWK()).toString();
        String issuer = "https://idp.kfs.test/realms/compliance";

        HttpServer jwksServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        jwksServer.createContext("/jwks", exchange -> {
            byte[] bytes = jwkSetJson.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        jwksServer.start();

        try {
            String jwkSetUri = "http://127.0.0.1:" + jwksServer.getAddress().getPort() + "/jwks";
            KfsAuthProperties props = new KfsAuthProperties(new MockEnvironment());
            props.setMode("oidc");
            props.setOidcIssuerUri(issuer);
            props.setOidcJwkSetUri(jwkSetUri);
            props.setOidcAudience("kfs-spring-core");
            props.validateStartupConfiguration();

            SecurityConfig cfg = new SecurityConfig();
            JwtDecoder decoder = cfg.jwtDecoder(props, mock(DevJwtService.class));

            // Matching audience succeeds
            String validToken = signRs256Jwt(rsaKey, issuer, List.of("kfs-spring-core", "other-app"));
            Jwt decoded = decoder.decode(validToken);
            assertEquals(List.of("kfs-spring-core", "other-app"), decoded.getAudience());

            // Wrong audience rejected
            String wrongAudToken = signRs256Jwt(rsaKey, issuer, List.of("wrong-service"));
            assertThrows(JwtValidationException.class, () -> decoder.decode(wrongAudToken));

            // Missing audience rejected
            String noAudToken = signRs256Jwt(rsaKey, issuer, null);
            assertThrows(JwtValidationException.class, () -> decoder.decode(noAudToken));
        } finally {
            jwksServer.stop(0);
        }
    }

    @Test
    void batchComplianceRunnerStreamSafeCsvNeutralizesFormulaInjection() throws IOException {
        BatchComplianceRepository repo = mock(BatchComplianceRepository.class);
        UUID batchId = UUID.randomUUID();
        UUID v1 = UUID.randomUUID();
        UUID v2 = UUID.randomUUID();
        UUID v3 = UUID.randomUUID();
        UUID v4 = UUID.randomUUID();

        when(repo.fetchVerdictsKeysetChunk(eq(batchId), eq(BatchComplianceRepository.ZERO_UUID), anyInt()))
                .thenReturn(List.of(
                        new VerdictExportRow(v1, batchId, UUID.randomUUID(), "TOK1", "R1", 1, "MH", "FAIL", "=SUM(A1:A2)", "[]"),
                        new VerdictExportRow(v2, batchId, UUID.randomUUID(), "TOK2", "R2", 1, "MH", "FAIL", "@cmd|'/C calc'", "[]"),
                        new VerdictExportRow(v3, batchId, UUID.randomUUID(), "TOK3", "R3", 1, "MH", "FAIL", "+1+1", "[]"),
                        new VerdictExportRow(v4, batchId, UUID.randomUUID(), "TOK4", "R4", 1, "MH", "FAIL", "-1+1", "[]")
                ));
        when(repo.fetchVerdictsKeysetChunk(eq(batchId), eq(v4), anyInt())).thenReturn(List.of());

        BatchComplianceRunner runner = new BatchComplianceRunner(
                repo,
                mock(RuleCacheService.class),
                mock(RuleApplicabilityEvaluator.class),
                mock(RuleEvaluator.class),
                new SafeCsvExporter(),
                mock(AuditLedgerService.class),
                new ObjectMapper(),
                100,
                2
        );

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        runner.streamSafeCsv(batchId, out);
        String csv = out.toString(StandardCharsets.UTF_8);

        assertTrue(csv.startsWith("verdict_id,record_id,customer_pseudonym_token,"));
        assertTrue(csv.contains("\"\t=SUM(A1:A2)\""));
        assertTrue(csv.contains("\"\t@cmd|'/C calc'\""));
        assertTrue(csv.contains("\"\t+1+1\""));
        assertTrue(csv.contains("\"\t-1+1\""));
    }

    @Test
    void documentAuditControllerRejectsInvalidExtensionBadPdfMagicEmptyAndOversizedFiles() throws IOException {
        DocumentAuditService auditSvc = mock(DocumentAuditService.class);
        PythonLlmClient python = mock(PythonLlmClient.class);
        DocumentAuditController ctrl = new DocumentAuditController(auditSvc, python, 1024L);

        // Unsupported extension
        MockMultipartFile docx = new MockMultipartFile(
                "kfs", "kfs.docx", MediaType.APPLICATION_OCTET_STREAM_VALUE,
                "not a pdf".getBytes(StandardCharsets.UTF_8)
        );
        ResponseEntity<?> extResp = ctrl.auditUploadedPdfs("CO1", "RBI_NBFC", "MH", LocalDate.of(2026, 4, 1), docx, null);
        assertEquals(HttpStatus.BAD_REQUEST, extResp.getStatusCode());
        assertTrue(extResp.getBody().toString().contains("UNSUPPORTED_FILE_TYPE"));

        // Invalid PDF magic bytes
        MockMultipartFile fakePdf = new MockMultipartFile(
                "kfs", "fake.pdf", MediaType.APPLICATION_PDF_VALUE,
                "<html>not a pdf</html>".getBytes(StandardCharsets.UTF_8)
        );
        ResponseEntity<?> magicResp = ctrl.auditUploadedPdfs("CO1", "RBI_NBFC", "MH", LocalDate.of(2026, 4, 1), fakePdf, null);
        assertEquals(HttpStatus.BAD_REQUEST, magicResp.getStatusCode());
        assertTrue(magicResp.getBody().toString().contains("INVALID_PDF_MAGIC"));

        // Empty file
        MockMultipartFile emptyPdf = new MockMultipartFile(
                "kfs", "empty.pdf", MediaType.APPLICATION_PDF_VALUE, new byte[0]
        );
        ResponseEntity<?> emptyResp = ctrl.auditUploadedPdfs("CO1", "RBI_NBFC", "MH", LocalDate.of(2026, 4, 1), emptyPdf, null);
        assertEquals(HttpStatus.BAD_REQUEST, emptyResp.getStatusCode());
        assertTrue(emptyResp.getBody().toString().contains("EMPTY_UPLOAD"));

        // Oversized file (> maxUploadBytes=1024)
        byte[] tooBig = new byte[2048];
        System.arraycopy("%PDF-1.4\n".getBytes(StandardCharsets.US_ASCII), 0, tooBig, 0, 9);
        MockMultipartFile bigPdf = new MockMultipartFile(
                "kfs", "big.pdf", MediaType.APPLICATION_PDF_VALUE, tooBig
        );
        ResponseEntity<?> bigResp = ctrl.auditUploadedPdfs("CO1", "RBI_NBFC", "MH", LocalDate.of(2026, 4, 1), bigPdf, null);
        assertEquals(HttpStatus.PAYLOAD_TOO_LARGE, bigResp.getStatusCode());
        assertTrue(bigResp.getBody().toString().contains("UPLOAD_TOO_LARGE"));

        // Filename sanitization handles root, NUL, CRLF, quotes, and .txt fallback
        assertEquals("document.pdf", DocumentAuditController.sanitizeFilename("/"));
        assertEquals("document.pdf", DocumentAuditController.sanitizeFilename("\u0000"));
        assertEquals("document.pdf", DocumentAuditController.sanitizeFilename("\r\n\"\""));
        assertEquals("document.txt", DocumentAuditController.sanitizeFilename("/\u0000.txt"));
        assertEquals("kfsfile.pdf", DocumentAuditController.sanitizeFilename("dir/kfs\r\n\"file\".pdf"));
        assertFalse(DocumentAuditController.sanitizeFilename("evil\r\n\"name;x\".pdf").contains("\r"));
        assertFalse(DocumentAuditController.sanitizeFilename("evil\r\n\"name;x\".pdf").contains("\n"));
        assertFalse(DocumentAuditController.sanitizeFilename("evil\r\n\"name;x\".pdf").contains("\""));
        assertEquals("evilname_x.pdf", DocumentAuditController.sanitizeFilename("evil\r\n\"name;x\".pdf"));
    }

    private static String signRs256Jwt(RSAKey rsaKey, String issuer, List<String> audiences) throws Exception {
        Instant now = Instant.now();
        JWTClaimsSet.Builder builder = new JWTClaimsSet.Builder()
                .issuer(issuer)
                .subject("oidc-user-1")
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plusSeconds(300)))
                .claim("tenant_id", "TENANT_ALPHA")
                .claim("roles", List.of("VIEWER"));
        if (audiences != null) {
            builder.audience(audiences);
        }
        SignedJWT jwt = new SignedJWT(
                new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(rsaKey.getKeyID()).build(),
                builder.build()
        );
        jwt.sign(new RSASSASigner(rsaKey));
        return jwt.serialize();
    }
}
