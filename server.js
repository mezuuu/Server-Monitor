const http = require("http");
const fs = require("fs");
const path = require("path");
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
  getAppDetail,
  getAppPreview,
  updateAppConfig,
  redeployApp,
  runAppAction,
  exposeExistingApp,
  executeDeploy,
  deleteDeployedApp,
} = require("./src/deployer");
const { createGistSync } = require("./src/gistSync");
const { verifyTokenRole, consumeDeployToken } = require("./src/tokens");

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
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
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
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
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
  const appDetailFn = deps.getAppDetail || getAppDetail;
  const appPreviewFn = deps.getAppPreview || getAppPreview;
  const updateAppConfigFn = deps.updateAppConfig || updateAppConfig;
  const redeployAppFn = deps.redeployApp || redeployApp;
  const appActionFn = deps.runAppAction || runAppAction;
  const exposeAppFn = deps.exposeExistingApp || exposeExistingApp;
  const deployFn = deps.executeDeploy || executeDeploy;
  const deleteAppFn = deps.deleteDeployedApp || deleteDeployedApp;
  const tokenFile = deps.tokenFile;

  return http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname;
    const method = (req.method || "GET").toUpperCase();

    if (method === "GET" && pathname === "/health") {
      return sendJson(res, 200, healthFn());
    }

    if (method === "GET" && pathname === "/api/overview") {
      const overview = overviewFn();
      overview.apps = listAppsFn(overview.pm2 || [], overview.tunnels || []);
      return sendJson(res, 200, overview);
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

    if (method === "POST" && pathname === "/api/auth/check") {
      const authCheck = verifyTokenRole(req, { allowDeployToken: true, tokenFile });
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { ok: false, error: authCheck.error });
      }
      return sendJson(res, 200, { ok: true, role: authCheck.role });
    }

    if (method === "GET" && pathname === "/api/deploy/apps") {
      const overview = overviewFn();
      return sendJson(res, 200, {
        ok: true,
        apps: listAppsFn(overview.pm2 || [], overview.tunnels || []),
      });
    }

    const appDetailMatch = pathname.match(/^\/api\/apps\/([^/]+)$/);
    if (method === "GET" && appDetailMatch) {
      const appName = decodeURIComponent(appDetailMatch[1]);
      const authCheck = verifyTokenRole(req, { allowDeployToken: false, tokenFile });
      const overview = overviewFn();
      const result = appDetailFn(appName, overview.pm2 || [], overview.tunnels || [], authCheck.ok);
      if (!result.ok) {
        return sendJson(res, result.status || 404, { error: result.error });
      }
      return sendJson(res, 200, result);
    }

    const appPreviewMatch = pathname.match(/^\/api\/apps\/([^/]+)\/preview$/);
    if (method === "GET" && appPreviewMatch) {
      const appName = decodeURIComponent(appPreviewMatch[1]);
      const result = await appPreviewFn(appName);
      if (!result.ok) {
        return sendJson(res, result.status || 404, { error: result.error });
      }
      return sendJson(res, 200, result);
    }

    const appConfigMatch = pathname.match(/^\/api\/apps\/([^/]+)\/config$/);
    if (method === "PUT" && appConfigMatch) {
      const authCheck = verifyTokenRole(req, { allowDeployToken: false, tokenFile });
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      try {
        const appName = decodeURIComponent(appConfigMatch[1]);
        const body = await readJsonBody(req);
        const result = await updateAppConfigFn(appName, body);
        if (!result.ok) {
          return sendJson(res, result.status || 400, result);
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    const appRedeployMatch = pathname.match(/^\/api\/apps\/([^/]+)\/redeploy$/);
    if (method === "POST" && appRedeployMatch) {
      const authCheck = verifyTokenRole(req, { allowDeployToken: true, tokenFile });
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      try {
        const appName = decodeURIComponent(appRedeployMatch[1]);
        const body = await readJsonBody(req);
        const result = await redeployAppFn(appName, body);
        if (!result.ok) {
          return sendJson(res, result.status || 400, result);
        }
        if (authCheck.role === "deploy" && authCheck.tokenId) {
          consumeDeployToken(authCheck.tokenId, appName, tokenFile);
          result.token_consumed = true;
        } else {
          result.token_consumed = false;
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    const appActionMatch = pathname.match(/^\/api\/apps\/([^/]+)\/action$/);
    if (method === "POST" && appActionMatch) {
      const authCheck = verifyTokenRole(req, { allowDeployToken: false, tokenFile });
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      try {
        const appName = decodeURIComponent(appActionMatch[1]);
        const body = await readJsonBody(req);
        if (appName === "server-monitor" && body.action === "restart" && !deps.runAppAction) {
          sendJson(res, 202, { ok: true, service: appName, message: "Restarting server-monitor..." });
          setTimeout(() => appActionFn(appName, "restart"), 200);
          return;
        }
        const result = appActionFn(appName, body.action);
        if (!result.ok) {
          return sendJson(res, result.status || 400, result);
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    const appExposeMatch = pathname.match(/^\/api\/apps\/([^/]+)\/expose$/);
    if (method === "POST" && appExposeMatch) {
      const authCheck = verifyTokenRole(req, { allowDeployToken: false, tokenFile });
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      const appName = decodeURIComponent(appExposeMatch[1]);
      const result = exposeAppFn(appName);
      if (!result.ok) {
        return sendJson(res, result.status || 500, result);
      }
      return sendJson(res, 200, result);
    }

    if (method === "POST" && pathname === "/api/deploy") {
      const authCheck = verifyTokenRole(req, { allowDeployToken: true, tokenFile });
      if (!authCheck.ok) {
        return sendJson(res, authCheck.status, { error: authCheck.error });
      }
      try {
        const body = await readJsonBody(req);
        const result = await deployFn(body);
        if (!result.ok) {
          return sendJson(res, result.status || 400, result);
        }
        if (authCheck.role === "deploy" && authCheck.tokenId) {
          consumeDeployToken(authCheck.tokenId, result.app?.name || body.name, tokenFile);
          result.token_consumed = true;
        } else {
          result.token_consumed = false;
        }
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    const deleteAppMatch = pathname.match(/^\/api\/deploy\/apps\/([^/]+)$/);
    if (method === "DELETE" && deleteAppMatch) {
      const authCheck = verifyTokenRole(req, { allowDeployToken: false, tokenFile });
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
      const authCheck = verifyTokenRole(req, { allowDeployToken: false, tokenFile });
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

    if (method === "GET" && pathname === "/favicon.ico") {
      res.writeHead(204);
      return res.end();
    }

    if (method === "GET") {
      return serveStatic(res, pathname);
    }

    return sendJson(res, 404, { error: "Not Found" });
  });
}

if (require.main === module) {
  startSampler(2000);
  const gistSync = createGistSync();
  gistSync.start(15000);
  const server = createAppServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Ratel Cell Server Monitor listening on http://0.0.0.0:${PORT}`);
  });
}

module.exports = { createAppServer };
