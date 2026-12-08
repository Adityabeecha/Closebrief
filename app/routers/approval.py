# ruff: noqa: E501  (the review page is one HTML template)
"""A manager or controller approves a close from a link, without an account.

The analyst creates a signed link for one close (POST /close/approval-link). Whoever
opens it sees that close's drafts with their figures and can approve them or request
changes with a note; nothing else in the workspace is reachable. The link expires after
7 days, and every decision is recorded with the name the reviewer gives and "via link".
"""

from __future__ import annotations

import html
import json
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
        """SELECT gr.id, m.name AS metric, COALESCE(k.unit, m.unit) AS unit, gr.narrative, gr.review_status,
                  gr.faithfulness, cf.value, cf.budget_var_pct, cf.budget_var_abs
           FROM generated_reports gr JOIN metrics m ON m.id = gr.metric_id
           LEFT JOIN kpi_configs k ON k.dataset_id = m.dataset_id AND k.source_metric = m.name
           LEFT JOIN computed_facts cf ON cf.metric_id = m.id AND cf.period = gr.period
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
        ds_row = conn.execute("SELECT name, currency FROM datasets WHERE id = ?", (claims["ds"],)).fetchone()
        ds_currency = (ds_row["currency"] if ds_row and ds_row["currency"] else "USD")
        drafts = _drafts(conn, claims)
        from app.close_control import locked_months
        locked = claims["p"] in locked_months(conn, claims["ds"])
    finally:
        conn.close()
    e = html.escape
    act = "" if locked else ('<div class="act"><button onclick="decide(this,`approved`)">Approve</button>'
                             '<button class="ghost" onclick="decide(this,`changes_requested`)">Request changes</button></div>')
    items = "".join(
        f'''<article data-metric="{e(d["metric"])}" data-failed="{int(d["faithfulness"] == "failed")}"><h3>{e(d["metric"])}<span class="st {e(d["review_status"] or "pending")}">
        {"Approved" if d["review_status"] == "approved" else "Changes requested" if d["review_status"] == "changes_requested" else "Waiting for you"}</span></h3>
        <p class="fig">{e(_fmt(d["value"], d["unit"], ds_currency))}{f" · {d['budget_var_pct']:+.1f}% vs plan" if d["budget_var_pct"] is not None and d["unit"] != "%" else ""}
        {" · Numbers match the data" if d["faithfulness"] == "passed" else " · A number doesn't match the data"}</p>
        <p>{e(d["narrative"] or "")}</p>
        {act}</article>'''
        for d in drafts) or "<p>No commentary has been drafted for this close yet.</p>"
    title = f"{e(ds_row['name'] if ds_row else 'Close')} · {e(claims['p'])}"
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Approve commentary · {title}</title>
<link rel="icon" type="image/svg+xml" href="/vendor/brand/favicon.svg">
<link rel="stylesheet" href="/theme.css">
<style>body{{font-family:var(--font-sans,system-ui,-apple-system,sans-serif);max-width:760px;margin:0 auto;padding:28px 16px;color:var(--text,#0b1220);background:var(--bg,#fbfcfd)}}
h1{{font-size:24px;letter-spacing:-.025em;margin:0 0 6px}}.sub{{color:var(--text-3,#596579);margin:0 0 20px;font-size:14px}}article{{background:var(--surface,#fff);border:1px solid var(--border,#e6e9ef);border-radius:12px;padding:16px 18px;margin-bottom:12px}}
h3{{margin:0 0 6px;font-size:16px;display:flex;justify-content:space-between;align-items:center;gap:8px}}.st{{font-size:12px;font-weight:600;color:#a1450a}}.st.approved{{color:#047857}}.st.err{{color:#c8281c}}
.fig{{font-family:var(--font-mono,monospace);font-variant-numeric:tabular-nums;color:var(--text-3,#596579);font-size:13px;margin:0 0 10px}}.act{{display:flex;gap:8px;margin-top:12px}}button{{font:inherit;font-size:13px;font-weight:600;padding:8px 14px;border-radius:8px;border:1px solid #047857;background:#047857;color:#fff;cursor:pointer}}
button.ghost{{background:transparent;color:#047857}}button:disabled{{opacity:.5;cursor:not-allowed}}label{{display:block;margin:0 0 16px;font-size:14px;font-weight:600}}input{{font:inherit;font-weight:400;padding:8px 10px;border:1px solid var(--border,#d0d5dd);border-radius:8px;width:280px;max-width:100%;margin-left:8px}}</style></head>
<body><h1>Approve commentary</h1><p class="sub">{title} · shared by {e(str(claims.get('by') or ''))}. Figures are computed in code; check the words.</p>
{'<p class="sub" style="color:#a1450a"><b>This close is locked.</b> Its commentary is final, so it can only be read here.</p>' if locked else '<label>Your name <input id="who" placeholder="e.g. Priya, FP&amp;A manager" autocomplete="name"></label>'}{items}
<script>const T={json.dumps(t)};
async function decide(btn,action){{const who=document.getElementById('who').value.trim();const art=btn.closest('article');const st=art.querySelector('.st');
 if(!who){{st.textContent='Enter your name above first';st.className='st err';document.getElementById('who').focus();return;}}
 let note=null;if(action==='changes_requested'){{note=prompt('What should change?');if(!note)return;}}
 else if(art.dataset.failed==='1'){{note=prompt("A number in this draft doesn't match the data. Why is it right?");if(!note)return;}}
 btn.disabled=true;
 try{{
  const r=await fetch('/approve',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{t:T,name:who,metric:art.dataset.metric,action,note}})}});
  if(r.ok){{st.textContent=action==='approved'?'Approved':'Changes requested';st.className='st '+action;}}
  else{{let msg='Failed';try{{msg=(await r.json()).detail||msg;}}catch{{}}st.textContent=msg;st.className='st err';}}
 }}catch{{st.textContent='Network error — please try again';st.className='st err';}}
 finally{{btn.disabled=false;}}}}</script></body></html>"""
    return HTMLResponse(page, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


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
    a = abs(v)
    s = f"{mark}{a / 1e9:.2f}B" if a >= 1e9 else f"{mark}{a / 1e6:.2f}M" if a >= 1e6 else f"{mark}{a / 1e3:.0f}K" if a >= 1e3 else f"{mark}{a:,.0f}"
    return ("-" if v < 0 else "") + s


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
        ds_row = conn.execute("SELECT name, currency FROM datasets WHERE id = ?", (claims["ds"],)).fetchone()
        ds_currency = (ds_row["currency"] if ds_row and ds_row["currency"] else "USD")
        fact_row = conn.execute(
            """SELECT m.name, COALESCE(k.unit, m.unit) AS unit, cf.value, cf.prior_value,
                      cf.mom_pct, cf.budget_var_abs, cf.budget_var_pct
               FROM metrics m
               LEFT JOIN kpi_configs k ON k.dataset_id = m.dataset_id AND k.source_metric = m.name
               LEFT JOIN computed_facts cf ON cf.metric_id = m.id AND cf.period = ?
               WHERE m.dataset_id = ? AND m.name = ?""",
            (claims["p"], claims["ds"], claims["m"]),
        ).fetchone()
    finally:
        conn.close()
    e = html.escape
    metric = e(claims["m"])
    period = e(claims["p"])
    ds_name = e(ds_row["name"] if ds_row else "Close")
    val_txt = _fmt(fact_row["value"], fact_row["unit"], ds_currency) if fact_row else "—"
    var_txt = ""
    if fact_row and fact_row["budget_var_pct"] is not None:
        var_txt = f" · {fact_row['budget_var_pct']:+.1f}% vs plan"
    elif fact_row and fact_row["mom_pct"] is not None:
        var_txt = f" · {fact_row['mom_pct']:+.1f}% MoM"
    question_html = f'<p class="qbox"><b>Question from {e(str(claims.get("by") or "Finance"))}:</b> {e(claims["q"])}</p>' if claims.get("q") else ""
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Explain variance · {metric} · {period}</title>
<link rel="icon" type="image/svg+xml" href="/vendor/brand/favicon.svg">
<link rel="stylesheet" href="/theme.css">
<style>body{{font-family:var(--font-sans,system-ui,sans-serif);max-width:640px;margin:0 auto;padding:32px 16px;color:var(--text,#0b1220);background:var(--bg,#fbfcfd)}}
.card{{background:var(--surface,#fff);border:1px solid var(--border,#e6e9ef);border-radius:14px;padding:22px 24px}}
h1{{font-size:22px;letter-spacing:-.025em;margin:0 0 6px}}.sub{{color:var(--text-3,#596579);font-size:14px;margin:0 0 18px}}
.fig{{font-family:var(--font-mono,monospace);font-variant-numeric:tabular-nums;font-size:15px;font-weight:600;background:var(--surface-2,#f8fafc);border:1px solid var(--border,#e6e9ef);border-radius:10px;padding:12px 14px;margin:0 0 16px}}
.qbox{{background:#fff6e5;color:#7a3e00;border-radius:10px;padding:10px 14px;font-size:14px;margin:0 0 16px}}
label{{display:block;font-size:13px;font-weight:600;margin:0 0 12px}}input[type=text],textarea{{display:block;width:100%;margin-top:5px;font:inherit;font-weight:400;padding:9px 11px;border:1px solid var(--border,#d0d5dd);border-radius:8px;box-sizing:border-box}}
textarea{{min-height:100px;resize:vertical}}.chk{{display:flex;align-items:center;gap:8px;font-weight:500;margin:12px 0 18px}}
button{{font:inherit;font-size:14px;font-weight:600;padding:9px 16px;border-radius:8px;border:1px solid #047857;background:#047857;color:#fff;cursor:pointer}}
button:disabled{{opacity:.5;cursor:not-allowed}}#st{{margin-top:12px;font-size:14px;font-weight:600}}.ok{{color:#047857}}.err{{color:#c8281c}}</style></head>
<body><div class="card"><h1>Explain {metric} ({period})</h1><p class="sub">{ds_name} · requested by {e(str(claims.get('by') or 'Finance'))}. No account needed.</p>
<div class="fig">{metric}: {e(val_txt)}{e(var_txt)}</div>{question_html}
<form id="f"><label>Your name<input type="text" id="who" required placeholder="e.g. Alex, Head of Engineering" autocomplete="name"></label>
<label>What drove this movement?<textarea id="body" required placeholder="2-3 sentences on the business reason (e.g. annual AWS renewal, 3 new enterprise hires)…"></textarea></label>
<label class="chk"><input type="checkbox" id="ongoing"> This is an ongoing driver (applies to future closes too)</label>
<button type="submit" id="btn">Send explanation to Finance</button><div id="st"></div></form></div>
<script>const T={json.dumps(t)};
document.getElementById('f').addEventListener('submit',async ev=>{{ev.preventDefault();const btn=document.getElementById('btn'),st=document.getElementById('st');
 btn.disabled=true;st.textContent='Saving…';st.className='';
 try{{const r=await fetch('/explain',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{t:T,name:document.getElementById('who').value.trim(),body:document.getElementById('body').value.trim(),ongoing:document.getElementById('ongoing').checked}})}});
  if(r.ok){{st.textContent='Saved to CloseBrief Context Library. Thank you!';st.className='ok';document.getElementById('f').reset();}}
  else{{let msg='Could not save';try{{msg=(await r.json()).detail||msg;}}catch{{}}st.textContent=msg;st.className='err';}}
 }}catch{{st.textContent='Network error — please try again';st.className='err';}}
 finally{{btn.disabled=false;}}}});</script></body></html>"""
    return HTMLResponse(page, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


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
