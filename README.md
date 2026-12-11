# Ratel Cell Server Monitor

Real-time server monitoring dashboard, universal multi-stack deployer, and project management console for the Ratel Cell Home Server (Termux `aarch64`), paired with an auto-updating Vercel redirect gateway.

## Capabilities

- **Netdata-Style Real-Time Telemetry:** Smooth speedometer gauges (`CPU Load`, `Used RAM`), ring meters (`Disk /data`, `Swap`, `Network Inbound/Outbound`), cubic-Bezier trend waves, and top PM2 processes (async 2s polling, Obsidian Dark + Aged Paper Light mode).
- **Universal Quick Deploy (`Deploy Server` tab):** Auto-detects stack and free port (`4100+`), supports GitHub repositories (public/private, monorepo auto-subdir for BE/FE) and folder/archive upload (`.zip`, `.tar.gz`):
  - **Node.js / TypeScript / Next.js SSR** (`npm`/`pnpm`/`yarn`, automatic TS build when `tsconfig.json` is present)
  - **Static / Vite / SPA Frontends** (automatic `npm run build` + lightweight static server)
  - **Python** (FastAPI/Uvicorn, Django/Gunicorn, Flask, raw scripts — automatic Termux native `apt` mapping for `torch`, `torchvision`, `numpy`, `scipy`, `pillow`, `lxml`, `cryptography`, `bcrypt`, `grpcio`, `psycopg2`, `mysqlclient`, `tesseract`)
  - **PHP / Laravel** (automatic `composer install`, Vite asset build, `.env` + `APP_KEY`, SQLite fallback when MySQL `:3306` is offline, HTTPS reverse-proxy router shim `_ratel_php_router.php`)
  - **Go & Rust** (on-demand Termux `golang`/`rust` installation + build + PM2 supervision)
- **Post-Deploy Live Health Verification:** Probes `http://127.0.0.1:<port>` after startup, records HTTP status & latency, and flags mixed-content, `SQLSTATE`, `DisallowedHost`, or runtime fatal errors immediately.
- **Auto-Tunneling & Vercel-Style Project Management (`Manage` tab):** Automatically exposes deployed apps via `ratel-tunnel`, provides Overview, Deployments history, Runtime/Build Logs, live `.env` + config Settings, Start/Stop/Restart, Redeploy, and Delete.
- **Two-Tier Token Auth:** Permanent Root Token (`MONITOR_TOKEN`) + one-time deploy tokens managed via `termux server token` and `termux server create token`.

## Local Development & Testing

```bash
npm --prefix frontend install
npm run build
npm test
npm start
```
