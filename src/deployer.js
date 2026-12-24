const fs = require("fs");
const os = require("os");
const net = require("net");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, spawn } = require("child_process");
const { verifyLocalHttp, probeAppPreview } = require("./healthCheck");

const PROTECTED_APPS = new Set(["server-monitor", "tunnel-manager"]);
const RESERVED_PORTS = new Set([3000, 8022]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]{1,64}$/;
const HEALTH_PATH_RE = /^\/[a-zA-Z0-9._/?&=%-]{0,120}$/;
const BLOCKED_CMD_BINS = new Set([
  "rm",
  "rmdir",
  "dd",
  "mkfs",
  "shutdown",
  "reboot",
  "halt",
  "chmod",
  "chown",
  "kill",
  "pkill",
  "killall",
  "su",
  "sudo",
  "sh",
  "bash",
  "zsh",
  "ash",
  "dash",
  "curl",
  "wget",
  "nc",
  "ncat",
  "ssh",
  "scp",
  "eval",
  "exec",
]);

function timestampLogEntries(entries, timestamp = new Date()) {
  const isoTimestamp = timestamp.toISOString();
  return entries.flatMap((entry) => {
    const lines = String(entry ?? "").split(/\r?\n/);
    if (lines[lines.length - 1] === "") lines.pop();
    return lines.map((line) => `[${isoTimestamp}] ${line}`);
  });
}

class TimestampedLogBuffer extends Array {
  push(...entries) {
    return super.push(...timestampLogEntries(entries));
  }

  static get [Symbol.species]() {
    return Array;
  }
}

function parseSafeCommand(rawCmd) {
  const raw = String(rawCmd || "").trim();
  if (!raw) return { ok: true, empty: true, bin: "", args: [], raw: "" };
  if (raw.length > 180) {
    return { ok: false, error: "Command override must be 180 characters or less" };
  }
  if (/[;&|`$<>\r\n]/.test(raw)) {
    return { ok: false, error: "Command override cannot contain shell operators (;, &, |, `, $, <, >)" };
  }
  const tokens = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (quote) return { ok: false, error: "Unclosed quote in command override" };
  if (cur) tokens.push(cur);
  if (!tokens.length) return { ok: true, empty: true, bin: "", args: [], raw: "" };

  const bin = tokens[0];
  const baseBin = path.basename(bin).toLowerCase();
  if (bin.includes("..") || bin.startsWith("/")) {
    return { ok: false, error: "Executable must be a command name or relative path inside project" };
  }
  if (BLOCKED_CMD_BINS.has(baseBin)) {
    return { ok: false, error: `Executable '${baseBin}' is not allowed in command override` };
  }
  return { ok: true, empty: false, bin, args: tokens.slice(1), raw };
}

function validateSafeRelDir(rawDir, label = "directory") {
  const clean = String(rawDir || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (clean && (clean.includes("..") || /[\s"'`$;|&<>]/.test(clean))) {
    return { ok: false, error: `Invalid ${label} path` };
  }
  return { ok: true, value: clean };
}

function validateHealthPath(rawPath) {
  const clean = String(rawPath || "/").trim() || "/";
  if (!HEALTH_PATH_RE.test(clean) || clean.includes("..")) {
    return { ok: false, error: "Health check path must start with '/' and contain valid URL characters" };
  }
  return { ok: true, value: clean };
}
const ALLOWED_STACKS = new Set([
  "auto",
  "node-backend",
  "node-frontend",
  "python",
  "go",
  "rust",
  "php",
]);
const ALLOWED_TARGETS = new Set(["auto", "backend", "frontend"]);
const BACKEND_SUBDIR_CANDIDATES = ["backend", "server", "api", "apps/api", "apps/backend"];
const FRONTEND_SUBDIR_CANDIDATES = ["frontend", "client", "web", "ui", "apps/web", "apps/frontend"];
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_UPLOAD_FILES = 600;

const RUNTIME_PKG_MAP = {
  python: { bin: "python3", pkgs: ["python"] },
  go: { bin: "go", pkgs: ["golang"] },
  rust: { bin: "cargo", pkgs: ["rust"] },
  php: { bin: "php", pkgs: ["php"] },
};

// Native Termux apt packages that replace heavy C/Rust PyPI builds on Android/aarch64
const TERMUX_PY_APT_MAP = [
  { match: /^torch([=<>!~]|$)/, apt: ["python-torch"], skipPip: true },
  { match: /^torchvision([=<>!~]|$)/, apt: ["python-torchvision"], skipPip: true },
  { match: /^torchaudio([=<>!~]|$)/, apt: ["python-torchaudio"], skipPip: true },
  { match: /^numpy([=<>!~]|$)/, apt: ["python-numpy"], skipPip: true },
  { match: /^scipy([=<>!~]|$)/, apt: ["python-scipy"], skipPip: true },
  { match: /^(pillow|pil)([=<>!~]|$)/, apt: ["python-pillow"], skipPip: true },
  { match: /^lxml([=<>!~]|$)/, apt: ["python-lxml"], skipPip: true },
  { match: /^cryptography([=<>!~]|$)/, apt: ["python-cryptography"], skipPip: true },
  { match: /^bcrypt([=<>!~]|$)/, apt: ["python-bcrypt"], skipPip: true },
  { match: /^grpcio([=<>!~]|$)/, apt: ["python-grpcio"], skipPip: true },
  { match: /^pytesseract([=<>!~]|$)/, apt: ["tesseract"], skipPip: false },
  { match: /^psycopg2(-binary)?([=<>!~]|$)/, apt: ["postgresql", "clang"], skipPip: false },
  { match: /^mysqlclient([=<>!~]|$)/, apt: ["mariadb", "clang"], skipPip: false },
];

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
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

http.createServer((req, res) => {
  const reqPath = (req.url || "/").split("?")[0];
  const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\\/+/, "");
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
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
    });
    res.end(data);
  });
}).listen(PORT, "0.0.0.0", () => {
  console.log("Static server listening on http://0.0.0.0:" + PORT);
});
`;

// Universal PHP reverse-proxy router: honors X-Forwarded-Proto from Cloudflare Tunnel
// and suppresses PHP 8.5+ deprecation/warning leaks into HTML output
const PHP_ROUTER_TEMPLATE = `<?php
ini_set('display_errors', '0');
ini_set('display_startup_errors', '0');
error_reporting(E_ALL & ~E_DEPRECATED & ~E_USER_DEPRECATED);
if (
    (!empty($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower($_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https') ||
    (!empty($_SERVER['HTTP_CF_VISITOR']) && strpos($_SERVER['HTTP_CF_VISITOR'], '"https"') !== false)
) {
    $_SERVER['HTTPS'] = 'on';
    $_SERVER['SERVER_PORT'] = 443;
}
$uri = urldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '/');
$docRoot = $_SERVER['DOCUMENT_ROOT'] ?? __DIR__;
$realDocRoot = realpath($docRoot);
$filePath = realpath($docRoot . $uri);
if ($uri !== '/' && $filePath && $realDocRoot && strpos($filePath, $realDocRoot) === 0) {
    if (is_file($filePath)) {
        return false;
    }
    if (is_dir($filePath) && is_file($filePath . '/index.php')) {
        if (substr($uri, -1) !== '/') {
            $qs = !empty($_SERVER['QUERY_STRING']) ? '?' . $_SERVER['QUERY_STRING'] : '';
            header('Location: ' . $uri . '/' . $qs, true, 301);
            exit;
        }
        return false;
    }
}
require $docRoot . '/index.php';
`;

function getAppsDir() {
  return process.env.APPS_DIR || path.join(os.homedir(), "apps");
}

function getUsedPortsFromApps(appsDir) {
  const used = new Set(RESERVED_PORTS);
  if (!fs.existsSync(appsDir)) return used;
  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const meta = JSON.parse(
        fs.readFileSync(path.join(appsDir, entry.name, ".ratel-deploy.json"), "utf8")
      );
      if (Number.isFinite(meta?.port)) used.add(meta.port);
    } catch {
      if (entry.name === "wa-bot") used.add(7860);
    }
  }
  return used;
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once("error", () => resolve(false));
    tester.once("listening", () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, "0.0.0.0");
  });
}

function isLocalPortOpen(port) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: "127.0.0.1", port, timeout: 500 });
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
    sock.once("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

async function allocatePort(appName, requestedPort, appsDir = getAppsDir()) {
  if (requestedPort !== null && requestedPort !== undefined && requestedPort !== "" && requestedPort !== "auto") {
    const p = parseInt(String(requestedPort), 10);
    if (!Number.isFinite(p) || p < 1025 || p > 65535) {
      return { ok: false, status: 400, error: "Port must be between 1025 and 65535" };
    }
    if (RESERVED_PORTS.has(p)) {
      return { ok: false, status: 400, error: `Port ${p} is reserved by Ratel Cell core services` };
    }
    return { ok: true, port: p };
  }

  const existingMetaPath = path.join(appsDir, appName, ".ratel-deploy.json");
  try {
    const existing = JSON.parse(fs.readFileSync(existingMetaPath, "utf8"));
    if (Number.isFinite(existing?.port) && !RESERVED_PORTS.has(existing.port)) {
      return { ok: true, port: existing.port };
    }
  } catch {
    // new app
  }

  const used = getUsedPortsFromApps(appsDir);
  for (let port = 4100; port <= 4999; port++) {
    if (used.has(port)) continue;
    // eslint-disable-next-line no-await-in-loop
    if (await isPortFree(port)) {
      return { ok: true, port };
    }
  }
  return { ok: false, status: 500, error: "No free port available in range 4100-4999" };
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
      error: "Project name must be 2-32 lowercase letters, digits, or hyphens (e.g. my-app)",
    };
  }
  if (PROTECTED_APPS.has(name)) {
    return {
      ok: false,
      status: 403,
      error: `Protected system app '${name}' cannot be overwritten via web deployer`,
    };
  }

  const rawTarget = String(body.target || body.mode || "auto").trim().toLowerCase();
  const target = ALLOWED_TARGETS.has(rawTarget) ? rawTarget : "auto";

  const stack = String(body.stack || "auto").trim().toLowerCase();
  if (!ALLOWED_STACKS.has(stack)) {
    return { ok: false, status: 400, error: `Unsupported stack '${stack}'` };
  }

  const rawPort = body.port;
  if (rawPort !== undefined && rawPort !== null && rawPort !== "" && rawPort !== "auto") {
    const port = parseInt(String(rawPort), 10);
    if (!Number.isFinite(port) || port < 1025 || port > 65535) {
      return { ok: false, status: 400, error: "Port must be between 1025 and 65535" };
    }
    if (RESERVED_PORTS.has(port)) {
      return { ok: false, status: 400, error: `Port ${port} is reserved by Ratel Cell core services` };
    }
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
    const outDirCheck = validateSafeRelDir(body.outputDir ?? body.output_dir ?? "", "output directory");
    if (!outDirCheck.ok) return { ok: false, status: 400, error: outDirCheck.error };
    const healthCheckPath = validateHealthPath(body.healthPath ?? body.health_path ?? "/");
    if (!healthCheckPath.ok) return { ok: false, status: 400, error: healthCheckPath.error };
    const instCmd = parseSafeCommand(body.installCmd ?? body.install_cmd ?? "");
    if (!instCmd.ok) return { ok: false, status: 400, error: `Install command: ${instCmd.error}` };
    const bldCmd = parseSafeCommand(body.buildCmd ?? body.build_cmd ?? "");
    if (!bldCmd.ok) return { ok: false, status: 400, error: `Build command: ${bldCmd.error}` };
    const stCmd = parseSafeCommand(body.startCmd ?? body.start_cmd ?? "");
    if (!stCmd.ok) return { ok: false, status: 400, error: `Start command: ${stCmd.error}` };

    return {
      ok: true,
      config: {
        name,
        target,
        stack,
        port: rawPort ?? "auto",
        source,
        repoUrl,
        branch,
        subdir,
        gitToken: String(body.gitToken || "").trim(),
        entry: String(body.entry || "").trim(),
        envText: String(body.envText || ""),
        description: String(body.description || "").trim().slice(0, 240),
        installCmd: instCmd.raw,
        buildCmd: bldCmd.raw,
        outputDir: outDirCheck.value,
        startCmd: stCmd.raw,
        healthPath: healthCheckPath.value,
        autoExpose: body.autoExpose !== undefined ? Boolean(body.autoExpose) : body.auto_expose !== undefined ? Boolean(body.auto_expose) : true,
        skipTunnel: Boolean(body.skipTunnel),
      },
    };
  }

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
      target,
      stack,
      port: rawPort ?? "auto",
      source,
      archiveName,
      archiveBase64,
      files,
      subdir: String(body.subdir || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
      entry: String(body.entry || "").trim(),
      envText: String(body.envText || ""),
      description: String(body.description || "").trim().slice(0, 240),
      installCmd: "",
      buildCmd: "",
      outputDir: "",
      startCmd: "",
      healthPath: "/",
      autoExpose: body.autoExpose !== undefined ? Boolean(body.autoExpose) : true,
      skipTunnel: Boolean(body.skipTunnel),
    },
  };
}

function stripAnsi(text) {
  return String(text || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
}

function redactSecret(text, secret) {
  const clean = stripAnsi(text);
  if (!secret) return clean;
  return clean.split(secret).join("[REDACTED]");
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

function hasBinary(bin) {
  try {
    execFileSync("sh", ["-c", `command -v ${bin}`], { timeout: 3000, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function installAptPackages(pkgs, logs) {
  if (!pkgs.length || process.platform === "win32") return { ok: true };
  logs.push(`[runtime] Installing Termux packages: ${pkgs.join(", ")}...`);
  const upd = runStep("apt-get", ["update", "-y"], {
    env: { DEBIAN_FRONTEND: "noninteractive" },
    timeout: 180000,
  });
  if (!upd.ok) return { ok: false, error: `apt-get update failed: ${upd.output}` };
  const inst = runStep(
    "apt-get",
    ["install", "-y", "-o", "Dpkg::Options::=--force-confold", ...pkgs],
    { env: { DEBIAN_FRONTEND: "noninteractive" }, timeout: 600000 }
  );
  if (!inst.ok) return { ok: false, error: `Failed to install ${pkgs.join(", ")}: ${inst.output}` };
  logs.push(`[runtime] Installed: ${pkgs.join(", ")}`);
  return { ok: true };
}

function ensureRuntime(stack, logs) {
  const spec = RUNTIME_PKG_MAP[stack];
  if (!spec) return { ok: true };
  if (hasBinary(spec.bin)) {
    logs.push(`[runtime] ${spec.bin} already available`);
    return { ok: true };
  }
  if (process.platform === "win32") {
    return { ok: false, error: `Runtime '${spec.bin}' is not installed locally` };
  }
  return installAptPackages(spec.pkgs, logs);
}

function isWordPressProject(appDir) {
  if (!appDir || !fs.existsSync(appDir)) return false;
  const hasLogin = fs.existsSync(path.join(appDir, "wp-login.php"));
  if (!hasLogin) return false;
  return (
    fs.existsSync(path.join(appDir, "wp-includes", "version.php")) ||
    fs.existsSync(path.join(appDir, "wp-config-sample.php")) ||
    fs.existsSync(path.join(appDir, "wp-config.php"))
  );
}

function parseWpConfigCreds(wpConfigContent) {
  const extract = (key) => {
    const m = wpConfigContent.match(
      new RegExp(`define\\(\\s*['"]${key}['"]\\s*,\\s*['"]([^'"]*)['"]\\s*\\)`)
    );
    return m ? m[1] : "";
  };
  return {
    dbName: extract("DB_NAME"),
    dbUser: extract("DB_USER"),
    dbPassword: extract("DB_PASSWORD"),
    dbHost: extract("DB_HOST"),
  };
}

async function ensureTermuxMariaDb(logs) {
  if (await isLocalPortOpen(3306)) {
    logs.push("[wordpress] MariaDB/MySQL already listening on :3306");
    return { ok: true };
  }
  if (process.platform === "win32") {
    return { ok: false, error: "MariaDB :3306 is not running locally" };
  }
  if (!hasBinary("mariadbd") && !hasBinary("mysqld")) {
    const pkgRes = installAptPackages(["mariadb"], logs);
    if (!pkgRes.ok) return pkgRes;
  }
  const prefix = process.env.PREFIX || "/data/data/com.termux/files/usr";
  const dataDir = path.join(prefix, "var", "lib", "mysql");
  if (!fs.existsSync(path.join(dataDir, "mysql"))) {
    const initBin = hasBinary("mariadb-install-db") ? "mariadb-install-db" : "mysql_install_db";
    logs.push("[wordpress] Initializing MariaDB data directory...");
    const initRes = runStep(initBin, [`--datadir=${dataDir}`], { timeout: 120000 });
    if (!initRes.ok) {
      return { ok: false, error: `MariaDB init failed: ${initRes.output}` };
    }
  }
  const daemonBin = hasBinary("mariadbd-safe")
    ? "mariadbd-safe"
    : hasBinary("mariadbd")
      ? "mariadbd"
      : "mysqld_safe";
  logs.push(`[wordpress] Starting MariaDB daemon (${daemonBin}) on 127.0.0.1:3306...`);
  try {
    const child = spawn(daemonBin, [`--datadir=${dataDir}`, "--bind-address=127.0.0.1", "--port=3306"], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  } catch (err) {
    return { ok: false, error: `Failed to start MariaDB: ${err.message}` };
  }
  for (let i = 0; i < 30; i += 1) {
    if (await isLocalPortOpen(3306)) {
      logs.push("[wordpress] MariaDB is ready on :3306");
      return { ok: true };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, error: "MariaDB did not open port 3306 within 15s" };
}

function provisionWordPressDatabase(appName, appDir, logs) {
  const wpConfigPath = path.join(appDir, "wp-config.php");
  const slug = String(appName || "wordpress")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .slice(0, 32);
  let dbName = `wp_${slug}`;
  let dbUser = `wp_${slug.slice(0, 24)}`;
  let dbPassword = crypto.randomBytes(18).toString("base64url");
  let reuseExisting = false;

  if (fs.existsSync(wpConfigPath)) {
    const existing = parseWpConfigCreds(fs.readFileSync(wpConfigPath, "utf8"));
    if (
      existing.dbName &&
      existing.dbName !== "database_name_here" &&
      existing.dbUser &&
      existing.dbUser !== "username_here" &&
      existing.dbPassword &&
      existing.dbPassword !== "password_here"
    ) {
      dbName = existing.dbName.replace(/[^a-zA-Z0-9_]/g, "_");
      dbUser = existing.dbUser.replace(/[^a-zA-Z0-9_]/g, "_");
      dbPassword = existing.dbPassword;
      reuseExisting = true;
    }
  }

  const clientBin = hasBinary("mariadb") ? "mariadb" : hasBinary("mysql") ? "mysql" : "";
  if (clientBin && process.platform !== "win32") {
    const safeSqlPass = dbPassword.replace(/['\\]/g, "");
    const sql = [
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
      `CREATE USER IF NOT EXISTS '${dbUser}'@'127.0.0.1' IDENTIFIED BY '${safeSqlPass}';`,
      `CREATE USER IF NOT EXISTS '${dbUser}'@'localhost' IDENTIFIED BY '${safeSqlPass}';`,
      `GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'127.0.0.1';`,
      `GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'localhost';`,
      "FLUSH PRIVILEGES;",
    ].join("\n");

    let provisioned = false;
    for (const args of [["-u", "root"], []]) {
      try {
        execFileSync(clientBin, args, {
          input: sql,
          encoding: "utf8",
          timeout: 15000,
          stdio: ["pipe", "pipe", "pipe"],
        });
        provisioned = true;
        break;
      } catch {
        // try next auth method
      }
    }
    if (provisioned) {
      logs.push(`[wordpress] Database '${dbName}' and user '${dbUser}' provisioned`);
    } else {
      logs.push(`[wordpress] Could not auto-provision DB via ${clientBin}; configure via wp-config or setup wizard if needed`);
    }
  }

  return { dbName, dbUser, dbPassword, dbHost: "127.0.0.1", reuseExisting };
}

function buildDefaultWpConfigTemplate() {
  return `<?php
define( 'DB_NAME', 'database_name_here' );
define( 'DB_USER', 'username_here' );
define( 'DB_PASSWORD', 'password_here' );
define( 'DB_HOST', '127.0.0.1' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );

define( 'AUTH_KEY',         'put your unique phrase here' );
define( 'SECURE_AUTH_KEY',  'put your unique phrase here' );
define( 'LOGGED_IN_KEY',    'put your unique phrase here' );
define( 'NONCE_KEY',        'put your unique phrase here' );
define( 'AUTH_SALT',        'put your unique phrase here' );
define( 'SECURE_AUTH_SALT', 'put your unique phrase here' );
define( 'LOGGED_IN_SALT',   'put your unique phrase here' );
define( 'NONCE_SALT',       'put your unique phrase here' );

$table_prefix = 'wp_';

if ( ! defined( 'WP_DEBUG' ) ) {
\tdefine( 'WP_DEBUG', false );
}

/* That's all, stop editing! Happy publishing. */
if ( ! defined( 'ABSPATH' ) ) {
\tdefine( 'ABSPATH', __DIR__ . '/' );
}
require_once ABSPATH . 'wp-settings.php';
`;
}

function ensureWpConfig(appDir, dbCreds, logs = []) {
  const wpConfigPath = path.join(appDir, "wp-config.php");
  const samplePath = path.join(appDir, "wp-config-sample.php");
  let content = "";
  let created = false;

  if (fs.existsSync(wpConfigPath)) {
    content = fs.readFileSync(wpConfigPath, "utf8");
  } else {
    created = true;
    content = fs.existsSync(samplePath)
      ? fs.readFileSync(samplePath, "utf8")
      : buildDefaultWpConfigTemplate();
  }

  if (dbCreds && !dbCreds.reuseExisting) {
    content = content
      .replace(/(['"]DB_NAME['"]\s*,\s*['"])database_name_here(['"])/, `$1${dbCreds.dbName}$2`)
      .replace(/(['"]DB_USER['"]\s*,\s*['"])username_here(['"])/, `$1${dbCreds.dbUser}$2`)
      .replace(/(['"]DB_PASSWORD['"]\s*,\s*['"])password_here(['"])/, `$1${dbCreds.dbPassword}$2`)
      .replace(/(['"]DB_HOST['"]\s*,\s*['"])localhost(['"])/, `$1${dbCreds.dbHost || "127.0.0.1"}$2`);
  }

  while (content.includes("'put your unique phrase here'") || content.includes('"put your unique phrase here"')) {
    const salt = crypto.randomBytes(32).toString("hex");
    content = content.replace(/(['"])put your unique phrase here\1/, `'${salt}'`);
  }

  if (!content.includes("ratel-wp-proxy-config")) {
    const proxyBlock = [
      "// ratel-wp-proxy-config",
      "if (",
      "    (!empty($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower($_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https') ||",
      "    (!empty($_SERVER['HTTP_CF_VISITOR']) && strpos($_SERVER['HTTP_CF_VISITOR'], '\"https\"') !== false)",
      ") {",
      "    $_SERVER['HTTPS'] = 'on';",
      "}",
      "if (!empty($_SERVER['HTTP_HOST'])) {",
      "    $ratelScheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';",
      "    if (!defined('WP_HOME')) define('WP_HOME', $ratelScheme . '://' . $_SERVER['HTTP_HOST']);",
      "    if (!defined('WP_SITEURL')) define('WP_SITEURL', $ratelScheme . '://' . $_SERVER['HTTP_HOST']);",
      "}",
      "if (!defined('FS_METHOD')) define('FS_METHOD', 'direct');",
      "",
    ].join("\n");

    const marker = "/* That's all, stop editing!";
    const reqMarker = "require_once ABSPATH . 'wp-settings.php';";
    if (content.includes(marker)) {
      content = content.replace(marker, `${proxyBlock}${marker}`);
    } else if (content.includes(reqMarker)) {
      content = content.replace(reqMarker, `${proxyBlock}${reqMarker}`);
    } else {
      content = content.trimEnd() + "\n" + proxyBlock;
    }
    logs.push("[wordpress] Injected Cloudflare HTTPS + dynamic host config into wp-config.php");
  }

  fs.writeFileSync(wpConfigPath, content, "utf8");
  if (created) {
    logs.push("[wordpress] Generated wp-config.php with database credentials and security salts");
  }
  return { ok: true, created, path: wpConfigPath };
}

function resolveTargetSubdir(sourceRoot, target = "auto", requestedSubdir = "") {
  if (requestedSubdir) {
    const sub = path.resolve(sourceRoot, requestedSubdir);
    if (!sub.startsWith(path.resolve(sourceRoot) + path.sep) || !fs.existsSync(sub)) {
      return { ok: false, error: `Subdirectory '${requestedSubdir}' not found in source` };
    }
    return { ok: true, dir: sub, autoSubdir: requestedSubdir };
  }

  const has = (rel) => fs.existsSync(path.join(sourceRoot, rel));

  if (target === "backend") {
    const rootLooksBackend =
      has("server.js") ||
      has("index.js") ||
      has("go.mod") ||
      has("Cargo.toml") ||
      has("requirements.txt") ||
      has("manage.py") ||
      has("main.py") ||
      has("app.py");
    if (!rootLooksBackend) {
      for (const cand of BACKEND_SUBDIR_CANDIDATES) {
        const p = path.join(sourceRoot, cand);
        if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
          return { ok: true, dir: p, autoSubdir: cand };
        }
      }
    }
  } else if (target === "frontend") {
    const rootLooksFrontend =
      has("index.html") || has("vite.config.ts") || has("vite.config.js") || has("dist/index.html");
    if (!rootLooksFrontend) {
      for (const cand of FRONTEND_SUBDIR_CANDIDATES) {
        const p = path.join(sourceRoot, cand);
        if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
          return { ok: true, dir: p, autoSubdir: cand };
        }
      }
    }
  }

  return { ok: true, dir: sourceRoot, autoSubdir: null };
}

function detectStack(appDir, requestedStack = "auto", target = "auto") {
  if (requestedStack && requestedStack !== "auto") return requestedStack;
  if (target === "frontend") return "node-frontend";

  const has = (rel) => fs.existsSync(path.join(appDir, rel));

  if (has("go.mod") || has("main.go")) return "go";
  if (has("Cargo.toml")) return "rust";
  if (has("composer.json") || has("index.php") || has("public/index.php")) return "php";
  if (
    has("requirements.txt") ||
    has("pyproject.toml") ||
    has("manage.py") ||
    has("app.py") ||
    has("main.py") ||
    has("server.py")
  ) {
    return "python";
  }

  if (target === "backend") {
    return "node-backend";
  }

  if (has("package.json")) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      const hasBackendDeps = Boolean(
        deps.express || deps.fastify || deps.koa || deps.hono || deps["@nestjs/core"] || deps.next
      );
      const hasFrontendSignal = Boolean(
        deps.vite || deps["@vitejs/plugin-react"] || deps.astro || deps.svelte || has("vite.config.ts") || has("vite.config.js")
      );
      if (hasFrontendSignal && !hasBackendDeps && !has("server.js")) {
        return "node-frontend";
      }
      if (!pkg.scripts?.start && pkg.scripts?.build && !has("server.js") && !has("index.js")) {
        return "node-frontend";
      }
      return "node-backend";
    } catch {
      return "node-backend";
    }
  }

  if (has("dist/index.html") || has("build/index.html") || has("public/index.html") || has("index.html")) {
    return "node-frontend";
  }

  return "node-backend";
}

function copyDirRecursive(src, dest, skipNames = new Set([".git", "node_modules", ".venv"])) {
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

function detectNodePackageManager(appDir) {
  if (fs.existsSync(path.join(appDir, "pnpm-lock.yaml")) && hasBinary("pnpm")) return "pnpm";
  if (fs.existsSync(path.join(appDir, "yarn.lock")) && hasBinary("yarn")) return "yarn";
  return "npm";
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
  for (const fallback of [
    "dist/server.js",
    "dist/index.js",
    "dist/main.js",
    "build/index.js",
    "server.js",
    "index.js",
    "app.js",
    "src/server.js",
    "src/index.js",
  ]) {
    if (fs.existsSync(path.join(appDir, fallback))) return fallback;
  }
  return null;
}

function detectPythonEntry(appDir, requestedEntry) {
  if (requestedEntry) return requestedEntry.replace(/\\/g, "/").replace(/^\/+/, "");
  for (const f of ["main.py", "app.py", "server.py", "src/main.py", "src/app.py"]) {
    if (fs.existsSync(path.join(appDir, f))) return f;
  }
  return null;
}

function detectDjangoWsgi(appDir) {
  if (!fs.existsSync(path.join(appDir, "manage.py"))) return null;
  for (const entry of fs.readdirSync(appDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (fs.existsSync(path.join(appDir, entry.name, "wsgi.py"))) {
      return `${entry.name}.wsgi:application`;
    }
  }
  return null;
}

function detectGoPackageTarget(appDir) {
  if (fs.existsSync(path.join(appDir, "main.go"))) return ".";
  const cmdDir = path.join(appDir, "cmd");
  if (fs.existsSync(cmdDir)) {
    for (const ent of fs.readdirSync(cmdDir, { withFileTypes: true })) {
      if (ent.isDirectory() && fs.existsSync(path.join(cmdDir, ent.name, "main.go"))) {
        return `./cmd/${ent.name}`;
      }
    }
  }
  return ".";
}

function planPythonRequirements(reqContent) {
  const aptPackages = new Set();
  const pipLines = [];
  const skippedForApt = [];
  const warnings = [];

  for (const rawLine of String(reqContent || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const normalized = line.toLowerCase().replace(/\s+/g, "");
    if (/^opencv-python/.test(normalized)) {
      warnings.push(`Package '${line}' has no prebuilt Android/Termux wheel; consider Pillow/numpy on ARM Android.`);
    }
    let skipPip = false;
    for (const rule of TERMUX_PY_APT_MAP) {
      if (rule.match.test(normalized)) {
        for (const p of rule.apt) aptPackages.add(p);
        if (rule.skipPip) {
          skipPip = true;
          skippedForApt.push(line);
        }
      }
    }
    if (!skipPip) pipLines.push(line);
  }
  return {
    aptPackages: Array.from(aptPackages),
    pipLines,
    skippedForApt,
    warnings,
  };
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

function detectRustBinaryName(appDir) {
  try {
    const cargo = fs.readFileSync(path.join(appDir, "Cargo.toml"), "utf8");
    const m = cargo.match(/^\s*name\s*=\s*"([^"]+)"/m);
    if (m && fs.existsSync(path.join(appDir, "target", "release", m[1]))) {
      return m[1];
    }
  } catch {
    // ignore
  }
  const relDir = path.join(appDir, "target", "release");
  if (fs.existsSync(relDir)) {
    for (const ent of fs.readdirSync(relDir, { withFileTypes: true })) {
      if (ent.isFile() && !ent.name.includes(".")) return ent.name;
    }
  }
  return null;
}

function readDeployMeta(appDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(appDir, ".ratel-deploy.json"), "utf8"));
  } catch {
    return null;
  }
}

function writeDeployMeta(appDir, meta) {
  fs.writeFileSync(path.join(appDir, ".ratel-deploy.json"), JSON.stringify(meta, null, 2), "utf8");
}

function getGitCommitInfo(dir) {
  const hash = runStep("git", ["rev-parse", "--short", "HEAD"], { cwd: dir, timeout: 5000 });
  const msg = runStep("git", ["log", "-1", "--pretty=%s"], { cwd: dir, timeout: 5000 });
  return {
    commit_hash: hash.ok ? hash.output : null,
    commit_message: msg.ok ? msg.output : null,
  };
}

function exposeAppTunnel(name, port, logs = []) {
  const tunnelKey = String(name || "").replace(/-/g, "_");
  if (!hasBinary("ratel-tunnel")) {
    return { ok: false, publicUrl: null };
  }
  logs.push(`[tunnel] Exposing '${name}' (:${port}) via Cloudflare Tunnel...`);
  const res = runStep("ratel-tunnel", ["expose", tunnelKey, String(port)], { timeout: 45000 });
  if (!res.ok) {
    logs.push(`[tunnel] Warning: auto-expose did not finish (${res.output})`);
    return { ok: false, publicUrl: null };
  }
  const match = res.output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  let publicUrl = match ? match[0] : null;
  if (!publicUrl) {
    const tunnelFile = process.env.TUNNEL_FILE || "/sdcard/Server/TUNNEL_URLS.json";
    try {
      const data = JSON.parse(fs.readFileSync(tunnelFile, "utf8"));
      publicUrl = data?.tunnels?.[tunnelKey]?.public_url || null;
    } catch {
      // ignore
    }
  }
  if (publicUrl) {
    logs.push(`[tunnel] Public URL live: ${publicUrl}`);
  }
  return { ok: Boolean(publicUrl), publicUrl };
}

function exposeExistingApp(name) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean)) {
    return { ok: false, status: 400, error: "Invalid project name" };
  }
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, clean);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep) || !fs.existsSync(appDir)) {
    return { ok: false, status: 404, error: `Project '${clean}' not found` };
  }
  const meta = readDeployMeta(appDir);
  const port = meta?.port || (clean === "wa-bot" ? 7860 : clean === "server-monitor" ? 3000 : null);
  if (!port) {
    return { ok: false, status: 400, error: "Project has no configured port" };
  }
  const logs = new TimestampedLogBuffer();
  const res = exposeAppTunnel(clean, port, logs);
  if (!res.publicUrl) {
    return { ok: false, status: 500, error: "Could not obtain Cloudflare Tunnel URL", logs };
  }
  return { ok: true, public_url: res.publicUrl, logs };
}

function findTunnelForApp(name, port, tunnels = []) {
  const norm = String(name || "").replace(/-/g, "_");
  for (const t of tunnels) {
    if (!t) continue;
    if (t.service === name || t.service === norm || (port && Number(t.port) === Number(port))) {
      return t.public_url || null;
    }
  }
  return null;
}

function listDeployedApps(pm2List = [], tunnels = []) {
  const appsDir = getAppsDir();
  const pm2Map = new Map(pm2List.map((p) => [p.name, p]));
  const result = [];
  if (!fs.existsSync(appsDir)) return result;

  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const appDir = path.join(appsDir, name);
    const meta = readDeployMeta(appDir);
    const pm2Proc = pm2Map.get(name);
    const port = meta?.port || (name === "wa-bot" ? 7860 : name === "server-monitor" ? 3000 : null);
    const pm2Status = pm2Proc?.status || "not-running";
    const deployStatus =
      meta?.status ||
      (pm2Status === "online" ? "ready" : pm2Status === "errored" ? "failed" : "ready");

    result.push({
      name,
      protected: PROTECTED_APPS.has(name),
      mode: meta?.stack || meta?.mode || (name === "tunnel-manager" ? "system" : "node-backend"),
      stack: meta?.stack || meta?.mode || (name === "tunnel-manager" ? "system" : "node-backend"),
      target: meta?.target || "auto",
      port,
      source: meta?.source || "manual",
      repo_url: meta?.repo_url || null,
      branch: meta?.branch || "main",
      subdir: meta?.subdir || "",
      entry: meta?.entry || "",
      description: meta?.description || "",
      install_cmd: meta?.install_cmd || "",
      build_cmd: meta?.build_cmd || "",
      output_dir: meta?.output_dir || "",
      start_cmd: meta?.start_cmd || "",
      health_path: meta?.health_path || "/",
      auto_expose: meta?.auto_expose !== undefined ? Boolean(meta.auto_expose) : true,
      commit_hash: meta?.commit_hash || null,
      commit_message: meta?.commit_message || null,
      status: pm2Status === "online" ? "ready" : deployStatus,
      last_error: meta?.last_error || null,
      health_check: meta?.health_check || null,
      deployed_at: meta?.deployed_at || null,
      pm2_status: pm2Status,
      pid: pm2Proc?.pid || 0,
      cpu: pm2Proc?.cpu ?? 0,
      mem_mb: pm2Proc?.mem_mb ?? 0,
      restarts: pm2Proc?.restarts ?? 0,
      uptime_sec: pm2Proc?.uptime_sec ?? 0,
      public_url: findTunnelForApp(name, port, tunnels),
    });
  }
  return result.sort((a, b) => Number(b.protected) - Number(a.protected) || a.name.localeCompare(b.name));
}

function getAppDetail(name, pm2List = [], tunnels = [], includeEnv = false) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean)) {
    return { ok: false, status: 400, error: "Invalid app name" };
  }
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, clean);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep) || !fs.existsSync(appDir)) {
    return { ok: false, status: 404, error: `Project '${clean}' not found` };
  }

  const apps = listDeployedApps(pm2List, tunnels);
  const summary = apps.find((a) => a.name === clean);
  const meta = readDeployMeta(appDir) || {};

  let envText = null;
  if (includeEnv && !PROTECTED_APPS.has(clean)) {
    const envPath = path.join(appDir, ".env");
    envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  }

  return {
    ok: true,
    project: {
      ...summary,
      last_logs: Array.isArray(meta.last_logs) ? meta.last_logs : [],
      deployments: Array.isArray(meta.deployments) ? meta.deployments : [],
      health_check: meta.health_check || null,
      env_text: envText,
      expose_cmd: summary?.port ? `ratel-tunnel expose ${clean.replace(/-/g, "_")} ${summary.port}` : null,
    },
  };
}

async function updateAppConfig(name, body) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean)) {
    return { ok: false, status: 400, error: "Invalid project name" };
  }
  if (PROTECTED_APPS.has(clean)) {
    return { ok: false, status: 403, error: `Protected system app '${clean}' cannot be modified` };
  }

  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, clean);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep) || !fs.existsSync(appDir)) {
    return { ok: false, status: 404, error: `Project '${clean}' not found` };
  }

  const existing = readDeployMeta(appDir) || { name: clean, source: "manual" };

  let nextPort = existing.port || null;
  if (body.port !== undefined && body.port !== null && body.port !== "" && body.port !== "auto") {
    const p = parseInt(String(body.port), 10);
    if (!Number.isFinite(p) || p < 1025 || p > 65535) {
      return { ok: false, status: 400, error: "Port must be between 1025 and 65535" };
    }
    if (RESERVED_PORTS.has(p)) {
      return { ok: false, status: 400, error: `Port ${p} is reserved` };
    }
    nextPort = p;
  } else if (body.port === "auto" || body.port === "") {
    const alloc = await allocatePort(clean, "auto", appsDir);
    if (alloc.ok) nextPort = alloc.port;
  }

  const nextStack =
    body.stack && ALLOWED_STACKS.has(String(body.stack)) ? String(body.stack) : existing.stack || "auto";
  const nextTarget =
    body.target && ALLOWED_TARGETS.has(String(body.target)) ? String(body.target) : existing.target || "auto";
  const nextBranch = body.branch !== undefined ? String(body.branch).trim() : existing.branch || "main";
  if (nextBranch && !BRANCH_RE.test(nextBranch)) {
    return { ok: false, status: 400, error: "Invalid branch name" };
  }
  const nextSubdir =
    body.subdir !== undefined
      ? String(body.subdir).trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
      : existing.subdir || "";
  if (nextSubdir && (nextSubdir.includes("..") || /[\s"'`$;|&<>]/.test(nextSubdir))) {
    return { ok: false, status: 400, error: "Invalid subdirectory path" };
  }

  const nextRepoUrl =
    body.repoUrl !== undefined ? String(body.repoUrl).trim() : existing.repo_url || null;
  if (nextRepoUrl && !/^https?:\/\/[^\s"'`$;|&<>]+$/.test(nextRepoUrl)) {
    return { ok: false, status: 400, error: "Invalid repository URL" };
  }

  const nextEntry = body.entry !== undefined ? String(body.entry).trim() : existing.entry || "";
  const nextDesc =
    body.description !== undefined
      ? String(body.description).trim().slice(0, 240)
      : existing.description || "";

  const outDirCheck = validateSafeRelDir(
    body.output_dir !== undefined ? body.output_dir : body.outputDir !== undefined ? body.outputDir : existing.output_dir || "",
    "output directory"
  );
  if (!outDirCheck.ok) return { ok: false, status: 400, error: outDirCheck.error };

  const healthPathCheck = validateHealthPath(
    body.health_path !== undefined ? body.health_path : body.healthPath !== undefined ? body.healthPath : existing.health_path || "/"
  );
  if (!healthPathCheck.ok) return { ok: false, status: 400, error: healthPathCheck.error };

  const instCmdCheck = parseSafeCommand(
    body.install_cmd !== undefined ? body.install_cmd : body.installCmd !== undefined ? body.installCmd : existing.install_cmd || ""
  );
  if (!instCmdCheck.ok) return { ok: false, status: 400, error: `Install command: ${instCmdCheck.error}` };

  const bldCmdCheck = parseSafeCommand(
    body.build_cmd !== undefined ? body.build_cmd : body.buildCmd !== undefined ? body.buildCmd : existing.build_cmd || ""
  );
  if (!bldCmdCheck.ok) return { ok: false, status: 400, error: `Build command: ${bldCmdCheck.error}` };

  const startCmdCheck = parseSafeCommand(
    body.start_cmd !== undefined ? body.start_cmd : body.startCmd !== undefined ? body.startCmd : existing.start_cmd || ""
  );
  if (!startCmdCheck.ok) return { ok: false, status: 400, error: `Start command: ${startCmdCheck.error}` };

  const nextAutoExpose =
    body.auto_expose !== undefined
      ? Boolean(body.auto_expose)
      : body.autoExpose !== undefined
      ? Boolean(body.autoExpose)
      : existing.auto_expose !== undefined
      ? Boolean(existing.auto_expose)
      : true;

  if (typeof body.envText === "string") {
    const cleaned = body.envText.trim();
    const envPath = path.join(appDir, ".env");
    if (cleaned) {
      fs.writeFileSync(envPath, cleaned + "\n", { encoding: "utf8", mode: 0o600 });
    } else if (fs.existsSync(envPath)) {
      fs.rmSync(envPath, { force: true });
    }
  }

  const updated = {
    ...existing,
    name: clean,
    port: nextPort,
    stack: nextStack,
    mode: nextStack,
    target: nextTarget,
    branch: nextBranch,
    subdir: nextSubdir,
    entry: nextEntry,
    description: nextDesc,
    install_cmd: instCmdCheck.raw,
    build_cmd: bldCmdCheck.raw,
    output_dir: outDirCheck.value,
    start_cmd: startCmdCheck.raw,
    health_path: healthPathCheck.value,
    auto_expose: nextAutoExpose,
    repo_url: nextRepoUrl,
    updated_at: new Date().toISOString(),
  };
  writeDeployMeta(appDir, updated);
  return { ok: true, project: updated };
}

async function getAppPreview(name) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean)) {
    return { ok: false, status: 400, error: "Invalid app name" };
  }
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, clean);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep) || !fs.existsSync(appDir)) {
    return { ok: false, status: 404, error: `Project '${clean}' not found` };
  }
  const meta = readDeployMeta(appDir) || {};
  const port = meta?.port || (clean === "wa-bot" ? 7860 : clean === "server-monitor" ? 3000 : null);
  if (!port) {
    return {
      ok: true,
      preview: {
        reachable: false,
        http_status: 0,
        latency_ms: 0,
        content_type: "",
        is_html: false,
        frame_allowed: false,
        title: "",
        description: "",
        snippet: "",
        warnings: ["No HTTP port configured for this service"],
        checked_at: new Date().toISOString(),
      },
    };
  }
  const preview = await probeAppPreview(port, meta.health_path || "/");
  return { ok: true, preview };
}

async function redeployApp(name, overrides = {}) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean)) {
    return { ok: false, status: 400, error: "Invalid project name" };
  }
  if (PROTECTED_APPS.has(clean)) {
    return { ok: false, status: 403, error: `Protected system app '${clean}' cannot be redeployed via web` };
  }
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, clean);
  const meta = readDeployMeta(appDir);
  if (!meta?.repo_url) {
    return {
      ok: false,
      status: 400,
      error: "Project has no saved GitHub repository URL. Upload a new archive/folder or set repo URL in Settings.",
    };
  }
  return executeDeploy({
    name: clean,
    source: "github",
    repoUrl: meta.repo_url,
    branch: overrides.branch ?? meta.branch ?? "",
    subdir: overrides.subdir ?? meta.subdir ?? "",
    stack: overrides.stack ?? meta.stack ?? "auto",
    target: overrides.target ?? meta.target ?? "auto",
    port: overrides.port ?? meta.port ?? "auto",
    entry: overrides.entry ?? meta.entry ?? "",
    description: overrides.description ?? meta.description ?? "",
    installCmd: overrides.installCmd ?? meta.install_cmd ?? "",
    buildCmd: overrides.buildCmd ?? meta.build_cmd ?? "",
    outputDir: overrides.outputDir ?? meta.output_dir ?? "",
    startCmd: overrides.startCmd ?? meta.start_cmd ?? "",
    healthPath: overrides.healthPath ?? meta.health_path ?? "/",
    autoExpose: overrides.autoExpose ?? (meta.auto_expose !== undefined ? meta.auto_expose : true),
    gitToken: overrides.gitToken || "",
    skipTunnel: Boolean(overrides.skipTunnel) || meta.auto_expose === false,
  });
}

function runAppAction(name, action) {
  const clean = String(name || "").trim().toLowerCase();
  if (!SLUG_RE.test(clean) || clean === "tunnel-manager") {
    return { ok: false, status: 400, error: "Invalid service name" };
  }
  if (!["start", "stop", "restart"].includes(action)) {
    return { ok: false, status: 400, error: "Invalid action (use start, stop, or restart)" };
  }
  if (PROTECTED_APPS.has(clean) && action === "stop") {
    return { ok: false, status: 403, error: `Protected core service '${clean}' cannot be stopped from web` };
  }
  const res = runStep("pm2", [action, clean], { timeout: 10000 });
  if (!res.ok) {
    return { ok: false, status: 500, error: res.output || `pm2 ${action} failed` };
  }
  runStep("pm2", ["save"], { timeout: 10000 });
  return { ok: true, service: clean, action, output: res.output };
}

async function executeDeploy(body) {
  const check = validateDeployRequest(body);
  if (!check.ok) return check;

  const cfg = check.config;
  const appsDir = getAppsDir();
  const appDir = path.resolve(appsDir, cfg.name);
  if (!appDir.startsWith(path.resolve(appsDir) + path.sep)) {
    return { ok: false, status: 400, error: "Invalid target directory" };
  }

  const portAlloc = await allocatePort(cfg.name, cfg.port, appsDir);
  if (!portAlloc.ok) return portAlloc;
  const assignedPort = portAlloc.port;

  const logs = new TimestampedLogBuffer();
  const stagingBase = fs.mkdtempSync(path.join(os.tmpdir(), `ratel-deploy-${cfg.name}-`));
  const backupBase = fs.mkdtempSync(path.join(os.tmpdir(), `ratel-backup-${cfg.name}-`));

  let commitInfo = { commit_hash: null, commit_message: null };
  let detectedStack = cfg.stack || "auto";
  let existingHistory = [];
  let healthReport = null;

  const saveOutcomeMeta = (status, errorMsg = null) => {
    try {
      if (!fs.existsSync(appDir)) return null;
      const entryRecord = {
        id: crypto.randomBytes(4).toString("hex"),
        status,
        stack: detectedStack,
        port: assignedPort,
        branch: cfg.branch || "main",
        commit_hash: commitInfo.commit_hash,
        commit_message: commitInfo.commit_message,
        error: errorMsg,
        http_status: healthReport?.http_status ?? null,
        created_at: new Date().toISOString(),
      };
      const deployments = [entryRecord, ...existingHistory].slice(0, 10);
      const meta = {
        name: cfg.name,
        mode: detectedStack,
        stack: detectedStack,
        target: cfg.target || "auto",
        port: assignedPort,
        source: cfg.source,
        repo_url: cfg.source === "github" ? cfg.repoUrl : null,
        branch: cfg.branch || "main",
        subdir: cfg.subdir || "",
        entry: cfg.entry || "",
        description: cfg.description || "",
        install_cmd: cfg.installCmd || "",
        build_cmd: cfg.buildCmd || "",
        output_dir: cfg.outputDir || "",
        start_cmd: cfg.startCmd || "",
        health_path: cfg.healthPath || "/",
        auto_expose: cfg.autoExpose !== undefined ? Boolean(cfg.autoExpose) : true,
        commit_hash: commitInfo.commit_hash,
        commit_message: commitInfo.commit_message,
        status,
        last_error: errorMsg,
        health_check: healthReport,
        last_logs: logs.slice(-150),
        deployments,
        deployed_at: new Date().toISOString(),
      };
      writeDeployMeta(appDir, meta);
      return meta;
    } catch {
      return null;
    }
  };

  try {
    let sourceRoot = stagingBase;
    logs.push(`[1/6] Preparing source (${cfg.source}) for '${cfg.name}' (port :${assignedPort})`);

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
      commitInfo = getGitCommitInfo(stagingBase);
    } else if (cfg.archiveBase64) {
      const extRes = extractArchive(stagingBase, cfg.archiveName, cfg.archiveBase64);
      if (!extRes.ok) return { ok: false, status: 400, error: extRes.error, logs };
      sourceRoot = extRes.extractedRoot;
      logs.push(`Extracted archive ${cfg.archiveName}`);
    } else {
      const writeRes = writeUploadedFiles(stagingBase, cfg.files);
      if (!writeRes.ok) return { ok: false, status: 400, error: writeRes.error, logs };
      logs.push(`Uploaded ${writeRes.count} files (${Math.round(writeRes.totalBytes / 1024)} KB)`);
    }

    const resolvedSub = resolveTargetSubdir(sourceRoot, cfg.target, cfg.subdir);
    if (!resolvedSub.ok) {
      return { ok: false, status: 400, error: resolvedSub.error, logs };
    }
    sourceRoot = resolvedSub.dir;
    if (resolvedSub.autoSubdir) {
      logs.push(`Using directory: ${resolvedSub.autoSubdir}`);
    }

    // Preserve .env, auth_info, SQLite db, and deployment history across redeploys
    fs.mkdirSync(appsDir, { recursive: true });
    const preserved = [];
    if (fs.existsSync(appDir)) {
      const prevMeta = readDeployMeta(appDir);
      if (Array.isArray(prevMeta?.deployments)) {
        existingHistory = prevMeta.deployments;
      }
      for (const keep of [".env", "auth_info", "database/database.sqlite", "wp-content", "wp-config.php"]) {
        const p = path.join(appDir, keep);
        if (fs.existsSync(p)) {
          const b = path.join(backupBase, keep);
          fs.mkdirSync(path.dirname(b), { recursive: true });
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
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (fs.statSync(b).isDirectory()) {
        copyDirRecursive(b, dest, new Set());
      } else {
        fs.copyFileSync(b, dest);
      }
    }
    if (preserved.length) logs.push(`Preserved existing: ${preserved.join(", ")}`);

    if (cfg.envText.trim()) {
      fs.writeFileSync(path.join(appDir, ".env"), cfg.envText.trim() + "\n", {
        encoding: "utf8",
        mode: 0o600,
      });
      logs.push("Updated .env file");
    }

    detectedStack = detectStack(appDir, cfg.stack, cfg.target);
    logs.push(`[2/6] Target: ${cfg.target} | Detected stack: ${detectedStack}`);
    saveOutcomeMeta("building");

    const rtCheck = ensureRuntime(detectedStack, logs);
    if (!rtCheck.ok) {
      saveOutcomeMeta("failed", rtCheck.error);
      return { ok: false, status: 500, error: rtCheck.error, logs };
    }

    logs.push(`[3/6] Installing dependencies & building (${detectedStack})...`);
    runStep("pm2", ["delete", cfg.name], { cwd: appDir, timeout: 10000 });

    let pm2Args = null;
    const pm2Env = {
      PORT: String(assignedPort),
      HOST: "0.0.0.0",
      TRUST_PROXY: "true",
    };

    const failStep = (status, error, extraLog) => {
      if (extraLog) logs.push(extraLog);
      saveOutcomeMeta("failed", error);
      return { ok: false, status, error, logs };
    };

    const ensureEnvFromExample = () => {
      const envPath = path.join(appDir, ".env");
      const envExamplePath = path.join(appDir, ".env.example");
      if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
        fs.copyFileSync(envExamplePath, envPath);
        logs.push("Initialized .env from .env.example");
        return true;
      }
      return false;
    };

    const customInstall = parseSafeCommand(cfg.installCmd || "");
    const customBuild = parseSafeCommand(cfg.buildCmd || "");
    const customStart = parseSafeCommand(cfg.startCmd || "");

    if (!customInstall.empty && customInstall.ok) {
      logs.push(`[override] Running custom install command: ${customInstall.raw}`);
      const cInst = runStep(customInstall.bin, customInstall.args, { cwd: appDir, env: pm2Env, timeout: 300000 });
      if (!cInst.ok) return failStep(500, "Custom install command failed", cInst.output);
      if (cInst.output) logs.push(cInst.output);
    }

    if (!customBuild.empty && customBuild.ok) {
      logs.push(`[override] Running custom build command: ${customBuild.raw}`);
      const cBld = runStep(customBuild.bin, customBuild.args, { cwd: appDir, env: pm2Env, timeout: 300000 });
      if (!cBld.ok) return failStep(500, "Custom build command failed", cBld.output);
      if (cBld.output) logs.push(cBld.output);
    }

    if (!customStart.empty && customStart.ok) {
      ensureEnvFromExample();
      logs.push(`[override] Using custom start command: ${customStart.raw}`);
      pm2Args = [
        "start",
        customStart.bin,
        "--name",
        cfg.name,
        "--cwd",
        appDir,
        ...(customStart.args.length ? ["--", ...customStart.args] : []),
      ];
    } else if (detectedStack === "node-backend") {
      ensureEnvFromExample();
      const pkgPath = path.join(appDir, "package.json");
      let pkg = null;
      if (fs.existsSync(pkgPath)) {
        try {
          pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        } catch {
          // ignore
        }
      }
      if (pkg) {
        const pm = detectNodePackageManager(appDir);
        const needsBuild = Boolean(
          pkg.scripts?.build &&
            (fs.existsSync(path.join(appDir, "tsconfig.json")) || pkg.dependencies?.next || !detectBackendEntry(appDir, cfg.entry))
        );
        const installArgs =
          pm === "npm"
            ? needsBuild
              ? ["install", "--no-audit", "--no-fund"]
              : ["install", "--omit=dev", "--no-audit", "--no-fund"]
            : ["install"];

        if (customInstall.empty) {
          const instRes = runStep(pm, installArgs, { cwd: appDir, timeout: 240000 });
          if (!instRes.ok) return failStep(500, `${pm} install failed`, instRes.output);
          logs.push(`${pm} install completed`);
        }

        if (needsBuild && customBuild.empty) {
          const bldRes = runStep(pm, ["run", "build"], { cwd: appDir, timeout: 240000 });
          if (!bldRes.ok) return failStep(500, `${pm} run build failed`, bldRes.output);
          logs.push(`${pm} run build completed`);
        }
      }

      const isNextSsr = Boolean(pkg?.dependencies?.next && pkg?.scripts?.start);
      const entry = detectBackendEntry(appDir, cfg.entry);
      const hasStart = Boolean(pkg?.scripts?.start);

      if (isNextSsr) {
        pm2Args = ["start", "npm", "--name", cfg.name, "--cwd", appDir, "--", "run", "start", "--", "-p", String(assignedPort), "-H", "0.0.0.0"];
      } else if (entry && !cfg.entry && pkg?.scripts?.start && fs.existsSync(path.join(appDir, "tsconfig.json"))) {
        pm2Args = ["start", "npm", "--name", cfg.name, "--cwd", appDir, "--", "start"];
      } else if (entry) {
        pm2Args = ["start", entry, "--name", cfg.name, "--cwd", appDir];
      } else if (hasStart) {
        pm2Args = ["start", "npm", "--name", cfg.name, "--cwd", appDir, "--", "start"];
      } else {
        return failStep(400, "Could not detect Node.js entry file (server.js/index.js) or package.json start script");
      }
    } else if (detectedStack === "node-frontend") {
      const pkgPath = path.join(appDir, "package.json");
      let pkg = null;
      if (fs.existsSync(pkgPath)) {
        try {
          pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        } catch {
          // ignore
        }
      }
      let staticRoot =
        cfg.outputDir && fs.existsSync(path.join(appDir, cfg.outputDir, "index.html"))
          ? cfg.outputDir
          : detectStaticRoot(appDir);
      if (!staticRoot && pkg?.scripts?.build && customBuild.empty) {
        const pm = detectNodePackageManager(appDir);
        if (customInstall.empty) {
          const inst = runStep(pm, pm === "npm" ? ["install", "--no-audit", "--no-fund"] : ["install"], {
            cwd: appDir,
            timeout: 240000,
          });
          if (!inst.ok) return failStep(500, `Frontend ${pm} install failed`, inst.output);
        }
        const bld = runStep(pm, ["run", "build"], { cwd: appDir, timeout: 240000 });
        if (!bld.ok) return failStep(500, "Frontend build failed", bld.output);
        logs.push("Frontend build completed");
        staticRoot =
          cfg.outputDir && fs.existsSync(path.join(appDir, cfg.outputDir, "index.html"))
            ? cfg.outputDir
            : detectStaticRoot(appDir);
      }
      if (!staticRoot) {
        return failStep(400, "No index.html found in dist/, build/, public/, or root directory");
      }
      fs.writeFileSync(path.join(appDir, "_static_server.js"), STATIC_SERVER_TEMPLATE, "utf8");
      pm2Env.STATIC_ROOT = staticRoot;
      pm2Args = ["start", "_static_server.js", "--name", cfg.name, "--cwd", appDir];
    } else if (detectedStack === "python") {
      ensureEnvFromExample();
      const venvDir = path.join(appDir, ".venv");
      let reqTxt = "";
      let pyPlan = { aptPackages: [], pipLines: [], skippedForApt: [], warnings: [] };

      if (fs.existsSync(path.join(appDir, "requirements.txt"))) {
        reqTxt = fs.readFileSync(path.join(appDir, "requirements.txt"), "utf8");
        pyPlan = planPythonRequirements(reqTxt);
        for (const w of pyPlan.warnings) logs.push(`[warning] ${w}`);
        if (pyPlan.aptPackages.length > 0 && process.platform !== "win32") {
          const aptRes = installAptPackages(pyPlan.aptPackages, logs);
          if (!aptRes.ok) return failStep(500, aptRes.error);
          if (pyPlan.skippedForApt.length > 0) {
            logs.push(`[runtime] Using Termux native packages for: ${pyPlan.skippedForApt.join(", ")}`);
          }
        }
      }

      const venvRes = runStep("python3", ["-m", "venv", "--system-site-packages", venvDir], {
        cwd: appDir,
        timeout: 60000,
      });
      if (!venvRes.ok) return failStep(500, "Failed to create Python venv", venvRes.output);

      const pipBin = path.join(venvDir, "bin", "pip");
      const pyBin = path.join(venvDir, "bin", "python");

      if (pyPlan.pipLines.length > 0) {
        const filteredReqPath = path.join(stagingBase, "requirements.filtered.txt");
        fs.writeFileSync(filteredReqPath, pyPlan.pipLines.join("\n") + "\n", "utf8");
        const pipRes = runStep(pipBin, ["install", "--no-cache-dir", "-r", filteredReqPath], {
          cwd: appDir,
          timeout: 360000,
        });
        if (!pipRes.ok) return failStep(500, "pip install failed", pipRes.output);
        logs.push("pip install completed");
      }

      const djangoWsgi = detectDjangoWsgi(appDir);
      const pyEntry = detectPythonEntry(appDir, cfg.entry);
      const reqLower = reqTxt.toLowerCase();

      pm2Env.PYTHONUNBUFFERED = "1";
      pm2Env.ALLOWED_HOSTS = "*";

      if (djangoWsgi && !cfg.entry) {
        if (!reqLower.includes("gunicorn")) {
          runStep(pipBin, ["install", "--no-cache-dir", "gunicorn"], { cwd: appDir, timeout: 120000 });
        }
        runStep(pyBin, ["manage.py", "migrate", "--noinput"], { cwd: appDir, env: pm2Env, timeout: 60000 });
        runStep(pyBin, ["manage.py", "collectstatic", "--noinput"], { cwd: appDir, env: pm2Env, timeout: 60000 });
        pm2Args = [
          "start",
          pyBin,
          "--name",
          cfg.name,
          "--cwd",
          appDir,
          "--",
          "-m",
          "gunicorn",
          djangoWsgi,
          "--bind",
          `0.0.0.0:${assignedPort}`,
        ];
      } else if (pyEntry && (reqLower.includes("fastapi") || reqLower.includes("uvicorn"))) {
        if (!reqLower.includes("uvicorn")) {
          runStep(pipBin, ["install", "--no-cache-dir", "uvicorn"], { cwd: appDir, timeout: 120000 });
        }
        const mod = pyEntry.replace(/\.py$/, "").replace(/\//g, ".");
        pm2Args = [
          "start",
          pyBin,
          "--name",
          cfg.name,
          "--cwd",
          appDir,
          "--",
          "-m",
          "uvicorn",
          `${mod}:app`,
          "--host",
          "0.0.0.0",
          "--port",
          String(assignedPort),
        ];
      } else if (pyEntry) {
        pm2Env.FLASK_RUN_PORT = String(assignedPort);
        pm2Args = ["start", pyBin, "--name", cfg.name, "--cwd", appDir, "--", pyEntry];
      } else {
        return failStep(400, "No Python entry file (main.py/app.py/manage.py) found");
      }
    } else if (detectedStack === "go") {
      ensureEnvFromExample();
      runStep("go", ["mod", "tidy"], { cwd: appDir, timeout: 120000 });
      const goTarget = detectGoPackageTarget(appDir);
      const buildRes = runStep("go", ["build", "-o", "app-bin", goTarget], { cwd: appDir, timeout: 300000 });
      if (!buildRes.ok) return failStep(500, "go build failed", buildRes.output);
      logs.push(`go build succeeded (${goTarget})`);
      pm2Args = ["start", "./app-bin", "--name", cfg.name, "--cwd", appDir];
    } else if (detectedStack === "rust") {
      ensureEnvFromExample();
      const buildRes = runStep("cargo", ["build", "--release"], { cwd: appDir, timeout: 600000 });
      if (!buildRes.ok) return failStep(500, "cargo build --release failed", buildRes.output);
      const binName = detectRustBinaryName(appDir);
      if (!binName) return failStep(500, "Compiled Rust binary not found in target/release");
      logs.push(`cargo build succeeded (${binName})`);
      pm2Args = ["start", path.join("target", "release", binName), "--name", cfg.name, "--cwd", appDir];
    } else if (detectedStack === "php") {
      if (fs.existsSync(path.join(appDir, "composer.json"))) {
        if (!hasBinary("composer") && process.platform !== "win32") {
          const compPkg = installAptPackages(["composer"], logs);
          if (!compPkg.ok) return failStep(500, compPkg.error);
        }
        if (hasBinary("composer")) {
          let compRes = runStep(
            "composer",
            ["install", "--no-dev", "--no-interaction", "--prefer-dist"],
            { cwd: appDir, timeout: 300000 }
          );
          if (!compRes.ok) {
            logs.push("[php] Retrying composer install with --ignore-platform-reqs...");
            compRes = runStep(
              "composer",
              ["install", "--no-dev", "--no-interaction", "--prefer-dist", "--ignore-platform-reqs"],
              { cwd: appDir, timeout: 300000 }
            );
          }
          if (!compRes.ok) return failStep(500, "composer install failed", compRes.output);
          logs.push("composer install completed");
        }
      }

      const phpPkgPath = path.join(appDir, "package.json");
      if (fs.existsSync(phpPkgPath)) {
        try {
          const phpPkg = JSON.parse(fs.readFileSync(phpPkgPath, "utf8"));
          if (phpPkg?.scripts?.build) {
            const npmInst = runStep("npm", ["install", "--no-audit", "--no-fund"], {
              cwd: appDir,
              timeout: 180000,
            });
            if (npmInst.ok) {
              const npmBld = runStep("npm", ["run", "build"], { cwd: appDir, timeout: 180000 });
              if (npmBld.ok) logs.push("PHP/Laravel frontend assets built");
            }
          }
        } catch {
          // non-fatal
        }
      }

      const envPath = path.join(appDir, ".env");
      const createdFromExample = ensureEnvFromExample();
      const isWp = isWordPressProject(appDir);
      if (isWp) {
        logs.push("[wordpress] Detected WordPress application");
        const dbReady = await ensureTermuxMariaDb(logs);
        if (!dbReady.ok) return failStep(500, dbReady.error);
        const dbCreds = provisionWordPressDatabase(cfg.name, appDir, logs);
        ensureWpConfig(appDir, dbCreds, logs);
      } else if (fs.existsSync(path.join(appDir, "artisan"))) {
        if (fs.existsSync(envPath)) {
          let envContent = fs.readFileSync(envPath, "utf8");
          if (/^APP_KEY=\s*$/m.test(envContent)) {
            const keyGen = runStep("php", ["-d", "error_reporting=24575", "artisan", "key:generate", "--force"], {
              cwd: appDir,
              timeout: 15000,
            });
            if (keyGen.ok) {
              logs.push("Generated Laravel APP_KEY");
              envContent = fs.readFileSync(envPath, "utf8");
            }
          }
          if (createdFromExample && !cfg.envText.trim()) {
            let changed = false;
            if (/^APP_ENV=local\b/m.test(envContent)) {
              envContent = envContent.replace(/^APP_ENV=local\b/m, "APP_ENV=production");
              changed = true;
            }
            if (/^APP_DEBUG=true\b/m.test(envContent)) {
              envContent = envContent.replace(/^APP_DEBUG=true\b/m, "APP_DEBUG=false");
              changed = true;
              logs.push("Set APP_ENV=production and APP_DEBUG=false for safe public hosting");
            }
            const mysqlUp = await isLocalPortOpen(3306);
            if (/^DB_CONNECTION=mysql\b/m.test(envContent) && !mysqlUp) {
              const dbDir = path.join(appDir, "database");
              fs.mkdirSync(dbDir, { recursive: true });
              const sqliteFile = path.join(dbDir, "database.sqlite");
              if (!fs.existsSync(sqliteFile)) fs.writeFileSync(sqliteFile, "");
              envContent = envContent
                .replace(/^DB_CONNECTION=mysql\b/m, "DB_CONNECTION=sqlite")
                .replace(/^DB_DATABASE=.*$/m, "# DB_DATABASE=sqlite");
              changed = true;
              logs.push("Configured SQLite database fallback (MySQL :3306 not running)");
            }
            if (!/^ASSET_URL=/m.test(envContent)) {
              envContent = envContent.trimEnd() + "\nASSET_URL=/\n";
              changed = true;
              logs.push("Configured relative ASSET_URL=/ for HTTPS tunnel compatibility");
            }
            if (changed) fs.writeFileSync(envPath, envContent, "utf8");
          }
        }
        const mig = runStep("php", ["-d", "error_reporting=24575", "artisan", "migrate", "--force", "--seed"], {
          cwd: appDir,
          timeout: 60000,
        });
        if (mig.ok) logs.push("Ran php artisan migrate --force --seed");
        runStep("php", ["-d", "error_reporting=24575", "artisan", "storage:link"], { cwd: appDir, timeout: 15000 });
      }

      const docRoot = fs.existsSync(path.join(appDir, "public", "index.php")) ? "public" : ".";
      const routerFile = path.join(appDir, "_ratel_php_router.php");
      fs.writeFileSync(routerFile, PHP_ROUTER_TEMPLATE, "utf8");
      pm2Args = [
        "start",
        "php",
        "--name",
        cfg.name,
        "--cwd",
        appDir,
        "--",
        "-d",
        "display_errors=0",
        "-d",
        "display_startup_errors=0",
        "-d",
        "error_reporting=24575",
        "-S",
        `0.0.0.0:${assignedPort}`,
        "-t",
        docRoot,
        routerFile,
      ];
    }

    const appArgsSeparator = pm2Args.indexOf("--");
    if (appArgsSeparator === -1) pm2Args.push("--time");
    else pm2Args.splice(appArgsSeparator, 0, "--time");

    logs.push(`[4/6] Starting '${cfg.name}' via PM2 on port ${assignedPort}...`);
    const startRes = runStep("pm2", pm2Args, { cwd: appDir, env: pm2Env, timeout: 20000 });
    if (!startRes.ok) return failStep(500, "PM2 start failed", startRes.output);
    logs.push(startRes.output);
    runStep("pm2", ["save"], { timeout: 10000 });

    const healthPath = cfg.healthPath || "/";
    logs.push(`[5/6] Verifying live HTTP health on http://127.0.0.1:${assignedPort}${healthPath}...`);
    healthReport = await verifyLocalHttp(assignedPort, { maxAttempts: 16, intervalMs: 600, pathname: healthPath });
    if (healthReport.reachable) {
      logs.push(
        `[health] HTTP ${healthReport.http_status} in ${healthReport.latency_ms}ms` +
          (healthReport.warnings.length ? ` (warnings: ${healthReport.warnings.join("; ")})` : " (healthy)")
      );
    } else {
      const errTail = runStep("pm2", ["logs", cfg.name, "--lines", "20", "--nostream"], { timeout: 5000 });
      logs.push(`[health] Warning: ${healthReport.warnings.join("; ")}`);
      if (errTail.output) logs.push(errTail.output);
    }

    const tunnelRes =
      cfg.skipTunnel || cfg.autoExpose === false
        ? { ok: false, publicUrl: null }
        : exposeAppTunnel(cfg.name, assignedPort, logs);

    const finalStatus = healthReport.reachable && healthReport.http_status < 500 ? "ready" : "degraded";
    logs.push(`[6/6] Deploy complete (${finalStatus}). Local URL: http://127.0.0.1:${assignedPort}`);
    const meta = saveOutcomeMeta(
      finalStatus,
      healthReport.warnings.length ? healthReport.warnings.join("; ") : null
    );

    return {
      ok: true,
      app: meta,
      health_check: healthReport,
      local_url: `http://127.0.0.1:${assignedPort}`,
      public_url: tunnelRes.publicUrl,
      expose_cmd: `ratel-tunnel expose ${cfg.name.replace(/-/g, "_")} ${assignedPort}`,
      logs,
    };
  } finally {
    try {
      fs.rmSync(stagingBase, { recursive: true, force: true });
      fs.rmSync(backupBase, { recursive: true, force: true });
    } catch {
      // ignore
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
  if (hasBinary("ratel-tunnel")) {
    runStep("ratel-tunnel", ["stop", clean.replace(/-/g, "_")], { timeout: 10000 });
  }
  runStep("pm2", ["save"], { timeout: 10000 });
  fs.rmSync(appDir, { recursive: true, force: true });
  return { ok: true, deleted: clean };
}

module.exports = {
  PROTECTED_APPS,
  RESERVED_PORTS,
  ALLOWED_STACKS,
  ALLOWED_TARGETS,
  PHP_ROUTER_TEMPLATE,
  validateDeployRequest,
  timestampLogEntries,
  resolveTargetSubdir,
  planPythonRequirements,
  detectDjangoWsgi,
  detectGoPackageTarget,
  isWordPressProject,
  ensureWpConfig,
  allocatePort,
  detectStack,
  listDeployedApps,
  getAppDetail,
  getAppPreview,
  parseSafeCommand,
  updateAppConfig,
  redeployApp,
  runAppAction,
  exposeExistingApp,
  executeDeploy,
  deleteDeployedApp,
};
