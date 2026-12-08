"""Notification channel configs (email / Slack / webhook) + a delivery test.

Admin-only. The rich Slack/email payloads live in app/notifications/*."""

import json

from fastapi import APIRouter, Depends, HTTPException

from app.api import CurrentUser, require_write, require_ws_admin
from app.datasets import current_workspace
from app.db import get_connection
from app.notifications.channels import NotificationError, make_channel
from app.notifications.scheduler import list_configs as notif_list_configs

router = APIRouter(tags=["notifications"])


def _mask_url(url: str) -> str:
    from urllib.parse import urlparse
    if not isinstance(url, str) or not url.strip():
        return ""
    parsed = urlparse(url)
    tail = url[-4:] if len(url) > 12 else ""
    if parsed.scheme and parsed.netloc:
        return f"{parsed.scheme}://{parsed.netloc}/…{tail}"
    return "…" + tail


@router.get("/notifications/configs")
def list_notification_configs(_: CurrentUser = Depends(require_ws_admin)) -> list[dict]:
    conn = get_connection()
    try:
        rows = notif_list_configs(conn, current_workspace())
        for r in rows:
            cfg = dict(r.get("config") or {})
            for secret_key in ("webhook_url", "url"):
                if cfg.get(secret_key):
                    cfg[secret_key] = _mask_url(cfg[secret_key])
            r["config"] = cfg
        return rows
    finally:
        conn.close()


@router.post("/notifications/configs", status_code=201)
def create_notification_config(payload: dict, _: CurrentUser = Depends(require_ws_admin)) -> dict:
    channel = payload.get("channel")
    if channel not in ("email", "slack", "webhook"):
        raise HTTPException(status_code=422, detail="channel must be email|slack|webhook")
    config = payload.get("config") or {}
    # Use a Python bool: psycopg maps it to Postgres BOOLEAN, sqlite3 to 0/1.
    enabled = bool(payload.get("enabled", True))
    conn = get_connection()
    try:
        new_id = conn.execute(
            "INSERT INTO notification_configs (channel, config, enabled, workspace_id) VALUES (?, ?, ?, ?) RETURNING id",
            (channel, json.dumps(config), enabled, current_workspace()),
        ).fetchone()["id"]
        conn.commit()
        return {"id": new_id, "channel": channel, "config": config, "enabled": bool(enabled)}
    finally:
        conn.close()


@router.put("/notifications/{config_id}")
def update_notification_config(config_id: int, payload: dict, _: CurrentUser = Depends(require_ws_admin)) -> dict:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id FROM notification_configs WHERE id = ? AND workspace_id IS ?", (config_id, current_workspace())
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="config not found")
        config = payload.get("config")
        enabled = payload.get("enabled")
        if config is not None:
            conn.execute(
                "UPDATE notification_configs SET config = ? WHERE id = ? AND workspace_id IS ?",
                (json.dumps(config), config_id, current_workspace()),
            )
        if enabled is not None:
            conn.execute(
                "UPDATE notification_configs SET enabled = ? WHERE id = ? AND workspace_id IS ?",
                (bool(enabled), config_id, current_workspace()),
            )
        conn.commit()
        return {"id": config_id, "updated": True}
    finally:
        conn.close()


@router.delete("/notifications/{config_id}", status_code=204)
def delete_notification_config(config_id: int, _: CurrentUser = Depends(require_ws_admin)) -> None:
    conn = get_connection()
    try:
        conn.execute("DELETE FROM notification_configs WHERE id = ? AND workspace_id IS ?", (config_id, current_workspace()))
        conn.commit()
    finally:
        conn.close()


@router.post("/notifications/test/{config_id}")
def test_notification_config(config_id: int, _: CurrentUser = Depends(require_ws_admin)) -> dict:
    """Send a sample anomaly alert through one config to verify delivery."""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT channel, config FROM notification_configs WHERE id = ? AND workspace_id IS ?", (config_id, current_workspace())
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="config not found")
        sample = [{
            "metric": "Net Revenue", "period": "2025-03",
            "value": "$5.33M", "delta": "+27.6% vs plan",
            "narrative": "This is a Closebrief test notification.",
        }]
        try:
            make_channel(row["channel"], json.loads(row["config"] or "{}")).send_anomaly_alert(sample)
        except NotificationError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        except Exception as e:  # noqa: BLE001 - surface delivery failures to the caller
            raise HTTPException(status_code=502, detail=f"Delivery failed: {e}") from e
        return {"ok": True}
    finally:
        conn.close()


@router.get("/digest/recipients")
def digest_recipients(_: CurrentUser = Depends(require_write)) -> list[dict]:
    """Safe preview of the current workspace's digest delivery targets."""
    conn = get_connection()
    try:
        recipients = []
        for cfg in notif_list_configs(conn, current_workspace()):
            config, channel = cfg["config"], cfg["channel"]
            events = config.get("events")
            if not cfg["enabled"] or (events and "digest_generated" not in events):
                continue
            if channel == "email":
                to = config.get("recipients") or []
                # A single address may be stored as a string; joining it would split it into characters.
                label = to if isinstance(to, str) else ", ".join(str(x) for x in to)
            elif channel in ("slack", "teams", "webhook"):
                key = "url" if channel == "webhook" else "webhook_url"
                url = config.get(key) or ""
                # The last 4 characters only, and none of a URL too short for that to stay vague.
                label = f"{channel.capitalize()} webhook" + (f" (…{url[-4:]})" if len(url) >= 16 else "")
            else:
                label = channel
            recipients.append({"id": cfg["id"], "channel": channel, "label": label})
        return recipients
    finally:
        conn.close()
