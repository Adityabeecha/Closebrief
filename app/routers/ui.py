"""HTTP routes moved from app.main: ui."""

import base64
import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, HTMLResponse

router = APIRouter()


_UI_INDEX = Path(__file__).resolve().parent.parent.parent / "ui" / "web" / "index.html"


_HOME_STYLES = ("theme.css", "site.css", "vendor/horizon.css", "vendor/materials.css")
_HOME_FILES = tuple(_UI_INDEX.parent / name for name in ("home.html", *_HOME_STYLES, "vendor/hero.webp"))


@lru_cache(maxsize=1)
def _home_document(_modified: tuple[int, ...]) -> bytes:
    """Serve the above-the-fold artwork and styles without extra render-blocking round trips."""
    html = _HOME_FILES[0].read_text(encoding="utf-8")
    for name in _HOME_STYLES:
        css = (_UI_INDEX.parent / name).read_text(encoding="utf-8")
        link = rf'<link rel="stylesheet" href="/{re.escape(name)}(?:\?[^"]*)?"([^>]*)>'
        html = re.sub(link, lambda match: f"<style{match[1]}>{css}</style>", html)
    poster = base64.b64encode(_HOME_FILES[-1].read_bytes()).decode("ascii")
    return html.replace('src="/vendor/hero.webp"', f'src="data:image/webp;base64,{poster}"').encode("utf-8")


@router.get("/", include_in_schema=False)
def ui_home() -> HTMLResponse:
    # Public home page. Old deep links (/#metric=...) are forwarded to /app by
    # the page itself, since the fragment never reaches the server.
    content = _home_document(tuple(path.stat().st_mtime_ns for path in _HOME_FILES))
    return HTMLResponse(content, headers={"Cache-Control": "no-cache"})


@router.get("/app", include_in_schema=False)
def ui_root() -> FileResponse:
    # no-cache: browsers must revalidate so UI fixes are picked up immediately
    # (stale cached copies of this shell caused hard-to-debug auth errors).
    return FileResponse(_UI_INDEX, headers={"Cache-Control": "no-cache"})


@router.get("/samples/fpa.csv", include_in_schema=False)
def sample_fpa_csv() -> FileResponse:
    # The synthetic sample export behind "Try it with sample data" on a new
    # workspace. Public on purpose: it is the same file the repo ships.
    return FileResponse(_UI_INDEX.parent.parent.parent / "data" / "sample_fpa.csv", media_type="text/csv",
                        filename="sample_fpa.csv")


@router.get("/privacy", include_in_schema=False)
def privacy_page() -> FileResponse:
    return FileResponse(_UI_INDEX.parent / "privacy.html", headers={"Cache-Control": "no-cache"})


@router.get("/security", include_in_schema=False)
def security_page() -> FileResponse:
    return FileResponse(_UI_INDEX.parent / "security.html", headers={"Cache-Control": "no-cache"})


@router.get("/terms", include_in_schema=False)
def terms_page() -> FileResponse:
    return FileResponse(_UI_INDEX.parent / "terms.html", headers={"Cache-Control": "no-cache"})


@router.get("/og.png", include_in_schema=False)
def share_image() -> FileResponse:
    # The link-preview card for the home page (og:image / twitter:image).
    return FileResponse(_UI_INDEX.parent / "brand" / "og.png", media_type="image/png",
                        headers={"Cache-Control": "public, max-age=86400"})


# The 30-second product tour on the home page (filmed on the live app), its poster,
# and captured product screenshots (dark & light themes).
_MEDIA = {
    "closebrief-tour.mp4": "video/mp4",
    "closebrief-tour.vtt": "text/vtt",
    "closebrief-tour.jpg": "image/jpeg",
    "product-kpis-dark.webp": "image/webp",
    "product-kpis-light.webp": "image/webp",
    "product-overview-dark.webp": "image/webp",
    "product-overview-light.webp": "image/webp",
    "product-boardpack-dark.webp": "image/webp",
    "product-boardpack-light.webp": "image/webp",
}


@router.get("/media/{name}", include_in_schema=False)
def media(name: str) -> FileResponse:
    if name not in _MEDIA:
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(_UI_INDEX.parent / "media" / name, media_type=_MEDIA[name],
                        headers={"Cache-Control": "public, max-age=86400"})


@router.get("/theme.css", include_in_schema=False)
def ui_theme() -> FileResponse:
    # Design tokens shared by the home page and the app.
    return FileResponse(_UI_INDEX.parent / "theme.css", media_type="text/css",
                        headers={"Cache-Control": "no-cache"})


@router.get("/site.css", include_in_schema=False)
def ui_site_css() -> FileResponse:
    # Shared site chrome (nav, footer, buttons, base typography) for public pages.
    return FileResponse(_UI_INDEX.parent / "site.css", media_type="text/css",
                        headers={"Cache-Control": "no-cache"})


_UI_VENDOR = _UI_INDEX.parent / "vendor"


@router.get("/app.js", include_in_schema=False)
def ui_appjs() -> FileResponse:
    # The app's own script, split out of index.html. no-cache like the shell so
    # UI fixes are picked up immediately (they ship together).
    return FileResponse(_UI_INDEX.parent / "app.js", media_type="application/javascript",
                        headers={"Cache-Control": "no-cache"})


@router.get("/vendor/{filename:path}", include_in_schema=False)
def ui_vendor(filename: str) -> FileResponse:
    path = (_UI_VENDOR / filename).resolve()
    if _UI_VENDOR.resolve() not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="not found")
    # Windows mimetypes lacks woff2; wrong MIME makes browsers reject the font.
    media_type = "font/woff2" if path.suffix == ".woff2" else None
    # App styles and shared public navigation change in place between releases.
    mutable = path.suffix == ".css" or path.name in {"public.js", "review-links.js"}
    cache = "no-cache" if mutable else "public, max-age=604800, immutable"
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": cache})
