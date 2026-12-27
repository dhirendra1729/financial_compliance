package com.kfs.webhooks;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * OWASP SSRF Case-2 validator and single-resolution DNS IP pinning guard for outbound webhooks.
 * Mirrors services/python-llm/app/gateway/ssrf_guard.py.
 */
public final class WebhookSsrfGuard {

    public static final class SsrfBlockedException extends IllegalArgumentException {
        public SsrfBlockedException(String message) {
            super(message);
        }
    }

    public record ValidatedWebhookUrl(
            String canonicalUrl,
            String scheme,
            String hostname,
            int port,
            String pathAndQuery
    ) {}

    public record PinnedTarget(
            ValidatedWebhookUrl url,
            InetAddress pinnedAddress
    ) {}

    @FunctionalInterface
    public interface DnsResolver {
        InetAddress[] resolveAll(String hostname) throws UnknownHostException;
    }

    private static final Set<String> BLOCKED_HOSTNAMES = Set.of(
            "localhost",
            "localhost.localdomain",
            "metadata.google.internal",
            "metadata.goog",
            "metadata",
            "host.docker.internal"
    );

    private static final int[][] DENY_V4_CIDRS = {
            {0, 0, 0, 0, 8},          // 0.0.0.0/8
            {10, 0, 0, 0, 8},         // 10.0.0.0/8 RFC 1918
            {100, 64, 0, 0, 10},      // 100.64.0.0/10 CGNAT
            {127, 0, 0, 0, 8},        // 127.0.0.0/8 loopback
            {169, 254, 0, 0, 16},     // 169.254.0.0/16 link-local / IMDS
            {172, 16, 0, 0, 12},      // 172.16.0.0/12 RFC 1918
            {192, 0, 0, 0, 24},       // 192.0.0.0/24 IETF protocol
            {192, 0, 2, 0, 24},       // 192.0.2.0/24 TEST-NET-1
            {192, 168, 0, 0, 16},     // 192.168.0.0/16 RFC 1918
            {198, 18, 0, 0, 15},      // 198.18.0.0/15 benchmarking
            {198, 51, 100, 0, 24},    // 198.51.100.0/24 TEST-NET-2
            {203, 0, 113, 0, 24},     // 203.0.113.0/24 TEST-NET-3
            {224, 0, 0, 0, 4},        // 224.0.0.0/4 multicast
            {240, 0, 0, 0, 4}         // 240.0.0.0/4 reserved
    };

    private final DnsResolver dnsResolver;

    public WebhookSsrfGuard() {
        this(InetAddress::getAllByName);
    }

    public WebhookSsrfGuard(DnsResolver dnsResolver) {
        this.dnsResolver = dnsResolver != null ? dnsResolver : InetAddress::getAllByName;
    }

    public ValidatedWebhookUrl validateUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new SsrfBlockedException("Webhook target_url must not be empty");
        }
        String candidate = rawUrl.trim();
        if (candidate.length() > 2048) {
            throw new SsrfBlockedException("Webhook target_url exceeds max length 2048");
        }
        for (int i = 0; i < candidate.length(); i++) {
            char ch = candidate.charAt(i);
            if (ch < 32 || ch == 127) {
                throw new SsrfBlockedException("Control characters are forbidden in webhook target_url");
            }
        }
        if (candidate.indexOf('\\') >= 0 || candidate.indexOf('@') >= 0) {
            throw new SsrfBlockedException("Backslashes and userinfo '@' are forbidden in webhook target_url");
        }

        URI uri;
        try {
            uri = new URI(candidate);
        } catch (URISyntaxException ex) {
            throw new SsrfBlockedException("Malformed webhook target_url");
        }

        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!"https".equals(scheme)) {
            throw new SsrfBlockedException("Webhook target_url must use https://");
        }
        if (uri.getRawUserInfo() != null) {
            throw new SsrfBlockedException("Embedded credentials are forbidden in webhook target_url");
        }
        if (uri.getRawFragment() != null) {
            throw new SsrfBlockedException("URL fragments are forbidden in webhook target_url");
        }

        String rawHost = uri.getHost();
        if (rawHost == null || rawHost.isBlank()) {
            throw new SsrfBlockedException("Missing hostname in webhook target_url");
        }
        String host = rawHost.trim().toLowerCase(Locale.ROOT);
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length() - 1);
        }
        while (host.endsWith(".")) {
            host = host.substring(0, host.length() - 1);
        }
        if (host.isEmpty()) {
            throw new SsrfBlockedException("Missing hostname in webhook target_url");
        }
        if (BLOCKED_HOSTNAMES.contains(host)
                || host.endsWith(".local")
                || host.endsWith(".internal")
                || host.endsWith(".localhost")) {
            throw new SsrfBlockedException("Blocked internal hostname in webhook target_url: " + host);
        }

        String rawPath = uri.getRawPath() != null ? uri.getRawPath() : "";
        for (String seg : rawPath.split("/")) {
            if ("..".equals(seg)) {
                throw new SsrfBlockedException("Path traversal '..' is forbidden in webhook target_url");
            }
        }
        String decodedPath = uri.getPath() != null ? uri.getPath() : "";
        for (String seg : decodedPath.split("/")) {
            if ("..".equals(seg)) {
                throw new SsrfBlockedException("Path traversal '..' is forbidden in webhook target_url");
            }
        }

        int port = uri.getPort() == -1 ? 443 : uri.getPort();
        if (port < 1 || port > 65535) {
            throw new SsrfBlockedException("Out-of-range port in webhook target_url");
        }

        if (isIpLiteral(host)) {
            try {
                InetAddress literal = parseIpLiteralWithoutDns(host);
                assertPublicAddress(literal);
            } catch (IllegalArgumentException ex) {
                throw ex instanceof SsrfBlockedException s ? s : new SsrfBlockedException("Blocked IP literal in webhook target_url");
            }
        }

        String path = rawPath.isEmpty() ? "/" : rawPath;
        String pathAndQuery = uri.getRawQuery() != null && !uri.getRawQuery().isEmpty()
                ? path + "?" + uri.getRawQuery()
                : path;
        String formattedHost = host.indexOf(':') >= 0 ? "[" + host + "]" : host;
        String portSuffix = port == 443 ? "" : ":" + port;
        String canonicalUrl = "https://" + formattedHost + portSuffix + pathAndQuery;
        return new ValidatedWebhookUrl(canonicalUrl, "https", host, port, pathAndQuery);
    }

    public PinnedTarget resolveAndPin(String rawUrl) {
        ValidatedWebhookUrl validated = validateUrl(rawUrl);
        InetAddress[] resolved;
        if (isIpLiteral(validated.hostname())) {
            resolved = new InetAddress[]{parseIpLiteralWithoutDns(validated.hostname())};
        } else {
            try {
                resolved = dnsResolver.resolveAll(validated.hostname());
            } catch (UnknownHostException ex) {
                throw new SsrfBlockedException("DNS resolution failed for webhook host: " + validated.hostname());
            }
        }
        if (resolved == null || resolved.length == 0) {
            throw new SsrfBlockedException("DNS returned zero addresses for webhook host: " + validated.hostname());
        }

        List<InetAddress> v4 = new ArrayList<>();
        List<InetAddress> all = new ArrayList<>();
        for (InetAddress addr : resolved) {
            assertPublicAddress(addr);
            all.add(addr);
            if (addr instanceof Inet4Address) {
                v4.add(addr);
            }
        }
        InetAddress chosen = !v4.isEmpty() ? v4.getFirst() : all.getFirst();
        return new PinnedTarget(validated, chosen);
    }

    public static void assertPublicAddress(InetAddress addr) {
        if (addr == null) {
            throw new SsrfBlockedException("Null IP address rejected");
        }
        byte[] bytes = addr.getAddress();
        if (bytes.length == 4) {
            assertPublicIpv4(bytes);
            return;
        }
        if (bytes.length == 16) {
            assertPublicIpv6(bytes, addr);
            return;
        }
        throw new SsrfBlockedException("Unsupported address length: " + bytes.length);
    }

    private static void assertPublicIpv4(byte[] b) {
        for (int[] cidr : DENY_V4_CIDRS) {
            if (matchesIpv4Cidr(b, cidr[0], cidr[1], cidr[2], cidr[3], cidr[4])) {
                throw new SsrfBlockedException("Blocked non-public IPv4 address: "
                        + (b[0] & 0xFF) + "." + (b[1] & 0xFF) + "." + (b[2] & 0xFF) + "." + (b[3] & 0xFF));
            }
        }
    }

    private static void assertPublicIpv6(byte[] b, InetAddress original) {
        // ::/128 unspecified or ::1/128 loopback
        boolean zeroPrefix15 = true;
        for (int i = 0; i < 15; i++) {
            if (b[i] != 0) {
                zeroPrefix15 = false;
                break;
            }
        }
        if (zeroPrefix15 && (b[15] == 0 || b[15] == 1)) {
            throw new SsrfBlockedException("Blocked unspecified/loopback IPv6 address");
        }
        // ::ffff:0:0/96 IPv4-mapped IPv6
        if (isIpv4Mapped(b)) {
            byte[] v4 = {b[12], b[13], b[14], b[15]};
            assertPublicIpv4(v4);
            throw new SsrfBlockedException("Blocked IPv4-mapped IPv6 address");
        }
        // 64:ff9b::/96 well-known NAT64
        if (matchesPrefixBytes(b, new byte[]{0x00, 0x64, (byte) 0xff, (byte) 0x9b, 0, 0, 0, 0, 0, 0, 0, 0})) {
            byte[] v4 = {b[12], b[13], b[14], b[15]};
            assertPublicIpv4(v4);
            throw new SsrfBlockedException("Blocked NAT64 IPv6 transition address");
        }
        // 64:ff9b:1::/48 local-use NAT64
        if (matchesPrefixBytes(b, new byte[]{0x00, 0x64, (byte) 0xff, (byte) 0x9b, 0x00, 0x01})) {
            byte[] v4 = {b[12], b[13], b[14], b[15]};
            assertPublicIpv4(v4);
            throw new SsrfBlockedException("Blocked local-use NAT64 IPv6 address");
        }
        // 100::/64 discard-only
        if (matchesPrefixBytes(b, new byte[]{0x01, 0x00, 0, 0, 0, 0, 0, 0})) {
            throw new SsrfBlockedException("Blocked discard-only IPv6 address");
        }
        // 2001:db8::/32 documentation
        if (matchesPrefixBytes(b, new byte[]{0x20, 0x01, 0x0d, (byte) 0xb8})) {
            throw new SsrfBlockedException("Blocked documentation IPv6 address");
        }
        // fc00::/7 ULA (includes fd00:ec2::254 AWS IPv6 IMDS)
        if ((b[0] & 0xFE) == 0xFC) {
            throw new SsrfBlockedException("Blocked ULA IPv6 address");
        }
        // fe80::/10 link-local
        if ((b[0] & 0xFF) == 0xFE && (b[1] & 0xC0) == 0x80) {
            throw new SsrfBlockedException("Blocked link-local IPv6 address");
        }
        // ff00::/8 multicast
        if ((b[0] & 0xFF) == 0xFF) {
            throw new SsrfBlockedException("Blocked multicast IPv6 address");
        }
        if (original.isAnyLocalAddress()
                || original.isLoopbackAddress()
                || original.isLinkLocalAddress()
                || original.isSiteLocalAddress()
                || original.isMulticastAddress()) {
            throw new SsrfBlockedException("Blocked non-global IPv6 address");
        }
    }

    private static boolean isIpv4Mapped(byte[] b) {
        for (int i = 0; i < 10; i++) {
            if (b[i] != 0) return false;
        }
        return (b[10] & 0xFF) == 0xFF && (b[11] & 0xFF) == 0xFF;
    }

    private static boolean matchesPrefixBytes(byte[] addr, byte[] prefix) {
        for (int i = 0; i < prefix.length; i++) {
            if (addr[i] != prefix[i]) return false;
        }
        return true;
    }

    private static boolean matchesIpv4Cidr(byte[] addr, int a, int b, int c, int d, int prefixLen) {
        int addrInt = ((addr[0] & 0xFF) << 24)
                | ((addr[1] & 0xFF) << 16)
                | ((addr[2] & 0xFF) << 8)
                | (addr[3] & 0xFF);
        int netInt = ((a & 0xFF) << 24)
                | ((b & 0xFF) << 16)
                | ((c & 0xFF) << 8)
                | (d & 0xFF);
        int mask = prefixLen == 0 ? 0 : (int) (0xFFFFFFFFL << (32 - prefixLen));
        return (addrInt & mask) == (netInt & mask);
    }

    private static boolean isIpLiteral(String host) {
        if (host.indexOf(':') >= 0) {
            return true;
        }
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) {
            return false;
        }
        for (String p : parts) {
            if (p.isEmpty() || p.length() > 3) return false;
            for (int i = 0; i < p.length(); i++) {
                if (!Character.isDigit(p.charAt(i))) return false;
            }
            int v = Integer.parseInt(p);
            if (v > 255) return false;
        }
        return true;
    }

    private static InetAddress parseIpLiteralWithoutDns(String literal) {
        try {
            if (literal.indexOf(':') >= 0) {
                // Reject zone IDs cleanly
                if (literal.indexOf('%') >= 0) {
                    throw new SsrfBlockedException("IPv6 zone IDs are forbidden in webhook target_url");
                }
                InetAddress addr = InetAddress.getByName(literal);
                if (!(addr instanceof Inet6Address) && !(addr instanceof Inet4Address)) {
                    throw new SsrfBlockedException("Invalid IPv6 literal");
                }
                return addr;
            }
            String[] parts = literal.split("\\.");
            byte[] raw = new byte[]{
                    (byte) Integer.parseInt(parts[0]),
                    (byte) Integer.parseInt(parts[1]),
                    (byte) Integer.parseInt(parts[2]),
                    (byte) Integer.parseInt(parts[3])
            };
            return InetAddress.getByAddress(raw);
        } catch (UnknownHostException | NumberFormatException ex) {
            throw new SsrfBlockedException("Invalid IP literal in webhook target_url");
        }
    }
}

