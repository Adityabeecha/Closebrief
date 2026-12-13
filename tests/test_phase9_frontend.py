"""Phase 9 frontend overhaul tests: cohesive commercial homepage, no-Stripe pricing
with b.aditya.741@gmail.com concierge modal, zero broken favicons, and full wiring
for Portfolio, GL Reclass, Prior-Month Diff, ERP OAuth, Plan & Usage, Team Invites,
Derived KPI management, and white-label live preview."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "ui" / "web"


def test_homepage_pricing_contact_modal_and_interactive_preview():
    home = (WEB / "home.html").read_text(encoding="utf-8")
    assert 'id="pricing"' in home
    assert 'id="plan-modal"' in home
    assert "b.aditya.741@gmail.com" in home
    assert "mailto:b.aditya.741@gmail.com" in home
    assert 'data-cadence="annual"' in home and 'data-cadence="monthly"' in home
    for key in ("variance", "note", "draft"):
        assert f'id="tab-{key}"' in home and f'aria-controls="pane-{key}"' in home and f'id="pane-{key}"' in home
    assert "Advisory practices &amp; CAS firms" in home and 'data-plan="CAS Partner"' in home
    assert "stripe" not in home.lower()
    assert "CloseBrief" not in home
    assert "/app?demo=1#data" not in home
    assert "tab=data" not in home


def test_no_broken_vendor_favicon_links():
    for p in (
        WEB / "home.html",
        WEB / "index.html",
        WEB / "security.html",
        WEB / "privacy.html",
        WEB / "terms.html",
        ROOT / "app" / "routers" / "approval.py",
    ):
        txt = p.read_text(encoding="utf-8")
        assert "/vendor/brand/favicon.svg" not in txt, f"Broken favicon in {p.name}"
        assert "[Name 1]" not in txt, f"Stale [Name 1] placeholder in {p.name}"


def test_app_wires_all_phase4_to_8_features():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    js = (WEB / "app.js").read_text(encoding="utf-8")

    # Portfolio Command Center
    assert 'id="v-portfolio"' in html and "/workspaces/portfolio" in js
    # GL Reclassification alerts
    assert 'id="ov-reclass"' in html and "/insights/reclassifications" in js
    # Stakeholder /explain Q&A button
    assert 'id="d-explain-btn"' in html and "requestExplainLink(" in html
    # Prior-month commentary diff
    assert 'id="d-diff-pane"' in html and "/facts/diff" in js
    # Read-only QBO & Xero connect cards
    assert 'id="erp-panel"' in html and "/connectors/erp/status" in js
    # White-label live preview
    assert 'id="brand-preview"' in html and 'id="brand-accent-picker"' in html
    # Plan & Usage with b.aditya.741@gmail.com contact modal (no Stripe checkout)
    assert 'id="v-plan"' in html and "/workspace/plan" in js
    assert "b.aditya.741@gmail.com" in js and "openPlanContactModal" in js
    # Workspace members & invites
    assert 'id="ws-team-panel"' in html and "/workspaces/invites" in js and "/workspaces/invites/accept" in js
    # Derived KPI edit/delete
    assert 'id="kb-list"' in html and "loadDerivedKpis" in js and "/kpis/derived/" in js
    # Board Pack decluttered dropdown
    assert 'id="bp-export-menu"' in html
