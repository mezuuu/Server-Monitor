const os = require("os");
const fs = require("fs");
const path = require("path");
const { execFile, execFileSync } = require("child_process");

const CORE_SERVICES = new Set([
  "wa-bot",
  "server-monitor",
  "tunnel-wa-bot",
  "tunnel-server-monitor",
]);

const DEFAULT_PROGRESS_FILE = process.env.PROGRESS_FILE || "/sdcard/Server/TASK_PROGRESS.json";
const DEFAULT_TUNNEL_FILE = process.env.TUNNEL_FILE || "/sdcard/Server/TUNNEL_URLS.json";
const DATA_MOUNT = process.env.DATA_MOUNT || "/data/data/com.termux/files";
const SDCARD_MOUNT = process.env.SDCARD_MOUNT || "/sdcard";
const APPS_DIR = process.env.APPS_DIR || path.join(os.homedir(), "apps");
const SERVICE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

const HISTORY_LIMIT = 45;
const historyBuffer = [];
let prevNetSample = null;
let lastNetRates = {
  inbound_kbps: 0,
  outbound_kbps: 0,
  inbound_mbps: 0,
  outbound_mbps: 0,
  total_rx_mb: 0,
  total_tx_mb: 0,
  interfaces: [],
};

// Non-blocking background caches so GET /api/overview responds in <2ms
let cachedCores = null;
let cachedPm2 = null;
let pm2Refreshing = false;
let cachedDisks = { data: null, sdcard: null, initialized: false };
let diskRefreshing = false;
let samplerInterval = null;
let pm2Interval = null;
let diskInterval = null;

function loadEnvFile(envPath) {
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env is optional
  }
}

function safeExecFile(bin, args, timeout = 3000) {
  try {
    return execFileSync(bin, args, { timeout, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function parseDfLine(line) {
  const parts = String(line || "").trim().split(/\s+/);
  if (parts.length >= 5) {
    const pctNum = parseInt(parts[4].replace("%", ""), 10);
    return {
      size: parts[1],
      used: parts[2],
      avail: parts[3],
      use_pct: parts[4],
      use_pct_num: Number.isFinite(pctNum) ? pctNum : 0,
    };
  }
  return null;
}

function getDisk(mountPath = DATA_MOUNT) {
  if (process.platform === "win32") return null;
  const out = safeExecFile("df", ["-h", mountPath]);
  if (!out) return null;
  const lines = out.split(/\r?\n/).filter(Boolean);
  return lines.length >= 2 ? parseDfLine(lines[lines.length - 1]) : null;
}

function refreshDisksAsync() {
  if (process.platform === "win32" || diskRefreshing) return;
  diskRefreshing = true;
  execFile("df", ["-h", DATA_MOUNT], { timeout: 3000, encoding: "utf8" }, (_err, stdout) => {
    const lines = String(stdout || "").trim().split(/\r?\n/).filter(Boolean);
    if (lines.length >= 2) cachedDisks.data = parseDfLine(lines[lines.length - 1]);
    execFile("df", ["-h", SDCARD_MOUNT], { timeout: 3000, encoding: "utf8" }, (_err2, stdout2) => {
      const lines2 = String(stdout2 || "").trim().split(/\r?\n/).filter(Boolean);
      if (lines2.length >= 2) cachedDisks.sdcard = parseDfLine(lines2[lines2.length - 1]);
      cachedDisks.initialized = true;
      diskRefreshing = false;
    });
  });
}

function parseMemInfo(raw) {
  const map = {};
  for (const line of String(raw || "").split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)\s+kB/);
    if (m) map[m[1]] = Number(m[2]);
  }
  if (!map.MemTotal) return null;
  const totalKb = map.MemTotal;
  const availKb = map.MemAvailable ?? (map.MemFree || 0) + (map.Buffers || 0) + (map.Cached || 0);
  const usedKb = Math.max(0, totalKb - availKb);
  const swapTotalKb = map.SwapTotal || 0;
  const swapFreeKb = map.SwapFree || 0;
  const swapUsedKb = Math.max(0, swapTotalKb - swapFreeKb);
  const swapPct = swapTotalKb > 0 ? Number(((swapUsedKb / swapTotalKb) * 100).toFixed(1)) : 0;

  return {
    total_mb: Math.round(totalKb / 1024),
    used_mb: Math.round(usedKb / 1024),
    free_mb: Math.round(availKb / 1024),
    cached_mb: Math.round((map.Cached || 0) / 1024),
    buffers_mb: Math.round((map.Buffers || 0) / 1024),
    used_pct: Number(((usedKb / totalKb) * 100).toFixed(2)),
    swap_total_mb: Math.round(swapTotalKb / 1024),
    swap_used_mb: Math.round(swapUsedKb / 1024),
    swap_free_mb: Math.round(swapFreeKb / 1024),
    swap_pct: swapPct,
  };
}

function getMemoryStats() {
  if (process.platform !== "win32") {
    try {
      const raw = fs.readFileSync("/proc/meminfo", "utf8");
      const parsed = parseMemInfo(raw);
      if (parsed) return parsed;
    } catch {
      // fall through to os module
    }
  }
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  return {
    total_mb: Math.round(totalMem / 1024 / 1024),
    used_mb: Math.round(usedMem / 1024 / 1024),
    free_mb: Math.round(freeMem / 1024 / 1024),
    cached_mb: 0,
    buffers_mb: 0,
    used_pct: Number(((usedMem / totalMem) * 100).toFixed(2)),
    swap_total_mb: 0,
    swap_used_mb: 0,
    swap_free_mb: 0,
    swap_pct: 0,
  };
}

function parseProcNetDev(raw) {
  let rxBytes = 0;
  let txBytes = 0;
  const interfaces = [];
  for (const line of String(raw || "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const iface = line.slice(0, colon).trim();
    if (!iface || iface === "lo" || iface.startsWith("dummy")) continue;
    const cols = line.slice(colon + 1).trim().split(/\s+/);
    if (cols.length < 10) continue;
    const rx = Number(cols[0]) || 0;
    const tx = Number(cols[8]) || 0;
    if (rx > 0 || tx > 0) {
      rxBytes += rx;
      txBytes += tx;
      interfaces.push(iface);
    }
  }
  return { rxBytes, txBytes, interfaces };
}

function sampleNetwork() {
  if (process.platform === "win32") return lastNetRates;
  try {
    const raw = fs.readFileSync("/proc/net/dev", "utf8");
    const { rxBytes, txBytes, interfaces } = parseProcNetDev(raw);
    const now = Date.now();
    if (prevNetSample && now - prevNetSample.ts >= 400) {
      const dtSec = (now - prevNetSample.ts) / 1000;
      const dRx = Math.max(0, rxBytes - prevNetSample.rxBytes);
      const dTx = Math.max(0, txBytes - prevNetSample.txBytes);
      const inKbps = (dRx * 8) / 1000 / dtSec;
      const outKbps = (dTx * 8) / 1000 / dtSec;
      lastNetRates = {
        inbound_kbps: Number(inKbps.toFixed(1)),
        outbound_kbps: Number(outKbps.toFixed(1)),
        inbound_mbps: Number((inKbps / 1000).toFixed(3)),
        outbound_mbps: Number((outKbps / 1000).toFixed(3)),
        total_rx_mb: Number((rxBytes / 1024 / 1024).toFixed(1)),
        total_tx_mb: Number((txBytes / 1024 / 1024).toFixed(1)),
        interfaces,
      };
      prevNetSample = { ts: now, rxBytes, txBytes };
    } else if (!prevNetSample) {
      lastNetRates = {
        ...lastNetRates,
        total_rx_mb: Number((rxBytes / 1024 / 1024).toFixed(1)),
        total_tx_mb: Number((txBytes / 1024 / 1024).toFixed(1)),
        interfaces,
      };
      prevNetSample = { ts: now, rxBytes, txBytes };
    }
  } catch {
    // /proc/net/dev unavailable
  }
  return lastNetRates;
}

function parsePm2Json(raw) {
  try {
    const arr = JSON.parse(raw || "[]");
    if (!Array.isArray(arr)) return [];
    const now = Date.now();
    return arr.map((p) => {
      const pmUptime = p.pm2_env?.pm_uptime;
      return {
        name: p.name,
        status: p.pm2_env?.status || "unknown",
        pid: p.pid || 0,
        cpu: p.monit?.cpu ?? 0,
        mem_mb: Math.round((p.monit?.memory ?? 0) / 1024 / 1024),
        restarts: p.pm2_env?.restart_time ?? 0,
        uptime_sec: pmUptime ? Math.max(0, Math.floor((now - pmUptime) / 1000)) : 0,
      };
    });
  } catch {
    return [];
  }
}

function getPm2List() {
  if (cachedPm2 !== null) return cachedPm2;
  const raw = safeExecFile("pm2", ["jlist"], 4000);
  return parsePm2Json(raw);
}

function refreshPm2Async() {
  if (pm2Refreshing) return;
  pm2Refreshing = true;
  execFile("pm2", ["jlist"], { timeout: 4000, encoding: "utf8" }, (err, stdout) => {
    if (!err && stdout) {
      cachedPm2 = parsePm2Json(stdout.trim());
    } else if (cachedPm2 === null) {
      cachedPm2 = [];
    }
    pm2Refreshing = false;
  });
}

function getCpuCores() {
  if (cachedCores !== null) return cachedCores;
  cachedCores = Number(safeExecFile("nproc", [])) || os.cpus().length || 1;
  return cachedCores;
}

function recordSample() {
  const cores = getCpuCores();
  const loadavg = os.loadavg().map((n) => Number(n.toFixed(2)));
  const mem = getMemoryStats();
  const net = sampleNetwork();
  const loadPct = Number(((loadavg[0] / cores) * 100).toFixed(1));

  historyBuffer.push({
    ts: Date.now(),
    load1: loadavg[0],
    load_pct: loadPct,
    ram_pct: mem.used_pct,
    ram_used_mb: mem.used_mb,
    net_in_kbps: net.inbound_kbps,
    net_out_kbps: net.outbound_kbps,
  });
  if (historyBuffer.length > HISTORY_LIMIT) {
    historyBuffer.shift();
  }
}

let cachedBattery = null;
let batteryInterval = null;
let batteryInFlight = false;

function refreshBatteryAsync() {
  if (batteryInFlight || process.platform === "win32") return;
  batteryInFlight = true;
  execFile("termux-battery-status", [], { timeout: 2500, encoding: "utf8" }, (err, stdout) => {
    batteryInFlight = false;
    if (!err && stdout) {
      try {
        const d = JSON.parse(stdout);
        if (typeof d.percentage === "number") {
          cachedBattery = {
            percentage: d.percentage,
            status: String(d.status || "UNKNOWN"),
            plugged: String(d.plugged || "UNPLUGGED"),
            temperature: typeof d.temperature === "number" ? Number(d.temperature.toFixed(1)) : null,
          };
          return;
        }
      } catch {
        // fallback below
      }
    }
    try {
      const cap = parseInt(fs.readFileSync("/sys/class/power_supply/battery/capacity", "utf8").trim(), 10);
      if (Number.isFinite(cap)) {
        let status = "UNKNOWN";
        let temp = null;
        try {
          status = fs.readFileSync("/sys/class/power_supply/battery/status", "utf8").trim().toUpperCase();
        } catch {
          // ignore
        }
        try {
          const rawTemp = parseInt(fs.readFileSync("/sys/class/power_supply/battery/temp", "utf8").trim(), 10);
          if (Number.isFinite(rawTemp)) temp = Number((rawTemp / 10).toFixed(1));
        } catch {
          // ignore
        }
        cachedBattery = {
          percentage: cap,
          status,
          plugged: status === "CHARGING" || status === "FULL" ? "PLUGGED" : "UNPLUGGED",
          temperature: temp,
        };
      }
    } catch {
      // ignore if sysfs battery is blocked
    }
  });
}

function startSampler(intervalMs = 2000) {
  if (samplerInterval) return;
  getCpuCores();
  recordSample();
  refreshPm2Async();
  refreshDisksAsync();
  refreshBatteryAsync();

  samplerInterval = setInterval(recordSample, intervalMs);
  samplerInterval.unref();

  pm2Interval = setInterval(refreshPm2Async, 2500);
  pm2Interval.unref();

  diskInterval = setInterval(refreshDisksAsync, 10000);
  diskInterval.unref();

  batteryInterval = setInterval(refreshBatteryAsync, 5000);
  batteryInterval.unref();
}

function stopSampler() {
  if (samplerInterval) {
    clearInterval(samplerInterval);
    samplerInterval = null;
  }
  if (pm2Interval) {
    clearInterval(pm2Interval);
    pm2Interval = null;
  }
  if (diskInterval) {
    clearInterval(diskInterval);
    diskInterval = null;
  }
  if (batteryInterval) {
    clearInterval(batteryInterval);
    batteryInterval = null;
  }
}

function getCachedDisk(mountPath, deps) {
  if (deps.getDisk) return deps.getDisk(mountPath);
  if (cachedDisks.initialized) {
    if (mountPath === DATA_MOUNT) return cachedDisks.data;
    if (mountPath === SDCARD_MOUNT) return cachedDisks.sdcard;
  }
  return getDisk(mountPath);
}

function collectHealth(deps = {}) {
  const getPm2Fn = deps.getPm2List || getPm2List;
  const readJsonFn = deps.readJsonFile || readJsonFile;
  const mem = getMemoryStats();

  return {
    status: "ok",
    device: "Ratel Cell",
    arch: os.arch(),
    platform: os.platform(),
    node_version: process.version,
    timestamp: new Date().toISOString(),
    uptime_sec: Math.floor(os.uptime()),
    cpu: {
      cores: getCpuCores(),
      loadavg: os.loadavg().map((n) => Number(n.toFixed(2))),
    },
    memory: {
      total_mb: mem.total_mb,
      used_mb: mem.used_mb,
      free_mb: mem.free_mb,
      used_pct: Math.round(mem.used_pct),
    },
    disk: getCachedDisk(DATA_MOUNT, deps),
    pm2: getPm2Fn(),
    task_progress: readJsonFn(DEFAULT_PROGRESS_FILE),
  };
}

function getAllowedServicesList(pm2List = []) {
  const set = new Set(CORE_SERVICES);
  for (const p of pm2List) {
    if (p?.name && SERVICE_SLUG_RE.test(p.name)) set.add(p.name);
  }
  try {
    if (fs.existsSync(APPS_DIR)) {
      for (const entry of fs.readdirSync(APPS_DIR, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name !== "tunnel-manager" && SERVICE_SLUG_RE.test(entry.name)) {
          set.add(entry.name);
        }
      }
    }
  } catch {
    // ignore
  }
  return Array.from(set);
}

function collectOverview(deps = {}) {
  const health = collectHealth(deps);
  const readJsonFn = deps.readJsonFile || readJsonFile;
  const tunnelData = readJsonFn(DEFAULT_TUNNEL_FILE);
  const memDetailed = getMemoryStats();
  const net = samplerInterval ? lastNetRates : sampleNetwork();
  const load1 = health.cpu.loadavg[0] || 0;
  const cores = health.cpu.cores || 1;
  const loadPct = Number(((load1 / cores) * 100).toFixed(1));

  if (historyBuffer.length === 0) {
    recordSample();
  }

  const tunnels = tunnelData?.tunnels
    ? Object.values(tunnelData.tunnels)
    : health.task_progress?.tunnels
      ? Object.values(health.task_progress.tunnels)
      : [];

  return {
    ...health,
    hostname: os.hostname(),
    cpu: {
      ...health.cpu,
      load_pct: loadPct,
      pm2_cpu_sum: Number(
        health.pm2.reduce((acc, p) => acc + (Number(p.cpu) || 0), 0).toFixed(1)
      ),
    },
    memory: memDetailed,
    network: net,
    battery: deps.battery ?? cachedBattery,
    history: historyBuffer.slice(-HISTORY_LIMIT),
    disks: {
      data: health.disk,
      sdcard: getCachedDisk(SDCARD_MOUNT, deps),
    },
    tunnels_updated_at: tunnelData?.updated_at || null,
    tunnels,
    tasks: health.task_progress?.tasks || [],
    controls: {
      restart_enabled: Boolean(process.env.MONITOR_TOKEN),
      deploy_enabled: Boolean(process.env.MONITOR_TOKEN),
      allowed_services: getAllowedServicesList(health.pm2),
    },
  };
}

function isAllowedService(service) {
  if (typeof service !== "string" || !SERVICE_SLUG_RE.test(service)) return false;
  if (CORE_SERVICES.has(service)) return true;
  try {
    const candidate = path.resolve(APPS_DIR, service);
    if (candidate.startsWith(path.resolve(APPS_DIR) + path.sep) && fs.existsSync(candidate)) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function readTailLines(filePath, maxLines) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}

function stripAnsi(text) {
  return String(text || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
}

function getServiceLogs(service, lines = 50) {
  if (!isAllowedService(service)) {
    return { ok: false, status: 400, error: "Invalid service name" };
  }
  const clamped = Math.min(200, Math.max(10, Number(lines) || 50));
  const pm2Out = safeExecFile(
    "pm2",
    ["logs", service, "--lines", String(clamped), "--nostream", "--no-color"],
    4000
  );
  if (pm2Out) {
    return {
      ok: true,
      service,
      lines: clamped,
      source: "pm2",
      content: stripAnsi(pm2Out),
    };
  }

  const pm2LogDir = path.join(os.homedir(), ".pm2", "logs");
  const outLines = readTailLines(path.join(pm2LogDir, `${service}-out.log`), clamped);
  const errLines = readTailLines(path.join(pm2LogDir, `${service}-error.log`), clamped);
  const combined = [
    ...outLines.map((l) => `[OUT] ${l}`),
    ...errLines.map((l) => `[ERR] ${l}`),
  ].slice(-clamped);

  if (combined.length > 0) {
    return {
      ok: true,
      service,
      lines: clamped,
      source: "files",
      content: combined.join("\n"),
    };
  }

  // Fallback to last deploy/build log from .ratel-deploy.json if no PM2 log exists yet
  try {
    const metaPath = path.join(APPS_DIR, service, ".ratel-deploy.json");
    const meta = readJsonFile(metaPath);
    if (Array.isArray(meta?.last_logs) && meta.last_logs.length > 0) {
      return {
        ok: true,
        service,
        lines: clamped,
        source: "deploy-log",
        content: meta.last_logs.slice(-clamped).join("\n"),
      };
    }
  } catch {
    // ignore
  }

  return {
    ok: true,
    service,
    lines: clamped,
    source: "files",
    content: "",
  };
}

function restartService(service) {
  if (!isAllowedService(service)) {
    return { ok: false, status: 400, error: "Invalid service name" };
  }
  try {
    const out = execFileSync("pm2", ["restart", service], {
      timeout: 8000,
      encoding: "utf8",
    }).trim();
    refreshPm2Async();
    return { ok: true, service, output: out };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err?.message || "Failed to restart service",
    };
  }
}

module.exports = {
  CORE_SERVICES,
  APPS_DIR,
  loadEnvFile,
  parseDfLine,
  parseMemInfo,
  parseProcNetDev,
  startSampler,
  stopSampler,
  collectHealth,
  collectOverview,
  isAllowedService,
  getServiceLogs,
  restartService,
};
