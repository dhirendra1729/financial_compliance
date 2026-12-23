package com.kfs.customers;

import com.dashjoin.jsonata.Jsonata;
import com.kfs.customers.CustomerMappingRepository.CanonicalRecordRow;
import com.kfs.customers.CustomerMappingRepository.QuarantineRow;
import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.NamedCsvRecord;
import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Per-company canonical customer mapper supporting FastCSV dirty-CSV ingestion,
 * bounded dashjoin/jsonata-java JSON reshaping, PG18 COPY ON_ERROR staging,
 * Indian format normalization, and schema-drift quarantine.
 */
@Service
public class MappingService {

    public record RegisterMappingCommand(
            String companyId,
            String sourceType,
            Map<String, String> headerAllowlistMap,
            String dateFormat,
            String jsonataExpr
    ) {}

    public record IngestionResult(
            UUID batchId,
            String companyId,
            UUID mappingId,
            int totalRows,
            int validRows,
            int quarantinedRows
    ) {}

    public static final String DEFAULT_DEV_PSEUDONYM_SECRET = "dev-p3-hmac-secret-change-in-prod";
    public static final String REDACTED_PLACEHOLDER = "[REDACTED]";
    private static final int MIN_PSEUDONYM_SECRET_BYTES = 32;
    private static final Logger log = LoggerFactory.getLogger(MappingService.class);
    private static final TypeReference<Map<String, String>> STRING_MAP_TYPE = new TypeReference<>() {};

    private final CustomerMappingRepository repository;
    private final CanonicalCustomerSchema schema;
    private final ObjectMapper objectMapper;
    private final String pseudonymSecret;
    private final Environment environment;
    private final String authMode;

    public MappingService(
            CustomerMappingRepository repository,
            CanonicalCustomerSchema schema,
            ObjectMapper objectMapper,
            String pseudonymSecret
    ) {
        this(repository, schema, objectMapper, pseudonymSecret, null, "dev");
    }

    @Autowired
    public MappingService(
            CustomerMappingRepository repository,
            CanonicalCustomerSchema schema,
            ObjectMapper objectMapper,
            @Value("${kfs.batch.pseudonym-secret:" + DEFAULT_DEV_PSEUDONYM_SECRET + "}") String pseudonymSecret,
            Environment environment,
            @Value("${kfs.auth.mode:dev}") String authMode
    ) {
        this.repository = repository;
        this.schema = schema;
        this.objectMapper = objectMapper;
        this.pseudonymSecret = pseudonymSecret;
        this.environment = environment;
        this.authMode = authMode;
    }

    @PostConstruct
    public void validatePseudonymSecret() {
        boolean isProdOrStaging = environment != null && Arrays.stream(environment.getActiveProfiles())
                .map(p -> p.toLowerCase(Locale.ROOT))
                .anyMatch(p -> p.equals("prod") || p.equals("production") || p.startsWith("prod-")
                        || p.equals("staging") || p.equals("stage") || p.startsWith("staging-"));
        boolean isOidc = "oidc".equalsIgnoreCase(authMode != null ? authMode.trim() : "");
        boolean usingDefaultOrBlank = pseudonymSecret == null
                || pseudonymSecret.isBlank()
                || DEFAULT_DEV_PSEUDONYM_SECRET.equals(pseudonymSecret.trim());
        boolean tooShort = pseudonymSecret == null
                || pseudonymSecret.trim().getBytes(StandardCharsets.UTF_8).length < MIN_PSEUDONYM_SECRET_BYTES;

        if ((isProdOrStaging || isOidc) && (usingDefaultOrBlank || tooShort)) {
            throw new IllegalStateException(
                    "FATAL SECURITY GUARD: kfs.batch.pseudonym-secret (P3_PSEUDONYM_SECRET) must be set to a "
                            + "strong non-default secret of at least 32 UTF-8 bytes in staging/prod or OIDC mode."
            );
        }
        if (usingDefaultOrBlank) {
            log.warn("Using default development P3 pseudonym HMAC secret; configure P3_PSEUDONYM_SECRET before deployment");
        }
    }

    @Transactional
    public CustomerMappingRecord registerMapping(RegisterMappingCommand cmd) {
        if (cmd.companyId() == null || cmd.companyId().isBlank()) {
            throw new IllegalArgumentException("companyId is required");
        }
        String srcType = cmd.sourceType() != null ? cmd.sourceType().trim().toUpperCase(Locale.ROOT) : "CSV";
        if (!List.of("CSV", "JSON_API", "DB").contains(srcType)) {
            throw new IllegalArgumentException("Unsupported sourceType: " + srcType);
        }

        if ("CSV".equals(srcType) || "DB".equals(srcType)) {
            schema.validateHeaderAllowlist(cmd.headerAllowlistMap());
        } else if (cmd.headerAllowlistMap() != null && !cmd.headerAllowlistMap().isEmpty()) {
            schema.validateHeaderAllowlist(cmd.headerAllowlistMap());
        }

        if (cmd.jsonataExpr() != null && !cmd.jsonataExpr().isBlank()) {
            // Compile early to catch syntax errors and reject unbounded expressions
            Jsonata.jsonata(cmd.jsonataExpr());
        }

        int ver = repository.nextMappingVersion(cmd.companyId());
        String allowJson = objectMapper.writeValueAsString(
                cmd.headerAllowlistMap() != null ? cmd.headerAllowlistMap() : Map.of());
        UUID id = repository.insertMapping(
                cmd.companyId(),
                ver,
                srcType,
                allowJson,
                cmd.dateFormat() != null ? cmd.dateFormat() : "dd/MM/yyyy",
                cmd.jsonataExpr()
        );
        return repository.findLatestMapping(cmd.companyId())
                .filter(m -> id.equals(m.mappingId()))
                .orElseThrow();
    }

    @Transactional
    public IngestionResult ingestCsv(
            String companyId,
            String companyType,
            LocalDate asOfDate,
            String csvContent
    ) throws IOException {
        String cleanCsv = csvContent != null ? csvContent : "";
        if (!cleanCsv.isEmpty() && cleanCsv.charAt(0) == '\uFEFF') {
            cleanCsv = cleanCsv.substring(1);
        }
        return ingestCsv(companyId, companyType, asOfDate, new StringReader(cleanCsv));
    }

    @Transactional
    public IngestionResult ingestCsv(
            String companyId,
            String companyType,
            LocalDate asOfDate,
            Reader csvReader
    ) throws IOException {
        CustomerMappingRecord mapping = repository.findLatestMapping(companyId)
                .orElseThrow(() -> new IllegalArgumentException("No mapping configured for company: " + companyId));
        Map<String, String> allowMap = objectMapper.readValue(mapping.headerAllowlistJson(), STRING_MAP_TYPE);
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        UUID batchId = UUID.randomUUID();

        List<CanonicalRecordRow> validBuffer = new ArrayList<>(1000);
        List<QuarantineRow> quarantine = new ArrayList<>();
        int totalRows = 0;
        int validCount = 0;

        try (CsvReader<NamedCsvRecord> reader = CsvReader.builder()
                .detectBomHeader(true)
                .ignoreDifferentFieldCount(true)
                .skipEmptyLines(true)
                .ofNamedCsvRecord(csvReader)) {

            boolean checkedHeaders = false;
            for (NamedCsvRecord rec : reader) {
                if (!checkedHeaders) {
                    checkedHeaders = true;
                    List<String> actualHeaders = rec.getHeader();
                    boolean hasCustomerIdHeader = allowMap.entrySet().stream()
                            .anyMatch(e -> "customer_id".equals(e.getValue()) && actualHeaders.contains(e.getKey()));
                    boolean hasStateHeader = allowMap.entrySet().stream()
                            .anyMatch(e -> "customer_state".equals(e.getValue()) && actualHeaders.contains(e.getKey()));
                    if (!hasCustomerIdHeader || !hasStateHeader) {
                        List<String> missingReq = new ArrayList<>();
                        if (!hasCustomerIdHeader) missingReq.add("customer_id");
                        if (!hasStateHeader) missingReq.add("customer_state");
                        FilteredColumns filteredHeaders = filterAllowedColumns(actualHeaders, allowMap);
                        Map<String, Object> summary = new LinkedHashMap<>();
                        summary.put("stage", "CSV_HEADER");
                        summary.put("rowNumber", 0);
                        summary.put("reasonCode", "SCHEMA_DRIFT");
                        summary.put("columnCount", actualHeaders.size());
                        summary.put("columns", filteredHeaders.allowedColumns());
                        summary.put("unknownColumnCount", filteredHeaders.unknownColumnCount());
                        summary.put("missingFields", missingReq);
                        quarantine.add(new QuarantineRow(
                                0,
                                "SCHEMA_DRIFT: Missing required customer_id or customer_state source column in CSV header",
                                REDACTED_PLACEHOLDER,
                                objectMapper.writeValueAsString(summary),
                                true
                        ));
                    }
                }

                totalRows++;
                Map<String, String> rawRow = rec.getFieldsAsMap();
                try {
                    CanonicalRecordRow row = normalizeRawMapToRow(
                            batchId,
                            companyId,
                            effectiveDate,
                            mapping.dateFormat(),
                            allowMap,
                            rawRow
                    );
                    validBuffer.add(row);
                    validCount++;
                    if (validBuffer.size() >= 1000) {
                        repository.insertCanonicalRecordsBatch(validBuffer);
                        validBuffer.clear();
                    }
                } catch (Exception ex) {
                    quarantine.add(buildRedactedQuarantineRow(
                            totalRows,
                            "CSV_ROW",
                            ex,
                            List.copyOf(rawRow.keySet()),
                            allowMap
                    ));
                }
            }
        }

        if (!validBuffer.isEmpty()) {
            repository.insertCanonicalRecordsBatch(validBuffer);
        }
        if (!quarantine.isEmpty()) {
            repository.insertQuarantineRows(batchId, quarantine);
        }
        repository.createBatchRun(
                batchId,
                companyId,
                companyType,
                "CSV",
                mapping.mappingId(),
                effectiveDate,
                totalRows,
                validCount,
                quarantine.size()
        );
        return new IngestionResult(batchId, companyId, mapping.mappingId(), totalRows, validCount, quarantine.size());
    }

    @SuppressWarnings("unchecked")
    @Transactional
    public IngestionResult ingestJsonApi(
            String companyId,
            String companyType,
            LocalDate asOfDate,
            Object jsonPayload
    ) {
        CustomerMappingRecord mapping = repository.findLatestMapping(companyId)
                .orElseThrow(() -> new IllegalArgumentException("No mapping configured for company: " + companyId));
        if (mapping.jsonataExpr() == null || mapping.jsonataExpr().isBlank()) {
            throw new IllegalArgumentException("Company mapping has no jsonataExpr configured");
        }
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        UUID batchId = UUID.randomUUID();

        Jsonata expr = Jsonata.jsonata(mapping.jsonataExpr());
        Jsonata.Frame frame = expr.createFrame();
        // Enforce strict runtime bounds against ReDoS / infinite recursion
        frame.setRuntimeBounds(250L, 64);

        Object transformed = expr.evaluate(jsonPayload, frame);
        List<Map<String, Object>> items = transformed instanceof List<?> list
                ? list.stream().filter(Map.class::isInstance).map(m -> (Map<String, Object>) m).toList()
                : (transformed instanceof Map<?, ?> m ? List.of((Map<String, Object>) m) : List.of());

        List<CanonicalRecordRow> validBuffer = new ArrayList<>();
        List<QuarantineRow> quarantine = new ArrayList<>();
        int totalRows = 0;
        int validCount = 0;

        for (Map<String, Object> item : items) {
            totalRows++;
            try {
                CanonicalRecordRow row = normalizeCanonicalObjectToRow(
                        batchId, companyId, effectiveDate, mapping.dateFormat(), item);
                validBuffer.add(row);
                validCount++;
            } catch (Exception ex) {
                quarantine.add(buildRedactedQuarantineRow(
                        totalRows,
                        "JSON_API_ROW",
                        ex,
                        List.copyOf(item.keySet()),
                        null
                ));
            }
        }

        if (!validBuffer.isEmpty()) {
            repository.insertCanonicalRecordsBatch(validBuffer);
        }
        if (!quarantine.isEmpty()) {
            repository.insertQuarantineRows(batchId, quarantine);
        }
        repository.createBatchRun(
                batchId, companyId, companyType, "JSON_API",
                mapping.mappingId(), effectiveDate, totalRows, validCount, quarantine.size()
        );
        return new IngestionResult(batchId, companyId, mapping.mappingId(), totalRows, validCount, quarantine.size());
    }

    private record FilteredColumns(List<String> allowedColumns, int unknownColumnCount) {}

    private static FilteredColumns filterAllowedColumns(List<String> rawColumns, Map<String, String> allowMap) {
        Set<String> allowed = new HashSet<>(CanonicalCustomerSchema.ALLOWED_CANONICAL_FIELDS);
        if (allowMap != null) {
            allowed.addAll(allowMap.keySet());
            allowed.addAll(allowMap.values());
        }
        List<String> safe = new ArrayList<>();
        int unknownCount = 0;
        for (String col : rawColumns) {
            if (col != null && allowed.contains(col)) {
                safe.add(col);
            } else {
                unknownCount++;
            }
        }
        return new FilteredColumns(safe, unknownCount);
    }

    private static String classifySafeQuarantineReason(Exception ex) {
        if (ex instanceof NumberFormatException || ex instanceof ArithmeticException) {
            return "Invalid numeric format";
        }
        if (ex instanceof DateTimeParseException) {
            return "Invalid date format";
        }
        String msg = ex.getMessage();
        if (msg == null || msg.isBlank()) {
            return "Normalization failure";
        }
        if (msg.startsWith("Missing required identity field: customer_id")) {
            return "Missing required field: customer_id";
        }
        if (msg.startsWith("Missing required state field: customer_state")) {
            return "Missing required field: customer_state";
        }
        if (msg.startsWith("Disallowed canonical field in record:")) {
            return "Disallowed canonical field in record";
        }
        if (msg.startsWith("JSON Schema 2020-12 violation:")) {
            return "Schema validation failed";
        }
        if (msg.contains("For input string:")
                || msg.startsWith("Invalid INR decimal:")
                || msg.startsWith("Malformed INR decimal:")) {
            return "Invalid numeric format";
        }
        if (msg.contains("could not be parsed")
                || msg.startsWith("Unparseable Indian/ISO date:")) {
            return "Invalid date format";
        }
        if (msg.startsWith("Invalid boolean string:")) {
            return "Invalid boolean format";
        }
        return "Normalization failure";
    }

    private QuarantineRow buildRedactedQuarantineRow(
            int rowNumber,
            String stage,
            Exception ex,
            List<String> columnNames,
            Map<String, String> allowMap
    ) {
        String safeReason = classifySafeQuarantineReason(ex);

        List<String> missingFields = new ArrayList<>();
        if (allowMap != null) {
            for (Map.Entry<String, String> entry : allowMap.entrySet()) {
                if (!columnNames.contains(entry.getKey())
                        && ("customer_id".equals(entry.getValue()) || "customer_state".equals(entry.getValue()))) {
                    missingFields.add(entry.getValue());
                }
            }
        }
        if ("Missing required field: customer_id".equals(safeReason) && !missingFields.contains("customer_id")) {
            missingFields.add("customer_id");
        }
        if ("Missing required field: customer_state".equals(safeReason) && !missingFields.contains("customer_state")) {
            missingFields.add("customer_state");
        }

        FilteredColumns filtered = filterAllowedColumns(columnNames, allowMap);
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("stage", stage);
        summary.put("rowNumber", rowNumber);
        summary.put("reasonCode", ex.getClass().getSimpleName());
        summary.put("columnCount", columnNames.size());
        summary.put("columns", filtered.allowedColumns());
        summary.put("unknownColumnCount", filtered.unknownColumnCount());
        if (!missingFields.isEmpty()) {
            summary.put("missingFields", missingFields);
        }
        return new QuarantineRow(
                rowNumber,
                safeReason,
                REDACTED_PLACEHOLDER,
                objectMapper.writeValueAsString(summary),
                true
        );
    }

    private CanonicalRecordRow normalizeRawMapToRow(
            UUID batchId,
            String companyId,
            LocalDate asOfDate,
            String dateFormat,
            Map<String, String> allowMap,
            Map<String, String> rawRow
    ) {
        Map<String, Object> canonicalInput = new LinkedHashMap<>();
        for (Map.Entry<String, String> mapEntry : allowMap.entrySet()) {
            String csvCol = mapEntry.getKey();
            String targetField = mapEntry.getValue();
            if (rawRow.containsKey(csvCol)) {
                canonicalInput.put(targetField, rawRow.get(csvCol));
            }
        }
        return normalizeCanonicalObjectToRow(batchId, companyId, asOfDate, dateFormat, canonicalInput);
    }

    private CanonicalRecordRow normalizeCanonicalObjectToRow(
            UUID batchId,
            String companyId,
            LocalDate asOfDate,
            String dateFormat,
            Map<String, Object> rawCanonical
    ) {
        Object rawId = rawCanonical.get("customer_id");
        if (rawId == null || rawId.toString().isBlank()) {
            throw new IllegalArgumentException("Missing required identity field: customer_id");
        }
        Object rawState = rawCanonical.get("customer_state");
        if (rawState == null || rawState.toString().isBlank()) {
            throw new IllegalArgumentException("Missing required state field: customer_state");
        }
        String customerState = rawState.toString().trim().toUpperCase(Locale.ROOT);
        String token = IndianDataNormalizer.pseudonymizeCustomerId(
                pseudonymSecret, companyId, rawId.toString().trim());

        Map<String, Object> normalized = new LinkedHashMap<>();
        normalized.put("customer_state", customerState);

        for (Map.Entry<String, Object> entry : rawCanonical.entrySet()) {
            String key = entry.getKey();
            if ("customer_id".equals(key) || "customer_state".equals(key)) {
                continue;
            }
            if (!CanonicalCustomerSchema.ALLOWED_CANONICAL_FIELDS.contains(key)) {
                throw new IllegalArgumentException("Disallowed canonical field in record: " + key);
            }
            Object rawVal = entry.getValue();
            if (rawVal == null) {
                continue;
            }

            if (CanonicalCustomerSchema.DECIMAL_FIELDS.contains(key)) {
                BigDecimal dec = IndianDataNormalizer.normalizeInrDecimal(rawVal.toString());
                if (dec != null) {
                    normalized.put(key, dec);
                }
            } else if (CanonicalCustomerSchema.INTEGER_FIELDS.contains(key)) {
                BigDecimal dec = IndianDataNormalizer.normalizeInrDecimal(rawVal.toString());
                if (dec != null) {
                    normalized.put(key, dec.intValueExact());
                }
            } else if (CanonicalCustomerSchema.DATE_FIELDS.contains(key)) {
                LocalDate dt = IndianDataNormalizer.normalizeDate(rawVal.toString(), dateFormat);
                if (dt != null) {
                    normalized.put(key, dt.toString());
                }
            } else if (CanonicalCustomerSchema.BOOLEAN_STRING_FIELDS.contains(key)) {
                String boolStr = IndianDataNormalizer.normalizeBooleanString(rawVal.toString());
                if (boolStr != null) {
                    normalized.put(key, boolStr);
                }
            } else if (CanonicalCustomerSchema.SET_FIELDS.contains(key)) {
                List<String> setVal = IndianDataNormalizer.normalizeStringSet(rawVal);
                if (setVal != null) {
                    normalized.put(key, setVal);
                }
            } else {
                String str = rawVal.toString().trim();
                if (!str.isEmpty() && !"null".equalsIgnoreCase(str)) {
                    normalized.put(key, str);
                }
            }
        }

        List<String> schemaErrors = schema.validateCanonicalPayload(normalized);
        if (!schemaErrors.isEmpty()) {
            throw new IllegalArgumentException("JSON Schema 2020-12 violation: " + String.join("; ", schemaErrors));
        }

        return new CanonicalRecordRow(
                UUID.randomUUID(),
                batchId,
                companyId,
                token,
                customerState,
                asOfDate,
                objectMapper.writeValueAsString(normalized),
                "VALID"
        );
    }
}
