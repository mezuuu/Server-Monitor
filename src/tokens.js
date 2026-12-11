const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_TOKEN_FILE =
  process.env.DEPLOY_TOKENS_FILE || path.join(__dirname, "..", ".deploy-tokens.json");

const ROOT_ONLY_PROJECTS = new Set(["wa-bot", "server-monitor", "tunnel-manager"]);

const DEFAULT_PERMISSIONS = {
  can_deploy: true,
  can_redeploy: true,
  can_edit_config: true,
  can_control_service: true,
  can_expose_tunnel: true,
  can_delete_project: true,
};

const ACTION_PERMISSION_MAP = {
  view_env: "can_edit_config",
  edit_config: "can_edit_config",
  redeploy: "can_redeploy",
  control_service: "can_control_service",
  expose_tunnel: "can_expose_tunnel",
  delete_project: "can_delete_project",
};

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getTokenFilePath(customPath) {
  return customPath || process.env.DEPLOY_TOKENS_FILE || DEFAULT_TOKEN_FILE;
}

function normalizePermissions(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    can_deploy: src.can_deploy !== undefined ? Boolean(src.can_deploy) : DEFAULT_PERMISSIONS.can_deploy,
    can_redeploy: src.can_redeploy !== undefined ? Boolean(src.can_redeploy) : DEFAULT_PERMISSIONS.can_redeploy,
    can_edit_config: src.can_edit_config !== undefined ? Boolean(src.can_edit_config) : DEFAULT_PERMISSIONS.can_edit_config,
    can_control_service:
      src.can_control_service !== undefined ? Boolean(src.can_control_service) : DEFAULT_PERMISSIONS.can_control_service,
    can_expose_tunnel:
      src.can_expose_tunnel !== undefined ? Boolean(src.can_expose_tunnel) : DEFAULT_PERMISSIONS.can_expose_tunnel,
    can_delete_project:
      src.can_delete_project !== undefined ? Boolean(src.can_delete_project) : DEFAULT_PERMISSIONS.can_delete_project,
  };
}

function computeTokenStatus(entry) {
  if (entry.revoked) return "revoked";
  if (entry.bound_project) return "bound";
  if (!entry.permissions?.can_deploy) return "restricted";
  return "available";
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object" || !raw.token) return null;
  const bound =
    raw.bound_project !== undefined
      ? raw.bound_project || null
      : raw.used && raw.used_for
      ? String(raw.used_for)
      : null;
  const permissions = normalizePermissions(raw.permissions);
  const revoked = Boolean(raw.revoked);
  const entry = {
    id: String(raw.id || crypto.randomBytes(6).toString("hex")),
    label: String(raw.label || "").trim().slice(0, 48),
    token: String(raw.token),
    created_at: raw.created_at || new Date().toISOString(),
    revoked,
    used: Boolean(bound || raw.used),
    used_at: raw.used_at || null,
    used_for: bound || raw.used_for || null,
    bound_project: bound,
    released_at: raw.released_at || null,
    permissions,
  };
  entry.status = computeTokenStatus(entry);
  return entry;
}

function readTokenStore(customPath) {
  const filePath = getTokenFilePath(customPath);
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.tokens) ? parsed.tokens : [];
    return list.map(normalizeEntry).filter(Boolean);
  } catch {
    return [];
  }
}

function writeTokenStore(tokens, customPath) {
  const filePath = getTokenFilePath(customPath);
  const clean = tokens.map((t) => {
    const n = normalizeEntry(t);
    if (!n) return null;
    const { status: _s, ...persisted } = n;
    return persisted;
  }).filter(Boolean);
  fs.writeFileSync(filePath, JSON.stringify(clean, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

function extractProvidedToken(req) {
  const auth = req.headers["authorization"] || "";
  const headerToken = req.headers["x-monitor-token"] || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  return String(headerToken).trim();
}

function verifyTokenRole(req, opts = {}) {
  const rootToken = (process.env.MONITOR_TOKEN || "").trim();
  const tokenFile = getTokenFilePath(opts.tokenFile);
  const store = readTokenStore(tokenFile);
  const hasAnyActiveToken = store.some((t) => t && !t.revoked && t.token);

  if (!rootToken && !hasAnyActiveToken) {
    return {
      ok: false,
      status: 403,
      error: "Control disabled: MONITOR_TOKEN not configured on host",
    };
  }

  const provided = extractProvidedToken(req);
  if (!provided) {
    return { ok: false, status: 401, error: "Authentication token required" };
  }

  if (rootToken && safeEqual(rootToken, provided)) {
    return {
      ok: true,
      role: "root",
      tokenId: "root",
      label: "Root Master Token",
      status: "active",
      bound_project: null,
      permissions: { ...DEFAULT_PERMISSIONS },
      can_deploy_now: true,
    };
  }

  const match = store.find((t) => t && t.token && safeEqual(t.token, provided));
  if (!match) {
    return {
      ok: false,
      status: 403,
      error: "Invalid token. Use your Root token or a valid token issued by the Root admin.",
    };
  }

  if (match.revoked) {
    return {
      ok: false,
      status: 403,
      error: "This token has been revoked by the Root admin.",
    };
  }

  if (!opts.allowDeployToken) {
    return {
      ok: false,
      status: 403,
      error: "Root token required for this action.",
    };
  }

  const action = opts.action || null;
  const targetApp = opts.targetApp ? String(opts.targetApp).trim().toLowerCase() : null;

  if (action === "deploy") {
    if (match.bound_project) {
      return {
        ok: false,
        status: 403,
        error: `Token is already bound to project '${match.bound_project}'. Delete '${match.bound_project}' first to free this token, or request a new token from the Root admin to deploy another project.`,
      };
    }
    if (match.used && !match.bound_project) {
      return {
        ok: false,
        status: 403,
        error: "This token has already been used. Request a new token from the Root admin.",
      };
    }
    if (!match.permissions.can_deploy) {
      return {
        ok: false,
        status: 403,
        error: "Deploy permission is disabled for this token by the Root admin.",
      };
    }
  } else if (action && ACTION_PERMISSION_MAP[action]) {
    if (targetApp && ROOT_ONLY_PROJECTS.has(targetApp)) {
      return {
        ok: false,
        status: 403,
        error: `Root token required to manage '${targetApp}'.`,
      };
    }
    if (!match.bound_project || !targetApp || match.bound_project !== targetApp) {
      return {
        ok: false,
        status: 403,
        error: match.bound_project
          ? `Access denied: this token can only manage project '${match.bound_project}'.`
          : "Access denied: this token is not bound to any project yet.",
      };
    }
    const permKey = ACTION_PERMISSION_MAP[action];
    if (!match.permissions[permKey]) {
      return {
        ok: false,
        status: 403,
        error: `Permission denied: '${permKey}' is disabled for this token by the Root admin.`,
      };
    }
  }

  return {
    ok: true,
    role: "deploy",
    tokenId: match.id,
    label: match.label,
    status: computeTokenStatus(match),
    bound_project: match.bound_project,
    permissions: { ...match.permissions },
    can_deploy_now: !match.bound_project && !match.used && match.permissions.can_deploy,
  };
}

function bindTokenToProject(tokenId, appName, customPath) {
  if (!tokenId) return false;
  const cleanApp = String(appName || "").trim().toLowerCase() || null;
  const filePath = getTokenFilePath(customPath);
  const store = readTokenStore(filePath);
  const idx = store.findIndex((t) => t && t.id === tokenId);
  if (idx === -1) return false;
  store[idx] = {
    ...store[idx],
    used: true,
    used_at: new Date().toISOString(),
    used_for: cleanApp,
    bound_project: cleanApp,
    released_at: null,
  };
  writeTokenStore(store, filePath);
  return true;
}

// Backward-compatible alias
const consumeDeployToken = bindTokenToProject;

function releaseTokenForProject(appName, customPath) {
  const cleanApp = String(appName || "").trim().toLowerCase();
  if (!cleanApp) return 0;
  const filePath = getTokenFilePath(customPath);
  const store = readTokenStore(filePath);
  let released = 0;
  const now = new Date().toISOString();
  const next = store.map((t) => {
    if (t && (t.bound_project === cleanApp || (t.used && t.used_for === cleanApp))) {
      released += 1;
      return {
        ...t,
        used: false,
        used_for: null,
        bound_project: null,
        released_at: now,
      };
    }
    return t;
  });
  if (released > 0) writeTokenStore(next, filePath);
  return released;
}

function addDeployToken(rawToken, customPathOrOpts) {
  const opts =
    typeof customPathOrOpts === "string"
      ? { tokenFile: customPathOrOpts }
      : customPathOrOpts && typeof customPathOrOpts === "object"
      ? customPathOrOpts
      : {};

  let token = String(rawToken || "").trim();
  if (!token && opts.autoGenerate) {
    token = `ratel_usr_${crypto.randomBytes(12).toString("hex")}`;
  }
  if (token.length < 6) {
    return { ok: false, error: "Token must be at least 6 characters" };
  }
  if (token.length > 128 || /\s/.test(token)) {
    return { ok: false, error: "Token must not contain spaces and must be <= 128 characters" };
  }
  const rootToken = (process.env.MONITOR_TOKEN || "").trim();
  if (rootToken && safeEqual(rootToken, token)) {
    return { ok: false, error: "New token cannot match the root token" };
  }
  const filePath = getTokenFilePath(opts.tokenFile);
  const store = readTokenStore(filePath);
  if (store.some((t) => t && safeEqual(t.token, token))) {
    return { ok: false, error: "A token with this value already exists" };
  }
  const entry = normalizeEntry({
    id: crypto.randomBytes(6).toString("hex"),
    label: String(opts.label || "").trim().slice(0, 48),
    token,
    created_at: new Date().toISOString(),
    revoked: false,
    used: false,
    used_at: null,
    used_for: null,
    bound_project: null,
    released_at: null,
    permissions: normalizePermissions(opts.permissions),
  });
  store.push(entry);
  writeTokenStore(store, filePath);
  return { ok: true, entry };
}

function updateDeployToken(tokenId, updates = {}, customPath) {
  const filePath = getTokenFilePath(customPath);
  const store = readTokenStore(filePath);
  const idx = store.findIndex((t) => t && t.id === tokenId);
  if (idx === -1) {
    return { ok: false, status: 404, error: "Token not found" };
  }
  const current = store[idx];
  const next = {
    ...current,
    label:
      updates.label !== undefined ? String(updates.label || "").trim().slice(0, 48) : current.label,
    revoked: updates.revoked !== undefined ? Boolean(updates.revoked) : current.revoked,
    permissions:
      updates.permissions && typeof updates.permissions === "object"
        ? normalizePermissions({ ...current.permissions, ...updates.permissions })
        : current.permissions,
  };
  if (updates.unbind === true) {
    next.bound_project = null;
    next.used = false;
    next.used_for = null;
    next.released_at = new Date().toISOString();
  }
  const normalized = normalizeEntry(next);
  store[idx] = normalized;
  writeTokenStore(store, filePath);
  return { ok: true, entry: normalized };
}

function deleteDeployToken(tokenId, customPath) {
  const filePath = getTokenFilePath(customPath);
  const store = readTokenStore(filePath);
  const idx = store.findIndex((t) => t && t.id === tokenId);
  if (idx === -1) {
    return { ok: false, status: 404, error: "Token not found" };
  }
  const [removed] = store.splice(idx, 1);
  writeTokenStore(store, filePath);
  return { ok: true, deleted: removed.id };
}

function listTokensForAdmin(customPath) {
  const rootToken = (process.env.MONITOR_TOKEN || "").trim();
  const tokens = readTokenStore(customPath);
  return {
    root: {
      configured: Boolean(rootToken),
      masked: rootToken ? `${rootToken.slice(0, 8)}...${rootToken.slice(-4)}` : null,
      role: "root",
      status: rootToken ? "active" : "disabled",
    },
    tokens,
  };
}

module.exports = {
  DEFAULT_PERMISSIONS,
  getTokenFilePath,
  normalizePermissions,
  readTokenStore,
  writeTokenStore,
  verifyTokenRole,
  bindTokenToProject,
  consumeDeployToken,
  releaseTokenForProject,
  addDeployToken,
  updateDeployToken,
  deleteDeployToken,
  listTokensForAdmin,
};
