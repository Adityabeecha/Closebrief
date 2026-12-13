"""Scoped tests for Closebrief V4 public homepage, reports-v4.css, and board_pack.py."""

from __future__ import annotations

import re
from pathlib import Path

from app.board_pack import build_board_pack_html

ROOT = Path(__file__).resolve().parents[1]
HOME_HTML = ROOT / "ui" / "web" / "home.html"
REPORTS_CSS = ROOT / "ui" / "web" / "vendor" / "reports-v4.css"


def _sample_fact(metric: str, value: float, narrative: str | None = "Approved commentary.", **kw):
    base = {
        "metric": metric,
        "category": kw.get("category", "Operating expenses"),
        "period": "2025-12",
        "value": value,
        "unit": kw.get("unit", "USD"),
        "currency": "USD",
        "direction_good": kw.get("direction_good", "down"),
        "has_data": True,
        "is_anomaly": kw.get("is_anomaly", False),
        "narrative": narrative,
        "faithfulness": "passed" if narrative else None,
        "deltas": {"mom_pct": -1.2, "yoy_pct": 2.4, "budget_var_abs": -96999.84, "budget_var_pct": -4.5},
        "chart_data": {"trend": [
            {"period": "2025-10", "value": value * 1.04, "budget": value * 1.03},
            {"period": "2025-11", "value": value * 1.02, "budget": value * 1.03},
            {"period": "2025-12", "value": value, "budget": value * 1.047},
        ]},
    }
    return base


def test_home_v4_structure_and_preserved_walkthrough():
    html = HOME_HTML.read_text(encoding="utf-8")
    # V4 left-aligned hero headline & real sample routes
    assert "Explain the gap between actuals and plan." in html
    assert 'href="/app?demo=1"' in html
    assert 'href="/app?demo=1#tab=boardpack"' in html
    assert 'href="/app"' in html
    # Never ship prototype hash routes into production
    assert 'href="#overview"' not in html
    assert 'href="#board"' not in html
    assert 'href="/docs"' not in html
    # V4 sample financial math & explanation
    assert "$97k below plan" in html
    assert "$2,049,154.94" in html
    assert "$2,146,154.78" in html
    assert "$96,999.84" in html
    assert "4.5%" in html
    assert "Why were expenses lower?" in html
    assert "office refit" in html
    # Supported data sources
    for src in ("Excel &amp; CSV", "Google Sheets", "QuickBooks Online", "Xero"):
        assert src in html
    # Preserved walkthrough video, poster, captions, and chapter controls
    assert 'id="tour-video"' in html
    assert 'poster="/media/closebrief-tour.jpg"' in html
    assert 'src="/media/closebrief-tour.mp4"' in html
    assert 'src="/media/closebrief-tour.vtt"' in html
    assert 'class="tour-jumps"' in html
    assert 'data-time="10.5"' in html
    # Preserved deep-link forwarding & pricing totals
    assert 'location.replace("/app"+h)' in html
    assert "$804 billed annually" in html
    assert "$2,028 billed annually" in html
    assert "$2,544 billed annually" in html
    assert "Free sandbox" in html
    # FAQ collapsed by default (no <details open>)
    assert "<details open" not in html
    # Trust links intact
    for href in ('href="/security"', 'href="/privacy"', 'href="/terms"'):
        assert href in html


def test_reports_v4_css_is_scoped_and_supports_dark_and_print():
    css = REPORTS_CSS.read_text(encoding="utf-8")
    assert "#v-boardpack" in css
    assert "#v-digest" in css
    assert "#bp-frame" in css
    assert "#bp-export-menu" in css
    assert "#bp-state" in css
    assert "#digest-list" in css
    assert "#digest-history" in css
    assert "#digest-approval" in css
    assert ':root[data-theme="dark"] #v-boardpack' in css
    assert "@media print" in css
    assert "@media (prefers-reduced-motion: reduce)" in css
    assert "Newsreader.ttf" in css
    assert "NewsreaderItalic.ttf" in css


def test_board_pack_v4_cover_white_label_and_approval_states():
    # Default green V4 cover with partial approvals
    facts = [
        _sample_fact("Operating expenses", 2049154.94, "Operating expenses were $2.05M, 4.5% below plan."),
        _sample_fact("Cash balance", 10720000.0, None),
    ]
    doc = build_board_pack_html(facts, "2025-12", {"dataset_name": "Northstar FP&A"})
    assert "Newsreader" in doc
    assert "Draft · 1 of 2 approved" in doc
    assert "1 of 2 approved" in doc
    assert "Commentary not approved yet" in doc
    assert "var(--bp-night)" in doc or "#092e2c" in doc

    # Zero approvals
    zero_doc = build_board_pack_html([_sample_fact("Revenue", 100000.0, None)], "2025-12", {})
    assert "Draft · 0 of 1 approved" in zero_doc

    # Fully approved / signed month
    signed_doc = build_board_pack_html([_sample_fact("Revenue", 100000.0, "Revenue was $100K.")], "2025-12", {})
    assert "Approved · 1 of 1 KPIs" in signed_doc

    # White-label brand override respects client color, logo, confidentiality footer, and long name
    long_name = "Northstar Consolidated International Advisory Holdings LLC"
    wl_doc = build_board_pack_html(
        facts,
        "2025-12",
        {
            "dataset_name": "FY25 Close",
            "brand": {
                "brand_name": long_name,
                "brand_accent": "#1a365d",
                "brand_footer": "Northstar Advisory — Strictly Confidential",
            },
        },
    )
    assert long_name in wl_doc
    assert "#1a365d" in wl_doc
    assert "Northstar Advisory — Strictly Confidential" in wl_doc
    assert re.search(r"overflow-wrap:\s*anywhere", wl_doc)
