"""Strict scaled financial reconciliation for the 5 SEC real-close CSVs.

Verifies that every dataset has amount_scale == 1000, every currency KPI is
scaled x1,000 in /facts, /close/export.xlsx, /datasets/{id}/receipts, and
/kpis/contributors, and every % / count KPI remains unscaled (x1).
"""

from __future__ import annotations

import csv
import io
import json
import math
import sys
import urllib.request as req
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode

from openpyxl import load_workbook

origin = "http://127.0.0.1:" + sys.argv[1]
profile_path = Path(sys.argv[2])
companies = json.loads(profile_path.read_text(encoding="utf-8"))
count = Counter()
problems = []


def check(expected, actual, where, label):
    if isinstance(expected, (float, int)):
        ok = actual is not None and math.isclose(expected, float(actual), rel_tol=1e-6, abs_tol=1e-4)
    else:
        ok = expected == actual
    if not ok:
        problems.append([label, where, expected, actual])
    count["checks"] += 1


for label, brief in companies.items():
    did = str(brief["info"]["activeDatasetId"])

    def fetch(url, **params):
        path = origin + url + ("?" + urlencode(params) if params else "")
        with req.urlopen(req.Request(path, headers={"X-Dataset-Id": did}), timeout=14) as f:
            return f.read() if ".xlsx" in path else json.load(f)

    # Verify dataset metadata has amount_scale == 1000
    datasets_resp = fetch("/datasets")
    datasets = datasets_resp["datasets"] if isinstance(datasets_resp, dict) else datasets_resp
    ds_row = next(d for d in datasets if str(d["id"]) == did)
    check(1000, int(ds_row["amount_scale"]), "amount_scale", label)

    csv_file = Path.home() / "Downloads" / f"{label}_sec_real_close_dataset.csv"
    with csv_file.open(encoding="utf-8-sig", newline="") as ff:
        rows = list(csv.DictReader(ff))
    count["source_rows"] += len(rows)

    groups = defaultdict(list)
    for row in rows:
        groups[row["period"], row["metric"]].append(row)
    periods = sorted({r["period"] for r in rows})
    check(periods, fetch("/periods"), "periods", label)

    def source_scaled(p, m, k, scale):
        return float(sum(Decimal(r[k]) for r in groups[p, m])) * scale

    receipt = fetch(f"/datasets/{did}/receipts")[0]
    check(len(rows), receipt["report"]["rows_read"], "receipt rows_read", label)
    check(len(rows), receipt["report"]["rows_kept"], "receipt rows_kept", label)

    for i, p in enumerate(periods):
        facts = fetch("/facts", period=p)
        count["closes"] += 1
        book = load_workbook(io.BytesIO(fetch("/close/export.xlsx", period=p)), read_only=True)
        vals = list(book["KPIs"].values)
        bymetric = {r[1]: dict(zip(vals[0], r)) for r in vals[1:]}
        check(len([m for pd, m in groups if pd == p]), len(facts), f"{p} facts count", label)

        for f in facts:
            m = f["metric"]
            desc = f"{p} {m}"
            count["figures"] += 1
            unit = "%" if m.endswith("%") else "count" if m.startswith("Customers") else "USD"
            scale = 1000 if unit == "USD" else 1
            agg = "ratio" if unit == "%" else "balance" if unit == "count" or m == "Ending ARR" else "flow"
            check(unit, f["unit"], f"{desc} unit", label)
            check(agg, f["aggregation_type"], f"{desc} rollup", label)
            check("quarter", f["cadence"], f"{desc} cadence", label)
            check(
                source_scaled(periods[i - 1], m, "actual", scale) if i else None,
                f["prior_value"],
                f"{desc} prior",
                label,
            )
            for field, k, header in [("value", "actual", "Actual"), ("budget", "budget", "Plan"), ("forecast", "forecast", "Forecast")]:
                expected_val = source_scaled(p, m, k, scale)
                check(expected_val, f[field], f"{desc} {k}", label)
                check(expected_val / (100 if unit == "%" else 1), bymetric[m][header], f"{desc} xlsx {k}", label)
                if p == periods[-1]:
                    item = next(it for it in receipt["kpi_summary"] if it["metric"] == m)
                    expected_receipt = sum(source_scaled(pp, m, k, scale) for pp in periods) if agg == "flow" else expected_val
                    check(expected_receipt, item[field], f"{desc} receipt {k}", label)
            if len(groups[p, m]) > 1:
                result = fetch("/kpis/contributors", metric=m, period=p)
                members = {x["member"]: x for x in result["members"]}
                check(len(groups[p, m]), len(members), f"{desc} breakdown size", label)
                count["split_figures"] += 1
                for r in groups[p, m]:
                    count["contributors"] += 1
                    for field, k in [("value", "actual"), ("budget", "budget"), ("forecast", "forecast")]:
                        check(float(Decimal(r[k])) * scale, members[r["department"]][field], f"{desc} breakdown {k}", label)
        book.close()
    print(f"  OK  {label}: {len(rows)} rows, {len(groups)} figures, {len(periods)} quarters (amount_scale=1000)")

print("SUMMARY:", dict(count), "mismatches:", len(problems))
for issue in problems[:10]:
    print("  MISMATCH:", issue)
assert not problems, f"Found {len(problems)} mismatches"
