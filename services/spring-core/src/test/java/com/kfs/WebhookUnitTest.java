package com.kfs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.kfs.webhooks.WebhookOutboxWorker;
import com.kfs.webhooks.WebhookSecretVault;
import com.kfs.webhooks.WebhookSecretVault.EncryptedSecret;
import com.kfs.webhooks.WebhookSignatureUtil;
import com.kfs.webhooks.WebhookSsrfGuard;
import com.kfs.webhooks.WebhookSsrfGuard.PinnedTarget;
import com.kfs.webhooks.WebhookSsrfGuard.SsrfBlockedException;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class WebhookUnitTest {

    @Test
    void ssrfGuardBlocksPrivateLoopbackImdsNat64AndMalformedUrls() {
        WebhookSsrfGuard guard = new WebhookSsrfGuard(host -> switch (host) {
            case "public.example.com" -> new InetAddress[]{InetAddress.getByAddress(new byte[]{93, (byte) 184, (byte) 216, 34})};
            case "rebind.example.com" -> new InetAddress[]{
                    InetAddress.getByAddress(new byte[]{93, (byte) 184, (byte) 216, 34}),
                    InetAddress.getByAddress(new byte[]{10, 0, 0, 1})
            };
            case "v6imds.example.com" -> new InetAddress[]{InetAddress.getByName("fd00:ec2::254")};
            case "nat64.example.com" -> new InetAddress[]{InetAddress.getByName("64:ff9b::169.254.169.254")};
            default -> new InetAddress[]{InetAddress.getByAddress(new byte[]{127, 0, 0, 1})};
        });

        List<String> blocked = List.of(
                "http://public.example.com/hook",
                "https://localhost/hook",
                "https://localhost.localdomain/hook",
                "https://metadata.google.internal/computeMetadata/v1/",
                "https://host.docker.internal/hook",
                "https://service.internal/hook",
                "https://printer.local/hook",
                "https://127.0.0.1/hook",
                "https://10.0.0.1/hook",
                "https://172.16.0.5/hook",
                "https://192.168.1.1/hook",
                "https://169.254.169.254/latest/meta-data/",
                "https://100.64.0.1/hook",
                "https://[::1]/hook",
                "https://[::ffff:127.0.0.1]/hook",
                "https://[fc00::1]/hook",
                "https://[fe80::1]/hook",
                "https://[64:ff9b::a9fe:a9fe]/hook",
                "https://user:pass@public.example.com/hook",
                "https://public.example.com/a/../b",
                "https://public.example.com/hook#frag",
                "https://public.example.com\\@evil.com/hook",
                "https://rebind.example.com/hook",
                "https://v6imds.example.com/hook",
                "https://nat64.example.com/hook"
        );
        for (String url : blocked) {
            assertThrows(SsrfBlockedException.class, () -> guard.resolveAndPin(url), "Expected SSRF block for: " + url);
        }

        PinnedTarget ok = guard.resolveAndPin("https://public.example.com:8443/webhooks/kfs?mode=live");
        assertEquals("public.example.com", ok.url().hostname());
        assertEquals(8443, ok.url().port());
        assertEquals("/webhooks/kfs?mode=live", ok.url().pathAndQuery());
        assertEquals("93.184.216.34", ok.pinnedAddress().getHostAddress());
    }

    @Test
    void hmacSignatureSignVerifyAndReplayWindow() {
        String secret = "whsec_test_secret_1234567890";
        byte[] body = "{\"eventType\":\"decision.blocked\"}".getBytes(StandardCharsets.UTF_8);
        long now = 1_760_000_000L;

        String header = WebhookSignatureUtil.sign(secret, now, body);
        assertTrue(header.startsWith("t=" + now + ",v1="));
        assertTrue(WebhookSignatureUtil.verify(secret, body, header, now + 120, 300));
        assertFalse(WebhookSignatureUtil.verify(secret, body, header, now + 301, 300));
        assertFalse(WebhookSignatureUtil.verify("wrong_secret", body, header, now, 300));
        byte[] tampered = "{\"eventType\":\"decision.passed\"}".getBytes(StandardCharsets.UTF_8);
        assertFalse(WebhookSignatureUtil.verify(secret, tampered, header, now, 300));
        assertFalse(WebhookSignatureUtil.verify(secret, body, "t=notanumber,v1=" + "a".repeat(64), now, 300));
    }

    @Test
    void secretVaultEncryptsWithAadAndFailsClosedInProd() {
        MockEnvironment devEnv = new MockEnvironment();
        String kekB64 = Base64.getEncoder().encodeToString(new byte[32]);
        WebhookSecretVault vault = new WebhookSecretVault(devEnv, kekB64, "v1", false);

        String tenant = "TENANT_ALPHA";
        UUID subId = UUID.randomUUID();
        String secret = vault.generateSecret();
        assertTrue(secret.startsWith("whsec_"));

        EncryptedSecret enc = vault.encrypt(tenant, subId, secret);
        assertNotEquals(secret, new String(enc.ciphertext(), StandardCharsets.UTF_8));
        assertEquals(secret, vault.decrypt(tenant, subId, enc.ciphertext(), enc.iv(), enc.kekVersion()));

        // Cross-tenant or cross-subscription AAD substitution fails closed
        assertThrows(IllegalStateException.class,
                () -> vault.decrypt("TENANT_BETA", subId, enc.ciphertext(), enc.iv(), enc.kekVersion()));
        assertThrows(IllegalStateException.class,
                () -> vault.decrypt(tenant, UUID.randomUUID(), enc.ciphertext(), enc.iv(), enc.kekVersion()));

        // Prod profile without KEK fails closed
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        assertThrows(IllegalStateException.class, () -> new WebhookSecretVault(prodEnv, "", "v1", true));
    }

    @Test
    void retryBackoffMatchesEightStepExponentialSchedule() {
        assertEquals(15L, WebhookOutboxWorker.computeBackoffSeconds(1));
        assertEquals(60L, WebhookOutboxWorker.computeBackoffSeconds(2));
        assertEquals(300L, WebhookOutboxWorker.computeBackoffSeconds(3));
        assertEquals(900L, WebhookOutboxWorker.computeBackoffSeconds(4));
        assertEquals(3600L, WebhookOutboxWorker.computeBackoffSeconds(5));
        assertEquals(10800L, WebhookOutboxWorker.computeBackoffSeconds(6));
        assertEquals(21600L, WebhookOutboxWorker.computeBackoffSeconds(7));
        assertEquals(43200L, WebhookOutboxWorker.computeBackoffSeconds(8));
        assertEquals(43200L, WebhookOutboxWorker.computeBackoffSeconds(99));
    }
}

