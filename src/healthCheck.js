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
            headers: res.headers || {},
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ reachable: false, status: 0, latency_ms: Date.now() - start, headers: {}, body: "" });
    });
    req.on("error", () => {
      resolve({ reachable: false, status: 0, latency_ms: Date.now() - start, headers: {}, body: "" });
    });
  });
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parsePreviewMeta(headers = {}, body = "") {
  const ct = String(headers["content-type"] || "").toLowerCase();
  const sample = String(body || "");
  const isHtml = ct.includes("text/html") || /<!doctype html|<html\b/i.test(sample.slice(0, 400));

  const xfo = String(headers["x-frame-options"] || "").toLowerCase();
  const csp = String(headers["content-security-policy"] || "").toLowerCase();
  const cspBlocksFrame = /frame-ancestors\s+[^;]*(?:'none'|'self')/.test(csp);
  const frameAllowed = !(xfo.includes("deny") || xfo.includes("sameorigin") || cspBlocksFrame);

  let title = "";
  let description = "";
  if (isHtml) {
    const titleMatch = sample.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) title = decodeHtmlEntities(titleMatch[1]).slice(0, 140);
    const descMatch =
      sample.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      sample.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
    if (descMatch) description = decodeHtmlEntities(descMatch[1]).slice(0, 220);
  }

  let snippet = "";
  if (!isHtml) {
    snippet = sample.trim().slice(0, 280);
  }

  return {
    content_type: ct.split(";")[0] || "unknown",
    is_html: isHtml,
    frame_allowed: frameAllowed,
    title,
    description,
    snippet,
  };
}

async function probeAppPreview(port, pathname = "/") {
  const probe = await probeOnce(port, pathname, 4000);
  if (!probe.reachable) {
    return {
      reachable: false,
      http_status: 0,
      latency_ms: probe.latency_ms,
      content_type: "",
      is_html: false,
      frame_allowed: false,
      title: "",
      description: "",
      snippet: "",
      warnings: [`Service is not reachable on http://127.0.0.1:${port}${pathname}`],
      checked_at: new Date().toISOString(),
    };
  }
  const meta = parsePreviewMeta(probe.headers, probe.body);
  const warnings = inspectResponseBody(probe.status, probe.body);
  return {
    reachable: true,
    http_status: probe.status,
    latency_ms: probe.latency_ms,
    ...meta,
    warnings,
    checked_at: new Date().toISOString(),
  };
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
  const pathname = opts.pathname || "/";
  let last = { reachable: false, status: 0, latency_ms: 0, body: "" };

  for (let i = 0; i < maxAttempts; i++) {
    // eslint-disable-next-line no-await-in-loop
    last = await probeOnce(port, pathname);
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
    warnings: [`Service did not respond on http://127.0.0.1:${port}${pathname} within ${Math.round((maxAttempts * intervalMs) / 1000)}s`],
    checked_at: new Date().toISOString(),
  };
}

module.exports = {
  probeOnce,
  inspectResponseBody,
  parsePreviewMeta,
  probeAppPreview,
  verifyLocalHttp,
};
