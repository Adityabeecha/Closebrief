import os

import pytest

# Sentry, Postgres, and Redis initialise at import/startup time from settings,
# so a per-test fixture alone is too late to stop a populated .env from leaking
# live credentials into local test runs. Env vars win over .env.
os.environ["SENTRY_DSN"] = ""
os.environ["DATABASE_URL"] = ""
os.environ["DATABASE_URL_DIRECT"] = ""
os.environ["REDIS_URL"] = ""


@pytest.fixture(autouse=True)
def _auth_off_by_default(monkeypatch):
    """Tests are hermetic w.r.t. auth and external services: default them OFF
    so a populated .env never makes TestClient calls 401 or hit live DB/Redis.
    Auth-specific or Postgres tests re-enable them per case via their own fixture."""
    from app.config import settings

    monkeypatch.setattr(settings, "database_url", "", raising=False)
    monkeypatch.setattr(settings, "database_url_direct", "", raising=False)
    monkeypatch.setattr(settings, "redis_url", "", raising=False)
    monkeypatch.setattr(settings, "supabase_url", "", raising=False)
    monkeypatch.setattr(settings, "supabase_jwt_secret", "", raising=False)
    # Same hermeticity for demo mode: a DEMO_MODE=true in .env would grant
    # anonymous reads and seed sample data, breaking auth/dataset tests.
    monkeypatch.setattr(settings, "demo_mode", False, raising=False)
    monkeypatch.setattr(settings, "allow_guest", False, raising=False)
    monkeypatch.setattr(settings, "google_client_id", "", raising=False)
    # A local .env key must not send context-note fixtures to the embeddings API.
    monkeypatch.setattr(settings, "openai_api_key", "")

    from app import main as main_module
    main_module._RATE_BUCKETS.clear()
