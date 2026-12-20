import pandas as pd
from data_loader import load
from score_engine import detect_kanban_rms, known_data, prior_backlog_by_key, score, stock_at

t = load(verbose=False)

print("=== 1. Unapproved POs at cutoff that ALREADY had a receipt ===")
po, pol, rc = t["purchase_orders"], t["purchase_order_lines"], t["receipts"]
first = (
    rc.merge(pol[["po_line_id", "po_id"]], on="po_line_id")
    .groupby("po_id")
    .arrival_date.min()
    .rename("first_arrival")
)
recv_before = lambda a: (
    rc[rc.arrival_date < a]
    .merge(pol[["po_line_id", "po_id"]], on="po_line_id")
    .groupby("po_id")
    .qty.sum()
)
ordered = pol.groupby("po_id").qty.sum().rename("ordered_qty")
x = po.merge(first, on="po_id", how="left").merge(ordered, on="po_id", how="left")
for d in ["2026-11-01", "2026-12-15"]:
    a = pd.Timestamp(d)
    k = x[x.created_at < a].copy()
    k["recv_now"] = k.po_id.map(recv_before(a)).fillna(0)
    k["still_open"] = k.ordered_qty - k.recv_now > 0.5
    un = k[k.approved_at.isna() | (k.approved_at >= a)]
    had_rc = un["first_arrival"] < a
    print(
        f"  {d}: shown as unapproved={len(un)} | already had receipt={int(had_rc.sum())} "
        f"| had receipt AND still has open qty={int((had_rc & un.still_open).sum())}"
    )

print("\n=== 2. Exact November Value-Error Breakdown (error * unit_price) ===")
L, parts, q_nov, v_nov = score("2026-11-01", "2026-11 final", t=t, mode="within_month", verbose=False)
m0, m1 = pd.Timestamp("2026-11-01"), pd.Timestamp("2026-12-01")
act = t["production_actuals"]
b = act[(act.build_date >= m0) & (act.build_date < m1)].groupby(["so_id", "fg_code"]).built_qty.sum()
bl = prior_backlog_by_key(t, m0)
sol = t["sales_order_lines"].drop_duplicates(["so_id", "fg_code"]).set_index(["so_id", "fg_code"]).unit_price

g = L.groupby(["so_id", "fg_code"]).agg(
    planned=("planned_qty", "sum"),
    pred=("ready_exp", "sum"),
    stage=("bottleneck_stage", lambda s: s.mode().iloc[0]),
)
g["actual"] = (b.reindex(g.index).fillna(0) - bl.reindex(g.index).fillna(0)).clip(lower=0).clip(upper=g.planned)
g["unit_price"] = sol.reindex(g.index)
g["unit_err"] = g.pred - g.actual
g["val_err"] = g.unit_err * g.unit_price

under = g[g.unit_err < -0.5]
over = g[g.unit_err > 0.5]
print(
    f"  Avg unit price — under-predicted orders: Rs {under.unit_price.mean():,.0f} "
    f"(weighted by |err|: Rs {(under.val_err.abs().sum() / under.unit_err.abs().sum()):,.0f})"
)
print(
    f"  Avg unit price — over-predicted orders:  Rs {over.unit_price.mean():,.0f} "
    f"(weighted by |err|: Rs {(over.val_err.abs().sum() / over.unit_err.abs().sum()):,.0f})"
)
print(f"  Sum of under-prediction value errors: Rs {under.val_err.sum():,.0f} ({under.unit_err.sum():,.0f} pcs)")
print(f"  Sum of over-prediction value errors:  Rs {over.val_err.sum():,.0f} (+{over.unit_err.sum():,.0f} pcs)")
print(f"  Net value error:                      Rs {g.val_err.sum():,.0f} (of Rs {(g.planned * g.unit_price).sum():,.0f})")
print("\n  Top 8 largest |val_err| order-products:")
top_v = g.reindex(g.val_err.abs().sort_values(ascending=False).index).head(8)
print(top_v[["planned", "pred", "actual", "unit_price", "unit_err", "val_err", "stage"]].round(1).to_string())

print("\n=== 3. Eye-check: 10 Kanban RMs & Sample of 88 Recovered Dec 15 Stock Rows ===")
asof_dec = pd.Timestamp("2026-12-15")
prods = t["products"].set_index("product_code").name.to_dict()
kanban = sorted(detect_kanban_rms(t, asof_dec))
print("  10 Kanban RMs:", [(rm, prods.get(rm, "")) for rm in kanban])
pol_d, rcq_d = known_data(t, asof_dec)
bom = t["bom"].sort_values("bom_status").drop_duplicates(["fg_code", "rm_code"])
_, _, rec_d = stock_at(t, asof_dec, pol_d, rcq_d, bom, reconstruct_missing=True)
print(f"  Recovered Dec 15 stock rows ({len(rec_d)} total) — first 10:")
for (so_id, rm), qty in list(rec_d.items())[:10]:
    print(f"    {so_id} / {rm} ({prods.get(rm, '')}): +{qty:.0f} pcs")

print("\n=== 4. Stage-Label Fix Check: Dec 2026 & SO-144 Nov Trace ===")
L_dec, _, _, _ = score("2026-12-15", "2026-12 final", t=t, mode="within_month", verbose=True)
print("\n  SO-144 / CH-75-AB (1 Nov) after stage-label fix:")
p144 = parts[(parts.so_id == "SO-144") & (parts.fg_code == "CH-75-AB")]
print(
    p144.groupby("rm_code")
    .agg(
        need=("need", "sum"),
        stock=("cov_stock", "sum"),
        iqc=("cov_iqc", "sum"),
        po=("cov_po", "sum"),
        unbacked=("unbacked", "sum"),
        stage=("stage", "first"),
        po_id=("po_id", "first"),
    )
    .query("unbacked > 0 or po > 0 or iqc > 0")
    .round(1)
    .to_string()
)
