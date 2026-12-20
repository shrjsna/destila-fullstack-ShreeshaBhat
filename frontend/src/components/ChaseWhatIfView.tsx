import React, { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowRight, CheckCircle2, Play, RotateCcw } from "lucide-react";
import { api, ChaseAction, ChaseListResponse, Intervention, WhatIfResponse } from "../api";
import { fmtINR, fmtNum, stageStatusClass } from "../format";
import {
  chartDefs,
  DARK_TOOLTIP_ITEM_STYLE,
  DARK_TOOLTIP_LABEL_STYLE,
  DARK_TOOLTIP_STYLE,
} from "./ChartDefs";

interface Props {
  asOf: string;
  planVersion: string;
  mode: string;
  queuedInterventions: Intervention[];
  onQueueChange: (next: Intervention[]) => void;
}

export const ChaseWhatIfView: React.FC<Props> = ({
  asOf,
  planVersion,
  mode,
  queuedInterventions,
  onQueueChange,
}) => {
  const [chase, setChase] = useState<ChaseListResponse | null>(null);
  const [simResult, setSimResult] = useState<WhatIfResponse | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [ownerFilter, setOwnerFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [shiftPo, setShiftPo] = useState("");
  const [shiftAction, setShiftAction] = useState<"arrives" | "-14" | "-7" | "7" | "14">("arrives");

  useEffect(() => {
    let alive = true;
    api.chaseList(asOf, planVersion, mode).then((res) => {
      if (!alive) return;
      setChase(res);
      const firstPo = res.actions.find((a) => a.po_id)?.po_id || "";
      setShiftPo(firstPo);
    });
    return () => {
      alive = false;
    };
  }, [asOf, planVersion, mode]);

  useEffect(() => {
    if (queuedInterventions.length === 0) {
      setSimResult(null);
      return;
    }
    let alive = true;
    setSimLoading(true);
    api
      .whatIf({
        as_of: asOf,
        plan_version: planVersion,
        mode,
        interventions: queuedInterventions,
      })
      .then((res) => alive && setSimResult(res))
      .finally(() => alive && setSimLoading(false));
    return () => {
      alive = false;
    };
  }, [asOf, planVersion, mode, queuedInterventions]);

  const addIntervention = (iv: Intervention) => {
    onQueueChange([...queuedInterventions, iv]);
  };

  const removeAt = (idx: number) => {
    onQueueChange(queuedInterventions.filter((_, i) => i !== idx));
  };

  const applyCustomShift = () => {
    if (!shiftPo) return;
    if (shiftAction === "arrives") {
      addIntervention({ type: "po_arrives", po_id: shiftPo, label: `${shiftPo} arrives today` });
    } else {
      const delta = Number(shiftAction);
      addIntervention({
        type: "po_shift_days",
        po_id: shiftPo,
        delta_days: delta,
        label: `${shiftPo} ${delta > 0 ? `+${delta}d slip` : `${delta}d faster`}`,
      });
    }
  };

  const simulateFromRow = (a: ChaseAction) => {
    if (a.sim_type === "po_approve" && a.po_id) {
      addIntervention({ type: "po_approve", po_id: a.po_id, label: `Approve ${a.po_id}` });
    } else if (a.sim_type === "po_arrives" && a.po_id) {
      addIntervention({
        type: "po_arrives",
        po_id: a.po_id,
        label: `${a.po_id} arrives (${a.rm_code})`,
      });
    } else if (a.sim_type === "approve_bom") {
      addIntervention({ type: "approve_bom", label: "Approve pending BOMs" });
    } else if (a.so_id) {
      addIntervention({
        type: "raise_po",
        so_id: a.so_id,
        rm_code: a.rm_code,
        arrive_today: true,
        label: `Raise & deliver ${a.rm_code} (${a.so_id})`,
      });
    }
  };

  const topChartData = useMemo(() => {
    if (!chase) return [];
    return chase.actions.slice(0, 8).map((a) => ({
      shortKey: a.po_id || a.rm_code,
      val_cr: Number((a.val_at_risk / 1e7).toFixed(2)),
      val_lbl: fmtINR(a.val_at_risk),
      owner: a.owner,
      stage: a.stage,
      action: a,
    }));
  }, [chase]);

  const ownerTotals = useMemo(() => {
    if (!chase) return [];
    const m = new Map<string, { owner: string; val: number; units: number; count: number }>();
    for (const a of chase.actions) {
      const cur = m.get(a.owner) || { owner: a.owner, val: 0, units: 0, count: 0 };
      cur.val += a.val_at_risk;
      cur.units += a.units_at_risk;
      cur.count += 1;
      m.set(a.owner, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.val - a.val);
  }, [chase]);

  if (!chase) return <div className="state-box">Building ranked chase list...</div>;

  const owners = Array.from(new Set(chase.actions.map((a) => a.owner))).sort();
  const stages = Array.from(new Set(chase.actions.map((a) => a.stage))).sort();
  const visible = chase.actions.filter(
    (a) => (!ownerFilter || a.owner === ownerFilter) && (!stageFilter || a.stage === stageFilter)
  );
  const maxOwnerVal = Math.max(...ownerTotals.map((o) => o.val), 1);

  return (
    <div>
      {/* Compact Page Bar */}
      <div className="page-bar">
        <div>
          <h1>What should we chase first?</h1>
          <p>
            Actions ranked by rupee value unlocked, each assigned to an owner and testable live.
          </p>
        </div>
        <span className="sm muted num" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <CheckCircle2 size={15} color="#16A34A" />
          Reconciled: <strong>{fmtNum(chase.reconciliation.chase_units_total)} pcs</strong> ·{" "}
          <strong>{fmtINR(chase.reconciliation.chase_value_total)}</strong>
        </span>
      </div>

      {/* Dark Interactive What-If Workbench with Visual Before -> After Gauge */}
      <section className="workbench">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <h2 className="widget-title" style={{ color: "#FFFFFF" }}>
              Live what-if simulator
            </h2>
            <p className="wb-muted" style={{ margin: "4px 0 0" }}>
              Simulate a PO arriving today, moving earlier/later, or getting approved. Click any bar
              or table row below to stack actions.
            </p>
          </div>
          {queuedInterventions.length > 0 && (
            <button
              className="btn-link"
              style={{ color: "#93C5FD" }}
              onClick={() => onQueueChange([])}
            >
              <RotateCcw size={14} /> Reset scenario
            </button>
          )}
        </div>

        <div className="wb-controls">
          <select
            aria-label="Choose PO to simulate"
            className="field-select"
            value={shiftPo}
            onChange={(e) => setShiftPo(e.target.value)}
          >
            {chase.actions
              .filter((a) => a.po_id)
              .map((a) => (
                <option key={a.po_id!} value={a.po_id!}>
                  {a.po_id} · {a.rm_code} ({a.vendor_name})
                </option>
              ))}
          </select>

          <select
            aria-label="Choose what-if scenario"
            className="field-select"
            value={shiftAction}
            onChange={(e) => setShiftAction(e.target.value as typeof shiftAction)}
          >
            <option value="arrives">Arrives &amp; clears QC today</option>
            <option value="-14">Expedite 14 days earlier</option>
            <option value="-7">Expedite 7 days earlier</option>
            <option value="7">Slip 7 days later</option>
            <option value="14">Slip 14 days later</option>
          </select>

          <button className="btn-primary" disabled={!shiftPo} onClick={applyCustomShift}>
            <Play size={13} /> Run simulation
          </button>
        </div>

        {queuedInterventions.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {queuedInterventions.map((iv, idx) => (
              <span key={idx} className="queue-pill">
                {iv.label || `${iv.type} ${iv.po_id || iv.rm_code || ""}`}
                <button onClick={() => removeAt(idx)} aria-label="Remove intervention">
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {simLoading && (
          <div className="wb-muted" style={{ marginTop: 14 }}>
            Recalculating readiness score...
          </div>
        )}

        {simResult && !simLoading && (
          <div style={{ marginTop: 14 }}>
            {/* Visual Before -> After Progress Track */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 13,
                color: "#CBD5E1",
              }}
              className="num"
            >
              <span>
                Baseline: <strong>{simResult.before.value_score_pct.toFixed(1)}%</strong>
              </span>
              <span
                style={{
                  color: simResult.delta.value_score_pts >= 0 ? "#86EFAC" : "#FCA5A5",
                  fontWeight: 700,
                }}
              >
                Simulated: {simResult.after.value_score_pct.toFixed(1)}% (
                {simResult.delta.value_score_pts >= 0 ? "+" : ""}
                {simResult.delta.value_score_pts.toFixed(2)} pts)
              </span>
            </div>

            <div className="wb-gauge-track">
              {simResult.delta.value_score_pts >= 0 ? (
                <>
                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${Math.min(100, simResult.before.value_score_pct)}%`,
                      background: "#3B82F6",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      left: `${Math.min(100, simResult.before.value_score_pct)}%`,
                      top: 0,
                      bottom: 0,
                      width: `${Math.max(0, simResult.after.value_score_pct - simResult.before.value_score_pct)}%`,
                      background: "#4ADE80",
                    }}
                  />
                </>
              ) : (
                <>
                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${Math.min(100, simResult.after.value_score_pct)}%`,
                      background: "#3B82F6",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      left: `${Math.min(100, simResult.after.value_score_pct)}%`,
                      top: 0,
                      bottom: 0,
                      width: `${Math.max(0, simResult.before.value_score_pct - simResult.after.value_score_pct)}%`,
                      background: "#F87171",
                    }}
                  />
                </>
              )}
            </div>

            <div className="wb-metrics">
              <div className="wb-metric">
                <div className="wb-muted">Value readiness</div>
                <div className="wb-metric-val">
                  {simResult.before.value_score_pct.toFixed(1)}%{" "}
                  <ArrowRight size={16} style={{ verticalAlign: -2 }} />{" "}
                  <span
                    style={{
                      color: simResult.delta.value_score_pts >= 0 ? "#86EFAC" : "#FCA5A5",
                    }}
                  >
                    {simResult.after.value_score_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="wb-muted num">
                  {simResult.delta.value_score_pts >= 0 ? "+" : ""}
                  {simResult.delta.value_score_pts.toFixed(2)} pts
                </div>
              </div>

              <div className="wb-metric">
                <div className="wb-muted">Unit readiness</div>
                <div className="wb-metric-val">
                  {simResult.before.unit_score_pct.toFixed(1)}%{" "}
                  <ArrowRight size={16} style={{ verticalAlign: -2 }} />{" "}
                  <span
                    style={{
                      color: simResult.delta.unit_score_pts >= 0 ? "#86EFAC" : "#FCA5A5",
                    }}
                  >
                    {simResult.after.unit_score_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="wb-muted num">
                  {simResult.delta.unit_score_pts >= 0 ? "+" : ""}
                  {simResult.delta.unit_score_pts.toFixed(2)} pts
                </div>
              </div>

              <div className="wb-metric">
                <div className="wb-muted">Value unlocked</div>
                <div
                  className="wb-metric-val"
                  style={{ color: simResult.delta.value_unlocked >= 0 ? "#86EFAC" : "#FCA5A5" }}
                >
                  {simResult.delta.value_unlocked >= 0 ? "+" : ""}
                  {fmtINR(simResult.delta.value_unlocked)}
                </div>
                <div className="wb-muted num">
                  New value at risk: {fmtINR(simResult.after.value_at_risk)}
                </div>
              </div>

              <div className="wb-metric">
                <div className="wb-muted">Units unlocked</div>
                <div
                  className="wb-metric-val"
                  style={{ color: simResult.delta.units_unlocked >= 0 ? "#86EFAC" : "#FCA5A5" }}
                >
                  {simResult.delta.units_unlocked >= 0 ? "+" : ""}
                  {fmtNum(simResult.delta.units_unlocked)} pcs
                </div>
                <div className="wb-muted">{simResult.impacted_orders.length} orders impacted</div>
              </div>
            </div>

            {simResult.impacted_orders.length > 0 && (
              <div className="wb-muted num" style={{ marginTop: 14 }}>
                Impacted orders:{" "}
                {simResult.impacted_orders
                  .slice(0, 6)
                  .map(
                    (io) =>
                      `${io.so_id} (${io.delta_units >= 0 ? "+" : ""}${fmtNum(io.delta_units)} pcs, ${fmtINR(io.delta_value_unlocked)})`
                  )
                  .join(" · ")}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Visual Impact Charts: Top 8 Actions + Workload by Owner */}
      <div className="grid g-main" style={{ marginBottom: 20 }}>
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Highest-impact actions (₹ Cr at risk)</h2>
              <p className="widget-sub">
                Click any bar to run an instant what-if simulation on that PO or part.
              </p>
            </div>
          </div>

          <div style={{ width: "100%", height: 270 }}>
            <ResponsiveContainer>
              <BarChart
                layout="vertical"
                data={topChartData}
                margin={{ top: 4, right: 76, left: 10, bottom: 4 }}
                onClick={(state) => {
                  const payload = state?.activePayload?.[0]?.payload as
                    | { action?: ChaseAction }
                    | undefined;
                  if (payload?.action) {
                    simulateFromRow(payload.action);
                  }
                }}
              >
                {chartDefs("chase")}
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                  unit="Cr"
                />
                <YAxis
                  type="category"
                  dataKey="shortKey"
                  width={96}
                  tick={{ fontSize: 13, fill: "#0F172A", fontWeight: 600 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={DARK_TOOLTIP_STYLE}
                  labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                  itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                  formatter={(v) => [`₹${Number(v).toFixed(2)} Cr`, "Value at risk"]}
                />
                <Bar
                  dataKey="val_cr"
                  fill="url(#chase-blueGradH)"
                  radius={[0, 6, 6, 0]}
                  barSize={20}
                  cursor="pointer"
                >
                  <LabelList
                    dataKey="val_lbl"
                    position="right"
                    style={{ fontSize: 12, fill: "#334155", fontWeight: 700 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Value at risk by owner</h2>
              <p className="widget-sub">Click an owner to filter their action queue below.</p>
            </div>
            {ownerFilter && (
              <button className="btn-link" onClick={() => setOwnerFilter("")}>
                Show all
              </button>
            )}
          </div>

          <div>
            {ownerTotals.slice(0, 8).map((o) => {
              const pct = (o.val / maxOwnerVal) * 100;
              const isSelected = ownerFilter === o.owner;
              return (
                <div
                  key={o.owner}
                  className={`viz-list-row ${isSelected ? "selected" : ""}`}
                  onClick={() => setOwnerFilter(isSelected ? "" : o.owner)}
                >
                  <div className="thresh-label">
                    <strong>{o.owner}</strong>
                    <div className="sm muted">{o.count} actions</div>
                  </div>
                  <div className="thresh-bar-bg">
                    <div
                      className="thresh-bar-solid"
                      style={{ width: `${Math.max(8, pct)}%` }}
                    />
                  </div>
                  <div className="r num" style={{ fontWeight: 700 }}>
                    {fmtINR(o.val)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Ranked Chase List Table */}
      <section className="widget">
        <div className="widget-head">
          <div>
            <h2 className="widget-title">Full ranked chase list ({visible.length})</h2>
            <p className="widget-sub">
              Every build line is attributed once to its primary bottleneck so action totals match
              the overview headline.
            </p>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <select
              aria-label="Filter by owner"
              className="field-select"
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
            >
              <option value="">All owners ({owners.length})</option>
              {owners.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by stage"
              className="field-select"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
            >
              <option value="">All stages ({stages.length})</option>
              {stages.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Recommended action</th>
                <th>Owner</th>
                <th>Stage</th>
                <th>Part &amp; supplier</th>
                <th className="r">Units at risk</th>
                <th className="r">Value at risk</th>
                <th className="r">Score pts</th>
                <th className="r">What-if</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a, idx) => (
                <tr key={a.action_key + a.rm_code + a.stage}>
                  <td className="num muted">{idx + 1}</td>
                  <td>
                    <strong>{a.recommended_action}</strong>
                    <div className="sm muted">
                      {a.action_key} · {a.lines_impacted} build lines
                    </div>
                  </td>
                  <td>
                    <strong>{a.owner}</strong>
                  </td>
                  <td>
                    <span className={stageStatusClass(a.stage)}>{a.stage}</span>
                  </td>
                  <td>
                    <strong>{a.rm_code}</strong> · {a.rm_name}
                    {a.vendor_name && (
                      <div className="sm muted">
                        {a.vendor_name} ({a.vendor_lane})
                      </div>
                    )}
                  </td>
                  <td className="r num">{fmtNum(a.units_at_risk)}</td>
                  <td className="r num">
                    <strong>{fmtINR(a.val_at_risk)}</strong>
                  </td>
                  <td className="r num">+{a.score_pts_at_risk.toFixed(2)}</td>
                  <td className="r">
                    <button className="btn-link" onClick={() => simulateFromRow(a)}>
                      <Play size={12} /> Simulate
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
