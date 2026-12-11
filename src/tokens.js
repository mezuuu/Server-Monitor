const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_TOKEN_FILE =
  process.env.DEPLOY_TOKENS_FILE || path.join(__dirname, "..", ".deploy-tokens.json");

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getTokenFilePath(customPath) {
  return customPath || process.env.DEPLOY_TOKENS_FILE || DEFAULT_TOKEN_FILE;
}

function readTokenStore(customPath) {
  const filePath = getTokenFilePath(customPath);
  try {
    if (!fs.existsSync(filePath)) return [];
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeTokenStore(tokens, customPath) {
  const filePath = getTokenFilePath(customPath);
  fs.writeFileSync(filePath, JSON.stringify(tokens, null, 2) + "\n", {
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
  const hasAnyDeployToken = store.some((t) => t && !t.used && t.token);

  if (!rootToken && !hasAnyDeployToken) {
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
    return { ok: true, role: "root" };
  }

  if (opts.allowDeployToken) {
    const match = store.find((t) => t && !t.used && t.token && safeEqual(t.token, provided));
    if (match) {
      return { ok: true, role: "deploy", tokenId: match.id };
    }
  }

  return {
    ok: false,
    status: 403,
    error: opts.allowDeployToken
      ? "Invalid or already-used token. Use root token or create a new one with 'termux server create token'."
      : "Root token required for this action.",
  };
}

function consumeDeployToken(tokenId, appName, customPath) {
  if (!tokenId) return false;
  const filePath = getTokenFilePath(customPath);
  const store = readTokenStore(filePath);
  const idx = store.findIndex((t) => t && t.id === tokenId && !t.used);
  if (idx === -1) return false;
  store[idx] = {
    ...store[idx],
    used: true,
    used_at: new Date().toISOString(),
    used_for: appName || null,
  };
  writeTokenStore(store, filePath);
  return true;
}

function addDeployToken(rawToken, customPath) {
  const token = String(rawToken || "").trim();
  if (token.length < 6) {
    return { ok: false, error: "Token must be at least 6 characters" };
  }
  const rootToken = (process.env.MONITOR_TOKEN || "").trim();
  if (rootToken && safeEqual(rootToken, token)) {
    return { ok: false, error: "New token cannot match the root token" };
  }
  const filePath = getTokenFilePath(customPath);
  const store = readTokenStore(filePath);
  if (store.some((t) => t && !t.used && safeEqual(t.token, token))) {
    return { ok: false, error: "An unused token with this value already exists" };
  }
  const entry = {
    id: crypto.randomBytes(6).toString("hex"),
    token,
    created_at: new Date().toISOString(),
    used: false,
    used_at: null,
    used_for: null,
  };
  store.push(entry);
  writeTokenStore(store, filePath);
  return { ok: true, entry };
}

module.exports = {
  readTokenStore,
  writeTokenStore,
  verifyTokenRole,
  consumeDeployToken,
  addDeployToken,
};
