# AGENT.md — Panduan & Batasan Wajib AI Agent

Dokumen ini **WAJIB** dibaca di awal setiap sesi agar agent tetap fokus pada tujuan, tidak melupakan deliverables, mematuhi batasan sistem, dan selalu menggunakan skill Antigravity yang tersedia.

## 1. Tujuan Awal & Deliverables Wajib
- **Tujuan:** Membangun dan men-deploy aplikasi **Ratel Cell Server Monitor** di `D:\Coding\server-monitor` dan menjalankannya di Ratel Cell (`~/apps/server-monitor`, port `3000`).
- **Harus Berhasil Berjalan:**
  1. `GET /health` di port `3000` tetap merespons `200 OK` dengan JSON kesehatan server.
  2. Dashboard web monitoring tampil rapi di desktop & mobile, menampilkan CPU, RAM, Disk, Uptime, status PM2 (`wa-bot`, `server-monitor`, `tunnel-*`), dan URL Cloudflare Tunnel aktif secara realtime.
  3. Terverifikasi berjalan di Ratel Cell melalui `pm2` (`server-monitor` status `online`) dan dapat diakses via Cloudflare Tunnel publik.
  4. Semua task di `TASK_PROGRESS.json` diperbarui sesuai progres nyata.

## 2. Batasan Ketat (DILARANG DIUBAH)
1. **Jangan sentuh atau ubah `~/apps/wa-bot`** (kode, `.env`, maupun folder `auth_info/` sesi WhatsApp).
2. **Jangan ubah `~/apps/tunnel-manager`**, `$PREFIX/bin/ratel-tunnel`, atau `$PREFIX/bin/termux`.
3. **Jangan menimpa `/sdcard/Server/TASK_PROGRESS.json`** atau `/sdcard/Server/TUNNEL_URLS.json` secara sembarangan — file tersebut dikelola bersama oleh `agy_hp`, `agy_laptop`, dan `tunnel-runner.js`.
4. **Jangan mematikan `sshd` atau `termux-wake-lock`**, dan jangan mengubah `~/.termux/boot/start-server.sh`.
5. **Jangan mengubah port `server-monitor`** — port harus tetap `3000` agar `tunnel-server-monitor` tetap terhubung tanpa perlu konfigurasi ulang.
6. **Jangan gunakan Docker** atau dependensi native yang gagal compile di Termux `aarch64` Android 8.

## 3. Kewajiban Penggunaan Skill Antigravity (Senior Full-Stack Standard)
Sebelum mulai bekerja pada setiap fase, agent **WAJIB** mengecek dan membaca `SKILL.md` dari skill yang relevan sesuai konteks tugas:

- **Perencanaan & Arsitektur:**
  - `brainstorming` — Eksplorasi desain & requirements sebelum mulai implementasi.
  - `writing-plans` — Menyusun rencana kerja bertahap sebelum menyentuh kode.
- **Anti-Slop & Code Hygiene (Wajib di setiap penulisan kode & UI):**
  - `antislop` (core filter) + `antislop-code` (bersihkan komentar AI-slop, pertahankan komentar bernilai).
  - `antislop-ui`, `antislop-copywriting`, `antislop-human`, `antislop-layoutmobile` — Pastikan UI, copy, aksesibilitas, dan layout mobile bebas dari pola generik AI.
- **Kualitas Kode, Kesederhanaan & Refactoring:**
  - `ponytail` — Solusi paling sederhana dan tepat guna tanpa over-engineering.
  - `ponytail-review` / `ponytail-audit` — Review kualitas diff, keamanan, performa, dan dead code.
  - `coding-guidelines`, `safe-refactor`, `surgical-patch`, `investigate-first`.
- **Frontend & Web Quality:**
  - `frontend-design`, `web-design-guidelines`, `web-quality-audit`, `core-web-vitals`, `accessibility`.
- **Keamanan & Best Practices:**
  - `security-best-practices`, `security-threat-model`, `best-practices` — Wajib dijalankan sebelum deploy/commit (validasi input, whitelist command/service, tidak ada secret bocor).
- **Kebersihan GitHub & Penghapusan Jejak AI:**
  - `remove-ai-marks` & `clean-user-facing-text` — Pastikan **tidak ada** jejak AI, watermark, atau `Co-Authored-By` / atribusi model AI di kode, dokumentasi, maupun commit/PR GitHub.
- **Verifikasi & Eksekusi:**
  - `verification-before-completion`, `requesting-code-review`, `antigravity-autonomous-mode`.

## 4. Aturan Otonomi & Eksekusi (Tanpa Tanya Izin Akses)
- **Wajib aktifkan & patuhi `antigravity-autonomous-mode`** untuk seluruh pengerjaan di `D:\Coding\server-monitor\**`, instalasi paket (`npm`), akses jaringan/SSH ke Ratel Cell (`u0_a211@192.168.137.48:8022`), deployment ke `~/apps/server-monitor`, restart `pm2 server-monitor`, dan pengujian endpoint/UI.
- **DILARANG bertanya izin akses** (seperti izin baca/tulis file di workspace, menjalankan perintah terminal, koneksi SSH, atau deploy ke `~/apps/server-monitor`). Eksekusi langsung secara mandiri sampai selesai dan siap dites user.
- **Kapan boleh bertanya ke user:** Hanya untuk keputusan **desain UI/UX, arsitektur teknis, atau cakupan fitur** yang ambigu/belum ditentukan di `PRD.md` dan `PLAN.md`.

## 5. Aturan Verifikasi
- Jangan pernah mengklaim fitur berjalan sebelum menguji endpoint (`/health`, `/api/overview`) dan UI secara langsung.
- Selalu update `D:\Coding\server-monitor\TASK_PROGRESS.json` setiap kali menyelesaikan satu task (`MON-01` s.d. `MON-06`).
