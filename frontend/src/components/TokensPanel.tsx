import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AuthSession, TokenPermissions, TokenRecord, TokensListResponse } from "../types";
import { EyeIcon, SecretInput } from "./SecretInput";

interface TokensPanelProps {
  token: string;
  authSession: AuthSession | null;
  onOpenToken: () => void;
  onInspectProject: (name: string) => void;
}

const DEFAULT_PERMS: TokenPermissions = {
  can_deploy: true,
  can_redeploy: true,
  can_edit_config: true,
  can_control_service: true,
  can_expose_tunnel: true,
  can_delete_project: true,
};

const PERMISSION_META: { key: keyof TokenPermissions; short: string; label: string }[] = [
  { key: "can_deploy", short: "Deploy (1 slot)", label: "Deploy 1 new project" },
  { key: "can_redeploy", short: "Redeploy", label: "Redeploy own project" },
  { key: "can_edit_config", short: "Config & .env", label: "Edit settings & .env of own project" },
  { key: "can_control_service", short: "Start/Restart", label: "Start/Stop/Restart own project" },
  { key: "can_expose_tunnel", short: "Tunnel", label: "Expose/refresh tunnel of own project" },
  { key: "can_delete_project", short: "Delete", label: "Delete own project (frees deploy slot)" },
];

function statusBadge(status: TokenRecord["status"]): { cls: string; text: string } {
  if (status === "available") return { cls: "status-ok", text: "Available" };
  if (status === "bound") return { cls: "status-warn", text: "Bound" };
  if (status === "restricted") return { cls: "status-warn", text: "Restricted" };
  return { cls: "status-err", text: "Revoked" };
}

function formatDate(iso?: string | null): string {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function TokensPanel({
  token,
  authSession,
  onOpenToken,
  onInspectProject,
}: TokensPanelProps) {
  const isRoot = authSession?.role === "root";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [data, setData] = useState<TokensListResponse | null>(null);

  // Create form state
  const [newLabel, setNewLabel] = useState("");
  const [newToken, setNewToken] = useState("");
  const [newPerms, setNewPerms] = useState<TokenPermissions>({ ...DEFAULT_PERMS });
  const [creating, setCreating] = useState(false);
  const [lastCreated, setLastCreated] = useState<TokenRecord | null>(null);

  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    if (!token || !isRoot) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/tokens", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = (await res.json()) as TokensListResponse;
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tokens");
    } finally {
      setLoading(false);
    }
  }, [token, isRoot]);

  useEffect(() => {
    if (isRoot) {
      void loadTokens();
    } else {
      setData(null);
    }
  }, [isRoot, loadTokens]);

  const copyValue = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!isRoot || !token) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/tokens", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          label: newLabel.trim(),
          token: newToken.trim(),
          autoGenerate: !newToken.trim(),
          permissions: newPerms,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; entry?: TokenRecord; error?: string };
      if (!res.ok || !json.ok || !json.entry) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setLastCreated(json.entry);
      setNewLabel("");
      setNewToken("");
      setNewPerms({ ...DEFAULT_PERMS });
      setNotice(`Token '${json.entry.label || json.entry.id}' created.`);
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create token");
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateToken = async (
    id: string,
    payload: { permissions?: Partial<TokenPermissions>; revoked?: boolean; unbind?: boolean }
  ) => {
    if (!isRoot || !token) return;
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/tokens/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update token");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteToken = async (id: string) => {
    if (!isRoot || !token) return;
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/tokens/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setNotice(`Token ${id} deleted.`);
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete token");
    } finally {
      setBusyId(null);
    }
  };

  if (!isRoot) {
    return (
      <section aria-labelledby="tokens-locked-heading" className="nd-card">
        <div className="panel-head-row">
          <div>
            <h2 id="tokens-locked-heading" className="nd-section-heading">
              Token Manager (Root Admin Only)
            </h2>
            <p className="nd-sub">
              Create deploy tokens, inspect token bindings, and configure per-token permissions.
            </p>
          </div>
          <button type="button" className="btn btn-live btn-sm" onClick={onOpenToken}>
            Unlock Root Token
          </button>
        </div>
        <div className="nd-notice-warn">
          {authSession?.role === "deploy" ? (
            <span>
              You are signed in with a scoped user token
              {authSession.bound_project ? (
                <>
                  {" "}
                  bound to <strong className="mono">{authSession.bound_project}</strong>.
                </>
              ) : (
                " (unbound, ready for 1 deploy)."
              )}{" "}
              Only the <strong>Root Token</strong> can view or manage server tokens and permissions.
            </span>
          ) : (
            <span>
              Authenticate with your <strong>Root Token</strong> (from{" "}
              <code>termux server token</code>) to manage access tokens and permissions.
            </span>
          )}
        </div>
      </section>
    );
  }

  const tokens = data?.tokens || [];
  const availableCount = tokens.filter((t) => t.status === "available").length;
  const boundCount = tokens.filter((t) => t.status === "bound").length;
  const revokedCount = tokens.filter((t) => t.status === "revoked").length;

  return (
    <div className="vc-stack">
      <section aria-labelledby="tokens-head" className="nd-card">
        <div className="panel-head-row">
          <div>
            <h2 id="tokens-head" className="nd-section-heading">
              Token Manager &amp; Permissions
            </h2>
            <p className="nd-sub">
              Scoped tokens can deploy 1 project, then remain locked to managing only that project until it is deleted.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={() => void loadTokens()}
          >
            {loading ? "Refreshing..." : "Refresh List"}
          </button>
        </div>

        <div className="tok-summary-grid">
          <div className="tok-stat-box">
            <span className="vc-meta-k">Root Master Token</span>
            <strong className="mono">{data?.root.masked || "Configured"}</strong>
            <span className="status-badge status-ok" style={{ width: "fit-content" }}>
              <span className="status-dot" aria-hidden="true" />
              Full Root Access
            </span>
          </div>
          <div className="tok-stat-box">
            <span className="vc-meta-k">Available (Deploy Ready)</span>
            <strong className="mono tok-stat-num">{availableCount}</strong>
            <span className="nd-sub">Can deploy 1 new project</span>
          </div>
          <div className="tok-stat-box">
            <span className="vc-meta-k">Bound to Project</span>
            <strong className="mono tok-stat-num">{boundCount}</strong>
            <span className="nd-sub">Scoped manage-only</span>
          </div>
          <div className="tok-stat-box">
            <span className="vc-meta-k">Revoked</span>
            <strong className="mono tok-stat-num">{revokedCount}</strong>
            <span className="nd-sub">Blocked from all actions</span>
          </div>
        </div>
      </section>

      {error && <div className="alert-error">{error}</div>}
      {notice && <div className="nd-card state-box">{notice}</div>}

      <div className="deploy-grid">
        <section aria-labelledby="tok-create-head" className="nd-card">
          <h3 id="tok-create-head" className="nd-section-heading">
            Create New Scoped Token
          </h3>
          <p className="nd-sub">
            Leave token value blank to auto-generate a secure random token, or enter a custom secret (min 6 chars).
          </p>

          <form className="deploy-form" onSubmit={(e) => void handleCreate(e)}>
            <div className="form-row-2">
              <div className="field-group">
                <label htmlFor="tok-label" className="field-label">
                  Label / Owner (optional)
                </label>
                <input
                  id="tok-label"
                  type="text"
                  className="input"
                  maxLength={48}
                  placeholder="e.g. Client Frontend / Team B"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="tok-value" className="field-label">
                  Custom Token (blank = auto-generate)
                </label>
                <SecretInput
                  id="tok-value"
                  className="input mono"
                  defaultVisible
                  toggleLabel="custom token"
                  placeholder="Auto-generate ratel_usr_..."
                  value={newToken}
                  onChange={(e) => setNewToken(e.target.value)}
                />
              </div>
            </div>

            <div className="field-group">
              <span className="field-label">Permission Settings (Scoped to Deployed Project)</span>
              <div className="tok-perm-grid">
                {PERMISSION_META.map((p) => (
                  <label key={p.key} className="vc-toggle-row">
                    <input
                      type="checkbox"
                      checked={newPerms[p.key]}
                      onChange={(e) =>
                        setNewPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))
                      }
                    />
                    <span>
                      <strong>{p.short}</strong>
                      <span className="nd-sub" style={{ display: "block" }}>
                        {p.label}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="row-btns">
              <button type="submit" className="btn btn-live btn-sm" disabled={creating}>
                {creating ? "Creating..." : "+ Create Token"}
              </button>
            </div>
          </form>

          {lastCreated && (
            <div className="tok-created-box">
              <div className="panel-head-row">
                <strong>New Token Ready</strong>
                <button
                  type="button"
                  className="btn btn-live btn-sm"
                  onClick={() => void copyValue("new", lastCreated.token)}
                >
                  {copiedId === "new" ? "Copied!" : "Copy Token"}
                </button>
              </div>
              <code className="mono tok-secret-line">{lastCreated.token}</code>
            </div>
          )}
        </section>

        <section aria-labelledby="tok-list-head" className="nd-card">
          <div className="panel-head-row">
            <div>
              <h3 id="tok-list-head" className="nd-section-heading">
                Issued Tokens ({tokens.length})
              </h3>
              <p className="nd-sub">Click any permission chip to toggle live.</p>
            </div>
          </div>

          {tokens.length === 0 ? (
            <div className="state-box">
              No scoped tokens created yet. Create one on the left or via{" "}
              <code>termux server create token</code>.
            </div>
          ) : (
            <div className="tok-list">
              {tokens.map((item) => {
                const badge = statusBadge(item.status);
                const isShown = Boolean(revealed[item.id]);
                const isBusy = busyId === item.id;

                return (
                  <div key={item.id} className="tok-card">
                    <div className="tok-card-head">
                      <div className="tok-card-title">
                        <strong>{item.label || `Token #${item.id.slice(0, 6)}`}</strong>
                        <span className={`status-badge ${badge.cls}`}>
                          <span className="status-dot" aria-hidden="true" />
                          {badge.text}
                        </span>
                        {item.bound_project && (
                          <button
                            type="button"
                            className="pill-mini pill-core mono link-btn"
                            onClick={() => onInspectProject(item.bound_project!)}
                          >
                            Project: {item.bound_project}
                          </button>
                        )}
                      </div>

                      <div className="row-btns">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isBusy}
                          onClick={() =>
                            void handleUpdateToken(item.id, { revoked: !item.revoked })
                          }
                        >
                          {item.revoked ? "Re-enable" : "Revoke"}
                        </button>
                        {item.bound_project && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleUpdateToken(item.id, { unbind: true })}
                          >
                            Unbind
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleDeleteToken(item.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    <div className="tok-secret-row">
                      <code className="mono tok-secret-val">
                        {isShown
                          ? item.token
                          : `${item.token.slice(0, 4)}••••••••${item.token.slice(-3)}`}
                      </code>
                      <div className="row-btns">
                        <button
                          type="button"
                          className="vc-icon-btn btn-with-icon"
                          aria-label={isShown ? "Hide token" : "Show token"}
                          aria-pressed={isShown}
                          onClick={() =>
                            setRevealed((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                          }
                        >
                          <EyeIcon visible={isShown} />
                          <span>{isShown ? "Hide" : "Show"}</span>
                        </button>
                        <button
                          type="button"
                          className="vc-icon-btn"
                          onClick={() => void copyValue(item.id, item.token)}
                        >
                          {copiedId === item.id ? "Copied" : "Copy"}
                        </button>
                      </div>
                    </div>

                    <div className="tok-perms-chips" aria-label="Token permissions">
                      {PERMISSION_META.map((p) => {
                        const enabled = Boolean(item.permissions[p.key]);
                        return (
                          <button
                            key={p.key}
                            type="button"
                            disabled={isBusy}
                            className={`tok-perm-chip ${enabled ? "perm-on" : "perm-off"}`}
                            title={`${p.label} — click to toggle`}
                            onClick={() =>
                              void handleUpdateToken(item.id, {
                                permissions: { [p.key]: !enabled },
                              })
                            }
                          >
                            {enabled ? "✓ " : "✕ "}
                            {p.short}
                          </button>
                        );
                      })}
                    </div>

                    <div className="tok-meta-foot mono">
                      <span>Created: {formatDate(item.created_at)}</span>
                      {item.used_at && <span>Bound: {formatDate(item.used_at)}</span>}
                      {item.released_at && <span>Released: {formatDate(item.released_at)}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
