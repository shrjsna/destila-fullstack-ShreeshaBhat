import React, { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Inbox,
  ListChecks,
  ShieldCheck,
} from "lucide-react";
import { api, Intervention, OverviewResponse } from "./api";
import { OverviewView } from "./components/OverviewView";
import { ChaseWhatIfView } from "./components/ChaseWhatIfView";
import { BacktestView } from "./components/BacktestView";
import { InboxView } from "./components/InboxView";
import { DataHealthView } from "./components/DataHealthView";

type TabId = "overview" | "chase" | "backtest" | "inbox" | "health";

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: "overview", label: "Readiness", icon: BarChart3 },
  { id: "chase", label: "Chase & what-if", icon: ListChecks },
  { id: "backtest", label: "Back-test", icon: Activity },
  { id: "inbox", label: "Value chain inbox", icon: Inbox },
  { id: "health", label: "Data health", icon: ShieldCheck },
];

export default function App() {
  const [tab, setTab] = useState<TabId>("overview");
  const [planVersion, setPlanVersion] = useState("2026-12 final");
  const [asOf, setAsOf] = useState("2026-12-15");
  const [mode, setMode] = useState("within_month");
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [whatIfQueue, setWhatIfQueue] = useState<Intervention[]>([]);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .overview(asOf, planVersion, mode)
      .then((res) => alive && setOverview(res))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [asOf, planVersion, mode]);

  const switchPlan = (pv: string) => {
    setPlanVersion(pv);
    setWhatIfQueue([]);
    if (pv.startsWith("2026-11")) {
      setAsOf("2026-11-01");
    } else if (pv.startsWith("2026-10")) {
      setAsOf("2026-10-05");
    } else {
      setAsOf("2026-12-15");
    }
  };

  const handleSimulateFromOverview = (iv: Intervention) => {
    setWhatIfQueue((prev) => [...prev, iv]);
    setTab("chase");
  };

  return (
    <div className="app-shell">
      {/* Compact Left Icon Rail (matches reference layout) */}
      <aside className="icon-rail" aria-label="Workspace sections">
        <div className="rail-logo" title="Destila">
          D
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={`rail-btn ${tab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
              title={item.label}
              aria-label={item.label}
            >
              <Icon size={20} />
              {item.id === "chase" && whatIfQueue.length > 0 && (
                <span className="rail-count">{whatIfQueue.length}</span>
              )}
            </button>
          );
        })}
      </aside>

      <div className="main-col">
        {/* Crisp single-line top bar */}
        <header className="topbar">
          <div className="topbar-inner">
            <div className="topbar-title-group">
              <div className="brand-wordmark">
                Destila<span>.</span>
              </div>
              <nav className="top-nav" aria-label="Primary navigation">
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    className={`top-nav-btn ${tab === item.id ? "active" : ""}`}
                    onClick={() => setTab(item.id)}
                  >
                    {item.label}
                    {item.id === "chase" && whatIfQueue.length > 0
                      ? ` (${whatIfQueue.length})`
                      : ""}
                  </button>
                ))}
              </nav>
            </div>

            <div className="topbar-controls">
              <select
                aria-label="Production plan"
                className="ctrl-select"
                value={planVersion}
                onChange={(e) => switchPlan(e.target.value)}
              >
                <option value="2026-12 final">Dec 2026 (Final)</option>
                <option value="2027-01 draft v1">Jan 2027 (Draft)</option>
                <option value="2026-11 final">Nov 2026 (Back-test)</option>
                <option value="2026-10 final">Oct 2026 (History)</option>
              </select>

              <select
                aria-label="Target horizon"
                className="ctrl-select"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="within_month">Within month</option>
                <option value="on_time">On build date</option>
              </select>

              <input
                aria-label="As-of date"
                className="ctrl-date num"
                type="date"
                value={asOf}
                onChange={(e) => setAsOf(e.target.value)}
              />
            </div>
          </div>
        </header>

        <main className="workspace">
          {error && (
            <div className="state-box err" style={{ marginBottom: 20 }}>
              Unable to reach backend API ({error}). Make sure uvicorn is running on port 8000.
            </div>
          )}

          {tab === "overview" && (
            <OverviewView
              asOf={asOf}
              planVersion={planVersion}
              mode={mode}
              overview={overview}
              onSimulate={handleSimulateFromOverview}
              onOpenDataHealth={() => setTab("health")}
            />
          )}

          {tab === "chase" && (
            <ChaseWhatIfView
              asOf={asOf}
              planVersion={planVersion}
              mode={mode}
              queuedInterventions={whatIfQueue}
              onQueueChange={setWhatIfQueue}
            />
          )}

          {tab === "backtest" && <BacktestView />}
          {tab === "inbox" && <InboxView />}
          {tab === "health" && <DataHealthView />}
        </main>
      </div>
    </div>
  );
}
