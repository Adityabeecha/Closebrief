# ruff: noqa: E501  (the review page is one HTML template)
"""A manager or controller approves a close from a link, without an account.

The analyst creates a signed link for one close (POST /close/approval-link). Whoever
opens it sees that close's drafts with their figures and can approve them or request
changes with a note; nothing else in the workspace is reachable. The link expires after
7 days, and every decision is recorded with the name the reviewer gives and "via link".
"""

from __future__ import annotations

import html
import time

import jwt
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse

from app import audit
from app import review as review_svc
from app.api import require_write  # noqa: E402
from app.auth import CurrentUser
from app.close_control import ensure_report_unlocked
from app.config import session_secret, settings
from app.datasets import active_dataset_id, current_workspace, set_demo_scope, set_workspace_scope
from app.db import get_connection
from app.ingestion.scale import ensure_units_confirmed
from app.link_views import page

router = APIRouter()

LINK_DAYS = 7
_AUD = "closebrief-approval"


def _secret() -> str:
    secret = session_secret()
    if not secret:
        raise HTTPException(status_code=503, detail="Approval links need a signing secret on the server.")
    return secret


def make_token(workspace_id, dataset_id: int, period: str, by: str) -> tuple[str, int]:
    now = int(time.time())
    exp = now + LINK_DAYS * 86400
    token = jwt.encode({"aud": _AUD, "ws": workspace_id, "ds": dataset_id, "p": period, "by": by, "exp": exp, "iat": now},
                       _secret(), algorithm="HS256")
    return token, exp


def read_token(token: str) -> dict:
    try:
        return jwt.decode(token, _secret(), algorithms=["HS256"], audience=_AUD)
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=410, detail="This approval link has expired. Ask for a new one.") from exc
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=404, detail="This approval link isn't valid.") from exc


def _drafts(conn, claims: dict) -> list[dict]:
    rows = conn.execute(
        """SELECT gr.id, m.name AS metric, COALESCE(NULLIF(k.display_name, ''), m.name) AS display_name,
                  COALESCE(k.unit, m.unit) AS unit, gr.narrative, gr.review_status, mv.budget,
                  gr.faithfulness, cf.value, cf.budget_var_pct, cf.budget_var_abs
           FROM generated_reports gr JOIN metrics m ON m.id = gr.metric_id
           LEFT JOIN kpi_configs k ON k.dataset_id = m.dataset_id AND k.source_metric = m.name
           LEFT JOIN computed_facts cf ON cf.metric_id = m.id AND cf.period = gr.period
           LEFT JOIN metric_values mv ON mv.metric_id = m.id AND mv.period = gr.period
           WHERE m.dataset_id = ? AND gr.period = ?
             AND (gr.prompt_version IS NULL OR gr.prompt_version NOT LIKE '%-digest')
           ORDER BY gr.id ASC""", (claims["ds"], claims["p"])).fetchall()
    latest = {}
    for r in rows:
        latest[r["metric"]] = dict(r)   # ascending ids: the newest draft per KPI wins
    for d in latest.values():
        edited = conn.execute("""SELECT edited_text FROM feedback WHERE report_id = ? AND action = 'edited'
                                 AND edited_text IS NOT NULL ORDER BY id DESC LIMIT 1""", (d["id"],)).fetchone()
        if edited:
            d["narrative"] = edited["edited_text"]
    return sorted(latest.values(), key=lambda d: -abs(d["budget_var_abs"] or 0))


def _scope(claims: dict) -> None:
    set_demo_scope(False)
    set_workspace_scope(claims.get("ws"))


def ensure_not_revoked(conn, claims: dict) -> None:
    """A link issued before the close's links were revoked no longer works."""
    row = conn.execute("SELECT revoked_epoch FROM approval_revocations WHERE dataset_id = ? AND period = ?",
                       (claims["ds"], claims["p"])).fetchone()
    if row and int(claims.get("iat") or 0) <= int(row["revoked_epoch"]):
        raise HTTPException(status_code=410, detail="This approval link was revoked. Ask for a new one.")


@router.post("/close/approval-link/revoke")
def revoke_approval_links(payload: dict, user: CurrentUser = Depends(require_write)) -> dict:
    """Stop every approval link already sent for this close (sent to the wrong person, say)."""
    period = str(payload.get("period") or "")
    conn = get_connection()
    try:
        ds = active_dataset_id(conn)
        if ds is None:
            raise HTTPException(status_code=409, detail="No dataset open")
        conn.execute("DELETE FROM approval_revocations WHERE dataset_id = ? AND period = ?", (ds, period))
        conn.execute("""INSERT INTO approval_revocations (workspace_id, dataset_id, period, revoked_epoch, revoked_by)
                        VALUES (?, ?, ?, ?, ?)""", (current_workspace(), ds, period, int(time.time()), user.email or user.id))
        conn.commit()
        audit.record(conn, "approval_links_revoked", "close", ds, actor_id=user.id, actor_email=user.email,
                     summary={"period": period})
    finally:
        conn.close()
    return {"period": period, "revoked": True}


@router.post("/close/approval-link")
def approval_link(payload: dict, user: CurrentUser = Depends(require_write)) -> dict:
    period = str(payload.get("period") or "")
    if len(period) != 7:
        raise HTTPException(status_code=422, detail="Approval links are for a month's close (YYYY-MM).")
    conn = get_connection()
    try:
        ds = active_dataset_id(conn)
        if ds is None:
            raise HTTPException(status_code=409, detail="No dataset open")
        ensure_units_confirmed(conn, ds)
        token, exp = make_token(current_workspace(), ds, period, user.email or user.id)
        audit.record(conn, "approval_link", "close", ds, actor_id=user.id, actor_email=user.email,
                     summary={"period": period, "days": LINK_DAYS})
    finally:
        conn.close()
    return {"url": f"{settings.app_base_url.rstrip('/')}/approve?t={token}", "expires_at": exp, "days": LINK_DAYS}


@router.get("/approve", response_class=HTMLResponse)
def approval_page(t: str) -> HTMLResponse:
    claims = read_token(t)
    _scope(claims)
    conn = get_connection()
    try:
        ensure_not_revoked(conn, claims)
        ds_row = conn.execute("SELECT name, currency, budget_label FROM datasets WHERE id = ?", (claims["ds"],)).fetchone()
        ds_currency = (ds_row["currency"] if ds_row and ds_row["currency"] else "USD")
        drafts = _drafts(conn, claims)
        from app.close_control import locked_months
        from app.style import load_style
        locked = claims["p"] in locked_months(conn, claims["ds"])
        st_cfg = (load_style(conn, claims.get("ws")) if claims.get("ws") is not None else None) or {}
    finally:
        conn.close()
    if not ds_row:
        raise HTTPException(status_code=404, detail="This close is unavailable.")
    e = html.escape
    actions = "" if locked else """
        <div class="act">
          <button type="button" data-action="approved">Approve</button>
          <button type="button" class="ghost" data-action="changes_requested">Request changes</button>
        </div>
        <div class="note-drawer" hidden>
          <label><span>What should change?</span><textarea rows="3" maxlength="2000" required></textarea></label>
          <div class="act"><button type="button" data-send>Send request</button>
          <button type="button" class="ghost" data-cancel>Cancel</button></div>
        </div>
        <p class="error" role="alert"></p>"""
    approved = sum(d["review_status"] == "approved" for d in drafts)
    by = e(str(claims.get("by") or "Finance"))
    name = e(ds_row["name"] or "Close")
    plan = ds_row["budget_label"] or "plan"
    items = []
    for d in drafts:
        status = d["review_status"] or "pending"
        label = {"approved": "Approved", "changes_requested": "Changes requested"}.get(status, "Awaiting review")
        check = {"passed": "Numbers match the data", "failed": "A number doesn't match the data"}.get(
            d["faithfulness"], "Numbers not checked"
        )
        figures = _figure_strip(d, ds_currency, plan)
        items.append(f"""
        <article data-metric="{e(d['metric'])}" data-id="{d['id']}" data-failed="{int(d['faithfulness'] == 'failed')}"
                 data-status="{e(status)}">
          <div class="item-title"><h2>{e(d['display_name'])}</h2>
          <span class="st" role="status" aria-live="polite">{label}</span></div>
          {figures}
          <p class="narrative">{e(d['narrative'] or '')}</p>
          <p class="check">{check}</p>{actions}
        </article>""")
    progress = f"""<div class="progress"><b id="prog-pill" role="status">{approved} of {len(drafts)} approved</b>
        <progress id="prog" max="{len(drafts)}" value="{approved}" aria-label="Approved commentary"></progress>
        </div>""" if drafts else ""
    reviewer = _reviewer() if drafts else ""
    if locked:
        reviewer = '<p class="locked"><strong>This close is locked.</strong> You can read the final commentary here.</p>'
    content = f"""<div class="heading"><p class="eyebrow">{name} · {e(claims['p'])}</p>
        <h1>Review commentary</h1><p>Shared by {by}</p></div>
        <div class="review"><aside>{progress}{reviewer}</aside>
        <div class="items">{''.join(items) or '<p>There are no drafts to review for this close yet.</p>'}</div></div>"""
    return page(f"Review commentary · {ds_row['name']} · {claims['p']}", content, st_cfg)


def _reviewer() -> str:
    return """<label>Your name<input id="who" autocomplete="name" maxlength="120" required aria-describedby="who-err"></label>
        <p class="error" id="who-err" role="alert"></p>"""


def _figure_strip(row, currency: str, plan: str) -> str:
    unit = row["unit"]
    values = [("Actual", _fmt(row["value"], unit, currency))]
    if row["budget"] is not None:
        values.append((plan[:1].upper() + plan[1:], _fmt(row["budget"], unit, currency)))
        if unit in ("%", "percent") and row["value"] is not None:
            values.append(("Variance", f"{row['value'] - row['budget']:+.1f} pts"))
        elif row["budget_var_pct"] is not None:
            values.append(("Variance", f"{row['budget_var_pct']:+.1f}%"))
    elif "prior_value" in row.keys() and row["prior_value"] is not None:
        values.append(("Prior period", _fmt(row["prior_value"], unit, currency)))
    return '<dl class="fig">' + "".join(
        f"<div><dt>{html.escape(k)}</dt><dd>{html.escape(v)}</dd></div>" for k, v in values
    ) + "</dl>"


@router.post("/approve")
def approval_decision(payload: dict) -> dict:
    claims = read_token(str(payload.get("t") or ""))
    action = payload.get("action")
    who = str(payload.get("name") or "").strip()[:120]
    if action not in ("approved", "changes_requested"):
        raise HTTPException(status_code=422, detail="action must be approved or changes_requested")
    if not who:
        raise HTTPException(status_code=422, detail="Add your name")
    note = str(payload.get("note") or "").strip()[:2000] or None
    _scope(claims)
    conn = get_connection()
    try:
        ensure_not_revoked(conn, claims)
        draft = next((d for d in _drafts(conn, claims) if d["metric"] == payload.get("metric")), None)
        if draft is None:
            raise HTTPException(status_code=404, detail="No draft for that KPI in this close")
        if payload.get("report_id") is not None and payload["report_id"] != draft["id"]:
            raise HTTPException(status_code=409, detail="This draft has changed. Reload to review the latest version.")
        ensure_report_unlocked(conn, draft["id"])
        if action == "approved":
            ensure_units_confirmed(conn, claims["ds"])
            review_svc.ensure_approvable(conn, draft["id"], note)
        review_svc.set_status(conn, draft["id"], action)
        if note:
            fb_action = "accepted" if action == "approved" else "rejected"
            conn.execute("INSERT INTO feedback (report_id, action, reason, user_email) VALUES (?, ?, ?, ?)",
                         (draft["id"], fb_action, note, f"{who} (via link)"))
            conn.commit()
        audit.record(conn, action, "report", draft["id"], actor_email=f"{who} (via approval link)",
                     summary={"note": note, "period": claims["p"], "link_sent_by": claims.get("by"),
                              "link_sent_at": claims.get("iat")})
    finally:
        conn.close()
    return {"metric": draft["metric"], "review_status": action}


def _fmt(v, unit, currency: str = "USD") -> str:
    if v is None:
        return "–"
    u = (unit or "USD").lower()
    if u in ("%", "percent"):
        return f"{v:.1f}%"
    if u in ("count", "number"):
        return f"{v:,.0f}"
    if u == "days":
        return f"{v:.0f} days"
    from app.currency import symbol
    mark = symbol(currency or "USD")
    amount = f"{abs(v):,.2f}".removesuffix(".00")
    return ("−" if v < 0 else "") + mark + amount


# ---- Async Stakeholder Variance Q&A (/explain magic links) ----
_EXPLAIN_AUD = "closebrief-explain"


def make_explain_token(workspace_id, dataset_id: int, period: str, metric: str,
                       by: str, question: str = "") -> tuple[str, int]:
    now = int(time.time())
    exp = now + LINK_DAYS * 86400
    token = jwt.encode(
        {"aud": _EXPLAIN_AUD, "ws": workspace_id, "ds": dataset_id, "p": period,
         "m": metric, "q": (question or "")[:400], "by": by, "exp": exp, "iat": now},
        _secret(),
        algorithm="HS256",
    )
    return token, exp


def read_explain_token(token: str) -> dict:
    try:
        return jwt.decode(token, _secret(), algorithms=["HS256"], audience=_EXPLAIN_AUD)
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=410, detail="This explanation link has expired. Ask for a new one.") from exc
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=404, detail="This explanation link isn't valid.") from exc


@router.post("/close/explain-link")
def explain_link(payload: dict, user: CurrentUser = Depends(require_write)) -> dict:
    """Create a 7-day accountless link asking a department head or client founder
    to explain one flagged KPI variance. Their reply saves straight into the
    workspace's Context Library for that close."""
    metric = str((payload or {}).get("metric") or "").strip()
    period = str((payload or {}).get("period") or "").strip()
    question = str((payload or {}).get("question") or "").strip()[:400]
    if not metric or len(period) != 7:
        raise HTTPException(status_code=422, detail="metric and month period (YYYY-MM) are required")
    conn = get_connection()
    try:
        ds = active_dataset_id(conn)
        if ds is None:
            raise HTTPException(status_code=409, detail="No dataset open")
        token, exp = make_explain_token(current_workspace(), ds, period, metric, user.email or user.id, question)
        audit.record(conn, "explain_link", "close", ds, actor_id=user.id, actor_email=user.email,
                     summary={"metric": metric, "period": period, "days": LINK_DAYS})
    finally:
        conn.close()
    return {"url": f"{settings.app_base_url.rstrip('/')}/explain?t={token}", "expires_at": exp, "days": LINK_DAYS}


@router.get("/explain", response_class=HTMLResponse)
def explain_page(t: str) -> HTMLResponse:
    claims = read_explain_token(t)
    _scope(claims)
    conn = get_connection()
    try:
        ds_row = conn.execute("SELECT name, currency, budget_label FROM datasets WHERE id = ?", (claims["ds"],)).fetchone()
        ds_currency = (ds_row["currency"] if ds_row and ds_row["currency"] else "USD")
        fact_row = conn.execute(
            """SELECT COALESCE(NULLIF(k.display_name, ''), m.name) AS name,
                      COALESCE(k.unit, m.unit) AS unit, cf.value, cf.prior_value, mv.budget,
                      cf.mom_pct, cf.budget_var_abs, cf.budget_var_pct
               FROM metrics m
               LEFT JOIN kpi_configs k ON k.dataset_id = m.dataset_id AND k.source_metric = m.name
               LEFT JOIN computed_facts cf ON cf.metric_id = m.id AND cf.period = ?
               LEFT JOIN metric_values mv ON mv.metric_id = m.id AND mv.period = cf.period
               WHERE m.dataset_id = ? AND m.name = ?""",
            (claims["p"], claims["ds"], claims["m"]),
        ).fetchone()
        from app.close_control import locked_months
        locked = claims["p"] in locked_months(conn, claims["ds"])
        from app.style import load_style
        st_cfg = (load_style(conn, claims.get("ws")) if claims.get("ws") is not None else None) or {}
    finally:
        conn.close()
    if not ds_row or not fact_row:
        raise HTTPException(status_code=404, detail="This metric is unavailable.")
    e = html.escape
    metric = e(fact_row["name"])
    by = e(str(claims.get("by") or "Finance"))
    figures = _figure_strip(fact_row, ds_currency, ds_row["budget_label"] or "plan")
    question = e(claims.get("q") or "What changed this period, and why?")
    form = f"""<form id="f">
        {_reviewer()}
        <label>Your explanation<textarea id="body" rows="6" required maxlength="5000"
            placeholder="Describe the business reason for the change."></textarea></label>
        <label class="chk"><input type="checkbox" id="ongoing"> Apply this explanation to future closes too</label>
        <button type="submit" id="btn">Send explanation to Finance</button>
        <p id="st" role="status" tabindex="-1"></p>
    </form>"""
    if locked:
        form = '<p class="locked"><strong>This close is locked.</strong> Ask the sender to reopen it before adding a note.</p>'
    content = f"""<div class="heading"><p class="eyebrow">{e(ds_row['name'] or 'Close')} · {e(claims['p'])}</p>
        <h1>{metric}</h1><p>Variance explanation requested by {by}</p></div>
        <div class="explain"><section>{figures}<h2>Question from {by}</h2>
        <p class="narrative">{question}</p></section>{form}</div>"""
    return page(f"Explain variance · {fact_row['name']} · {claims['p']}", content, st_cfg)


@router.post("/explain")
def explain_submit(payload: dict) -> dict:
    claims = read_explain_token(str((payload or {}).get("t") or ""))
    who = str((payload or {}).get("name") or "").strip()[:120]
    body = str((payload or {}).get("body") or "").strip()[:5000]
    ongoing = bool((payload or {}).get("ongoing", False))
    if not who or not body:
        raise HTTPException(status_code=422, detail="name and explanation body are required")
    _scope(claims)
    from app.close_control import ensure_note_unlocked
    from app.context.store import ContextStore
    from app.deps import shared_cache, shared_embedder, shared_vector_store
    from app.schemas import ContextDocIn

    conn = get_connection()
    try:
        effective_until = "ongoing" if ongoing else None
        ensure_note_unlocked(conn, [claims["ds"]], claims["p"], effective_until, "event_note")
        store = ContextStore(conn, shared_embedder(), shared_vector_store())
        title = f"{claims['m']} ({claims['p']}) — {who}"
        added = store.add(
            ContextDocIn(
                type="event_note",
                title=title[:140],
                body=f"{body} (Submitted by {who} via link)",
                metric_tags=[claims["m"]],
                effective_date=claims["p"],
                effective_until=effective_until,
                scope="dataset",
            ),
            dataset_id=claims["ds"],
        )
        audit.record(conn, "explain_submitted", "context", added.id,
                     actor_email=f"{who} (via explain link)",
                     workspace_id=claims.get("ws"),
                     summary={"metric": claims["m"], "period": claims["p"], "ongoing": ongoing})
    finally:
        conn.close()
    shared_cache().bump_namespace()
    return {"doc_id": added.id, "metric": claims["m"], "period": claims["p"], "saved": True}
