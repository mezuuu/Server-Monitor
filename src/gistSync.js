const fs = require("fs");
const crypto = require("crypto");

const DEFAULT_TUNNEL_FILE = process.env.TUNNEL_FILE || "/sdcard/Server/TUNNEL_URLS.json";

function buildGistPayload(tunnelFilePath = DEFAULT_TUNNEL_FILE) {
  try {
    if (!fs.existsSync(tunnelFilePath)) return null;
    const raw = fs.readFileSync(tunnelFilePath, "utf8");
    const parsed = JSON.parse(raw);
    const tunnels = parsed?.tunnels || {};
    const serverMonitorUrl = tunnels.server_monitor?.public_url || null;
    const waBotUrl = tunnels.wa_bot?.public_url || null;
    if (!serverMonitorUrl && !waBotUrl) return null;

    return {
      updated_at: parsed.updated_at || new Date().toISOString(),
      server_monitor: serverMonitorUrl,
      wa_bot: waBotUrl,
      tunnels,
    };
  } catch {
    return null;
  }
}

function createGistSync(opts = {}) {
  const tunnelFile = opts.tunnelFile || DEFAULT_TUNNEL_FILE;
  const fetchFn = opts.fetchFn || globalThis.fetch;
  let lastHash = "";
  let timer = null;

  async function syncOnce() {
    const gistId = (opts.gistId ?? process.env.GIST_ID ?? "").trim();
    const token = (opts.token ?? process.env.GITHUB_GIST_TOKEN ?? "").trim();
    if (!gistId || !token || typeof fetchFn !== "function") {
      return { skipped: true, reason: "missing_config" };
    }

    const payload = buildGistPayload(tunnelFile);
    if (!payload) {
      return { skipped: true, reason: "no_tunnel_urls" };
    }

    const contentStr = JSON.stringify(payload, null, 2);
    const hash = crypto
      .createHash("sha256")
      .update(`${payload.server_monitor || ""}|${payload.wa_bot || ""}`)
      .digest("hex");

    if (hash === lastHash) {
      return { skipped: true, reason: "unchanged" };
    }

    const res = await fetchFn(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: "PATCH",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "ratel-cell-server-monitor",
      },
      body: JSON.stringify({
        files: {
          "ratel-urls.json": { content: contentStr },
        },
      }),
    });

    if (!res.ok) {
      return { ok: false, status: res.status };
    }

    lastHash = hash;
    return { ok: true, server_monitor: payload.server_monitor, wa_bot: payload.wa_bot };
  }

  function start(intervalMs = 15000) {
    if (timer) return;
    syncOnce().catch(() => {});
    timer = setInterval(() => {
      syncOnce().catch(() => {});
    }, intervalMs);
    timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { syncOnce, start, stop };
}

module.exports = { buildGistPayload, createGistSync };
