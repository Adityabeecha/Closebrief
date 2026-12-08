"""Private workspace provisioning & membership (v4.0 multi-tenancy).

A workspace is a tenant; membership gates which workspace's data a user may
scope to. The active workspace is resolved server-side from verified membership
(never trusted from the client). Roles are per-workspace here.
"""

from __future__ import annotations

from threading import RLock
from time import monotonic

WS_ROLES = ("admin", "analyst", "executive")
_MEMBERSHIP_TTL = 60.0
_MEMBERSHIP_CACHE_MAX = 1024
_membership_cache: dict[tuple[str, int | None], tuple[float, tuple[int, str]]] = {}
_membership_lock = RLock()


def invalidate_membership_cache(user_id: str | None = None) -> None:
    """Forget one user's workspace resolutions, or all resolutions."""
    with _membership_lock:
        if user_id is None:
            _membership_cache.clear()
        else:
            for key in [key for key in _membership_cache if key[0] == user_id]:
                del _membership_cache[key]


def create_workspace(conn, name: str, owner_id: str, owner_email: str | None = None) -> int:
    cur = conn.execute("INSERT INTO workspaces (name) VALUES (?)", (name,))
    ws_id = int(cur.lastrowid)
    add_member(conn, ws_id, owner_id, owner_email, "admin")
    conn.commit()
    return ws_id


def add_member(conn, ws_id: int, user_id: str, email: str | None, role: str = "analyst") -> None:
    if role not in WS_ROLES:
        role = "analyst"
    # Portable upsert for membership/role maintenance.
    conn.execute(
        "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?", (ws_id, user_id)
    )
    conn.execute(
        "INSERT INTO workspace_members (workspace_id, user_id, email, role) VALUES (?, ?, ?, ?)",
        (ws_id, user_id, email, role),
    )
    conn.commit()
    invalidate_membership_cache(user_id)


def list_user_workspaces(conn, user_id: str) -> list[dict]:
    rows = conn.execute(
        """SELECT w.id, w.name, wm.role
           FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id
           WHERE wm.user_id = ? ORDER BY w.id""",
        (user_id,),
    ).fetchall()
    return [{"id": r["id"], "name": r["name"], "role": r["role"]} for r in rows]


def member_role(conn, ws_id: int, user_id: str) -> str | None:
    row = conn.execute(
        "SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        (ws_id, user_id),
    ).fetchone()
    return row["role"] if row else None


def is_member(conn, ws_id: int, user_id: str) -> bool:
    return member_role(conn, ws_id, user_id) is not None


def ensure_user_workspace(conn, user_id: str, email: str | None) -> int:
    """Every real user has at least one workspace; create a personal one on first
    login (mirrors the first-user-is-admin bootstrap)."""
    existing = list_user_workspaces(conn, user_id)
    if existing:
        return existing[0]["id"]
    name = f"{(email or 'My').split('@')[0]}'s workspace"
    return create_workspace(conn, name, user_id, email)


def resolve_workspace(conn, user_id: str, email: str | None,
                      requested: int | None, *, connection_factory=None) -> tuple[int, str]:
    """Resolve membership for 60 seconds, opening a connection only on a miss.

    Pass conn=None and a connection_factory for request middleware; callers
    with an existing connection retain ownership of it. Cache entries are
    bounded and mutations invalidate all requested-workspace keys for a user.
    """
    key = (user_id, requested)
    with _membership_lock:
        cached = _membership_cache.get(key)
        if cached is not None and cached[0] > monotonic():
            return cached[1]
    # Never wait for a pool slot while holding the cache lock: membership
    # mutations need that lock before their callers can return connections.
    owns_connection = conn is None
    if owns_connection:
        if connection_factory is None:
            from app.db import get_connection
            connection_factory = get_connection
        conn = connection_factory()
    try:
        # Another request may have filled the cache during checkout. Serialize
        # fills/provisioning and invalidation; add_member requires reentrancy.
        with _membership_lock:
            now = monotonic()
            cached = _membership_cache.get(key)
            if cached is not None and cached[0] > now:
                return cached[1]
            _membership_cache.pop(key, None)
            result = _resolve_workspace(conn, user_id, email, requested)
            if len(_membership_cache) >= _MEMBERSHIP_CACHE_MAX:
                for stale in [k for k, entry in _membership_cache.items() if entry[0] <= now]:
                    del _membership_cache[stale]
                if len(_membership_cache) >= _MEMBERSHIP_CACHE_MAX:
                    del _membership_cache[next(iter(_membership_cache))]
            _membership_cache[key] = (monotonic() + _MEMBERSHIP_TTL, result)
            return result
    finally:
        if owns_connection:
            conn.close()


def _resolve_workspace(conn, user_id: str, email: str | None,
                      requested: int | None) -> tuple[int, str]:
    """The active workspace + the caller's role in it for a request: the requested
    one if the user is a member, else their first workspace (provisioning one if
    they have none). Returns (workspace_id, role) from a single membership read so
    the middleware doesn't need a second query for the role."""
    mine = list_user_workspaces(conn, user_id)   # [{id, name, role}]
    if requested is not None:
        for w in mine:
            if w["id"] == requested:
                return requested, w["role"]
    if mine:
        return mine[0]["id"], mine[0]["role"]
    name = f"{(email or 'My').split('@')[0]}'s workspace"
    ws = create_workspace(conn, name, user_id, email)   # creator is admin
    return ws, "admin"


def list_members(conn, ws_id: int) -> list[dict]:
    rows = conn.execute(
        """SELECT user_id, email, role, created_at FROM workspace_members
           WHERE workspace_id = ? ORDER BY created_at""",
        (ws_id,),
    ).fetchall()
    return [{"user_id": r["user_id"], "email": r["email"], "role": r["role"],
             "created_at": str(r["created_at"]) if r["created_at"] else None} for r in rows]


def remove_member(conn, ws_id: int, user_id: str) -> bool:
    row = conn.execute(
        "SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        (ws_id, user_id),
    ).fetchone()
    if row is None:
        return False
    if row["role"] == "admin":
        admins = conn.execute(
            "SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ? AND role = 'admin'",
            (ws_id,),
        ).fetchone()["n"]
        if admins <= 1:
            raise ValueError("Cannot remove the last workspace admin")
    conn.execute(
        "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        (ws_id, user_id),
    )
    conn.commit()
    invalidate_membership_cache(user_id)
    return True


def create_invite(conn, ws_id: int, role: str = "analyst", email: str | None = None) -> dict:
    import secrets
    if role not in WS_ROLES:
        raise ValueError(f"role must be one of {WS_ROLES}")
    clean_email = (email or "").strip().lower() or None
    token = secrets.token_urlsafe(32)
    conn.execute(
        """INSERT INTO workspace_invites (token, workspace_id, role, email, accepted)
           VALUES (?, ?, ?, ?, ?)""",
        (token, ws_id, role, clean_email, False),
    )
    conn.commit()
    return {"token": token, "workspace_id": ws_id, "role": role, "email": clean_email}


def list_invites(conn, ws_id: int) -> list[dict]:
    rows = conn.execute(
        """SELECT token, workspace_id, role, email, accepted, created_at
           FROM workspace_invites
           WHERE workspace_id = ? AND accepted = ?
           ORDER BY created_at DESC""",
        (ws_id, False),
    ).fetchall()
    return [
        {
            "token": r["token"],
            "workspace_id": r["workspace_id"],
            "role": r["role"],
            "email": r["email"],
            "created_at": str(r["created_at"]) if r["created_at"] else None,
        }
        for r in rows
    ]


def accept_invite(conn, token: str, user_id: str, user_email: str | None) -> dict | None:
    row = conn.execute(
        "SELECT token, workspace_id, role, email, accepted FROM workspace_invites WHERE token = ?",
        (token,),
    ).fetchone()
    if row is None or bool(row["accepted"]):
        return None
    if row["email"] and (user_email or "").strip().lower() != row["email"].strip().lower():
        raise ValueError("This invite was issued for a different email address")
    add_member(conn, int(row["workspace_id"]), user_id, user_email, row["role"])
    conn.execute("UPDATE workspace_invites SET accepted = ? WHERE token = ?", (True, token))
    conn.commit()
    return {"workspace_id": int(row["workspace_id"]), "role": row["role"]}


def portfolio_summary(conn, user_id: str) -> list[dict]:
    """Multi-Client Close Command Center: one-shot portfolio overview across
    every workspace `user_id` belongs to (Fractional CFO / CAS Partner view)."""
    mine = list_user_workspaces(conn, user_id)
    out = []
    for ws in mine:
        ws_id = ws["id"]
        ds = conn.execute(
            """SELECT id, name, currency, data_changed_at FROM datasets
               WHERE workspace_id = ? AND COALESCE(is_demo, false) = false
               ORDER BY is_active DESC, id DESC LIMIT 1""",
            (ws_id,),
        ).fetchone()
        if ds is None:
            out.append({
                "workspace_id": ws_id,
                "workspace_name": ws["name"],
                "role": ws["role"],
                "dataset_id": None,
                "dataset_name": None,
                "currency": "USD",
                "latest_period": None,
                "total_kpis": 0,
                "drafted": 0,
                "approved": 0,
                "locked": False,
                "shared": False,
                "status": "not_started",
            })
            continue
        ds_id = int(ds["id"])
        p_row = conn.execute(
            """SELECT MAX(cf.period) AS p FROM computed_facts cf
               JOIN metrics m ON m.id = cf.metric_id WHERE m.dataset_id = ?""",
            (ds_id,),
        ).fetchone()
        period = p_row["p"] if p_row and p_row["p"] else None
        total_kpis = drafted = approved = 0
        locked = shared = False
        if period:
            total_kpis = int(conn.execute(
                """SELECT COUNT(DISTINCT m.id) AS n
                   FROM metrics m
                   JOIN computed_facts cf ON cf.metric_id = m.id AND cf.period = ?
                   LEFT JOIN kpi_configs k ON k.dataset_id = m.dataset_id AND k.source_metric = m.name
                   WHERE m.dataset_id = ?
                     AND (NOT EXISTS (SELECT 1 FROM kpi_configs WHERE dataset_id = m.dataset_id) OR k.id IS NOT NULL)""",
                (period, ds_id),
            ).fetchone()["n"])
            reps = conn.execute(
                """SELECT gr.metric_id, gr.review_status
                   FROM generated_reports gr JOIN metrics m ON m.id = gr.metric_id
                   WHERE m.dataset_id = ? AND gr.period = ?
                     AND (gr.prompt_version IS NULL OR gr.prompt_version NOT LIKE '%-digest')
                   ORDER BY gr.id ASC""",
                (ds_id, period),
            ).fetchall()
            latest_by_m = {int(r["metric_id"]): r["review_status"] for r in reps}
            drafted = len(latest_by_m)
            approved = sum(1 for st in latest_by_m.values() if st == "approved")
            locked = conn.execute(
                "SELECT 1 FROM close_locks WHERE dataset_id = ? AND period = ?",
                (ds_id, period),
            ).fetchone() is not None
            shared = conn.execute(
                "SELECT 1 FROM digest_runs WHERE dataset_id = ? AND period = ? LIMIT 1",
                (ds_id, period),
            ).fetchone() is not None
        if locked:
            status = "locked"
        elif shared:
            status = "shared"
        elif total_kpis and approved >= total_kpis:
            status = "ready"
        elif drafted or total_kpis:
            status = "in_progress"
        else:
            status = "not_started"
        out.append({
            "workspace_id": ws_id,
            "workspace_name": ws["name"],
            "role": ws["role"],
            "dataset_id": ds_id,
            "dataset_name": ds["name"],
            "currency": ds["currency"] or "USD",
            "latest_period": period,
            "total_kpis": total_kpis,
            "drafted": drafted,
            "approved": approved,
            "locked": locked,
            "shared": shared,
            "status": status,
        })
    return out
