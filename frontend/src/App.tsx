import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AuthSession, DeployedApp, LogsResponse, OverviewResponse } from "./types";
import { RingGauge, SemiGauge, TopBarsCard, WaveSparkCard } from "./components/Gauges";
import { DeployPanel } from "./components/DeployPanel";
import { ManagePanel } from "./components/ManagePanel";
import { TokensPanel } from "./components/TokensPanel";
import { SecretInput } from "./components/SecretInput";
import { ThemeSwitch } from "./components/ThemeSwitch";
import { SkyBackdrop } from "./components/SkyBackdrop";

const POLL_MS = 500;
const TOKEN_KEY = "ratel_monitor_token";
const THEME_KEY = "ratel_monitor_theme";
const DEFAULT_SERVICES = [
  "wa-bot",
  "server-monitor",
  "tunnel-wa-bot",
  "tunnel-server-monitor",
];

const BAR_COLOR_VARS = ["--bar-1", "--bar-2", "--bar-3", "--bar-4"];

type TabKey = "metrics" | "deploy" | "manage" | "tokens" | "logs";

function formatUptime(sec: number): string {
  const s = Math.max(0, Number(sec) || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

function formatNetRate(kbps: number): { num: number; decimals: number; unit: string; pct: number } {
  const val = Math.max(0, Number(kbps) || 0);
  if (val >= 1000) {
    const mbps = val / 1000;
    return {
      num: mbps,
      decimals: 2,
      unit: "Mbit/s",
      pct: Math.min(100, (mbps / 50) * 100),
    };
  }
  return {
    num: val,
    decimals: 1,
    unit: "Kbit/s",
    pct: Math.min(100, (val / 500) * 100),
  };
}

function statusClass(status?: string): string {
  if (status === "online" || status === "running" || status === "done") return "status-ok";
  if (status === "errored" || status === "stopped") return "status-err";
  return "status-warn";
}

function StatusBadge({ status }: { status?: string }) {
  return (
    <span className={`status-badge ${statusClass(status)}`}>
      <span className="status-dot" aria-hidden="true" />
      {status || "unknown"}
    </span>
  );
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });

  const [activeTab, setActiveTab] = useState<TabKey>("metrics");
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [apps, setApps] = useState<DeployedApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<string>("Connecting...");
  const [paused, setPaused] = useState(false);

  const [tokenOpen, setTokenOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [tokenChecking, setTokenChecking] = useState(false);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [savedToken, setSavedToken] = useState<string>(() => {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || "";
    } catch {
      return "";
    }
  });

  const [restartingSvc, setRestartingSvc] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const [logService, setLogService] = useState("wa-bot");
  const [logLines, setLogLines] = useState("50");
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [logContent, setLogContent] = useState('Click "Fetch Logs" to inspect PM2 output.');
  const [logMeta, setLogMeta] = useState("Select a service to view recent lines.");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshAuth = useCallback(async (tok?: string) => {
    const activeToken = tok !== undefined ? tok : savedToken;
    if (!activeToken) {
      setAuthSession(null);
      return;
    }
    try {
      const res = await fetch("/api/auth/check", {
        method: "POST",
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      const d = (await res.json()) as Partial<AuthSession> & { ok?: boolean };
      if (res.ok && d?.ok && (d.role === "root" || d.role === "deploy")) {
        setAuthSession({
          role: d.role,
          token_id: d.token_id ?? null,
          label: d.label || "",
          status: d.status || "active",
          bound_project: d.bound_project ?? null,
          permissions: d.permissions || {
            can_deploy: true,
            can_redeploy: true,
            can_edit_config: true,
            can_control_service: true,
            can_expose_tunnel: true,
            can_delete_project: true,
          },
          can_deploy_now: Boolean(d.can_deploy_now),
        });
      } else {
        try {
          sessionStorage.removeItem(TOKEN_KEY);
        } catch {
          // ignore
        }
        setSavedToken("");
        setAuthSession(null);
      }
    } catch {
      // ignore transient network errors
    }
  }, [savedToken]);

  // Re-verify persisted sessionStorage token on mount / token change
  useEffect(() => {
    void refreshAuth(savedToken);
  }, [savedToken, refreshAuth]);

  const fetchOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/overview", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as OverviewResponse;
      setOverview(data);
      if (Array.isArray(data.apps)) setApps(data.apps);
      setErrorMsg(null);
      setLastSynced(new Date().toLocaleTimeString());
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      setErrorMsg(`Unable to load metrics (${msg}).`);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchApps = useCallback(async () => {
    try {
      const res = await fetch("/api/deploy/apps", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { apps?: DeployedApp[] };
      if (Array.isArray(data.apps)) setApps(data.apps);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void fetchOverview();
    void fetchApps();
    const timer = window.setInterval(() => {
      if (!paused) void fetchOverview();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [fetchOverview, fetchApps, paused]);

  const handleTogglePause = () => {
    const next = !paused;
    setPaused(next);
    if (!next) void fetchOverview();
  };

  const handleSaveToken = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    setTokenChecking(true);
    setTokenError(null);
    try {
      const res = await fetch("/api/auth/check", {
        method: "POST",
        headers: { Authorization: `Bearer ${trimmed}` },
      });
      const data = (await res.json()) as Partial<AuthSession> & { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setTokenError(data.error || "Invalid token");
        return;
      }
      try {
        sessionStorage.setItem(TOKEN_KEY, trimmed);
      } catch {
        // ignore
      }
      setSavedToken(trimmed);
      setAuthSession({
        role: data.role || "deploy",
        token_id: data.token_id ?? null,
        label: data.label || "",
        status: data.status || "active",
        bound_project: data.bound_project ?? null,
        permissions: data.permissions || {
          can_deploy: true,
          can_redeploy: true,
          can_edit_config: true,
          can_control_service: true,
          can_expose_tunnel: true,
          can_delete_project: true,
        },
        can_deploy_now: Boolean(data.can_deploy_now),
      });
      setTokenInput("");
      setTokenOpen(false);
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : "Failed to verify token");
    } finally {
      setTokenChecking(false);
    }
  };

  const handleClearToken = () => {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
    setSavedToken("");
    setAuthSession(null);
    setTokenError(null);
    setTokenInput("");
  };

  const handleRestart = async (service: string) => {
    if (!savedToken) {
      setTokenOpen(true);
      return;
    }
    setRestartingSvc(service);
    try {
      const res = await fetch(`/api/services/${encodeURIComponent(service)}/restart`, {
        method: "POST",
        headers: { Authorization: `Bearer ${savedToken}` },
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
      setErrorMsg(null);
      window.setTimeout(() => {
        void fetchOverview();
      }, 1200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Restart failed";
      setErrorMsg(`Restart failed for ${service}: ${msg}`);
    } finally {
      setRestartingSvc(null);
    }
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl(null), 1500);
    } catch {
      setErrorMsg("Unable to copy URL to clipboard.");
    }
  };

  const fetchLogsFor = useCallback(async (svc: string, lines: string) => {
    setLogLoading(true);
    setLogError(null);
    try {
      const res = await fetch(
        `/api/logs/${encodeURIComponent(svc)}?lines=${encodeURIComponent(lines)}`,
        { cache: "no-store" }
      );
      const payload = (await res.json()) as LogsResponse;
      if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
      setLogMeta(`Showing ${svc} (last ${payload.lines} lines via ${payload.source})`);
      setLogContent(payload.content || "(No log output available)");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load logs";
      setLogError(`Failed to load logs: ${msg}`);
    } finally {
      setLogLoading(false);
    }
  }, []);

  const handleInspectLogs = (svc: string) => {
    setLogService(svc);
    setActiveTab("logs");
    void fetchLogsFor(svc, logLines);
  };

  const ready = Boolean(overview);
  const controlsEnabled = Boolean(overview?.controls?.restart_enabled);
  const deployEnabled = Boolean(overview?.controls?.deploy_enabled);
  const allowedServices = overview?.controls?.allowed_services || DEFAULT_SERVICES;

  const pm2List = overview?.pm2 || [];
  const onlineCount = pm2List.filter((p) => p.status === "online").length;
  const stoppedCount = pm2List.filter((p) => p.status === "stopped").length;
  const erroredCount = pm2List.filter((p) => p.status === "errored").length;

  const mem = overview?.memory;
  const memPct = Number(mem?.used_pct ?? 0);
  const swapTotal = Number(mem?.swap_total_mb ?? 0);
  const swapUsed = Number(mem?.swap_used_mb ?? 0);
  const swapPct = Number(mem?.swap_pct ?? 0);

  const cpuCores = overview?.cpu?.cores || 8;
  const load1 = overview?.cpu?.loadavg?.[0] ?? 0;
  const cpuLoadMax = Math.max(12, Math.ceil(cpuCores * 1.5), Math.ceil(load1 + 2));

  const dataDisk = overview?.disks?.data || overview?.disk;
  const dataDiskPct = dataDisk?.use_pct_num ?? parseInt(dataDisk?.use_pct || "0", 10);

  const net = overview?.network;
  const netIn = formatNetRate(net?.inbound_kbps ?? 0);
  const netOut = formatNetRate(net?.outbound_kbps ?? 0);

  const history = overview?.history || [];
  const loadSeries = history.map((h) => h.load1);
  const ramSeries = history.map((h) => h.ram_pct);
  const netInSeries = history.map((h) => h.net_in_kbps);
  const netOutSeries = history.map((h) => h.net_out_kbps);

  const topCpuRows = [...pm2List]
    .sort((a, b) => b.cpu - a.cpu)
    .slice(0, 4)
    .map((p, i) => ({
      label: p.name,
      value: Math.max(p.cpu, 0.1),
      displayValue: `${p.cpu.toFixed(1)}%`,
      colorVar: BAR_COLOR_VARS[i % BAR_COLOR_VARS.length],
    }));

  const topMemRows = [...pm2List]
    .sort((a, b) => b.mem_mb - a.mem_mb)
    .slice(0, 4)
    .map((p, i) => ({
      label: p.name,
      value: Math.max(p.mem_mb, 1),
      displayValue: `${p.mem_mb} MB`,
      colorVar: BAR_COLOR_VARS[(i + 2) % BAR_COLOR_VARS.length],
    }));

  const tunnels = overview?.tunnels || [];

  const bat = overview?.battery;
  const batPct = bat?.percentage ?? null;
  const batCharging = Boolean(
    bat && (bat.status === "CHARGING" || (bat.plugged && bat.plugged !== "UNPLUGGED"))
  );
  const batClass =
    batPct === null
      ? "bat-unknown"
      : batPct <= 20 && !batCharging
      ? "bat-low"
      : batCharging
      ? "bat-charging"
      : "bat-ok";

  return (
    <>
      <SkyBackdrop theme={theme} />
      <div className="app-shell">
      <header className="nd-topbar">
        <div className="container nd-topbar-inner">
          <div className="nd-brand">
            <h1>Ratel Cell</h1>
            <span className="nd-node-meta">
              {overview
                ? `${overview.arch} · Node ${overview.node_version} · Up ${formatUptime(overview.uptime_sec)}`
                : "Connecting to host..."}
            </span>
          </div>

          <div className="nd-controls-center">
            <button
              type="button"
              className={`btn-battery ${batClass}`}
              aria-pressed={!paused}
              title={
                bat
                  ? `Battery ${bat.percentage}% (${bat.status}${bat.temperature !== null ? `, ${bat.temperature}°C` : ""}) — Click to ${paused ? "resume" : "pause"} updates`
                  : `Click to ${paused ? "resume" : "pause"} updates`
              }
              onClick={handleTogglePause}
            >
              <span className="bat-icon" aria-hidden="true">
                <span
                  className="bat-fill"
                  style={{ width: `${Math.max(8, Math.min(100, batPct ?? 50))}%` }}
                />
              </span>
              <span className="mono bat-readout">
                {!paused && batCharging && (
                  <svg
                    width="11"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
                  </svg>
                )}
                {paused
                  ? "Paused"
                  : batPct !== null
                  ? `${batPct}%${bat?.temperature !== null && bat?.temperature !== undefined ? ` · ${bat.temperature}°C` : ""}`
                  : "Battery N/A"}
              </span>
            </button>
            <span className="nd-time-window mono" aria-live="polite">
              {paused ? "Updates paused" : lastSynced}
            </span>
          </div>

          <div className="nd-controls-right">
            <div className="nd-counters" aria-label="Service counts">
              <span className="nd-counter">
                Online <strong className="cnt-ok">{onlineCount}</strong>
              </span>
              <span className="nd-counter">
                Stopped <strong className="cnt-warn">{stoppedCount}</strong>
              </span>
              <span className="nd-counter">
                Err <strong className="cnt-err">{erroredCount}</strong>
              </span>
            </div>

            <button
              type="button"
              className={`btn btn-sm ${savedToken ? "btn-live" : "btn-secondary"}`}
              aria-expanded={tokenOpen}
              aria-controls="token-drawer"
              onClick={() => setTokenOpen((o) => !o)}
            >
              {savedToken
                ? authSession?.role === "root"
                  ? "Root Token"
                  : authSession?.bound_project
                  ? `Scoped: ${authSession.bound_project}`
                  : "Deploy Token"
                : "Monitor Token"}
            </button>

            <ThemeSwitch
              theme={theme}
              onToggle={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            />
          </div>
        </div>

        <nav className="nd-subnav" aria-label="Primary sections">
          <div className="container nd-tabs" role="tablist">
            {(
              [
                ["metrics", "Metrics"],
                ["deploy", "Deploy Server"],
                ["manage", "Manage"],
                ["tokens", "Tokens"],
                ["logs", "Logs"],
              ] as [TabKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={activeTab === key}
                className={`nd-tab ${activeTab === key ? "nd-tab-active" : ""}`}
                onClick={() => {
                  setActiveTab(key);
                  if (key === "manage") setSelectedProject(null);
                  if (key === "deploy" || key === "manage") void fetchApps();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="container nd-main">
        {tokenOpen && (
          <form id="token-drawer" className="nd-card token-drawer" onSubmit={handleSaveToken}>
            <div className="token-drawer-head">
              <div>
                <strong>Monitor Token Authentication</strong>
                <p className="nd-sub">
                  Required for service restarts and app deployment. Stored in browser sessionStorage only.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setTokenOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="token-row">
              <label htmlFor="monitor-token-input" className="sr-only">
                Monitor Token
              </label>
              <SecretInput
                id="monitor-token-input"
                className="input"
                toggleLabel="monitor token"
                placeholder="Paste root token or scoped token (termux server token)"
                autoComplete="off"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
              />
              <button type="submit" className="btn btn-live btn-sm" disabled={tokenChecking}>
                {tokenChecking ? "Checking..." : "Unlock"}
              </button>
              {savedToken && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleClearToken}>
                  Clear Token
                </button>
              )}
            </div>
            {tokenError && <p className="nd-sub" style={{ color: "var(--err-ink)" }}>{tokenError}</p>}
          </form>
        )}

        {errorMsg && (
          <div className="alert-error" role="alert">
            <div>
              <strong>Error:</strong> {errorMsg}
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void fetchOverview()}>
              Retry
            </button>
          </div>
        )}

        {activeTab === "metrics" && (
          <>
            <section aria-labelledby="sys-heading" className="nd-section">
              <div className="nd-section-bar">
                <div>
                  <h2 id="sys-heading" className="nd-section-heading">
                    System Telemetry
                  </h2>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void fetchOverview()}
                >
                  Refresh Now
                </button>
              </div>

              <div className="nd-row-gauges">
                <RingGauge
                  title="Disk (/data)"
                  value={dataDiskPct}
                  pct={dataDiskPct}
                  decimals={0}
                  unit="%"
                  subText={
                    dataDisk
                      ? `${dataDisk.used} / ${dataDisk.size} (${dataDisk.avail} free)`
                      : "Disk stats unavailable"
                  }
                  ready={ready && Boolean(dataDisk)}
                  colorVar="--gauge-disk"
                />

                <RingGauge
                  title="Swap Memory"
                  value={swapPct}
                  pct={swapPct}
                  decimals={1}
                  unit="%"
                  subText={
                    swapTotal > 0
                      ? `${swapUsed} / ${swapTotal} MB used`
                      : "Swap inactive"
                  }
                  ready={ready}
                  colorVar="--gauge-swap"
                />

                <SemiGauge
                  title="System Load (1m)"
                  value={load1}
                  max={cpuLoadMax}
                  decimals={2}
                  unit="load"
                  subText={
                    overview
                      ? `${cpuCores} cores · avg ${overview.cpu.loadavg.join(" / ")}`
                      : "Waiting for host..."
                  }
                  ready={ready}
                  colorVar="--gauge-cpu"
                />

                <SemiGauge
                  title="Used RAM"
                  value={memPct}
                  max={100}
                  decimals={2}
                  unit="%"
                  subText={
                    mem
                      ? `${mem.used_mb} / ${mem.total_mb} MB (${mem.free_mb} MB avail)`
                      : "Waiting for host..."
                  }
                  ready={ready}
                  colorVar="--gauge-ram"
                />

                <RingGauge
                  title="Network Inbound"
                  value={netIn.num}
                  pct={netIn.pct}
                  decimals={netIn.decimals}
                  unit={netIn.unit}
                  subText={net ? `Total RX ${net.total_rx_mb} MB` : "Sampling..."}
                  ready={ready}
                  colorVar="--gauge-in"
                />

                <RingGauge
                  title="Network Outbound"
                  value={netOut.num}
                  pct={netOut.pct}
                  decimals={netOut.decimals}
                  unit={netOut.unit}
                  subText={net ? `Total TX ${net.total_tx_mb} MB` : "Sampling..."}
                  ready={ready}
                  colorVar="--gauge-out"
                />
              </div>

              <div className="nd-row-waves">
                <WaveSparkCard
                  title="Load Trend (1m)"
                  value={load1}
                  decimals={2}
                  unit="load"
                  points={loadSeries}
                  ready={ready}
                  colorVar="--gauge-cpu"
                />

                <WaveSparkCard
                  title="Memory Trend"
                  value={memPct}
                  decimals={2}
                  unit="%"
                  points={ramSeries}
                  ready={ready}
                  colorVar="--gauge-ram"
                />

                <TopBarsCard
                  title="Top Services by CPU"
                  valueHeader="CPU %"
                  rows={topCpuRows}
                  emptyText={loading ? "Loading PM2..." : "No active PM2 services"}
                />

                <TopBarsCard
                  title="Top Services by RAM"
                  valueHeader="Mem MB"
                  rows={topMemRows}
                  emptyText={loading ? "Loading PM2..." : "No active PM2 services"}
                />

                <WaveSparkCard
                  title="Inbound Traffic"
                  value={netIn.num}
                  decimals={netIn.decimals}
                  unit={netIn.unit}
                  points={netInSeries}
                  ready={ready}
                  colorVar="--gauge-in"
                />

                <WaveSparkCard
                  title="Outbound Traffic"
                  value={netOut.num}
                  decimals={netOut.decimals}
                  unit={netOut.unit}
                  points={netOutSeries}
                  ready={ready}
                  colorVar="--gauge-out"
                />
              </div>
            </section>

            <div className="nd-bottom-split">
              <section aria-labelledby="pm2-heading" className="nd-card nd-projects-card">
                <div className="panel-head-row">
                  <div>
                    <h2 id="pm2-heading" className="nd-section-heading">
                      Projects &amp; Services
                    </h2>
                    <p className="nd-sub">
                      {loading
                        ? "Checking services..."
                        : `${onlineCount} online · ${apps.length} projects in ~/apps`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setSelectedProject(null);
                      setActiveTab("manage");
                    }}
                  >
                    Manage All
                  </button>
                </div>

                {loading ? (
                  <div className="state-box">Loading projects &amp; services...</div>
                ) : apps.length === 0 && pm2List.length === 0 ? (
                  <div className="state-box">No services or projects found.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Project / Service</th>
                          <th scope="col">Status</th>
                          <th scope="col">Port / Stack</th>
                          <th scope="col">RAM</th>
                          <th scope="col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(apps.length > 0
                          ? apps.filter((a) => a.name !== "tunnel-manager")
                          : pm2List.map((p) => ({
                              name: p.name,
                              status: p.status === "online" ? "ready" : p.status,
                              pm2_status: p.status,
                              port: null,
                              stack: "pm2",
                              mem_mb: p.mem_mb,
                              protected: false,
                              mode: "pm2",
                              source: "pm2",
                              deployed_at: null,
                            }))
                        ).map((item) => {
                          const effStatus =
                            item.pm2_status === "online" ? "online" : item.status || item.pm2_status;
                          const isBusy = restartingSvc === item.name;
                          return (
                            <tr key={item.name}>
                              <td>
                                <button
                                  type="button"
                                  className="link-btn mono"
                                  onClick={() => {
                                    setSelectedProject(item.name);
                                    setActiveTab("manage");
                                  }}
                                >
                                  {item.name}
                                </button>
                              </td>
                              <td>
                                <StatusBadge status={effStatus} />
                              </td>
                              <td className="mono">
                                {item.port ? `:${item.port}` : "-"} · {item.stack || item.mode}
                              </td>
                              <td className="mono">{item.mem_mb} MB</td>
                              <td>
                                <div className="row-btns">
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setSelectedProject(item.name);
                                      setActiveTab("manage");
                                    }}
                                  >
                                    Overview
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => handleInspectLogs(item.name)}
                                  >
                                    Logs
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    disabled={
                                      !controlsEnabled ||
                                      !savedToken ||
                                      authSession?.role !== "root" ||
                                      isBusy
                                    }
                                    onClick={() => void handleRestart(item.name)}
                                  >
                                    {isBusy ? "..." : "Restart"}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {overview && (
                  <div className="nd-host-strip" aria-label="Host hardware summary">
                    <div className="nd-host-cell">
                      <span className="vc-meta-k">Host &amp; Runtime</span>
                      <strong className="mono">
                        {overview.device} &middot; {overview.platform}/{overview.arch}
                      </strong>
                    </div>
                    <div className="nd-host-cell">
                      <span className="vc-meta-k">Memory Cache / Buffers</span>
                      <strong className="mono">
                        {mem?.cached_mb ?? 0} MB cache &middot; {mem?.buffers_mb ?? 0} MB buf
                      </strong>
                    </div>
                    <div className="nd-host-cell">
                      <span className="vc-meta-k">Storage (/sdcard)</span>
                      <strong className="mono">
                        {overview.disks?.sdcard
                          ? `${overview.disks.sdcard.used} / ${overview.disks.sdcard.size} (${overview.disks.sdcard.avail} free)`
                          : dataDisk
                          ? `${dataDisk.used} / ${dataDisk.size} (${dataDisk.avail} free)`
                          : "N/A"}
                      </strong>
                    </div>
                    <div className="nd-host-cell">
                      <span className="vc-meta-k">Active Interfaces</span>
                      <strong className="mono truncate">
                        {net?.interfaces?.length ? net.interfaces.slice(0, 3).join(", ") : "wlan0"}
                      </strong>
                    </div>
                  </div>
                )}
              </section>

              <section aria-labelledby="tunnels-heading" className="nd-card">
                <div className="panel-head-row">
                  <div>
                    <h2 id="tunnels-heading" className="nd-section-heading">
                      Cloudflare Tunnels
                    </h2>
                    <p className="nd-sub">
                      {overview?.tunnels_updated_at
                        ? `Updated ${new Date(overview.tunnels_updated_at).toLocaleTimeString()}`
                        : "From TUNNEL_URLS.json"}
                    </p>
                  </div>
                </div>

                {loading ? (
                  <div className="state-box">Loading tunnels...</div>
                ) : tunnels.length === 0 ? (
                  <div className="state-box">No active tunnels in TUNNEL_URLS.json.</div>
                ) : (
                  <ul className="tunnel-list">
                    {tunnels.map((t, i) => {
                      const url = t.public_url || "";
                      return (
                        <li key={t.service || i} className="tunnel-item">
                          <div className="tunnel-top">
                            <strong className="mono">
                              {t.service || "tunnel"} (:{t.port || "?"})
                            </strong>
                            <StatusBadge status={t.status || "unknown"} />
                          </div>
                          <div className="tunnel-url">{url || "Unavailable"}</div>
                          <div className="row-btns">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={!url}
                              onClick={() => void handleCopyUrl(url)}
                            >
                              {copiedUrl === url ? "Copied" : "Copy URL"}
                            </button>
                            {url && (
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-secondary btn-sm"
                              >
                                Open
                              </a>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}

        {activeTab === "deploy" && (
          <DeployPanel
            apps={apps}
            token={savedToken}
            authSession={authSession}
            deployEnabled={deployEnabled}
            onOpenToken={() => setTokenOpen(true)}
            onAuthRefresh={() => void refreshAuth()}
            onOpenProject={(projName) => {
              setSelectedProject(projName);
              setActiveTab("manage");
            }}
            onRefresh={() => {
              void fetchOverview();
              void fetchApps();
            }}
            onInspectLogs={handleInspectLogs}
          />
        )}

        {activeTab === "manage" && (
          <ManagePanel
            apps={apps}
            selectedProject={selectedProject}
            onSelectProject={setSelectedProject}
            token={savedToken}
            authSession={authSession}
            onOpenToken={() => setTokenOpen(true)}
            onAuthRefresh={() => void refreshAuth()}
            onRefresh={() => {
              void fetchOverview();
              void fetchApps();
            }}
            onGoToDeploy={() => setActiveTab("deploy")}
          />
        )}

        {activeTab === "tokens" && (
          <TokensPanel
            token={savedToken}
            authSession={authSession}
            onOpenToken={() => setTokenOpen(true)}
            onInspectProject={(projName) => {
              setSelectedProject(projName);
              setActiveTab("manage");
            }}
          />
        )}

        {activeTab === "logs" && (
          <section aria-labelledby="logs-heading" className="nd-card">
            <div className="panel-head-row">
              <div>
                <h2 id="logs-heading" className="nd-section-heading">
                  Service Logs
                </h2>
                <p className="nd-sub">{logMeta}</p>
              </div>
              <div className="log-controls">
                <div className="field-inline">
                  <label htmlFor="log-service-select" className="field-label">
                    Service
                  </label>
                  <select
                    id="log-service-select"
                    className="select"
                    value={logService}
                    onChange={(e) => setLogService(e.target.value)}
                  >
                    {allowedServices.map((svc) => (
                      <option key={svc} value={svc}>
                        {svc}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-inline">
                  <label htmlFor="log-lines-select" className="field-label">
                    Lines
                  </label>
                  <select
                    id="log-lines-select"
                    className="select"
                    value={logLines}
                    onChange={(e) => setLogLines(e.target.value)}
                  >
                    <option value="50">50</option>
                    <option value="100">100</option>
                    <option value="200">200</option>
                  </select>
                </div>
                <button
                  type="button"
                  className="btn btn-live btn-sm"
                  disabled={logLoading}
                  onClick={() => void fetchLogsFor(logService, logLines)}
                >
                  {logLoading ? "Loading..." : "Fetch Logs"}
                </button>
              </div>
            </div>

            {logError && <div className="state-box">{logError}</div>}
            <pre className="log-output" tabIndex={0}>
              {logContent}
            </pre>
          </section>
        )}
      </main>

      <footer className="container nd-footer">
        <span>Ratel Cell Home Server Monitor</span>
        <a href="/health" className="footer-link">
          /health JSON
        </a>
      </footer>
      </div>
    </>
  );
}
