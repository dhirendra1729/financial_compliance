"""OWASP SSRF Case-2 validator and IP-pinning HTTPX transport for custom BYOK base_url endpoints."""

from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx


class SsrfBlockedError(ValueError):
    """Raised when an external LLM base_url violates SSRF, scheme, or IP-pinning invariants."""


_BLOCKED_HOSTNAMES = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "metadata.google.internal",
        "metadata.goog",
        "metadata",
        "host.docker.internal",
    }
)

_DENY_NETWORKS_V4 = (
    ipaddress.IPv4Network("0.0.0.0/8"),
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("100.64.0.0/10"),  # CGNAT
    ipaddress.IPv4Network("127.0.0.0/8"),
    ipaddress.IPv4Network("169.254.0.0/16"),  # Link-local / Cloud IMDS
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.0.0.0/24"),
    ipaddress.IPv4Network("192.0.2.0/24"),
    ipaddress.IPv4Network("192.168.0.0/16"),
    ipaddress.IPv4Network("198.18.0.0/15"),
    ipaddress.IPv4Network("198.51.100.0/24"),
    ipaddress.IPv4Network("203.0.113.0/24"),
    ipaddress.IPv4Network("224.0.0.0/4"),   # Multicast
    ipaddress.IPv4Network("240.0.0.0/4"),
)

_DENY_NETWORKS_V6 = (
    ipaddress.IPv6Network("::/128"),
    ipaddress.IPv6Network("::1/128"),
    ipaddress.IPv6Network("::ffff:0:0/96"),  # IPv4-mapped IPv6
    ipaddress.IPv6Network("64:ff9b::/96"),    # NAT64
    ipaddress.IPv6Network("64:ff9b:1::/48"),  # Local-use NAT64
    ipaddress.IPv6Network("100::/64"),
    ipaddress.IPv6Network("2001:db8::/32"),
    ipaddress.IPv6Network("fc00::/7"),       # ULA (includes fd00:ec2::254)
    ipaddress.IPv6Network("fe80::/10"),      # Link-local
    ipaddress.IPv6Network("ff00::/8"),       # Multicast
)

_NAT64_WELL_KNOWN = ipaddress.IPv6Network("64:ff9b::/96")
_NAT64_LOCAL = ipaddress.IPv6Network("64:ff9b:1::/48")


@dataclass(frozen=True)
class ValidatedBaseUrl:
    canonical_url: str
    scheme: str
    hostname: str
    port: int
    path_prefix: str


def _unwrap_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> ipaddress.IPv4Address:
    """Validate and unwrap IPv4-mapped or NAT64 transition addresses when IPv6."""
    if isinstance(ip_obj, ipaddress.IPv4Address):
        return ip_obj
    if ip_obj.ipv4_mapped is not None:
        return ip_obj.ipv4_mapped
    if ip_obj in _NAT64_WELL_KNOWN or ip_obj in _NAT64_LOCAL:
        packed_tail = int(ip_obj) & 0xFFFFFFFF
        return ipaddress.IPv4Address(packed_tail)
    return None  # type: ignore[return-value]


def assert_public_ip(raw_ip: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    """Reject non-global, loopback, private, IMDS, multicast, and transition-tunnel IPs."""
    cleaned = raw_ip.split("%", 1)[0].strip()
    try:
        ip_obj = ipaddress.ip_address(cleaned)
    except ValueError as exc:
        raise SsrfBlockedError(f"Invalid destination IP literal: {raw_ip!r}") from exc

    if isinstance(ip_obj, ipaddress.IPv6Address):
        for net6 in _DENY_NETWORKS_V6:
            if ip_obj in net6:
                unwrapped = _unwrap_ip(ip_obj)
                if unwrapped is not None:
                    # Also explicitly inspect unwrapped IPv4 destination for clear diagnostics
                    assert_public_ip(str(unwrapped))
                raise SsrfBlockedError(f"Blocked non-public IPv6 address: {cleaned}")
        if not ip_obj.is_global or ip_obj.is_multicast:
            raise SsrfBlockedError(f"Blocked non-global IPv6 address: {cleaned}")
        return ip_obj

    for net4 in _DENY_NETWORKS_V4:
        if ip_obj in net4:
            raise SsrfBlockedError(f"Blocked non-public IPv4 address: {cleaned}")
    if not ip_obj.is_global or ip_obj.is_multicast:
        raise SsrfBlockedError(f"Blocked non-global IPv4 address: {cleaned}")
    return ip_obj


def validate_external_base_url(raw_url: str) -> ValidatedBaseUrl:
    """Validate user-supplied external BYOK base_url against OWASP SSRF Case-2 rules."""
    if not raw_url or not isinstance(raw_url, str):
        raise SsrfBlockedError("External BYOK base_url must not be empty")
    candidate = raw_url.strip()
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in candidate):
        raise SsrfBlockedError("Control characters are forbidden in base_url")
    if "\\" in candidate or "@" in candidate:
        raise SsrfBlockedError("Backslashes and userinfo '@' are forbidden in base_url")

    parts = urlsplit(candidate)
    if parts.scheme.lower() != "https":
        raise SsrfBlockedError("External BYOK base_url must use https://")
    if parts.query or parts.fragment:
        raise SsrfBlockedError("Query parameters and fragments are forbidden in base_url")
    if parts.username is not None or parts.password is not None:
        raise SsrfBlockedError("Embedded credentials are forbidden in base_url")

    host = (parts.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise SsrfBlockedError("Missing hostname in base_url")
    if host in _BLOCKED_HOSTNAMES or host.endswith((".local", ".internal", ".localhost")):
        raise SsrfBlockedError(f"Blocked internal hostname in base_url: {host}")

    # Check path traversal sequences
    raw_path = parts.path or ""
    if ".." in raw_path.split("/"):
        raise SsrfBlockedError("Path traversal '..' is forbidden in base_url")

    try:
        port = parts.port or 443
    except ValueError as exc:
        raise SsrfBlockedError("Invalid port in base_url") from exc
    if not (1 <= port <= 65535):
        raise SsrfBlockedError("Out-of-range port in base_url")

    # If hostname is an IP literal, validate immediately
    is_ip_literal = False
    try:
        ipaddress.ip_address(host)
        is_ip_literal = True
    except ValueError:
        pass
    if is_ip_literal:
        assert_public_ip(host)

    path_prefix = raw_path.rstrip("/")
    canonical_host = f"[{host}]" if ":" in host else host
    port_suffix = "" if port == 443 else f":{port}"
    canonical = f"https://{canonical_host}{port_suffix}{path_prefix}"
    return ValidatedBaseUrl(
        canonical_url=canonical,
        scheme="https",
        hostname=host,
        port=port,
        path_prefix=path_prefix,
    )


def resolve_and_pin_ip(hostname: str, port: int) -> str:
    """Resolve DNS once and fail closed unless all resolved A/AAAA records are public."""
    try:
        infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise SsrfBlockedError(f"DNS resolution failed for {hostname!r}: {exc}") from exc

    if not infos:
        raise SsrfBlockedError(f"DNS resolution returned zero addresses for {hostname!r}")

    validated_v4: list[str] = []
    validated_ips: list[str] = []
    for info in infos:
        ip_str = info[4][0]
        assert_public_ip(ip_str)
        validated_ips.append(ip_str)
        if info[0] == socket.AF_INET:
            validated_v4.append(ip_str)

    # Prefer IPv4 in Docker bridge networks where external IPv6 routing is disabled.
    return validated_v4[0] if validated_v4 else validated_ips[0]


class SsrfSafeTransport(httpx.HTTPTransport):
    """HTTPX sync transport enforcing single-resolution IP pinning + SNI/Host preservation against DNS rebinding."""

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        # Strip fragment/query check and validate origin on every hop
        url_str = str(request.url)
        parts = urlsplit(url_str)
        if parts.scheme.lower() != "https":
            raise SsrfBlockedError("Only https:// outbound calls are allowed in BYOK mode")
        if "\\" in url_str or parts.username is not None or parts.password is not None:
            raise SsrfBlockedError("Malformed URL rejected at transport boundary")

        original_host = (parts.hostname or "").strip().lower().rstrip(".")
        port = parts.port or 443
        if original_host in _BLOCKED_HOSTNAMES or original_host.endswith(
            (".local", ".internal", ".localhost")
        ):
            raise SsrfBlockedError(f"Blocked internal hostname: {original_host}")

        pinned_ip = resolve_and_pin_ip(original_host, port)
        pinned_host = f"[{pinned_ip}]" if ":" in pinned_ip else pinned_ip

        # Pin network destination to validated IP while keeping HTTP Host & TLS SNI on original_host
        pinned_url = request.url.copy_with(host=pinned_host, port=port)
        headers = request.headers.copy()
        host_header = original_host if port == 443 else f"{original_host}:{port}"
        headers["Host"] = host_header

        extensions = dict(request.extensions or {})
        extensions["sni_hostname"] = original_host

        pinned_request = httpx.Request(
            method=request.method,
            url=pinned_url,
            headers=headers,
            content=request.content,
            extensions=extensions,
        )
        return super().handle_request(pinned_request)

