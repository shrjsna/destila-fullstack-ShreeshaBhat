import pandas as pd
from data_loader import load
from score_engine import detect_kanban_rms, known_data, stock_at

t = load(verbose=False)
asof = pd.Timestamp("2026-11-02")
pol, rcq = known_data(t, asof)
bom = t["bom"].sort_values("bom_status").drop_duplicates(["fg_code", "rm_code"])
kanban = detect_kanban_rms(t, asof)

inv = t["inventory_snapshots"]
t2 = dict(t)
t2["inventory_snapshots"] = inv[inv.snapshot_date != asof]  # hide the real 2 Nov snapshot

st, snap, rec = stock_at(t2, asof, pol, rcq, bom, reconstruct_missing=True)

real = (
    inv[(inv.snapshot_date == asof) & inv.so_id.notna()]
    .groupby(["so_id", "rm_code"])
    .qty_usable.sum()
)
pred = pd.Series({k: v for k, v in st.items() if k[0] != "FREE" and k[1] not in kanban})

x = pd.concat([pred.rename("pred"), real.rename("real")], axis=1).fillna(0)
x["diff"] = x.pred - x.real

present = x[x.real > 0]
missing_in_real = x[(x.pred > 0) & (x.real == 0)]

print(f"Earmarked roll-forward: {snap.date()} -> {asof.date()} (excluding {len(kanban)} Kanban FREE RMs)")
print(f"  Missing rows recovered from {snap.date()} via QC ledger: {len(rec)}")
print(f"  Rows PRESENT in real {asof.date()} snapshot: {len(present)}")
print(f"    -> Exact matches (<0.5): {int((present['diff'].abs() < 0.5).sum())} / {len(present)}")
print(f"  Rows with ledger>0 but MISSING in real {asof.date()} snapshot: {len(missing_in_real)}")

if (present["diff"].abs() >= 0.5).any():
    print("\nUnexpected diffs on present rows:")
    print(present[present["diff"].abs() >= 0.5].head(10).to_string())
