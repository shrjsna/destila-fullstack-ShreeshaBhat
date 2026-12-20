import pandas as pd
from data_loader import load
from score_engine import prior_backlog_by_key, score

t = load(verbose=False)
L, parts, q_nov, v_nov = score("2026-11-01", "2026-11 final", t, mode="within_month", verbose=False)

# Per (so_id, fg_code): predicted vs FIFO actual
m0, m1 = pd.Timestamp("2026-11-01"), pd.Timestamp("2026-12-01")
act = t["production_actuals"]
b = act[(act.build_date >= m0) & (act.build_date < m1)].groupby(["so_id", "fg_code"]).built_qty.sum()
bl = prior_backlog_by_key(t, m0)

g = (
    L.groupby(["so_id", "fg_code"])
    .agg(
        planned=("planned_qty", "sum"),
        pred=("ready_exp", "sum"),
        certain=("certain_frac", "mean"),
        top_stage=("bottleneck_stage", lambda s: s.mode().iloc[0] if len(s) else ""),
        top_rm=("bottleneck_rm", lambda s: s.dropna().iloc[0] if s.dropna().size else ""),
    )
)
g["built_raw"] = b.reindex(g.index).fillna(0)
g["prior_bl"] = bl.reindex(g.index).fillna(0)
g["actual"] = (g.built_raw - g.prior_bl).clip(lower=0).clip(upper=g.planned)
g["err"] = g.pred - g.actual

print(f"Nov total: planned={g.planned.sum():,.0f} | pred={g.pred.sum():,.0f} ({q_nov:.1%}) | actual={g.actual.sum():,.0f} ({g.actual.sum()/g.planned.sum():.1%})")
print(f"MAE per (SO, FG): {g.err.abs().mean():.1f} units | Correlation r={g.pred.corr(g.actual):.3f}")

print("\n=== Top 10 UNDER-PREDICTED (actual >> pred) ===")
print(g.sort_values("err").head(10)[["planned", "pred", "actual", "err", "top_stage", "top_rm"]].round(1).to_string())

print("\n=== Top 10 OVER-PREDICTED (pred >> actual) ===")
print(g.sort_values("err", ascending=False).head(10)[["planned", "pred", "actual", "err", "top_stage", "top_rm"]].round(1).to_string())

# Also check PO statuses & cancelled-SO POs polluting KM survival before Nov 1
po = t["purchase_orders"]
po_nov = po[po.created_at < "2026-11-01"].merge(t["sales_orders"][["so_id", "status"]].rename(columns={"status": "so_status"}), on="so_id", how="left")
print("\n=== PO status breakdown (< 2026-11-01) ===")
print(po_nov.groupby(["status", "so_status"]).size().to_string())
