import glob
import os
import pandas as pd
from data_loader import resolve_data_dir

DATA = resolve_data_dir()

for f in sorted(glob.glob(os.path.join(DATA, "*.csv"))):
    df = pd.read_csv(f)
    print(f"\n=== {os.path.basename(f)} {df.shape} ===")
    nulls = df.isna().sum()
    print("nulls:\n", nulls[nulls > 0])
    print("duplicate rows:", df.duplicated().sum())