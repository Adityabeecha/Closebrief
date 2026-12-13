"""Phase 2 financial integrity, close governance, and AI trust regression tests."""

import pandas as pd
import pytest
from dbharness import use_test_db
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    import app.main as main
    from app.config import settings

    use_test_db(monkeypatch)
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "p2.db"))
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


def test_aud008_aud024_analyst_edit_propagates_to_digest_board_pack_and_recovers_faithfulness(client):
    from app.datasets import create_dataset
    from app.db import get_connection

    conn = get_connection()
    try:
        ds_id = create_dataset(conn, "FY26")
        cur_m = conn.execute(
            "INSERT INTO metrics (dataset_id, name, unit) VALUES (?, 'Revenue', 'USD')",
            (ds_id,),
        )
        m_id = int(cur_m.lastrowid)
        conn.execute(
            "INSERT INTO metric_values (metric_id, period, value, budget) VALUES (?, '2026-01', 120000, 100000)",
            (m_id,),
        )
        conn.execute(
            """INSERT INTO computed_facts (metric_id, period, value, budget_var_abs, budget_var_pct)
               VALUES (?, '2026-01', 120000, 20000, 20.0)""",
            (m_id,),
        )
        cur_ctx = conn.execute(
            """INSERT INTO context_documents (dataset_id, type, title, body)
               VALUES (?, 'event_note', 'Enterprise deal', 'Enterprise deal added $20K in Jan.')""",
            (ds_id,),
        )
        ctx_id = int(cur_ctx.lastrowid)
        # Start with a FAILED draft citing wrong number ($999K)
        cur_r = conn.execute(
            """INSERT INTO generated_reports (metric_id, period, narrative, sources, confidence, faithfulness)
               VALUES (?, '2026-01', 'Revenue was $999K.', ?, 'high', 'failed')""",
            (m_id, f'[{{"id": "ctx_{ctx_id:03d}", "type": "note", "title": "Enterprise deal"}}]'),
        )
        rid = int(cur_r.lastrowid)
        conn.commit()
    finally:
        conn.close()

    # Analyst edits draft to fix the number using computed fact + cited ctx_### note
    edited = "Revenue reached $120K, $20K ahead of plan (+20%) due to the Enterprise deal."
    r = client.post("/feedback", json={"report_id": rid, "action": "edited", "edited_text": edited})
    assert r.status_code == 201, r.text
    assert r.json()["unverified"] == []

    # Faithfulness must recover to 'passed' AND generated_reports.narrative must be updated
    conn = get_connection()
    try:
        row = conn.execute("SELECT narrative, faithfulness FROM generated_reports WHERE id = ?", (rid,)).fetchone()
        assert row["narrative"] == edited
        assert row["faithfulness"] == "passed"
    finally:
        conn.close()

    # Approve and verify BOTH Digest and Board Pack ship the edited text (not original '$999K')
    assert client.post(f"/reports/{rid}/review", json={"status": "approved"}).status_code == 200
    digest = client.get("/digest?period=2026-01").json()
    assert digest["ready"] is True
    combined_digest = f"{digest['items'][0]['headline']} {digest['items'][0]['detail']}"
    assert edited in combined_digest
    assert "$999K" not in combined_digest

    bp = client.get("/board-pack?period=2026-01")
    assert bp.status_code == 200
    assert "Enterprise deal" in bp.text
    assert "$999K" not in bp.text


def test_aud009_gl_debit_credit_postings_not_dropped_as_duplicates():
    from app.ingestion.mapping import MappingSpec, normalize

    df = pd.DataFrame([
        {"acct": "4000", "period": "2026-01", "debit": 0, "credit": 1000},
        {"acct": "4000", "period": "2026-01", "debit": 0, "credit": 2500},
        {"acct": "4000", "period": "2026-01", "debit": 0, "credit": 2500},
    ])
    spec = MappingSpec(
        layout="long",
        id_col="acct",
        period_col="period",
        debit_col="debit",
        credit_col="credit",
        account_map={"4000": "Revenue"},
    )
    out = normalize(df, spec)
    assert out.attrs["import_report"]["duplicates_dropped"]["count"] == 0
    assert out["value"].sum() == pytest.approx(6000.0)


def test_aud010_pvm_multi_sku_computes_real_mix():
    from app.compute.pvm import PVMItem, decompose

    items = [
        PVMItem(actual_qty=50, budget_qty=100, actual_price=5, budget_price=5),
        PVMItem(actual_qty=150, budget_qty=100, actual_price=20, budget_price=20),
    ]
    bridge = decompose(items)
    assert bridge is not None
    assert bridge.reconciles
    assert bridge.volume == pytest.approx(0.0, abs=0.01)
    assert bridge.price == pytest.approx(0.0, abs=0.01)
    assert bridge.mix == pytest.approx(750.0, abs=0.01)
    assert bridge.total == pytest.approx(750.0, abs=0.01)


def test_aud011_close_lock_blocks_dataset_delete_and_rescale(client):
    from app.datasets import create_dataset
    from app.db import get_connection

    conn = get_connection()
    try:
        ds_id = create_dataset(conn, "LockedFY26")
        conn.execute(
            "INSERT INTO close_locks (dataset_id, period, locked_at) VALUES (?, '2026-01', '2026-02-01T00:00:00Z')",
            (ds_id,),
        )
        conn.commit()
    finally:
        conn.close()

    assert client.patch(f"/datasets/{ds_id}", json={"amount_scale": 1000}).status_code == 409
    assert client.patch(f"/datasets/{ds_id}", json={"currency": "EUR"}).status_code == 409
    assert client.delete(f"/datasets/{ds_id}").status_code == 409
    assert client.post("/digest/send?period=2026-01").status_code == 409


def test_aud012_guard_blocks_negative_level_and_multichar_currency():
    from app.generation.guard import check_faithfulness
    from app.schemas import ComputedFact, Deltas

    fact = ComputedFact(metric="Revenue", period="2026-01", value=100000.0, unit="USD", deltas=Deltas())
    ok_neg, bad_neg = check_faithfulness("Revenue was -$100K in January.", fact, [])
    assert not ok_neg and bad_neg

    ok_cad, bad_cad = check_faithfulness("Revenue was CA$999K in January.", fact, [])
    assert not ok_cad and bad_cad

    ok_chf, bad_chf = check_faithfulness("Revenue was CHF 888K in January.", fact, [])
    assert not ok_chf and bad_chf


def test_aud019_aud020_non_numeric_redactor_and_fallback_pricing():
    from app.generation.llm_client import _cost_usd
    from app.privacy import Redactor

    r = Redactor(["Acme Corp", "Globex"])
    hidden = r.hide("Acme Corp and Globex drove growth.")
    assert "Acme Corp" not in hidden and "Globex" not in hidden
    # Placeholders must contain NO digits (never collide with numeric guard)
    assert not any(ch.isdigit() for ch in hidden)
    assert r.show(hidden) == "Acme Corp and Globex drove growth."

    # Unlisted model must have conservative non-zero fallback cost
    cost = _cost_usd("some-future-model-v9", 1000, 500)
    assert cost is not None and cost > 0


def test_aud030_board_pack_failed_pill_is_red_not_green():
    from app.board_pack import build_board_pack_html

    html = build_board_pack_html(
        [{
            "metric": "Revenue", "category": "Top Line", "period": "2026-01",
            "value": 100000.0, "unit": "USD", "direction_good": "up",
            "has_data": True, "is_anomaly": False,
            "narrative": "Revenue was $999K.", "faithfulness": "failed",
            "deltas": {"mom_pct": 5.0, "budget_var_pct": 10.0, "budget_var_abs": 10000.0},
            "chart_data": {"trend": []},
        }],
        "2026-01",
    )
    assert 'class="pill failed"' in html
    assert ".bad,.pill.failed{color:var(--bp-bad);background:var(--bp-bad-bg)}" in html
    assert "--bp-bad:#aa4434;" in html and "--bp-bad-bg:#fdeeed;" in html


def test_aud033_aud034_aud061_formula_depth_negative_scenario_and_slack_escape():
    from app.compute.formula import FormulaError, evaluate
    from app.compute.scenario import run_scenario
    from app.notifications.templates import _slack_item_block

    deep = " + ".join(["[Rev]"] * 50)
    with pytest.raises(FormulaError):
        evaluate(deep, {"Rev": 100.0})

    # Negative baseline: +10% lever on -$100 makes it -$110 -> -10% impact (not +10%)
    sc = run_scenario(-100.0, -90.0, volume_pct=10.0)
    assert sc["impact_abs"] == -10.0
    assert sc["impact_pct"] == -10.0

    # Slack mrkdwn injection escaped
    blk = _slack_item_block({"metric": "<!channel> Rev", "value": "$100", "delta": "+5%", "narrative": "<http://evil|click>"})
    assert "<!channel>" not in blk["text"]["text"]
    assert "&lt;!channel&gt;" in blk["text"]["text"]
    assert "&lt;http://evil|click&gt;" in blk["text"]["text"]
