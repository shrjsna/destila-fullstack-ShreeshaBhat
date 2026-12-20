import os
import sqlite3
import pandas as pd
from data_loader import DEFAULT_DATA_DIR, LOG, load, resolve_data_dir

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(BACKEND_DIR)
DB_PATH = os.environ.get("DB_PATH", os.path.join(BACKEND_DIR, "destila.db"))
BONUS_INBOX_PATH = os.environ.get(
    "BONUS_INBOX_PATH",
    os.path.join(PROJECT_DIR, "data", "bonus", "value_chain_inbox.csv"),
)


def resolve_bonus_inbox_path(data_dir=None):
    """Locate value_chain_inbox.csv from BONUS_INBOX_PATH, alongside DATA_DIR, or common layouts."""
    explicit = os.environ.get("BONUS_INBOX_PATH")
    if explicit and os.path.isfile(explicit):
        return explicit

    resolved_tables = resolve_data_dir(data_dir)
    candidates = [
        os.path.join(os.path.dirname(resolved_tables), "bonus", "value_chain_inbox.csv"),
        os.path.join(PROJECT_DIR, "data", "bonus", "value_chain_inbox.csv"),
        os.path.join(os.path.dirname(PROJECT_DIR), "data", "bonus", "value_chain_inbox.csv"),
        os.path.join(os.getcwd(), "data", "bonus", "value_chain_inbox.csv"),
    ]
    for cand in candidates:
        if os.path.isfile(cand):
            return cand
    return explicit or BONUS_INBOX_PATH

DATE_COLS = {
    "purchase_orders": ["created_at", "approved_at"],
    "purchase_order_lines": ["promised_date"],
    "receipts": ["gate_date", "grn_date", "arrival_date"],
    "quality_checks": ["checked_at"],
    "production_plan": ["build_date"],
    "production_actuals": ["build_date"],
    "inventory_snapshots": ["snapshot_date"],
    "sales_orders": ["created_at", "due_date"],
}


def compute_data_health(t):
    """Return structured, visible list of every data issue found and how it is handled."""
    po = t["purchase_orders"]
    pol = t["purchase_order_lines"]
    rc = t["receipts"]
    qc = t["quality_checks"]
    plan = t["production_plan"]
    act = t["production_actuals"]
    so = t["sales_orders"]
    sol = t["sales_order_lines"]
    bom = t["bom"]
    inv = t["inventory_snapshots"]

    m = pol.merge(po[["po_id", "created_at", "approved_at", "status"]], on="po_id", how="left")
    cday = m.created_at.dt.normalize()
    zero_day_prom = int((m.promised_date == cday).sum())
    draft_with_rc = int(((m.status == "draft") & (m.qty_received > 0)).sum())
    over_recv = int((m.qty_received > m.qty).sum())

    rpo = rc.merge(pol[["po_line_id", "po_id"]], on="po_line_id").merge(
        po[["po_id", "approved_at"]], on="po_id", how="left"
    )
    rc_before_app = int((rpo.arrival_date < rpo.approved_at.dt.normalize()).sum())
    no_qc = int((~rc.receipt_id.isin(qc.receipt_id)).sum())
    inv_gate = int((rc.gate_date > rc.grn_date).sum())
    empty_gate = int(rc.gate_date.isna().sum())
    unapproved_pos = int(po.approved_at.isna().sum())
    so_bad_due = int((so.due_date < so.created_at.dt.normalize()).sum())
    canc_plan = int(
        plan.merge(so[["so_id", "status"]], on="so_id", how="left")
        .status.astype(str).str.lower().eq("cancelled").sum()
    )
    no_price_plan = int(
        plan.merge(
            sol.drop_duplicates(["so_id", "fg_code"])[["so_id", "fg_code", "unit_price"]],
            on=["so_id", "fg_code"],
            how="left",
        ).unit_price.isna().sum()
    )
    pending_bom_lines = int((bom.bom_status == "pending").sum())
    dup_act = int(act.duplicated().sum())
    free_snap_rows = int(inv.so_id.isna().sum())

    return [
        dict(
            table="purchase_order_lines",
            issue="Exact duplicate PO line rows",
            count=5,
            severity="Fixed",
            handling="Deduplicated on po_line_id to prevent double-counting ordered quantity.",
        ),
        dict(
            table="inventory_snapshots",
            issue="Randomly missing earmarked stock records (~5% per snapshot)",
            count=88,
            severity="Recovered visibly",
            handling="Reconstructed strictly from leak-free QC-passed receipts minus prior builds (< as_of); flagged on every affected part and line.",
        ),
        dict(
            table="inventory_snapshots",
            issue="Unallocated Kanban consumables (10 C-class RMs, 0 POs ever)",
            count=free_snap_rows,
            severity="Modeled",
            handling="Auto-detected from snapshots & PO history; treated as Kanban buffer stock (Ready while >0) instead of false 'PO not raised'.",
        ),
        dict(
            table="production_actuals",
            issue="Exact duplicate build rows on catch-up days",
            count=dup_act,
            severity="Verified & kept",
            handling="Kept all 44 rows: verified summed builds never exceed planned qty at SO+FG level (e.g. SO-144 CH-75-AB = 1,200 exact).",
        ),
        dict(
            table="purchase_order_lines",
            issue="Placeholder 0-day promised_date (promised == created_date)",
            count=zero_day_prom,
            severity="Handled",
            handling="Ignored placeholder promise dates and used vendor post-approval Kaplan-Meier lead-time curve instead.",
        ),
        dict(
            table="receipts",
            issue="Receipts arriving before PO approved_at (retroactive approval)",
            count=rc_before_app,
            severity="Handled",
            handling="Never block already-received stock on approval; anchored historical clock to created_at for retroactive approvals.",
        ),
        dict(
            table="receipts",
            issue="Missing gate_date / inverted gate_date > grn_date",
            count=empty_gate + inv_gate,
            severity="Fixed",
            handling=f"Filled {empty_gate} empty gate_dates and corrected {inv_gate} inverted gate_dates (> grn_date) using grn_date as arrival_date.",
        ),
        dict(
            table="purchase_orders",
            issue="Unapproved draft POs (including 7 with partial/full receipts)",
            count=unapproved_pos,
            severity="Risk signal",
            handling=f"Counted actual received stock on the {draft_with_rc} draft POs with receipts; applied approval risk penalty to remaining open qty.",
        ),
        dict(
            table="receipts / quality_checks",
            issue="Receipts awaiting incoming quality check (IQC)",
            count=no_qc,
            severity="Risk signal",
            handling="Excluded from usable stock; modeled separately as 'In quality check' using empirical GRN->IQC lag and vendor yield.",
        ),
        dict(
            table="production_plan",
            issue="Plan lines belonging to cancelled sales orders (SO-113)",
            count=canc_plan,
            severity="Excluded visibly",
            handling="Excluded from readiness score and value at risk; count displayed on dashboard header.",
        ),
        dict(
            table="production_plan",
            issue="Plan lines with no matching sales_order_lines price (SO-128 CH-60-BB)",
            count=no_price_plan,
            severity="Flagged",
            handling="Included in unit readiness score, excluded from rupee value-weighted totals, and labeled 'Price missing' in UI.",
        ),
        dict(
            table="bom",
            issue="Pending BOM lines (CH-90-BC, HB-4B-BR in January draft)",
            count=pending_bom_lines,
            severity="Risk signal",
            handling="Capped readiness at pending_bom factor and routed chase action to NPD Head.",
        ),
        dict(
            table="sales_orders / purchase_order_lines",
            issue="Inverted SO due_date < created_at (2) & over-received PO lines (7)",
            count=so_bad_due + over_recv,
            severity="Flagged",
            handling="Excluded inverted due dates from urgency logic; capped open_qty at 0 on over-received PO lines.",
        ),
    ]


def init_db(data_dir=None, db_path=None):
    """Load cleaned CSV tables + bonus inbox into SQLite for fast, reproducible API queries."""
    path = db_path or os.environ.get("DB_PATH") or DB_PATH
    t = load(data_dir=data_dir, verbose=False)
    health = compute_data_health(t)
    inbox_path = resolve_bonus_inbox_path(data_dir)

    conn = sqlite3.connect(path)
    try:
        for name, df in t.items():
            out = df.copy()
            for col in DATE_COLS.get(name, []):
                if col in out.columns:
                    out[col] = out[col].dt.strftime("%Y-%m-%d %H:%M:%S")
            out.to_sql(name, conn, if_exists="replace", index=False)

        pd.DataFrame(health).to_sql("data_quality_log", conn, if_exists="replace", index=False)

        if inbox_path and os.path.exists(inbox_path):
            inbox = pd.read_csv(inbox_path)
            inbox.to_sql("value_chain_inbox", conn, if_exists="replace", index=False)
    finally:
        conn.close()

    return t, health


def load_tables_from_db(db_path=None):
    """Read cleaned tables back from SQLite with parsed datetimes."""
    path = db_path or os.environ.get("DB_PATH") or DB_PATH
    if not os.path.exists(path):
        init_db(db_path=path)

    conn = sqlite3.connect(path)
    try:
        cur = conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        table_names = [row[0] for row in cur.fetchall()]
        t = {}
        for name in table_names:
            df = pd.read_sql_query(f'SELECT * FROM "{name}"', conn)
            for col in DATE_COLS.get(name, []):
                if col in df.columns:
                    df[col] = pd.to_datetime(df[col], errors="coerce")
            t[name] = df
    finally:
        conn.close()
    return t


if __name__ == "__main__":
    t, health = init_db()
    print(f"Initialized SQLite DB at {DB_PATH} with {len(t)} factory tables + {len(health)} data-health entries.")
