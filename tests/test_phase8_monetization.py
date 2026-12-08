"""Phase 8 tests: Workspace plan catalog & billing status API, branding UI wiring,
and Flux Workpaper / explain-link frontend hooks."""

from pathlib import Path

import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    import app.main as main
    from app.config import settings

    use_test_db(monkeypatch)
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p8.db"))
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


def test_workspace_plan_catalog_and_stripe_readiness(client, monkeypatch):
    from app.config import settings

    r = client.get("/workspace/plan")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["plan"] == "free"
    assert data["stripe_configured"] is False
    ids = [p["id"] for p in data["catalog"]]
    assert ids == ["free", "pro", "team", "partner"]

    monkeypatch.setattr(settings, "stripe_secret_key", "sk_test_123")
    r2 = client.get("/workspace/plan")
    assert r2.json()["stripe_configured"] is True


def test_phase8_frontend_hooks_present():
    html = Path("ui/web/index.html").read_text(encoding="utf-8")
    js = Path("ui/web/app.js").read_text(encoding="utf-8")
    assert 'id="brand-name"' in html
    assert 'id="brand-accent"' in html
    assert "exportExcel(this,true)" in html
    assert "async function requestExplainLink(" in js
