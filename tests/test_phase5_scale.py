"""Phase 5 performance, caching, circuit-breaker, and ops hardening tests."""

from unittest.mock import MagicMock

import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    import app.main as main
    from app.config import settings

    use_test_db(monkeypatch)
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p5.db"))
    monkeypatch.setattr(settings, "redis_url", "")
    monkeypatch.setattr(settings, "vector_backend", "faiss")
    monkeypatch.setattr(settings, "embedding_provider", "offline")
    monkeypatch.setattr(settings, "supabase_url", "")

    from app.deps import shared_cache, shared_embedder, shared_vector_store
    shared_cache.cache_clear()
    shared_embedder.cache_clear()
    shared_vector_store.cache_clear()

    main.init_db()
    with TestClient(main.app) as c:
        yield c


def test_aud037_in_memory_cache_bounded_and_clears_on_bump():
    from app.cache import InMemoryCache

    cache = InMemoryCache()
    cache._MAX_ENTRIES = 5
    for i in range(10):
        cache.set(f"k{i}", {"v": i}, 60)
    assert len(cache._data) <= 5
    cache.bump_namespace()
    assert len(cache._data) == 0


def test_aud037_redis_circuit_breaker_fast_fails_after_error():
    from app.cache import RedisCache

    rc = object.__new__(RedisCache)
    rc._r = MagicMock()
    rc._r.get.side_effect = ConnectionError("redis down")
    rc._ns_value = "0"
    rc._ns_fetched_at = 1e12
    rc._circuit_open_until = 0.0

    # First call trips circuit breaker; second call skips Redis entirely
    assert rc.get("abc") is None
    assert rc._r.get.call_count == 1
    assert rc.get("abc") is None
    assert rc._r.get.call_count == 1  # fast-failed without touching Redis


def test_aud044_notification_configs_mask_webhook_urls(client):
    secret_url = "https://hooks.slack.com/services/T00000000/B00000000/SUPERSECRETTOKEN9999"
    r = client.post(
        "/notifications/configs",
        json={"channel": "slack", "config": {"webhook_url": secret_url}, "enabled": True},
    )
    assert r.status_code == 201, r.text

    listed = client.get("/notifications/configs").json()
    assert listed
    returned_url = listed[0]["config"]["webhook_url"]
    assert "SUPERSECRETTOKEN" not in returned_url
    assert returned_url.startswith("https://hooks.slack.com/")
    assert returned_url.endswith("9999")


def test_aud055_vendor_assets_have_immutable_cache_control(client):
    r = client.get("/vendor/chart.min.js")
    assert r.status_code == 200
    cc = r.headers.get("cache-control", "")
    assert "immutable" in cc and "max-age=" in cc
