package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.dashjoin.jsonata.Jsonata;
import com.kfs.batch.SafeCsvExporter;
import com.kfs.customers.CanonicalCustomerSchema;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class CustomerMappingSecurityTest {

    private final CanonicalCustomerSchema schema = new CanonicalCustomerSchema();
    private final SafeCsvExporter csvExporter = new SafeCsvExporter();

    @Test
    void testHeaderAllowlistRejectsSqliAndUnapprovedTargets() {
        assertThrows(IllegalArgumentException.class, () ->
                schema.validateHeaderAllowlist(Map.of(
                        "CustId", "customer_id",
                        "State", "customer_state",
                        "EvilCol", "stated_apr_pct; DROP TABLE compliance.rules--"
                )));

        assertThrows(IllegalArgumentException.class, () ->
                schema.validateHeaderAllowlist(Map.of(
                        "CustId", "customer_id",
                        "State", "customer_state",
                        "Unknown", "arbitrary_custom_col"
                )));

        schema.validateHeaderAllowlist(Map.of(
                "Borrower_ID", "customer_id",
                "State_Code", "customer_state",
                "ROI_Pct", "stated_apr_pct"
        ));
    }

    @Test
    void testDraft202012SchemaRejectsInvalidStateOrNegativeAmounts() {
        List<String> errs = schema.validateCanonicalPayload(Map.of(
                "customer_state", "mh-invalid",
                "sanctioned_amount", -500
        ));
        assertFalse(errs.isEmpty());

        List<String> ok = schema.validateCanonicalPayload(Map.of(
                "customer_state", "MH",
                "sanctioned_amount", 20000
        ));
        assertTrue(ok.isEmpty());
    }

    @Test
    void testSafeCsvExporterNeutralizesCwe1236PayloadsAndFullWidthChars() {
        assertEquals("\t=CMD|'/C calc'!A0", csvExporter.neutralizeCell("=CMD|'/C calc'!A0"));
        assertEquals("\t+1+1", csvExporter.neutralizeCell("+1+1"));
        assertEquals("\t-2+3", csvExporter.neutralizeCell("-2+3"));
        assertEquals("\t@SUM(1,1)", csvExporter.neutralizeCell("@SUM(1,1)"));
        assertEquals("\t=1", csvExporter.neutralizeCell("\t=1"));
        assertEquals("\t=HYPERLINK(\"http://evil\",\"click\")",
                csvExporter.neutralizeCell("\r\n=HYPERLINK(\"http://evil\",\"click\")"));
        assertEquals("\t\uFF1D1+1", csvExporter.neutralizeCell("\uFF1D1+1"));
        assertEquals("PASS", csvExporter.neutralizeCell("PASS"));
        assertEquals("17.07", csvExporter.neutralizeCell("17.07"));
    }

    @Test
    void testJsonataRuntimeBoundsReshapesValidInputAndStopsInfiniteRecursion() {
        Jsonata valid = Jsonata.jsonata("items.{ 'customer_id': id, 'customer_state': geo.state, 'sanctioned_amount': loan.amt }");
        Jsonata.Frame bounded = valid.createFrame();
        bounded.setRuntimeBounds(250L, 32);
        Object out = valid.evaluate(Map.of(
                "items", List.of(
                        Map.of("id", "C1", "geo", Map.of("state", "MH"), "loan", Map.of("amt", 20000)),
                        Map.of("id", "C2", "geo", Map.of("state", "KA"), "loan", Map.of("amt", 30000))
                )
        ), bounded);
        assertTrue(out instanceof List<?>);
        assertEquals(2, ((List<?>) out).size());

        // Infinite recursion must abort due to runtime bounds rather than hanging JVM
        Jsonata recursive = Jsonata.jsonata("($f := function($n){ $f($n + 1) }; $f(1))");
        Jsonata.Frame strictFrame = recursive.createFrame();
        strictFrame.setRuntimeBounds(50L, 12);
        assertThrows(RuntimeException.class, () -> recursive.evaluate(Map.of(), strictFrame));
    }
}
