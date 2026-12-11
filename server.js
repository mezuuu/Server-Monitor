const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  loadEnvFile,
  startSampler,
  collectHealth,
  collectOverview,
  getServiceLogs,
  restartService,
} = require("./src/monitor");
const {
  listDeployedApps,
  executeDeploy,
  deleteDeployedApp,
} = require("./src/deployer");
const { createGistSync } = require("./src/gistSync");

loadEnvFile(path.join(__dirname, ".env"));

const PORT = parseInt(process.env.PORT || "3000", 10);
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 35 * 1024 * 1024; // Allow base64 overhead for up to 25 MB uploads

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload, null, 2));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function verifyToken(req) {
  const expected = process.env.MONITOR_TOKEN || "";
  if (!expected) {
    return { ok: false, status: 403, error: "Control disabled: MONITOR_TOKEN not configured on host" };
  }
  const auth = req.headers["authorization"] || "";
  const headerToken = req.headers["x-monitor-token"] || "";
  const provided = auth.startsWith("Bearer ") ? auth.slice(7).trim() : String(headerToken).trim();

  if (!provided) {
    return { ok: false, status: 401, error: "Authentication token required" };
  }

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, status: 403, error: "Invalid authentication token" };
  }
  return { ok: true };
}

function serveStatic(res, reqPath) {
  const safeRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const resolved = path.resolve(PUBLIC_DIR, safeRel);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, "index.html")) {
    return sendJson(res, 403, { error: "Forbidden" });
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      return sendJson(res, 404, { error: "Not Found" });
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
    });
    res.end(content);
  });
}

function createAppServer(deps = {}) {
  const healthFn = deps.collectHealth || collectHealth;
  const overviewFn = deps.collectOverview || collectOverview;
  const logsFn = deps.getServiceLogs || getServiceLogs;
  const restartFn = deps.restartService || restartService;
  const listAppsFn = deps.listDeployedApps || listDeployedApps;
  const deployFn = deps.executeDeploy || executeDeploy;
  const deleteAppFn = deps.deleteDeployedApp || deleteDeployedApp;

  return http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname;
    const method = (req.method || "GET").toUpperCase();

    if (method === "GET" && pathname === "/health") {
      return sendJson(res, 200, healthFn());
    }

    if (method === "GET" && pathname === "/api/overview") {
      return sendJson(res, 200, overviewFn());
    }

    if (method === "GET" && pathname.startsWith("/api/logs/")) {
      const service = decodeURIComponent(pathname.slice("/api/logs/".length));
      const lines = parsedUrl.searchParams.get("lines") || "50";
      const result = logsFn(service, lines);
      if (!result.ok) {
        return sendJson(res, result.status || 400, { error: result.error });
      }
      return sendJson(res, 200, result);
    }

    if (method === "GET" && pathname === "/api/deploy/apps") {
      const overview = overviewFn();
      return sendJson(res, 200, {
        ok: true,
        apps: listAppsFn(overview.pm2 || []),
      });
    }

    if (method === "POST" && pathname === "/api/deploy") {
      const authCheck = verifyToken(req);
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      try {
        const body = await readJsonBody(req);
        const result = deployFn(body);
        if (!result.ok) {
          return sendJson(res, result.status || 400, result);
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    const deleteAppMatch = pathname.match(/^\/api\/deploy\/apps\/([^/]+)$/);
    if (method === "DELETE" && deleteAppMatch) {
      const authCheck = verifyToken(req);
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      const appName = decodeURIComponent(deleteAppMatch[1]);
      const result = deleteAppFn(appName);
      if (!result.ok) {
        return sendJson(res, result.status || 400, result);
      }
      return sendJson(res, 200, result);
    }

    const restartMatch = pathname.match(/^\/api\/services\/([^/]+)\/restart$/);
    if (method === "POST" && restartMatch) {
      const authCheck = verifyToken(req);
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      const service = decodeURIComponent(restartMatch[1]);
      if (service === "server-monitor" && !deps.restartService) {
        sendJson(res, 202, { ok: true, service, message: "Restarting server-monitor..." });
        setTimeout(() => restartFn(service), 200);
        return;
      }
      const result = restartFn(service);
      if (!result.ok) {
        return sendJson(res, result.status || 500, { error: result.error });
      }
      return sendJson(res, 200, result);
    }

    if (method === "GET") {
      return serveStatic(res, pathname);
    }

    return sendJson(res, 404, { error: "Not Found" });
  });
}

if (require.main === module) {
  startSampler(2500);
  const gistSync = createGistSync();
  gistSync.start(15000);
  const server = createAppServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Ratel Cell Server Monitor listening on http://0.0.0.0:${PORT}`);
  });
}

module.exports = { createAppServer };
