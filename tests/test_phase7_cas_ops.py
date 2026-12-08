"""Phase 7 CAS Operations tests: Multi-Client Portfolio Command Center,
Auditor Flux Workpaper Excel sheet, QBO/Xero read-only OAuth status, and Trust Kit."""

import io
import time
from pathlib import Path
from uuid import uuid4

import jwt
import openpyxl
import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient

SECRET = "phase7-test-jwt-secret-at-least-32-bytes"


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
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p7.db"))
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


def test_multi_client_portfolio_command_center(auth_client):
    from app import workspaces
    from app.datasets import create_dataset
    from app.db import get_connection

    cfo_id = str(uuid4())
    hdr = _bearer(cfo_id, "partner@summitcfo.com")
    assert auth_client.get("/me", headers=hdr).status_code == 200

    conn = get_connection()
    try:
        ws2 = workspaces.create_workspace(conn, "Client Beta LLC", cfo_id, "partner@summitcfo.com")
        ds2 = create_dataset(conn, "Beta FY26", workspace_id=ws2)
        mid = int(conn.execute(
            "INSERT INTO metrics (dataset_id, name, unit) VALUES (?, 'Revenue', 'USD')",
            (ds2,),
        ).lastrowid)
        conn.execute(
            "INSERT INTO computed_facts (metric_id, period, value, budget_var_abs, budget_var_pct) VALUES (?, '2026-06', 125000, 25000, 25.0)",
            (mid,),
        )
        conn.execute(
            """INSERT INTO generated_reports (metric_id, period, narrative, sources, confidence, faithfulness, review_status)
               VALUES (?, '2026-06', 'Revenue beat plan by $25K.', '[]', 'high', 'passed', 'approved')""",
            (mid,),
        )
        conn.commit()
    finally:
        conn.close()

    res = auth_client.get("/workspaces/portfolio", headers=hdr)
    assert res.status_code == 200, res.text
    items = res.json()
    assert len(items) == 2
    beta = next(x for x in items if x["workspace_name"] == "Client Beta LLC")
    assert beta["latest_period"] == "2026-06"
    assert beta["total_kpis"] == 1
    assert beta["approved"] == 1
    assert beta["status"] == "ready"

    # Excel export with include_flux=true includes Auditor Flux Workpaper sheet
    ws2_hdr = {**hdr, "X-Workspace-Id": str(ws2)}
    xlsx = auth_client.get("/close/export.xlsx?period=2026-06&include_flux=true", headers=ws2_hdr)
    assert xlsx.status_code == 200, xlsx.text
    wb = openpyxl.load_workbook(io.BytesIO(xlsx.content))
    assert "Flux workpaper" in wb.sheetnames
    ws_flux = wb["Flux workpaper"]
    assert ws_flux["A2"].value == "Revenue"
    assert ws_flux["G2"].value == "Yes"  # 25% >= 10% materiality threshold


def test_erp_oauth_read_only_status_and_trust_kit(auth_client, monkeypatch):
    from app.config import settings

    hdr = _bearer(str(uuid4()), "partner@summitcfo.com")
    assert auth_client.get("/me", headers=hdr).status_code == 200

    res = auth_client.get("/connectors/erp/status", headers=hdr)
    assert res.status_code == 200, res.text
    provs = {p["provider"]: p for p in res.json()}
    assert provs["quickbooks"]["access_mode"] == "read_only"
    assert provs["xero"]["access_mode"] == "read_only"
    assert provs["quickbooks"]["configured"] is False

    monkeypatch.setattr(settings, "qbo_client_id", "test-qbo-id")
    res2 = auth_client.get("/connectors/erp/status", headers=hdr)
    qbo = next(p for p in res2.json() if p["provider"] == "quickbooks")
    assert qbo["configured"] is True
    assert "appcenter.intuit.com/connect/oauth2" in qbo["authorize_url"]

    sec_html = Path("ui/web/security.html").read_text(encoding="utf-8")
    assert "Zero GL write-back" in sec_html
    assert "Zero-Data-Retention" in sec_html
