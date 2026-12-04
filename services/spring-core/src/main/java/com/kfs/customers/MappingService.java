package com.kfs.customers;

import com.dashjoin.jsonata.Jsonata;
import com.kfs.customers.CustomerMappingRepository.CanonicalRecordRow;
import com.kfs.customers.CustomerMappingRepository.QuarantineRow;
import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.NamedCsvRecord;
import java.io.IOException;
import java.io.StringReader;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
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

    private static final TypeReference<Map<String, String>> STRING_MAP_TYPE = new TypeReference<>() {};

    private final CustomerMappingRepository repository;
    private final CanonicalCustomerSchema schema;
    private final ObjectMapper objectMapper;
    private final String pseudonymSecret;

    public MappingService(
            CustomerMappingRepository repository,
            CanonicalCustomerSchema schema,
            ObjectMapper objectMapper,
            @Value("${kfs.batch.pseudonym-secret:dev-p3-hmac-secret-change-in-prod}") String pseudonymSecret
    ) {
        this.repository = repository;
        this.schema = schema;
        this.objectMapper = objectMapper;
        this.pseudonymSecret = pseudonymSecret;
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
        CustomerMappingRecord mapping = repository.findLatestMapping(companyId)
                .orElseThrow(() -> new IllegalArgumentException("No mapping configured for company: " + companyId));
        Map<String, String> allowMap = objectMapper.readValue(mapping.headerAllowlistJson(), STRING_MAP_TYPE);
        LocalDate effectiveDate = asOfDate != null ? asOfDate : LocalDate.now();
        UUID batchId = UUID.randomUUID();

        List<CanonicalRecordRow> validBuffer = new ArrayList<>(1000);
        List<QuarantineRow> quarantine = new ArrayList<>();
        int totalRows = 0;
        int validCount = 0;

        String cleanCsv = csvContent != null ? csvContent : "";
        if (!cleanCsv.isEmpty() && cleanCsv.charAt(0) == '\uFEFF') {
            cleanCsv = cleanCsv.substring(1);
        }

        try (CsvReader<NamedCsvRecord> reader = CsvReader.builder()
                .detectBomHeader(true)
                .ignoreDifferentFieldCount(true)
                .skipEmptyLines(true)
                .ofNamedCsvRecord(new StringReader(cleanCsv))) {

            boolean checkedHeaders = false;
            for (NamedCsvRecord rec : reader) {
                if (!checkedHeaders) {
                    checkedHeaders = true;
                    List<String> actualHeaders = rec.getHeader();
                    // Check if required identity/state mapped headers exist in CSV
                    boolean hasCustomerIdHeader = allowMap.entrySet().stream()
                            .anyMatch(e -> "customer_id".equals(e.getValue()) && actualHeaders.contains(e.getKey()));
                    boolean hasStateHeader = allowMap.entrySet().stream()
                            .anyMatch(e -> "customer_state".equals(e.getValue()) && actualHeaders.contains(e.getKey()));
                    if (!hasCustomerIdHeader || !hasStateHeader) {
                        quarantine.add(new QuarantineRow(0,
                                "SCHEMA_DRIFT: Missing required customer_id or customer_state source column in CSV header",
                                String.join(",", actualHeaders)));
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
                    quarantine.add(new QuarantineRow(
                            totalRows,
                            ex.getMessage() != null ? ex.getMessage() : "Normalization failure",
                            rawRow.toString()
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
                quarantine.add(new QuarantineRow(
                        totalRows,
                        ex.getMessage() != null ? ex.getMessage() : "JSONata validation error",
                        objectMapper.writeValueAsString(item)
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
