import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { DeployedApp, DeployResponse, LogsResponse, ProjectDetail } from "../types";

interface ManagePanelProps {
  apps: DeployedApp[];
  selectedProject: string | null;
  onSelectProject: (name: string | null) => void;
  token: string;
  onOpenToken: () => void;
  onTokenConsumed: () => void;
  onRefresh: () => void;
  onGoToDeploy: () => void;
}

type ProjectSubTab = "overview" | "deployments" | "logs" | "settings";

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
}

function formatRelTime(iso?: string | null): string {
  if (!iso) return "Unknown";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function statusBadgeClass(status?: string): string {
  if (status === "ready" || status === "online") return "status-ok";
  if (status === "failed" || status === "errored" || status === "stopped") return "status-err";
  return "status-warn";
}

export function ManagePanel({
  apps,
  selectedProject,
  onSelectProject,
  token,
  onOpenToken,
  onTokenConsumed,
  onRefresh,
  onGoToDeploy,
}: ManagePanelProps) {
  const [search, setSearch] = useState("");
  const [subTab, setSubTab] = useState<ProjectSubTab>("overview");
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [redeployResult, setRedeployResult] = useState<DeployResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Logs sub-tab state
  const [logLines, setLogLines] = useState("100");
  const [logContent, setLogContent] = useState("");
  const [logSource, setLogSource] = useState("");
  const [logLoading, setLogLoading] = useState(false);

  // Settings sub-tab form state
  const [cfgTarget, setCfgTarget] = useState("auto");
  const [cfgStack, setCfgStack] = useState("auto");
  const [cfgPort, setCfgPort] = useState("");
  const [cfgRepoUrl, setCfgRepoUrl] = useState("");
  const [cfgBranch, setCfgBranch] = useState("main");
  const [cfgSubdir, setCfgSubdir] = useState("");
  const [cfgEntry, setCfgEntry] = useState("");
  const [cfgEnvText, setCfgEnvText] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);

  const loadDetail = useCallback(
    async (name: string) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`/api/apps/${encodeURIComponent(name)}`, {
          headers,
          cache: "no-store",
        });
        const data = (await res.json()) as { ok?: boolean; project?: ProjectDetail; error?: string };
        if (!res.ok || !data.project) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        const p = data.project;
        setDetail(p);
        setCfgTarget(p.target || "auto");
        setCfgStack(p.stack || p.mode || "auto");
        setCfgPort(p.port ? String(p.port) : "");
        setCfgRepoUrl(p.repo_url || "");
        setCfgBranch(p.branch || "main");
        setCfgSubdir(p.subdir || "");
        setCfgEntry(p.entry || "");
        if (p.env_text !== null) setCfgEnvText(p.env_text);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : "Failed to load project");
      } finally {
        setDetailLoading(false);
      }
    },
    [token]
  );

  const loadLogs = useCallback(async (name: string, lines: string) => {
    setLogLoading(true);
    try {
      const res = await fetch(`/api/logs/${encodeURIComponent(name)}?lines=${encodeURIComponent(lines)}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as LogsResponse;
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setLogSource(data.source);
      setLogContent(data.content || "(No log output yet)");
    } catch (err) {
      setLogContent(err instanceof Error ? `Error: ${err.message}` : "Failed to fetch logs");
    } finally {
      setLogLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedProject) {
      setActionMsg(null);
      setRedeployResult(null);
      void loadDetail(selectedProject);
      void loadLogs(selectedProject, logLines);
    } else {
      setDetail(null);
    }
  }, [selectedProject, loadDetail, loadLogs, logLines]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  const handlePm2Action = async (action: "start" | "stop" | "restart") => {
    if (!selectedProject) return;
    if (!token) {
      onOpenToken();
      return;
    }
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(selectedProject)}/action`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setActionMsg(`Executed '${action}' on ${selectedProject}.`);
      onRefresh();
      window.setTimeout(() => {
        if (selectedProject) void loadDetail(selectedProject);
      }, 900);
    } catch (err) {
      setActionMsg(`Action failed: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleExposeTunnel = async () => {
    if (!selectedProject) return;
    if (!token) {
      onOpenToken();
      return;
    }
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(selectedProject)}/expose`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { ok?: boolean; public_url?: string; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setActionMsg(`Public URL active: ${data.public_url}`);
      onRefresh();
      void loadDetail(selectedProject);
    } catch (err) {
      setActionMsg(`Expose failed: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRedeploy = async () => {
    if (!selectedProject) return;
    if (!token) {
      onOpenToken();
      return;
    }
    setActionBusy(true);
    setRedeployResult(null);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(selectedProject)}/redeploy`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as DeployResponse;
      setRedeployResult(data);
      if (data.ok) {
        if (data.token_consumed) onTokenConsumed();
        onRefresh();
        void loadDetail(selectedProject);
        void loadLogs(selectedProject, logLines);
      }
    } catch (err) {
      setRedeployResult({
        ok: false,
        error: err instanceof Error ? err.message : "Redeploy failed",
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveConfig = async (e: FormEvent, alsoRedeploy = false) => {
    e.preventDefault();
    if (!selectedProject) return;
    if (!token) {
      onOpenToken();
      return;
    }
    setSavingCfg(true);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(selectedProject)}/config`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          target: cfgTarget,
          stack: cfgStack,
          port: cfgPort.trim() || "auto",
          repoUrl: cfgRepoUrl.trim() || undefined,
          branch: cfgBranch.trim(),
          subdir: cfgSubdir.trim(),
          entry: cfgEntry.trim(),
          envText: detail?.env_text !== null ? cfgEnvText : undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setActionMsg("Configuration saved.");
      await loadDetail(selectedProject);
      onRefresh();
      if (alsoRedeploy) {
        await handleRedeploy();
      }
    } catch (err) {
      setActionMsg(`Save failed: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setSavingCfg(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProject) return;
    if (!token) {
      onOpenToken();
      return;
    }
    if (!window.confirm(`Permanently delete ~/apps/${selectedProject} and remove it from PM2?`)) {
      return;
    }
    setActionBusy(true);
    try {
      const res = await fetch(`/api/deploy/apps/${encodeURIComponent(selectedProject)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onSelectProject(null);
      onRefresh();
    } catch (err) {
      setActionMsg(`Delete failed: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setActionBusy(false);
    }
  };

  // 1. Project List View
  if (!selectedProject) {
    const filtered = apps.filter((a) =>
      a.name.toLowerCase().includes(search.trim().toLowerCase())
    );

    return (
      <section aria-labelledby="manage-list-heading" className="nd-section">
        <div className="manage-toolbar">
          <div>
            <h2 id="manage-list-heading" className="nd-section-heading">
              Projects
            </h2>
            <p className="nd-sub">
              Click any project to open its Overview, Deployments, Logs, and Settings.
            </p>
          </div>
          <div className="manage-toolbar-actions">
            <label htmlFor="project-search" className="sr-only">
              Find projects
            </label>
            <input
              id="project-search"
              type="search"
              className="input search-input"
              placeholder="Find projects..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="button" className="btn btn-live btn-sm" onClick={onGoToDeploy}>
              + New Project
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="nd-card state-box">
            {apps.length === 0
              ? "No projects found in ~/apps."
              : `No projects match "${search}".`}
          </div>
        ) : (
          <div className="projects-grid">
            {filtered.map((app) => {
              const effectiveStatus = app.pm2_status === "online" ? "ready" : app.status || app.pm2_status;
              return (
                <button
                  key={app.name}
                  type="button"
                  className="nd-card project-card"
                  onClick={() => {
                    setSubTab("overview");
                    onSelectProject(app.name);
                  }}
                >
                  <div className="project-card-top">
                    <div className="project-card-title">
                      <strong className="mono">{app.name}</strong>
                      <span className={`pill-mini ${app.protected ? "pill-core" : "pill-user"}`}>
                        {app.protected ? "Core" : app.stack || app.mode}
                      </span>
                    </div>
                    <span className={`status-badge ${statusBadgeClass(effectiveStatus)}`}>
                      <span className="status-dot" aria-hidden="true" />
                      {effectiveStatus}
                    </span>
                  </div>

                  <div className="project-card-domain mono">
                    {app.public_url || (app.port ? `http://127.0.0.1:${app.port}` : "Internal service")}
                  </div>

                  <div className="project-card-foot">
                    <span className="mono truncate">
                      {app.repo_url
                        ? `${app.repo_url.replace(/^https?:\/\/github\.com\//, "")} (${app.branch || "main"})`
                        : `Source: ${app.source}`}
                    </span>
                    <span className="mono">{app.deployed_at ? formatRelTime(app.deployed_at) : `${app.mem_mb} MB`}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  // 2. Vercel-Style Project Overview & Management Shell
  const proj = detail || apps.find((a) => a.name === selectedProject) || null;
  const effectiveStatus =
    proj?.pm2_status === "online" ? "Ready" : proj?.status === "failed" ? "Failed" : proj?.pm2_status || "Unknown";
  const badgeCls = statusBadgeClass(proj?.pm2_status === "online" ? "ready" : proj?.status || proj?.pm2_status);

  return (
    <div className="vc-shell">
      <div className="vc-breadcrumb-bar">
        <div className="vc-breadcrumb-left">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onSelectProject(null)}
          >
            &larr; All Projects
          </button>
          <h2 className="vc-project-name mono">{selectedProject}</h2>
          <span className={`status-badge ${badgeCls}`}>
            <span className="status-dot" aria-hidden="true" />
            {effectiveStatus}
          </span>
        </div>

        <div className="vc-breadcrumb-actions">
          {proj && !proj.protected && proj.repo_url && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={actionBusy}
              onClick={() => void handleRedeploy()}
            >
              {actionBusy ? "Redeploying..." : "Redeploy"}
            </button>
          )}
          {proj?.name !== "tunnel-manager" && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={actionBusy}
              onClick={() => void handlePm2Action("restart")}
            >
              Restart
            </button>
          )}
          {proj?.public_url && (
            <a
              href={proj.public_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-live btn-sm"
            >
              Visit
            </a>
          )}
        </div>
      </div>

      {actionMsg && <div className="nd-card state-box">{actionMsg}</div>}
      {detailError && <div className="alert-error">{detailError}</div>}

      <div className="vc-workspace">
        <aside className="vc-sidebar" aria-label="Project navigation">
          {(
            [
              ["overview", "Overview"],
              ["deployments", "Deployments"],
              ["logs", "Logs"],
              ["settings", "Settings"],
            ] as [ProjectSubTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`vc-nav-item ${subTab === key ? "vc-nav-active" : ""}`}
              onClick={() => setSubTab(key)}
            >
              {label}
            </button>
          ))}
        </aside>

        <div className="vc-content">
          {detailLoading && !detail ? (
            <div className="nd-card state-box">Loading project details...</div>
          ) : subTab === "overview" && proj ? (
            <div className="vc-stack">
              <section className="nd-card vc-prod-card">
                <div className="panel-head-row">
                  <div>
                    <h3 className="nd-section-heading">Production Deployment</h3>
                    <p className="nd-sub">
                      {proj.protected
                        ? "Protected Ratel Cell core service"
                        : `Managed app at ~/apps/${proj.name}`}
                    </p>
                  </div>
                  <div className="row-btns">
                    {!proj.protected && proj.name !== "tunnel-manager" && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={actionBusy}
                          onClick={() => void handlePm2Action(proj.pm2_status === "online" ? "stop" : "start")}
                        >
                          {proj.pm2_status === "online" ? "Stop" : "Start"}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="vc-prod-grid">
                  <div className="vc-preview-card">
                    <div className="vc-preview-header">
                      <span className="mono">{proj.name}</span>
                      <span className={`status-badge ${badgeCls}`}>
                        <span className="status-dot" aria-hidden="true" />
                        {effectiveStatus}
                      </span>
                    </div>
                    <div className="vc-preview-stats">
                      <div>
                        <span className="vc-meta-k">Stack</span>
                        <strong className="mono">{proj.stack || proj.mode}</strong>
                      </div>
                      <div>
                        <span className="vc-meta-k">Port</span>
                        <strong className="mono">{proj.port ? `:${proj.port}` : "N/A"}</strong>
                      </div>
                      <div>
                        <span className="vc-meta-k">CPU / RAM</span>
                        <strong className="mono">
                          {proj.cpu ?? 0}% / {proj.mem_mb} MB
                        </strong>
                      </div>
                      <div>
                        <span className="vc-meta-k">PID / Restarts</span>
                        <strong className="mono">
                          {proj.pid || "-"} / {proj.restarts ?? 0}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="vc-meta-list">
                    <div className="vc-meta-block">
                      <span className="vc-meta-k">Local Endpoint</span>
                      <div className="vc-meta-val mono">
                        {proj.port ? `http://127.0.0.1:${proj.port}` : "No HTTP port configured"}
                      </div>
                    </div>

                    <div className="vc-meta-block">
                      <span className="vc-meta-k">Public Domain / Tunnel</span>
                      {proj.public_url ? (
                        <div className="row-btns">
                          <span className="vc-meta-val mono">{proj.public_url}</span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void copyText("pub", proj.public_url!)}
                          >
                            {copiedKey === "pub" ? "Copied" : "Copy"}
                          </button>
                        </div>
                      ) : detail?.expose_cmd ? (
                        <div className="row-btns">
                          <button
                            type="button"
                            className="btn btn-live btn-sm"
                            disabled={actionBusy}
                            onClick={() => void handleExposeTunnel()}
                          >
                            {actionBusy ? "Exposing..." : "Expose Public URL"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void copyText("exp", detail.expose_cmd!)}
                          >
                            {copiedKey === "exp" ? "Copied" : "Copy Cmd"}
                          </button>
                        </div>
                      ) : (
                        <div className="vc-meta-val">Not exposed</div>
                      )}
                    </div>

                    <div className="vc-meta-row-2">
                      <div className="vc-meta-block">
                        <span className="vc-meta-k">Status &amp; Health</span>
                        <div className="vc-meta-val mono">
                          {effectiveStatus}
                          {proj.health_check?.reachable
                            ? ` (HTTP ${proj.health_check.http_status}, ${proj.health_check.latency_ms}ms)`
                            : ""}
                        </div>
                      </div>
                      <div className="vc-meta-block">
                        <span className="vc-meta-k">Last Deployed</span>
                        <div className="vc-meta-val">
                          {proj.deployed_at ? formatRelTime(proj.deployed_at) : "Core / Manual"}
                        </div>
                      </div>
                    </div>

                    <div className="vc-meta-block">
                      <span className="vc-meta-k">Source</span>
                      <div className="vc-meta-val mono">
                        {proj.repo_url ? `${proj.repo_url} (${proj.branch || "main"})` : `Source: ${proj.source}`}
                      </div>
                      {(proj.commit_hash || proj.commit_message) && (
                        <div className="nd-sub mono">
                          {proj.commit_hash ? `${proj.commit_hash} ` : ""}
                          {proj.commit_message || ""}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {proj.last_error && (
                  <div className="alert-error" style={{ marginTop: 12 }}>
                    <div>
                      <strong>Last Deploy Error:</strong> {proj.last_error}
                    </div>
                  </div>
                )}
              </section>

              {redeployResult && (
                <div className={`nd-card deploy-result ${redeployResult.ok ? "res-ok" : "res-err"}`}>
                  <strong>
                    {redeployResult.ok ? "Redeploy Succeeded" : `Redeploy Failed: ${redeployResult.error}`}
                  </strong>
                  {redeployResult.logs && (
                    <pre className="log-output">{redeployResult.logs.join("\n")}</pre>
                  )}
                </div>
              )}

              {detail && detail.last_logs.length > 0 && (
                <section className="nd-card">
                  <div className="panel-head-row">
                    <h3 className="nd-section-heading">Last Build / Deployment Output</h3>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setSubTab("logs")}
                    >
                      Open Full Logs
                    </button>
                  </div>
                  <pre className="log-output">{stripAnsi(detail.last_logs.join("\n"))}</pre>
                </section>
              )}
            </div>
          ) : subTab === "deployments" ? (
            <section className="nd-card">
              <div className="panel-head-row">
                <div>
                  <h3 className="nd-section-heading">Deployments</h3>
                  <p className="nd-sub">Recent deployment history for {selectedProject}</p>
                </div>
                {proj && !proj.protected && proj.repo_url && (
                  <button
                    type="button"
                    className="btn btn-live btn-sm"
                    disabled={actionBusy}
                    onClick={() => void handleRedeploy()}
                  >
                    {actionBusy ? "Redeploying..." : "Redeploy Latest"}
                  </button>
                )}
              </div>

              {!detail?.deployments?.length ? (
                <div className="state-box">No recorded deployments yet.</div>
              ) : (
                <div className="apps-list">
                  {detail.deployments.map((d) => (
                    <div key={d.id} className="app-row">
                      <div className="app-row-main">
                        <div className="app-row-title">
                          <span className={`status-badge ${statusBadgeClass(d.status)}`}>
                            <span className="status-dot" aria-hidden="true" />
                            {d.status}
                          </span>
                          <strong className="mono">{d.stack}</strong>
                          <span className="pill-mini pill-user mono">:{d.port}</span>
                        </div>
                        <div className="app-row-meta mono">
                          {d.branch} {d.commit_hash ? `@ ${d.commit_hash}` : ""} {d.commit_message ? `- ${d.commit_message}` : ""}
                        </div>
                        {d.error && <div className="nd-sub" style={{ color: "var(--err-ink)" }}>{d.error}</div>}
                      </div>
                      <span className="mono nd-sub">{formatRelTime(d.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : subTab === "logs" ? (
            <section className="nd-card">
              <div className="panel-head-row">
                <div>
                  <h3 className="nd-section-heading">Runtime &amp; Build Logs</h3>
                  <p className="nd-sub">
                    {logSource ? `Source: ${logSource}` : "PM2 output or last build log"}
                  </p>
                </div>
                <div className="log-controls">
                  <select
                    aria-label="Log line count"
                    className="select"
                    value={logLines}
                    onChange={(e) => setLogLines(e.target.value)}
                  >
                    <option value="50">50 lines</option>
                    <option value="100">100 lines</option>
                    <option value="200">200 lines</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-live btn-sm"
                    disabled={logLoading}
                    onClick={() => void loadLogs(selectedProject, logLines)}
                  >
                    {logLoading ? "Loading..." : "Refresh Logs"}
                  </button>
                </div>
              </div>
              <pre className="log-output" tabIndex={0}>
                {logContent}
              </pre>
            </section>
          ) : (
            <section className="nd-card">
              <div className="panel-head-row">
                <div>
                  <h3 className="nd-section-heading">Project Settings</h3>
                  <p className="nd-sub">
                    Configure runtime, port, repository, and environment variables for {selectedProject}.
                  </p>
                </div>
              </div>

              {proj?.protected ? (
                <div className="nd-notice-warn">
                  Core Ratel Cell service settings are locked to protect server stability.
                </div>
              ) : (
                <form className="deploy-form" onSubmit={(e) => void handleSaveConfig(e, false)}>
                  {!token && (
                    <div className="nd-notice-warn">
                      <span>Unlock your Monitor Token to save settings or edit .env variables.</span>
                      <button type="button" className="btn btn-primary btn-sm" onClick={onOpenToken}>
                        Enter Token
                      </button>
                    </div>
                  )}

                  <div className="field-group">
                    <span className="field-label">Deploy Target</span>
                    <div className="seg-group seg-group-3">
                      {(["auto", "backend", "frontend"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          className={`seg-btn ${cfgTarget === t ? "seg-active" : ""}`}
                          onClick={() => setCfgTarget(t)}
                        >
                          {t === "auto" ? "Auto" : t === "backend" ? "Backend (BE)" : "Frontend (FE)"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="form-row-3">
                    <div className="field-group">
                      <label htmlFor="cfg-stack" className="field-label">
                        Runtime Stack
                      </label>
                      <select
                        id="cfg-stack"
                        className="select"
                        value={cfgStack}
                        onChange={(e) => setCfgStack(e.target.value)}
                      >
                        <option value="auto">Auto-detect</option>
                        <option value="node-backend">Node.js Backend</option>
                        <option value="node-frontend">Static / Vite Frontend</option>
                        <option value="python">Python</option>
                        <option value="go">Go</option>
                        <option value="rust">Rust</option>
                        <option value="php">PHP</option>
                      </select>
                    </div>

                    <div className="field-group">
                      <label htmlFor="cfg-port" className="field-label">
                        Port (blank = Auto)
                      </label>
                      <input
                        id="cfg-port"
                        type="number"
                        className="input"
                        min={1025}
                        max={65535}
                        value={cfgPort}
                        onChange={(e) => setCfgPort(e.target.value)}
                      />
                    </div>

                    <div className="field-group">
                      <label htmlFor="cfg-entry" className="field-label">
                        Entry File
                      </label>
                      <input
                        id="cfg-entry"
                        type="text"
                        className="input"
                        placeholder="Auto"
                        value={cfgEntry}
                        onChange={(e) => setCfgEntry(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="form-row-3">
                    <div className="field-group">
                      <label htmlFor="cfg-repo" className="field-label">
                        GitHub Repo URL
                      </label>
                      <input
                        id="cfg-repo"
                        type="url"
                        className="input"
                        value={cfgRepoUrl}
                        onChange={(e) => setCfgRepoUrl(e.target.value)}
                      />
                    </div>

                    <div className="field-group">
                      <label htmlFor="cfg-branch" className="field-label">
                        Branch
                      </label>
                      <input
                        id="cfg-branch"
                        type="text"
                        className="input"
                        value={cfgBranch}
                        onChange={(e) => setCfgBranch(e.target.value)}
                      />
                    </div>

                    <div className="field-group">
                      <label htmlFor="cfg-subdir" className="field-label">
                        Subdirectory
                      </label>
                      <input
                        id="cfg-subdir"
                        type="text"
                        className="input"
                        value={cfgSubdir}
                        onChange={(e) => setCfgSubdir(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="field-group">
                    <label htmlFor="cfg-env" className="field-label">
                      Environment Variables (.env){detail?.env_text === null ? " - Unlock Root Token to view/edit" : ""}
                    </label>
                    <textarea
                      id="cfg-env"
                      className="textarea"
                      rows={5}
                      disabled={detail?.env_text === null}
                      placeholder="KEY=VALUE"
                      value={cfgEnvText}
                      onChange={(e) => setCfgEnvText(e.target.value)}
                    />
                  </div>

                  <div className="row-btns">
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={savingCfg || !token}
                    >
                      {savingCfg ? "Saving..." : "Save Settings"}
                    </button>
                    {cfgRepoUrl && (
                      <button
                        type="button"
                        className="btn btn-live btn-sm"
                        disabled={savingCfg || actionBusy || !token}
                        onClick={(e) => void handleSaveConfig(e, true)}
                      >
                        Save &amp; Redeploy
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={actionBusy || !token}
                      onClick={() => void handleDeleteProject()}
                    >
                      Delete Project
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
