import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  AuthSession,
  DeployedApp,
  DeployResponse,
  LogsResponse,
  PreviewInfo,
  ProjectDetail,
} from "../types";
import { LiveSitePreview } from "./LiveSitePreview";
import { EnvEditor } from "./EnvEditor";

interface ManagePanelProps {
  apps: DeployedApp[];
  selectedProject: string | null;
  onSelectProject: (name: string | null) => void;
  token: string;
  authSession: AuthSession | null;
  onOpenToken: () => void;
  onAuthRefresh: () => void;
  onRefresh: () => void;
  onGoToDeploy: () => void;
}

type ProjectSubTab = "overview" | "deployments" | "logs" | "settings";
type SettingsSection = "general" | "build" | "env" | "domains" | "git" | "danger";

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
  authSession,
  onOpenToken,
  onAuthRefresh,
  onRefresh,
  onGoToDeploy,
}: ManagePanelProps) {
  const [search, setSearch] = useState("");
  const [subTab, setSubTab] = useState<ProjectSubTab>("overview");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [preview, setPreview] = useState<PreviewInfo | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [redeployResult, setRedeployResult] = useState<DeployResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Logs sub-tab state
  const [logLines, setLogLines] = useState("100");
  const [logContent, setLogContent] = useState("");
  const [logSource, setLogSource] = useState("");
  const [logLoading, setLogLoading] = useState(false);

  // Full Vercel-style Settings form state
  const [cfgDescription, setCfgDescription] = useState("");
  const [cfgTarget, setCfgTarget] = useState("auto");
  const [cfgStack, setCfgStack] = useState("auto");
  const [cfgPort, setCfgPort] = useState("");
  const [cfgRepoUrl, setCfgRepoUrl] = useState("");
  const [cfgBranch, setCfgBranch] = useState("main");
  const [cfgSubdir, setCfgSubdir] = useState("");
  const [cfgEntry, setCfgEntry] = useState("");
  const [cfgInstallCmd, setCfgInstallCmd] = useState("");
  const [cfgBuildCmd, setCfgBuildCmd] = useState("");
  const [cfgOutputDir, setCfgOutputDir] = useState("");
  const [cfgStartCmd, setCfgStartCmd] = useState("");
  const [cfgHealthPath, setCfgHealthPath] = useState("/");
  const [cfgAutoExpose, setCfgAutoExpose] = useState(true);
  const [cfgEnvText, setCfgEnvText] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");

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
        setCfgDescription(p.description || "");
        setCfgTarget(p.target || "auto");
        setCfgStack(p.stack || p.mode || "auto");
        setCfgPort(p.port ? String(p.port) : "");
        setCfgRepoUrl(p.repo_url || "");
        setCfgBranch(p.branch || "main");
        setCfgSubdir(p.subdir || "");
        setCfgEntry(p.entry || "");
        setCfgInstallCmd(p.install_cmd || "");
        setCfgBuildCmd(p.build_cmd || "");
        setCfgOutputDir(p.output_dir || "");
        setCfgStartCmd(p.start_cmd || "");
        setCfgHealthPath(p.health_path || "/");
        setCfgAutoExpose(p.auto_expose !== undefined ? Boolean(p.auto_expose) : true);
        if (p.env_text !== null) setCfgEnvText(p.env_text);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : "Failed to load project");
      } finally {
        setDetailLoading(false);
      }
    },
    [token]
  );

  const loadPreview = useCallback(async (name: string) => {
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(name)}/preview`, {
        cache: "no-store",
      });
      const data = (await res.json()) as { ok?: boolean; preview?: PreviewInfo };
      if (res.ok && data.preview) {
        setPreview(data.preview);
      }
    } catch {
      // non-fatal
    } finally {
      setPreviewLoading(false);
    }
  }, []);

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
      setDeleteConfirm("");
      setPreview(null);
      void loadDetail(selectedProject);
      void loadPreview(selectedProject);
      void loadLogs(selectedProject, logLines);
    } else {
      setDetail(null);
      setPreview(null);
    }
  }, [selectedProject, loadDetail, loadPreview, loadLogs, logLines]);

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
        if (selectedProject) {
          void loadDetail(selectedProject);
          void loadPreview(selectedProject);
        }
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
      void loadPreview(selectedProject);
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
        onAuthRefresh();
        onRefresh();
        void loadDetail(selectedProject);
        void loadPreview(selectedProject);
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

  const handleSaveConfig = async (
    e?: FormEvent,
    followUp: "none" | "restart" | "redeploy" = "none"
  ) => {
    if (e) e.preventDefault();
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
          description: cfgDescription.trim(),
          target: cfgTarget,
          stack: cfgStack,
          port: cfgPort.trim() || "auto",
          repoUrl: cfgRepoUrl.trim() || undefined,
          branch: cfgBranch.trim(),
          subdir: cfgSubdir.trim(),
          entry: cfgEntry.trim(),
          installCmd: cfgInstallCmd.trim(),
          buildCmd: cfgBuildCmd.trim(),
          outputDir: cfgOutputDir.trim(),
          startCmd: cfgStartCmd.trim(),
          healthPath: cfgHealthPath.trim() || "/",
          autoExpose: cfgAutoExpose,
          envText: detail?.env_text !== null ? cfgEnvText : undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setActionMsg("Configuration saved.");
      await loadDetail(selectedProject);
      onRefresh();
      if (followUp === "restart") {
        await handlePm2Action("restart");
      } else if (followUp === "redeploy") {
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
    if (deleteConfirm.trim() !== selectedProject) {
      setActionMsg(`Type '${selectedProject}' exactly to confirm permanent deletion.`);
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
      onAuthRefresh();
      onRefresh();
    } catch (err) {
      setActionMsg(`Delete failed: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setActionBusy(false);
    }
  };

  const proj = detail || apps.find((a) => a.name === selectedProject) || null;
  const isRoot = authSession?.role === "root";
  const isScopedOwner = Boolean(
    authSession?.role === "deploy" && proj && authSession.bound_project === proj.name
  );
  const canEditConfig = Boolean(
    isRoot || (isScopedOwner && authSession?.permissions?.can_edit_config)
  );
  const canRedeploy = Boolean(
    isRoot || (isScopedOwner && authSession?.permissions?.can_redeploy)
  );
  const canControl = Boolean(
    isRoot || (isScopedOwner && authSession?.permissions?.can_control_service)
  );
  const canExpose = Boolean(
    isRoot || (isScopedOwner && authSession?.permissions?.can_expose_tunnel)
  );
  const canDelete = Boolean(
    isRoot || (isScopedOwner && authSession?.permissions?.can_delete_project)
  );
  const isScopedReadOnly = Boolean(
    authSession?.role === "deploy" && proj && authSession.bound_project !== proj.name
  );

  // Compute actionable Vercel-style Recommendations dynamically from live state
  const recommendations = useMemo(() => {
    if (!proj) return [];
    const items: {
      id: string;
      severity: "ok" | "warn" | "info";
      title: string;
      desc: string;
      ctaLabel?: string;
      onClick?: () => void;
    }[] = [];

    const activeWarnings = preview?.warnings?.length
      ? preview.warnings
      : proj.health_check?.warnings || [];

    if (activeWarnings.length > 0) {
      items.push({
        id: "health-warn",
        severity: "warn",
        title: "Runtime Health Warning",
        desc: activeWarnings[0],
        ctaLabel: "Open Logs",
        onClick: () => setSubTab("logs"),
      });
    } else if (preview?.reachable) {
      items.push({
        id: "health-ok",
        severity: "ok",
        title: `Live Probe Healthy (HTTP ${preview.http_status})`,
        desc: `Responded in ${preview.latency_ms}ms (${preview.content_type || "ok"}) with zero leaked errors.`,
      });
    }

    if (!proj.public_url && detail?.expose_cmd) {
      items.push({
        id: "expose",
        severity: "info",
        title: "Expose Public Tunnel Domain",
        desc: "Create a free HTTPS Cloudflare Tunnel URL for browser preview and public access.",
        ctaLabel: "Expose",
        onClick: () => void handleExposeTunnel(),
      });
    }

    if (!proj.protected && !proj.repo_url) {
      items.push({
        id: "git",
        severity: "info",
        title: "Connect Git Repository",
        desc: "Add a GitHub repo URL to enable one-click Redeploy from this dashboard.",
        ctaLabel: "Configure Git",
        onClick: () => {
          setSubTab("settings");
          setSettingsSection("git");
        },
      });
    }

    if (!proj.protected && detail?.env_text && /^APP_DEBUG=true\b/m.test(detail.env_text)) {
      items.push({
        id: "debug-env",
        severity: "warn",
        title: "Disable APP_DEBUG in Production",
        desc: "APP_DEBUG=true is active in .env. Switch to APP_DEBUG=false to prevent stack trace leaks.",
        ctaLabel: "Edit .env",
        onClick: () => {
          setSubTab("settings");
          setSettingsSection("env");
        },
      });
    }

    if (!proj.protected && !proj.install_cmd && !proj.build_cmd && !proj.start_cmd) {
      items.push({
        id: "overrides",
        severity: "info",
        title: "Build & Start Overrides",
        desc: "Customize Install, Build, Output Directory, Start Command, or Health Check Path anytime.",
        ctaLabel: "Build Settings",
        onClick: () => {
          setSubTab("settings");
          setSettingsSection("build");
        },
      });
    }

    return items.slice(0, 4);
  }, [proj, preview, detail]);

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
              Click any project to open its Live Preview, Overview, Deployments, Logs, and Settings.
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
                    setSettingsSection("general");
                    onSelectProject(app.name);
                  }}
                >
                  <div className="project-card-top">
                    <div className="project-card-title">
                      <strong className="mono">{app.name}</strong>
                      <span className={`pill-mini ${app.protected ? "pill-core" : "pill-user"}`}>
                        {app.protected ? "Core" : app.stack || app.mode}
                      </span>
                      {authSession?.role === "deploy" && authSession.bound_project === app.name && (
                        <span className="pill-mini pill-ok">Your Project</span>
                      )}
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
          {proj && !proj.protected && proj.repo_url && canRedeploy && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={actionBusy}
              onClick={() => void handleRedeploy()}
            >
              {actionBusy ? "Redeploying..." : "Redeploy"}
            </button>
          )}
          {proj?.name !== "tunnel-manager" && canControl && (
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
              Visit ↗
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
                      {proj.description
                        ? proj.description
                        : proj.protected
                        ? "Protected Ratel Cell core service"
                        : `Managed app at ~/apps/${proj.name}`}
                    </p>
                  </div>
                  <div className="row-btns">
                    {!proj.protected && proj.name !== "tunnel-manager" && canControl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={actionBusy}
                        onClick={() => void handlePm2Action(proj.pm2_status === "online" ? "stop" : "start")}
                      >
                        {proj.pm2_status === "online" ? "Stop" : "Start"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSubTab("settings");
                        setSettingsSection("general");
                      }}
                    >
                      Settings
                    </button>
                  </div>
                </div>

                <div className="vc-prod-grid">
                  <LiveSitePreview
                    project={proj}
                    preview={preview}
                    previewLoading={previewLoading}
                    onReloadPreview={() => void loadPreview(proj.name)}
                    onExposeTunnel={canExpose ? () => void handleExposeTunnel() : undefined}
                    onStartService={canControl ? () => void handlePm2Action("start") : undefined}
                    canExpose={Boolean(detail?.expose_cmd && canExpose)}
                    actionBusy={actionBusy}
                  />

                  <div className="vc-meta-list">
                    <div className="vc-meta-block">
                      <span className="vc-meta-k">Local Endpoint</span>
                      <div className="vc-meta-val mono">
                        {proj.port
                          ? `http://127.0.0.1:${proj.port}${proj.health_path && proj.health_path !== "/" ? proj.health_path : ""}`
                          : "No HTTP port configured"}
                      </div>
                    </div>

                    <div className="vc-meta-block">
                      <span className="vc-meta-k">Domains &amp; Public Tunnel</span>
                      {proj.public_url ? (
                        <div className="row-btns">
                          <a
                            href={proj.public_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="vc-meta-val mono footer-link"
                          >
                            {proj.public_url}
                          </a>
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
                        <span className="vc-meta-k">Status &amp; Live Probe</span>
                        <div className="vc-meta-val mono">
                          {effectiveStatus}
                          {preview?.reachable
                            ? ` (HTTP ${preview.http_status}, ${preview.latency_ms}ms)`
                            : proj.health_check?.reachable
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
                        {proj.repo_url && /^https?:\/\//i.test(proj.repo_url) ? (
                          <a
                            href={proj.repo_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="footer-link"
                          >
                            {proj.repo_url.replace(/^https?:\/\/github\.com\//i, "")} ({proj.branch || "main"})
                          </a>
                        ) : (
                          `Source: ${proj.source}`
                        )}
                      </div>
                      {(proj.commit_hash || proj.commit_message) && (
                        <div className="nd-sub mono">
                          {proj.commit_hash ? `${proj.commit_hash} ` : ""}
                          {proj.commit_message || ""}
                        </div>
                      )}
                    </div>

                    {(proj.install_cmd || proj.build_cmd || proj.start_cmd || proj.output_dir) && (
                      <div className="vc-meta-block">
                        <span className="vc-meta-k">Active Overrides</span>
                        <div className="row-btns">
                          {proj.install_cmd && <span className="pill-mini pill-user mono">Install</span>}
                          {proj.build_cmd && <span className="pill-mini pill-user mono">Build</span>}
                          {proj.output_dir && <span className="pill-mini pill-user mono">Out: {proj.output_dir}</span>}
                          {proj.start_cmd && <span className="pill-mini pill-user mono">Start</span>}
                        </div>
                      </div>
                    )}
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

              {recommendations.length > 0 && (
                <section className="nd-card">
                  <div className="panel-head-row">
                    <div>
                      <h3 className="nd-section-heading">Recommendations &amp; Checks</h3>
                      <p className="nd-sub">Live diagnostics and configuration shortcuts for {proj.name}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={previewLoading}
                      onClick={() => void loadPreview(proj.name)}
                    >
                      {previewLoading ? "Checking..." : "Re-check Health"}
                    </button>
                  </div>
                  <div className="vc-rec-grid">
                    {recommendations.map((rec) => (
                      <div key={rec.id} className={`vc-rec-card vc-rec-${rec.severity}`}>
                        <div className="vc-rec-body">
                          <strong>{rec.title}</strong>
                          <p className="nd-sub">{rec.desc}</p>
                        </div>
                        {rec.ctaLabel && rec.onClick && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={rec.onClick}
                          >
                            {rec.ctaLabel}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {redeployResult && (
                <div className={`nd-card deploy-result ${redeployResult.ok ? "res-ok" : "res-err"}`}>
                  <strong>
                    {redeployResult.ok ? "Redeploy Succeeded" : `Redeploy Failed: ${redeployResult.error}`}
                  </strong>
                  {redeployResult.logs && (
                    <pre className="log-output">{stripAnsi(redeployResult.logs.join("\n"))}</pre>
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
                {stripAnsi(logContent)}
              </pre>
            </section>
          ) : (
            <section className="nd-card">
              <div className="panel-head-row">
                <div>
                  <h3 className="nd-section-heading">Project Settings</h3>
                  <p className="nd-sub">
                    Full project configuration for <span className="mono">{selectedProject}</span>{" "}
                    {isRoot
                      ? "(Root Token unlocked)."
                      : isScopedOwner
                      ? "(Scoped owner access based on token permissions)."
                      : "(Root Token or project-owner token required)."}
                  </p>
                </div>
              </div>

              {proj?.protected ? (
                <div className="nd-notice-warn">
                  Core Ratel Cell service settings are locked to protect server stability.
                </div>
              ) : isScopedReadOnly ? (
                <div className="nd-notice-warn">
                  <div>
                    <strong>Read-Only Access:</strong> Your token is restricted to{" "}
                    <code className="mono">{authSession?.bound_project || "no project yet"}</code> and cannot configure{" "}
                    <code className="mono">{selectedProject}</code>.
                  </div>
                  {authSession?.bound_project && (
                    <button
                      type="button"
                      className="btn btn-live btn-sm"
                      onClick={() => onSelectProject(authSession.bound_project!)}
                    >
                      Open {authSession.bound_project}
                    </button>
                  )}
                </div>
              ) : (
                <div className="vc-settings-wrap">
                  {!token && (
                    <div className="nd-notice-warn">
                      <span>Unlock your <strong>Root Token</strong> or owner token to save settings, edit .env secrets, or manage tunnels.</span>
                      <button type="button" className="btn btn-primary btn-sm" onClick={onOpenToken}>
                        Enter Token
                      </button>
                    </div>
                  )}
                  {isScopedOwner && !canEditConfig && (
                    <div className="nd-notice-warn">
                      <span>
                        <strong>Config Edit Disabled:</strong> Root Admin disabled <code>can_edit_config</code> for your token.
                      </span>
                    </div>
                  )}

                  <div className="vc-settings-tabs" role="tablist" aria-label="Settings sections">
                    {(
                      [
                        ["general", "General"],
                        ["build", "Build & Deployment"],
                        ["env", "Environment Variables"],
                        ["domains", "Domains & Tunnel"],
                        ["git", "Git"],
                        ["danger", "Danger Zone"],
                      ] as [SettingsSection, string][]
                    ).map(([secKey, secLabel]) => (
                      <button
                        key={secKey}
                        type="button"
                        role="tab"
                        aria-selected={settingsSection === secKey}
                        className={`vc-stab ${settingsSection === secKey ? "vc-stab-active" : ""} ${
                          secKey === "danger" ? "vc-stab-danger" : ""
                        }`}
                        onClick={() => setSettingsSection(secKey)}
                      >
                        {secLabel}
                      </button>
                    ))}
                  </div>

                  {settingsSection === "general" && (
                    <form className="deploy-form" onSubmit={(e) => void handleSaveConfig(e, "none")}>
                      <div className="form-row-2">
                        <div className="field-group">
                          <label htmlFor="cfg-name" className="field-label">
                            Project Slug
                          </label>
                          <input
                            id="cfg-name"
                            type="text"
                            className="input mono"
                            value={selectedProject}
                            disabled
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor="cfg-path" className="field-label">
                            Server Directory
                          </label>
                          <input
                            id="cfg-path"
                            type="text"
                            className="input mono"
                            value={`~/apps/${selectedProject}`}
                            disabled
                          />
                        </div>
                      </div>

                      <div className="field-group">
                        <label htmlFor="cfg-desc" className="field-label">
                          Description / Notes (optional)
                        </label>
                        <input
                          id="cfg-desc"
                          type="text"
                          className="input"
                          maxLength={240}
                          placeholder="Short description of this service..."
                          value={cfgDescription}
                          onChange={(e) => setCfgDescription(e.target.value)}
                        />
                      </div>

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

                      <div className="field-group">
                        <label htmlFor="cfg-stack" className="field-label">
                          Framework / Runtime Preset
                        </label>
                        <select
                          id="cfg-stack"
                          className="select"
                          value={cfgStack}
                          onChange={(e) => setCfgStack(e.target.value)}
                        >
                          <option value="auto">Auto-detect</option>
                          <option value="node-backend">Node.js Backend / Next.js SSR</option>
                          <option value="node-frontend">Static / Vite / React Frontend</option>
                          <option value="python">Python (Django / FastAPI / Flask)</option>
                          <option value="php">PHP / Laravel</option>
                          <option value="go">Go</option>
                          <option value="rust">Rust</option>
                        </select>
                      </div>

                      <div className="row-btns">
                        <button type="submit" className="btn btn-primary btn-sm" disabled={savingCfg || !canEditConfig}>
                          {savingCfg ? "Saving..." : "Save General"}
                        </button>
                      </div>
                    </form>
                  )}

                  {settingsSection === "build" && (
                    <form className="deploy-form" onSubmit={(e) => void handleSaveConfig(e, "none")}>
                      <p className="nd-sub">
                        All overrides are optional. Leave blank to let Ratel Cell auto-detect and build automatically.
                        Shell chaining operators (<code>;</code>, <code>&amp;&amp;</code>, <code>|</code>) are blocked for security.
                      </p>

                      <div className="form-row-2">
                        <div className="field-group">
                          <label htmlFor="cfg-subdir" className="field-label">
                            Root Directory
                          </label>
                          <input
                            id="cfg-subdir"
                            type="text"
                            className="input mono"
                            placeholder="Auto (e.g. backend or frontend)"
                            value={cfgSubdir}
                            onChange={(e) => setCfgSubdir(e.target.value)}
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor="cfg-outdir" className="field-label">
                            Output Directory (Frontend)
                          </label>
                          <input
                            id="cfg-outdir"
                            type="text"
                            className="input mono"
                            placeholder="Auto (dist / build / public)"
                            value={cfgOutputDir}
                            onChange={(e) => setCfgOutputDir(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="form-row-2">
                        <div className="field-group">
                          <label htmlFor="cfg-install-cmd" className="field-label">
                            Install Command Override
                          </label>
                          <input
                            id="cfg-install-cmd"
                            type="text"
                            className="input mono"
                            placeholder="Auto (e.g. npm ci)"
                            value={cfgInstallCmd}
                            onChange={(e) => setCfgInstallCmd(e.target.value)}
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor="cfg-build-cmd" className="field-label">
                            Build Command Override
                          </label>
                          <input
                            id="cfg-build-cmd"
                            type="text"
                            className="input mono"
                            placeholder="Auto (e.g. npm run build)"
                            value={cfgBuildCmd}
                            onChange={(e) => setCfgBuildCmd(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="form-row-3">
                        <div className="field-group">
                          <label htmlFor="cfg-start-cmd" className="field-label">
                            Start Command Override
                          </label>
                          <input
                            id="cfg-start-cmd"
                            type="text"
                            className="input mono"
                            placeholder="Auto (e.g. node server.js)"
                            value={cfgStartCmd}
                            onChange={(e) => setCfgStartCmd(e.target.value)}
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor="cfg-entry" className="field-label">
                            Entry File
                          </label>
                          <input
                            id="cfg-entry"
                            type="text"
                            className="input mono"
                            placeholder="Auto"
                            value={cfgEntry}
                            onChange={(e) => setCfgEntry(e.target.value)}
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor="cfg-health-path" className="field-label">
                            Health Check Path
                          </label>
                          <input
                            id="cfg-health-path"
                            type="text"
                            className="input mono"
                            placeholder="/"
                            value={cfgHealthPath}
                            onChange={(e) => setCfgHealthPath(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="row-btns">
                        <button type="submit" className="btn btn-primary btn-sm" disabled={savingCfg || !canEditConfig}>
                          {savingCfg ? "Saving..." : "Save Build Settings"}
                        </button>
                        {cfgRepoUrl && canRedeploy && (
                          <button
                            type="button"
                            className="btn btn-live btn-sm"
                            disabled={savingCfg || actionBusy || !canEditConfig}
                            onClick={() => void handleSaveConfig(undefined, "redeploy")}
                          >
                            Save &amp; Redeploy
                          </button>
                        )}
                      </div>
                    </form>
                  )}

                  {settingsSection === "env" && (
                    <form className="deploy-form" onSubmit={(e) => void handleSaveConfig(e, "none")}>
                      <p className="nd-sub">
                        Stored at <span className="mono">~/apps/{selectedProject}/.env</span> with <code>chmod 600</code>.
                        Restart or Redeploy to apply updated environment variables.
                      </p>

                      <EnvEditor
                        value={cfgEnvText}
                        onChange={setCfgEnvText}
                        disabled={detail?.env_text === null}
                      />

                      {detail?.env_text !== null && (
                        <div className="row-btns">
                          <button type="submit" className="btn btn-primary btn-sm" disabled={savingCfg || !canEditConfig}>
                            {savingCfg ? "Saving..." : "Save .env"}
                          </button>
                          {canControl && (
                            <button
                              type="button"
                              className="btn btn-live btn-sm"
                              disabled={savingCfg || actionBusy || !canEditConfig}
                              onClick={() => void handleSaveConfig(undefined, "restart")}
                            >
                              Save &amp; Restart
                            </button>
                          )}
                        </div>
                      )}
                    </form>
                  )}

                  {settingsSection === "domains" && (
                    <form className="deploy-form" onSubmit={(e) => void handleSaveConfig(e, "none")}>
                      <div className="form-row-2">
                        <div className="field-group">
                          <label htmlFor="cfg-port" className="field-label">
                            Local Port (blank = Auto)
                          </label>
                          <input
                            id="cfg-port"
                            type="number"
                            className="input mono"
                            min={1025}
                            max={65535}
                            value={cfgPort}
                            onChange={(e) => setCfgPort(e.target.value)}
                          />
                        </div>
                        <div className="field-group">
                          <span className="field-label">Current Public Tunnel</span>
                          <div className="row-btns">
                            <input
                              type="text"
                              className="input mono"
                              readOnly
                              value={proj?.public_url || "Not exposed yet"}
                            />
                            {proj?.public_url && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => void copyText("dom", proj.public_url!)}
                              >
                                {copiedKey === "dom" ? "Copied" : "Copy"}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <label className="vc-toggle-row">
                        <input
                          type="checkbox"
                          checked={cfgAutoExpose}
                          onChange={(e) => setCfgAutoExpose(e.target.checked)}
                        />
                        <span>
                          <strong>Auto-Expose Cloudflare Tunnel on Redeploy</strong>
                          <span className="nd-sub" style={{ display: "block" }}>
                            Turn off for private backend services that should stay localhost-only.
                          </span>
                        </span>
                      </label>

                      <div className="row-btns">
                        <button type="submit" className="btn btn-primary btn-sm" disabled={savingCfg || !canEditConfig}>
                          {savingCfg ? "Saving..." : "Save Networking"}
                        </button>
                        {detail?.expose_cmd && canExpose && (
                          <button
                            type="button"
                            className="btn btn-live btn-sm"
                            disabled={actionBusy || !canExpose}
                            onClick={() => void handleExposeTunnel()}
                          >
                            {actionBusy ? "Exposing..." : proj?.public_url ? "Refresh Public Tunnel" : "Expose Public URL"}
                          </button>
                        )}
                      </div>
                    </form>
                  )}

                  {settingsSection === "git" && (
                    <form className="deploy-form" onSubmit={(e) => void handleSaveConfig(e, "none")}>
                      <div className="form-row-2">
                        <div className="field-group">
                          <label htmlFor="cfg-repo" className="field-label">
                            GitHub Repository URL
                          </label>
                          <input
                            id="cfg-repo"
                            type="url"
                            className="input mono"
                            placeholder="https://github.com/username/repo.git"
                            value={cfgRepoUrl}
                            onChange={(e) => setCfgRepoUrl(e.target.value)}
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor="cfg-branch" className="field-label">
                            Production Branch
                          </label>
                          <input
                            id="cfg-branch"
                            type="text"
                            className="input mono"
                            placeholder="main"
                            value={cfgBranch}
                            onChange={(e) => setCfgBranch(e.target.value)}
                          />
                        </div>
                      </div>

                      {(proj?.commit_hash || proj?.commit_message) && (
                        <div className="state-box mono">
                          Latest deployed commit: <strong>{proj.commit_hash || "-"}</strong> {proj.commit_message || ""}
                        </div>
                      )}

                      <div className="row-btns">
                        <button type="submit" className="btn btn-primary btn-sm" disabled={savingCfg || !canEditConfig}>
                          {savingCfg ? "Saving..." : "Save Git Config"}
                        </button>
                        {cfgRepoUrl && canRedeploy && (
                          <button
                            type="button"
                            className="btn btn-live btn-sm"
                            disabled={savingCfg || actionBusy || !canEditConfig}
                            onClick={() => void handleSaveConfig(undefined, "redeploy")}
                          >
                            Save &amp; Redeploy
                          </button>
                        )}
                      </div>
                    </form>
                  )}

                  {settingsSection === "danger" && (
                    <div className="vc-danger-stack">
                      <div className="vc-danger-box">
                        <div>
                          <strong>Service Process Control</strong>
                          <p className="nd-sub">
                            Immediately stop or restart the PM2 process for <span className="mono">{selectedProject}</span>.
                          </p>
                        </div>
                        <div className="row-btns">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={actionBusy || !canControl}
                            onClick={() => void handlePm2Action("restart")}
                          >
                            Restart Service
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={actionBusy || !canControl}
                            onClick={() => void handlePm2Action(proj?.pm2_status === "online" ? "stop" : "start")}
                          >
                            {proj?.pm2_status === "online" ? "Stop Service" : "Start Service"}
                          </button>
                        </div>
                      </div>

                      <div className="vc-danger-box vc-danger-box-red">
                        <div className="deploy-form">
                          <div>
                            <strong>Delete Project</strong>
                            <p className="nd-sub">
                              Permanently removes <span className="mono">~/apps/{selectedProject}</span>, stops PM2,
                              and closes its Cloudflare Tunnel.
                              {isScopedOwner &&
                                " Deleting your project will also free your token so you can deploy a new project."}
                              {" "}Type <code className="mono">{selectedProject}</code> below to confirm.
                            </p>
                          </div>
                          {!canDelete && isScopedOwner && (
                            <div className="nd-notice-warn">
                              Delete permission (<code>can_delete_project</code>) is disabled for this token.
                            </div>
                          )}
                          <div className="form-row-2">
                            <input
                              id="cfg-delete-confirm"
                              type="text"
                              className="input mono"
                              disabled={!canDelete}
                              placeholder={`Type ${selectedProject} to confirm`}
                              value={deleteConfirm}
                              onChange={(e) => setDeleteConfirm(e.target.value)}
                            />
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={actionBusy || !canDelete || deleteConfirm.trim() !== selectedProject}
                              onClick={() => void handleDeleteProject()}
                            >
                              Delete Project Permanently
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
