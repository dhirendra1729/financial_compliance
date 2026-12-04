package com.kfs.batch;

import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Neutralizes CSV formula injection (CWE-1236) on human-viewable compliance exports.
 * Checks standard and full-width formula prefixes after stripping leading control whitespace.
 */
@Component
public class SafeCsvExporter {

    private static final Set<Character> FORMULA_CHARS = Set.of(
            '=', '+', '-', '@',
            '\uFF1D', // full-width =
            '\uFF0B', // full-width +
            '\uFF0D', // full-width -
            '\uFF20'  // full-width @
    );

    public String neutralizeCell(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String collapsed = raw.replace("\r", " ").replace("\n", " ");
        String strippedLeading = collapsed.replaceAll("^[\\t\\s]+", "");
        if (!strippedLeading.isEmpty() && FORMULA_CHARS.contains(strippedLeading.charAt(0))) {
            return "\t" + strippedLeading;
        }
        if (raw.charAt(0) == '\t' || raw.charAt(0) == '\r' || raw.charAt(0) == '\n') {
            return "\t" + collapsed.trim();
        }
        return collapsed;
    }

    public String formatCsvRow(List<String> cells) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < cells.size(); i++) {
            if (i > 0) sb.append(',');
            String safe = neutralizeCell(cells.get(i));
            boolean needsQuotes = safe.indexOf(',') >= 0
                    || safe.indexOf('"') >= 0
                    || safe.indexOf('\t') >= 0;
            if (needsQuotes) {
                sb.append('"').append(safe.replace("\"", "\"\"")).append('"');
            } else {
                sb.append(safe);
            }
        }
        sb.append('\n');
        return sb.toString();
    }
}

