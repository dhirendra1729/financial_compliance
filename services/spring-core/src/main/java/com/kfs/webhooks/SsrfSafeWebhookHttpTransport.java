package com.kfs.webhooks;

import com.kfs.webhooks.WebhookSsrfGuard.PinnedTarget;
import com.kfs.webhooks.WebhookSsrfGuard.SsrfBlockedException;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.springframework.stereotype.Component;

/**
 * Direct TLS socket HTTP/1.1 POST transport implementing OWASP SSRF Case-2 DNS IP pinning:
 * - Resolves DNS once via {@link WebhookSsrfGuard} and rejects any non-public address.
 * - Connects TCP socket directly to the validated pinned IP (immune to DNS rebinding).
 * - Sets TLS SNI and HTTPS endpoint identification strictly to the original hostname.
 * - Disables redirects (3xx responses are treated as delivery failures, never followed).
 * - Enforces connect/read timeouts and caps response body reads to 4 KiB.
 */
@Component
public class SsrfSafeWebhookHttpTransport implements WebhookHttpTransport {

    private static final int CONNECT_TIMEOUT_MS = 5_000;
    private static final int READ_TIMEOUT_MS = 10_000;
    private static final int MAX_RESPONSE_BYTES = 4_096;

    private final WebhookSsrfGuard ssrfGuard;
    private final SSLSocketFactory sslSocketFactory;

    public SsrfSafeWebhookHttpTransport() {
        this(new WebhookSsrfGuard(), (SSLSocketFactory) SSLSocketFactory.getDefault());
    }

    public SsrfSafeWebhookHttpTransport(WebhookSsrfGuard ssrfGuard, SSLSocketFactory sslSocketFactory) {
        this.ssrfGuard = ssrfGuard;
        this.sslSocketFactory = sslSocketFactory;
    }

    @Override
    public DeliveryAttemptResult post(String targetUrl, Map<String, String> headers, byte[] body) {
        PinnedTarget pinned;
        try {
            pinned = ssrfGuard.resolveAndPin(targetUrl);
        } catch (SsrfBlockedException ex) {
            return new DeliveryAttemptResult(false, null, true, "SSRF_BLOCKED: " + ex.getMessage());
        }

        String host = pinned.url().hostname();
        int port = pinned.url().port();
        String hostHeader = port == 443 ? (host.indexOf(':') >= 0 ? "[" + host + "]" : host)
                : (host.indexOf(':') >= 0 ? "[" + host + "]:" + port : host + ":" + port);

        byte[] payload = body != null ? body : new byte[0];

        try (Socket plain = new Socket()) {
            plain.connect(new InetSocketAddress(pinned.pinnedAddress(), port), CONNECT_TIMEOUT_MS);
            plain.setSoTimeout(READ_TIMEOUT_MS);

            try (SSLSocket tls = (SSLSocket) sslSocketFactory.createSocket(plain, host, port, true)) {
                SSLParameters params = tls.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                if (!host.matches("^[0-9.]+$") && host.indexOf(':') < 0) {
                    params.setServerNames(List.of(new SNIHostName(host)));
                }
                tls.setSSLParameters(params);
                tls.setSoTimeout(READ_TIMEOUT_MS);
                tls.startHandshake();

                StringBuilder req = new StringBuilder(512);
                req.append("POST ").append(pinned.url().pathAndQuery()).append(" HTTP/1.1\r\n");
                req.append("Host: ").append(hostHeader).append("\r\n");
                req.append("Content-Length: ").append(payload.length).append("\r\n");
                req.append("Connection: close\r\n");
                req.append("User-Agent: CodeAsAuditor-Webhook/1.0\r\n");
                if (headers != null) {
                    for (Map.Entry<String, String> e : headers.entrySet()) {
                        String k = sanitizeHeaderToken(e.getKey());
                        String v = sanitizeHeaderValue(e.getValue());
                        if (!k.equalsIgnoreCase("Host")
                                && !k.equalsIgnoreCase("Content-Length")
                                && !k.equalsIgnoreCase("Connection")) {
                            req.append(k).append(": ").append(v).append("\r\n");
                        }
                    }
                }
                req.append("\r\n");

                OutputStream out = tls.getOutputStream();
                out.write(req.toString().getBytes(StandardCharsets.ISO_8859_1));
                if (payload.length > 0) {
                    out.write(payload);
                }
                out.flush();

                return readResponseStatus(tls.getInputStream());
            }
        } catch (IOException ex) {
            return new DeliveryAttemptResult(false, null, false, truncate(ex.getClass().getSimpleName() + ": " + ex.getMessage(), 512));
        }
    }

    private static DeliveryAttemptResult readResponseStatus(InputStream in) throws IOException {
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.ISO_8859_1));
        String statusLine = reader.readLine();
        if (statusLine == null || statusLine.isBlank()) {
            return new DeliveryAttemptResult(false, null, false, "EMPTY_HTTP_RESPONSE");
        }
        String[] parts = statusLine.trim().split("\\s+");
        if (parts.length < 2) {
            return new DeliveryAttemptResult(false, null, false, "MALFORMED_STATUS_LINE");
        }
        int statusCode;
        try {
            statusCode = Integer.parseInt(parts[1]);
        } catch (NumberFormatException ex) {
            return new DeliveryAttemptResult(false, null, false, "INVALID_HTTP_STATUS");
        }
        // Drain a bounded slice of remaining bytes cleanly without buffering large bodies
        int drained = 0;
        char[] buf = new char[256];
        while (drained < MAX_RESPONSE_BYTES) {
            int n = reader.read(buf);
            if (n < 0) break;
            drained += n;
        }

        if (statusCode >= 200 && statusCode < 300) {
            return new DeliveryAttemptResult(true, statusCode, false, null);
        }
        if (statusCode >= 300 && statusCode < 400) {
            return new DeliveryAttemptResult(false, statusCode, true, "REDIRECT_BLOCKED_HTTP_" + statusCode);
        }
        if (statusCode == 429 || statusCode >= 500) {
            return new DeliveryAttemptResult(false, statusCode, false, "HTTP_" + statusCode);
        }
        return new DeliveryAttemptResult(false, statusCode, true, "NON_RETRYABLE_HTTP_" + statusCode);
    }

    private static String sanitizeHeaderToken(String raw) {
        return raw == null ? "" : raw.replace("\r", "").replace("\n", "").replace(":", "").trim();
    }

    private static String sanitizeHeaderValue(String raw) {
        return raw == null ? "" : raw.replace("\r", "").replace("\n", "").trim();
    }

    private static String truncate(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }
}

