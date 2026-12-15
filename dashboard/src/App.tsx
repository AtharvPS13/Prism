import { useState } from "react";
import LiveMonitor from "./LiveMonitor";
import RecordingsTab from "./RecordingsTab";
import useMonitor from "./useMonitor";
import "./App.css";

export default function App() {
  const { data, error, lastUpdate, isLive, history, recordings } = useMonitor();
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [tab, setTab] = useState<"live" | "recordings">("live");
  const [expandedFlow, setExpandedFlow] = useState<string | null>(null);

  const mode   = !isLive ? "OFFLINE" : data?.replay ? "REPLAY" : "LIVE";
  const modeCol = {REPLAY:"#A78BFA",LIVE:"#10B981",OFFLINE:"#8CA1B9"}[mode];

  return (
    <div className="dashboard" data-theme={theme}>
      <header className="site-header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">◈</span>
            <span>Prism</span>
          </div>
          <nav className="view-nav" aria-label="Dashboard views">
            <button aria-pressed={tab === "live"} onClick={() => setTab("live")}>Live monitor</button>
            <button aria-pressed={tab === "recordings"} onClick={() => setTab("recordings")}>
              Recordings {recordings.length > 0 && <span className="count">{recordings.length}</span>}
            </button>
          </nav>
          <div className="header-actions">
            <select aria-label="Color theme" value={theme} onChange={event => {
              const value = event.target.value;
              if (value === "system" || value === "light" || value === "dark") setTheme(value);
            }}>
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          <div className="connection" role="status">
            <span className="connection-dot" style={{ background: modeCol }} />
            {mode === "LIVE" ? "Connected" : mode === "REPLAY" ? "Replaying" : error ? "Offline" : "Connecting"}
          </div>
          </div>
        </div>
      </header>

      <main className="workspace">
        <div className="page-heading">
          <div>
            <h1>{tab === "live" ? "Network overview" : "Anomaly recordings"}</h1>
            <p>{tab === "live"
              ? "Track latency, bandwidth fairness, and TCP connections."
              : "Replay a captured incident and review its impact."}</p>
          </div>
          {isLive && <time className="update-time">Updated {lastUpdate}</time>}
        </div>

        {error && tab === "live" && (
          <div className="connection-notice" role="alert">
            <strong>{error}</strong>
            <p>{data && "Showing the last received snapshot. "}Start the monitor or run <code>python mock_backend.py</code>.</p>
          </div>
        )}

        {/* ── RECORDINGS TAB ── */}
        {tab==="recordings" && (
          <RecordingsTab recordings={recordings} />
        )}

        {/* ── LIVE TAB ── */}
        {tab === "live" && data && (
          <LiveMonitor data={data} history={history}
            expandedFlow={expandedFlow} setExpandedFlow={setExpandedFlow} />
        )}

        {tab === "live" && !data && !error && (
          <div className="empty-state" role="status">
            <strong>Connecting to the monitor</strong>
            <p>Start the C++ monitor or run <code>python mock_backend.py</code>.</p>
          </div>
        )}
      </main>
    </div>
  );
}
