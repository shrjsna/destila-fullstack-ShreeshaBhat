export function fmtINR(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "Price missing";
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
}

export function fmtNum(val: number | null | undefined, digits = 0): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "N/A";
  return val.toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function scoreTone(pct: number | null | undefined): "good" | "warn" | "bad" {
  if (pct === null || pct === undefined) return "warn";
  if (pct >= 75) return "good";
  if (pct >= 45) return "warn";
  return "bad";
}

export function stageStatusClass(stage: string | null | undefined): string {
  const s = (stage || "").toLowerCase();
  if (s.includes("ready") || s.includes("built")) return "status ok";
  if (s.includes("not raised") || s.includes("bom") || s.includes("critical")) return "status bad";
  if (s.includes("approval") || s.includes("short") || s.includes("warning")) return "status warn";
  if (s.includes("quality")) return "status info";
  return "status neutral";
}
