import React from "react";

/**
 * Returns a direct <defs> element so Recharts mounts it inside the chart's own <svg>.
 * Always call as `{chartDefs("uniquePrefix")}` inside Recharts charts (not as <ChartDefs />),
 * because Recharts 2.x checks `child.type === "defs"`.
 */
export function chartDefs(prefix: string): React.ReactElement {
  return (
    <defs>
      <linearGradient id={`${prefix}-blueGradV`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#3B82F6" stopOpacity={0.95} />
        <stop offset="100%" stopColor="#93C5FD" stopOpacity={0.85} />
      </linearGradient>
      <linearGradient id={`${prefix}-blueGradH`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#60A5FA" stopOpacity={0.95} />
        <stop offset="100%" stopColor="#2563EB" stopOpacity={0.95} />
      </linearGradient>
      <linearGradient id={`${prefix}-areaBlue`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#3B82F6" stopOpacity={0.24} />
        <stop offset="100%" stopColor="#3B82F6" stopOpacity={0.02} />
      </linearGradient>
      <linearGradient id={`${prefix}-greenGradV`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#16A34A" stopOpacity={0.92} />
        <stop offset="100%" stopColor="#4ADE80" stopOpacity={0.82} />
      </linearGradient>
      <pattern
        id={`${prefix}-hatchGrey`}
        width="7"
        height="7"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="7" height="7" fill="#F8FAFC" />
        <line x1="0" y1="0" x2="0" y2="7" stroke="#CBD5E1" strokeWidth="2.5" />
      </pattern>
      <pattern
        id={`${prefix}-hatchAmber`}
        width="7"
        height="7"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="7" height="7" fill="#FFFBEB" />
        <line x1="0" y1="0" x2="0" y2="7" stroke="#F59E0B" strokeWidth="2.4" />
      </pattern>
      <pattern
        id={`${prefix}-hatchRed`}
        width="7"
        height="7"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="7" height="7" fill="#FEF2F2" />
        <line x1="0" y1="0" x2="0" y2="7" stroke="#F87171" strokeWidth="2.4" />
      </pattern>
    </defs>
  );
}

/** Shared crisp dark tooltip style matching modern analytics reports */
export const DARK_TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: "#0F172A",
  border: "none",
  borderRadius: 10,
  color: "#F8FAFC",
  fontSize: 13,
  padding: "10px 13px",
  boxShadow: "0 10px 25px rgba(15, 23, 42, 0.28)",
};

export const DARK_TOOLTIP_LABEL_STYLE: React.CSSProperties = {
  color: "#94A3B8",
  fontWeight: 600,
  marginBottom: 4,
};

export const DARK_TOOLTIP_ITEM_STYLE: React.CSSProperties = {
  color: "#F8FAFC",
  fontWeight: 600,
  padding: "1px 0",
};
