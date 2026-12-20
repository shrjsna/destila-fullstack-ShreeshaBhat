import os
import pandas as pd
from data_loader import resolve_data_dir

D = resolve_data_dir()
r = lambda n: pd.read_csv(os.path.join(D, n + ".csv"))

po, pol = r("purchase_orders"), r("purchase_order_lines")
rc, qc = r("receipts"), r("quality_checks")
plan, act = r("production_plan"), r("production_actuals")
bom, so, prod = r("bom"), r("sales_orders"), r("products")

for df, cols in [(po, ["created_at", "approved_at"]), (pol, ["promised_date"]),
                 (rc, ["gate_date", "grn_date"]), (qc, ["checked_at"]),
                 (plan, ["build_date"]), (act, ["build_date"])]:
    for c in cols:
        df[c] = pd.to_datetime(df[c], errors="coerce")

print("--- duplicates (sample) ---")
print(act[act.duplicated(keep=False)].sort_values(list(act.columns)).head(6))
print(pol[pol.duplicated(keep=False)].head(6))

print("\n--- date conflicts ---")
print("gate_date after grn_date:", (rc.gate_date > rc.grn_date).sum())
print("approved before created:", (po.approved_at < po.created_at).sum())
m = pol.merge(po[["po_id", "created_at"]], on="po_id", how="left")
print("promised before PO created:", (m.promised_date < m.created_at).sum())
print("PO lines with no PO header:", m.created_at.isna().sum())

print("\n--- quantity conflicts ---")
print("receipts without QC:", (~rc.receipt_id.isin(qc.receipt_id)).sum())
q = rc.merge(qc, on="receipt_id")
print("QC passed+rejected != receipt qty:", ((q.qty_passed + q.qty_rejected) != q.qty).sum())
got = rc.groupby("po_line_id").qty.sum()
chk = pol.drop_duplicates().set_index("po_line_id").qty_received
print("qty_received != sum of receipts:", (chk.reindex(got.index) != got).sum())

print("\n--- plan and BOM ---")
print(plan.groupby(["plan_version", "plan_status"]).size())
print(bom.bom_status.value_counts())
print("plan so_id not in sales_orders:", (~plan.so_id.isin(so.so_id)).sum())
print("plan fg_code not in products:", (~plan.fg_code.isin(prod.product_code)).sum())
print("plan FGs with no BOM:", (~plan.fg_code.isin(bom.fg_code)).sum())