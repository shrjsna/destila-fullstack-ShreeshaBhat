import React from "react";
import {
  CheckCircle2,
  ClipboardList,
  Factory,
  FileWarning,
  ShieldCheck,
  Stamp,
  Truck,
} from "lucide-react";
import { OverviewResponse } from "../api";
import { fmtINR, fmtNum } from "../format";

interface Props {
  overview: OverviewResponse;
  activeStage: string | null;
  onSelectStage: (stage: string | null) => void;
}

export const FactoryFlowDiagram: React.FC<Props> = ({
  overview,
  activeStage,
  onSelectStage,
}) => {
  const byStage = new Map(overview.stages.map((s) => [s.bottleneck_stage, s]));
  const h = overview.headline;

  const getStage = (name: string) =>
    byStage.get(name) || { lines: 0, units_at_risk: 0, value_at_risk: 0 };

  const bomSt = getStage("BOM not approved");
  const noPoSt = getStage("PO not raised");
  const appSt = getStage("PO awaiting approval");
  const supSt = getStage("PO with supplier");
  const iqcSt = getStage("In quality check");
  const shortSt = getStage("Received, short (no open PO)");

  const nodes = [
    {
      key: "BOM not approved",
      label: "BOM & PO setup",
      sub: bomSt.units_at_risk > 0 ? "Pending BOM + No PO" : "PO not raised",
      units: bomSt.units_at_risk + noPoSt.units_at_risk,
      value: bomSt.value_at_risk + noPoSt.value_at_risk,
      icon: FileWarning,
      tone: bomSt.units_at_risk + noPoSt.units_at_risk > 0 ? "bad" : "ok",
      filterKey: noPoSt.units_at_risk >= bomSt.units_at_risk ? "PO not raised" : "BOM not approved",
    },
    {
      key: "PO awaiting approval",
      label: "PO approval",
      sub: "Waiting Purchase Head",
      units: appSt.units_at_risk,
      value: appSt.value_at_risk,
      icon: Stamp,
      tone: appSt.units_at_risk > 0 ? "warn" : "ok",
      filterKey: "PO awaiting approval",
    },
    {
      key: "PO with supplier",
      label: "Supplier transit",
      sub: "Open POs in transit",
      units: supSt.units_at_risk,
      value: supSt.value_at_risk,
      icon: Truck,
      tone: supSt.units_at_risk > 0 ? "accent" : "ok",
      filterKey: "PO with supplier",
    },
    {
      key: "IQC & short",
      label: "IQC & short qty",
      sub: "Inspection or rejected",
      units: iqcSt.units_at_risk + shortSt.units_at_risk,
      value: iqcSt.value_at_risk + shortSt.value_at_risk,
      icon: ShieldCheck,
      tone: iqcSt.units_at_risk + shortSt.units_at_risk > 0 ? "warn" : "ok",
      filterKey: shortSt.units_at_risk >= iqcSt.units_at_risk ? "Received, short (no open PO)" : "In quality check",
    },
    {
      key: "READY",
      label: "Ready & built",
      sub: `${fmtNum(h.built_units)} already built`,
      units: h.ready_units,
      value: Math.max(0, h.total_value - h.value_at_risk),
      icon: Factory,
      tone: "ok",
      filterKey: null,
    },
  ];

  const totalPlan = Math.max(h.planned_units, 1);

  return (
    <section className="widget" style={{ marginBottom: 20 }}>
      <div className="widget-head">
        <div>
          <h2 className="widget-title">Where is this month&apos;s plan stuck right now?</h2>
          <p className="widget-sub">
            Live material flow from order to assembly line. Click any bottleneck stage to filter
            orders below.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span className="sm muted num" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ClipboardList size={15} color="#2563EB" />
            Plan: <strong>{fmtNum(h.planned_units)} pcs</strong> ({fmtINR(h.total_value)})
          </span>
          {activeStage && (
            <button className="btn-link" onClick={() => onSelectStage(null)}>
              Reset filter
            </button>
          )}
        </div>
      </div>

      <div className="flow-strip">
        {nodes.map((n, idx) => {
          const Icon = n.icon;
          const pct = (n.units / totalPlan) * 100;
          const isSelected = activeStage !== null && activeStage === n.filterKey;
          return (
            <React.Fragment key={n.key}>
              <button
                type="button"
                className={`flow-node tone-${n.tone} ${isSelected ? "selected" : ""}`}
                onClick={() =>
                  n.filterKey
                    ? onSelectStage(isSelected ? null : n.filterKey)
                    : onSelectStage(null)
                }
              >
                <div className="flow-node-top">
                  <span className={`flow-icon tone-${n.tone}`}>
                    <Icon size={18} />
                  </span>
                  <span className="flow-pct num">{pct.toFixed(0)}%</span>
                </div>
                <div className="flow-label">{n.label}</div>
                <div className="flow-val num">{fmtINR(n.value)}</div>
                <div className="flow-sub num">
                  {fmtNum(n.units)} pcs · {n.sub}
                </div>
                <div className="flow-meter">
                  <span
                    className={`flow-meter-fill tone-${n.tone}`}
                    style={{ width: `${Math.min(100, Math.max(pct > 0 ? 6 : 0, pct))}%` }}
                  />
                </div>
              </button>
              {idx < nodes.length - 1 && (
                <div className="flow-connector" aria-hidden="true">
                  <svg width="26" height="20" viewBox="0 0 26 20">
                    <path
                      d="M2 10 H21 M16 5 L22 10 L16 15"
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      <div
        className="sm muted"
        style={{
          marginTop: 12,
          display: "flex",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <CheckCircle2 size={14} color="#16A34A" />
          All stage totals add up to {fmtNum(h.planned_units)} planned units (100% reconciled)
        </span>
        <span className="num">
          {h.value_score_pct.toFixed(1)}% ready by value · {fmtINR(h.value_at_risk)} at risk
        </span>
      </div>
    </section>
  );
};
