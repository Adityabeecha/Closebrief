"""Phase 6 commercial feature tests: /explain magic links, white-label Board Packs,
prior-month commentary carry-forward/diff, and landing page hero upgrade."""

from pathlib import Path

import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    import app.main as main
    from app.config import settings

    use_test_db(monkeypatch)
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p6.db"))
    monkeypatch.setattr(settings, "redis_url", "")
    monkeypatch.setattr(settings, "vector_backend", "faiss")
    monkeypatch.setattr(settings, "embedding_provider", "offline")
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "session_jwt_secret", "phase6-test-signing-secret-32-bytes")

    from app.deps import shared_cache, shared_embedder, shared_vector_store
    shared_cache.cache_clear()
    shared_embedder.cache_clear()
    shared_vector_store.cache_clear()

    main.init_db()
    with TestClient(main.app) as c:
        yield c


def test_explain_magic_link_saves_directly_into_context_library(client):
    from app.datasets import create_dataset
    from app.db import get_connection

    conn = get_connection()
    try:
        ds_id = create_dataset(conn, "Acme Q2")
        mid = int(conn.execute(
            "INSERT INTO metrics (dataset_id, name, unit) VALUES (?, 'Cloud Hosting', 'USD')",
            (ds_id,),
        ).lastrowid)
        conn.execute(
            "INSERT INTO computed_facts (metric_id, period, value, budget_var_pct) VALUES (?, '2026-06', 54000, 22.5)",
            (mid,),
        )
        conn.commit()
    finally:
        conn.close()

    # Create explain link
    res = client.post(
        "/close/explain-link",
        json={"metric": "Cloud Hosting", "period": "2026-06", "question": "Why did AWS jump $10K?"},
    )
    assert res.status_code == 200, res.text
    url = res.json()["url"]
    token = url.split("?t=")[1]

    # Public GET /explain renders the metric, variance, and question without login
    page = client.get(f"/explain?t={token}")
    assert page.status_code == 200
    assert "Cloud Hosting" in page.text
    assert "Why did AWS jump $10K?" in page.text

    # Stakeholder submits explanation -> saved straight into Context Library as ongoing note
    sub = client.post(
        "/explain",
        json={"t": token, "name": "Alex (Eng)", "body": "Annual reserved-instance true-up.", "ongoing": True},
    )
    assert sub.status_code == 200, sub.text
    assert sub.json()["saved"] is True

    notes = client.get("/context").json()
    assert any("Annual reserved-instance true-up." in n["body"] and n["effective_until"] == "ongoing" for n in notes)


def test_white_label_board_pack_branding():
    from app.board_pack import build_board_pack_html
    from app.style import clean_style

    brand = clean_style({
        "brand_name": "Summit CFO Partners",
        "brand_accent": "#1e3a8a",
        "brand_logo_url": "https://cdn.example.com/summit-logo.png",
        "brand_footer": "Summit CFO Partners — Strictly Confidential",
    })
    assert brand["brand_accent"] == "#1e3a8a"
    # Invalid / XSS values are stripped
    bad = clean_style({"brand_accent": "red;alert(1)", "brand_logo_url": "javascript:alert(1)"})
    assert bad["brand_accent"] == ""
    assert bad["brand_logo_url"] == ""

    html = build_board_pack_html(
        [{
            "metric": "Net Revenue", "category": "Revenue", "period": "2026-06",
            "value": 250000.0, "unit": "USD", "direction_good": "up",
            "has_data": True, "is_anomaly": False,
            "narrative": "Net Revenue grew $25K vs plan.", "faithfulness": "passed",
            "deltas": {"mom_pct": 5.0, "budget_var_pct": 11.1, "budget_var_abs": 25000.0},
            "chart_data": {"trend": []},
        }],
        "2026-06",
        meta={"dataset_name": "Client Co", "brand": brand},
    )
    assert "Summit CFO Partners" in html
    assert "https://cdn.example.com/summit-logo.png" in html
    assert "#1e3a8a" in html
    assert "Summit CFO Partners — Strictly Confidential" in html


def test_prior_month_commentary_carry_forward_and_diff(client):
    from app.datasets import create_dataset
    from app.db import get_connection

    conn = get_connection()
    try:
        ds_id = create_dataset(conn, "DiffCo")
        mid = int(conn.execute(
            "INSERT INTO metrics (dataset_id, name, unit) VALUES (?, 'Net Revenue', 'USD')",
            (ds_id,),
        ).lastrowid)
        conn.execute("INSERT INTO computed_facts (metric_id, period, value) VALUES (?, '2026-05', 100000)", (mid,))
        conn.execute("INSERT INTO computed_facts (metric_id, period, value) VALUES (?, '2026-06', 120000)", (mid,))
        conn.execute(
            """INSERT INTO generated_reports (metric_id, period, narrative, sources, confidence, faithfulness, review_status)
               VALUES (?, '2026-05', 'May revenue was $100K from seasonal renewals.', '[]', 'high', 'passed', 'approved')""",
            (mid,),
        )
        conn.execute(
            """INSERT INTO generated_reports (metric_id, period, narrative, sources, confidence, faithfulness, review_status)
               VALUES (?, '2026-06', 'June revenue rose to $120K (+20%).', '[]', 'high', 'passed', 'approved')""",
            (mid,),
        )
        conn.execute(
            """INSERT INTO context_documents (dataset_id, type, title, body, metric_tags, effective_date, effective_until)
               VALUES (?, 'event_note', 'Q2 price increase', '10% list price increase live since Apr.', '["Net Revenue"]', '2026-04', 'ongoing')""",
            (ds_id,),
        )
        conn.commit()
    finally:
        conn.close()

    diff = client.get("/facts/diff?metric=Net Revenue&period=2026-06")
    assert diff.status_code == 200, diff.text
    body = diff.json()
    assert body["prior_period"] == "2026-05"
    assert body["delta_abs"] == 20000.0
    assert body["delta_pct"] == 20.0
    assert "May revenue was $100K" in body["prior_narrative"]
    assert "June revenue rose to $120K" in body["current_narrative"]
    assert len(body["ongoing_notes"]) == 1
    assert body["ongoing_notes"][0]["title"] == "Q2 price increase"


def test_landing_page_has_anti_hallucination_hero():
    html = Path("ui/web/home.html").read_text(encoding="utf-8")
    assert "checks the numbers in each draft" in html
    assert "Try the sample close" in html and 'href="/app?demo=1"' in html
