const GIST_FILENAME = "ratel-urls.json";

function isSafeHttpsUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderStatusHtml(title, message) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0e1116; color: #f1f5f9; display: grid; place-items: center; min-height: 100vh; padding: 20px; }
    .box { max-width: 460px; width: 100%; background: #151920; border: 1px solid #272e3a; border-radius: 10px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 1.2rem; }
    p { margin: 0 0 16px; color: #94a3b8; line-height: 1.5; font-size: 0.95rem; }
    button { min-height: 44px; padding: 0 16px; border-radius: 6px; border: 0; background: #00ab44; color: #03190b; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <main class="box">
    <h1>${title}</h1>
    <p>${message}</p>
    <button type="button" onclick="window.location.reload()">Retry</button>
  </main>
</body>
</html>`;
}

module.exports = async function handler(req, res) {
  const gistId = (process.env.GIST_ID || "").trim();
  if (!gistId) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(
      renderStatusHtml(
        "Redirect Not Configured",
        "Set the GIST_ID environment variable in Vercel Project Settings to point to your Ratel Cell tunnel Gist."
      )
    );
  }

  try {
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "ratel-cell-redirect",
    };
    const ghToken = (process.env.GITHUB_TOKEN || "").trim();
    if (ghToken) {
      headers.Authorization = `Bearer ${ghToken}`;
    }

    const gistRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers,
      cache: "no-store",
    });
    if (!gistRes.ok) {
      throw new Error(`GitHub Gist returned HTTP ${gistRes.status}`);
    }

    const gistJson = await gistRes.json();
    const fileObj = gistJson?.files?.[GIST_FILENAME];
    if (!fileObj?.content) {
      throw new Error(`${GIST_FILENAME} missing in Gist`);
    }

    const urls = JSON.parse(fileObj.content);
    const reqUrl = new URL(req.url || "/", "http://localhost");
    const targetKey = reqUrl.searchParams.get("target") === "wa_bot" ? "wa_bot" : "server_monitor";
    const destination = urls[targetKey];

    if (!isSafeHttpsUrl(destination)) {
      throw new Error(`No valid HTTPS URL found for ${targetKey}`);
    }

    // Preserve path/query when redirecting to the live tunnel
    const finalUrl = new URL(destination);
    if (reqUrl.pathname && reqUrl.pathname !== "/") {
      finalUrl.pathname = reqUrl.pathname;
    }

    res.statusCode = 302;
    res.setHeader("Location", finalUrl.toString());
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.end();
  } catch (err) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(
      renderStatusHtml(
        "Ratel Cell Tunnel Unavailable",
        `Could not resolve the active tunnel URL (${err.message}). Make sure Ratel Cell is online.`
      )
    );
  }
};
