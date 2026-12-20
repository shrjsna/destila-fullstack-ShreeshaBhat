import React, { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { CheckCircle2, TrendingUp } from "lucide-react";
import { api, BacktestResponse } from "../api";
import { fmtNum, stageStatusClass } from "../format";
import {
  chartDefs,
  DARK_TOOLTIP_ITEM_STYLE,
  DARK_TOOLTIP_LABEL_STYLE,
  DARK_TOOLTIP_STYLE,
} from "./ChartDefs";

type OrderFgPoint = BacktestResponse["by_order_fg"][number];

const ScatterPointTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload?: OrderFgPoint }>;
}> = ({ active, payload }) => {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  return (
    <div style={DARK_TOOLTIP_STYLE}>
      <div style={DARK_TOOLTIP_LABEL_STYLE}>
        {pt.so_id} · {pt.fg_code} ({pt.customer_name})
      </div>
      <div className="num">
        1 Nov predicted: <strong>{pt.pred_pct.toFixed(0)}%</strong> ({fmtNum(pt.predicted)} pcs)
      </div>
      <div className="num">
        Nov actual FIFO: <strong>{pt.actual_pct.toFixed(0)}%</strong> ({fmtNum(pt.actual_fifo)} pcs)
      </div>
      <div style={{ color: "#93C5FD", marginTop: 4 }}>
        1 Nov blocker: {pt.top_stage}
        {pt.top_rm ? ` (${pt.top_rm})` : ""}
      </div>
    </div>
  );
};

export const BacktestView: React.FC = () => {
  const [data, setData] = useState<BacktestResponse | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    api.backtest().then(setData);
  }, []);

  const iterChart = useMemo(() => {
    if (!data) return [];
    return data.iterations.map((it, idx) => ({
      ...it,
      pred_lbl: `${it.pred_pct.toFixed(1)}%`,
      isFinal: idx === data.iterations.length - 1,
    }));
  }, [data]);

  if (!data) return <div className="state-box">Running leak-free November back-test...</div>;

  const nv = data.november;
  const dc = data.december_check;
  const rows = data.by_order_fg.filter((r) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      r.so_id.toLowerCase().includes(q) ||
      r.customer_name.toLowerCase().includes(q) ||
      r.fg_code.toLowerCase().includes(q) ||
      r.top_stage.toLowerCase().includes(q)
    );
  });

  const biggestMisses = data.by_order_fg.slice(0, 4);

  return (
    <div>
      {/* Compact Page Bar */}
      <div className="page-bar">
        <div>
          <h1>Did our 1 November score predict November?</h1>
          <p>{nv.explanation}</p>
        </div>
        <span className="delta-pill ok" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <CheckCircle2 size={14} /> Zero future data used
        </span>
      </div>

      {/* Headline Visual Score Comparison Strip */}
      <section className="widget" style={{ marginBottom: 20 }}>
        <div className="grid g4">
          <div>
            <div className="sm muted">1 Nov predicted (units)</div>
            <div className="hero-stat" style={{ marginBottom: 2 }}>
              <span className="hero-stat-val" style={{ color: "var(--accent)" }}>
                {nv.predicted_unit_pct.toFixed(1)}%
              </span>
            </div>
            <div className="sm muted num">
              Value: {nv.predicted_value_pct.toFixed(1)}% · {fmtNum(nv.planned_units)} planned pcs
            </div>
          </div>

          <div>
            <div className="sm muted">Actually built (FIFO)</div>
            <div className="hero-stat" style={{ marginBottom: 2 }}>
              <span className="hero-stat-val good">{nv.actual_fifo_unit_pct.toFixed(1)}%</span>
            </div>
            <div className="sm muted num">
              Value: {nv.actual_fifo_value_pct.toFixed(1)}% · Capped upper:{" "}
              {nv.actual_capped_unit_pct.toFixed(1)}%
            </div>
          </div>

          <div>
            <div className="sm muted">Net monthly gap (in-sample)</div>
            <div className="hero-stat" style={{ marginBottom: 2 }}>
              <span className="hero-stat-val good">
                {nv.gap_unit_pts > 0 ? "+" : ""}
                {nv.gap_unit_pts.toFixed(1)} pts
              </span>
            </div>
            <div className="sm muted">
              Net total cancels larger order-level misses (MAE {nv.mae_units} pcs)
            </div>
          </div>

          <div>
            <div className="sm muted">Order-product correlation</div>
            <div className="hero-stat" style={{ marginBottom: 2 }}>
              <span className="hero-stat-val">r = {nv.correlation_r.toFixed(3)}</span>
            </div>
            <div className="sm muted num">
              MAE across 57 order-products: {nv.mae_units} pcs
            </div>
          </div>
        </div>
      </section>

      {/* 2x2 Visual Chart Grid */}
      <div className="grid g2" style={{ marginBottom: 20 }}>
        {/* Chart 1: Model Evolution (Hatched v1/v2 vs Solid Cobalt v3 + Dashed Green Actual) */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Model evolution: v1 to v3</h2>
              <p className="widget-sub">
                Each jump fixed a structural or data bug without fitting parameters to November.
              </p>
            </div>
            <div className="legend-inline">
              <span className="legend-chip">
                <span className="swatch-hatch" /> Earlier build
              </span>
              <span className="legend-chip">
                <span className="swatch-solid" /> Final v3
              </span>
            </div>
          </div>

          <div style={{ width: "100%", height: 235 }}>
            <ResponsiveContainer>
              <BarChart data={iterChart} margin={{ top: 20, right: 16, left: -12, bottom: 0 }}>
                {chartDefs("bt-evo")}
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="version"
                  tick={{ fontSize: 13, fill: "#475569", fontWeight: 600 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 65]}
                  unit="%"
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={DARK_TOOLTIP_STYLE}
                  labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                  itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                  formatter={(val) => [
                    `${Number(val).toFixed(1)}%`,
                    "1 Nov prediction",
                  ]}
                />
                <ReferenceLine
                  y={nv.actual_fifo_unit_pct}
                  stroke="#16A34A"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  label={{
                    value: `Actual FIFO ${nv.actual_fifo_unit_pct}%`,
                    position: "insideTopRight",
                    fill: "#15803D",
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                />
                <Bar dataKey="pred_pct" radius={[8, 8, 0, 0]} maxBarSize={68}>
                  {iterChart.map((entry) => (
                    <Cell
                      key={entry.version}
                      fill={
                        entry.isFinal ? "url(#bt-evo-blueGradV)" : "url(#bt-evo-hatchGrey)"
                      }
                      stroke={entry.isFinal ? "#2563EB" : "#CBD5E1"}
                      strokeWidth={1}
                    />
                  ))}
                  <LabelList
                    dataKey="pred_lbl"
                    position="top"
                    style={{ fontSize: 13, fill: "#0F172A", fontWeight: 700 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            {data.iterations.map((it) => (
              <div key={it.version} className="sm muted" style={{ marginBottom: 5 }}>
                <strong style={{ color: "var(--ink)" }}>{it.version}:</strong> {it.changes} (
                <strong className="num">{it.pred_pct}%</strong>
                {it.r ? `, r = ${it.r}` : ""})
              </div>
            ))}
          </div>
        </section>

        {/* Chart 2: Cumulative November Trajectory AreaChart */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Cumulative November build trajectory</h2>
              <p className="widget-sub">
                Production slips early in the month, then catches up as late POs pass IQC.
              </p>
            </div>
            <div className="legend-inline">
              <span className="legend-chip">
                <span className="legend-dot" style={{ background: "#94A3B8" }} /> Planned
              </span>
              <span className="legend-chip">
                <span className="legend-dot" style={{ background: "#2563EB" }} /> 1 Nov predicted
              </span>
              <span className="legend-chip">
                <span className="legend-dot" style={{ background: "#16A34A" }} /> Actual built
              </span>
            </div>
          </div>

          <div style={{ width: "100%", height: 285 }}>
            <ResponsiveContainer>
              <AreaChart
                data={data.daily_curve}
                margin={{ top: 8, right: 12, left: -8, bottom: 0 }}
              >
                {chartDefs("bt-cum")}
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="d"
                  tickFormatter={(d) => String(d).slice(5)}
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={DARK_TOOLTIP_STYLE}
                  labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                  itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                  formatter={(val, name) => {
                    const labels: Record<string, string> = {
                      cum_planned: "Cumulative planned",
                      cum_predicted: "1 Nov predicted",
                      cum_actual_raw: "Actual built",
                    };
                    return [`${fmtNum(Number(val))} pcs`, labels[String(name)] || String(name)];
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="cum_planned"
                  stroke="#94A3B8"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  fill="none"
                  dot={false}
                />
                <Area
                  type="monotone"
                  dataKey="cum_predicted"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  fill="url(#bt-cum-areaBlue)"
                  dot={false}
                />
                <Area
                  type="monotone"
                  dataKey="cum_actual_raw"
                  stroke="#16A34A"
                  strokeWidth={3}
                  fill="none"
                  dot={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Chart 3: Scatter Plot (Predicted % vs Actual % across all 57 Order-Products) */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Predicted vs actual across 57 order-products</h2>
              <p className="widget-sub">
                Points near the diagonal matched 1 Nov forecast closely. Hover any dot to inspect.
              </p>
            </div>
            <span className="delta-pill info num">r = {nv.correlation_r.toFixed(3)}</span>
          </div>

          <div style={{ width: "100%", height: 265 }}>
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 10, right: 18, left: -12, bottom: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  type="number"
                  dataKey="pred_pct"
                  name="Predicted"
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="number"
                  dataKey="actual_pct"
                  name="Actual"
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <ZAxis type="number" dataKey="planned" range={[55, 240]} />
                <Tooltip content={<ScatterPointTooltip />} cursor={{ strokeDasharray: "3 3" }} />
                <ReferenceLine
                  segment={[
                    { x: 0, y: 0 },
                    { x: 100, y: 100 },
                  ]}
                  stroke="#94A3B8"
                  strokeDasharray="5 5"
                  strokeWidth={1.8}
                />
                <Scatter
                  name="Order-products"
                  data={data.by_order_fg}
                  fill="#2563EB"
                  fillOpacity={0.72}
                  stroke="#1D4ED8"
                  strokeWidth={1}
                />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Chart 4: 1 Dec Mid-Month Reality Check & Biggest Outliers */}
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">1 Dec reality check &amp; biggest outliers</h2>
              <p className="widget-sub">
                Mid-month December progress plus the largest individual November surprises.
              </p>
            </div>
            <TrendingUp size={18} color="#2563EB" />
          </div>

          {/* 1 Dec visual progress block */}
          <div
            style={{
              background: "var(--surface-tint)",
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: "13px 15px",
              marginBottom: 16,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }} className="sm">
              <span>1 Dec full-month forecast</span>
              <span className="num">{dc.predicted_full_month_unit_pct.toFixed(1)}%</span>
            </div>
            <div className="thresh-bar-bg" style={{ height: 10, margin: "6px 0 10px" }}>
              <div
                className="thresh-bar-solid"
                style={{ width: `${Math.min(100, dc.predicted_full_month_unit_pct)}%` }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }} className="sm">
              <span>Already built (1 Dec to 14 Dec)</span>
              <span className="num" style={{ color: "var(--ok)" }}>
                {dc.built_through_14dec_pct.toFixed(1)}% ({fmtNum(dc.built_through_14dec_units)} /{" "}
                {fmtNum(dc.planned_units)} pcs)
              </span>
            </div>
            <div className="thresh-bar-bg" style={{ height: 10, marginTop: 6 }}>
              <div
                className="bar-fill"
                style={{
                  width: `${Math.min(100, dc.built_through_14dec_pct)}%`,
                  background: "#16A34A",
                }}
              />
            </div>
          </div>

          {/* Top 4 largest November surprises visually */}
          <div className="sm muted" style={{ fontWeight: 700, marginBottom: 8 }}>
            Largest November order surprises (predicted vs actual)
          </div>
          <div>
            {biggestMisses.map((m) => (
              <div
                key={`${m.so_id}-${m.fg_code}`}
                style={{
                  display: "grid",
                  gridTemplateColumns: "155px 1fr 90px",
                  alignItems: "center",
                  gap: 10,
                  padding: "7px 0",
                  borderBottom: "1px solid var(--border)",
                }}
              >
                <div className="thresh-label">
                  <strong>{m.so_id}</strong> · {m.fg_code}
                  <div className="sm muted">{m.top_stage}</div>
                </div>
                <div>
                  <div
                    style={{
                      height: 7,
                      borderRadius: 999,
                      background: "#E2E8F0",
                      overflow: "hidden",
                      marginBottom: 4,
                    }}
                    title={`Predicted ${m.pred_pct.toFixed(0)}%`}
                  >
                    <div
                      style={{
                        width: `${Math.max(2, m.pred_pct)}%`,
                        height: "100%",
                        background: "#3B82F6",
                      }}
                    />
                  </div>
                  <div
                    style={{
                      height: 7,
                      borderRadius: 999,
                      background: "#E2E8F0",
                      overflow: "hidden",
                    }}
                    title={`Actual ${m.actual_pct.toFixed(0)}%`}
                  >
                    <div
                      style={{
                        width: `${Math.max(2, m.actual_pct)}%`,
                        height: "100%",
                        background: "#16A34A",
                      }}
                    />
                  </div>
                </div>
                <div className="r sm num">
                  <div>
                    <strong style={{ color: "#2563EB" }}>{m.pred_pct.toFixed(0)}%</strong> pred
                  </div>
                  <div>
                    <strong style={{ color: "#15803D" }}>{m.actual_pct.toFixed(0)}%</strong> act
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* All 57 Order-Products Audit Table */}
      <section className="widget">
        <div className="widget-head">
          <div>
            <h2 className="widget-title">All 57 November order-products ({rows.length})</h2>
            <p className="widget-sub">
              Sorted by largest absolute unit error between 1 Nov prediction and FIFO actuals.
            </p>
          </div>
          <input
            className="field-input"
            placeholder="Filter by order, customer, product, or stage..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Finished good</th>
                <th className="r">Planned</th>
                <th className="r">1 Nov predicted</th>
                <th className="r">Nov actual (FIFO)</th>
                <th className="r">Error</th>
                <th>1 Nov bottleneck</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.so_id}-${r.fg_code}`}>
                  <td>
                    <strong>{r.so_id}</strong>
                  </td>
                  <td>{r.customer_name}</td>
                  <td>
                    <strong>{r.fg_code}</strong>{" "}
                    <span className="sm muted">{r.fg_name}</span>
                  </td>
                  <td className="r num">{fmtNum(r.planned)}</td>
                  <td className="r num">
                    <strong>{fmtNum(r.predicted)}</strong> ({r.pred_pct.toFixed(0)}%)
                  </td>
                  <td className="r num">
                    <strong>{fmtNum(r.actual_fifo)}</strong> ({r.actual_pct.toFixed(0)}%)
                  </td>
                  <td className="r num">
                    <span className={Math.abs(r.error) > 250 ? "status warn" : "status neutral"}>
                      {r.error > 0 ? "+" : ""}
                      {fmtNum(r.error)}
                    </span>
                  </td>
                  <td>
                    <span className={stageStatusClass(r.top_stage)}>{r.top_stage}</span>
                    {r.top_rm && (
                      <span className="sm muted" style={{ marginLeft: 8 }}>
                        {r.top_rm}
                      </span>
                    )}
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
