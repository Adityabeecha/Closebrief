"""HTTP routes moved from app.main: workspaces."""

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from app import audit, workspaces
from app.api import require_member, require_read, require_ws_admin  # noqa: E402
from app.auth import (
    CurrentUser,
    _decode_token,
    _resolve_role,
    clear_session_cookie,
    get_current_user,
    session_user_from_cookie,
    set_session_cookie,
)
from app.config import auth_active, google_enabled, settings
from app.db import get_connection
from app.google_auth import SESSION_TTL_SECONDS, GoogleAuthError, issue_session_token, sign_in_with_google

router = APIRouter()


@router.get("/auth/config")
def auth_config() -> dict:
    """Public: the frontend uses this to decide whether to show the login gate
    and to initialize the Supabase JS client. Never returns secrets."""
    return {
        "auth_enabled": auth_active(),
        "supabase_url": settings.supabase_url,
        "supabase_anon_key": settings.supabase_anon_key,
        # Public by design (a DSN is not a secret); enables frontend error tracking.
        "sentry_dsn": settings.sentry_dsn,
        "environment": settings.environment,
        "demo_enabled": settings.demo_mode,
        # Google sign-in (optional). The client id is designed to be embedded in
        # a web page, so exposing it is safe. Empty + google_enabled false means
        # the frontend never loads Google's script at all.
        "google_client_id": settings.google_client_id if google_enabled() else "",
        "google_enabled": google_enabled(),
        "allow_guest": settings.allow_guest,
        "auth_required": auth_active() and not settings.allow_guest,
    }


@router.post("/auth/google")
def auth_google(payload: dict, request: Request, response: Response) -> dict:
    """Exchange a Google ID token for a Closebrief session token.

    Open (the caller has no token yet) and rate-limited by the telemetry
    middleware. The credential is attacker-supplied: every failure path returns
    401 with a readable reason, never a stack trace."""
    if not google_enabled():
        raise HTTPException(status_code=401,
                            detail="Google sign-in is not configured on this server")
    credential = (payload or {}).get("credential")
    try:
        result = sign_in_with_google(credential)
    except GoogleAuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    user_id = result.pop("user_id", None)
    conn = get_connection()
    try:
        ws_id = workspaces.ensure_user_workspace(conn, user_id, result["email"]) if user_id else None
        audit.record(conn, "login", "user", result["email"], actor_id=user_id,
                     actor_email=result["email"], workspace_id=ws_id,
                     summary={"provider": "google", "role": result["role"]})
    except Exception:  # noqa: BLE001 - audit must never block a successful login
        pass
    finally:
        conn.close()
    # The session goes into an HttpOnly cookie; the page never sees the token.
    set_session_cookie(response, request, result.pop("token"), SESSION_TTL_SECONDS)
    return result


@router.post("/auth/session")
def start_session(request: Request, response: Response) -> dict:
    """Trade a token the browser already holds (a Supabase sign-in, or a session
    stored by an older version of the app) for the HttpOnly session cookie, once.
    After this the page keeps no token at all."""
    if not auth_active():
        raise HTTPException(status_code=400, detail="Sign-in is not enabled on this server")
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    try:
        claims = _decode_token(header[7:].strip())
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired") from None
    except Exception as exc:  # noqa: BLE001 - signature/format/JWKS failures
        raise HTTPException(status_code=401, detail="Invalid token") from exc
    user_id = claims.get("sub")
    metadata = claims.get("user_metadata")
    email = claims.get("email") or (metadata.get("email", "") if isinstance(metadata, dict) else "")
    if not user_id:
        raise HTTPException(status_code=401, detail="Token missing subject")
    user = CurrentUser(id=user_id, email=email, role=_resolve_role(user_id, email))
    try:
        token = issue_session_token(user)
    except GoogleAuthError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    set_session_cookie(response, request, token, SESSION_TTL_SECONDS)
    return {"email": user.email, "role": user.role}


@router.get("/auth/session")
def session_status(request: Request) -> dict:
    """Whether this browser has a valid session cookie (never returns the token)."""
    try:
        user = session_user_from_cookie(request)
    except HTTPException:
        user = None
    if user is None:
        return {"signed_in": False}
    return {"signed_in": True, "email": user.email, "role": user.role}


@router.post("/auth/logout", status_code=204)
def sign_out(request: Request) -> Response:
    response = Response(status_code=204)
    clear_session_cookie(response, request)
    return response


@router.get("/me")
def whoami(request: Request, user: CurrentUser = Depends(get_current_user)) -> dict:
    """The current user's identity, global role, and (if in a workspace) their
    per-workspace role."""
    return {"id": user.id, "email": user.email, "role": user.role,
            "workspace_role": getattr(request.state, "ws_role", None)}


@router.get("/workspaces")
def list_workspaces(request: Request, user: CurrentUser = Depends(get_current_user)) -> dict:
    """The caller's workspaces + which one is active for this request."""
    conn = get_connection(unscoped=True)
    try:
        mine = workspaces.list_user_workspaces(conn, user.id)
        active = getattr(request.state, "workspace_id", None)
        return {"active_id": active, "workspaces": mine}
    finally:
        conn.close()


@router.get("/workspaces/portfolio")
def workspace_portfolio(user: CurrentUser = Depends(require_member)) -> list[dict]:
    """Multi-Client Close Command Center: status across all client workspaces
    belonging to the signed-in user (Fractional CFO / CAS Partner view)."""
    conn = get_connection(unscoped=True)
    try:
        return workspaces.portfolio_summary(conn, user.id)
    finally:
        conn.close()


@router.get("/workspaces/{ws_id}/members")
def list_ws_members(ws_id: int, user: CurrentUser = Depends(get_current_user)) -> list[dict]:
    conn = get_connection()
    try:
        if auth_active() and not workspaces.is_member(conn, ws_id, user.id):
            raise HTTPException(status_code=404, detail="Workspace not found")
        return workspaces.list_members(conn, ws_id)
    finally:
        conn.close()


@router.delete("/workspaces/{ws_id}/members/{member_id}", status_code=204)
def remove_ws_member(ws_id: int, member_id: str, user: CurrentUser = Depends(require_ws_admin)) -> None:
    from app.datasets import current_workspace

    active_ws = current_workspace()
    if auth_active() and active_ws != ws_id:
        raise HTTPException(status_code=403, detail="Switch to this workspace to manage its members")
    conn = get_connection()
    try:
        try:
            removed = workspaces.remove_member(conn, ws_id, member_id)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        if not removed:
            raise HTTPException(status_code=404, detail="Member not found")
        audit.record(conn, "remove_member", "workspace", ws_id, actor_id=user.id,
                     actor_email=user.email, summary={"removed_user_id": member_id})
    finally:
        conn.close()


@router.post("/workspaces/invites", status_code=201)
def create_ws_invite(payload: dict, user: CurrentUser = Depends(require_ws_admin)) -> dict:
    from app.datasets import current_workspace

    ws = current_workspace()
    if ws is None:
        raise HTTPException(status_code=409, detail="Sign in to a workspace to invite members.")
    role = (payload or {}).get("role") or "analyst"
    email = (payload or {}).get("email")
    conn = get_connection()
    try:
        try:
            inv = workspaces.create_invite(conn, ws, role=role, email=email)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        audit.record(conn, "invite", "workspace", ws, actor_id=user.id, actor_email=user.email,
                     summary={"role": inv["role"], "email": inv["email"]})
    finally:
        conn.close()
    base = (settings.app_base_url or "").rstrip("/")
    return {**inv, "invite_url": f"{base}/app#invite={inv['token']}" if base else f"/app#invite={inv['token']}"}


@router.get("/workspaces/invites")
def list_ws_invites(_: CurrentUser = Depends(require_ws_admin)) -> list[dict]:
    from app.datasets import current_workspace

    ws = current_workspace()
    if ws is None:
        return []
    conn = get_connection()
    try:
        return workspaces.list_invites(conn, ws)
    finally:
        conn.close()


@router.post("/workspaces/invites/accept")
def accept_ws_invite(payload: dict, user: CurrentUser = Depends(require_member)) -> dict:
    token = str((payload or {}).get("token") or "").strip()
    if not token:
        raise HTTPException(status_code=422, detail="token is required")
    conn = get_connection(unscoped=True)
    try:
        try:
            res = workspaces.accept_invite(conn, token, user.id, user.email)
        except ValueError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        if res is None:
            raise HTTPException(status_code=404, detail="Invite not found or already accepted")
        audit.record(conn, "accept_invite", "workspace", res["workspace_id"],
                     actor_id=user.id, actor_email=user.email,
                     workspace_id=res["workspace_id"], summary={"role": res["role"]})
        return res
    finally:
        conn.close()


# ---- Real data: hidden words, export, delete ----

@router.get("/workspace/plan")
def get_workspace_plan(_: CurrentUser = Depends(require_member)) -> dict:
    """Current workspace's plan, month-to-date AI usage, and 2026 plan catalog."""
    from app import billing
    from app.datasets import current_workspace

    ws = current_workspace()
    conn = get_connection()
    try:
        u = billing.usage(conn, ws) if ws is not None else {
            "plan": "free", "month_to_date_usd": 0.0, "monthly_budget_usd": 5.0,
            "remaining_usd": 5.0, "over_budget": False,
        }
    finally:
        conn.close()
    return {
        **u,
        "stripe_configured": billing.stripe_configured(),
        "catalog": billing.PLAN_CATALOG,
    }


@router.get("/workspace/privacy")
def get_privacy(_: CurrentUser = Depends(require_read)) -> dict:
    from app.datasets import current_workspace
    from app.privacy import load_terms

    conn = get_connection()
    try:
        return {"hidden_terms": load_terms(conn, current_workspace())}
    finally:
        conn.close()


@router.put("/workspace/privacy")
def put_privacy(payload: dict, user: CurrentUser = Depends(require_ws_admin)) -> dict:
    """Words hidden from the AI provider (company, customer and people names)."""
    import json as _json

    from app.datasets import current_workspace
    from app.privacy import clean_terms

    terms = clean_terms(payload.get("hidden_terms") or [])
    ws = current_workspace()
    if ws is None:
        raise HTTPException(status_code=409, detail="Sign in to a workspace to hide words from the AI.")
    conn = get_connection()
    try:
        conn.execute("UPDATE workspaces SET hidden_terms = ? WHERE id = ?", (_json.dumps(terms), ws))
        conn.commit()
        audit.record(conn, "privacy", "workspace", ws, actor_id=user.id, actor_email=user.email,
                     summary={"hidden_terms": len(terms)})
    finally:
        conn.close()
    from app.deps import shared_cache
    shared_cache().bump_namespace()   # cached drafts may contain the words
    return {"hidden_terms": terms}


@router.get("/workspace/export")
def export_workspace_data(user: CurrentUser = Depends(require_member)) -> Response:
    """Everything this workspace holds, as one JSON file."""
    import json as _json
    from datetime import datetime, timezone

    from app.datasets import current_workspace
    from app.privacy import export_workspace

    ws = current_workspace()
    if auth_active() and ws is None:
        raise HTTPException(status_code=403, detail="Workspace context required")
    conn = get_connection()
    try:
        data = export_workspace(conn, ws)
        audit.record(conn, "export", "workspace", ws or 0, actor_id=user.id, actor_email=user.email,
                     summary={"datasets": len(data["datasets"])})
    finally:
        conn.close()
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    body = _json.dumps({"exported_at": stamp, "workspace_id": ws, **data}, default=str, indent=1)
    return Response(body, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="closebrief-export-{stamp}.json"'})


@router.delete("/workspace/data")
def delete_workspace_data(payload: dict, user: CurrentUser = Depends(require_ws_admin)) -> dict:
    """Delete everything in this workspace: datasets, figures, commentary, notes, linked
    sources and uploads. The account, its members and the activity log stay. Requires
    {"confirm": "DELETE"}."""
    from app.close_control import ensure_no_locked_closes
    from app.datasets import current_workspace
    from app.retention import clear_workspace_data

    if (payload or {}).get("confirm") != "DELETE":
        raise HTTPException(status_code=422, detail='Type DELETE to confirm.')
    conn = get_connection()
    try:
        ws = current_workspace()
        if ws is not None:
            for r in conn.execute("SELECT id FROM datasets WHERE workspace_id = ?", (ws,)).fetchall():
                ensure_no_locked_closes(conn, r["id"], "delete workspace data")
        deleted = clear_workspace_data(conn, ws) if ws is not None else 0
        audit.record(conn, "delete_all", "workspace", ws or 0, actor_id=user.id, actor_email=user.email,
                     summary={"datasets": deleted})
    finally:
        conn.close()
    from app.deps import shared_cache
    shared_cache().bump_namespace()
    return {"datasets_deleted": deleted}


@router.get("/workspace/style")
def get_style(_: CurrentUser = Depends(require_read)) -> dict:
    from app.datasets import current_workspace
    from app.style import DEFAULT_STYLE, load_style

    conn = get_connection()
    try:
        return load_style(conn, current_workspace()) or dict(DEFAULT_STYLE)
    finally:
        conn.close()


@router.put("/workspace/style")
def put_style(payload: dict, user: CurrentUser = Depends(require_ws_admin)) -> dict:
    """The team's house style for commentary (wording, length, forward-looking lines)."""
    import json as _json

    from app.datasets import current_workspace
    from app.style import clean_style

    ws = current_workspace()
    if ws is None:
        raise HTTPException(status_code=409, detail="Sign in to a workspace to set a house style.")
    style = clean_style(payload)
    conn = get_connection()
    try:
        conn.execute("UPDATE workspaces SET house_style = ? WHERE id = ?", (_json.dumps(style), ws))
        conn.commit()
        audit.record(conn, "style", "workspace", ws, actor_id=user.id, actor_email=user.email, summary=style)
    finally:
        conn.close()
    from app.deps import shared_cache
    shared_cache().bump_namespace()
    return style
