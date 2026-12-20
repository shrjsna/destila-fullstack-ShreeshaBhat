import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from data_loader import load, resolve_data_dir
from main import FRONTEND_DIST_DIR, app
from score_engine import (
    actual_ratio,
    chase_list,
    detect_kanban_rms,
    fit_km,
    km_surv,
    known_data,
    n_at_risk_after,
    score,
    stock_at,
)


@pytest.fixture(scope="module")
def tables():
    return load(verbose=False)


def test_kaplan_meier_exact_survival_and_censoring():
    # Uncensored [10, 20, 30] -> S(5)=1, S(10)=2/3, S(20)=1/3, S(30)=0
    ev, sv, all_t = fit_km(np.array([10, 20, 30]), np.array([]))
    assert km_surv(ev, sv, 5) == pytest.approx(1.0)
    assert km_surv(ev, sv, 10) == pytest.approx(2 / 3)
    assert km_surv(ev, sv, 20) == pytest.approx(1 / 3)
    assert km_surv(ev, sv, 30) == pytest.approx(0.0)
    assert n_at_risk_after(all_t, 10) == 2

    # Right-censored: 3 completed at [26, 28, 30] + 15 stuck open at 40
    # Conditional P(T <= 30 | T > 25) must be 3/18 = 16.7%, NOT 100%!
    ev2, sv2, all_t2 = fit_km(np.array([26, 28, 30]), np.array([40] * 15))
    p_cond = 1.0 - km_surv(ev2, sv2, 30) / km_surv(ev2, sv2, 25)
    assert p_cond == pytest.approx(3 / 18, abs=1e-6)
    assert n_at_risk_after(all_t2, 35) == 15


def test_no_future_leakage_in_known_data(tables):
    asof = pd.Timestamp("2026-11-01")
    pol, rcq = known_data(tables, asof)
    assert (pol.created_at < asof).all()
    assert (pol.approved_at.dropna() < asof).all()
    assert (rcq.arrival_date < asof).all()
    assert (rcq.checked_at.dropna() < asof).all()
    assert "qty_received" not in pol.columns


def test_kanban_detection_finds_all_10_consumables(tables):
    k_nov = detect_kanban_rms(tables, pd.Timestamp("2026-11-01"))
    k_dec = detect_kanban_rms(tables, pd.Timestamp("2026-12-15"))
    assert len(k_nov) == 10
    assert k_nov == k_dec
    assert "RM-SCR-0408" in k_dec


def test_stock_rollforward_matches_real_nov2_snapshot(tables):
    asof = pd.Timestamp("2026-11-02")
    pol, rcq = known_data(tables, asof)
    bom = tables["bom"].sort_values("bom_status").drop_duplicates(["fg_code", "rm_code"])
    kanban = detect_kanban_rms(tables, asof)

    inv = tables["inventory_snapshots"]
    t2 = dict(tables)
    t2["inventory_snapshots"] = inv[inv.snapshot_date != asof]
    st, snap, rec = stock_at(t2, asof, pol, rcq, bom, reconstruct_missing=True)
    assert snap == pd.Timestamp("2026-10-26")
    assert len(rec) > 0

    real = inv[(inv.snapshot_date == asof) & inv.so_id.notna()].groupby(["so_id", "rm_code"]).qty_usable.sum()
    pred = pd.Series({k: v for k, v in st.items() if k[0] != "FREE" and k[1] not in kanban})
    x = pd.concat([pred.rename("pred"), real.rename("real")], axis=1).fillna(0)
    present = x[x.real > 0]
    match_rate = (present.pred - present.real).abs().lt(0.5).mean()
    assert match_rate > 0.995


def test_same_truck_correlation_vs_independent_pos():
    """Two missing parts on the SAME PO must score higher than on two DIFFERENT POs."""
    # Synthetic minimal dataset
    base = dict(
        vendors=pd.DataFrame([dict(vendor_id="V1", name="V1", country="India", lane="Domestic")]),
        customers=pd.DataFrame([dict(customer_id="C1", name="Cust", segment="Retail")]),
        people=pd.DataFrame([dict(person_id="P08", name="Buyer", department="Procurement", role="Buyer")]),
        products=pd.DataFrame([
            dict(product_code="FG1", name="FG1", type="FG", category="Cat", uom="pcs"),
            dict(product_code="RM1", name="RM1", type="RM", category="Cat", uom="pcs"),
            dict(product_code="RM2", name="RM2", type="RM", category="Cat", uom="pcs"),
        ]),
        bom=pd.DataFrame([
            dict(fg_code="FG1", rm_code="RM1", qty_per_fg=1, bom_version=1, bom_status="approved"),
            dict(fg_code="FG1", rm_code="RM2", qty_per_fg=1, bom_version=1, bom_status="approved"),
        ]),
        sales_orders=pd.DataFrame([dict(
            so_id="SO1", customer_id="C1", created_at=pd.Timestamp("2026-11-01"),
            due_date=pd.Timestamp("2026-12-31"), salesperson_id="P02", status="confirmed",
        )]),
        sales_order_lines=pd.DataFrame([dict(so_line_id="L1", so_id="SO1", fg_code="FG1", qty=100, unit_price=1000.0)]),
        production_plan=pd.DataFrame([dict(
            plan_line_id="PL1", plan_version="2026-12 final", plan_status="final",
            build_date=pd.Timestamp("2026-12-20"), so_id="SO1", fg_code="FG1", planned_qty=100,
        )]),
        production_actuals=pd.DataFrame(columns=["build_date", "so_id", "fg_code", "built_qty"]),
        inventory_snapshots=pd.DataFrame([dict(
            snapshot_date=pd.Timestamp("2026-12-15"), rm_code="RM-DUMMY", so_id=np.nan, qty_usable=100,
        )]),
    )
    # Historical completed POs for V1: 5 arrive in 5 days, 5 arrive in 25 days -> P(<=15 | >0) = 0.50
    hist_pos = [
        dict(po_id=f"H{i}", vendor_id="V1", buyer_id="P08", so_id="SO0",
             created_at=pd.Timestamp("2026-09-01"), approved_at=pd.Timestamp("2026-09-01"),
             currency="INR", status="approved")
        for i in range(10)
    ]
    hist_lines = [
        dict(po_line_id=f"H{i}-1", po_id=f"H{i}", rm_code="RM1", qty=100, unit_price=10.0,
             promised_date=pd.Timestamp("2026-09-01"), qty_received=100)
        for i in range(10)
    ]
    hist_rc = [
        dict(receipt_id=f"R{i}", po_line_id=f"H{i}-1",
             gate_date=pd.Timestamp("2026-09-06") if i < 5 else pd.Timestamp("2026-09-26"),
             grn_date=pd.Timestamp("2026-09-06") if i < 5 else pd.Timestamp("2026-09-26"),
             arrival_date=pd.Timestamp("2026-09-06") if i < 5 else pd.Timestamp("2026-09-26"),
             qty=100)
        for i in range(10)
    ]
    hist_qc = [
        dict(receipt_id=f"R{i}",
             checked_at=pd.Timestamp("2026-09-06") if i < 5 else pd.Timestamp("2026-09-26"),
             qty_passed=100, qty_rejected=0, checked_by="P14")
        for i in range(10)
    ]

    # Case A: RM1 and RM2 on the SAME PO (same truck -> ~0.50)
    t_same = {k: v.copy() for k, v in base.items()}
    t_same["purchase_orders"] = pd.DataFrame(hist_pos + [
        dict(po_id="P-SHARED", vendor_id="V1", buyer_id="P08", so_id="SO1",
             created_at=pd.Timestamp("2026-12-14"), approved_at=pd.Timestamp("2026-12-14"),
             currency="INR", status="approved")
    ])
    t_same["purchase_order_lines"] = pd.DataFrame(hist_lines + [
        dict(po_line_id="P-SHARED-1", po_id="P-SHARED", rm_code="RM1", qty=100, unit_price=10.0,
             promised_date=pd.Timestamp("2026-12-14"), qty_received=0),
        dict(po_line_id="P-SHARED-2", po_id="P-SHARED", rm_code="RM2", qty=100, unit_price=10.0,
             promised_date=pd.Timestamp("2026-12-14"), qty_received=0),
    ])
    t_same["receipts"] = pd.DataFrame(hist_rc)
    t_same["quality_checks"] = pd.DataFrame(hist_qc)

    # Case B: RM1 and RM2 on TWO DIFFERENT POs (independent -> ~0.25)
    t_diff = {k: v.copy() for k, v in base.items()}
    t_diff["purchase_orders"] = pd.DataFrame(hist_pos + [
        dict(po_id="P-A", vendor_id="V1", buyer_id="P08", so_id="SO1",
             created_at=pd.Timestamp("2026-12-14"), approved_at=pd.Timestamp("2026-12-14"),
             currency="INR", status="approved"),
        dict(po_id="P-B", vendor_id="V1", buyer_id="P08", so_id="SO1",
             created_at=pd.Timestamp("2026-12-14"), approved_at=pd.Timestamp("2026-12-14"),
             currency="INR", status="approved"),
    ])
    t_diff["purchase_order_lines"] = pd.DataFrame(hist_lines + [
        dict(po_line_id="P-A-1", po_id="P-A", rm_code="RM1", qty=100, unit_price=10.0,
             promised_date=pd.Timestamp("2026-12-14"), qty_received=0),
        dict(po_line_id="P-B-1", po_id="P-B", rm_code="RM2", qty=100, unit_price=10.0,
             promised_date=pd.Timestamp("2026-12-14"), qty_received=0),
    ])
    t_diff["receipts"] = pd.DataFrame(hist_rc)
    t_diff["quality_checks"] = pd.DataFrame(hist_qc)

    _, _, q_same, _ = score("2026-12-15", "2026-12 final", t=t_same, mode="within_month", verbose=False)
    _, _, q_diff, _ = score("2026-12-15", "2026-12 final", t=t_diff, mode="within_month", verbose=False)
    assert 0.42 <= q_same <= 0.58
    assert 0.18 <= q_diff <= 0.32
    assert q_same > q_diff + 0.15


def test_yield_haircut_does_not_mislabel_open_po_as_short():
    """An open PO covering 100% gross qty with 95% vendor yield must be 'PO with supplier', not 'Received, short'."""
    t = dict(
        vendors=pd.DataFrame([dict(vendor_id="V1", name="V1", country="India", lane="Domestic")]),
        customers=pd.DataFrame([dict(customer_id="C1", name="Cust", segment="Retail")]),
        people=pd.DataFrame([dict(person_id="P08", name="Buyer", department="Procurement", role="Buyer")]),
        products=pd.DataFrame([
            dict(product_code="FG1", name="FG1", type="FG", category="Cat", uom="pcs"),
            dict(product_code="RM1", name="RM1", type="RM", category="Cat", uom="pcs"),
        ]),
        bom=pd.DataFrame([
            dict(fg_code="FG1", rm_code="RM1", qty_per_fg=1, bom_version=1, bom_status="approved"),
        ]),
        sales_orders=pd.DataFrame([dict(
            so_id="SO1", customer_id="C1", created_at=pd.Timestamp("2026-11-01"),
            due_date=pd.Timestamp("2026-12-31"), salesperson_id="P02", status="confirmed",
        )]),
        sales_order_lines=pd.DataFrame([dict(so_line_id="L1", so_id="SO1", fg_code="FG1", qty=100, unit_price=1000.0)]),
        production_plan=pd.DataFrame([dict(
            plan_line_id="PL1", plan_version="2026-12 final", plan_status="final",
            build_date=pd.Timestamp("2026-12-20"), so_id="SO1", fg_code="FG1", planned_qty=100,
        )]),
        production_actuals=pd.DataFrame(columns=["build_date", "so_id", "fg_code", "built_qty"]),
        inventory_snapshots=pd.DataFrame([dict(
            snapshot_date=pd.Timestamp("2026-12-15"), rm_code="RM-DUMMY", so_id=np.nan, qty_usable=100,
        )]),
        purchase_orders=pd.DataFrame(
            [
                dict(po_id=f"H{i}", vendor_id="V1", buyer_id="P08", so_id="SO0",
                     created_at=pd.Timestamp("2026-09-01"), approved_at=pd.Timestamp("2026-09-01"),
                     currency="INR", status="approved")
                for i in range(10)
            ]
            + [
                dict(po_id="P-OPEN", vendor_id="V1", buyer_id="P08", so_id="SO1",
                     created_at=pd.Timestamp("2026-12-10"), approved_at=pd.Timestamp("2026-12-10"),
                     currency="INR", status="approved")
            ]
        ),
        purchase_order_lines=pd.DataFrame(
            [
                dict(po_line_id=f"H{i}-1", po_id=f"H{i}", rm_code="RM1", qty=100, unit_price=10.0,
                     promised_date=pd.Timestamp("2026-09-01"), qty_received=100)
                for i in range(10)
            ]
            + [
                dict(po_line_id="P-OPEN-1", po_id="P-OPEN", rm_code="RM1", qty=100, unit_price=10.0,
                     promised_date=pd.Timestamp("2026-12-10"), qty_received=0)
            ]
        ),
        receipts=pd.DataFrame([
            dict(receipt_id=f"R{i}", po_line_id=f"H{i}-1",
                 gate_date=pd.Timestamp("2026-09-10"), grn_date=pd.Timestamp("2026-09-10"),
                 arrival_date=pd.Timestamp("2026-09-10"), qty=100)
            for i in range(10)
        ]),
        quality_checks=pd.DataFrame([
            dict(receipt_id=f"R{i}", checked_at=pd.Timestamp("2026-09-10"),
                 qty_passed=95, qty_rejected=5, checked_by="P14")
            for i in range(10)
        ]),
    )
    L, parts, _, _ = score("2026-12-15", "2026-12 final", t=t, mode="within_month", verbose=False)
    assert L.iloc[0]["bottleneck_stage"] == "PO with supplier"
    assert parts.iloc[0]["stage"] == "PO with supplier"


def test_chase_list_reconciles_100_percent_with_headline(tables):
    L, _, _, _ = score("2026-12-15", "2026-12 final", t=tables, mode="within_month", verbose=False)
    ch = chase_list(L, tables, top_n=None)
    assert ch.units_at_risk.sum() == pytest.approx((L.planned_qty - L.ready_exp).sum(), abs=0.5)
    assert ch.val_at_risk.sum() == pytest.approx(L.value_at_risk.dropna().sum(), abs=1.0)


def test_november_backtest_is_calibrated_and_fifo_exact(tables):
    _, _, q_nov, _ = score("2026-11-01", "2026-11 final", t=tables, mode="within_month", verbose=False)
    act = actual_ratio(tables, "2026-11 final")
    assert act["planned_units"] == 21800
    assert act["built_fifo_units"] == 11520
    assert act["built_cap_units"] == 11770
    assert abs(q_nov - act["units_fifo"]) < 0.06  # within 6 percentage points


def test_api_endpoints_and_totals_agreement():
    client = TestClient(app)
    r = client.get("/api/overview", params={"as_of": "2026-12-15", "plan_version": "2026-12 final"})
    assert r.status_code == 200
    ov = r.json()
    # Daily totals must add up to month headline
    assert sum(d["planned_units"] for d in ov["daily"]) == pytest.approx(ov["headline"]["planned_units"], abs=0.5)
    assert sum(d["ready_units"] for d in ov["daily"]) == pytest.approx(ov["headline"]["ready_units"], abs=1.0)
    assert sum(o["value_at_risk"] for o in ov["orders"]) == pytest.approx(ov["headline"]["value_at_risk"], abs=5.0)

    # Chase list + What-if
    ch = client.get("/api/chase-list").json()
    assert ch["reconciliation"]["matches_exact"] is True
    top_po = next(a["po_id"] for a in ch["actions"] if a["po_id"])
    wf = client.post("/api/what-if", json={
        "as_of": "2026-12-15",
        "plan_version": "2026-12 final",
        "mode": "within_month",
        "interventions": [{"type": "po_arrives", "po_id": top_po}],
    })
    assert wf.status_code == 200
    assert wf.json()["delta"]["units_unlocked"] > 0

    # Back-test & Bonus Inbox
    bt = client.get("/api/backtest")
    assert bt.status_code == 200
    assert bt.json()["november"]["planned_units"] == 21800

    ib = client.get("/api/inbox")
    assert ib.status_code == 200
    assert ib.json()["summary"]["total_unfiltered"] == 518

    # Unknown API routes must return 404 JSON (never swallowed by SPA fallback)
    missing = client.get("/api/does-not-exist")
    assert missing.status_code == 404

    # When frontend/dist is built, root serves the React SPA directly on the same port
    if (FRONTEND_DIST_DIR / "index.html").is_file():
        root_resp = client.get("/")
        assert root_resp.status_code == 200
        assert "<!DOCTYPE html>" in root_resp.text


def test_resolve_data_dir_honors_env_var(monkeypatch, tmp_path):
    tables_dir = tmp_path / "tables"
    tables_dir.mkdir()
    (tables_dir / "purchase_orders.csv").write_text("po_id\n", encoding="utf-8")

    # Supports pointing DATA_DIR at either data/ or data/tables/
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    assert resolve_data_dir() == str(tables_dir)

    monkeypatch.setenv("DATA_DIR", str(tables_dir))
    assert resolve_data_dir() == str(tables_dir)
