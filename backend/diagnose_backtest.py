import pandas as pd
from data_loader import load

t = load(verbose=False)
inv = t["inventory_snapshots"]
pol = t["purchase_order_lines"]
po = t["purchase_orders"]
rc = t["receipts"]
qc = t["quality_checks"]
act = t["production_actuals"]
bom = t["bom"].sort_values("bom_status").drop_duplicates(["fg_code", "rm_code"])

# 1. Check FREE (Kanban / C-class) RMs across all 12 snapshots and PO lines
free_rows = inv[inv.so_id.isna()]
free_rms = sorted(free_rows.rm_code.unique())
print("=== 1. FREE / Kanban RMs ===")
stats = free_rows.groupby("rm_code").qty_usable.agg(["count", "min", "median", "max"])
stats["po_lines_ever"] = [int((pol.rm_code == rm).sum()) for rm in stats.index]
stats["earmarked_snap_rows"] = [int(((inv.rm_code == rm) & inv.so_id.notna()).sum()) for rm in stats.index]
print(stats.to_string())

# 2. Reconstruct earmarked ledger stock from QC-passed receipts minus builds, and compare to snapshots
rcq = (
    rc.merge(qc[["receipt_id", "checked_at", "qty_passed"]], on="receipt_id", how="inner")
    .merge(pol[["po_line_id", "po_id", "rm_code"]], on="po_line_id")
    .merge(po[["po_id", "so_id"]], on="po_id")
)
act_use = act.merge(bom[["fg_code", "rm_code", "qty_per_fg"]], on="fg_code")
act_use["q"] = act_use.built_qty * act_use.qty_per_fg

print("\n=== 2. Earmarked Ledger vs Snapshot (checking missing stock records) ===")
for snap_str in ["2026-10-26", "2026-11-02", "2026-12-15"]:
    snap_dt = pd.Timestamp(snap_str)
    # Test both <= snap_dt (end of day) and < snap_dt (start of day)
    snap_s = (
        inv[(inv.snapshot_date == snap_dt) & inv.so_id.notna()]
        .groupby(["so_id", "rm_code"])
        .qty_usable.sum()
    )
    for label, rc_mask, act_mask in [
        ("<= snap (EOD)", rcq.checked_at.dt.normalize() <= snap_dt, act_use.build_date <= snap_dt),
        ("<  snap (SOD)", rcq.checked_at.dt.normalize() < snap_dt, act_use.build_date < snap_dt),
    ]:
        passed = rcq[rc_mask].groupby(["so_id", "rm_code"]).qty_passed.sum()
        used = act_use[act_mask].groupby(["so_id", "rm_code"]).q.sum()
        ledger = passed.sub(used, fill_value=0).clip(lower=0)
        ledger = ledger[ledger > 0]

        c = pd.concat([ledger.rename("ledger"), snap_s.rename("snap")], axis=1).fillna(0)
        exact = int(((c.ledger - c.snap).abs() < 0.5).sum())
        miss_in_snap = int(((c.ledger > 0) & (c.snap == 0)).sum())
        miss_in_ledg = int(((c.snap > 0) & (c.ledger == 0)).sum())
        both_pos_diff = int(((c.ledger > 0) & (c.snap > 0) & ((c.ledger - c.snap).abs() >= 0.5)).sum())
        print(
            f"  {snap_str} [{label}]: exact={exact}/{len(c)} | "
            f"ledger>0 & snap=0 (MISSING SNAP): {miss_in_snap} | "
            f"snap>0 & ledger=0: {miss_in_ledg} | both>0 but diff: {both_pos_diff}"
        )

# 3. For 2026-11 final as of 2026-11-01: how many needed earmarked RMs had POs raised AFTER Nov 1?
nov_p = t["production_plan"]
nov_p = nov_p[nov_p.plan_version == "2026-11 final"]
nov_needs = nov_p.merge(bom[["fg_code", "rm_code"]], on="fg_code")[["so_id", "rm_code"]].drop_duplicates()
nov_needs = nov_needs[~nov_needs.rm_code.isin(free_rms)]
po_pol = pol.merge(po[["po_id", "so_id", "created_at"]], on="po_id")
has_po_before = set(zip(po_pol[po_pol.created_at < "2026-11-01"].so_id, po_pol[po_pol.created_at < "2026-11-01"].rm_code))
has_po_ever = set(zip(po_pol.so_id, po_pol.rm_code))
nov_pairs = set(zip(nov_needs.so_id, nov_needs.rm_code))
print("\n=== 3. Nov 2026 earmarked (SO, RM) PO coverage as of 1 Nov ===")
print(f"  total earmarked (SO, RM) pairs in Nov plan: {len(nov_pairs)}")
print(f"  had PO before 1 Nov:  {len(nov_pairs & has_po_before)}")
print(f"  PO raised AFTER 1 Nov: {len((nov_pairs & has_po_ever) - has_po_before)}")
print(f"  NO PO ever raised:    {len(nov_pairs - has_po_ever)}")
