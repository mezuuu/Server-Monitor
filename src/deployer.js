const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const PROTECTED_APPS = new Set(["wa-bot", "server-monitor", "tunnel-manager"]);
const RESERVED_PORTS = new Set([3000, 7860, 8022]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]{1,64}$/;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_UPLOAD_FILES = 600;

const STATIC_SERVER_TEMPLATE = `const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = parseInt(process.env.PORT || "4173", 10);
const ROOT = path.resolve(__dirname, process.env.STATIC_ROOT || ".");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

http.createServer((req, res) => {
  const reqPath = (req.url || "/").split("?")[0];
  let rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\\/+/, "");
  let target = path.resolve(ROOT, rel);
  if (!target.startsWith(ROOT + path.sep) && target !== ROOT) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(ROOT, "index.html");
  }
  fs.readFile(target, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not Found");
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
}).listen(PORT, "0.0.0.0", () => {
  console.log("Static server listening on http://0.0.0.0:" + PORT);
});
`;

function getAppsDir() {
  return process.env.APPS_DIR || path.join(os.homedir(), "apps");
}

function validateDeployRequest(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, error: "Invalid JSON payload" };
  }
  const name = String(body.name || "").trim().toLowerCase();
  if (!SLUG_RE.test(name)) {
    return {
      ok: false,
      status: 400,
      error: "App name must be 2-32 lowercase letters, digits, or hyphens (e.g. my-api)",
    };
  }
  if (PROTECTED_APPS.has(name)) {
    return {
      ok: false,
      status: 403,
      error: `Protected system app '${name}' cannot be overwritten via web deployer`,
    };
  }

  const mode = body.mode === "frontend" ? "frontend" : "backend";
  const port = parseInt(String(body.port || (mode === "frontend" ? "4173" : "4000")), 10);
  if (!Number.isFinite(port) || port < 1025 || port > 65535) {
    return { ok: false, status: 400, error: "Port must be between 1025 and 65535" };
  }
  if (RESERVED_PORTS.has(port)) {
    return { ok: false, status: 400, error: `Port ${port} is reserved by Ratel Cell core services` };
  }

  const source = body.source === "upload" ? "upload" : "github";
  if (source === "github") {
    const repoUrl = String(body.repoUrl || "").trim();
    if (!/^https?:\/\/[^\s"'`$;|&<>]+$/.test(repoUrl)) {
      return { ok: false, status: 400, error: "Valid https:// GitHub repository URL is required" };
    }
    const branch = String(body.branch || "").trim();
    if (branch && !BRANCH_RE.test(branch)) {
      return { ok: false, status: 400, error: "Invalid branch name" };
    }
    const subdir = String(body.subdir || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (subdir && (subdir.includes("..") || /[\s"'`$;|&<>]/.test(subdir))) {
      return { ok: false, status: 400, error: "Invalid subdirectory path" };
    }
    return {
      ok: true,
      config: {
        name,
        mode,
        port,
        source,
        repoUrl,
        branch,
        subdir,
        gitToken: String(body.gitToken || "").trim(),
        entry: String(body.entry || "").trim(),
        envText: String(body.envText || ""),
      },
    };
  }

  // source === "upload"
  const archiveName = String(body.archiveName || "").trim();
  const archiveBase64 = String(body.archiveBase64 || "").trim();
  const files = Array.isArray(body.files) ? body.files : null;

  if (!archiveBase64 && (!files || files.length === 0)) {
    return {
      ok: false,
      status: 400,
      error: "Upload requires either a .zip/.tar.gz archive or folder files",
    };
  }
  if (files && files.length > MAX_UPLOAD_FILES) {
    return { ok: false, status: 400, error: `Too many files (max ${MAX_UPLOAD_FILES})` };
  }

  return {
    ok: true,
    config: {
      name,
      mode,
      port,
      source,
      archiveName,
      archiveBase64,
      files,
      subdir: String(body.subdir || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
      entry: String(body.entry || "").trim(),
      envText: String(body.envText || ""),
    },
  };
}

function redactSecret(text, secret) {
  if (!secret) return String(text || "");
  return String(text || "").split(secret).join("[REDACTED]");
}

function runStep(bin, args, opts = {}) {
  const { cwd, env, timeout = 120000, secret = "" } = opts;
  try {
    const out = execFileSync(bin, args, {
      cwd,
      env: { ...process.env, ...env },
      timeout,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: redactSecret(out, secret).trim() };
  } catch (err) {
    const combined = [err?.stdout, err?.stderr, err?.message].filter(Boolean).join("\n");
    return { ok: false, output: redactSecret(combined, secret).trim() };
  }
}

function copyDirRecursive(src, dest, skipNames = new Set([".git", "node_modules"])) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, skipNames);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function writeUploadedFiles(stagingDir, files) {
  let totalBytes = 0;
  for (const item of files) {
    const rel = String(item?.path || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!rel || rel.includes("..")) {
      return { ok: false, error: `Unsafe file path: ${rel}` };
    }
    const buf = Buffer.from(String(item.contentBase64 || ""), "base64");
    totalBytes += buf.length;
    if (totalBytes > MAX_UPLOAD_BYTES) {
      return { ok: false, error: "Total upload exceeds 25 MB limit" };
    }
    const dest = path.resolve(stagingDir, rel);
    if (!dest.startsWith(path.resolve(stagingDir) + path.sep)) {
      return { ok: false, error: `Path escapes staging dir: ${rel}` };
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
  }
  return { ok: true, count: files.length, totalBytes };
}

function extractArchive(stagingDir, archiveName, archiveBase64) {
  const buf = Buffer.from(archiveBase64, "base64");
  if (buf.length === 0) return { ok: false, error: "Empty archive" };
  if (buf.length > MAX_UPLOAD_BYTES) return { ok: false, error: "Archive exceeds 25 MB limit" };

  const lower = archiveName.toLowerCase();
  const tmpArchive = path.join(os.tmpdir(), `ratel-upload-${crypto.randomBytes(6).toString("hex")}`);
  fs.writeFileSync(tmpArchive, buf);
  try {
    let res;
    if (lower.endsWith(".zip")) {
      res = runStep("unzip", ["-o", "-q", tmpArchive, "-d", stagingDir], { timeout: 60000 });
    } else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
      res = runStep("tar", ["-xzf", tmpArchive, "-C", stagingDir], { timeout: 60000 });
    } else {
      return { ok: false, error: "Unsupported archive format. Use .zip, .tar.gz, or .tgz" };
    }
    if (!res.ok) return { ok: false, error: `Extract failed: ${res.output}` };

    // Unwrap single top-level folder if archive contains one wrapper directory
    const entries = fs.readdirSync(stagingDir, { withFileTypes: true }).filter((e) => e.name !== "__MACOSX");
    if (entries.length === 1 && entries[0].isDirectory()) {
      return { ok: true, extractedRoot: path.join(stagingDir, entries[0].name) };
    }
    return { ok: true, extractedRoot: stagingDir };
  } finally {
    try {
      fs.rmSync(tmpArchive, { force: true });
    } catch {
      // ignore
    }
  }
}

function detectBackendEntry(appDir, requestedEntry) {
  if (requestedEntry) {
    const clean = requestedEntry.replace(/\\/g, "/").replace(/^\/+/, "");
    if (clean.includes("..")) return null;
    const candidate = path.resolve(appDir, clean);
    if (candidate.startsWith(path.resolve(appDir) + path.sep) && fs.existsSync(candidate)) {
      return clean;
    }
    return null;
  }
  const pkgPath = path.join(appDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (pkg.main && fs.existsSync(path.join(appDir, pkg.main))) return pkg.main;
    } catch {
      // ignore
    }
  }
  for (const fallback of ["server.js", "index.js", "app.js", "src/server.js", "src/index.js"]) {
    if (fs.existsSync(path.join(appDir, fallback))) return fallback;
  }
  return null;
}

function detectStaticRoot(appDir) {
  for (const candidate of ["dist", "build", "public", "out", "."]) {
    const dirPath = path.join(appDir, candidate);
    if (fs.existsSync(path.join(dirPath, "index.html"))) {
      return candidate;
    }
  }
  return null;
}

function listDeployedApps(pm2List = []) {
  const appsDir = getAppsDir();
  const pm2Map = new Map(pm2List.map((p) => [p.name, p]));
  const result = [];
  if (!fs.existsSync(appsDir)) return result;

  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const appDir = path.join(appsDir, name);
    const metaPath = path.join(appDir, ".ratel-deploy.json");
    let meta = null;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch {
      // no deploy meta (core/manual app)
    }
    const pm2Proc = pm2Map.get(name);
    result.push({
      name,
      protected: PROTECTED_APPS.has(name),
      mode: meta?.mode || (name === "tunnel-manager" ? "system" : "backend"),
      port: meta?.port || (name === "wa-bot" ? 7860 : name === "server-monitor" ? 3000 : null),
      source: meta?.source || "manual",
      deployed_at: meta?.deployed_at || null,
      pm2_status: pm2Proc?.status || "not-running",
      mem_mb: pm2Proc?.mem_mb ?? 0,
    });
  }
  return result.sort((a, b) => Number(b.protected) - Number(a.protected) || a.name.localeCompare(b.name));
}

function executeDeploy(body) {
  const check = validateDeployRequest(body);
  if (!check.ok) return check;

  const cfg = check.config;
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, cfg.name);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep)) {
    return { ok: false, status: 400, error: "Invalid target directory" };
  }

  const logs = [];
  const stagingBase = fs.mkdtempSync(path.join(os.tmpdir(), `ratel-deploy-${cfg.name}-`));
  const backupBase = fs.mkdtempSync(path.join(os.tmpdir(), `ratel-backup-${cfg.name}-`));

  try {
    let sourceRoot = stagingBase;
    logs.push(`[1/4] Preparing source (${cfg.source}) for ${cfg.name} (${cfg.mode}, port ${cfg.port})`);

    if (cfg.source === "github") {
      let cloneUrl = cfg.repoUrl;
      if (cfg.gitToken) {
        const parsed = new URL(cfg.repoUrl);
        parsed.username = "x-access-token";
        parsed.password = cfg.gitToken;
        cloneUrl = parsed.toString();
      }
      const gitArgs = ["clone", "--depth", "1"];
      if (cfg.branch) gitArgs.push("--branch", cfg.branch);
      gitArgs.push(cloneUrl, stagingBase);

      const cloneRes = runStep("git", gitArgs, { timeout: 120000, secret: cfg.gitToken });
      if (!cloneRes.ok) {
        return { ok: false, status: 500, error: "Git clone failed", logs: [...logs, cloneRes.output] };
      }
      if (cloneRes.output) logs.push(cloneRes.output);
    } else if (cfg.archiveBase64) {
      const extRes = extractArchive(stagingBase, cfg.archiveName, cfg.archiveBase64);
      if (!extRes.ok) {
        return { ok: false, status: 400, error: extRes.error, logs };
      }
      sourceRoot = extRes.extractedRoot;
      logs.push(`Extracted archive ${cfg.archiveName}`);
    } else {
      const writeRes = writeUploadedFiles(stagingBase, cfg.files);
      if (!writeRes.ok) {
        return { ok: false, status: 400, error: writeRes.error, logs };
      }
      logs.push(`Uploaded ${writeRes.count} files (${Math.round(writeRes.totalBytes / 1024)} KB)`);
    }

    if (cfg.subdir) {
      const sub = path.resolve(sourceRoot, cfg.subdir);
      if (!sub.startsWith(path.resolve(sourceRoot) + path.sep) || !fs.existsSync(sub)) {
        return { ok: false, status: 400, error: `Subdirectory '${cfg.subdir}' not found in source`, logs };
      }
      sourceRoot = sub;
      logs.push(`Using subdirectory: ${cfg.subdir}`);
    }

    // Preserve .env and auth_info if redeploying existing user app
    fs.mkdirSync(appsDir, { recursive: true });
    const preserved = [];
    if (fs.existsSync(appDir)) {
      for (const keep of [".env", "auth_info"]) {
        const p = path.join(appDir, keep);
        if (fs.existsSync(p)) {
          const b = path.join(backupBase, keep);
          if (fs.statSync(p).isDirectory()) {
            copyDirRecursive(p, b, new Set());
          } else {
            fs.copyFileSync(p, b);
          }
          preserved.push(keep);
        }
      }
      fs.rmSync(appDir, { recursive: true, force: true });
    }

    copyDirRecursive(sourceRoot, appDir);
    for (const keep of preserved) {
      const b = path.join(backupBase, keep);
      const dest = path.join(appDir, keep);
      if (fs.statSync(b).isDirectory()) {
        copyDirRecursive(b, dest, new Set());
      } else {
        fs.copyFileSync(b, dest);
      }
    }
    if (preserved.length) logs.push(`Preserved existing: ${preserved.join(", ")}`);

    if (cfg.envText.trim()) {
      fs.writeFileSync(path.join(appDir, ".env"), cfg.envText.trim() + "\n", "utf8");
      logs.push("Updated .env file");
    }

    logs.push("[2/4] Installing dependencies / building...");
    const pkgPath = path.join(appDir, "package.json");
    let pkg = null;
    if (fs.existsSync(pkgPath)) {
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      } catch {
        // invalid package.json
      }
    }

    if (cfg.mode === "backend") {
      if (pkg) {
        const npmRes = runStep("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], {
          cwd: appDir,
          timeout: 180000,
        });
        if (!npmRes.ok) {
          return { ok: false, status: 500, error: "npm install failed", logs: [...logs, npmRes.output] };
        }
        logs.push("npm install completed");
      }

      const entry = detectBackendEntry(appDir, cfg.entry);
      const hasStartScript = Boolean(pkg?.scripts?.start);
      if (!entry && !hasStartScript) {
        return {
          ok: false,
          status: 400,
          error: "Could not detect entry file (server.js/index.js) or package.json start script",
          logs,
        };
      }

      logs.push(`[3/4] Starting backend via PM2 (${entry || "npm start"}) on port ${cfg.port}...`);
      runStep("pm2", ["delete", cfg.name], { cwd: appDir, timeout: 10000 });

      const pm2Args = entry
        ? ["start", entry, "--name", cfg.name, "--cwd", appDir]
        : ["start", "npm", "--name", cfg.name, "--cwd", appDir, "--", "start"];

      const startRes = runStep("pm2", pm2Args, {
        cwd: appDir,
        env: { PORT: String(cfg.port) },
        timeout: 20000,
      });
      if (!startRes.ok) {
        return { ok: false, status: 500, error: "PM2 start failed", logs: [...logs, startRes.output] };
      }
      logs.push(startRes.output);
    } else {
      // Frontend mode
      let staticRoot = detectStaticRoot(appDir);
      if (!staticRoot && pkg?.scripts?.build) {
        const inst = runStep("npm", ["install", "--no-audit", "--no-fund"], { cwd: appDir, timeout: 180000 });
        if (!inst.ok) {
          return { ok: false, status: 500, error: "Frontend npm install failed", logs: [...logs, inst.output] };
        }
        const bld = runStep("npm", ["run", "build"], { cwd: appDir, timeout: 180000 });
        if (!bld.ok) {
          return { ok: false, status: 500, error: "Frontend build failed", logs: [...logs, bld.output] };
        }
        logs.push("Frontend build completed");
        staticRoot = detectStaticRoot(appDir);
      }

      if (!staticRoot) {
        return {
          ok: false,
          status: 400,
          error: "No index.html found in dist/, build/, public/, or root directory",
          logs,
        };
      }

      fs.writeFileSync(path.join(appDir, "_static_server.js"), STATIC_SERVER_TEMPLATE, "utf8");
      logs.push(`[3/4] Serving static frontend (${staticRoot}) via PM2 on port ${cfg.port}...`);
      runStep("pm2", ["delete", cfg.name], { cwd: appDir, timeout: 10000 });
      const startRes = runStep("pm2", ["start", "_static_server.js", "--name", cfg.name, "--cwd", appDir], {
        cwd: appDir,
        env: { PORT: String(cfg.port), STATIC_ROOT: staticRoot },
        timeout: 20000,
      });
      if (!startRes.ok) {
        return { ok: false, status: 500, error: "PM2 static server start failed", logs: [...logs, startRes.output] };
      }
      logs.push(startRes.output);
    }

    runStep("pm2", ["save"], { timeout: 10000 });

    const meta = {
      name: cfg.name,
      mode: cfg.mode,
      port: cfg.port,
      source: cfg.source,
      repo_url: cfg.source === "github" ? cfg.repoUrl : null,
      deployed_at: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(appDir, ".ratel-deploy.json"), JSON.stringify(meta, null, 2), "utf8");
    logs.push(`[4/4] Deploy complete. Local URL: http://127.0.0.1:${cfg.port}`);

    return {
      ok: true,
      app: meta,
      local_url: `http://127.0.0.1:${cfg.port}`,
      expose_cmd: `ratel-tunnel expose ${cfg.name.replace(/-/g, "_")} ${cfg.port}`,
      logs,
    };
  } finally {
    try {
      fs.rmSync(stagingBase, { recursive: true, force: true });
      fs.rmSync(backupBase, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

function deleteDeployedApp(name) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean)) {
    return { ok: false, status: 400, error: "Invalid app name" };
  }
  if (PROTECTED_APPS.has(clean)) {
    return { ok: false, status: 403, error: `Protected system app '${clean}' cannot be deleted` };
  }
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, clean);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep) || !fs.existsSync(appDir)) {
    return { ok: false, status: 404, error: `App '${clean}' not found` };
  }
  runStep("pm2", ["delete", clean], { timeout: 10000 });
  runStep("pm2", ["save"], { timeout: 10000 });
  fs.rmSync(appDir, { recursive: true, force: true });
  return { ok: true, deleted: clean };
}

module.exports = {
  PROTECTED_APPS,
  RESERVED_PORTS,
  validateDeployRequest,
  listDeployedApps,
  executeDeploy,
  deleteDeployedApp,
};
