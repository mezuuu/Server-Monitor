# Perencanaan Teknis: Ratel Cell Server Monitor

## 1. Arsitektur
Aplikasi terdiri dari **Single-Service Node.js** (atau Backend API + Static Frontend yang di-serve langsung oleh `server.js` di port `3000`) agar hemat resource di Termux dan cukup 1 tunnel (`tunnel-server-monitor` di port `3000`).

- **Backend (`server.js` / `src/`):**
  - Tetap mendengarkan di `0.0.0.0:3000`.
  - Mempertahankan `GET /health` dengan format JSON yang sudah ada (agar `tunnel-server-monitor` dan monitor eksternal tetap kompatibel).
  - Menambahkan endpoint API terstruktur:
    - `GET /api/overview` — Gabungan metrics sistem, PM2 list, dan isi `/sdcard/Server/TUNNEL_URLS.json`.
    - `GET /api/logs/:service` — Mengambil 50 baris terakhir log PM2 secara aman (hanya whitelist: `wa-bot`, `server-monitor`, `tunnel-wa-bot`, `tunnel-server-monitor`).
- **Frontend (`public/` atau build statis):**
  - HTML/CSS/JS modern atau React/Vite ringan yang di-build ke `public/` dan di-serve oleh Express/HTTP server di port `3000`.
  - Auto-refresh setiap 5 detik (dengan tombol pause/resume).
  - Tampilan: Summary cards (CPU, RAM, Disk, Uptime), tabel PM2 processes, kartu Cloudflare Tunnel URLs + tombol Copy, dan panel Log Viewer.

## 2. Tahapan Eksekusi
1. **Audit (`MON-02`):** Tarik/baca `~/apps/server-monitor/server.js` dari Ratel Cell untuk melihat struktur `/health` saat ini.
2. **Backend (`MON-03`):** Buat struktur proyek di `D:\Coding\server-monitor`, implementasikan endpoint `/health`, `/api/overview`, dan `/api/logs/:service`.
3. **Frontend (`MON-04`):** Desain dan bangun dashboard monitoring yang bersih, cepat, dan mobile-friendly.
4. **Verifikasi Lokal (`MON-05`):** Jalankan unit test dan uji UI/API di lokal.
5. **Deploy & Verifikasi Live (`MON-06`):** Deploy ke `~/apps/server-monitor` di Ratel Cell, `pm2 restart server-monitor`, lalu verifikasi melalui `http://127.0.0.1:3000` dan URL Cloudflare Tunnel publik.
