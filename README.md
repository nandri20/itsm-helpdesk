# Sistem Manajemen Layanan IT (ITSM) & Helpdesk Internal (MVP v1.2)

Aplikasi web terpusat untuk penanganan kendala IT berbasis **Scan Barcode & QR Code tanpa login**, pelacakan status perbaikan publik, inventaris aset perangkat IT (*Asset Management*), serta penjadwalan pemeliharaan preventif otomatis (*Preventive Maintenance*).

---

## 🎯 Analisis Terhadap Dokumen PRD

Berdasarkan dokumen PRD versi 1.2, sistem dirancang untuk menghilangkan friksi pelaporan bagi karyawan (Guest/End-User) sekaligus memberikan visibilitas penuh bagi staf IT internal:

| Modul PRD | Kebutuhan Utama | Implementasi pada Sistem |
| :--- | :--- | :--- |
| **Modul 1: Helpdesk & Ticketing** | Form lapor otomatis terisi saat scan QR, nomor resi unik, lacak status tanpa login, kelola tiket IT. | • Parameter `?asset_id=XYZ` & kamera scanner browser langsung mengisi identitas alat.<br>• Resi unik `T-IT-YYMMDD-XXX`.<br>• Pelacakan publik dengan progress timeline 4 tahap.<br>• Portal teknisi untuk update status & catatan solusi. |
| **Modul 2: Asset Management** | Master data aset (CRUD), generator barcode/QR siap cetak, fitur *Scan for History* teknisi. | • Master aset lengkap (Tag, Nama, Kategori, Dept, Lokasi, Specs, Status).<br>• Generator QR Code & Barcode Code128 siap cetak stiker label thermal/kertas stiker.<br>• Riwayat kerusakan & perbaikan lengkap per perangkat. |
| **Modul 3: Preventive Maintenance** | Penjadwalan tugas rutin, auto-generate tiket `Open` saat jatuh tempo. | • Manajemen jadwal (Frekuensi 7/14/30/90 hari).<br>• Background scheduler + tombol manual auto-generate tiket `Maintenance` ke antrean teknisi. |
| **Modul 4: Asset Loan / Handover** | Peminjaman perangkat IT (laptop, proyektor, scanner portable, modem darurat) untuk rapat, seminar, atau dokter tamu. | • Nomor peminjaman unik `P-IT-YYMMDD-XXX`, multi-perangkat per transaksi.<br>• Pencatatan tanggal pinjam, batas waktu kembali, status otomatis *Terlambat*.<br>• Tanda tangan digital (e-signature) peminjam & penerimaan langsung di layar sentuh HP.<br>• Verifikasi fisik pengembalian via scan barcode/QR dan restore status aset otomatis. |
| **Modul 5: Spare Part Inventory** | Stok suku cadang perbaikan yang bisa dipakai saat menangani barang rusak. | • Master part (kode `SP-YYMMDD-XXX`, nama, kategori, satuan, harga, lokasi, supplier).<br>• Stok awal, restock, dan pemakaian dengan pencatatan mutasi `Masuk`/`Keluar` (`before_stock` → `after_stock`).<br>• Pemakaian part otomatis memotong stok, tercatat di log tiket, dan memicu notifikasi jika stok menipis.<br>• Alert stok minimum + filter "stok menipis" pada dashboard. |
| **Non-Fungsional** | Mobile-first, on-premise VM Ubuntu, autentikasi terbatas staff IT. | • UI Tailwind mobile-first responsif di kamera HP.<br>• **PostgreSQL Database** independen (`itsm_helpdesk_db`) terisolasi penuh dari database lain.<br>• Script auto-deploy systemd + Nginx untuk Ubuntu VM. |

---

## 🗄️ Konfigurasi Database (PostgreSQL)

Aplikasi menggunakan database PostgreSQL mandiri:

* **Nama Database:** `itsm_helpdesk_db` *(Terpisah total dari database lain seperti `ewarga_db`)*
* **Docker (VM Ubuntu):** `db:5432` — service `postgres:16-alpine` di dalam `docker-compose.yml`
* **Lokal (tanpa Docker):** `127.0.0.1:5432` (atau port lain sesuai `.env`)
* **User:** `postgres`
* **File Konfigurasi:** `.env` (contoh Docker: `.env.docker`)

Tabel yang dibuat otomatis oleh sistem:
1. `assets` (Master inventaris perangkat IT)
2. `tickets` (Tiket pelaporan kendala & audit SLA kedatangan teknisi)
3. `ticket_logs` (Jejak aktivitas dan status perbaikan)
4. `maintenance_schedules` (Jadwal pemeliharaan preventif rutin)
5. `users` (Akun login staf IT Admin dan Teknisi)
6. `departments`, `notifications`
7. `asset_disposals`, `asset_disposal_items`, `asset_disposal_logs` (Pemusnahan aset)
8. `asset_loans`, `asset_loan_items`, `asset_loan_logs` (Peminjaman / handover)
9. `spare_parts`, `spare_part_movements` (Stok & mutasi suku cadang)

---

## 👥 Akun Bawaan (Default Credentials)

Sistem telah di-seed dengan dua akun staff IT:

| Peran | Username | Password | Keterangan |
| :--- | :--- | :--- | :--- |
| **IT Manager (Admin)** | `admin` | `admin123` | Akses penuh: CRUD Aset, Cetak Barcode, Atur Jadwal Maintenance, Kelola Tiket |
| **Teknisi IT (Staff)** | `teknisi` | `teknisi123` | Eksekusi tiket, update catatan teknis, *Scan for History* perbaikan |

> *Catatan: End-User (Karyawan umum) **TIDAK PERLU LOGIN**. Karyawan cukup scan QR atau input nomor tiket.*

---

## 🚀 Cara Menjalankan Aplikasi

### 1. Deployment via Docker di Virtual Machine (VM) Ubuntu [Direkomendasikan]

Stack Docker terdiri dari **3 service**:

| Service | Fungsi | Volume / Port |
| :--- | :--- | :--- |
| `db` | PostgreSQL 16 (schema dari `docker/init-schema.sql`) | `itsm_postgres_data` |
| `db-init` | Jalankan `initDb()` + restore `itsm_backup.sql` **hanya jika database masih kosong** | sekali jalan |
| `app` | Web ITSM Helpdesk | `3001:3001`, `itsm_uploads_data` |

Data tetap aman saat container di-rebuild karena menggunakan Docker volume. Sebelum rebuild, skrip deployment otomatis membuat dump cadangan ke folder `backups/`.

#### Langkah Cepat (Otomatis — Direkomendasikan):
```bash
# 1. Pindah ke direktori proyek di server VM
cd /opt/itsm-helpdesk

# 2. Berikan izin eksekusi skrip
chmod +x deploy-docker.sh

# 3. Jalankan deployment (install Docker bila belum ada)
./deploy-docker.sh
```

#### Langkah Manual via Docker Compose (DB PostgreSQL di host Ubuntu):
```bash
# 1. Pastikan Docker & Docker Compose plugin terpasang
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin

# 2. Siapkan environment bila belum ada (.env existing JANGAN ditimpa)
[ -f .env ] || cp .env.docker .env

# 3. Pastikan override aktif: DB host 127.0.0.1 & app port 3002
#    (file docker-compose.override.yml otomatis digabung docker compose)
cat > docker-compose.override.yml <<'EOF'
services:
  app:
    environment:
      DB_HOST: 127.0.0.1
      PORT: 3002
EOF

# 4. Jalankan HANYA service app (tidak ada container db; nginx & PostgreSQL tidak disentuh)
sudo docker compose up -d --build app

# 5. Cek status & log
sudo docker compose ps
sudo docker compose logs -f app
```

Aplikasi dapat diakses di:
- **`https://<IP-VM-ANDA>:3001`** (misal: `https://203.145.63.194:3001`)

> Nginx di VM meneruskan `https://<IP>:3001` → `127.0.0.1:3002` (lihat `itsm-3001-ssl`). Jadi container aplikasi wajib berjalan di port 3002, mengarah ke PostgreSQL lokal Ubuntu via `127.0.0.1:5432`.

> **Catatan database:** Tabel baru (peminjaman & spare part) dibuat otomatis oleh `initDb()` saat container app restart — tidak perlu `pg_dump`/import manual. Untuk cadangan kode sebelum deploy, skrip deploy membuat `backups/pre_deploy_<timestamp>.tar.gz`. Lihat `MIGRATION.md` untuk detail migrasi aman.

---

### 2. Di Komputer Lokal (Windows / macOS / Linux tanpa Docker)

Pastikan telah terpasang **Node.js (versi 20+)** dan **PostgreSQL**.

```bash
# Pindah ke direktori proyek
cd itsm-helpdesk

# Pasang dependensi
npm install

# Jalankan server
npm start
```

Buka browser di: **`http://localhost:3001`**

---

### 4. Deploy Perubahan dari Laptop ke Server Docker (Otomatis 1-Klik)

Setiap kali Anda mengubah kode (frontend/backend) di laptop dan ingin mengirimkannya ke server VM:

**Dari Windows (Laptop Anda):**
1. Cukup klik ganda (*double-click*) file **`deploy.bat`** (atau jalankan di terminal).
2. Skrip akan otomatis:
   - Mengompres hanya file yang berubah (hanya ~80 KB, tanpa mengikutsertakan folder `node_modules` yang besar).
   - Mengunggahnya ke server VM via SCP.
   - Mengekstrak dan me-rebuild container Docker di server dalam hitungan detik.
   - Menampilkan status container yang baru aktif.

Atau jalankan via PowerShell:
```powershell
.\deploy-to-server.ps1
```

---

## 🔍 Alur Penggunaan Fitur

### 1. Pelaporan Masalah oleh Karyawan (End-User)
1. Karyawan membuka kamera HP dan memindai QR Code di stiker perangkat.
2. Halaman otomatis terbuka dengan identitas alat terisi (misal: *Printer Epson L3110 - Dept Finance*).
3. Karyawan melengkapi Nama, Departemen, Urgensi, Masalah, dan lampiran foto (opsional).
4. Klik **Kirim Laporan** -> Muncul popup **Nomor Tiket Unik** (misal: `T-IT-261021-003`).

### 2. Pelacakan Tiket Mandiri (Guest Tracking)
1. Karyawan membuka menu **Lacak Tiket**.
2. Masukkan nomor tiket `T-IT-261021-003`.
3. Tampil status terkini: *Open* -> *In Progress* -> *Resolved* -> *Closed*, beserta catatan perbaikan teknisi secara transparan.

### 3. Penanganan oleh Teknisi IT
1. Klik tombol **Portal IT** di pojok kanan atas, login dengan akun `teknisi`.
2. Masuk ke tab **Antrean Tiket**, pilih tiket yang ingin dikerjakan, klik **Kelola**.
3. Ubah status menjadi `In Progress` saat mulai memeriksa, dan ketik catatan solusi perbaikan saat selesai (`Resolved`). Status aset otomatis diperbarui kembali menjadi `Aktif`.

### 4. Cetak Stiker Barcode & QR Code (Admin IT)
1. Buka tab **Master Aset**.
2. Klik tombol ikon QR pada aset yang diinginkan.
3. Modal label stiker muncul menampilkan Nama Perangkat, Asset Tag, QR Code interaktif, dan Barcode Code-128.
4. Klik **Cetak Stiker Sekarang** untuk langsung mencetak via printer stiker.

### 5. Scan for History (Inspeksi Lapangan)
1. Teknisi di lapangan membuka tab **Scan for History**.
2. Scan QR pada perangkat fisik atau pilih nama perangkat.
3. Seluruh riwayat kerusakan masa lalu, frekuensi gangguan, dan tindakan teknisi sebelumnya akan langsung muncul.

### 6. Preventive Maintenance Otomatis
1. Jadwal rutin diperiksa otomatis oleh server di background setiap 30 menit.
2. Ketika tanggal jatuh tempo tiba (`next_due_date <= hari ini`), tiket berjenis `Maintenance` otomatis dibuat di antrean teknisi dengan status `Open`.
3. Admin juga dapat menekan tombol **"Jalankan Auto-Ticket Sekarang"** kapan saja untuk pemeriksaan manual langsung.

### 7. Peminjaman & Handover Perangkat IT
1. Masuk ke **Portal IT → tab Peminjaman**, klik **Catat Peminjaman**.
2. Isi nama peminjam, unit, keperluan/acara, tanggal pinjam, dan batas waktu kembali.
3. Tambah perangkat melalui dropdown atau **Scan Barcode** stiker aset (bisa banyak sekaligus).
4. Peminjam menggambar **tanda tangan digital** langsung pada canvas dengan jari/stylus, lalu simpan. Sistem menerbitkan nomor seperti `P-IT-261127-001` dan status aset berubah menjadi `Dipinjam`.
5. Saat kembali, buka **Detail** peminjaman, opsional scan tiap perangkat untuk verifikasi fisik, lalu minta petugas penerima menandatangani canvas **Tanda Tangan Penerimaan** dan klik **Selesaikan Pengembalian**.
6. Status aset otomatis kembali ke kondisi semula. Peminjaman yang melewati batas waktu otomatis ditandai **Terlambat** pada dashboard.

### 8. Inventaris & Pemakaian Spare Part
1. Buka **Portal IT → tab Spare Part**, lalu klik **Tambah Part** untuk mendaftarkan suku cadang (kode dapat di-generate otomatis). Isi stok awal dan batas stok minimum.
2. Gunakan tombol **Restock Stok** untuk menambah stok; setiap mutasi tercatat dengan jumlah sebelum/sesudah, petugas, dan supplier.
3. Saat menangani tiket kerusakan, buka tiket tersebut lalu klik **Gunakan Part** pada panel *Spare Part Perbaikan* (atau dari tab Spare Part). Pilih part, jumlah, tiket terkait, dan catatan.
4. Sistem memotong stok secara atomik (tidak bisa minus), mencatat mutasi `Keluar`, menambah catatan ke log tiket, serta mengirim notifikasi bila stok mencapai batas minimum.
