import numpy as np
import pandas as pd
from data_loader import load

# Tunable model parameters (calibrated & documented via November back-test)
PARAMS = dict(
    min_samples=8,        # min completed PO lines before falling back vendor -> lane -> all
    min_at_risk=3,        # min lines still at risk past t_now to prevent KM tail spikes
    floor=0.05,           # minimum arrival probability for POs beyond observed survival tail
    unapproved=0.60,      # probability multiplier for POs still awaiting approval at as-of date
    pending_bom=0.10,     # readiness cap for FGs whose BOM status is still 'pending'
    default_yield=0.97,   # fallback QC pass rate if a vendor has no prior QC history
    iqc_default_days=2,   # fallback GRN->QC lag when no historical QC records exist
    done_fill_ratio=0.95, # treat >=95% received & QC'd lines as completed (e.g., 152/153)
    blocked_thresh=0.15,  # lines below this readiness don't lock up shared PO capacity
    n_scenarios=1000,     # seeded Monte Carlo draws for exact partial-stock + same-truck roll-up
    seed=42,
)


def resolve_plan_version(plan_df, plan_version):
    versions = list(plan_df.plan_version.unique())
    if plan_version in versions:
        return plan_version
    matches = [v for v in versions if v.startswith(plan_version)]
    if len(matches) == 1:
        return matches[0]
    raise ValueError(f"Unknown plan_version '{plan_version}'. Available: {versions}")


def detect_kanban_rms(t, asof):
    """
    Identify C-class auto-replenished Kanban consumables strictly from data known at `asof`:
    RMs that appear ONLY as unallocated (blank so_id) stock in snapshots <= asof
    and have zero purchase orders created before `asof`.
    """
    inv = t["inventory_snapshots"]
    inv_k = inv[inv.snapshot_date <= asof]
    free_rms = set(inv_k.loc[inv_k.so_id.isna(), "rm_code"].unique())
    ear_rms = set(inv_k.loc[inv_k.so_id.notna(), "rm_code"].unique())

    po_k = t["purchase_orders"]
    po_ids = set(po_k.loc[po_k.created_at < asof, "po_id"])
    pol = t["purchase_order_lines"]
    po_rms = set(pol.loc[pol.po_id.isin(po_ids), "rm_code"].unique())
    return free_rms - ear_rms - po_rms


def known_data(t, asof):
    """Strictly filter POs, approvals, receipts, and QC to records known before `asof`."""
    po = t["purchase_orders"]
    po = po[po.created_at < asof].copy()
    po.loc[po.approved_at >= asof, "approved_at"] = pd.NaT
    po["so_id"] = po["so_id"].astype(object).replace("", np.nan).fillna("FREE")

    pol = (
        t["purchase_order_lines"]
        .drop(columns=["qty_received"])  # final qty_received is future info
        .merge(
            po[["po_id", "vendor_id", "buyer_id", "so_id", "created_at", "approved_at"]],
            on="po_id",
        )
    )
    pol["created_day"] = pol.created_at.dt.normalize()
    pol["approved_day"] = pol.approved_at.dt.normalize()
    # Effective supplier clock start: approved_day when approved, else created_day
    pol["eff_start"] = pol.approved_day.fillna(pol.created_day)
    # Promise is actionable only if strictly after effective supplier start
    pol["promise_real"] = pol.promised_date > pol.eff_start

    rc = t["receipts"]
    rc = rc[rc.arrival_date < asof].copy()
    qc = t["quality_checks"]
    qc = qc[qc.checked_at < asof].copy()

    rcq = rc.merge(
        qc[["receipt_id", "checked_at", "qty_passed", "qty_rejected"]],
        on="receipt_id",
        how="left",
    )
    return pol, rcq


def fit_km(cd, co):
    """Fit right-censored Kaplan-Meier survival curve S(t) = P(T > t)."""
    if len(cd) == 0:
        return np.array([]), np.array([]), np.array([])
    events, counts = np.unique(cd, return_counts=True)
    all_t = np.sort(np.concatenate([cd, co])) if len(co) > 0 else np.sort(cd)
    at_risk = len(all_t) - np.searchsorted(all_t, events, side="left")
    surv = np.cumprod(1.0 - counts / np.maximum(at_risk, 1))
    return events, surv, all_t


def km_surv(events, surv, t_val):
    """Evaluate precomputed Kaplan-Meier S(t) = P(T > t)."""
    if len(events) == 0:
        return 1.0
    idx = np.searchsorted(events, t_val, side="right") - 1
    return 1.0 if idx < 0 else float(surv[idx])


def n_at_risk_after(all_t, t_val):
    """Count of historical POs (completed or open) still in the risk set strictly past t_val."""
    if len(all_t) == 0:
        return 0
    return int(len(all_t) - np.searchsorted(all_t, t_val, side="right"))


def build_survival_models(pol, rcq, vendors, asof):
    """
    Right-censored Kaplan-Meier survival models measuring SUPPLIER delivery time
    (decoupled from internal PO approval delays!):
      1) delay past actionable promised_date (when promised_date > eff_start)
      2) post-approval lead time from eff_start (when promise was 0-day or pre-approval)
    Excludes unapproved draft POs from the supplier survival risk set (they are penalized
    separately via PARAMS['unapproved']) so internal approval waits don't corrupt vendor clocks.
    """
    recv = rcq.groupby("po_line_id").qty.sum().rename("recv")
    qc_cnt = rcq.groupby("po_line_id").checked_at.count().rename("qc_cnt")
    rc_cnt = rcq.groupby("po_line_id").receipt_id.count().rename("rc_cnt")
    last_chk = rcq.groupby("po_line_id").checked_at.max().rename("usable")

    d = (
        pol.join(recv, on="po_line_id")
        .join(qc_cnt, on="po_line_id")
        .join(rc_cnt, on="po_line_id")
        .join(last_chk, on="po_line_id")
        .merge(vendors[["vendor_id", "lane"]], on="vendor_id", how="left")
    )
    d["recv"] = d.recv.fillna(0)
    d["rc_cnt"] = d.rc_cnt.fillna(0)
    d["qc_cnt"] = d.qc_cnt.fillna(0)

    # Completed = >=95% received AND every receipt has completed IQC
    d["is_done"] = (d.recv >= PARAMS["done_fill_ratio"] * d.qty) & (d.rc_cnt > 0) & (d.qc_cnt == d.rc_cnt)
    # Only APPROVED open POs enter the supplier delivery risk set
    d["is_open"] = (~d["is_done"]) & d.approved_at.notna()

    # For retroactive approvals (goods arrived before approved_at), anchor clock at created_day
    usable_day = d.usable.dt.normalize()
    hist_start = d.eff_start.where(usable_day.isna() | (usable_day >= d.eff_start), d.created_day)

    d["lead_done"] = (usable_day - hist_start).dt.days.clip(lower=0)
    d["lead_open"] = (asof - d.eff_start).dt.days.clip(lower=0)
    d["delay_done"] = (usable_day - d.promised_date).dt.days
    d["delay_open"] = (asof - d.promised_date).dt.days

    lane_of = vendors.set_index("vendor_id").lane.to_dict()

    def pack(sub, done_col, open_col):
        cd = sub.loc[sub.is_done, done_col].dropna().values
        co = sub.loc[sub.is_open, open_col].dropna().values
        ev, sv, all_t = fit_km(cd, co)
        return len(cd), ev, sv, all_t

    lead_v = {v: pack(g, "lead_done", "lead_open") for v, g in d.groupby("vendor_id")}
    lead_l = {l: pack(g, "lead_done", "lead_open") for l, g in d.groupby("lane")}
    lead_all = pack(d, "lead_done", "lead_open")

    real = d[d.promise_real]
    del_v = {v: pack(g, "delay_done", "delay_open") for v, g in real.groupby("vendor_id")}
    del_l = {l: pack(g, "delay_done", "delay_open") for l, g in real.groupby("lane")}
    del_all = pack(real, "delay_done", "delay_open")

    # Empirical GRN -> QC clearance lag (days)
    iqc_lags = (
        rcq.dropna(subset=["checked_at"])
        .assign(lag=lambda x: (x.checked_at.dt.normalize() - x.grn_date).dt.days.clip(lower=0))
        .lag.values
    )
    if len(iqc_lags) == 0:
        iqc_lags = np.array([PARAMS["iqc_default_days"]])

    def pick(v, by_v, by_l, fallback, t_now):
        for cand in (by_v.get(v), by_l.get(lane_of.get(v)), fallback):
            if cand is None:
                continue
            n_c, ev, sv, all_t = cand
            if n_c >= PARAMS["min_samples"] and n_at_risk_after(all_t, t_now) >= PARAMS["min_at_risk"]:
                return ev, sv
        return None, None

    def p_po_usable(vendor_id, eff_start, promised_date, promise_real, target_date):
        if target_date < asof:
            return PARAMS["floor"]
        if promise_real:
            t_now = (asof - promised_date).days
            t_tgt = (target_date - promised_date).days
            ev, sv = pick(vendor_id, del_v, del_l, del_all, t_now)
        else:
            t_now = (asof - eff_start).days
            t_tgt = (target_date - eff_start).days
            ev, sv = pick(vendor_id, lead_v, lead_l, lead_all, t_now)

        if ev is None:
            return PARAMS["floor"]
        s_now = km_surv(ev, sv, t_now)
        if s_now <= 1e-9:
            return PARAMS["floor"]
        s_tgt = km_surv(ev, sv, t_tgt)
        prob = 1.0 - (s_tgt / s_now)
        return max(PARAMS["floor"], min(1.0, float(prob)))

    def p_iqc_clear(days_left):
        if days_left < 0:
            return PARAMS["floor"]
        return max(PARAMS["floor"], float((iqc_lags <= days_left).mean()))

    return p_po_usable, p_iqc_clear


def vendor_yields(pol, rcq):
    y = rcq.dropna(subset=["qty_passed"]).merge(pol[["po_line_id", "vendor_id"]], on="po_line_id")
    g = y.groupby("vendor_id")[["qty_passed", "qty_rejected"]].sum()
    return (g.qty_passed / (g.qty_passed + g.qty_rejected)).to_dict()


def stock_at(t, asof, pol, rcq, bom, reconstruct_missing=True):
    """
    Usable stock at `asof` (start-of-day, i.e., activity strictly < asof):
      1) Takes latest snapshot <= asof (verified SOD: activity < snap) and rolls forward
         over [snap, asof) with QC-passed receipts minus actual build consumption.
      2) When reconstruct_missing=True, compares against the leak-free QC ledger (< asof)
         to recover ~5% randomly dropped snapshot rows and returns them in `reconstructed`
         so missing stock records are handled visibly, not silently.
    """
    inv = t["inventory_snapshots"]
    snap = inv.snapshot_date[inv.snapshot_date <= asof].max()
    s = inv[inv.snapshot_date == snap].copy()
    s["so_id"] = s.so_id.astype(object).replace("", np.nan).fillna("FREE")
    base = s.groupby(["so_id", "rm_code"]).qty_usable.sum()

    m_win = rcq[rcq.checked_at.dt.normalize() >= snap].merge(
        pol[["po_line_id", "so_id", "rm_code"]], on="po_line_id"
    )
    add_win = m_win.groupby(["so_id", "rm_code"]).qty_passed.sum()
    st = base.add(add_win, fill_value=0).to_dict()

    act = t["production_actuals"]
    act_win = act[(act.build_date >= snap) & (act.build_date < asof)]
    if len(act_win):
        use = act_win.merge(bom[["fg_code", "rm_code", "qty_per_fg"]], on="fg_code")
        use["q"] = use.built_qty * use.qty_per_fg
        for (so_id, rm), q in use.groupby(["so_id", "rm_code"]).q.sum().items():
            k = (so_id, rm)
            take = min(q, st.get(k, 0.0))
            if take > 0:
                st[k] = st[k] - take
            rest = q - take
            if rest > 0 and ("FREE", rm) in st:
                st[("FREE", rm)] = max(0.0, st[("FREE", rm)] - rest)

    reconstructed = {}
    if reconstruct_missing:
        m_all = rcq.dropna(subset=["qty_passed"]).merge(
            pol[["po_line_id", "so_id", "rm_code"]], on="po_line_id"
        )
        passed_all = m_all[m_all.so_id != "FREE"].groupby(["so_id", "rm_code"]).qty_passed.sum()

        act_all = act[act.build_date < asof]
        if len(act_all):
            use_all = act_all.merge(bom[["fg_code", "rm_code", "qty_per_fg"]], on="fg_code")
            use_all["q"] = use_all.built_qty * use_all.qty_per_fg
            used_all = use_all.groupby(["so_id", "rm_code"]).q.sum()
            ledger = passed_all.sub(used_all, fill_value=0).clip(lower=0)
        else:
            ledger = passed_all.clip(lower=0)
        for key, l_qty in ledger[ledger > 0].items():
            cur = st.get(key, 0.0)
            if l_qty > cur + 0.5:
                reconstructed[key] = float(l_qty - cur)
                st[key] = float(l_qty)

    return st, snap, reconstructed


def prior_backlog_by_key(t, mstart):
    """Unbuilt units from earlier final plans as of `mstart` (FIFO carryover)."""
    so = t["sales_orders"]
    p = t["production_plan"]
    prior_p = p[(p.plan_status == "final") & (p.build_date < mstart)].merge(
        so[["so_id", "status"]], on="so_id", how="left"
    )
    prior_p = prior_p[~prior_p.status.astype(str).str.lower().eq("cancelled")]
    pl = prior_p.groupby(["so_id", "fg_code"]).planned_qty.sum()

    act = t["production_actuals"]
    b = act[act.build_date < mstart].groupby(["so_id", "fg_code"]).built_qty.sum()
    if len(pl) == 0:
        return pd.Series(dtype=float, index=pd.MultiIndex.from_tuples([], names=["so_id", "fg_code"]))
    if len(b) == 0:
        return pl.clip(lower=0)
    return pl.sub(b, fill_value=0).clip(lower=0)


def _eval_and_commit_line(
    so_id,
    remaining,
    rm_items,
    target_date,
    asof,
    kanban_rms,
    stock,
    po_pools,
    po_u,
    reconstructed,
    p_po_usable,
    p_iqc_clear,
    N,
    po_shifts=None,
):
    """
    Two-phase kitting simulation for one plan/backlog line:
      Phase 1 (Read-only): evaluate each RM's stock + IQC + PO scenario availability and compute
                           line_frac = E[min_rm(avail_rm / need_rm)] with same-truck correlation.
      Phase 2 (Commit):    consume ONLY expected buildable qty (line_frac * need) from stock
                           and PO capacity (blocked FGs do NOT steal shared parts from buildable FGs!).
    """
    days_left = (target_date - asof).days
    line_scen = np.ones(N, dtype=float)
    certain_fracs = []
    max_cov_fracs = []
    worst = dict(score=2.0, rm=None, stage="Ready", po=None, vendor=None, buyer=None)
    line_reconstructed = False
    rm_eval = []

    # --- Phase 1: Read-only evaluation ---
    for b in rm_items:
        need = float(remaining * b.qty_per_fg)
        so_key = (so_id, b.rm_code)
        fr_key = ("FREE", b.rm_code)
        is_reconstructed = so_key in reconstructed
        if is_reconstructed:
            line_reconstructed = True

        if b.rm_code in kanban_rms and stock.get(fr_key, 0.0) > 0:
            cov_stock = need
            cov_iqc = 0.0
            cov_po = 0.0
            gap = 0.0
            avail = np.full(N, need, dtype=float)
            stage = "Ready (Kanban)"
            po_ref = buyer_ref = vendor_ref = None
            is_kanban = True
        else:
            is_kanban = False
            take_so = min(need, stock.get(so_key, 0.0))
            rem = need - take_so
            take_fr = min(rem, stock.get(fr_key, 0.0))
            cov_stock = take_so + take_fr
            gap = need - cov_stock

            cov_iqc = 0.0
            cov_po = 0.0
            avail = np.full(N, cov_stock, dtype=float)
            stage = "Ready (recovered stock)" if is_reconstructed else "Ready"
            po_ref = buyer_ref = vendor_ref = None

            if gap > 0:
                pools = po_pools.get(so_key, []) + po_pools.get(fr_key, [])
                pr_iqc = p_iqc_clear(days_left)
                risk_candidates = []
                yield_haircut = 0.0

                for pl in pools:
                    if gap <= 0:
                        break
                    if pl["inqc_rem"] > 0:
                        tk = min(gap, pl["inqc_rem"])
                        cov_iqc += tk
                        gap -= tk
                        yld_v = max(pl["yld"], 1e-6)
                        yield_haircut += tk * (1.0 / yld_v - 1.0)
                        avail += tk * (po_u[("IQC", pl["po_id"])] < pr_iqc)
                        exp_loss = tk * (1.0 - pr_iqc)
                        risk_candidates.append(
                            (exp_loss, tk, "In quality check", pl["po_id"], pl["buyer_id"], pl["vendor_id"])
                        )

                for pl in pools:
                    if gap <= 0:
                        break
                    if pl["open_rem"] > 0:
                        tk = min(gap, pl["open_rem"])
                        cov_po += tk
                        gap -= tk
                        yld_v = max(pl["yld"], 1e-6)
                        yield_haircut += tk * (1.0 / yld_v - 1.0)
                        shift = (po_shifts or {}).get(pl["po_id"], 0)
                        eff_target = target_date - pd.Timedelta(days=shift)
                        pr_po = p_po_usable(
                            pl["vendor_id"],
                            pl["eff_start"],
                            pl["promised_date"],
                            pl["promise_real"],
                            eff_target,
                        )
                        if not pl["approved"]:
                            pr_po *= PARAMS["unapproved"]
                            st_lbl = "PO awaiting approval"
                        else:
                            st_lbl = "PO with supplier"
                        avail += tk * (po_u[("PO", pl["po_id"])] < pr_po)
                        exp_loss = tk * (1.0 - pr_po)
                        risk_candidates.append(
                            (exp_loss, tk, st_lbl, pl["po_id"], pl["buyer_id"], pl["vendor_id"])
                        )

                if gap > 0:
                    if len(pools) == 0:
                        risk_candidates.append((gap, gap, "PO not raised", None, None, None))
                    else:
                        # Only blame "Received, short (no open PO)" for genuine unbacked shortfall
                        # beyond the expected QC-yield haircut on active open PO / IQC quantities.
                        true_short = max(0.0, gap - yield_haircut)
                        if true_short > 1e-6 or not risk_candidates:
                            risk_candidates.append(
                                (
                                    true_short if true_short > 1e-6 else gap,
                                    gap,
                                    "Received, short (no open PO)",
                                    pools[-1]["po_id"],
                                    pools[-1]["buyer_id"],
                                    pools[-1]["vendor_id"],
                                )
                            )

                if risk_candidates:
                    _, _, stage, po_ref, buyer_ref, vendor_ref = max(
                        risk_candidates, key=lambda x: (x[0], x[1])
                    )

        rm_scen = np.minimum(1.0, avail / need)
        if b.bom_status == "pending":
            stage = "BOM not approved"
            rm_scen = rm_scen * PARAMS["pending_bom"]

        line_scen = np.minimum(line_scen, rm_scen)
        rm_exp = float(rm_scen.mean())
        certain_fracs.append(cov_stock / need)
        max_cov_fracs.append((cov_stock + cov_iqc + cov_po) / need)

        if rm_exp < worst["score"]:
            worst = dict(
                score=rm_exp,
                rm=b.rm_code,
                stage=stage,
                po=po_ref,
                vendor=vendor_ref,
                buyer=buyer_ref,
            )

        rm_eval.append(
            dict(
                rm_code=b.rm_code,
                is_kanban=is_kanban,
                need=need,
                cov_stock=cov_stock,
                cov_iqc=cov_iqc,
                cov_po=cov_po,
                unbacked=gap,
                rm_exp_frac=rm_exp,
                stage=stage,
                po_id=po_ref,
                vendor_id=vendor_ref,
                buyer_id=buyer_ref,
                stock_reconstructed=is_reconstructed,
            )
        )

    line_f = float(line_scen.mean())
    certain_f = min(certain_fracs) if certain_fracs else 1.0
    max_cov_f = min(max_cov_fracs) if max_cov_fracs else 1.0

    # --- Phase 2: Commit ONLY expected buildable consumption (blocked FGs don't hoard parts!) ---
    for item in rm_eval:
        if item["is_kanban"]:
            continue
        so_key = (so_id, item["rm_code"])
        fr_key = ("FREE", item["rm_code"])

        # Consume expected buildable qty from stock first
        to_take_stock = item["need"] * line_f
        t_so = min(to_take_stock, stock.get(so_key, 0.0))
        if t_so > 0:
            stock[so_key] = stock[so_key] - t_so
        rem_st = to_take_stock - t_so
        t_fr = min(rem_st, stock.get(fr_key, 0.0))
        if t_fr > 0:
            stock[fr_key] = stock[fr_key] - t_fr

        # For viable lines, also reserve remaining PO/IQC capacity up to max_cov_f * need
        if line_f >= PARAMS["blocked_thresh"]:
            po_claim = max(0.0, item["need"] * max_cov_f - (t_so + t_fr))
            if po_claim > 0:
                pools = po_pools.get(so_key, []) + po_pools.get(fr_key, [])
                for pl in pools:
                    if po_claim <= 0:
                        break
                    if pl["inqc_rem"] > 0:
                        tk = min(po_claim, pl["inqc_rem"])
                        pl["inqc_rem"] -= tk
                        po_claim -= tk
                for pl in pools:
                    if po_claim <= 0:
                        break
                    if pl["open_rem"] > 0:
                        tk = min(po_claim, pl["open_rem"])
                        pl["open_rem"] -= tk
                        po_claim -= tk

    return line_f, certain_f, max_cov_f, worst, line_reconstructed, rm_eval


def score(
    asof,
    plan_version,
    t=None,
    mode="within_month",
    reconstruct_missing_stock=True,
    po_shifts=None,
    verbose=True,
):
    """
    Compute Plan Readiness Score per line, part, and month.
      mode='within_month': target date = month-end (matches monthly back-test & scores backlog).
      mode='on_time':      target date = each plan line's exact build_date
                           (past-due unbuilt backlog lines are floored at PARAMS['floor']).
    """
    asof = pd.Timestamp(asof)
    t = t or load(verbose=False)
    plan_version = resolve_plan_version(t["production_plan"], plan_version)
    mstart = pd.Timestamp(plan_version[:7] + "-01")
    mend = mstart + pd.offsets.MonthEnd(0)

    bom = t["bom"].sort_values("bom_status").drop_duplicates(["fg_code", "rm_code"])
    bom_by_fg = {fg: list(g.itertuples()) for fg, g in bom.groupby("fg_code")}
    kanban_rms = detect_kanban_rms(t, asof)
    pol, rcq = known_data(t, asof)
    p_po_usable, p_iqc_clear = build_survival_models(pol, rcq, t["vendors"], asof)
    yld_map = vendor_yields(pol, rcq)
    stock, snap, reconstructed = stock_at(
        t, asof, pol, rcq, bom, reconstruct_missing=reconstruct_missing_stock
    )

    # Open PO / pending IQC capacity pools as known at `asof`
    recv = rcq.groupby("po_line_id").qty.sum().rename("recv")
    inqc = rcq[rcq.qty_passed.isna()].groupby("po_line_id").qty.sum().rename("inqc")
    ps = pol.join(recv, on="po_line_id").join(inqc, on="po_line_id")
    ps["recv"] = ps.recv.fillna(0)
    ps["inqc"] = ps.inqc.fillna(0)
    ps["open_qty"] = (ps.qty - ps.recv).clip(lower=0)
    ps["yld"] = ps.vendor_id.map(lambda v: yld_map.get(v, PARAMS["default_yield"]))

    po_pools = {}
    for (so_id, rm), g in ps.groupby(["so_id", "rm_code"]):
        po_pools[(so_id, rm)] = [
            dict(
                po_id=r.po_id,
                po_line_id=r.po_line_id,
                vendor_id=r.vendor_id,
                buyer_id=r.buyer_id,
                eff_start=r.eff_start,
                promised_date=r.promised_date,
                promise_real=r.promise_real,
                approved=pd.notna(r.approved_at),
                yld=float(r.yld),
                inqc_rem=float(r.inqc * r.yld),
                open_rem=float(r.open_qty * r.yld),
            )
            for r in g.sort_values("promised_date").itertuples()
        ]

    # Pre-seed uniform scenario vectors per PO in deterministic sorted order
    N = PARAMS["n_scenarios"]
    rng = np.random.default_rng(PARAMS["seed"])
    po_u = {}
    for pid in sorted(ps.po_id.unique()):
        po_u[("IQC", pid)] = rng.random(N)
        po_u[("PO", pid)] = rng.random(N)

    # Prior-month backlog as of mstart vs builds completed in [mstart, asof)
    backlog_start = prior_backlog_by_key(t, mstart)
    act = t["production_actuals"]
    built_m = (
        act[(act.build_date >= mstart) & (act.build_date < asof)]
        .groupby(["so_id", "fg_code"])
        .built_qty.sum()
    )
    # Run unbuilt prior-month backlog through the SAME two-phase kitting engine first!
    # Unblocked backlog consumes stock (FIFO); blocked backlog does NOT starve buildable FGs.
    backlog_rem = backlog_start.sub(built_m, fill_value=0).clip(lower=0)
    for (bl_so, bl_fg), bl_qty in backlog_rem[backlog_rem > 0].sort_index().items():
        rm_items = bom_by_fg.get(bl_fg, [])
        if rm_items:
            _eval_and_commit_line(
                bl_so, bl_qty, rm_items, mend, asof, kanban_rms, stock, po_pools,
                po_u, reconstructed, p_po_usable, p_iqc_clear, N, po_shifts=po_shifts
            )

    # Plan lines: exclude cancelled SOs, compute FIFO already-built units for this month
    so = t["sales_orders"]
    p = t["production_plan"]
    p = p[p.plan_version == plan_version].merge(so[["so_id", "status"]], on="so_id", how="left")
    canc = p.status.astype(str).str.lower().eq("cancelled")
    if verbose:
        print(
            f"[{plan_version} | mode={mode} | as of {asof.date()}] "
            f"snapshot={snap.date()}, cancelled={int(canc.sum())}, "
            f"kanban_rms={len(kanban_rms)}, missing_stock_recovered={len(reconstructed)}"
        )
    p = p[~canc].copy()

    built_for_m = built_m.sub(backlog_start, fill_value=0).clip(lower=0).rename("built_tot")
    p = p.join(built_for_m, on=["so_id", "fg_code"])
    p["built_tot"] = p.built_tot.fillna(0)
    p = p.sort_values(["so_id", "fg_code", "build_date", "plan_line_id"])
    cum = p.groupby(["so_id", "fg_code"]).planned_qty.cumsum() - p.planned_qty
    p["built"] = (p.built_tot - cum).clip(lower=0, upper=p.planned_qty)
    p["remaining"] = p.planned_qty - p.built
    p = p.sort_values(["build_date", "plan_line_id"]).reset_index(drop=True)

    line_rows = []
    part_rows = []

    for r in p.itertuples():
        if r.remaining <= 0:
            line_rows.append(
                dict(
                    plan_line_id=r.plan_line_id,
                    certain_frac=1.0,
                    max_cov_frac=1.0,
                    line_frac=1.0,
                    bottleneck_rm=None,
                    bottleneck_stage="Already built",
                    bottleneck_po=None,
                    bottleneck_vendor=None,
                    bottleneck_buyer=None,
                    has_reconstructed_stock=False,
                )
            )
            continue

        target_date = mend if mode == "within_month" else r.build_date
        rm_items = bom_by_fg.get(r.fg_code, [])
        line_f, certain_f, max_cov_f, worst, line_rec, rm_eval = _eval_and_commit_line(
            r.so_id, r.remaining, rm_items, target_date, asof, kanban_rms, stock, po_pools,
            po_u, reconstructed, p_po_usable, p_iqc_clear, N, po_shifts=po_shifts
        )

        line_rows.append(
            dict(
                plan_line_id=r.plan_line_id,
                certain_frac=certain_f,
                max_cov_frac=max_cov_f,
                line_frac=line_f,
                bottleneck_rm=worst["rm"],
                bottleneck_stage=worst["stage"],
                bottleneck_po=worst["po"],
                bottleneck_vendor=worst["vendor"],
                bottleneck_buyer=worst["buyer"],
                has_reconstructed_stock=line_rec,
            )
        )
        for item in rm_eval:
            part_rows.append(
                dict(
                    plan_line_id=r.plan_line_id,
                    build_date=r.build_date,
                    so_id=r.so_id,
                    fg_code=r.fg_code,
                    **{k: v for k, v in item.items() if k != "is_kanban"},
                )
            )

    L = p.merge(pd.DataFrame(line_rows), on="plan_line_id", how="left")
    L["ready_exp"] = L.built + L.remaining * L.line_frac
    sol = t["sales_order_lines"].drop_duplicates(["so_id", "fg_code"])[
        ["so_id", "fg_code", "unit_price"]
    ]
    L = L.merge(sol, on=["so_id", "fg_code"], how="left")
    L["value"] = L.planned_qty * L.unit_price
    L["value_at_risk"] = (L.planned_qty - L.ready_exp) * L.unit_price

    q_score = L.ready_exp.sum() / L.planned_qty.sum()
    v = L.dropna(subset=["value"])
    v_score = (v.value * v.ready_exp / v.planned_qty).sum() / v.value.sum()

    if verbose:
        print(
            f"  lines={len(L)} | planned={L.planned_qty.sum():,.0f} | "
            f"built={L.built.sum():,.0f} | missing price={int(L.unit_price.isna().sum())}"
        )
        print(
            f"  SCORE (units): {q_score:.1%} | SCORE (value): {v_score:.1%} | "
            f"Value at risk: Rs {v.value_at_risk.sum():,.0f}"
        )
        by_stage = (
            L.assign(lost=L.remaining * (1 - L.line_frac))
            .groupby("bottleneck_stage")
            .lost.sum()
            .sort_values(ascending=False)
        )
        print("  units at risk by bottleneck stage:\n", by_stage.round(0).to_string())

    return L, pd.DataFrame(part_rows), q_score, v_score


def actual_ratio(t, plan_version):
    """FIFO & capped back-test ground truth (units and value)."""
    plan_version = resolve_plan_version(t["production_plan"], plan_version)
    m0 = pd.Timestamp(plan_version[:7] + "-01")
    m1 = m0 + pd.offsets.MonthBegin(1)

    so = t["sales_orders"]
    p = t["production_plan"]
    p = p[p.plan_version == plan_version].merge(so[["so_id", "status"]], on="so_id", how="left")
    p = p[~p.status.astype(str).str.lower().eq("cancelled")]
    pl = p.groupby(["so_id", "fg_code"]).planned_qty.sum()

    act = t["production_actuals"]
    b = (
        act[(act.build_date >= m0) & (act.build_date < m1)]
        .groupby(["so_id", "fg_code"])
        .built_qty.sum()
    )
    bl = prior_backlog_by_key(t, m0)

    x = pd.DataFrame({"planned": pl, "built": b, "prior_bl": bl}).fillna(0)
    x = x[x.planned > 0]
    x["built_fifo"] = (x.built - x.prior_bl).clip(lower=0).clip(upper=x.planned)
    x["built_cap"] = x.built.clip(upper=x.planned)

    sol = (
        t["sales_order_lines"]
        .drop_duplicates(["so_id", "fg_code"])
        .set_index(["so_id", "fg_code"])
        .unit_price
    )
    x["unit_price"] = sol
    xv = x.dropna(subset=["unit_price"])

    return dict(
        units_fifo=x.built_fifo.sum() / x.planned.sum(),
        units_cap=x.built_cap.sum() / x.planned.sum(),
        value_fifo=(xv.built_fifo * xv.unit_price).sum() / (xv.planned * xv.unit_price).sum(),
        value_cap=(xv.built_cap * xv.unit_price).sum() / (xv.planned * xv.unit_price).sum(),
        planned_units=int(x.planned.sum()),
        built_fifo_units=int(x.built_fifo.sum()),
        built_cap_units=int(x.built_cap.sum()),
    )


def chase_list(L, t, top_n=15):
    """
    Ranked chase actions attributed ONCE per plan line (to its primary bottleneck)
    so total units_at_risk and val_at_risk reconcile 100% with the headline score.
    """
    at_risk = L[L.remaining * (1 - L.line_frac) > 1e-6].copy()
    if at_risk.empty:
        return pd.DataFrame()

    people_df = t.get("people", pd.DataFrame(columns=["person_id", "name", "role"]))
    name_by_id = people_df.set_index("person_id").name.to_dict() if len(people_df) else {}

    def role_kw(kw, fallback):
        if not len(people_df):
            return fallback
        m = people_df[people_df.role.astype(str).str.lower().str.contains(kw, na=False)]
        return m.iloc[0]["name"] if len(m) else fallback

    npd_owner = role_kw("npd head", "NPD Head")
    iqc_owner = role_kw("iqc", "IQC Inspector")
    purch_owner = role_kw("purchase head", "Purchase Head")

    def owner_of(r):
        if r.bottleneck_stage == "BOM not approved":
            return npd_owner
        if r.bottleneck_stage == "In quality check":
            return iqc_owner
        if r.bottleneck_stage in ("PO not raised", "PO awaiting approval"):
            return purch_owner
        return name_by_id.get(r.bottleneck_buyer, r.bottleneck_buyer or purch_owner)

    at_risk["units_at_risk"] = at_risk.remaining * (1 - at_risk.line_frac)
    at_risk["val_at_risk"] = at_risk.units_at_risk * at_risk.unit_price.fillna(0)
    at_risk["owner"] = at_risk.apply(owner_of, axis=1)
    at_risk["action_key"] = at_risk.bottleneck_po.fillna(
        "NO-PO:" + at_risk.so_id + ":" + at_risk.bottleneck_rm.fillna("UNKNOWN")
    )

    total_planned = L.planned_qty.sum()
    out = (
        at_risk.groupby(["action_key", "bottleneck_stage", "bottleneck_rm", "owner"], dropna=False)
        .agg(
            lines_impacted=("plan_line_id", "nunique"),
            units_at_risk=("units_at_risk", "sum"),
            val_at_risk=("val_at_risk", "sum"),
        )
        .sort_values("val_at_risk", ascending=False)
        .reset_index()
    )
    out["score_pts_at_risk"] = (out.units_at_risk / total_planned * 100).round(2)
    return out.head(top_n) if top_n else out


if __name__ == "__main__":
    t = load()
    print()

    L_dec, p_dec, q_dec, v_dec = score("2026-12-15", "2026-12 final", t, mode="within_month")
    print()
    score("2026-12-15", "2026-12 final", t, mode="on_time")

    full_chase = chase_list(L_dec, t, top_n=None)
    headline_lost_u = (L_dec.planned_qty - L_dec.ready_exp).sum()
    headline_lost_v = L_dec.value_at_risk.sum()
    print(
        f"\nChase list reconciliation: "
        f"units {full_chase.units_at_risk.sum():,.1f} vs headline {headline_lost_u:,.1f} | "
        f"value Rs {full_chase.val_at_risk.sum():,.0f} vs headline Rs {headline_lost_v:,.0f}"
    )
    print("\nTop 10 chase actions (Dec, within_month):")
    print(full_chase.head(10).to_string(index=False))

    print()
    L_nov, p_nov, q_nov, v_nov = score("2026-11-01", "2026-11 final", t, mode="within_month")
    act = actual_ratio(t, "2026-11 final")
    print(
        f"\nBACK-TEST Nov (units): predicted {q_nov:.1%} vs "
        f"FIFO actual {act['units_fifo']:.1%} ({act['built_fifo_units']:,}/{act['planned_units']:,}) "
        f"| capped {act['units_cap']:.1%} ({act['built_cap_units']:,}/{act['planned_units']:,})"
    )
    print(
        f"BACK-TEST Nov (value): predicted {v_nov:.1%} vs "
        f"FIFO actual {act['value_fifo']:.1%} | capped {act['value_cap']:.1%}"
    )

    print()
    score("2026-12-15", "2027-01 draft v1", t, mode="within_month")

    L_dec.to_csv("dec_lines.csv", index=False)
    p_dec.to_csv("dec_parts.csv", index=False)
