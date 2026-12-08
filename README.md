<p align="center">
  <img src="./Logo_EXODA.png" alt="Logo EXODA" width="240">
</p>

<h1 align="center">exoda — Aplikasi Pencatatan Pengeluaran Pribadi</h1>

<p align="center">Web app mobile-first berbasis <strong>Google Apps Script</strong> dan <strong>Google Sheets</strong> sesuai <a href="./PRD%20exoda.md">PRD exoda.md</a>.</p>

## Struktur File

- `Code.gs` — Entry point `doGet`, parser Catat Kilat, CRUD transaksi & tagihan, notifikasi budget (80% & 100%), pengingat tagihan H-3, dan export CSV.
- `Setup.gs` — Inisialisasi sheet (`Transaksi`, `Kategori`, `Tagihan`, `Pengaturan`), header, kategori awal, dan trigger harian (`runDailyChecks`). Aman dijalankan ulang tanpa menghapus data.
- `Index.html` — Antarmuka responsif (HP & Laptop), grafik Chart.js (donat kategori & batang 7 hari), dan integrasi `google.script.run`.
- `appsscript.json` — Konfigurasi Apps Script (`Asia/Jakarta`, akses web app `MYSELF`).

## Cara Deploy ke Google Apps Script

1. Buat Google Sheets baru di Google Drive Anda (misalnya beri nama `exoda`).
2. Buka menu **Extensions > Apps Script**.
3. Di editor Apps Script:
   - Salin isi `Code.gs` ke file `Code.gs`.
   - Buat file script baru bernama `Setup` dan salin isi `Setup.gs`.
   - Buat file HTML baru bernama `Index` dan salin isi `Index.html`.
   - (Opsional) Aktifkan tampilan `appsscript.json` di **Project Settings > Show "appsscript.json" manifest file in editor**, lalu sesuaikan isinya dengan `appsscript.json`.
4. Pilih fungsi `setupExoda` di toolbar atas lalu klik **Run** untuk membuat seluruh sheet, kategori awal, pengaturan default, dan trigger harian pukul 08:00 WIB (izinkan akses saat diminta Google).
5. Klik **Deploy > New deployment**:
   - **Select type:** Web app
   - **Execute as:** Me
   - **Who has access:** Only myself
6. Buka URL Web App yang dihasilkan (bisa ditambahkan ke Home Screen HP untuk akses cepat).
