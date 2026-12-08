"""Phase 4 product differentiation tests: workspace invites, Board Pack Executive Summary,
Derived KPI CRUD, and GL reclassification detector."""

import time
from uuid import uuid4

import jwt
import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient

SECRET = "phase4-test-jwt-secret-at-least-32-bytes"


def _bearer(sub: str, email: str) -> dict[str, str]:
    tok = jwt.encode(
        {"sub": sub, "email": email, "aud": "authenticated", "exp": int(time.time()) + 3600},
        SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {tok}"}


@pytest.fixture
def auth_client(tmp_path, monkeypatch):
    import app.main as main
    from app import auth, workspaces
    from app.config import settings

    use_test_db(monkeypatch)
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p4.db"))
    monkeypatch.setattr(settings, "redis_url", "")
    monkeypatch.setattr(settings, "vector_backend", "faiss")
    monkeypatch.setattr(settings, "embedding_provider", "offline")
    monkeypatch.setattr(settings, "auth_enabled", True)
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)

    auth.invalidate_role_cache()
    workspaces.invalidate_membership_cache()
    from app.deps import shared_cache, shared_embedder, shared_vector_store
    shared_cache.cache_clear()
    shared_embedder.cache_clear()
    shared_vector_store.cache_clear()

    main.init_db()
    with TestClient(main.app) as c:
        yield c
    auth.invalidate_role_cache()
    workspaces.invalidate_membership_cache()


def test_workspace_invites_full_lifecycle_and_member_removal(auth_client):
    owner_id, invitee_id = str(uuid4()), str(uuid4())
    owner_hdr = _bearer(owner_id, "owner@co.com")
    invitee_hdr = _bearer(invitee_id, "cfo@co.com")

    assert auth_client.get("/me", headers=owner_hdr).status_code == 200
    assert auth_client.get("/me", headers=invitee_hdr).status_code == 200
    ws_id = auth_client.get("/workspaces", headers=owner_hdr).json()["active_id"]

    # Owner creates an executive invite for cfo@co.com
    inv = auth_client.post(
        "/workspaces/invites",
        json={"role": "executive", "email": "cfo@co.com"},
        headers=owner_hdr,
    )
    assert inv.status_code == 201, inv.text
    token = inv.json()["token"]
    assert "#invite=" in inv.json()["invite_url"]

    # Pending invite appears in list
    pending = auth_client.get("/workspaces/invites", headers=owner_hdr).json()
    assert any(p["token"] == token for p in pending)

    # Wrong user cannot accept an email-bound invite
    other_hdr = _bearer(str(uuid4()), "stranger@co.com")
    assert auth_client.get("/me", headers=other_hdr).status_code == 200
    assert auth_client.post("/workspaces/invites/accept", json={"token": token}, headers=other_hdr).status_code == 403

    # Intended invitee accepts and gains executive access to owner's workspace
    acc = auth_client.post("/workspaces/invites/accept", json={"token": token}, headers=invitee_hdr)
    assert acc.status_code == 200, acc.text
    assert acc.json() == {"workspace_id": ws_id, "role": "executive"}

    # Token cannot be reused
    assert auth_client.post("/workspaces/invites/accept", json={"token": token}, headers=invitee_hdr).status_code == 404

    # Owner cannot remove themselves as the last admin, but can remove invitee
    assert auth_client.delete(f"/workspaces/{ws_id}/members/{owner_id}", headers=owner_hdr).status_code == 409
    assert auth_client.delete(f"/workspaces/{ws_id}/members/{invitee_id}", headers=owner_hdr).status_code == 204


def test_board_pack_renders_executive_summary():
    from app.board_pack import build_board_pack_html

    html = build_board_pack_html(
        [{
            "metric": "Net Revenue", "category": "Revenue", "period": "2026-01",
            "value": 500000.0, "unit": "USD", "direction_good": "up",
            "has_data": True, "is_anomaly": False,
            "narrative": "Net Revenue grew $50K ahead of plan. Enterprise renewals led growth.",
            "faithfulness": "passed",
            "deltas": {"mom_pct": 10.0, "budget_var_pct": 11.1, "budget_var_abs": 50000.0},
            "chart_data": {"trend": []},
        }],
        "2026-01",
    )
    assert "Executive summary — top movers" in html
    assert "Net Revenue grew $50K ahead of plan." in html


def test_derived_kpi_crud_and_gl_reclass_detector(auth_client):
    from app.datasets import create_dataset
    from app.db import get_connection

    hdr = _bearer(str(uuid4()), "lead@co.com")
    assert auth_client.get("/me", headers=hdr).status_code == 200
    ws_id = auth_client.get("/workspaces", headers=hdr).json()["active_id"]

    conn = get_connection()
    try:
        ds_id = create_dataset(conn, "GLFY26", workspace_id=ws_id)
        for name, unit, vals in (
            ("Revenue", "USD", [("2026-01", 100000), ("2026-02", 120000)]),
            ("COGS", "USD", [("2026-01", 30000), ("2026-02", 36000)]),
            ("6120 Cloud Legacy", "USD", [("2026-01", 45000), ("2026-02", 0)]),
            ("5210 Cloud Infra", "USD", [("2026-01", 0), ("2026-02", 44200)]),
        ):
            mid = int(conn.execute(
                "INSERT INTO metrics (dataset_id, name, unit) VALUES (?, ?, ?)",
                (ds_id, name, unit),
            ).lastrowid)
            for p, v in vals:
                conn.execute(
                    "INSERT INTO metric_values (metric_id, period, value) VALUES (?, ?, ?)",
                    (mid, p, v),
                )
        conn.commit()
        from app.compute.kpis import compute_and_store
        compute_and_store(conn, ds_id)
    finally:
        conn.close()

    # Derived KPI CRUD
    created = auth_client.post(
        "/kpis/derived",
        json={"name": "Gross Profit", "formula": "[Revenue] - [COGS]", "unit": "USD"},
        headers=hdr,
    )
    assert created.status_code == 201, created.text
    did = created.json()["id"]

    listed = auth_client.get("/kpis/derived", headers=hdr).json()
    assert any(d["id"] == did and d["name"] == "Gross Profit" for d in listed)

    updated = auth_client.put(
        f"/kpis/derived/{did}",
        json={"formula": "([Revenue] - [COGS]) / [Revenue] * 100", "unit": "%"},
        headers=hdr,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["unit"] == "%"

    assert auth_client.delete(f"/kpis/derived/{did}", headers=hdr).status_code == 204
    assert auth_client.get("/kpis/derived", headers=hdr).json() == []

    # GL Reclassification detector catches 6120 Cloud Legacy -> 5210 Cloud Infra
    reclasses = auth_client.get("/insights/reclassifications?period=2026-02", headers=hdr).json()
    assert len(reclasses) == 1
    assert reclasses[0]["ended_metric"] == "6120 Cloud Legacy"
    assert reclasses[0]["started_metric"] == "5210 Cloud Infra"
