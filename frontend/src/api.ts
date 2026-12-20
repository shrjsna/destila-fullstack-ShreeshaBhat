const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export interface OverviewResponse {
  meta: {
    as_of: string;
    plan_version: string;
    mode: string;
    available_versions: string[];
  };
  headline: {
    unit_score_pct: number;
    value_score_pct: number;
    alt_mode: string;
    alt_unit_score_pct: number;
    alt_value_score_pct: number;
    planned_units: number;
    built_units: number;
    ready_units: number;
    units_at_risk: number;
    total_value: number;
    value_at_risk: number;
    lines_count: number;
    orders_count: number;
    cancelled_lines_excluded: number;
    missing_price_lines: number;
    reconstructed_stock_lines: number;
  };
  daily: Array<{
    date_str: string;
    planned_units: number;
    built_units: number;
    ready_units: number;
    units_at_risk: number;
    value_total: number;
    value_ready: number;
    value_at_risk: number;
    orders_count: number;
    lines_count: number;
    unit_score: number;
    value_score: number | null;
  }>;
  stages: Array<{
    bottleneck_stage: string;
    lines: number;
    units_at_risk: number;
    value_at_risk: number;
  }>;
  orders: Array<{
    so_id: string;
    customer_id: string;
    customer_name: string;
    due_date: string;
    due_date_invalid: boolean;
    planned_units: number;
    built_units: number;
    ready_units: number;
    units_at_risk: number;
    value_total: number;
    value_ready: number;
    value_at_risk: number;
    lines_count: number;
    fg_count: number;
    first_build_date: string;
    last_build_date: string;
    missing_price_lines: number;
    reconstructed_lines: number;
    top_stage: string;
    unit_score: number;
    value_score: number | null;
  }>;
}

export interface PartDetail {
  rm_code: string;
  rm_name: string;
  need: number;
  cov_stock: number;
  cov_iqc: number;
  cov_po: number;
  unbacked: number;
  readiness_pct: number;
  stage: string;
  stock_reconstructed: boolean;
  po_id: string | null;
  po_status: string | null;
  po_created_at: string | null;
  po_approved_at: string | null;
  po_promised_date: string | null;
  po_ordered_qty: number | null;
  buyer_name: string | null;
  vendor_id: string | null;
  vendor_name: string | null;
  vendor_lane: string | null;
  vendor_country: string | null;
  vendor_median_lead: number | null;
  vendor_p80_lead: number | null;
  vendor_pct_late: number | null;
  vendor_qc_pass_pct: number | null;
}

export interface DrilldownLine {
  plan_line_id: string;
  build_date: string;
  so_id: string;
  customer_name: string;
  fg_code: string;
  fg_name: string;
  planned_qty: number;
  built_qty: number;
  remaining_qty: number;
  ready_exp: number;
  units_at_risk: number;
  unit_score_pct: number;
  certain_pct: number;
  unit_price: number | null;
  value: number | null;
  value_at_risk: number | null;
  price_missing: boolean;
  has_reconstructed_stock: boolean;
  bottleneck_rm: string | null;
  bottleneck_rm_name: string | null;
  bottleneck_stage: string | null;
  bottleneck_po: string | null;
  parts: PartDetail[];
}

export interface DrilldownResponse {
  summary: {
    lines_count: number;
    planned_units: number;
    ready_units: number;
    units_at_risk: number;
    unit_score_pct: number;
    total_value: number;
    value_at_risk: number;
  };
  lines: DrilldownLine[];
}

export interface ChaseAction {
  action_key: string;
  is_po: boolean;
  po_id: string | null;
  so_id: string | null;
  stage: string;
  rm_code: string;
  rm_name: string;
  owner: string;
  vendor_name: string | null;
  vendor_lane: string | null;
  lines_impacted: number;
  units_at_risk: number;
  val_at_risk: number;
  score_pts_at_risk: number;
  recommended_action: string;
  sim_type: string;
}

export interface ChaseListResponse {
  reconciliation: {
    chase_units_total: number;
    headline_units_at_risk: number;
    chase_value_total: number;
    headline_value_at_risk: number;
    matches_exact: boolean;
  };
  actions: ChaseAction[];
}

export interface Intervention {
  type: "po_arrives" | "po_approve" | "po_shift_days" | "raise_po" | "approve_bom";
  po_id?: string;
  so_id?: string;
  rm_code?: string;
  fg_code?: string;
  delta_days?: number;
  arrive_today?: boolean;
  label?: string;
}

export interface WhatIfResponse {
  applied: string[];
  before: {
    unit_score_pct: number;
    value_score_pct: number;
    ready_units: number;
    value_at_risk: number;
  };
  after: {
    unit_score_pct: number;
    value_score_pct: number;
    ready_units: number;
    value_at_risk: number;
  };
  delta: {
    unit_score_pts: number;
    value_score_pts: number;
    units_unlocked: number;
    value_unlocked: number;
  };
  impacted_orders: Array<{
    so_id: string;
    planned_units: number;
    ready_before: number;
    ready_after: number;
    delta_units: number;
    delta_value_unlocked: number;
  }>;
}

export interface BacktestResponse {
  november: {
    as_of: string;
    plan_version: string;
    planned_units: number;
    predicted_unit_pct: number;
    actual_fifo_unit_pct: number;
    actual_capped_unit_pct: number;
    predicted_value_pct: number;
    actual_fifo_value_pct: number;
    actual_capped_value_pct: number;
    gap_unit_pts: number;
    correlation_r: number;
    mae_units: number;
    explanation: string;
  };
  iterations: Array<{
    version: string;
    changes: string;
    pred_pct: number;
    actual_pct: number;
    gap_pts: number;
    r: number | null;
  }>;
  december_check: {
    as_of: string;
    plan_version: string;
    planned_units: number;
    predicted_full_month_unit_pct: number;
    predicted_full_month_value_pct: number;
    built_through_14dec_units: number;
    built_through_14dec_pct: number;
    note: string;
  };
  daily_curve: Array<{
    d: string;
    cum_planned: number;
    cum_predicted: number;
    cum_actual_raw: number;
  }>;
  by_order_fg: Array<{
    so_id: string;
    customer_name: string;
    fg_code: string;
    fg_name: string;
    planned: number;
    predicted: number;
    actual_fifo: number;
    error: number;
    pred_pct: number;
    actual_pct: number;
    top_stage: string;
    top_rm: string | null;
  }>;
}

export interface InboxItem {
  customer: string;
  so_id: string;
  so_due_date: string;
  so_value: number;
  fg_code: string;
  fg_name: string;
  build_date: string;
  planned_qty: number;
  value_at_risk: number | null;
  rm_code: string;
  rm_name: string;
  qty_needed: number;
  qty_usable: number;
  stage: string;
  owner: string;
  days_in_stage: number;
  root_cause: string;
  severity: "Critical" | "Warning" | "Watch";
  vendor: string | null;
  po_id: string | null;
}

export interface InboxResponse {
  summary: {
    total_rows: number;
    total_unfiltered: number;
    critical_count: number;
    warning_count: number;
    watch_count: number;
    unique_orders: number;
    unique_fgs: number;
    unique_value_at_risk: number;
    missing_value_rows: number;
  };
  filters: {
    owners: string[];
    stages: string[];
    severities: string[];
    customers: string[];
    vendors: string[];
  };
  by_stage: Array<{
    stage: string;
    count: number;
    critical: number;
    unique_val_at_risk: number;
  }>;
  by_owner: Array<{
    owner: string;
    count: number;
    critical: number;
    warning: number;
    watch: number;
    avg_days: number;
    unique_val_at_risk: number;
  }>;
  by_customer: Array<{
    customer: string;
    problem_rows: number;
    orders_impacted: number;
    fg_lines_impacted: number;
    critical: number;
    unique_val_at_risk: number;
  }>;
  by_vendor: Array<{
    vendor: string;
    open_issues: number;
    pos_count: number;
    critical: number;
    max_days: number;
    unique_val_at_risk: number;
  }>;
  items: InboxItem[];
}

export interface DataHealthResponse {
  issues: Array<{
    table: string;
    issue: string;
    count: number;
    severity: string;
    handling: string;
  }>;
  params: Record<string, number>;
}

export const api = {
  overview: (as_of: string, plan_version: string, mode: string) =>
    request<OverviewResponse>(
      `/api/overview?as_of=${encodeURIComponent(as_of)}&plan_version=${encodeURIComponent(plan_version)}&mode=${encodeURIComponent(mode)}`
    ),
  drilldown: (params: {
    as_of: string;
    plan_version: string;
    mode: string;
    build_date?: string;
    so_id?: string;
    fg_code?: string;
  }) => {
    const q = new URLSearchParams({
      as_of: params.as_of,
      plan_version: params.plan_version,
      mode: params.mode,
    });
    if (params.build_date) q.set("build_date", params.build_date);
    if (params.so_id) q.set("so_id", params.so_id);
    if (params.fg_code) q.set("fg_code", params.fg_code);
    return request<DrilldownResponse>(`/api/drilldown?${q.toString()}`);
  },
  chaseList: (as_of: string, plan_version: string, mode: string) =>
    request<ChaseListResponse>(
      `/api/chase-list?as_of=${encodeURIComponent(as_of)}&plan_version=${encodeURIComponent(plan_version)}&mode=${encodeURIComponent(mode)}&top_n=40`
    ),
  whatIf: (body: {
    as_of: string;
    plan_version: string;
    mode: string;
    interventions: Intervention[];
  }) =>
    request<WhatIfResponse>("/api/what-if", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  backtest: () => request<BacktestResponse>("/api/backtest"),
  dataHealth: () => request<DataHealthResponse>("/api/data-health"),
  inbox: (filters: Record<string, string>) => {
    const q = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) q.set(k, v);
    });
    return request<InboxResponse>(`/api/inbox?${q.toString()}`);
  },
};
