import pandas as pd
from data_loader import load
from score_engine import known_data, score

t = load(verbose=False)
L, parts, _, _ = score("2026-11-01", "2026-11 final", t, mode="within_month", verbose=False)

# Also check actual arrival dates in November (ground truth) for each PO
po = t["purchase_orders"]
pol = t["purchase_order_lines"].merge(po[["po_id", "vendor_id", "so_id", "created_at", "approved_at"]], on="po_id")
rcq = t["receipts"].merge(t["quality_checks"][["receipt_id", "checked_at", "qty_passed"]], on="receipt_id", how="left")
last_chk = rcq.groupby("po_line_id").agg(
    rc_qty=("qty", "sum"),
    pass_qty=("qty_passed", "sum"),
    last_chk=("checked_at", "max"),
)
pol_all = pol.join(last_chk, on="po_line_id")

cases = [
    ("SO-144", "CH-75-AB"),
    ("SO-134", "CH-75-BS"),
    ("SO-140", "CH-75-AS"),
    ("SO-126", "CH-60-BB"),
]

for so_id, fg in cases:
    print(f"\n================ {so_id} / {fg} ================")
    sub_p = parts[(parts.so_id == so_id) & (parts.fg_code == fg)]
    by_rm = (
        sub_p.groupby("rm_code")
        .agg(
            need=("need", "sum"),
            stock=("cov_stock", "sum"),
            iqc=("cov_iqc", "sum"),
            po=("cov_po", "sum"),
            unbacked=("unbacked", "sum"),
            exp_frac=("rm_exp_frac", "mean"),
            stage=("stage", "last"),
            po_id=("po_id", "last"),
        )
    )
    weak = by_rm[by_rm.exp_frac < 0.99].sort_values("exp_frac")
    print(weak.round(3).to_string())
    # Show all POs ever created for those weak RMs on this SO
    rms = list(weak.index)
    truth = pol_all[(pol_all.so_id == so_id) & (pol_all.rm_code.isin(rms))][
        ["po_id", "rm_code", "vendor_id", "qty", "created_at", "approved_at", "promised_date", "pass_qty", "last_chk"]
    ]
    print("  Actual PO history (full dataset):")
    print(truth.to_string(index=False))
