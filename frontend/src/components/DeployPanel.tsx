import { useState, type ChangeEvent, type FormEvent } from "react";
import type { AuthSession, DeployedApp, DeployResponse } from "../types";
import { SecretInput } from "./SecretInput";

interface DeployPanelProps {
  apps: DeployedApp[];
  token: string;
  authSession: AuthSession | null;
  deployEnabled: boolean;
  onOpenToken: () => void;
  onAuthRefresh: () => void;
  onOpenProject: (projectName: string) => void;
  onRefresh: () => void;
  onInspectLogs: (serviceName: string) => void;
}

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist-ssr", ".cache", "auth_info", ".venv", "target"]);

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function DeployPanel({
  apps,
  token,
  authSession,
  deployEnabled,
  onOpenToken,
  onAuthRefresh,
  onOpenProject,
  onRefresh,
  onInspectLogs,
}: DeployPanelProps) {
  const isRoot = authSession?.role === "root";
  const boundProject = authSession?.role === "deploy" ? authSession.bound_project : null;
  const deployBlockedByScope = Boolean(
    authSession?.role === "deploy" && (boundProject || !authSession.can_deploy_now)
  );
  const [name, setName] = useState("");
  const [source, setSource] = useState<"github" | "upload">("github");
  const [repoUrl, setRepoUrl] = useState("");

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [target, setTarget] = useState<"auto" | "backend" | "frontend">("auto");
  const [stack, setStack] = useState("auto");
  const [port, setPort] = useState("");
  const [branch, setBranch] = useState("");
  const [subdir, setSubdir] = useState("");
  const [gitToken, setGitToken] = useState("");
  const [entry, setEntry] = useState("");
  const [envText, setEnvText] = useState("");

  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [folderFiles, setFolderFiles] = useState<File[]>([]);

  const [busy, setBusy] = useState(false);
  const [deletingName, setDeletingName] = useState<string | null>(null);
  const [result, setResult] = useState<DeployResponse | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleArchiveChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setArchiveFile(file);
    if (file) setFolderFiles([]);
  };

  const handleFolderChange = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []).filter((f) => {
      const rel = f.webkitRelativePath || f.name;
      const segments = rel.split("/");
      return !segments.some((seg) => SKIP_DIRS.has(seg)) && f.name !== ".env";
    });
    setFolderFiles(list);
    if (list.length > 0) setArchiveFile(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) {
      onOpenToken();
      return;
    }

    setBusy(true);
    setResult(null);

    try {
      const payload: Record<string, unknown> = {
        name: name.trim().toLowerCase(),
        target,
        stack,
        port: port.trim() ? parseInt(port.trim(), 10) : "auto",
        source,
        subdir: subdir.trim(),
        entry: entry.trim(),
        envText,
      };

      if (source === "github") {
        payload.repoUrl = repoUrl.trim();
        payload.branch = branch.trim();
        if (gitToken.trim()) payload.gitToken = gitToken.trim();
      } else if (archiveFile) {
        const buf = await archiveFile.arrayBuffer();
        payload.archiveName = archiveFile.name;
        payload.archiveBase64 = arrayBufferToBase64(buf);
      } else if (folderFiles.length > 0) {
        const serialized = [];
        for (const f of folderFiles) {
          const rawPath = f.webkitRelativePath || f.name;
          const parts = rawPath.split("/");
          const relPath = parts.length > 1 ? parts.slice(1).join("/") : rawPath;
          const buf = await f.arrayBuffer();
          serialized.push({
            path: relPath,
            contentBase64: arrayBufferToBase64(buf),
          });
        }
        payload.files = serialized;
      } else {
        setResult({ ok: false, error: "Select a .zip/.tar.gz archive or a local folder first." });
        setBusy(false);
        return;
      }

      const res = await fetch("/api/deploy", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as DeployResponse;
      setResult(data);
      if (data.ok) {
        onAuthRefresh();
        onRefresh();
      }
    } catch (err) {
      setResult({
        ok: false,
        error: err instanceof Error ? err.message : "Network error during deploy",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteApp = async (appName: string) => {
    if (!token) {
      onOpenToken();
      return;
    }
    if (!window.confirm(`Stop PM2 and delete ~/apps/${appName} on Ratel Cell?`)) return;
    setDeletingName(appName);
    try {
      const res = await fetch(`/api/deploy/apps/${encodeURIComponent(appName)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setResult({ ok: false, error: data.error || `HTTP ${res.status}` });
      } else {
        setResult({ ok: true, logs: [`Deleted app '${appName}' from Ratel Cell.`] });
        onAuthRefresh();
        onRefresh();
      }
    } catch (err) {
      setResult({
        ok: false,
        error: err instanceof Error ? err.message : "Delete failed",
      });
    } finally {
      setDeletingName(null);
    }
  };

  const copyExposeCmd = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="deploy-grid">
      <section aria-labelledby="deploy-form-title" className="nd-card deploy-form-card">
        <div className="panel-head-row">
          <div>
            <h2 id="deploy-form-title" className="nd-section-heading">
              Quick Deploy to Ratel Cell
            </h2>
            <p className="nd-sub">
              Auto-detects Node.js, Static/Vite, Python, Go, Rust, or PHP, assigns a free port, and installs missing runtimes on demand.
            </p>
          </div>
        </div>

        {(!deployEnabled || !token) && (
          <div className="nd-notice-warn">
            <div>
              <strong>Monitor Token required:</strong>{" "}
              {!deployEnabled
                ? "MONITOR_TOKEN is not set on Ratel Cell."
                : "Enter your Root Token or a Scoped Deploy Token to deploy."}
            </div>
            {deployEnabled && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenToken}>
                Enter Token
              </button>
            )}
          </div>
        )}

        {token && deployBlockedByScope && (
          <div className="nd-notice-warn">
            <div>
              {boundProject ? (
                <>
                  <strong>Deploy Authority Locked:</strong> This token is already bound to{" "}
                  <code className="mono">{boundProject}</code>. Delete{" "}
                  <code className="mono">{boundProject}</code> first to free this token, or switch to a new token issued by the Root Admin.
                </>
              ) : (
                <>
                  <strong>Deploy Permission Disabled:</strong> Root Admin has disabled new deploys for this token.
                </>
              )}
            </div>
            <div className="row-btns">
              {boundProject && (
                <button
                  type="button"
                  className="btn btn-live btn-sm"
                  onClick={() => onOpenProject(boundProject)}
                >
                  Manage {boundProject}
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenToken}>
                Switch Token
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="deploy-form">
          <div className="form-row-2">
            <div className="field-group">
              <label htmlFor="deploy-name" className="field-label">
                Project Name
              </label>
              <input
                id="deploy-name"
                type="text"
                className="input"
                placeholder="mezuu-app"
                required
                pattern="[a-z0-9][a-z0-9-]{1,31}"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field-group">
              <span className="field-label">Source</span>
              <div className="seg-group" role="group" aria-label="Deploy source">
                <button
                  type="button"
                  className={`seg-btn ${source === "github" ? "seg-active" : ""}`}
                  aria-pressed={source === "github"}
                  onClick={() => setSource("github")}
                >
                  GitHub Repo URL
                </button>
                <button
                  type="button"
                  className={`seg-btn ${source === "upload" ? "seg-active" : ""}`}
                  aria-pressed={source === "upload"}
                  onClick={() => setSource("upload")}
                >
                  Upload Folder / .zip
                </button>
              </div>
            </div>
          </div>

          {source === "github" ? (
            <div className="field-group">
              <label htmlFor="deploy-repo" className="field-label">
                GitHub Repository URL
              </label>
              <input
                id="deploy-repo"
                type="url"
                className="input"
                placeholder="https://github.com/username/project.git"
                required
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
              />
            </div>
          ) : (
            <div className="upload-box">
              <div className="form-row-2">
                <div className="field-group">
                  <label htmlFor="deploy-folder-input" className="field-label">
                    Pick Local Folder (auto-skips node_modules, .venv, .git)
                  </label>
                  <input
                    id="deploy-folder-input"
                    type="file"
                    className="input file-input"
                    webkitdirectory=""
                    multiple
                    onChange={handleFolderChange}
                  />
                  {folderFiles.length > 0 && (
                    <p className="nd-sub">{folderFiles.length} files queued from folder.</p>
                  )}
                </div>

                <div className="field-group">
                  <label htmlFor="deploy-archive-input" className="field-label">
                    Or Upload .zip / .tar.gz Archive (max 25 MB)
                  </label>
                  <input
                    id="deploy-archive-input"
                    type="file"
                    className="input file-input"
                    accept=".zip,.tar.gz,.tgz"
                    onChange={handleArchiveChange}
                  />
                  {archiveFile && (
                    <p className="nd-sub">
                      Selected: {archiveFile.name} ({Math.round(archiveFile.size / 1024)} KB)
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          <div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((s) => !s)}
            >
              {showAdvanced ? "Hide Advanced Options" : "Advanced Options (BE/FE, Stack, Port, .env - Optional)"}
            </button>
          </div>

          {showAdvanced && (
            <div className="upload-box">
              <p className="nd-sub">
                All fields in Advanced Options are optional. Leave them blank or on Auto to let the server detect automatically.
              </p>

              <div className="field-group">
                <span className="field-label">Deploy Target (Optional: auto-detects backend/ or frontend/ folder in monorepos)</span>
                <div className="seg-group seg-group-3" role="group" aria-label="Deploy target layer">
                  <button
                    type="button"
                    className={`seg-btn ${target === "auto" ? "seg-active" : ""}`}
                    aria-pressed={target === "auto"}
                    onClick={() => setTarget("auto")}
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${target === "backend" ? "seg-active" : ""}`}
                    aria-pressed={target === "backend"}
                    onClick={() => setTarget("backend")}
                  >
                    Backend (BE)
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${target === "frontend" ? "seg-active" : ""}`}
                    aria-pressed={target === "frontend"}
                    onClick={() => setTarget("frontend")}
                  >
                    Frontend (FE)
                  </button>
                </div>
              </div>

              <div className="form-row-3">
                <div className="field-group">
                  <label htmlFor="deploy-stack" className="field-label">
                    Runtime Stack
                  </label>
                  <select
                    id="deploy-stack"
                    className="select"
                    value={stack}
                    onChange={(e) => setStack(e.target.value)}
                  >
                    <option value="auto">Auto-detect (Recommended)</option>
                    <option value="node-backend">Node.js Backend</option>
                    <option value="node-frontend">Static / Vite Frontend</option>
                    <option value="python">Python (Flask / FastAPI)</option>
                    <option value="go">Go</option>
                    <option value="rust">Rust</option>
                    <option value="php">PHP</option>
                  </select>
                </div>

                <div className="field-group">
                  <label htmlFor="deploy-port" className="field-label">
                    Port (blank = Auto 4100+)
                  </label>
                  <input
                    id="deploy-port"
                    type="number"
                    className="input"
                    min={1025}
                    max={65535}
                    placeholder="Auto"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="deploy-subdir" className="field-label">
                    Subdirectory (optional)
                  </label>
                  <input
                    id="deploy-subdir"
                    type="text"
                    className="input"
                    placeholder="backend"
                    value={subdir}
                    onChange={(e) => setSubdir(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-row-3">
                {source === "github" && (
                  <>
                    <div className="field-group">
                      <label htmlFor="deploy-branch" className="field-label">
                        Branch (optional)
                      </label>
                      <input
                        id="deploy-branch"
                        type="text"
                        className="input"
                        placeholder="main"
                        value={branch}
                        onChange={(e) => setBranch(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="deploy-pat" className="field-label">
                        GitHub PAT (private repo)
                      </label>
                      <SecretInput
                        id="deploy-pat"
                        className="input"
                        toggleLabel="GitHub PAT"
                        placeholder="ghp_..."
                        autoComplete="off"
                        value={gitToken}
                        onChange={(e) => setGitToken(e.target.value)}
                      />
                    </div>
                  </>
                )}

                <div className="field-group">
                  <label htmlFor="deploy-entry" className="field-label">
                    Entry File (optional)
                  </label>
                  <input
                    id="deploy-entry"
                    type="text"
                    className="input"
                    placeholder="server.js / main.py"
                    value={entry}
                    onChange={(e) => setEntry(e.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label htmlFor="deploy-env" className="field-label">
                  .env Overrides (optional, KEY=VALUE per line)
                </label>
                <textarea
                  id="deploy-env"
                  className="textarea"
                  rows={3}
                  placeholder={"NODE_ENV=production\nAPI_KEY=..."}
                  value={envText}
                  onChange={(e) => setEnvText(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="deploy-actions">
            <button
              type="submit"
              className="btn btn-live"
              disabled={busy || !deployEnabled || !token || deployBlockedByScope}
            >
              {busy ? "Deploying & Detecting Stack..." : "Deploy Project"}
            </button>
          </div>
        </form>

        {result && (
          <div className={`deploy-result ${result.ok ? "res-ok" : "res-err"}`}>
            <div className="deploy-result-head">
              <strong>{result.ok ? "Deploy Succeeded" : `Deploy Failed: ${result.error}`}</strong>
              {result.health_check ? (
                <span className={`pill-mini ${result.health_check.ok ? "pill-ok" : "pill-core"} mono`}>
                  {result.health_check.reachable
                    ? `HTTP ${result.health_check.http_status} · ${result.health_check.latency_ms}ms`
                    : "Unreachable"}
                </span>
              ) : (
                result.local_url && <span className="mono">{result.local_url}</span>
              )}
            </div>
            {result.health_check && result.health_check.warnings.length > 0 && (
              <div className="nd-notice-warn" style={{ marginBottom: 0 }}>
                <div>
                  <strong>Diagnostics:</strong> {result.health_check.warnings.join(" | ")}
                </div>
              </div>
            )}
            {result.public_url ? (
              <div className="expose-row">
                <span className="mono">{result.public_url}</span>
                <div className="row-btns">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void copyExposeCmd(result.public_url!)}
                  >
                    {copiedCmd ? "Copied" : "Copy URL"}
                  </button>
                  <a
                    href={result.public_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-live btn-sm"
                  >
                    Visit Live Site
                  </a>
                </div>
              </div>
            ) : (
              result.expose_cmd && (
                <div className="expose-row">
                  <span className="mono">Expose publicly: {result.expose_cmd}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void copyExposeCmd(result.expose_cmd!)}
                  >
                    {copiedCmd ? "Copied" : "Copy Command"}
                  </button>
                </div>
              )
            )}
            {result.logs && result.logs.length > 0 && (
              <pre className="log-output">{result.logs.join("\n")}</pre>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="apps-list-title" className="nd-card">
        <div className="panel-head-row">
          <div>
            <h2 id="apps-list-title" className="nd-section-heading">
              Installed Apps (~/apps)
            </h2>
            <p className="nd-sub">{apps.length} directories registered on Ratel Cell</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh}>
            Refresh List
          </button>
        </div>

        {apps.length === 0 ? (
          <div className="state-box">No directories found in ~/apps.</div>
        ) : (
          <div className="apps-list">
            {apps.map((app) => (
              <div key={app.name} className="app-row">
                <div className="app-row-main">
                  <div className="app-row-title">
                    <strong className="mono">{app.name}</strong>
                    <span className={`pill-mini ${app.protected ? "pill-core" : "pill-user"}`}>
                      {app.protected ? "Core Protected" : app.mode}
                    </span>
                    <span
                      className={`pill-mini ${app.pm2_status === "online" ? "pill-ok" : "pill-muted"}`}
                    >
                      {app.pm2_status}
                    </span>
                  </div>
                  <div className="app-row-meta mono">
                    {app.port ? `Port :${app.port}` : "No HTTP port"} | Mem {app.mem_mb} MB | Source: {app.source}
                  </div>
                </div>
                <div className="app-row-actions">
                  {app.name !== "tunnel-manager" && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onInspectLogs(app.name)}
                    >
                      Logs
                    </button>
                  )}
                  {!app.protected &&
                    (isRoot ||
                      (boundProject === app.name && authSession?.permissions?.can_delete_project)) && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={!token || deletingName === app.name}
                      onClick={() => void handleDeleteApp(app.name)}
                    >
                      {deletingName === app.name ? "Removing..." : "Delete"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
