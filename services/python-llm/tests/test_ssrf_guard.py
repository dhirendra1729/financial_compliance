from __future__ import annotations

import socket

import httpx
import pytest

from app.gateway.ssrf_guard import (
    SsrfBlockedError,
    SsrfSafeTransport,
    assert_public_ip,
    resolve_and_pin_ip,
    validate_external_base_url,
)


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://api.openai.com/v1",
        "file:///etc/passwd",
        "https://127.0.0.1/v1",
        "https://localhost:8443/v1",
        "https://host.docker.internal/v1",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/v1",
        "https://172.16.0.1/v1",
        "https://192.168.1.1/v1",
        "https://[::1]/v1",
        "https://[::ffff:127.0.0.1]/v1",
        "https://[64:ff9b::a9fe:a9fe]/v1",
        "https://[fd00:ec2::254]/v1",
        "https://metadata.google.internal/v1",
        "https://user:pass@api.openai.com/v1",
        "https://api.openai.com\\@evil.com/v1",
        "https://api.openai.com/v1?key=leak",
        "https://api.openai.com/v1#frag",
        "https://api.openai.com/v1/../../secret",
    ],
)
def test_validate_external_base_url_blocks_ssrf_vectors(bad_url: str) -> None:
    with pytest.raises(SsrfBlockedError):
        validate_external_base_url(bad_url)


def test_validate_external_base_url_accepts_canonical_providers() -> None:
    v = validate_external_base_url("https://api.openai.com/v1/")
    assert v.canonical_url == "https://api.openai.com/v1"
    assert v.hostname == "api.openai.com"
    assert v.port == 443


def test_assert_public_ip_rejects_nat64_and_rfc1918_and_accepts_public() -> None:
    with pytest.raises(SsrfBlockedError):
        assert_public_ip("64:ff9b::a9fe:a9fe")
    with pytest.raises(SsrfBlockedError):
        assert_public_ip("::ffff:10.0.0.1")
    ip_obj = assert_public_ip("93.184.216.34")
    assert str(ip_obj) == "93.184.216.34"


def test_resolve_and_pin_ip_rejects_dns_rebinding_to_private_ip(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_getaddrinfo(host, port, type=0):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", port))]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    with pytest.raises(SsrfBlockedError):
        resolve_and_pin_ip("attacker-rebind.example", 443)


def test_ssrf_safe_transport_pins_resolved_ip_and_preserves_sni(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}

    def fake_resolve(hostname: str, port: int) -> str:
        return "93.184.216.34"

    def fake_super_handle(self, request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["host_header"] = request.headers.get("Host")
        captured["sni"] = request.extensions.get("sni_hostname")
        return httpx.Response(200, json={"ok": True}, request=request)

    monkeypatch.setattr("app.gateway.ssrf_guard.resolve_and_pin_ip", fake_resolve)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", fake_super_handle)

    with httpx.Client(transport=SsrfSafeTransport(), follow_redirects=False) as client:
        resp = client.get("https://api.openai.com/v1/models")
    assert resp.status_code == 200
    assert captured["url"] == "https://93.184.216.34/v1/models"
    assert captured["host_header"] == "api.openai.com"
    assert captured["sni"] == "api.openai.com"

