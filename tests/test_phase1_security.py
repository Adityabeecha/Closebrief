"""Phase 1 security, multi-tenancy, and live-hotfix regression tests."""

import time
from pathlib import Path
from unittest.mock import MagicMock
from uuid import uuid4

import jwt
import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient

SECRET = "phase1-test-jwt-secret-at-least-32-bytes"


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
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p1.db"))
    monkeypatch.setattr(settings, "redis_url", "")
    monkeypatch.setattr(settings, "vector_backend", "faiss")
    monkeypatch.setattr(settings, "embedding_provider", "offline")
    monkeypatch.setattr(settings, "auth_enabled", True)
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    monkeypatch.setattr(settings, "demo_mode", True)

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


def test_aud001_aud040_demo_and_unauth_blocked_from_audit_connectors_export(auth_client):
    # Unauthenticated requests must 401
    for path in ("/audit", "/connectors", "/workspace/export"):
        assert auth_client.get(path).status_code == 401, path
    # Demo viewer requests must 403 (never leak workspace_id IS NULL rows)
    demo_hdr = {"X-Closebrief-Demo": "1"}
    for path in ("/audit", "/connectors", "/workspace/export"):
        assert auth_client.get(path, headers=demo_hdr).status_code == 403, path


def test_aud002_supabase_url_validator_rejects_paths():
    from pydantic import ValidationError

    from app.config import Settings

    with pytest.raises(ValidationError, match="base project origin"):
        Settings(supabase_url="https://abc.supabase.co/rest/v1/")
    with pytest.raises(ValidationError, match="base project origin"):
        Settings(supabase_url="https://abc.supabase.co/auth/v1")
    ok = Settings(supabase_url="https://abc.supabase.co/")
    assert ok.supabase_url == "https://abc.supabase.co"


def test_aud003_budget_label_rejects_html_xss(auth_client):
    from app.datasets import create_dataset
    from app.db import get_connection

    hdr = _bearer(str(uuid4()), "u1@co.com")
    # Trigger personal workspace creation
    assert auth_client.get("/me", headers=hdr).status_code == 200
    ws_id = auth_client.get("/workspaces", headers=hdr).json()["active_id"]
    conn = get_connection()
    try:
        ds_id = create_dataset(conn, "FY26", workspace_id=ws_id)
    finally:
        conn.close()

    bad = auth_client.patch(
        f"/datasets/{ds_id}",
        json={"budget_label": "<img src=x onerror=alert(1)>"},
        headers=hdr,
    )
    assert bad.status_code == 422

    good = auth_client.patch(
        f"/datasets/{ds_id}",
        json={"budget_label": "Prior Year (FY25)"},
        headers=hdr,
    )
    assert good.status_code == 200


def test_aud004_aud025_ws_role_enforced_across_workspaces(auth_client):
    from app import workspaces
    from app.db import get_connection

    owner_id, member_id = str(uuid4()), str(uuid4())
    owner_hdr = _bearer(owner_id, "owner@co.com")
    member_hdr = _bearer(member_id, "member@co.com")
    # Bootstrap both users (owner is admin, member defaults to global analyst)
    assert auth_client.get("/me", headers=owner_hdr).status_code == 200
    assert auth_client.get("/me", headers=member_hdr).status_code == 200

    # Create Workspace B owned by owner_id, invite member_id as read-only executive
    conn = get_connection()
    try:
        ws_b = workspaces.create_workspace(conn, "Shared Corp", owner_id, "owner@co.com")
        workspaces.add_member(conn, ws_b, member_id, "member@co.com", "executive")
    finally:
        conn.close()

    ws_b_hdr = {**member_hdr, "X-Workspace-Id": str(ws_b)}
    assert auth_client.get("/me", headers=ws_b_hdr).json()["workspace_role"] == "executive"
    # Executive in Workspace B is blocked from writes, generate-insight, and admin settings
    assert auth_client.post(
        "/generate-insight",
        json={"metric": "Revenue", "period": "2026-01"},
        headers=ws_b_hdr,
    ).status_code == 403
    assert auth_client.put(
        "/workspace/privacy",
        json={"hidden_terms": ["Acme"]},
        headers=ws_b_hdr,
    ).status_code == 403
    assert auth_client.request(
        "DELETE",
        "/workspace/data",
        json={"confirm": "DELETE"},
        headers=ws_b_hdr,
    ).status_code == 403

    # Meanwhile in member-2's own personal workspace (ws_role=admin), privacy update succeeds
    assert auth_client.put(
        "/workspace/privacy",
        json={"hidden_terms": ["Acme"]},
        headers=member_hdr,
    ).status_code == 200


def test_aud005_aud016_pg_rls_transaction_local_and_borrowed_conn(monkeypatch):
    from app import datasets, db
    from app.config import settings

    monkeypatch.setattr(settings, "rls_enabled", True)
    raw = MagicMock()
    token = datasets._workspace_scope.set(42)
    try:
        pg_conn = db.PostgresConnection(raw, pool=None)
        pg_conn._set_rls_scope()
        # Must use is_local=true and NEVER commit() just to set the GUC
        raw.execute.assert_called_once_with("SELECT set_config('app.workspace_id', %s, true)", ("42",))
        raw.commit.assert_not_called()

        # After commit(), next execute re-applies transaction-local set_config
        pg_conn.commit()
        raw.execute.reset_mock()
        pg_conn.execute("SELECT 1")
        assert raw.execute.call_args_list[0].args == (
            "SELECT set_config('app.workspace_id', %s, true)", ("42",)
        )

        # Borrowed connection delegates without closing the owner
        borrowed = db._BorrowedConnection(pg_conn)
        borrowed.close()
        raw.close.assert_not_called()
    finally:
        datasets._workspace_scope.reset(token)


def test_aud007_ssrf_blocks_cgnat_ports_and_column_leak(monkeypatch):
    from app.notifications.channels import NotificationError, validate_public_url

    # CGNAT 100.64.0.0/10 & Alibaba metadata 100.100.100.200
    for url in (
        "http://100.64.0.1/internal",
        "http://100.100.100.200/latest/meta-data",
        "https://example.com:8443/data.csv",
        "http://[::ffff:127.0.0.1]/secret",
    ):
        with pytest.raises(NotificationError):
            validate_public_url(url)


def test_aud013_grounding_cannot_read_other_workspace_context(auth_client):
    from app.datasets import create_dataset
    from app.db import get_connection

    hdr_a = _bearer(str(uuid4()), "a@co.com")
    hdr_b = _bearer(str(uuid4()), "b@co.com")
    assert auth_client.get("/me", headers=hdr_a).status_code == 200
    assert auth_client.get("/me", headers=hdr_b).status_code == 200
    ws_a = auth_client.get("/workspaces", headers=hdr_a).json()["active_id"]
    ws_b = auth_client.get("/workspaces", headers=hdr_b).json()["active_id"]

    conn = get_connection()
    try:
        # Secret context note in Workspace B
        cur_ctx = conn.execute(
            "INSERT INTO context_documents (workspace_id, type, title, body) VALUES (?, 'note', 'Secret B', 'CONFIDENTIAL_SALARY_999')",
            (ws_b,),
        )
        secret_ctx_id = int(cur_ctx.lastrowid)
        # Dataset + metric + fact + report in Workspace A citing secret_ctx_id
        ds_a = create_dataset(conn, "DS-A", workspace_id=ws_a)
        cur_m = conn.execute(
            "INSERT INTO metrics (dataset_id, name, unit) VALUES (?, 'Revenue', 'USD')",
            (ds_a,),
        )
        m_id = int(cur_m.lastrowid)
        conn.execute(
            "INSERT INTO computed_facts (metric_id, period, value) VALUES (?, '2026-01', 100.0)",
            (m_id,),
        )
        cur_r = conn.execute(
            """INSERT INTO generated_reports (metric_id, period, narrative, sources, confidence, faithfulness)
               VALUES (?, '2026-01', 'Revenue was $100 due to CONFIDENTIAL_SALARY_999.', ?, 'high', 'passed')""",
            (m_id, f'[{{"id": "ctx_{secret_ctx_id:03d}", "type": "note", "title": "Secret B"}}]'),
        )
        report_id = int(cur_r.lastrowid)
        conn.commit()
    finally:
        conn.close()

    resp = auth_client.get(f"/reports/{report_id}/grounding", headers=hdr_a)
    assert resp.status_code == 200
    # Body from Workspace B must NOT be fetched or matched
    assert "CONFIDENTIAL_SALARY_999" not in str(resp.json().get("sources", ""))


def test_aud037_dockerignore_includes_marketing_sample():
    text = Path(".dockerignore").read_text(encoding="utf-8")
    assert "!data/sample_marketing.csv" in text
