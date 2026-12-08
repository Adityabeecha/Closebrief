"""GL reclassification / structural-change detector (Phase 4 FP&A accelerator).

Detects pairs of metrics in a dataset where one line drops to zero/missing in
`period` while another starts from zero/missing at a comparable run-rate
(default within ±25%), surfacing likely account reclassifications automatically.
Deterministic — zero LLM calls.
"""

from __future__ import annotations


def detect_reclassifications(
    conn,
    dataset_id: int,
    period: str,
    *,
    tolerance: float = 0.25,
    min_amount: float = 100.0,
) -> list[dict]:
    """Return likely reclassification pairs for `period` vs the immediately prior period."""
    periods = [
        r["period"]
        for r in conn.execute(
            """SELECT DISTINCT mv.period
               FROM metric_values mv JOIN metrics m ON m.id = mv.metric_id
               WHERE m.dataset_id = ? AND mv.period <= ?
               ORDER BY mv.period DESC LIMIT 2""",
            (dataset_id, period),
        ).fetchall()
    ]
    if len(periods) < 2 or periods[0] != period:
        return []
    curr_p, prev_p = periods[0], periods[1]

    rows = conn.execute(
        """SELECT m.name, m.unit, mv.period, mv.value
           FROM metric_values mv JOIN metrics m ON m.id = mv.metric_id
           WHERE m.dataset_id = ? AND mv.period IN (?, ?)""",
        (dataset_id, prev_p, curr_p),
    ).fetchall()

    by_metric: dict[str, dict[str, float]] = {}
    units: dict[str, str] = {}
    for r in rows:
        name = r["name"]
        units[name] = (r["unit"] or "").lower()
        if r["value"] is not None:
            by_metric.setdefault(name, {})[r["period"]] = float(r["value"])

    ended: list[tuple[str, float]] = []
    started: list[tuple[str, float]] = []
    for name, vals in by_metric.items():
        if units.get(name) in ("%", "percent", "days"):
            continue
        prev_v = vals.get(prev_p, 0.0)
        curr_v = vals.get(curr_p, 0.0)
        if abs(prev_v) >= min_amount and abs(curr_v) < 1e-6:
            ended.append((name, prev_v))
        elif abs(prev_v) < 1e-6 and abs(curr_v) >= min_amount:
            started.append((name, curr_v))

    matches: list[dict] = []
    used_started: set[str] = set()
    for end_name, end_val in sorted(ended, key=lambda x: -abs(x[1])):
        best = None
        for start_name, start_val in started:
            if start_name in used_started:
                continue
            # Same sign (both expenses or both revenue) and within ±tolerance
            if (end_val > 0) != (start_val > 0):
                continue
            diff_ratio = abs(abs(start_val) - abs(end_val)) / max(abs(end_val), 1e-9)
            if diff_ratio <= tolerance and (best is None or diff_ratio < best[0]):
                best = (diff_ratio, start_name, start_val)
        if best is not None:
            diff_ratio, start_name, start_val = best
            used_started.add(start_name)
            matches.append({
                "period": period,
                "prior_period": prev_p,
                "ended_metric": end_name,
                "started_metric": start_name,
                "prior_value": round(end_val, 2),
                "new_value": round(start_val, 2),
                "diff_pct": round(diff_ratio * 100, 1),
                "message": (
                    f"Possible reclass: '{end_name}' ended ({end_val:,.0f} in {prev_p}) "
                    f"as '{start_name}' started ({start_val:,.0f} in {curr_p})."
                ),
            })
    return matches
