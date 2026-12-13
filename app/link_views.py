"""Standalone HTML for shared reviews and browser errors. All assets are local."""

import re
from html import escape

from fastapi.responses import HTMLResponse

_ICON = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56">'
    '<rect width="56" height="56" rx="13" fill="%23092e2c"/>'
    '<path d="M44 24A17 17 0 1 1 36 13" fill="none" stroke="%2376f6c3" stroke-width="5.5" stroke-linecap="round"/>'
    '<path d="M20 28.5l6 6L45 15" fill="none" stroke="white" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>'
    '</svg>'
)

_MARK = """<svg class="mark" aria-hidden="true" viewBox="0 0 36 36" stroke-width="3.4" stroke-linecap="round" fill="none">
<path stroke="var(--accent)" d="M29 15A11.5 11.5 0 1 1 23.5 7.8"/>
<path stroke="currentColor" stroke-linejoin="round" d="M12.5 18.2l4 4L29 9.5"/></svg>"""


def page(title: str, content: str, style: dict | None = None, *, status: int = 200) -> HTMLResponse:
    """Render escaped text around already-escaped article markup, never a link token."""
    style = style or {}
    brand = escape((style.get("brand_name") or "").strip() or "closebrief")
    logo = (style.get("brand_logo_url") or "").strip()
    accent = (style.get("brand_accent") or "").strip()
    footer = escape((style.get("brand_footer") or "").strip())
    logo_html = (f'<img class="brand-logo" src="{escape(logo)}" alt="">' if logo.startswith("https://")
                 else "" if style.get("brand_name") else _MARK)
    # Use a supplied brand colour as a rule without compromising text contrast.
    accent_css = f"<style>:root{{--brand:{accent}}}</style>" if re.fullmatch(r"#[0-9a-fA-F]{6}", accent) else ""
    body = f"""<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>{escape(title)} · {brand}</title>
<link rel="icon" type="image/svg+xml" href='data:image/svg+xml,{_ICON}'>
<script>try{{const t=localStorage.getItem("cb-theme");document.documentElement.dataset.theme=
  t==="dark"||t==="light"?t:matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light"}}catch{{}}</script>
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/vendor/review-links.css?v=6">{accent_css}
<script defer src="/vendor/review-links.js?v=6"></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="wrap"><div class="brand">{logo_html}{brand}</div>
<button id="shared-theme" type="button" class="ghost" aria-label="Switch theme">
<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" fill="none" stroke-linecap="round" aria-hidden="true">
<path class="moon" d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>
<g class="sun"><circle cx="12" cy="12" r="4"/>
<path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></g></svg></button>
</div></header>
<main class="wrap" id="main" tabindex="-1">{content}</main>
<footer class="wrap">{footer or brand}</footer>
</body></html>"""
    return HTMLResponse(body, status_code=status, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


def unavailable(status: int, *, shared: bool = False, revoked: bool = False) -> HTMLResponse:
    if shared:
        heading = "This link was revoked" if revoked else (
            "This link has expired" if status == 410 else "This link is unavailable"
        )
        detail = "Ask the person who shared this review to send a new link."
        action = ""
    else:
        heading = "Page not found"
        detail = "Check the address or return to your workspace."
        action = '<div class="act"><a class="button" href="/app">Open workspace</a><a href="/">Home</a></div>'
    return page(heading, f"""<section class="message">
        <p class="eyebrow">{'Shared review' if shared else status}</p>
        <h1>{heading}</h1><p>{detail}</p>{action}</section>""", status=status)
