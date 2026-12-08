"""Per-visitor rate limiting through trusted proxies (no auth/network calls)."""

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(monkeypatch):
    from app import main
    from app.config import settings

    monkeypatch.setattr(main, "_RATE_LIMIT_PER_MINUTE", 1)
    monkeypatch.setattr(settings, "trust_proxy_headers", False, raising=False)
    return TestClient(main.app)


def test_forwarded_visitors_are_keyed_by_the_hop_the_proxy_added(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "trust_proxy_headers", True, raising=False)
    # The proxy appends the address it saw; whatever the visitor wrote before it is ignored.
    assert client.get("/auth/config", headers={"X-Forwarded-For": "spoof-a, 198.51.100.1"}).status_code == 200
    assert client.get("/auth/config", headers={"X-Forwarded-For": "spoof-b, 198.51.100.1"}).status_code == 429
    assert client.get("/auth/config", headers={"X-Forwarded-For": "spoof-a, 198.51.100.2"}).status_code == 200


def test_cloudflare_visitor_header_requires_explicit_opt_in(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "trust_proxy_headers", True, raising=False)
    monkeypatch.setattr(settings, "trust_cloudflare_header", False, raising=False)
    h = {"CF-Connecting-IP": "198.51.100.9"}
    # Without trust_cloudflare_header, CF-Connecting-IP is ignored and XFF last hop is used.
    assert client.get("/auth/config", headers={**h, "X-Forwarded-For": "198.51.100.9, 10.0.0.1"}).status_code == 200
    assert client.get("/auth/config", headers={**h, "X-Forwarded-For": "198.51.100.9, 10.0.0.2"}).status_code == 200

    # With trust_cloudflare_header=True, CF-Connecting-IP wins.
    monkeypatch.setattr(settings, "trust_cloudflare_header", True, raising=False)
    assert client.get("/auth/config", headers={**h, "X-Forwarded-For": "198.51.100.9, 10.0.0.3"}).status_code == 200
    assert client.get("/auth/config", headers={**h, "X-Forwarded-For": "198.51.100.9, 10.0.0.4"}).status_code == 429


def test_untrusted_forwarded_headers_are_ignored(client):
    assert client.get("/auth/config", headers={"X-Forwarded-For": "203.0.113.1"}).status_code == 200
    assert client.get("/auth/config", headers={"X-Forwarded-For": "203.0.113.2"}).status_code == 429


def test_open_paths_ignore_fake_bearer_headers_and_key_by_ip(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "trust_proxy_headers", True, raising=False)
    assert client.get("/auth/config", headers={"Authorization": "Bearer fake-1", "X-Forwarded-For": "203.0.113.10"}).status_code == 200
    # Different fake Bearer token from the same IP must still hit 429 on open/auth paths.
    assert client.get("/auth/config", headers={"Authorization": "Bearer fake-2", "X-Forwarded-For": "203.0.113.10"}).status_code == 429


def test_bearer_tokens_on_api_routes_are_normalized_and_hashed(client, monkeypatch):
    import hashlib

    from app import main
    from app.config import settings

    monkeypatch.setattr(settings, "trust_proxy_headers", True, raising=False)
    assert client.get("/facts?period=2025-01", headers={"Authorization": "Bearer visitor-a"}).status_code == 200
    # Varying scheme case or extra whitespace hits the exact same normalized token bucket.
    assert client.get("/facts?period=2025-01", headers={"Authorization": "bearer   visitor-a  "}).status_code == 429
    assert "token:" + hashlib.sha256(b"visitor-a").hexdigest() in main._RATE_BUCKETS
    assert not any("visitor-a" in key for key in main._RATE_BUCKETS)


def test_empty_forwarded_address_falls_back_to_peer(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "trust_proxy_headers", True, raising=False)
    assert client.get("/auth/config", headers={"X-Forwarded-For": " , "}).status_code == 200
    assert client.get("/auth/config").status_code == 429
