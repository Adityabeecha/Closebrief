"""Read-only ERP OAuth 2.0 scaffolding for QuickBooks Online & Xero (Phase 7).

Strictly read-only scopes — CloseBrief never writes journal entries or modifies
the general ledger. Zero runtime cost when credentials are unset; activates
automatically when free Intuit / Xero Developer client IDs are configured.
"""

from __future__ import annotations

import secrets
from urllib.parse import urlencode

from app.config import settings

PROVIDERS: dict[str, dict[str, str]] = {
    "quickbooks": {
        "name": "QuickBooks Online",
        "authorize_url": "https://appcenter.intuit.com/connect/oauth2",
        "scope": "com.intuit.quickbooks.accounting",
        "access_mode": "read_only",
    },
    "xero": {
        "name": "Xero",
        "authorize_url": "https://login.xero.com/identity/connect/authorize",
        "scope": "offline_access accounting.reports.read accounting.settings.read",
        "access_mode": "read_only",
    },
}


def provider_status() -> list[dict]:
    base = (settings.app_base_url or "").rstrip("/")
    out = []
    for slug, info in PROVIDERS.items():
        client_id = settings.qbo_client_id if slug == "quickbooks" else settings.xero_client_id
        configured = bool(client_id)
        authorize_url = None
        if configured and base:
            params = {
                "client_id": client_id,
                "response_type": "code",
                "scope": info["scope"],
                "redirect_uri": f"{base}/connectors/erp/{slug}/callback",
                "state": secrets.token_urlsafe(16),
            }
            authorize_url = f"{info['authorize_url']}?{urlencode(params)}"
        out.append({
            "provider": slug,
            "name": info["name"],
            "configured": configured,
            "access_mode": info["access_mode"],
            "scope": info["scope"],
            "authorize_url": authorize_url,
        })
    return out
