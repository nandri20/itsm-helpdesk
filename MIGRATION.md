# Migrasi Perubahan ke Docker VM Ubuntu

Panduan ini hanya memindahkan **file yang berubah** ke server Docker yang sudah berjalan. Konfigurasi yang sudah ada di Ubuntu **tidak disentuh**.

## Yang TIDAK disalin / diubah

- `.env` dan `.env.docker` (koneksi database & public URL tetap mengikuti server)
- `docker-compose.yml`, `Dockerfile`
- nginx / systemd / firewall / PostgreSQL yang sudah terpasang di Ubuntu
- `data/`, `public/uploads/`, `backups/`
- skrip deploy lama (`deploy*.sh`, `deploy*.bat`, `deploy-to-server.ps1`)
- helper lokal `scripts/local-db.mjs` (khusus laptop, tidak dipakai di server)

## File yang disalin

| File | Alasan |
| :--- | :--- |
| `server/db.js` | Tabel baru: `asset_loans`, `asset_loan_items`, `asset_loan_logs`, `spare_parts`, `spare_part_movements` + migrasi status aset `Dipinjam` + sesi DB `timezone=Asia/Jakarta`. |
| `server/index.js` | Memaksa `TZ=Asia/Jakarta` pada proses Node. |
| `server/routes/api.js` | Endpoint Peminjaman/Handover dan Spare Part + pemakaian part. |
| `docker/init-schema.sql` | Menjaga schema Docker tetap sinkron (opsional, aplikasi tetap auto-migrate via `initDb()`). |
| `docker-compose.override.yml` | **File baru**, bukan pengganti `docker-compose.yml`. Mengarahkan app ke PostgreSQL host (`127.0.0.1`) dan port `3002` sesuai Nginx. |
| `public/index.html` | Tab Peminjaman & Spare Part, modal, dan penyesuaian responsif HP. |
| `public/js/app.js` | Logika e-signature, peminjaman, spare part, dan integrasi tiket. |
| `public/css/style.css` | Canvas tanda tangan & perbaikan layout mobile. |
| `package.json`, `package-lock.json` | Script `db:setup`/`db:start` untuk lokal (devDependency diabaikan di Docker karena `npm ci --omit=dev`). |
| `README.md` | Dokumentasi fitur baru. |
| `scripts/fix-ticket-times.js` | Utilitas koreksi jam tiket lama (dry-run default, `--apply --offset=...` untuk terapkan). |

> Database existing **tidak perlu di-backup manual atau di-import**. Saat container app restart, `initDb()` membuat tabel baru dan menjalankan migrasi secara idempoten (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... IF EXISTS`). Data lama tetap utuh.

## Cara menjalankan

Dari laptop Windows, di folder proyek:

```bat
migrate-changes.bat
```

Atau langsung:

```powershell
.\migrate-changes.ps1
```

Skrip akan:
1. Mengompres hanya file di atas menjadi `itsm-migration-<timestamp>.tar.gz`.
2. Mengunggahnya via SCP ke `$RemoteDir` (default `/opt/itsm-helpdesk`).
3. Di server: membuat backup file lama di `backups/pre_migration_<timestamp>.tar.gz`, mengekstrak file baru, lalu `docker compose up -d --build app`.
4. Health check `http://localhost:3001/` dan menampilkan status container.

> SSH memakai IP Tailscale `100.85.175.55` (port 22 terbuka). IP publik `203.145.63.194` hanya untuk akses web. Jika Tailscale SSH meminta verifikasi, buka URL yang muncul di terminal lalu ulangi perintah.

> **Port penting:** nginx sudah mendengar di port 3001 dan meneruskan ke aplikasi di port 3002 (`itsm-3001-ssl`: `proxy_pass http://127.0.0.1:3002`). Karena itu skrip rebuild menggunakan `sudo env PORT=3002 docker compose up -d --build app`. Jangan mengubah `.env`/compose hanya untuk memperbaiki 502 — cukup pastikan container berjalan di 3002.

Health check gagal? Lihat log dengan:

```bash
cd /opt/itsm-helpdesk
sudo docker compose logs -f app
```

## Skrip deploy yang sudah diselaraskan

| File | Fungsi |
| :--- | :--- |
| `deploy-docker.sh` | Deploy penuh di server Ubuntu. Tidak menimpa `.env` existing, tidak menyetel `DB_HOST=db`, tidak `docker compose down`, hanya `up -d --build app`, health check lewat `https://localhost:3001`. |
| `deploy-to-server.ps1` | Deploy update dari laptop. Daftar file sama seperti migrasi di atas (termasuk `docker-compose.override.yml`), backup file lama, rebuild app saja. |
| `deploy.bat` | Wrapper klik-dua-kali untuk `deploy-to-server.ps1`. |
| `deploy-ubuntu.sh` | Instalasi awal tanpa Docker. Nginx hanya dibuat bila belum ada, `proxy_pass` diarahkan ke `127.0.0.1:3001`. Untuk VM Docker existing, jangan jalankan skrip ini. |
| `migrate-changes.ps1` | Alternatif migrasi changes-only (sama dengan `deploy-to-server.ps1`, dipakai saat pertama kali pindah). |

## Rollback (jika diperlukan)

Di server:

```bash
cd /opt/itsm-helpdesk
tar -xzf backups/pre_migration_<timestamp>.tar.gz
sudo docker compose up -d --build app
```

Konfigurasi (.env, compose, nginx, PostgreSQL) tidak pernah disentuh, jadi tidak perlu dikembalikan.
