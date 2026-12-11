const http = require("http");

function probeOnce(port, pathname = "/", timeoutMs = 3000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const req = http.get(
      {
        host: "127.0.0.1",
        port,
        path: pathname,
        timeout: timeoutMs,
        headers: {
          "User-Agent": "RatelHealthCheck/1.0",
          "X-Forwarded-Proto": "https",
        },
      },
      (res) => {
        const chunks = [];
        let bytes = 0;
        res.on("data", (c) => {
          if (bytes < 16384) {
            chunks.push(c);
            bytes += c.length;
          }
        });
        res.on("end", () => {
          resolve({
            reachable: true,
            status: res.statusCode || 0,
            latency_ms: Date.now() - start,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ reachable: false, status: 0, latency_ms: Date.now() - start, body: "" });
    });
    req.on("error", () => {
      resolve({ reachable: false, status: 0, latency_ms: Date.now() - start, body: "" });
    });
  });
}

function inspectResponseBody(status, body) {
  const warnings = [];
  const sample = String(body || "");
  if (status >= 500) {
    warnings.push(`HTTP ${status} server error returned on startup`);
  }
  if (/Fatal error:|Uncaught Error:|Parse error:/i.test(sample)) {
    warnings.push("PHP/runtime fatal error detected in response output");
  }
  if (/(?:<b>)?(?:Deprecated|Warning|Notice)(?:<\/b>)?:\s[^\n<]{3,}\sin\s(?:<b>)?\/[^\n<]+/i.test(sample)) {
    warnings.push("PHP deprecation/warning/notice leaked into HTTP response output");
  }
  if (/SQLSTATE\[/i.test(sample)) {
    warnings.push("Database connection/query error (SQLSTATE) detected in response");
  }
  if (/DisallowedHost/i.test(sample)) {
    warnings.push("Django DisallowedHost error detected; set ALLOWED_HOSTS=* in .env");
  }
  if (/(?:href|src)=["']http:\/\/[^"']*trycloudflare\.com/i.test(sample)) {
    warnings.push("Mixed-content http:// asset link detected; configure relative ASSET_URL=/ or trust proxy");
  }
  return warnings;
}

async function verifyLocalHttp(port, opts = {}) {
  const maxAttempts = opts.maxAttempts ?? 16;
  const intervalMs = opts.intervalMs ?? 600;
  let last = { reachable: false, status: 0, latency_ms: 0, body: "" };

  for (let i = 0; i < maxAttempts; i++) {
    // eslint-disable-next-line no-await-in-loop
    last = await probeOnce(port, "/");
    if (last.reachable) {
      const warnings = inspectResponseBody(last.status, last.body);
      return {
        ok: last.status > 0 && last.status < 500 && warnings.length === 0,
        reachable: true,
        http_status: last.status,
        latency_ms: last.latency_ms,
        warnings,
        checked_at: new Date().toISOString(),
      };
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  return {
    ok: false,
    reachable: false,
    http_status: 0,
    latency_ms: last.latency_ms,
    warnings: [`Service did not respond on http://127.0.0.1:${port} within ${Math.round((maxAttempts * intervalMs) / 1000)}s`],
    checked_at: new Date().toISOString(),
  };
}

module.exports = {
  probeOnce,
  inspectResponseBody,
  verifyLocalHttp,
};
