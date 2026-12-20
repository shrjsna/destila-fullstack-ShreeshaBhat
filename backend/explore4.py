import pandas as pd
from data_loader import load

t = load()
po, pol, rc, qc = t["purchase_orders"], t["purchase_order_lines"], t["receipts"], t["quality_checks"]
so, sol, plan, act = t["sales_orders"], t["sales_order_lines"], t["production_plan"], t["production_actuals"]

# 1. True promised_date vs created_at (normalized)
m = pol.merge(po[["po_id", "created_at", "approved_at", "status"]], on="po_id")
cday = m.created_at.dt.normalize()
print("promised < created_date (true conflict):", (m.promised_date < cday).sum())
print("promised == created_date (0-day default):", (m.promised_date == cday).sum())
print("draft PO lines with receipts:", ((m.status == "draft") & (m.qty_received > 0)).sum())
print("over-received PO lines (qty_received > qty):", (m.qty_received > m.qty).sum())

# 2. Receipts before approval & gate->GRN lag
rpo = rc.merge(pol[["po_line_id", "po_id"]], on="po_line_id").merge(po[["po_id", "approved_at"]], on="po_id")
print("receipts arriving before approved_at:", (rpo.arrival_date < rpo.approved_at.dt.normalize()).sum())
print("gate->GRN lag median / p90 / max (days):",
      (rc.grn_date - rc.gate_date).dt.days.quantile([0.5, 0.9, 1.0]).to_dict())

# 3. Sales order & plan anomalies
print("SO due_date < created_at:", (so.due_date < so.created_at.dt.normalize()).sum())
p_so = plan.merge(so[["so_id", "status"]], on="so_id", how="left")
print("plan lines for cancelled SOs:", (p_so.status == "cancelled").sum())
p_sol = plan.merge(sol[["so_id", "fg_code", "unit_price"]], on=["so_id", "fg_code"], how="left")
print("plan lines missing from sales_order_lines (no price):", p_sol.unit_price.isna().sum())

# 4. Snapshot dates around Nov 1
snaps = sorted(t["inventory_snapshots"].snapshot_date.dt.strftime("%Y-%m-%d").unique())
print("snapshot dates:", snaps)