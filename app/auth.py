"""Authentication & role resolution (v1.2).

Validates Supabase-issued JWTs and maps each user to an application role
(analyst | executive | admin) stored in the app_roles table.

Two validation paths, chosen automatically:
  - HS256 with the shared SUPABASE_JWT_SECRET (Supabase's classic signing)
  - JWKS/asymmetric (RS256/ES256) fetched from the project's well-known JWKS
    endpoint, used when no shared secret is configured.

When auth is not active (no SUPABASE_URL — tests, local dev), every request is
treated as an anonymous admin so the zero-config experience is preserved.
"""

import time
from typing import Optional

import jwt
from fastapi import HTTPException, Request
from pydantic import BaseModel

from app.config import auth_active, settings
from app.db import get_connection

VALID_ROLES = ("viewer", "analyst", "executive", "admin")


class CurrentUser(BaseModel):
    id: str
    email: str
    role: str  # viewer | analyst | executive | admin


# Fixed sentinel UUIDs (not "local-dev"/"demo"): the Postgres schema types the
# attribution columns (user_id, uploaded_by, …) as UUID, so a non-UUID id would
# fail to insert on an auth-off / demo deployment backed by Postgres. Real users
# always carry Supabase UUIDs; these are the zero-config bypass identities.
ANONYMOUS_ADMIN = CurrentUser(id="00000000-0000-0000-0000-000000000000",
                              email="local@dev", role="admin")
# Demo sessions: a real, recognized identity with the most-restricted role, so
# every write is rejected by the normal role guards (403), not the auth gate.
DEMO_USER = CurrentUser(id="00000000-0000-0000-0000-0000000000de",
                        email="demo@closebrief.app", role="viewer")
# Optional login (ALLOW_GUEST): an unauthenticated visitor gets the lowest role.
# The id is a NULL-ish sentinel so nothing that writes an author id silently
# attributes it to a real user; writes are rejected by the role guards anyway.
GUEST_USER = CurrentUser(id="00000000-0000-0000-0000-00000000949e",
                         email="", role="viewer")

# ---- JWKS cache (asymmetric keys), refreshed hourly ----
_jwks_client: Optional["jwt.PyJWKClient"] = None
_jwks_fetched_at = 0.0
_JWKS_TTL = 3600.0

# ---- role cache: user_id -> (role, expiry) ----
_role_cache: dict[str, tuple[str, float]] = {}
_ROLE_TTL = 300.0


def _jwks() -> "jwt.PyJWKClient":
    global _jwks_client, _jwks_fetched_at
    now = time.time()
    if _jwks_client is None or now - _jwks_fetched_at > _JWKS_TTL:
        url = settings.supabase_url.rstrip("/") + "/auth/v1/.well-known/jwks.json"
        _jwks_client = jwt.PyJWKClient(url)
        _jwks_fetched_at = now
    return _jwks_client


def _try_decode_session(token: str) -> dict | None:
    """Decode a Closebrief-issued session token (Google sign-in), or None if this
    isn't one. Verified with our own secret — a Supabase token simply won't
    validate here and falls through to the Supabase paths below."""
    from app.config import session_secret

    secret = session_secret()
    if not secret:
        return None
    try:
        claims = jwt.decode(token, secret, algorithms=["HS256"], audience="authenticated",
                            options={"verify_aud": True, "verify_exp": True,
                                     "require": ["exp", "sub"]})
    except jwt.ExpiredSignatureError:
        raise                      # a genuinely expired session -> 401 "Token expired"
    except Exception:  # noqa: BLE001 - not ours (e.g. a Supabase HS256 token)
        return None
    # Only tokens we minted carry this issuer; anything else is Supabase's.
    return claims if claims.get("iss") == "closebrief" else None


def _decode_token(token: str) -> dict:
    """Validate signature + expiry, return the claims. Raises on any failure.

    The algorithm is chosen from the token's own header: Supabase projects sign
    with HS256 (legacy shared secret) OR ES256/RS256 (asymmetric, validated via
    JWKS). We support both so it works regardless of the project's key setting.
    Closebrief's own session tokens (issued to Google users) are also HS256 and
    are tried first, distinguished by their `iss`."""
    alg = jwt.get_unverified_header(token).get("alg", "")

    if alg == "HS256":
        claims = _try_decode_session(token)
        if claims is not None:
            return claims

    if alg == "HS256" and settings.supabase_jwt_secret:
        return jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256"],
            audience="authenticated",
            options={"verify_aud": True, "require": ["exp", "sub"]},
        )

    # Asymmetric: resolve the signing key from JWKS by the token's kid.
    signing_key = _jwks().get_signing_key_from_jwt(token)
    return jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256", "ES256"],
        audience="authenticated",
        options={"verify_aud": True, "require": ["exp", "sub"]},
    )


def _resolve_role(user_id: str, email: str) -> str:
    """Look up the app role, creating the row on first login. The very first
    user to sign in becomes 'admin'; everyone after defaults to 'analyst'.
    Cached for 5 minutes to avoid a DB hit on every request."""
    cached = _role_cache.get(user_id)
    if cached and cached[1] > time.time():
        return cached[0]

    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT role FROM app_roles WHERE user_id = ?", (user_id,)
        ).fetchone()
        if row is not None:
            role = row["role"]
        else:
            count = conn.execute("SELECT COUNT(*) AS n FROM app_roles").fetchone()["n"]
            role = "admin" if count == 0 else "analyst"
            conn.execute(
                "INSERT INTO app_roles (user_id, email, role) VALUES (?, ?, ?)",
                (user_id, email, role),
            )
            conn.commit()
    finally:
        conn.close()

    _role_cache[user_id] = (role, time.time() + _ROLE_TTL)
    return role


def invalidate_role_cache(user_id: str | None = None) -> None:
    if user_id is None:
        _role_cache.clear()
    else:
        _role_cache.pop(user_id, None)


# ---------------------------------------------------------------- session cookie
# The browser keeps the session in an HttpOnly cookie, so page scripts (and any
# injected script) can't read it. API clients may still send a bearer token.
SESSION_COOKIE = "cb_session"
# Not secret: lets the public home page say "Open your workspace" without a token.
SIGNED_IN_HINT = "cb_signed_in"
CLIENT_HEADER = "x-closebrief-client"   # required on cookie-authenticated writes
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def _is_https(request: Request) -> bool:
    return (request.url.scheme == "https"
            or request.headers.get("x-forwarded-proto", "").split(",")[0].strip() == "https"
            or settings.environment == "prod")


def set_session_cookie(response, request: Request, token: str, max_age: int) -> None:
    secure = _is_https(request)
    response.set_cookie(SESSION_COOKIE, token, max_age=max_age, httponly=True, secure=secure,
                        samesite="lax", path="/")
    response.set_cookie(SIGNED_IN_HINT, "1", max_age=max_age, httponly=False, secure=secure,
                        samesite="lax", path="/")


def clear_session_cookie(response, request: Request) -> None:
    secure = _is_https(request)
    for name, http_only in ((SESSION_COOKIE, True), (SIGNED_IN_HINT, False)):
        response.delete_cookie(name, path="/", secure=secure, httponly=http_only, samesite="lax")


def session_user_from_cookie(request: Request) -> CurrentUser | None:
    """The signed-in user from the session cookie, None if there isn't one.
    Raises 401 when the cookie is present but expired or not ours."""
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    try:
        claims = _try_decode_session(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired")
    if claims is None:
        raise HTTPException(status_code=401, detail="Invalid session")
    user_id, email = claims.get("sub"), claims.get("email") or ""
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid session")
    return CurrentUser(id=user_id, email=email, role=_resolve_role(user_id, email))


def authenticate(request: Request) -> CurrentUser:
    """Build the CurrentUser from a bearer token (API clients) or the session
    cookie (the browser). Bypassed (anonymous admin) when auth is not active.
    Called by the middleware."""
    if not auth_active():
        return ANONYMOUS_ADMIN

    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        # Someone who opened the demo sees the demo, even with a session cookie.
        if settings.demo_mode and request.headers.get("x-closebrief-demo") == "1":
            return DEMO_USER
        user = session_user_from_cookie(request)
        if user is not None:
            # A cookie rides along on any request to this site, including one a
            # different site triggers. Writes must also carry our own header,
            # which another site can't add without a CORS preflight we refuse.
            if request.method not in _SAFE_METHODS and request.headers.get(CLIENT_HEADER) != "1":
                raise HTTPException(status_code=403, detail="Missing client header")
            return user
        # Demo mode: an anonymous visitor who opted into the demo gets the
        # read-only viewer identity (scoped to the demo dataset by the caller).
        if settings.demo_mode and request.headers.get("x-closebrief-demo") == "1":
            return DEMO_USER
        # Optional login: no token at all -> read-only guest. Note this is only
        # for a MISSING token; an invalid one still 401s below (a bad token is an
        # error, not an anonymous visit).
        if settings.allow_guest:
            return GUEST_USER
        raise HTTPException(status_code=401, detail="Missing bearer token")
    token = header[7:].strip()

    try:
        claims = _decode_token(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except Exception as exc:  # signature/format/JWKS failures
        raise HTTPException(status_code=401, detail=f"Invalid token: {exc}")

    user_id = claims.get("sub")
    metadata = claims.get("user_metadata")
    email = claims.get("email") or (metadata.get("email", "") if isinstance(metadata, dict) else "")
    if not user_id:
        raise HTTPException(status_code=401, detail="Token missing subject")

    role = _resolve_role(user_id, email)
    return CurrentUser(id=user_id, email=email, role=role)


def get_current_user(request: Request) -> CurrentUser:
    """FastAPI dependency — returns the user the middleware attached. Falls back
    to authenticating inline if the middleware didn't run (e.g. in unit tests
    that call an endpoint function directly)."""
    user = getattr(request.state, "user", None)
    if user is None:
        user = authenticate(request)
    return user


def effective_workspace_role(request: Request, user: CurrentUser) -> str:
    """Resolve the caller's effective role for workspace-scoped routes.

    - viewer (demo/guest) stays 'viewer'; auth-off local dev stays 'admin'
    - globally read-only 'executive' stays 'executive'
    - otherwise enforce middleware-resolved request.state.ws_role so per-workspace
      roles ('admin' | 'analyst' | 'executive') actually govern workspace access.
    """
    if user.role == "viewer" or not auth_active():
        return user.role
    if user.role == "executive":
        return "executive"
    ws_role = getattr(request.state, "ws_role", None)
    if ws_role in ("admin", "analyst", "executive"):
        return ws_role
    return user.role


def require_role(*roles: str):
    """Dependency factory — 403 if the current user's global role isn't allowed."""

    def _dep(request: Request) -> CurrentUser:
        user = get_current_user(request)
        if user.role not in roles:
            raise HTTPException(
                status_code=403,
                detail=f"Requires role {' or '.join(roles)}; you are '{user.role}'",
            )
        return user

    return _dep


def require_ws_role(*roles: str):
    """Dependency factory — 403 if the caller's effective workspace role isn't allowed."""

    def _dep(request: Request) -> CurrentUser:
        user = get_current_user(request)
        role = effective_workspace_role(request, user)
        if role not in roles:
            raise HTTPException(
                status_code=403,
                detail=f"Requires workspace role {' or '.join(roles)}; you are '{role}'",
            )
        return user

    return _dep
