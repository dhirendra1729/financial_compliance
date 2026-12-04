package com.kfs.customers;

import com.fasterxml.jackson.databind.JsonNode;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;
import com.networknt.schema.ValidationMessage;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * Application-owned canonical customer schema allowlist + JSON Schema Draft 2020-12 validator.
 * Rejects unallowlisted or SQLi header targets fail-closed before persistence or ingestion.
 */
@Component
public class CanonicalCustomerSchema {

    private static final Pattern SAFE_CANONICAL_KEY = Pattern.compile("^[a-z][a-z0-9_]{1,63}$");

    public static final Set<String> ALLOWED_CANONICAL_FIELDS = Set.of(
            "customer_id",
            "customer_state",
            "company_type",
            "sanctioned_amount",
            "fees_to_re",
            "fees_third_party_via_re",
            "epi_amount",
            "tenure_months",
            "stated_apr_pct",
            "sanction_fees_set",
            "kfs_fees_set",
            "explicit_borrower_consent",
            "prepayment_penalty_pct",
            "penal_capitalization_absent",
            "website_only_penal_ref",
            "cooling_off_days",
            "kfs_validity_days",
            "nodal_grievance_officer_contact",
            "recovery_clause_disclosed",
            "securitisation_disclosure_present",
            "mh_licence_valid",
            "compound_interest_charged",
            "adult_worker_count",
            "commencement_date",
            "registration_application_date",
            "daily_work_hours",
            "disbursal_date"
    );

    public static final Set<String> DECIMAL_FIELDS = Set.of(
            "sanctioned_amount",
            "fees_to_re",
            "fees_third_party_via_re",
            "epi_amount",
            "stated_apr_pct",
            "prepayment_penalty_pct",
            "daily_work_hours"
    );

    public static final Set<String> INTEGER_FIELDS = Set.of(
            "tenure_months",
            "cooling_off_days",
            "kfs_validity_days",
            "adult_worker_count"
    );

    public static final Set<String> BOOLEAN_STRING_FIELDS = Set.of(
            "penal_capitalization_absent",
            "website_only_penal_ref",
            "mh_licence_valid",
            "compound_interest_charged",
            "explicit_borrower_consent"
    );

    public static final Set<String> DATE_FIELDS = Set.of(
            "commencement_date",
            "registration_application_date",
            "disbursal_date"
    );

    public static final Set<String> SET_FIELDS = Set.of(
            "sanction_fees_set",
            "kfs_fees_set"
    );

    private static final String CANONICAL_JSON_SCHEMA_2020_12 = """
            {
              "$schema": "https://json-schema.org/draft/2020-12/schema",
              "type": "object",
              "required": ["customer_state"],
              "properties": {
                "customer_state": { "type": "string", "pattern": "^[A-Z_]{2,16}$" },
                "company_type": { "type": "string", "minLength": 2 },
                "sanctioned_amount": { "type": "number", "minimum": 0 },
                "fees_to_re": { "type": "number", "minimum": 0 },
                "fees_third_party_via_re": { "type": "number", "minimum": 0 },
                "epi_amount": { "type": "number", "minimum": 0 },
                "tenure_months": { "type": "integer", "minimum": 1 },
                "stated_apr_pct": { "type": "number", "minimum": 0 },
                "prepayment_penalty_pct": { "type": "number", "minimum": 0 },
                "cooling_off_days": { "type": "integer", "minimum": 0 },
                "kfs_validity_days": { "type": "integer", "minimum": 0 },
                "adult_worker_count": { "type": "integer", "minimum": 0 },
                "daily_work_hours": { "type": "number", "minimum": 0, "maximum": 24 },
                "commencement_date": { "type": "string", "pattern": "^\\\\d{4}-\\\\d{2}-\\\\d{2}$" },
                "registration_application_date": { "type": "string", "pattern": "^\\\\d{4}-\\\\d{2}-\\\\d{2}$" },
                "disbursal_date": { "type": "string", "pattern": "^\\\\d{4}-\\\\d{2}-\\\\d{2}$" }
              },
              "additionalProperties": true
            }
            """;

    private final com.fasterxml.jackson.databind.ObjectMapper jackson2Mapper =
            new com.fasterxml.jackson.databind.ObjectMapper();
    private final JsonSchema compiledSchema;

    public CanonicalCustomerSchema() {
        JsonSchemaFactory factory = JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012);
        this.compiledSchema = factory.getSchema(CANONICAL_JSON_SCHEMA_2020_12);
    }

    public void validateHeaderAllowlist(Map<String, String> headerAllowlistMap) {
        if (headerAllowlistMap == null || headerAllowlistMap.isEmpty()) {
            throw new IllegalArgumentException("headerAllowlistMap cannot be null or empty");
        }
        for (Map.Entry<String, String> entry : headerAllowlistMap.entrySet()) {
            String srcHeader = entry.getKey();
            String canonicalTarget = entry.getValue();
            if (srcHeader == null || srcHeader.isBlank()) {
                throw new IllegalArgumentException("Source header cannot be blank");
            }
            if (canonicalTarget == null
                    || !SAFE_CANONICAL_KEY.matcher(canonicalTarget).matches()
                    || !ALLOWED_CANONICAL_FIELDS.contains(canonicalTarget)) {
                throw new IllegalArgumentException(
                        "Rejected unapproved canonical mapping target (allowlist check failed): " + canonicalTarget
                );
            }
        }
        if (!headerAllowlistMap.containsValue("customer_id")
                || !headerAllowlistMap.containsValue("customer_state")) {
            throw new IllegalArgumentException(
                    "Mapping must include canonical 'customer_id' and 'customer_state' fields");
        }
    }

    public List<String> validateCanonicalPayload(Map<String, Object> payload) {
        JsonNode node = jackson2Mapper.valueToTree(payload);
        Set<ValidationMessage> errors = compiledSchema.validate(node);
        if (errors.isEmpty()) {
            return List.of();
        }
        List<String> msgs = new ArrayList<>(errors.size());
        for (ValidationMessage m : errors) {
            msgs.add(m.getMessage());
        }
        return msgs;
    }
}

