package com.kfs.customers;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Deterministic Indian date, INR BigDecimal, and P^3 pseudonym token normalizers.
 * Preserves missing/blank non-identity values as null so RuleEvaluator surfaces INDETERMINATE.
 */
public final class IndianDataNormalizer {

    private static final BigDecimal LAKH = new BigDecimal("100000");
    private static final BigDecimal CRORE = new BigDecimal("10000000");
    private static final List<String> FALLBACK_DATE_PATTERNS = List.of(
            "dd/MM/uuuu",
            "dd-MM-uuuu",
            "dd-MMM-uuuu",
            "uuuu-MM-dd"
    );

    private IndianDataNormalizer() {}

    public static BigDecimal normalizeInrDecimal(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s) || "N/A".equalsIgnoreCase(s)) {
            return null;
        }
        s = s.replace("₹", "")
                .replace("INR", "")
                .replace("Rs.", "")
                .replace("Rs", "")
                .replace(",", "")
                .replace("%", "")
                .trim();

        BigDecimal multiplier = BigDecimal.ONE;
        String lower = s.toLowerCase(Locale.ROOT);
        if (lower.endsWith("crore") || lower.endsWith("cr")) {
            multiplier = CRORE;
            s = s.substring(0, lower.endsWith("crore") ? s.length() - 5 : s.length() - 2).trim();
        } else if (lower.endsWith("lakh") || lower.endsWith("lac") || lower.endsWith("l")) {
            multiplier = LAKH;
            int cut = lower.endsWith("lakh") ? 4 : (lower.endsWith("lac") ? 3 : 1);
            s = s.substring(0, s.length() - cut).trim();
        }

        if (s.isEmpty()) {
            throw new IllegalArgumentException("Malformed INR decimal: " + raw);
        }

        BigDecimal bd;
        try {
            bd = new BigDecimal(s);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid INR decimal: " + raw, ex);
        }
        if (Math.abs(bd.scale()) > 20 || bd.precision() > 38) {
            throw new IllegalArgumentException("Extreme BigDecimal scale/precision rejected");
        }
        BigDecimal scaled = bd.multiply(multiplier, MathContext.DECIMAL128);
        if (scaled.scale() > 4) {
            scaled = scaled.setScale(4, RoundingMode.HALF_UP);
        }
        return scaled;
    }

    public static LocalDate normalizeDate(String raw, String preferredFormat) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s) || "N/A".equalsIgnoreCase(s)) {
            return null;
        }

        List<String> candidates = new ArrayList<>();
        if (preferredFormat != null && !preferredFormat.isBlank()) {
            candidates.add(preferredFormat.trim().replace('y', 'u'));
        }
        for (String p : FALLBACK_DATE_PATTERNS) {
            if (!candidates.contains(p)) {
                candidates.add(p);
            }
        }

        for (String pattern : candidates) {
            try {
                DateTimeFormatter fmt = new DateTimeFormatterBuilder()
                        .parseCaseInsensitive()
                        .appendPattern(pattern)
                        .toFormatter(Locale.ENGLISH)
                        .withResolverStyle(ResolverStyle.STRICT);
                return LocalDate.parse(s, fmt);
            } catch (Exception ignored) {
                // try next pattern
            }
        }
        throw new IllegalArgumentException("Unparseable Indian/ISO date: " + raw);
    }

    public static String normalizeBooleanString(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim().toLowerCase(Locale.ROOT);
        if (s.isEmpty() || "null".equals(s)) {
            return null;
        }
        return switch (s) {
            case "true", "yes", "y", "1" -> "true";
            case "false", "no", "n", "0" -> "false";
            default -> throw new IllegalArgumentException("Invalid boolean string: " + raw);
        };
    }

    public static List<String> normalizeStringSet(Object raw) {
        if (raw == null) {
            return null;
        }
        List<String> out = new ArrayList<>();
        if (raw instanceof Collection<?> col) {
            for (Object item : col) {
                if (item != null && !item.toString().isBlank()) {
                    out.add(item.toString().trim().toLowerCase(Locale.ROOT));
                }
            }
            return out.isEmpty() ? null : out;
        }
        String s = raw.toString().trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s)) {
            return null;
        }
        for (String part : s.split("[;|]")) {
            String trimmed = part.trim().toLowerCase(Locale.ROOT);
            if (!trimmed.isEmpty()) {
                out.add(trimmed);
            }
        }
        return out.isEmpty() ? null : out;
    }

    public static String pseudonymizeCustomerId(String secret, String companyId, String rawCustomerId) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] digest = mac.doFinal((companyId + ":" + rawCustomerId).getBytes(StandardCharsets.UTF_8));
            return "ptok_" + HexFormat.of().formatHex(digest).substring(0, 32);
        } catch (Exception e) {
            throw new IllegalStateException("HMAC-SHA256 failure", e);
        }
    }
}

