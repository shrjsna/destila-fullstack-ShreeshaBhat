import React, { useEffect, useMemo, useState } from "react";
import {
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
import { ChevronDown, ChevronRight } from "lucide-react";
import { api, InboxItem, InboxResponse } from "../api";
import { fmtINR, fmtNum, stageStatusClass } from "../format";
import {
  chartDefs,
  DARK_TOOLTIP_ITEM_STYLE,
  DARK_TOOLTIP_LABEL_STYLE,
  DARK_TOOLTIP_STYLE,
} from "./ChartDefs";

export const InboxView: React.FC = () => {
  const [persona, setPersona] = useState<"ceo" | "buyer">("ceo");
  const [groupMode, setGroupMode] = useState<"tree" | "vendor" | "flat">("tree");
  const [owner, setOwner] = useState("");
  const [stage, setStage] = useState("");
  const [severity, setSeverity] = useState("");
  const [customer, setCustomer] = useState("");
  const [vendor, setVendor] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<InboxResponse | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let alive = true;
    api
      .inbox({ owner, stage, severity, customer, vendor, search })
      .then((res) => alive && setData(res));
    return () => {
      alive = false;
    };
  }, [owner, stage, severity, customer, vendor, search]);

  const tree = useMemo(() => {
    if (!data) return [];
    const custMap = new Map<
      string,
      {
        customer: string;
        items: InboxItem[];
        orders: Map<
          string,
          {
            so_id: string;
            so_due_date: string;
            so_value: number;
            fgs: Map<
              string,
              {
                fg_code: string;
                fg_name: string;
                build_date: string;
                planned_qty: number;
                value_at_risk: number | null;
                parts: InboxItem[];
              }
            >;
          }
        >;
      }
    >();

    for (const it of data.items) {
      if (!custMap.has(it.customer)) {
        custMap.set(it.customer, { customer: it.customer, items: [], orders: new Map() });
      }
      const c = custMap.get(it.customer)!;
      c.items.push(it);
      if (!c.orders.has(it.so_id)) {
        c.orders.set(it.so_id, {
          so_id: it.so_id,
          so_due_date: it.so_due_date,
          so_value: it.so_value,
          fgs: new Map(),
        });
      }
      const o = c.orders.get(it.so_id)!;
      const fgKey = `${it.fg_code}__${it.build_date}`;
      if (!o.fgs.has(fgKey)) {
        o.fgs.set(fgKey, {
          fg_code: it.fg_code,
          fg_name: it.fg_name,
          build_date: it.build_date,
          planned_qty: it.planned_qty,
          value_at_risk: it.value_at_risk,
          parts: [],
        });
      }
      o.fgs.get(fgKey)!.parts.push(it);
    }

    return Array.from(custMap.values()).sort((a, b) => {
      const va = Array.from(a.orders.values()).reduce(
        (s, o) => s + Array.from(o.fgs.values()).reduce((s2, f) => s2 + (f.value_at_risk || 0), 0),
        0
      );
      const vb = Array.from(b.orders.values()).reduce(
        (s, o) => s + Array.from(o.fgs.values()).reduce((s2, f) => s2 + (f.value_at_risk || 0), 0),
        0
      );
      return vb - va;
    });
  }, [data]);

  const byVendorGroups = useMemo(() => {
    if (!data) return [];
    const m = new Map<string, InboxItem[]>();
    for (const it of data.items) {
      const k = it.vendor || "No supplier assigned (PO not raised or BOM pending)";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(it);
    }
    return Array.from(m.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [data]);

  const stageChartData = useMemo(() => {
    if (!data) return [];
    return data.by_stage.map((st) => ({
      stage: st.stage,
      shortStage: st.stage.length > 22 ? `${st.stage.slice(0, 21)}...` : st.stage,
      count: st.count,
      critical: st.critical,
      lbl: `${st.count}${st.critical > 0 ? ` (${st.critical} crit)` : ""}`,
    }));
  }, [data]);

  const supplierChartData = useMemo(() => {
    if (!data) return [];
    return data.by_vendor.slice(0, 8).map((v) => ({
      vendor: v.vendor,
      shortVendor: v.vendor.length > 20 ? `${v.vendor.slice(0, 19)}...` : v.vendor,
      val_cr: Number((v.unique_val_at_risk / 1e7).toFixed(2)),
      lbl: fmtINR(v.unique_val_at_risk),
      critical: v.critical,
      max_days: v.max_days,
    }));
  }, [data]);

  const toggle = (key: string) =>
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? false) }));

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    tree.forEach((c) => {
      next[`c:${c.customer}`] = true;
      c.orders.forEach((o) => {
        next[`o:${c.customer}:${o.so_id}`] = true;
      });
    });
    byVendorGroups.forEach(([v]) => {
      next[`v:${v}`] = true;
    });
    setExpanded(next);
  };

  const collapseAll = () => setExpanded({});

  const clearFilters = () => {
    setOwner("");
    setStage("");
    setSeverity("");
    setCustomer("");
    setVendor("");
    setSearch("");
  };

  if (!data) return <div className="state-box">Loading Value Chain Inbox...</div>;

  const s = data.summary;
  const totalIssues = Math.max(s.total_rows, 1);
  const sevClass = (sev: string) =>
    sev === "Critical" ? "status bad" : sev === "Warning" ? "status warn" : "status neutral";

  const sevDonut = [
    { name: "Critical", value: s.critical_count, color: "#DC2626" },
    { name: "Warning", value: s.warning_count, color: "#F59E0B" },
    { name: "Watch", value: s.watch_count, color: "#94A3B8" },
  ];

  const maxCustVal = Math.max(...data.by_customer.map((c) => c.unique_val_at_risk), 1);
  const maxOwnerVal = Math.max(...data.by_owner.map((o) => o.unique_val_at_risk), 1);

  return (
    <div>
      {/* Compact Page Bar */}
      <div className="page-bar">
        <div>
          <h1>Value chain inbox</h1>
          <p>
            Every open problem from customer order to stores, structured for executive exposure and
            buyer follow-up.
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="Inbox perspective">
          <button
            className={persona === "ceo" ? "active" : ""}
            onClick={() => {
              setPersona("ceo");
              setGroupMode("tree");
            }}
          >
            CEO overview
          </button>
          <button
            className={persona === "buyer" ? "active" : ""}
            onClick={() => {
              setPersona("buyer");
              setGroupMode("vendor");
            }}
          >
            Buyer action queue
          </button>
        </div>
      </div>

      {/* Top Visual Row: Severity Donut + 7-Stage Pipeline BarChart */}
      <div className="grid g2" style={{ marginBottom: 20 }}>
        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Unique exposure &amp; severity mix</h2>
              <div className="hero-stat">
                <span className="hero-stat-val bad">{fmtINR(s.unique_value_at_risk)}</span>
                <span className="delta-pill info num">
                  {s.unique_orders} orders · {s.unique_fgs} product lines
                </span>
              </div>
              <p className="widget-sub">
                Deduplicated once per product line. Click a severity below to filter.
              </p>
            </div>
            {severity && (
              <button className="btn-link" onClick={() => setSeverity("")}>
                Clear ({severity})
              </button>
            )}
          </div>

          <div className="donut-grid">
            <div className="donut-center">
              <ResponsiveContainer width={200} height={200}>
                <PieChart>
                  <Pie
                    data={sevDonut}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={64}
                    outerRadius={90}
                    paddingAngle={2}
                    strokeWidth={0}
                  >
                    {sevDonut.map((seg) => (
                      <Cell
                        key={seg.name}
                        fill={seg.color}
                        cursor="pointer"
                        onClick={() => setSeverity(severity === seg.name ? "" : seg.name)}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={DARK_TOOLTIP_STYLE}
                    itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                    formatter={(v) => `${fmtNum(Number(v))} issues`}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-overlay">
                <strong className="num">{s.total_rows}</strong>
                <span className="sm muted">of {s.total_unfiltered}</span>
              </div>
            </div>

            <div className="donut-legend">
              {sevDonut.map((seg) => {
                const share = (seg.value / totalIssues) * 100;
                const active = severity === seg.name;
                return (
                  <div
                    key={seg.name}
                    style={{
                      cursor: "pointer",
                      padding: "6px 8px",
                      borderRadius: 10,
                      background: active ? "var(--accent-soft)" : "transparent",
                    }}
                    onClick={() => setSeverity(active ? "" : seg.name)}
                  >
                    <div className="legend-item-head">
                      <span className="legend-dot" style={{ background: seg.color }} />
                      {seg.name}
                    </div>
                    <div className="legend-val num">
                      {seg.value}{" "}
                      <span className="sm muted" style={{ fontWeight: 600 }}>
                        {share.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                );
              })}
              <div style={{ padding: "6px 8px" }}>
                <div className="legend-item-head">
                  <span className="legend-dot" style={{ background: "#2563EB" }} />
                  Active stages
                </div>
                <div className="legend-val num">{data.by_stage.length}</div>
              </div>
            </div>
          </div>
        </section>

        <section className="widget">
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Pipeline stage funnel</h2>
              <p className="widget-sub">
                Where all {s.total_rows} open part problems sit right now. Click any bar to filter.
              </p>
            </div>
            {stage && (
              <button className="btn-link" onClick={() => setStage("")}>
                Show all stages
              </button>
            )}
          </div>

          <div style={{ width: "100%", height: 245 }}>
            <ResponsiveContainer>
              <BarChart
                layout="vertical"
                data={stageChartData}
                margin={{ top: 4, right: 88, left: 6, bottom: 4 }}
                onClick={(st) => {
                  const payload = st?.activePayload?.[0]?.payload as { stage?: string } | undefined;
                  if (payload?.stage) {
                    setStage(stage === payload.stage ? "" : payload.stage);
                  }
                }}
              >
                {chartDefs("inb-st")}
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 13, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="shortStage"
                  width={158}
                  tick={{ fontSize: 13, fill: "#0F172A", fontWeight: 600 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={DARK_TOOLTIP_STYLE}
                  labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                  itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                  labelFormatter={(_, payload) => String(payload?.[0]?.payload?.stage || "")}
                  formatter={(v) => [`${fmtNum(Number(v))} issues`, "Count"]}
                />
                <Bar
                  dataKey="count"
                  fill="url(#inb-st-blueGradH)"
                  radius={[0, 6, 6, 0]}
                  barSize={20}
                  cursor="pointer"
                >
                  <LabelList
                    dataKey="lbl"
                    position="right"
                    style={{ fontSize: 12, fill: "#334155", fontWeight: 700 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Persona-Specific Visual Breakdown */}
      {persona === "ceo" ? (
        <div className="grid g2" style={{ marginBottom: 20 }}>
          <section className="widget">
            <div className="widget-head">
              <div>
                <h2 className="widget-title">Customers at risk</h2>
                <p className="widget-sub">
                  Unique rupee exposure by customer. Click any row to filter the inbox.
                </p>
              </div>
              {customer && (
                <button className="btn-link" onClick={() => setCustomer("")}>
                  All customers
                </button>
              )}
            </div>
            <div>
              {data.by_customer.map((c) => {
                const pct = (c.unique_val_at_risk / maxCustVal) * 100;
                const active = customer === c.customer;
                return (
                  <div
                    key={c.customer}
                    className={`viz-list-row ${active ? "selected" : ""}`}
                    onClick={() => setCustomer(active ? "" : c.customer)}
                  >
                    <div className="thresh-label">
                      <strong>{c.customer}</strong>
                      <div className="sm muted">
                        {c.orders_impacted} orders · {c.critical} critical
                      </div>
                    </div>
                    <div className="thresh-bar-bg">
                      <div
                        className="thresh-bar-solid"
                        style={{ width: `${Math.max(8, pct)}%` }}
                      />
                    </div>
                    <div className="r num" style={{ fontWeight: 700 }}>
                      {fmtINR(c.unique_val_at_risk)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="widget">
            <div className="widget-head">
              <div>
                <h2 className="widget-title">Workload by owner</h2>
                <p className="widget-sub">
                  Rupee value under each owner and average days waiting. Click to isolate queue.
                </p>
              </div>
              {owner && (
                <button className="btn-link" onClick={() => setOwner("")}>
                  All owners
                </button>
              )}
            </div>
            <div>
              {data.by_owner.map((o) => {
                const pct = (o.unique_val_at_risk / maxOwnerVal) * 100;
                const active = owner === o.owner;
                return (
                  <div
                    key={o.owner}
                    className={`viz-list-row ${active ? "selected" : ""}`}
                    onClick={() => setOwner(active ? "" : o.owner)}
                  >
                    <div className="thresh-label">
                      <strong>{o.owner}</strong>
                      <div className="sm muted num">
                        {o.count} issues · avg {o.avg_days}d · {o.critical} crit
                      </div>
                    </div>
                    <div className="thresh-bar-bg">
                      <div
                        className={o.critical > 25 ? "thresh-bar-solid" : "thresh-bar-hatch"}
                        style={{ width: `${Math.max(8, pct)}%` }}
                      />
                    </div>
                    <div className="r num" style={{ fontWeight: 700 }}>
                      {fmtINR(o.unique_val_at_risk)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        <section className="widget" style={{ marginBottom: 20 }}>
          <div className="widget-head">
            <div>
              <h2 className="widget-title">Suppliers to call first</h2>
              <p className="widget-sub">
                Pick your name to isolate your assigned queue, then work down the top suppliers.
              </p>
            </div>
            <select
              aria-label="Pick buyer or owner"
              className="field-select"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            >
              <option value="">All owners ({s.total_unfiltered} issues)</option>
              {data.filters.owners.map((own) => (
                <option key={own} value={own}>
                  {own}
                </option>
              ))}
            </select>
          </div>

          <div className="grid g-main">
            <div style={{ width: "100%", height: 265 }}>
              <ResponsiveContainer>
                <BarChart
                  layout="vertical"
                  data={supplierChartData}
                  margin={{ top: 4, right: 76, left: 6, bottom: 4 }}
                  onClick={(st) => {
                    const payload = st?.activePayload?.[0]?.payload as
                      | { vendor?: string }
                      | undefined;
                    if (payload?.vendor) {
                      setVendor(vendor === payload.vendor ? "" : payload.vendor);
                    }
                  }}
                >
                  {chartDefs("inb-sup")}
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
                    dataKey="shortVendor"
                    width={150}
                    tick={{ fontSize: 13, fill: "#0F172A", fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={DARK_TOOLTIP_STYLE}
                    labelStyle={DARK_TOOLTIP_LABEL_STYLE}
                    itemStyle={DARK_TOOLTIP_ITEM_STYLE}
                    labelFormatter={(_, payload) => String(payload?.[0]?.payload?.vendor || "")}
                    formatter={(v) => [
                      `₹${Number(v).toFixed(2)} Cr`,
                      "Unique value at risk",
                    ]}
                  />
                  <Bar
                    dataKey="val_cr"
                    fill="url(#inb-sup-blueGradH)"
                    radius={[0, 6, 6, 0]}
                    barSize={20}
                    cursor="pointer"
                  >
                    <LabelList
                      dataKey="lbl"
                      position="right"
                      style={{ fontSize: 12, fill: "#334155", fontWeight: 700 }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th className="r">POs</th>
                    <th className="r">Crit</th>
                    <th className="r">Oldest</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_vendor.slice(0, 8).map((v) => (
                    <tr
                      key={v.vendor}
                      className={`clickable ${vendor === v.vendor ? "selected-row" : ""}`}
                      onClick={() => setVendor(vendor === v.vendor ? "" : v.vendor)}
                    >
                      <td>
                        <strong>{v.vendor}</strong>
                      </td>
                      <td className="r num">{v.pos_count}</td>
                      <td className="r num">
                        <span className={v.critical > 0 ? "status bad" : "status neutral"}>
                          {v.critical}
                        </span>
                      </td>
                      <td className="r num">{v.max_days}d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Interactive Hierarchy & Queue Explorer */}
      <section className="widget">
        <div className="filter-row">
          <input
            className="field-input"
            placeholder="Search customer, SO, product, part, PO, or supplier..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter stage"
            className="field-select"
            value={stage}
            onChange={(e) => setStage(e.target.value)}
          >
            <option value="">All stages</option>
            {data.filters.stages.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter severity"
            className="field-select"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="">All severities</option>
            {data.filters.severities.map((sv) => (
              <option key={sv} value={sv}>
                {sv}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter owner"
            className="field-select"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <option value="">All owners</option>
            {data.filters.owners.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter customer"
            className="field-select"
            value={customer}
            onChange={(e) => setCustomer(e.target.value)}
          >
            <option value="">All customers</option>
            {data.filters.customers.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <div
            style={{
              marginLeft: "auto",
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div className="segmented" role="tablist" aria-label="Grouping mode">
              <button
                className={groupMode === "tree" ? "active" : ""}
                onClick={() => setGroupMode("tree")}
              >
                Hierarchy tree
              </button>
              <button
                className={groupMode === "vendor" ? "active" : ""}
                onClick={() => setGroupMode("vendor")}
              >
                By supplier
              </button>
              <button
                className={groupMode === "flat" ? "active" : ""}
                onClick={() => setGroupMode("flat")}
              >
                Flat table
              </button>
            </div>

            {groupMode !== "flat" && (
              <>
                <button className="btn-link" onClick={expandAll}>
                  Expand all
                </button>
                <button className="btn-link" onClick={collapseAll}>
                  Collapse all
                </button>
              </>
            )}

            {(owner || stage || severity || customer || vendor || search) && (
              <button className="btn-link" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
        </div>

        {/* Mode 1: Hierarchy Tree (Customer -> SO -> FG -> RM) */}
        {groupMode === "tree" && (
          <div>
            {tree.map((cust) => {
              const cKey = `c:${cust.customer}`;
              const isOpen = expanded[cKey] ?? false;
              const custVal = Array.from(cust.orders.values()).reduce(
                (acc, o) =>
                  acc + Array.from(o.fgs.values()).reduce((a2, f) => a2 + (f.value_at_risk || 0), 0),
                0
              );
              const critCnt = cust.items.filter((i) => i.severity === "Critical").length;
              return (
                <div key={cust.customer} className="tree-group">
                  <div className="tree-head" onClick={() => toggle(cKey)}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <span>{cust.customer}</span>
                      <span className="sm muted" style={{ fontWeight: 500 }}>
                        {cust.orders.size} orders · {cust.items.length} part issues
                        {critCnt > 0 ? ` · ${critCnt} critical` : ""}
                      </span>
                    </div>
                    <div className="num">{fmtINR(custVal)}</div>
                  </div>
                  {isOpen && (
                    <div className="tree-children">
                      {Array.from(cust.orders.values()).map((ord) => {
                        const oKey = `o:${cust.customer}:${ord.so_id}`;
                        const oOpen = expanded[oKey] ?? true;
                        const ordVal = Array.from(ord.fgs.values()).reduce(
                          (a, f) => a + (f.value_at_risk || 0),
                          0
                        );
                        return (
                          <div key={ord.so_id}>
                            <div className="tree-order-head" onClick={() => toggle(oKey)}>
                              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                {oOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                <span>{ord.so_id}</span>
                                <span className="sm muted num" style={{ fontWeight: 500 }}>
                                  Due {ord.so_due_date} · Order value {fmtINR(ord.so_value)}
                                </span>
                              </div>
                              <div className="sm num">
                                At risk: <strong>{fmtINR(ordVal)}</strong>
                              </div>
                            </div>

                            {oOpen &&
                              Array.from(ord.fgs.values()).map((fg) => (
                                <div key={`${fg.fg_code}-${fg.build_date}`} className="tree-fg-block">
                                  <div
                                    style={{
                                      display: "flex",
                                      justifyContent: "space-between",
                                      flexWrap: "wrap",
                                      gap: 8,
                                      marginBottom: 8,
                                    }}
                                  >
                                    <div>
                                      <strong>{fg.fg_code}</strong> {fg.fg_name} · Build{" "}
                                      <span className="num">{fg.build_date}</span> ·{" "}
                                      <span className="num">{fmtNum(fg.planned_qty)} pcs</span>
                                    </div>
                                    <div className="num">
                                      {fg.value_at_risk === null ? (
                                        <span className="status warn">Price missing</span>
                                      ) : (
                                        <strong>{fmtINR(fg.value_at_risk)}</strong>
                                      )}
                                    </div>
                                  </div>

                                  <div className="table-wrap">
                                    <table>
                                      <thead>
                                        <tr>
                                          <th>Raw material</th>
                                          <th className="r">Usable / need</th>
                                          <th>Stage</th>
                                          <th>Owner</th>
                                          <th className="r">Days</th>
                                          <th>Supplier &amp; PO</th>
                                          <th>Severity</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {fg.parts.map((pt, i) => (
                                          <tr key={`${pt.rm_code}-${i}`}>
                                            <td>
                                              <strong>{pt.rm_code}</strong> · {pt.rm_name}
                                            </td>
                                            <td className="r num">
                                              {fmtNum(pt.qty_usable)} / {fmtNum(pt.qty_needed)}
                                            </td>
                                            <td>
                                              <span className={stageStatusClass(pt.stage)}>
                                                {pt.stage}
                                              </span>
                                            </td>
                                            <td>{pt.owner}</td>
                                            <td className="r num">{pt.days_in_stage}d</td>
                                            <td>
                                              {pt.vendor || "Unassigned"}
                                              {pt.po_id ? ` (${pt.po_id})` : ""}
                                            </td>
                                            <td>
                                              <span className={sevClass(pt.severity)}>
                                                {pt.severity}
                                              </span>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Mode 2: Group by Supplier */}
        {groupMode === "vendor" && (
          <div>
            {byVendorGroups.map(([vName, items]) => {
              const vKey = `v:${vName}`;
              const isOpen = expanded[vKey] ?? false;
              const critCnt = items.filter((i) => i.severity === "Critical").length;
              const pos = new Set(items.map((i) => i.po_id).filter(Boolean)).size;
              return (
                <div key={vName} className="tree-group">
                  <div className="tree-head" onClick={() => toggle(vKey)}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <span>{vName}</span>
                      <span className="sm muted" style={{ fontWeight: 500 }}>
                        {items.length} issues
                        {pos > 0 ? ` · ${pos} POs` : ""}
                        {critCnt > 0 ? ` · ${critCnt} critical` : ""}
                      </span>
                    </div>
                    <span className="sm muted num">
                      Oldest stuck: {Math.max(...items.map((i) => i.days_in_stage))} days
                    </span>
                  </div>
                  {isOpen && (
                    <div className="tree-children">
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>PO</th>
                              <th>Order &amp; product</th>
                              <th>Raw material</th>
                              <th>Build date</th>
                              <th>Stage</th>
                              <th>Owner</th>
                              <th className="r">Days</th>
                              <th>Severity</th>
                            </tr>
                          </thead>
                          <tbody>
                            {items.map((pt, i) => (
                              <tr key={`${pt.so_id}-${pt.rm_code}-${i}`}>
                                <td>{pt.po_id || "None"}</td>
                                <td>
                                  <strong>{pt.so_id}</strong> · {pt.fg_code}
                                </td>
                                <td>
                                  <strong>{pt.rm_code}</strong> · {pt.rm_name}
                                </td>
                                <td className="num">{pt.build_date}</td>
                                <td>
                                  <span className={stageStatusClass(pt.stage)}>{pt.stage}</span>
                                </td>
                                <td>{pt.owner}</td>
                                <td className="r num">{pt.days_in_stage}d</td>
                                <td>
                                  <span className={sevClass(pt.severity)}>{pt.severity}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Mode 3: Flat Urgency Table */}
        {groupMode === "flat" && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Build date</th>
                  <th>Customer &amp; order</th>
                  <th>Product &amp; part</th>
                  <th className="r">Usable / need</th>
                  <th>Stage</th>
                  <th>Owner</th>
                  <th className="r">Days</th>
                  <th>Supplier &amp; PO</th>
                </tr>
              </thead>
              <tbody>
                {data.items.slice(0, 200).map((it, i) => (
                  <tr key={`${it.so_id}-${it.fg_code}-${it.rm_code}-${i}`}>
                    <td>
                      <span className={sevClass(it.severity)}>{it.severity}</span>
                    </td>
                    <td className="num">{it.build_date}</td>
                    <td>
                      <strong>{it.customer}</strong>
                      <div className="sm muted">{it.so_id}</div>
                    </td>
                    <td>
                      <strong>{it.fg_code}</strong> · {it.rm_code}
                      <div className="sm muted">{it.rm_name}</div>
                    </td>
                    <td className="r num">
                      {fmtNum(it.qty_usable)} / {fmtNum(it.qty_needed)}
                    </td>
                    <td>
                      <span className={stageStatusClass(it.stage)}>{it.stage}</span>
                    </td>
                    <td>{it.owner}</td>
                    <td className="r num">{it.days_in_stage}d</td>
                    <td>
                      {it.vendor || "Unassigned"} {it.po_id ? `(${it.po_id})` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.items.length > 200 && (
              <div className="sm muted" style={{ padding: 12, textAlign: "center" }}>
                Showing first 200 of {data.items.length} matching rows. Filter or switch to
                Hierarchy tree to browse all rows.
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
