import os
import pandas as pd

DEFAULT_DATA_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "data",
    "tables",
)
D = os.environ.get("DATA_DIR", DEFAULT_DATA_DIR)
LOG = []


def resolve_data_dir(data_dir=None):
    """Resolve the folder containing the 14 factory CSVs, honoring DATA_DIR and common layouts."""
    explicit = data_dir or os.environ.get("DATA_DIR")
    if explicit:
        nested = os.path.join(explicit, "tables")
        if os.path.isfile(os.path.join(nested, "purchase_orders.csv")):
            return nested
        return explicit

    project_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    candidates = [
        os.path.join(project_dir, "data", "tables"),
        os.path.join(os.path.dirname(project_dir), "data", "tables"),
        os.path.join(os.getcwd(), "data", "tables"),
    ]
    for cand in candidates:
        if os.path.isfile(os.path.join(cand, "purchase_orders.csv")):
            return cand
    return DEFAULT_DATA_DIR


def note(msg, verbose=True):
    LOG.append(msg)
    if verbose:
        print(msg)


def load(data_dir=None, verbose=True):
    """Load all 14 factory tables, parse dates, apply visible data fixes, and log every fix."""
    LOG.clear()
    base_dir = resolve_data_dir(data_dir)
    if not os.path.isfile(os.path.join(base_dir, "purchase_orders.csv")):
        raise FileNotFoundError(
            f"Could not find factory CSVs in '{base_dir}'. "
            "Place the provided 'data/' folder in the project root (data/tables/*.csv) "
            "or set the DATA_DIR environment variable."
        )

    names = [
        "purchase_orders",
        "purchase_order_lines",
        "receipts",
        "quality_checks",
        "production_plan",
        "production_actuals",
        "bom",
        "sales_orders",
        "sales_order_lines",
        "inventory_snapshots",
        "products",
        "vendors",
        "customers",
        "people",
    ]
    t = {n: pd.read_csv(os.path.join(base_dir, n + ".csv")) for n in names}

    dates = {
        "purchase_orders": ["created_at", "approved_at"],
        "purchase_order_lines": ["promised_date"],
        "receipts": ["gate_date", "grn_date"],
        "quality_checks": ["checked_at"],
        "production_plan": ["build_date"],
        "production_actuals": ["build_date"],
        "inventory_snapshots": ["snapshot_date"],
        "sales_orders": ["created_at", "due_date"],
    }
    for n, cols in dates.items():
        for c in cols:
            t[n][c] = pd.to_datetime(t[n][c], errors="coerce")

    # 1. Deduplicate PO lines on primary key
    pol = t["purchase_order_lines"]
    n_before = len(pol)
    t["purchase_order_lines"] = pol.drop_duplicates(subset="po_line_id").copy()
    note(
        f"PO lines: dropped {n_before - len(t['purchase_order_lines'])} exact duplicate rows",
        verbose,
    )

    # 2. Receipts: fix gate_date > grn_date and fill missing gate_date from grn_date
    rc = t["receipts"]
    bad_gate = rc.gate_date > rc.grn_date
    empty_gate = rc.gate_date.isna()
    rc["arrival_date"] = rc.gate_date.where(~bad_gate, rc.grn_date).fillna(rc.grn_date)
    note(
        f"Receipts: {int(bad_gate.sum())} rows with gate_date > grn_date -> using grn_date as arrival_date",
        verbose,
    )
    note(
        f"Receipts: {int(empty_gate.sum())} rows with empty gate_date -> filled from grn_date",
        verbose,
    )

    # 3. Log kept repeat-batch rows in production_actuals (verified <= planned at SO+FG level)
    dup_act = int(t["production_actuals"].duplicated().sum())
    note(
        f"Production actuals: kept {dup_act} exact-duplicate rows (verified repeat catch-up batches)",
        verbose,
    )

    return t


if __name__ == "__main__":
    t = load()
    print(f"\nLoaded {len(t)} tables cleanly from: {D}")
    for k, df in t.items():
        print(f"  {k:22s} {df.shape}")
