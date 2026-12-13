"""HTTP routes moved from app.main: ui."""

import base64
import hashlib
import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, Response

router = APIRouter()


_UI_INDEX = Path(__file__).resolve().parent.parent.parent / "ui" / "web" / "index.html"
_UI_VENDOR = _UI_INDEX.parent / "vendor"

# Only static pages and first-party styles/scripts are eligible. API responses,
# session details and ranged video responses must never go through this cache.
_SHELL_ASSET = re.compile(
    r'(?P<attr>href|src)="(?P<path>/(?:theme\.css|site\.css|app\.js|vendor/[\w-]+\.css|vendor/public\.js))'
    r'(?:\?v=[\w.-]+)?"'
)


@lru_cache(maxsize=64)
def _digest(path: Path, modified: int, size: int) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:24]


def _revision(path: Path) -> str:
    stat = path.stat()
    return _digest(path, stat.st_mtime_ns, stat.st_size)


def _html(request: Request, content: bytes) -> Response:
    # Keep HTML revalidating on every visit. The weak tag also matches a copy
    # compressed in transit by Render's edge.
    tag = '"' + hashlib.sha256(content).hexdigest()[:24] + '"'
    headers = {"Cache-Control": "no-cache", "ETag": "W/" + tag}
    validators = request.headers.get("if-none-match", "").split(",")
    if any(value.strip().removeprefix("W/") in (tag, "*") for value in validators):
        return Response(status_code=304, headers=headers)
    return HTMLResponse(content, headers=headers)


@lru_cache(maxsize=8)
def _shell_source(path: Path, modified: int) -> str:
    return path.read_text(encoding="utf-8")


def _shell(request: Request, path: Path) -> Response:
    # A changed file automatically gets a new URL, including during local edits.
    def version(match: re.Match) -> str:
        url = match["path"]
        rev = _revision(_UI_INDEX.parent / url[1:])
        return f'{match["attr"]}="{url}?rev={rev}"'

    source = _shell_source(path, path.stat().st_mtime_ns)
    return _html(request, _SHELL_ASSET.sub(version, source).encode("utf-8"))


def _asset(request: Request, path: Path, media_type: str | None = None) -> FileResponse:
    # An arbitrary query parameter must not turn a mutable URL into a stale one.
    revision = request.query_params.get("rev")
    versioned = revision and revision == _revision(path)
    cache = "public, max-age=31536000, immutable" if versioned else "no-cache"
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": cache})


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
def ui_home(request: Request) -> Response:
    # Public home page. Old deep links (/#metric=...) are forwarded to /app by
    # the page itself, since the fragment never reaches the server.
    content = _home_document(tuple(path.stat().st_mtime_ns for path in _HOME_FILES))
    return _html(request, content)


@router.get("/app", include_in_schema=False)
def ui_root(request: Request) -> Response:
    # no-cache: browsers must revalidate so UI fixes are picked up immediately
    # (stale cached copies of this shell caused hard-to-debug auth errors).
    return _shell(request, _UI_INDEX)


@router.get("/samples/fpa.csv", include_in_schema=False)
def sample_fpa_csv() -> FileResponse:
    # The synthetic sample export behind "Try it with sample data" on a new
    # workspace. Public on purpose: it is the same file the repo ships.
    return FileResponse(_UI_INDEX.parent.parent.parent / "data" / "sample_fpa.csv", media_type="text/csv",
                        filename="sample_fpa.csv")


@router.get("/privacy", include_in_schema=False)
def privacy_page(request: Request) -> Response:
    return _shell(request, _UI_INDEX.parent / "privacy.html")


@router.get("/security", include_in_schema=False)
def security_page(request: Request) -> Response:
    return _shell(request, _UI_INDEX.parent / "security.html")


@router.get("/terms", include_in_schema=False)
def terms_page(request: Request) -> Response:
    return _shell(request, _UI_INDEX.parent / "terms.html")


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
def ui_theme(request: Request) -> FileResponse:
    # Design tokens shared by the home page and the app.
    return _asset(request, _UI_INDEX.parent / "theme.css", "text/css")


@router.get("/site.css", include_in_schema=False)
def ui_site_css(request: Request) -> FileResponse:
    # Shared site chrome (nav, footer, buttons, base typography) for public pages.
    return _asset(request, _UI_INDEX.parent / "site.css", "text/css")


@router.get("/app.js", include_in_schema=False)
def ui_appjs(request: Request) -> FileResponse:
    return _asset(request, _UI_INDEX.parent / "app.js", "application/javascript")


@router.get("/vendor/{filename:path}", include_in_schema=False)
def ui_vendor(request: Request, filename: str) -> FileResponse:
    path = (_UI_VENDOR / filename).resolve()
    if _UI_VENDOR.resolve() not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="not found")
    # Windows mimetypes lacks woff2; wrong MIME makes browsers reject the font.
    media_type = "font/woff2" if path.suffix == ".woff2" else None
    # App styles and shared public navigation change in place between releases.
    mutable = path.suffix == ".css" or path.name in {"public.js", "review-links.js"}
    if mutable:
        return _asset(request, path, media_type)
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "public, max-age=604800, immutable"})
