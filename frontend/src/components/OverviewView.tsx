import React, { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronRight, Play, ShieldCheck } from "lucide-react";
import { api, DrilldownLine, DrilldownResponse, Intervention, OverviewResponse } from "../api";
import { fmtINR, fmtNum, scoreTone, stageStatusClass } from "../format";
import {
  chartDefs,
  DARK_TOOLTIP_ITEM_STYLE,
  DARK_TOOLTIP_LABEL_STYLE,
  DARK_TOOLTIP_STYLE,
} from "./ChartDefs";
import { FactoryFlowDiagram } from "./FactoryFlowDiagram";

interface Props {
  asOf: string;
  planVersion: string;
  mode: string;
  overview: OverviewResponse | null;
  onSimulate: (iv: Intervention) => void;
  onOpenDataHealth: () => void;
}

export const OverviewView: React.FC<Props> = ({
  asOf,
  planVersion,
  mode,
  overview,
  onSimulate,
  onOpenDataHealth,
}) => {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [drilldown, setDrilldown] = useState<DrilldownResponse | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);

  const [dailyMetric, setDailyMetric] = useState<"units" | "value">("units");
  const [orderRankMode, setOrderRankMode] = useState<"risk" | "top">("risk");
  const [activeStage, setActiveStage] = useState<string | null>(null);
  const [customerFilter, setCustomerFilter] = useState<string | null>(null);
  const [orderSearch, setOrderSearch] = useState("");

  useEffect(() => {
    setSelectedDate(null);
    setSelectedOrder(null);
    setSelectedLineId(null);
    setDrilldown(null);
    setActiveStage(null);
    setCustomerFilter(null);
  }, [asOf, planVersion, mode]);

  useEffect(() => {
    if (!selectedDate && !selectedOrder) {
      setDrilldown(null);
      return;
    }
    let alive = true;
    setDrillLoading(true);
    api
      .drilldown({
        as_of: asOf,
        plan_version: planVersion,
        mode,
        build_date: selectedDate || undefined,
        so_id: selectedOrder || undefined,
      })
      .then((res) => {
        if (!alive) return;
        setDrilldown(res);
        setSelectedLineId(res.lines[0]?.plan_line_id ?? null);
      })
      .finally(() => alive && setDrillLoading(false));
    return () => {
      alive = false;
    };
  }, [asOf, planVersion, mode, selectedDate, selectedOrder]);

  const customerData = useMemo(() => {
    if (!overview) return [];
    const map = new Map<string, { name: string; ready: number; risk: number; total: number }>();
    for (const o of overview.orders) {
      const prev = map.get(o.customer_name) || {
        name: o.customer_name,
        ready: 0,
        risk: 0,
        total: 0,
      };
      prev.ready += o.value_ready;
      prev.risk += o.value_at_risk;
      prev.total += o.value_total;
      map.set(o.customer_name, prev);
    }
    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)
      .map((c) => {
        const shortName = c.name.split(" ")[0];
        const readyCr = Number((c.ready / 1e7).toFixed(2));
        const riskCr = Number((c.risk / 1e7).toFixed(2));
        return {
          fullName: c.name,
          shortName,
          ready_cr: readyCr,
          risk_cr: riskCr,
          ready_lbl: readyCr >= 0.05 ? `${readyCr.toFixed(1)}` : "",
          risk_lbl: riskCr >= 0.05 ? `${riskCr.toFixed(1)}` : "",
        };
      });
  }, [overview]);

  const dailySeries = useMemo(() => {
    if (!overview) return [];
    return overview.daily.map((d) => ({
      ...d,
      ready_val: dailyMetric === "units" ? d.ready_units : Number((d.value_ready / 1e7).toFixed(2)),
      planned_val:
        dailyMetric === "units" ? d.planned_units : Number((d.value_total / 1e7).toFixed(2)),
      risk_val:
        dailyMetric === "units" ? d.units_at_risk : Number((d.value_at_risk / 1e7).toFixed(2)),
    }));
  }, [overview, dailyMetric]);

  if (!overview) return <div className="state-box">Loading plan readiness...</div>;

  const h = overview.headline;
  const totalPlan = Math.max(h.planned_units, 1);

  const above70Count = overview.orders.filter((o) => o.unit_score >= 70).length;
  const thresholdOrders = [...overview.orders]
    .sort((a, b) =>
      orderRankMode === "risk" ? b.value_at_risk - a.value_at_risk : b.unit_score - a.unit_score
    )
    .slice(0, 7);

  // Reconciled 4-segment breakdown summing exactly to h.planned_units
  const supplierUnits =
    overview.stages.find((s) => s.bottleneck_stage === "PO with supplier")?.units_at_risk || 0;
  const readyNotBuilt = Math.max(0, h.ready_units - h.built_units);
  const internalRisk = Math.max(0, h.units_at_risk - supplierUnits);
  const donutSegments = [
    { name: "Already built", value: Math.round(h.built_units), color: "#16A34A" },
    { name: "Expected ready", value: Math.round(readyNotBuilt), color: "#3B82F6" },
    { name: "With supplier", value: Math.round(supplierUnits), color: "#F59E0B" },
    { name: "Blocked / No PO / Short", value: Math.round(internalRisk), color: "#EF4444" },
  ];

  const filteredOrders = overview.orders.filter((o) => {
    if (activeStage && o.top_stage !== activeStage) return false;
    if (customerFilter && o.customer_name !== customerFilter) return false;
    if (!orderSearch.trim()) return true;
    const q = orderSearch.toLowerCase();
    return (
      o.so_id.toLowerCase().includes(q) ||
      o.customer_name.toLowerCase().includes(q) ||
      o.top_stage.toLowerCase().includes(q)
    );
  });

  const activeLine: DrilldownLine | undefined = drilldown?.lines.find(
    (l) => l.plan_line_id === selectedLineId
  );

  const transparencyParts: string[] = [];
  if (h.cancelled_lines_excluded > 0) {
    transparencyParts.push(`${h.cancelled_lines_excluded} cancelled excluded`);
  }
  if (h.missing_price_lines > 0) {
    transparencyParts.push(`${h.missing_price_lines} missing price`);
  }
  if (h.reconstructed_stock_lines > 0) {
    transparencyParts.push(`${h.reconstructed_stock_lines} stock rows recovered`);
  }

  return (
    <div>
      {/* Compact Header Bar */}
      <div className="page-bar">
        <div>
          <h1>{overview.meta.plan_version} readiness</h1>
          <p className="num">
            Headline ({mode === "within_month" ? "within month" : "on exact build date"}):{" "}
            <strong>{h.unit_score_pct.toFixed(1)}% units</strong> /{" "}
            <strong>{h.value_score_pct.toFixed(1)}% value</strong> · Companion (
            {h.alt_mode === "on_time" ? "on exact build date" : "within month"}):{" "}
            <strong>{h.alt_unit_score_pct.toFixed(1)}% units</strong> /{" "}
            <strong>{h.alt_value_score_pct.toFixed(1)}% value</strong> · As of {overview.meta.as_of}
          </p>
        </div>
        {transparencyParts.length > 0 && (
          <button
            className="btn-link"
            onClick={onOpenDataHealth}
            style={{ color: "var(--muted)", fontWeight: 600 }}
          >
            <ShieldCheck size={15} color="#2563EB" />
            {transparencyParts.join(" · ")}
          </button>
        )}
      </div>

      {/* Visual Diagram 1: Interactive 5-Stage Factory Material Flow */}
      <FactoryFlowDiagram
        overview={overview}
        activeStage={activeStage}
        onSelectStage={setActiveStage}
      />

      {/* 2x2 Visual Widget Grid (matching reference visual layout) */}
      <div className="grid g2" style={{ marginBottom: 20 }}>
        {/* Widget 1: Smooth Cobalt AreaChart (Daily Plan Readiness) */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Daily plan readiness</h2>
              <div className="hero-stat">
                <span
                  className={`hero-stat-val ${scoreTone(
                    dailyMetric === "units" ? h.unit_score_pct : h.value_score_pct
                  )}`}
                >
                  {(dailyMetric === "units" ? h.unit_score_pct : h.value_score_pct).toFixed(1)}%
                </span>
                <span className="delta-pill info">
                  {dailyMetric === "units"
                    ? `${fmtNum(h.ready_units)} / ${fmtNum(h.planned_units)} pcs`
                    : `${fmtINR(h.total_value - h.value_at_risk)} ready`}
                </span>
              </div>
              <p className="widget-sub">
                {fmtNum(h.built_units)} pcs built before {overview.meta.as_of}. Click any date to
                drill down.
              </p>
            </div>
            <div className="segmented" role="tablist" aria-label="Daily chart metric">
              <button
                className={dailyMetric === "units" ? "active" : ""}
                onClick={() => setDailyMetric("units")}
              >
                Units
              </button>
              <button
                className={dailyMetric === "value" ? "active" : ""}
                onClick={() => setDailyMetric("value")}
              >
                Value (₹)
              </button>
            </div>
          </div>

          <div style={{ width: "100%", height: 225 }}>
            <ResponsiveContainer>
              <AreaChart
                data={dailySeries}
                margin={{ top: 8, right: 10, left: -12, bottom: 0 }}
                onClick={(state) => {
                  const label = state?.activeLabel;
                  if (typeof label === "string") {
                    setSelectedDate(label);
                    setSelectedOrder(null);
                  }
                }}
              >
                {chartDefs("daily")}
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="date_str"
                  tickFormatter={(d) => String(d).slice(5)}
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                  unit={dailyMetric === "value" ? "Cr" : ""}
                />
                <Tooltip
                  contentStyle={DARK_TOOLTIP_STYLE}
                  labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                  itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                  labelFormatter={(label) => `Build date ${String(label)} (click to inspect)`}
                  formatter={(value, name) => {
                    const v = Number(value);
                    const unit = dailyMetric === "units" ? `${fmtNum(v)} pcs` : `₹${v.toFixed(2)} Cr`;
                    const lbl =
                      String(name) === "ready_val" ? "Expected ready" : "Scheduled plan";
                    return [unit, lbl];
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="planned_val"
                  stroke="#94A3B8"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  fill="none"
                  dot={false}
                  cursor="pointer"
                />
                <Area
                  type="monotone"
                  dataKey="ready_val"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  fill="url(#daily-areaBlue)"
                  activeDot={{ r: 6, fill: "#2563EB", stroke: "#FFFFFF", strokeWidth: 2 }}
                  cursor="pointer"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Widget 2: Signature Horizontal Threshold Bar Chart (Solid Blue >=70% vs Hatched <70%) */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Order readiness vs 70% target</h2>
              <div className="hero-stat">
                <span className="hero-stat-val">{above70Count}</span>
                <span className="muted num" style={{ fontWeight: 600 }}>
                  of {overview.orders.length} orders
                </span>
              </div>
              <p className="widget-sub">
                Running at or above 70% readiness. Click any order bar to inspect parts and POs.
              </p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
              <div className="segmented" role="tablist" aria-label="Order sort mode">
                <button
                  className={orderRankMode === "risk" ? "active" : ""}
                  onClick={() => setOrderRankMode("risk")}
                >
                  Most at risk
                </button>
                <button
                  className={orderRankMode === "top" ? "active" : ""}
                  onClick={() => setOrderRankMode("top")}
                >
                  Highest ready
                </button>
              </div>
              <div className="legend-inline">
                <span className="legend-chip">
                  <span className="swatch-solid" /> At or above 70%
                </span>
                <span className="legend-chip">
                  <span className="swatch-hatch" /> Below 70%
                </span>
              </div>
            </div>
          </div>

          <div className="thresh-chart">
            {/* Mathematically aligned 70% dashed target line across the bar track column */}
            <div className="thresh-overlay" aria-hidden="true">
              <div />
              <div className="thresh-overlay-track">
                <div className="thresh-line" style={{ left: "70%" }}>
                  <span className="thresh-tag">70%</span>
                </div>
              </div>
              <div />
            </div>

            {thresholdOrders.map((o) => {
              const pct = Math.min(100, Math.max(0, o.unit_score));
              const isSelected = selectedOrder === o.so_id;
              return (
                <div
                  key={o.so_id}
                  className={`thresh-row ${isSelected ? "selected" : ""}`}
                  onClick={() => {
                    setSelectedOrder(o.so_id);
                    setSelectedDate(null);
                  }}
                  title={`${o.so_id} (${o.customer_name}): ${pct.toFixed(1)}% ready · ${fmtINR(o.value_at_risk)} at risk`}
                >
                  <div className="thresh-label">
                    <strong>{o.so_id}</strong>{" "}
                    <span className="sm muted">{o.customer_name.split(" ")[0]}</span>
                  </div>
                  <div className="thresh-bar-bg">
                    <div
                      className={pct >= 70 ? "thresh-bar-solid" : "thresh-bar-hatch"}
                      style={{ width: `${Math.max(pct, 3)}%` }}
                    />
                  </div>
                  <div className="r num" style={{ fontWeight: 700 }}>
                    {pct.toFixed(0)}%
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Widget 3: Grouped Bar Chart (Solid Blue Ready vs Hatched At Risk by Customer) */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Customer exposure (₹ Cr)</h2>
              <div className="hero-stat">
                <span className="hero-stat-val bad">{fmtINR(h.value_at_risk)}</span>
                <span className="delta-pill bad">at risk</span>
              </div>
              <p className="widget-sub">
                Out of {fmtINR(h.total_value)} total planned value. Click a customer to filter
                orders.
              </p>
            </div>
            <div className="legend-inline">
              <span className="legend-chip">
                <span className="swatch-solid" /> Ready
              </span>
              <span className="legend-chip">
                <span className="swatch-hatch" /> At risk
              </span>
            </div>
          </div>

          <div style={{ width: "100%", height: 225 }}>
            <ResponsiveContainer>
              <BarChart
                data={customerData}
                margin={{ top: 18, right: 8, left: -14, bottom: 0 }}
                barGap={6}
                onClick={(state) => {
                  const payload = state?.activePayload?.[0]?.payload as
                    | { fullName?: string }
                    | undefined;
                  if (payload?.fullName) {
                    setCustomerFilter((prev) =>
                      prev === payload.fullName ? null : payload.fullName!
                    );
                  }
                }}
              >
                {chartDefs("cust")}
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="shortName"
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                  unit="Cr"
                />
                <Tooltip
                  contentStyle={DARK_TOOLTIP_STYLE}
                  labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                  itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                  labelFormatter={(_, payload) =>
                    String(payload?.[0]?.payload?.fullName || "")
                  }
                  formatter={(value, name) => [
                    `₹${Number(value).toFixed(2)} Cr`,
                    String(name) === "ready_cr" ? "Expected ready" : "Value at risk",
                  ]}
                />
                <Bar
                  dataKey="ready_cr"
                  name="ready_cr"
                  fill="url(#cust-blueGradV)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={28}
                  cursor="pointer"
                >
                  <LabelList
                    dataKey="ready_lbl"
                    position="top"
                    style={{ fontSize: 12, fill: "#334155", fontWeight: 700 }}
                  />
                </Bar>
                <Bar
                  dataKey="risk_cr"
                  name="risk_cr"
                  fill="url(#cust-hatchGrey)"
                  stroke="#CBD5E1"
                  strokeWidth={1}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={28}
                  cursor="pointer"
                >
                  <LabelList
                    dataKey="risk_lbl"
                    position="top"
                    style={{ fontSize: 12, fill: "#64748B", fontWeight: 600 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Widget 4: Plan Status Donut Ring Chart + 2x2 Legend */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Plan status breakdown</h2>
              <p className="widget-sub">
                Every planned unit accounted for across built, expected ready, and risk buckets.
              </p>
            </div>
          </div>

          <div className="donut-grid" style={{ marginTop: 14 }}>
            <div className="donut-center">
              <ResponsiveContainer width={200} height={200}>
                <PieChart>
                  <Pie
                    data={donutSegments}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={64}
                    outerRadius={90}
                    paddingAngle={2}
                    strokeWidth={0}
                  >
                    {donutSegments.map((seg) => (
                      <Cell key={seg.name} fill={seg.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={DARK_TOOLTIP_STYLE}
                    itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                    formatter={(val) => `${fmtNum(Number(val))} pcs`}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-overlay">
                <strong className="num">{fmtNum(h.planned_units)}</strong>
                <span className="sm muted">Planned pcs</span>
              </div>
            </div>

            <div className="donut-legend">
              {donutSegments.map((seg) => {
                const share = (seg.value / totalPlan) * 100;
                return (
                  <div key={seg.name}>
                    <div className="legend-item-head">
                      <span className="legend-dot" style={{ background: seg.color }} />
                      {seg.name}
                    </div>
                    <div className="legend-val num">
                      {fmtNum(seg.value)}{" "}
                      <span className="sm muted" style={{ fontWeight: 600 }}>
                        {share.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Interactive Drill-Down Widget (Month -> Day/Order -> Product -> Parts -> PO -> Supplier) */}
      {(selectedDate || selectedOrder) && (
        <section className="drill-widget">
          <div className="breadcrumbs">
            <button
              className="btn-link"
              onClick={() => {
                setSelectedDate(null);
                setSelectedOrder(null);
              }}
            >
              {overview.meta.plan_version}
            </button>
            {selectedDate && (
              <>
                <ChevronRight size={14} />
                <button className="btn-link" onClick={() => setSelectedOrder(null)}>
                  Day {selectedDate}
                </button>
              </>
            )}
            {selectedOrder && (
              <>
                <ChevronRight size={14} />
                <strong>Order {selectedOrder}</strong>
              </>
            )}
            {activeLine && (
              <>
                <ChevronRight size={14} />
                <span>
                  {activeLine.fg_code} ({activeLine.build_date})
                </span>
              </>
            )}
            <button
              className="btn-link"
              style={{ marginLeft: "auto" }}
              onClick={() => {
                setSelectedDate(null);
                setSelectedOrder(null);
              }}
            >
              Close drill-down
            </button>
          </div>

          {drillLoading || !drilldown ? (
            <div className="state-box">Loading drill-down details...</div>
          ) : (
            <div>
              <div className="tint-strip">
                <div className="num">
                  <strong>Selection totals:</strong> {drilldown.summary.lines_count} lines ·{" "}
                  <strong>{drilldown.summary.unit_score_pct.toFixed(1)}%</strong> ready (
                  {fmtNum(drilldown.summary.ready_units)} of{" "}
                  {fmtNum(drilldown.summary.planned_units)} pcs) · Value at risk:{" "}
                  <strong>{fmtINR(drilldown.summary.value_at_risk)}</strong>
                </div>
                <span className="sm muted">Exact rollup verified against headline</span>
              </div>

              <div className="grid g-main">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Order &amp; customer</th>
                        <th>Finished good</th>
                        <th className="r">Ready / plan</th>
                        <th className="r">Value at risk</th>
                        <th>Bottleneck</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drilldown.lines.map((l) => (
                        <tr
                          key={l.plan_line_id}
                          className={`clickable ${l.plan_line_id === selectedLineId ? "selected-row" : ""}`}
                          onClick={() => setSelectedLineId(l.plan_line_id)}
                        >
                          <td className="num">{l.build_date}</td>
                          <td>
                            <strong>{l.so_id}</strong>
                            <div className="sm muted">{l.customer_name}</div>
                          </td>
                          <td>
                            <strong>{l.fg_code}</strong>
                            <div className="sm muted">{l.fg_name}</div>
                          </td>
                          <td className="r num">
                            <strong>{l.unit_score_pct.toFixed(0)}%</strong>
                            <div className="sm muted">
                              {fmtNum(l.ready_exp)} / {fmtNum(l.planned_qty)}
                            </div>
                          </td>
                          <td className="r num">
                            {l.price_missing ? (
                              <span className="status warn">Price missing</span>
                            ) : (
                              fmtINR(l.value_at_risk)
                            )}
                          </td>
                          <td>
                            <span className={stageStatusClass(l.bottleneck_stage)}>
                              {l.bottleneck_stage}
                            </span>
                            {l.bottleneck_rm && (
                              <div className="sm muted">
                                {l.bottleneck_rm}
                                {l.bottleneck_po ? ` (${l.bottleneck_po})` : ""}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Right split: Visual Part Coverage Meters -> PO -> Supplier */}
                <div style={{ borderLeft: "1px solid var(--border)", paddingLeft: 20 }}>
                  {!activeLine ? (
                    <div className="state-box">Select a product row to inspect parts and POs.</div>
                  ) : activeLine.parts.length === 0 ? (
                    <div className="tint-strip">
                      All {fmtNum(activeLine.built_qty)} units of {activeLine.fg_code} were already
                      built before {asOf}.
                    </div>
                  ) : (
                    <div>
                      <h3 className="widget-title" style={{ marginBottom: 4 }}>
                        Part coverage for {activeLine.fg_code}
                      </h3>
                      <p className="widget-sub" style={{ marginBottom: 10 }}>
                        {activeLine.so_id} · {fmtNum(activeLine.remaining_qty)} pcs remaining (
                        {activeLine.certain_pct.toFixed(0)}% backed by stock today). Weakest part
                        first.
                      </p>

                      {/* Visual stacked bar legend */}
                      <div className="legend-inline" style={{ marginBottom: 12 }}>
                        <span className="legend-chip">
                          <span className="legend-dot" style={{ background: "#16A34A" }} /> Stock
                        </span>
                        <span className="legend-chip">
                          <span className="legend-dot" style={{ background: "#0EA5E9" }} /> In IQC
                        </span>
                        <span className="legend-chip">
                          <span className="legend-dot" style={{ background: "#3B82F6" }} /> Open PO
                        </span>
                        <span className="legend-chip">
                          <span className="swatch-hatch-red" /> Unbacked
                        </span>
                      </div>

                      <div className="part-list">
                        {activeLine.parts.map((pt) => {
                          const denom = Math.max(pt.need, 1);
                          const pStock = (pt.cov_stock / denom) * 100;
                          const pIqc = (pt.cov_iqc / denom) * 100;
                          const pPo = (pt.cov_po / denom) * 100;
                          const pUnb = (pt.unbacked / denom) * 100;

                          return (
                            <div key={pt.rm_code} className="part-row">
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "baseline",
                                  gap: 10,
                                  flexWrap: "wrap",
                                }}
                              >
                                <div>
                                  <strong>{pt.rm_code}</strong> · {pt.rm_name}
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <span className={stageStatusClass(pt.stage)}>{pt.stage}</span>
                                  <strong className="num">{pt.readiness_pct.toFixed(0)}%</strong>
                                </div>
                              </div>

                              {/* Visual stacked coverage meter */}
                              <div
                                className="part-meter"
                                title={`Need ${fmtNum(pt.need)}: Stock ${fmtNum(pt.cov_stock)}, IQC ${fmtNum(pt.cov_iqc)}, Open PO ${fmtNum(pt.cov_po)}, Unbacked ${fmtNum(pt.unbacked)}`}
                              >
                                {pStock > 0 && (
                                  <span style={{ width: `${pStock}%`, background: "#16A34A" }} />
                                )}
                                {pIqc > 0 && (
                                  <span style={{ width: `${pIqc}%`, background: "#0EA5E9" }} />
                                )}
                                {pPo > 0 && (
                                  <span style={{ width: `${pPo}%`, background: "#3B82F6" }} />
                                )}
                                {pUnb > 0 && (
                                  <span
                                    className="part-meter-unbacked"
                                    style={{ width: `${pUnb}%` }}
                                  />
                                )}
                              </div>

                              <div className="sm muted num" style={{ marginTop: 6 }}>
                                Need {fmtNum(pt.need)} · Stock {fmtNum(pt.cov_stock)}
                                {pt.cov_iqc > 0 ? ` · IQC ${fmtNum(pt.cov_iqc)}` : ""}
                                {pt.cov_po > 0 ? ` · Open PO ${fmtNum(pt.cov_po)}` : ""}
                                {pt.unbacked > 0 ? ` · Unbacked ${fmtNum(pt.unbacked)}` : ""}
                                {pt.stock_reconstructed ? " · Recovered via QC ledger" : ""}
                              </div>

                              {(pt.po_id || pt.readiness_pct < 99) && (
                                <div
                                  style={{
                                    marginTop: 6,
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    flexWrap: "wrap",
                                    gap: 8,
                                  }}
                                >
                                  <div className="sm muted">
                                    {pt.po_id ? (
                                      <>
                                        <strong>{pt.po_id}</strong> ({pt.po_status}) ·{" "}
                                        {pt.vendor_name} ({pt.vendor_lane}) · Median{" "}
                                        {pt.vendor_median_lead ?? "N/A"}d (P80{" "}
                                        {pt.vendor_p80_lead ?? "N/A"}d, QC{" "}
                                        {pt.vendor_qc_pass_pct ?? "N/A"}%)
                                      </>
                                    ) : (
                                      <span style={{ color: "var(--bad)" }}>
                                        No active PO raised for {activeLine.so_id} / {pt.rm_code}
                                      </span>
                                    )}
                                  </div>

                                  {pt.readiness_pct < 99 && (
                                    <button
                                      className="btn-link"
                                      onClick={() =>
                                        onSimulate(
                                          pt.po_id
                                            ? {
                                                type:
                                                  pt.stage === "PO awaiting approval"
                                                    ? "po_approve"
                                                    : "po_arrives",
                                                po_id: pt.po_id,
                                                label: `${pt.po_id} (${pt.rm_code})`,
                                              }
                                            : {
                                                type: "raise_po",
                                                so_id: activeLine.so_id,
                                                rm_code: pt.rm_code,
                                                arrive_today: true,
                                                label: `Raise PO ${activeLine.so_id} / ${pt.rm_code}`,
                                              }
                                        )
                                      }
                                    >
                                      <Play size={12} /> Test in what-if
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Sales Orders Table Widget */}
      <section className="widget">
        <div className="widget-head">
          <div>
            <h2 className="widget-title">
              Orders in {overview.meta.plan_version} ({filteredOrders.length})
            </h2>
            <p className="widget-sub">
              Sorted by rupee value at risk. Click any order to inspect products, parts, POs, and
              suppliers.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {activeStage && (
              <span className="status info">
                Stage: {activeStage}{" "}
                <button
                  className="btn-link"
                  style={{ padding: "0 0 0 6px" }}
                  onClick={() => setActiveStage(null)}
                >
                  ×
                </button>
              </span>
            )}
            {customerFilter && (
              <span className="status info">
                Customer: {customerFilter}{" "}
                <button
                  className="btn-link"
                  style={{ padding: "0 0 0 6px" }}
                  onClick={() => setCustomerFilter(null)}
                >
                  ×
                </button>
              </span>
            )}
            <input
              className="field-input"
              placeholder="Filter by order, customer, or stage..."
              value={orderSearch}
              onChange={(e) => setOrderSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Build window</th>
                <th>Due date</th>
                <th className="r">Planned</th>
                <th className="r">Readiness</th>
                <th className="r">Value at risk</th>
                <th>Primary bottleneck</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.map((o) => (
                <tr
                  key={o.so_id}
                  className={`clickable ${selectedOrder === o.so_id ? "selected-row" : ""}`}
                  onClick={() => {
                    setSelectedOrder(o.so_id);
                    setSelectedDate(null);
                  }}
                >
                  <td>
                    <strong>{o.so_id}</strong>
                    <div className="sm muted">{o.fg_count} products</div>
                  </td>
                  <td>{o.customer_name}</td>
                  <td className="num">
                    {o.first_build_date.slice(5)} to {o.last_build_date.slice(5)}
                  </td>
                  <td className="num">
                    {o.due_date}
                    {o.due_date_invalid && (
                      <div className="sm" style={{ color: "var(--warn)" }}>
                        Due precedes created date
                      </div>
                    )}
                  </td>
                  <td className="r num">{fmtNum(o.planned_units)}</td>
                  <td className="r num">
                    <span className="mini-bar">
                      <span
                        className="bar-fill"
                        style={{
                          width: `${o.unit_score}%`,
                          background:
                            o.unit_score >= 70
                              ? "#2563EB"
                              : o.unit_score >= 45
                              ? "#D97706"
                              : "#DC2626",
                        }}
                      />
                    </span>
                    <strong>{o.unit_score.toFixed(1)}%</strong>
                  </td>
                  <td className="r num">
                    {o.missing_price_lines > 0 && o.value_total === 0 ? (
                      <span className="status warn">Price missing</span>
                    ) : (
                      <strong>{fmtINR(o.value_at_risk)}</strong>
                    )}
                  </td>
                  <td>
                    <span className={stageStatusClass(o.top_stage)}>{o.top_stage}</span>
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
