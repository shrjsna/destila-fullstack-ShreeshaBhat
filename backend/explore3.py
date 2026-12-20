import pandas as pd
from data_loader import load

t = load()
plan = t["production_plan"]
act = t["production_actuals"]
plan = plan[plan.plan_status == "final"]

key = ["so_id", "fg_code"]
p = plan.groupby(key).planned_qty.sum().rename("planned")
raw = act.groupby(key).built_qty.sum().rename("raw")
dd = act.drop_duplicates().groupby(key).built_qty.sum().rename("dedup")
x = pd.concat([p, raw, dd], axis=1)

b = x.dropna(subset=["raw"])
print("\nBuilt groups (SO+FG):", len(b))
print("built with no plan at all:", b.planned.isna().sum())
b = b.dropna(subset=["planned"])
print("raw > planned:", (b.raw > b.planned).sum(), "| dedup > planned:", (b.dedup > b.planned).sum())
print("raw == planned:", (b.raw == b.planned).sum(), "| dedup == planned:", (b.dedup == b.planned).sum())
print("total planned:", b.planned.sum(), "| raw:", b.raw.sum(), "| dedup:", b.dedup.sum())