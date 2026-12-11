# Ratel Cell Server Monitor

Lightweight real-time monitoring dashboard, service control panel, and Node.js/static app deployer for the Ratel Cell Home Server (Termux `aarch64`), paired with an auto-updating Vercel redirect front door.

## Features

- **Real-time Telemetry:** Disk usage (`/data`, `/sdcard`), CPU load gauge, RAM usage (`/proc/meminfo`), network RX/TX rates (`/proc/net/dev`), live wave sparklines, and top PM2 processes by CPU and memory.
- **PM2 & Tunnel Management:** Live process list, log viewer (`/api/logs/:service`), token-protected service restarts, and active Cloudflare Quick Tunnel URLs.
- **Web Deployer (`Deploy Server` tab):** Deploy Node.js backends or static/Vite frontends to `~/apps/<name>` from a GitHub URL or uploaded folder/archive (`.zip`, `.tar.gz`), preserving `.env` and `auth_info/` on redeploy while protecting core services.
- **Auto-Updating Vercel Redirect (`redirect-vercel/`):** Syncs changing `*.trycloudflare.com` URLs to a GitHub Gist so a fixed `*.vercel.app` link always redirects to the live dashboard.

## Project Structure

- `server.js` — HTTP server on port `3000` serving API endpoints and static dashboard assets
- `src/monitor.js` — System metrics sampler (`2.5s` ring buffer), PM2 status, and log reader
- `src/deployer.js` — GitHub/archive/folder app deployer and PM2 lifecycle manager
- `src/gistSync.js` — Optional background sync from `TUNNEL_URLS.json` to a GitHub Gist
- `frontend/` — React + Vite + TypeScript dashboard (builds into `public/`)
- `redirect-vercel/` — Minimal Vercel serverless redirect reading the synced GitHub Gist

## Local Development

```bash
npm --prefix frontend install
npm run build
npm test
npm start
```

## Server Configuration (`.env`)

Copy `.env.example` to `.env` on the server:

```env
PORT=3000
MONITOR_TOKEN=your-secret-admin-token
GIST_ID=your-gist-id
GITHUB_GIST_TOKEN=ghp_your_token_with_gist_scope
```

## Vercel Auto-Redirect Setup

1. Create a GitHub Gist containing a file named `ratel-urls.json` (initial content: `{}`).
2. Create a GitHub Personal Access Token with `gist` scope and add `GIST_ID` + `GITHUB_GIST_TOKEN` to `.env` on Ratel Cell, then run `pm2 restart server-monitor --update-env`.
3. Import the `redirect-vercel` directory into Vercel, set environment variable `GIST_ID` (and `GITHUB_TOKEN` if the Gist is secret), and deploy.
