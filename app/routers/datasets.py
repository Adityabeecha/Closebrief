"""HTTP routes moved from app.main: datasets."""

import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Response

from app.api import require_read, require_write  # noqa: E402
from app.auth import DEMO_USER, CurrentUser
from app.compute.aggregate import (
    GRANULARITIES,
    period_key,
    sort_key,
)
from app.currency import validate_currency
from app.datasets import (
    _scope_pred,
    active_dataset_id,
    dataset_metadata,
    delete_dataset,
    display_metadata,
    is_demo_scope,
    list_datasets,
    set_active,
)
from app.db import get_connection
from app.deps import shared_cache
from app.domains import get_domain, registry
from app.import_receipts import list_receipts
from app.routers.facts import build_facts

router = APIRouter()


@router.get("/datasets/{dataset_id}/receipts")
def dataset_receipts(dataset_id: int, _: CurrentUser = Depends(require_read)) -> list[dict]:
    conn = get_connection()
    try:
        if conn.execute(f"SELECT id FROM datasets WHERE id = ? AND {_scope_pred()}", (dataset_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail=f"Dataset {dataset_id} not found")
        return list_receipts(conn, dataset_id)
    finally:
        conn.close()


@router.get("/datasets")
def get_datasets(_: CurrentUser = Depends(require_read)) -> dict:
    """All datasets + which is active, for the dashboard's dataset switcher."""
    conn = get_connection()
    try:
        datasets = list_datasets(conn)
        active = next((d for d in datasets if d["is_active"]), None)
        return {"datasets": datasets, "active_id": active["id"] if active else None, **display_metadata(active)}
    finally:
        conn.close()


@router.post("/datasets/{dataset_id}/activate")
def activate_dataset(dataset_id: int, user: CurrentUser = Depends(require_read)) -> dict:
    # Switching dataset is navigation. The browser sends X-Dataset-Id on every
    # request, so the switch itself lives client-side. Writers also store it as
    # their default for the next visit; read-only sessions (demo, guests) only
    # validate, so one visitor can never change what other visitors see.
    conn = get_connection()
    try:
        exists = conn.execute(
            f"SELECT 1 FROM datasets WHERE id = ? AND {_scope_pred()}", (dataset_id,)
        ).fetchone()
        if not exists:
            raise HTTPException(status_code=404, detail=f"Dataset {dataset_id} not found")
        metadata = dataset_metadata(conn, dataset_id)
        if user.role in ("analyst", "admin"):
            set_active(conn, dataset_id)
    finally:
        conn.close()
    return {"active_id": dataset_id, **metadata}


@router.patch("/datasets/{dataset_id}")
def rename_dataset(dataset_id: int, payload: dict, user: CurrentUser = Depends(require_write)) -> dict:
    """Rename a dataset and/or set its analytics domain or currency."""
    name = payload.get("name")
    domain = payload.get("domain")
    if "fiscal_year_start" in payload and (type(payload["fiscal_year_start"]) is not int or not 1 <= payload["fiscal_year_start"] <= 12):
        raise HTTPException(status_code=422, detail="fiscal_year_start must be an integer from 1 to 12")
    if "reason_threshold_pct" in payload:
        t = payload["reason_threshold_pct"]
        if type(t) not in (int, float) or not 1 <= t <= 100:
            raise HTTPException(status_code=422, detail="reason_threshold_pct must be a number from 1 to 100")
    if "reason_threshold_abs" in payload:
        f = payload["reason_threshold_abs"]
        if f is not None and (type(f) not in (int, float) or f < 0):
            raise HTTPException(status_code=422, detail="reason_threshold_abs must be a number of at least 0, or null")
    if "currency" in payload:
        try:
            validate_currency(payload["currency"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    if "amount_scale" in payload and payload["amount_scale"] not in (1, 1000, 1_000_000):
        raise HTTPException(status_code=422, detail="amount_scale must be 1, 1000 or 1000000")
    import re
    _safe_label_re = re.compile(r"^[\w\s\-/.()&+%]+$")
    for key in ("budget_label", "forecast_label"):
        if key in payload and payload[key] is not None:
            if not isinstance(payload[key], str) or len(payload[key].strip()) > 40:
                raise HTTPException(status_code=422, detail=f"{key} must be text of up to 40 characters")
            cleaned_label = payload[key].strip()
            if cleaned_label and not _safe_label_re.match(cleaned_label):
                raise HTTPException(
                    status_code=422,
                    detail=f"{key} contains disallowed characters; use letters, numbers, spaces, or - / . ( ) & + %",
                )
    if domain is not None and not registry.has(domain):
        raise HTTPException(status_code=422, detail=f"Unknown domain: {domain}")
    conn = get_connection()
    try:
        from app.close_control import ensure_no_locked_closes

        existing_ds = conn.execute(
            f"SELECT amount_scale, currency, fiscal_year_start FROM datasets WHERE id = ? AND {_scope_pred()}",
            (dataset_id,),
        ).fetchone()
        if existing_ds is None:
            raise HTTPException(status_code=404, detail=f"Dataset {dataset_id} not found")
        if (
            ("amount_scale" in payload and int(payload["amount_scale"]) != int(existing_ds["amount_scale"] or 1))
            or ("currency" in payload and payload["currency"] != existing_ds["currency"])
            or ("fiscal_year_start" in payload and int(payload["fiscal_year_start"]) != int(existing_ds["fiscal_year_start"] or 1))
        ):
            ensure_no_locked_closes(conn, dataset_id, "change dataset scale, currency, or fiscal year")
        if name:
            conn.execute("UPDATE datasets SET name = ? WHERE id = ?", (name.strip()[:120], dataset_id))
        if domain is not None:
            conn.execute("UPDATE datasets SET domain = ? WHERE id = ?", (domain, dataset_id))
        if "currency" in payload:
            conn.execute("UPDATE datasets SET currency = ? WHERE id = ?", (payload["currency"], dataset_id))
        if "fiscal_year_start" in payload:
            conn.execute("UPDATE datasets SET fiscal_year_start = ? WHERE id = ?", (payload["fiscal_year_start"], dataset_id))
        if "amount_scale" in payload:   # a file 'in thousands' imported as units, fixed in place
            from app import audit
            from app.compute import derived as derived_metrics
            from app.ingestion.scale import rescale_dataset
            before = conn.execute("SELECT amount_scale FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
            changed = rescale_dataset(conn, dataset_id, payload["amount_scale"])
            # Choosing a scale, even the current one, is the confirmation; the log says who and when.
            conn.execute("UPDATE datasets SET units_confirmed = ? WHERE id = ?", (True, dataset_id))
            conn.commit()
            if changed:
                derived_metrics.refresh(conn, dataset_id)
            audit.record(conn, "units_confirmed", "dataset", dataset_id, actor_id=user.id, actor_email=user.email,
                         summary={"from": int((before and before["amount_scale"]) or 1),
                                  "to": payload["amount_scale"], "kpis_rescaled": changed})
        for key in ("budget_label", "forecast_label"):
            if key in payload:   # "prior year", "non-GAAP", "guidance": what the comparison is
                label = (payload[key] or "").strip() or None
                conn.execute(f"UPDATE datasets SET {key} = ? WHERE id = ?", (label, dataset_id))
        if "reason_threshold_pct" in payload:
            conn.execute("UPDATE datasets SET reason_threshold_pct = ? WHERE id = ?",
                         (float(payload["reason_threshold_pct"]), dataset_id))
        if "reason_threshold_abs" in payload:
            f = payload["reason_threshold_abs"]
            conn.execute("UPDATE datasets SET reason_threshold_abs = ? WHERE id = ?",
                         (None if f is None or f == 0 else float(f), dataset_id))
        conn.commit()
        metadata = dataset_metadata(conn, dataset_id)
    finally:
        conn.close()
    shared_cache().bump_namespace()
    return {"id": dataset_id, "name": name, "domain": domain, **metadata}


@router.delete("/datasets/{dataset_id}", status_code=204)
def remove_dataset(dataset_id: int, _: CurrentUser = Depends(require_write)) -> None:
    from app.close_control import ensure_no_locked_closes

    conn = get_connection()
    try:
        if conn.execute(f"SELECT 1 FROM datasets WHERE id = ? AND {_scope_pred()}", (dataset_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail=f"Dataset {dataset_id} not found")
        ensure_no_locked_closes(conn, dataset_id, "delete this dataset")
        ok = delete_dataset(conn, dataset_id)
    finally:
        conn.close()
    if not ok:
        raise HTTPException(status_code=404, detail=f"Dataset {dataset_id} not found")
    shared_cache().bump_namespace()


def _periods(conn, ds: int, granularity: str, fiscal_start: int) -> list[str]:
    rows = conn.execute(
        """
        SELECT DISTINCT cf.period FROM computed_facts cf
        JOIN metrics m ON m.id = cf.metric_id
        WHERE m.dataset_id = ?
        """,
        (ds,),
    ).fetchall()
    keys = {period_key(r["period"], granularity, fiscal_start) for r in rows}
    return sorted(keys, key=lambda key: sort_key(key, fiscal_start))


@router.get("/periods")
def list_periods(granularity: str = "month", _: CurrentUser = Depends(require_read)) -> list[str]:
    """Period keys the active dataset covers at the given granularity
    (month=YYYY-MM, quarter=YYYY-Qn, year=YYYY), oldest to newest."""
    if granularity not in GRANULARITIES:
        raise HTTPException(status_code=422, detail=f"granularity must be one of {GRANULARITIES}")
    conn = get_connection()
    try:
        ds = active_dataset_id(conn)
        if ds is None:
            return []
        fiscal_start = dataset_metadata(conn, ds)["fiscal_year_start"]
        return _periods(conn, ds, granularity, fiscal_start)
    finally:
        conn.close()


# Only the read-only sample's latest month is reusable. Always authenticate
# and resolve the scoped catalog first, even on a hit. No customer responses
# enter this process-local cache. A reseed or a changed catalog row misses.
_demo_starts: dict[int, tuple[float, dict, dict]] = {}
_demo_lock = threading.Lock()


@router.get("/dashboard/start")
def dashboard_start(response: Response, granularity: str = "month", period: str | None = None,
                    user: CurrentUser = Depends(require_read)) -> dict:
    """One trip for the dataset switcher, domain, period options and initial cards."""
    if granularity not in GRANULARITIES:
        raise HTTPException(status_code=422, detail=f"granularity must be one of {GRANULARITIES}")
    response.headers["Cache-Control"] = "private, no-store"
    conn = get_connection()
    try:
        datasets = list_datasets(conn)
        active = next((d for d in datasets if d["is_active"]), None)
        ds = active["id"] if active else None
        meta = display_metadata(active)
        domain = get_domain(active["domain"] if active else "fpa")
        catalog = {"datasets": datasets, "active_id": ds, **meta, "domain_info": {**domain.public(), **meta}}
        if ds is None:
            return {**catalog, "periods": [], "period": None, "facts": []}
        reusable = user is DEMO_USER and is_demo_scope() and granularity == "month" and not period
        if reusable:
            with _demo_lock:
                cached = _demo_starts.get(ds)
                if cached and time.monotonic() < cached[0] and active == cached[1]:
                    return {**catalog, **cached[2]}
        periods = _periods(conn, ds, granularity, meta["fiscal_year_start"])
        selected = period if period in periods else (periods[-1] if periods else None)
        facts = build_facts(conn, ds, selected, granularity, user, metadata=meta) if selected else []
        initial = {"periods": periods, "period": selected, "facts": facts}
        if reusable and facts:
            with _demo_lock:
                if ds not in _demo_starts and len(_demo_starts) >= 4:
                    _demo_starts.pop(next(iter(_demo_starts)))
                _demo_starts[ds] = (time.monotonic() + 120, active, initial)
        return {**catalog, **initial}
    finally:
        conn.close()
