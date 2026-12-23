package com.kfs.customers;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Pluggable locale-aware currency/decimal and strict date normalizer keyed by locale profile.
 *
 * Supported profiles:
 *  - LOCALE-IN: delegates to {@link IndianDataNormalizer} (INR, lakh/crore, dd/MM/uuuu)
 *  - LOCALE-US: $, USD, comma thousands + dot decimal, MM/dd/uuuu, uuuu-MM-dd
 *  - LOCALE-EU: €, EUR, dot/space thousands + comma decimal (1.234,56 / 1 234,56), dd.MM.uuuu, dd/MM/uuuu, uuuu-MM-dd
 *  - LOCALE-GB: £, GBP, comma thousands + dot decimal, dd/MM/uuuu, uuuu-MM-dd
 *
 * Preserves null / blank / "null" / "N/A" as null so RuleEvaluator surfaces INDETERMINATE.
 * Enforces |scale| <= 20 and precision <= 38 to prevent BigDecimal DoS bombs.
 */
public final class LocalePackNormalizer {

    public static final String LOCALE_IN = "LOCALE-IN";
    public static final String LOCALE_US = "LOCALE-US";
    public static final String LOCALE_EU = "LOCALE-EU";
    public static final String LOCALE_GB = "LOCALE-GB";

    private static final Set<String> SUPPORTED_PROFILES = Set.of(LOCALE_IN, LOCALE_US, LOCALE_EU, LOCALE_GB);
    private static final Pattern EU_GROUPED_DOTS_ONLY = Pattern.compile("^[+-]?[1-9]\\d{0,2}(\\.\\d{3})+$");
    private static final Pattern SAFE_DATE_FORMAT = Pattern.compile("^[A-Za-z0-9/\\-., ]+$");
    private static final int MAX_DATE_FORMAT_LEN = 32;

    private static final List<String> US_DATE_PATTERNS = List.of(
            "MM/dd/uuuu",
            "MM-dd-uuuu",
            "MMM dd, uuuu",
            "uuuu-MM-dd"
    );

    private static final List<String> EU_DATE_PATTERNS = List.of(
            "dd.MM.uuuu",
            "dd/MM/uuuu",
            "dd-MM-uuuu",
            "uuuu-MM-dd"
    );

    private static final List<String> GB_DATE_PATTERNS = List.of(
            "dd/MM/uuuu",
            "dd-MM-uuuu",
            "dd MMM uuuu",
            "uuuu-MM-dd"
    );

    private LocalePackNormalizer() {}

    public static Set<String> supportedProfiles() {
        return SUPPORTED_PROFILES;
    }

    public static BigDecimal normalizeDecimal(String localeProfile, String raw) {
        String profile = normalizeProfile(localeProfile);
        if (LOCALE_IN.equals(profile)) {
            return IndianDataNormalizer.normalizeInrDecimal(raw);
        }
        String trimmed = stripNullMarker(raw);
        if (trimmed == null) {
            return null;
        }

        String cleaned = switch (profile) {
            case LOCALE_US -> cleanAngloDecimal(trimmed, "$", "USD");
            case LOCALE_GB -> cleanAngloDecimal(trimmed, "£", "GBP");
            case LOCALE_EU -> cleanEuDecimal(trimmed);
            default -> throw new IllegalArgumentException("Unsupported locale profile: " + localeProfile);
        };

        if (cleaned.isEmpty()) {
            throw new IllegalArgumentException("Malformed decimal for " + profile);
        }

        BigDecimal bd;
        try {
            bd = new BigDecimal(cleaned);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid decimal for " + profile, ex);
        }
        if (bd.scale() < -20 || bd.scale() > 20 || bd.precision() > 38) {
            throw new IllegalArgumentException("Extreme BigDecimal scale/precision rejected");
        }
        if (bd.scale() > 4) {
            bd = bd.setScale(4, RoundingMode.HALF_UP);
        }
        return bd;
    }

    public static LocalDate normalizeDate(String localeProfile, String raw, String preferredFormat) {
        String profile = normalizeProfile(localeProfile);
        String validatedPreferredFormat = validatePreferredFormat(preferredFormat);
        if (LOCALE_IN.equals(profile)) {
            return IndianDataNormalizer.normalizeDate(raw, validatedPreferredFormat);
        }
        String trimmed = stripNullMarker(raw);
        if (trimmed == null) {
            return null;
        }

        List<String> defaults = switch (profile) {
            case LOCALE_US -> US_DATE_PATTERNS;
            case LOCALE_EU -> EU_DATE_PATTERNS;
            case LOCALE_GB -> GB_DATE_PATTERNS;
            default -> throw new IllegalArgumentException("Unsupported locale profile: " + localeProfile);
        };

        List<String> candidates = new ArrayList<>();
        if (validatedPreferredFormat != null) {
            candidates.add(validatedPreferredFormat.replace('y', 'u'));
        }
        for (String pattern : defaults) {
            if (!candidates.contains(pattern)) {
                candidates.add(pattern);
            }
        }

        for (String pattern : candidates) {
            try {
                DateTimeFormatter fmt = new DateTimeFormatterBuilder()
                        .parseCaseInsensitive()
                        .appendPattern(pattern)
                        .toFormatter(Locale.ENGLISH)
                        .withResolverStyle(ResolverStyle.STRICT);
                return LocalDate.parse(trimmed, fmt);
            } catch (Exception ignored) {
                // try next candidate
            }
        }
        throw new IllegalArgumentException("Unparseable date for " + profile);
    }

    private static String validatePreferredFormat(String preferredFormat) {
        if (preferredFormat == null || preferredFormat.isBlank()) {
            return null;
        }
        String trimmed = preferredFormat.trim();
        if (trimmed.length() > MAX_DATE_FORMAT_LEN || !SAFE_DATE_FORMAT.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("Invalid preferredFormat");
        }
        return trimmed;
    }

    private static String normalizeProfile(String localeProfile) {
        if (localeProfile == null || localeProfile.isBlank()) {
            throw new IllegalArgumentException("localeProfile is required");
        }
        String norm = localeProfile.trim().toUpperCase(Locale.ROOT);
        if (!SUPPORTED_PROFILES.contains(norm)) {
            throw new IllegalArgumentException("Unsupported locale profile: " + localeProfile);
        }
        return norm;
    }

    private static String stripNullMarker(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s) || "N/A".equalsIgnoreCase(s)) {
            return null;
        }
        return s;
    }

    private static String cleanAngloDecimal(String raw, String symbol, String isoCode) {
        return raw.replace(symbol, "")
                .replace(isoCode, "")
                .replace(isoCode.toLowerCase(Locale.ROOT), "")
                .replace(",", "")
                .replace("%", "")
                .replace(" ", "")
                .replace("\u00A0", "")
                .replace("\u202F", "")
                .trim();
    }

    private static String cleanEuDecimal(String raw) {
        String s = raw.replace("€", "")
                .replace("EUR", "")
                .replace("eur", "")
                .replace("%", "")
                .replace(" ", "")
                .replace("\u00A0", "")
                .replace("\u202F", "")
                .trim();

        boolean hasComma = s.indexOf(',') >= 0;
        boolean hasDot = s.indexOf('.') >= 0;
        if (hasComma && hasDot) {
            // Determine last separator as decimal mark (EU standard: 1.234,56)
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
                s = s.replace(".", "").replace(',', '.');
            } else {
                // Handle rare US-formatted input inside EUR string (1,234.56)
                s = s.replace(",", "");
            }
        } else if (hasComma) {
            s = s.replace(',', '.');
        } else if (hasDot && EU_GROUPED_DOTS_ONLY.matcher(s).matches()) {
            // e.g. "1.234" or "12.345.678" in EU notation -> thousands separator
            s = s.replace(".", "");
        }
        return s;
    }
}
