import pandas as pd
from data_loader import load

t = load()
po, pol, rc = t["purchase_orders"], t["purchase_order_lines"], t["receipts"]
v = t["vendors"]

last = rc.groupby("po_line_id").arrival_date.max().rename("arrived")
x = (pol.merge(po[["po_id", "vendor_id", "created_at"]], on="po_id")
        .merge(last, on="po_line_id"))
x["delay_days"] = (x.arrived - x.promised_date).dt.days
x["lead_days"] = (x.arrived - x.created_at).dt.days
x["promise_ok"] = x.promised_date >= x.created_at

print("\nlines with arrival:", len(x), "| promise before PO created:", (~x.promise_ok).sum())
print("median delay, trustworthy promises:", x[x.promise_ok].delay_days.median())
print("median delay, suspicious promises:", x[~x.promise_ok].delay_days.median())

g = x[x.promise_ok].groupby("vendor_id").agg(
    lines=("po_line_id", "count"),
    median_delay=("delay_days", "median"),
    p80_delay=("delay_days", lambda s: s.quantile(0.8)),
    pct_late=("delay_days", lambda s: round((s > 0).mean() * 100)),
    median_lead=("lead_days", "median"))
g = g.join(v.set_index("vendor_id")[["name", "lane"]])
print("\n", g.sort_values("median_delay", ascending=False).to_string())