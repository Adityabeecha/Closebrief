"""Materialize custom/derived KPIs (v5.0).

A derived metric is a formula over other metrics. We evaluate it per period from
the base metrics' computed values and write the result into metric_values, so a
follow-up compute_and_store gives the derived KPI the full deterministic
treatment (deltas, trend, anomaly) — and any narrative about it passes the
faithfulness guard, because its value was computed here, not by the LLM.
"""

from __future__ import annotations

import sqlite3

from app.compute.formula import FormulaError, evaluate, referenced_metrics, validate
from app.datasets import get_or_create_metric, mark_data_changed


def create_derived_metric(conn: sqlite3.Connection, dataset_id: int, name: str, formula: str,
                          unit: str = "USD", category: str = "Derived",
                          direction_good: str = "up") -> int:
    """Validate the formula against the dataset's metrics, store it, and select it
    as a KPI. Caller runs materialize + compute to populate values."""
    refs = validate(formula)   # raises FormulaError on bad syntax / no refs
    have = {r["name"] for r in conn.execute(
        "SELECT name FROM metrics WHERE dataset_id = ?", (dataset_id,)).fetchall()}
    missing = [r for r in refs if r not in have]
    if name in have:
        raise FormulaError("A metric with this name already exists")
    if missing:
        raise FormulaError(f"Formula references unknown metric(s): {', '.join(missing)}")

    cur = conn.execute(
        """INSERT INTO derived_metrics (dataset_id, name, formula, unit, category, direction_good)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (dataset_id, name, formula, unit, category, direction_good),
    )
    did = int(cur.lastrowid)
    # Register it as a metric + a board KPI so it renders like any other. Propagate
    # unit/category/direction onto the metrics row too, so generation (which reads
    # m.unit) sees the real unit and a %-KPI narrative passes the faithfulness guard.
    get_or_create_metric(conn, dataset_id, name)
    conn.execute(
        "UPDATE metrics SET unit = ?, category = ?, direction_good = ? WHERE dataset_id = ? AND name = ?",
        (unit, category, direction_good, dataset_id, name),
    )
    conn.execute(
        """INSERT INTO kpi_configs (dataset_id, source_metric, display_name, category, unit, direction_good)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(dataset_id, source_metric) DO NOTHING""",
        (dataset_id, name, name, category, unit, direction_good),
    )
    conn.commit()
    return did


def list_derived_metrics(conn, dataset_id: int) -> list[dict]:
    rows = conn.execute(
        """SELECT id, name, formula, unit, category, direction_good
           FROM derived_metrics WHERE dataset_id = ? ORDER BY name""",
        (dataset_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def update_derived_metric(conn, dataset_id: int, derived_id: int, *,
                          formula: str | None = None, unit: str | None = None,
                          category: str | None = None, direction_good: str | None = None) -> dict | None:
    row = conn.execute(
        "SELECT id, name, formula, unit, category, direction_good FROM derived_metrics WHERE id = ? AND dataset_id = ?",
        (derived_id, dataset_id),
    ).fetchone()
    if row is None:
        return None
    new_formula = formula.strip() if formula is not None else row["formula"]
    refs = validate(new_formula)
    have = {r["name"] for r in conn.execute(
        "SELECT name FROM metrics WHERE dataset_id = ?", (dataset_id,)).fetchall()}
    missing = [r for r in refs if r not in have]
    if missing:
        raise FormulaError(f"Formula references unknown metric(s): {', '.join(missing)}")
    new_unit = unit if unit is not None else row["unit"]
    new_cat = category if category is not None else row["category"]
    new_dir = direction_good if direction_good is not None else row["direction_good"]
    conn.execute(
        """UPDATE derived_metrics SET formula = ?, unit = ?, category = ?, direction_good = ?
           WHERE id = ? AND dataset_id = ?""",
        (new_formula, new_unit, new_cat, new_dir, derived_id, dataset_id),
    )
    conn.execute(
        "UPDATE metrics SET unit = ?, category = ?, direction_good = ? WHERE dataset_id = ? AND name = ?",
        (new_unit, new_cat, new_dir, dataset_id, row["name"]),
    )
    conn.execute(
        "UPDATE kpi_configs SET unit = ?, category = ?, direction_good = ? WHERE dataset_id = ? AND source_metric = ?",
        (new_unit, new_cat, new_dir, dataset_id, row["name"]),
    )
    conn.commit()
    return {"id": derived_id, "name": row["name"], "formula": new_formula,
            "unit": new_unit, "category": new_cat, "direction_good": new_dir}


def delete_derived_metric(conn, dataset_id: int, derived_id: int) -> bool:
    row = conn.execute(
        "SELECT name FROM derived_metrics WHERE id = ? AND dataset_id = ?",
        (derived_id, dataset_id),
    ).fetchone()
    if row is None:
        return False
    conn.execute("DELETE FROM derived_metrics WHERE id = ? AND dataset_id = ?", (derived_id, dataset_id))
    conn.execute("DELETE FROM kpi_configs WHERE dataset_id = ? AND source_metric = ?", (dataset_id, row["name"]))
    conn.commit()
    return True


def refresh(conn: sqlite3.Connection, dataset_id: int, *, actor_id=None, actor_email=None, report=None):
    """Recompute base facts, then (re)materialize derived metrics from them and
    recompute again so derived KPIs stay current after any base-data change
    (import, connector sync, manual compute). Safe to call when there are no
    derived metrics (materialize returns 0 → single compute)."""
    from app.compute.kpis import compute_and_store
    facts = compute_and_store(conn, dataset_id)
    if materialize(conn, dataset_id, actor_id=actor_id, actor_email=actor_email, report=report) > 0:
        facts = compute_and_store(conn, dataset_id)
    return facts   # the final facts, so callers needn't compute them a second time


def materialize(conn: sqlite3.Connection, dataset_id: int, *, actor_id=None, actor_email=None, report=None) -> int:
    """(Re)compute every derived metric's value per period from the base metrics'
    computed_facts, writing metric_values. Returns rows written. Idempotent."""
    derived = conn.execute(
        "SELECT name, formula FROM derived_metrics WHERE dataset_id = ?", (dataset_id,)
    ).fetchall()
    if not derived:
        return 0

    from app.close_control import locked_months, record_changes, skipped_report, snapshot

    before = snapshot(conn, dataset_id)
    locked = locked_months(conn, dataset_id)
    skipped = {}
    # base metric -> {period: value} for this dataset.
    facts = conn.execute(
        """SELECT m.name AS metric, cf.period, cf.value
           FROM computed_facts cf JOIN metrics m ON m.id = cf.metric_id
           WHERE m.dataset_id = ?""",
        (dataset_id,),
    ).fetchall()
    names = {d["name"] for d in derived}
    ordered = []
    pending = list(derived)
    while pending:
        ready = [d for d in pending if not (set(referenced_metrics(d["formula"])) & {p["name"] for p in pending})]
        if not ready:
            raise FormulaError("Circular derived metric dependencies")
        ordered.extend(ready)
        pending = [d for d in pending if d not in ready]
    by_metric: dict[str, dict[str, float]] = {}
    for f in facts:
        if f["metric"] in names:
            continue
        by_metric.setdefault(f["metric"], {})[f["period"]] = f["value"]

    all_periods = {p for series in by_metric.values() for p in series}

    written = 0
    for d in ordered:
        metric_id = get_or_create_metric(conn, dataset_id, d["name"])
        old = {p: row for (mid, p), row in before.items() if mid == metric_id}
        for period in set(old) | all_periods:
            if period in locked:
                skipped[period] = skipped.get(period, 0) + 1
                continue
            conn.execute("DELETE FROM metric_values WHERE metric_id=? AND period=?", (metric_id, period))
            conn.execute("DELETE FROM computed_facts WHERE metric_id=? AND period=?", (metric_id, period))
            conn.execute("DELETE FROM metric_breakdowns WHERE metric_id=? AND period=?", (metric_id, period))
        by_metric[d["name"]] = {p: r["value"] for p, r in old.items() if p in locked}
        refs = referenced_metrics(d["formula"])
        if not refs:
            continue
        # A reference that has values somewhere in the dataset but not in this
        # period is a real zero, not an unknown: an account that was closed
        # mid-year (or opened mid-year) contributes nothing to a sum for the
        # months it does not span. Requiring every reference to be present in
        # every period instead produced an empty series for exactly the
        # reclassification case a "combined" KPI exists to express.
        known = [r for r in refs if by_metric.get(r)]
        if len(known) != len(refs):
            continue
        for period in sorted(all_periods):
            if period in locked:
                continue
            # Missing base observations may represent closed accounts; undefined
            # derived results must instead propagate as unknown.
            if any(r in names and period not in by_metric[r] for r in refs):
                continue
            if not any(period in by_metric[r] for r in refs):
                continue
            vals = {r: by_metric[r].get(period, 0.0) for r in refs}
            v = evaluate(d["formula"], vals)
            if v is None:
                continue
            by_metric[d["name"]][period] = round(float(v), 4)
            conn.execute(
                """INSERT INTO metric_values (metric_id, period, value, budget, forecast)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(metric_id, period) DO UPDATE SET value = excluded.value""",
                (metric_id, period, round(float(v), 4), old.get(period, {}).get("budget"), old.get(period, {}).get("forecast")),
            )
            written += 1
    record_changes(conn, dataset_id, before, "custom_kpi", actor_id=actor_id, actor_email=actor_email)
    if report is not None:
        counts = {r["period"]: r["rows"] for r in report.get("locked_skipped", [])}
        for p, n in skipped.items():
            counts[p] = counts.get(p, 0) + n
        report["locked_skipped"] = skipped_report(counts)
    if written:
        mark_data_changed(conn, dataset_id)
    conn.commit()
    return written
