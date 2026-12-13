"""Immutable receipts for the particular metric/month rows an operation wrote."""

import json
import logging

from app.compute.aggregate import infer_aggregation_type

logger = logging.getLogger(__name__)


def _kpi_totals(conn, dataset_id: int, written_pairs) -> list[dict]:
    pairs = set(written_pairs)
    totals = {}
    for row in conn.execute(
        """SELECT m.name, mv.period, mv.value, mv.budget, mv.forecast, mv.source_rows
           FROM metric_values mv JOIN metrics m ON m.id = mv.metric_id
           WHERE m.dataset_id = ? ORDER BY m.name, mv.period""", (dataset_id,),
    ).fetchall():
        if (row["name"], row["period"]) not in pairs:
            continue
        item = totals.setdefault(row["name"], {
            "metric": row["name"], "periods": 0, "value_total": 0.0, "budget_total": None, "rows": 0,
        })
        item["periods"] += 1
        # The picker runs after an import. Preserve the last observation so the
        # eventual KPI configuration can display a balance without summing it.
        item["latest"] = {key: row[key] for key in ("period", "value", "budget", "forecast")}
        item["value_total"] += float(row["value"])
        if row["budget"] is not None:
            item["budget_total"] = (item["budget_total"] or 0.0) + float(row["budget"])
        if row["forecast"] is not None:
            item["forecast_total"] = item.get("forecast_total", 0.0) + float(row["forecast"])
        item["rows"] += int(row["source_rows"])
    return list(totals.values())


def record_receipt(conn, dataset_id: int, *, kind: str, filename: str,
                   mapping: dict, report: dict, written_pairs) -> None:
    """Best effort after the data operation commits; a receipt failure is isolated.

    Totals snapshot the resulting stored rows for just this operation's keys.
    A budget join therefore shows existing actuals and the newly joined budget,
    with source-row counts from those stored actual observations.
    """
    savepoint = False
    try:
        conn.execute("SAVEPOINT import_receipt")
        savepoint = True
        dataset = conn.execute("SELECT workspace_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        conn.execute(
            """INSERT INTO import_receipts (dataset_id, workspace_id, kind, filename, mapping, report, kpi_totals)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (dataset_id, dataset["workspace_id"], kind, filename, json.dumps(mapping), json.dumps(report),
             json.dumps(_kpi_totals(conn, dataset_id, written_pairs))),
        )
        conn.execute("RELEASE SAVEPOINT import_receipt")
        savepoint = False
        conn.commit()
    except Exception:
        logger.exception("Could not save import receipt for dataset %s", dataset_id)
        try:
            if savepoint:
                conn.execute("ROLLBACK TO SAVEPOINT import_receipt")
                conn.execute("RELEASE SAVEPOINT import_receipt")
            else:
                conn.rollback()
        except Exception:
            logger.exception("Could not recover receipt transaction for dataset %s", dataset_id)
            try:
                conn.rollback()
            except Exception:
                logger.exception("Could not roll back receipt connection for dataset %s", dataset_id)


def list_receipts(conn, dataset_id: int) -> list[dict]:
    """Read receipts only after the caller has scope-checked the dataset."""
    configs = {r["name"]: r for r in conn.execute(
        """SELECT m.name, COALESCE(k.unit, m.unit) AS unit, k.aggregation_type
           FROM metrics m LEFT JOIN kpi_configs k ON k.dataset_id=m.dataset_id AND k.source_metric=m.name
           WHERE m.dataset_id = ?""", (dataset_id,),
    ).fetchall()}
    receipts = []
    for row in conn.execute(
        "SELECT * FROM import_receipts WHERE dataset_id = ? ORDER BY created_at DESC, id DESC", (dataset_id,),
    ).fetchall():
        totals = json.loads(row["kpi_totals"])
        summary = []
        for total in totals:
            # Keep the original column checksums for clients reconciling an upload.
            # Never read a later sync's values into an earlier receipt.
            latest = total.pop("latest", {})
            config = configs.get(total["metric"])
            unit = config["unit"] if config else None
            aggregation = (config and config["aggregation_type"]) or infer_aggregation_type(total["metric"], unit)
            use_last = aggregation != "flow" and total["periods"] > 1
            basis = ("As of " + latest["period"] if latest else "Not additive") if use_last else (
                "Total" if total["periods"] > 1 else "Single period"
            )
            summary.append({
                "metric": total["metric"], "periods": total["periods"], "rows": total["rows"],
                "basis": basis, "unit": unit,
                **{k: latest.get(k) if use_last else total.get(k + "_total") for k in ("value", "budget", "forecast")},
            })
        receipts.append({
            "id": row["id"], "kind": row["kind"], "filename": row["filename"], "created_at": str(row["created_at"]),
            "mapping": json.loads(row["mapping"]), "report": json.loads(row["report"]),
            "kpi_totals": totals, "kpi_summary": summary,
        })
    return receipts
