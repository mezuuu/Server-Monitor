# PRD: Ratel Cell Server Monitor

## 1. Ringkasan Produk
Aplikasi web **Server Monitoring** untuk memantau kesehatan, resource, proses `pm2`, dan URL Cloudflare Tunnel dari **Ratel Cell Home Server** (Android 8, Termux non-root, `aarch64`) secara real-time, ringan, dan aman.

## 2. Tujuan Utama
1. Menyediakan dashboard monitoring yang informatif dan responsif (desktop & mobile) untuk memantau Ratel Cell dari mana saja.
2. Terintegrasi langsung dengan service `server-monitor` yang sudah berjalan di Ratel Cell (`http://127.0.0.1:3000` / Cloudflare Tunnel) tanpa mengganggu service lain.
3. Menampilkan status seluruh komponen penting:
   - **System Metrics:** CPU cores & load average, RAM usage (MB & %), Disk usage (`/data` & `/sdcard`), Uptime.
   - **PM2 Processes:** Status `online`/`stopped`/`errored`, CPU %, Memory MB, PID, dan jumlah restart untuk `wa-bot`, `server-monitor`, `tunnel-wa-bot`, dan `tunnel-server-monitor`.
   - **Cloudflare Tunnel URLs:** Menampilkan URL publik aktif dari `/sdcard/Server/TUNNEL_URLS.json` / `TASK_PROGRESS.json` dengan tombol copy cepat.
   - **Service Controls & Logs (Opsional/Terproteksi):** Restart service tertentu (`wa-bot`, `server-monitor`) dan lihat tail log `pm2` terbaru dengan autentikasi.

## 3. Target Pengguna & Lingkungan
- **Pengguna:** Pemilik Ratel Cell Home Server (akses dari laptop/HP).
- **Backend Existing di Ratel Cell:** `~/apps/server-monitor/server.js` (port `3000`, endpoint `/health` & `/`).
- **Akses Publik:** Melalui Cloudflare Tunnel (`https://*.trycloudflare.com` atau Named Tunnel).

## 4. Batasan & Non-Goals
- **Tidak boleh** mengubah atau mengganggu backend WhatsApp Bot (`~/apps/wa-bot`) maupun sesi `auth_info`.
- **Tidak boleh** menimpa atau merusak konfigurasi `tunnel-manager` (`~/apps/tunnel-manager`) dan `ratel-tunnel`.
- **Tidak boleh** menggunakan Docker (Termux non-root tidak mendukung Docker native).
- **Harus ringan:** Hemat RAM & CPU karena berjalan di perangkat Android 6 GB RAM bersama `wa-bot` dan `cloudflared`.
