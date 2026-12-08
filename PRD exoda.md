# PRD exoda: Aplikasi Pencatatan Pengeluaran Pribadi

Draft v0.1 · 8 Desember 2026

## 1. Ringkasan

exoda adalah web app mobile-first untuk mencatat pengeluaran pribadi secepat mengetik pesan. Dibangun dengan Google Apps Script, dengan Google Sheets sebagai database.

**Masalah:** pencatatan manual terasa merepotkan, tagihan mudah terlupa, dan budget baru terasa jebol setelah terlambat.

**Target pengguna:** satu orang (pemilik aplikasi).

## 2. Tujuan dan ukuran sukses

| Tujuan | Ukuran sukses |
| --- | --- |
| Pencatatan cepat | Satu transaksi tersimpan dalam waktu di bawah 10 detik |
| Kebiasaan terbentuk | Mencatat minimal 5 hari per minggu selama sebulan pertama |
| Tagihan terkendali | Tidak ada tagihan terdaftar yang telat dibayar |
| Budget terpantau | Peringatan diterima saat pemakaian mencapai 80% dan 100% |

## 3. Ruang lingkup

**Masuk versi 1:** catat kilat, tagihan rutin, ringkasan, batas budget, export CSV, serta edit dan hapus transaksi.

**Tidak masuk versi 1:** pemasukan dan saldo, banyak pengguna, scan struk, integrasi bank atau e-wallet, mode offline.

## 4. Kebutuhan fitur

### F1. Catat kilat

Pengguna mengetik misalnya "kopi 15rb" di satu kolom. Sistem memisahkan keterangan (kopi), nominal (15000), dan kategori (Minuman).

- Format nominal yang dikenali: 15000, 15.000, 15rb, 15k, 1,5jt.
- Kategori ditebak dari daftar kata kunci di sheet, tanpa AI.
- Hasil tebakan tampil sebelum disimpan dan bisa diganti manual.
- Tanggal otomatis hari ini dan bisa diubah.

**Kriteria diterima:** input tanpa nominal ditolak dengan pesan jelas. Kata yang tidak dikenal meminta pengguna memilih kategori.

### F2. Tagihan rutin dan pengingat

- Simpan nama, nominal, dan tanggal jatuh tempo bulanan.
- Trigger harian mengirim email pengingat pada H-3.
- Tombol "Sudah bayar" menambahkan transaksi pengeluaran secara otomatis.
- Jatuh tempo tanggal 29–31 memakai hari terakhir pada bulan yang lebih pendek.

**Kriteria diterima:** satu tagihan hanya bisa ditandai lunas sekali per bulan.

### F3. Ringkasan pengeluaran

- Total hari ini dan total bulan ini.
- Grafik donat per kategori, diurutkan dari yang terbesar.
- Grafik batang pengeluaran 7 hari terakhir.
- Pilihan melihat bulan sebelumnya.

**Kriteria diterima:** angka berubah setelah transaksi ditambah, diedit, atau dihapus.

### F4. Batas budget

- Pengguna menentukan jatah bulanan, dashboard menampilkan sisanya.
- Warna kuning mulai 80%, merah mulai 100%.
- Email otomatis dikirim saat menyentuh 80% dan 100%, masing-masing sekali per bulan.
- Jika satu transaksi langsung melewati 100%, hanya email 100% yang dikirim.

**Kriteria diterima:** menyimpan transaksi berikutnya tidak mengirim ulang email yang sama.

### F5. Export CSV

Pengguna memilih bulan, menekan tombol, lalu file `exoda-YYYY-MM.csv` terunduh. Kolom: tanggal, keterangan, kategori, nominal.

**Kriteria diterima:** total di file sama dengan total bulan tersebut di aplikasi.

## 5. Desain dan layout

Tema minimalism, mengacu pada gambar referensi: kartu bersudut membulat, banyak ruang kosong, angka besar, dan satu warna aksen.

### Gaya visual

| Elemen | Ketentuan |
| --- | --- |
| Latar | Putih gading #F7F7F5 |
| Kartu | Putih #FFFFFF, radius 20px, tanpa bayangan tebal |
| Teks | Utama #1A1A1A, sekunder #8A8A8A |
| Aksen | Kuning #FFD93D untuk kartu utama dan tombol |
| Status | Waspada #F5A623, lewat batas #E5484D, selalu disertai label teks |
| Font | Plus Jakarta Sans, nominal dicetak tebal |
| Ikon | Garis tipis, satu ikon per kategori |

### Layout layar

Navigasi bawah berisi Beranda, Laporan, Tagihan, dan Pengaturan.

| Layar | Susunan dari atas ke bawah |
| --- | --- |
| Beranda | Sapaan; kartu kuning berisi sisa budget dan progress bar; dua kartu kecil (hari ini, bulan ini); daftar transaksi terbaru; kolom catat kilat menempel di bawah |
| Laporan | Pilihan bulan; donat dengan total di tengah; daftar kategori dan persentase; batang 7 hari; tombol Export CSV |
| Tagihan | Total tagihan bulan ini; daftar tagihan dengan tanggal, nominal, status, dan tombol Sudah bayar; tombol tambah |
| Pengaturan | Budget bulanan; email tujuan; kategori dan kata kunci |

Kartu saldo, nomor rekening, dan pemasukan pada referensi diganti informasi budget karena exoda hanya mencatat pengeluaran.

### Responsif HP dan laptop

| Layar | Penyesuaian |
| --- | --- |
| HP (di bawah 768px) | Satu kolom, navigasi bawah, kolom catat kilat menempel di bawah |
| Laptop (768px ke atas) | Navigasi samping, kartu dalam dua kolom, kolom catat kilat di bagian atas |

## 6. Kebutuhan teknis

- Frontend: HTML Service (HTML, CSS, JavaScript), grafik memakai Google Charts atau Chart.js.
- Backend: Apps Script. Email lewat MailApp, pengingat lewat time-driven trigger.
- Akses: web app dibatasi hanya untuk akun pemilik.
- Zona waktu: Asia/Jakarta.
- Nominal disimpan sebagai bilangan bulat rupiah.
- LockService dipakai saat menulis data agar tidak tercatat ganda.

| Sheet | Kolom |
| --- | --- |
| Transaksi | id, tanggal, keterangan, nominal, kategori, sumber, dibuat\_pada |
| Kategori | nama, kata\_kunci, ikon, warna |
| Tagihan | id, nama, nominal, tgl\_jatuh\_tempo, aktif, bulan\_terakhir\_bayar, bulan\_terakhir\_diingatkan |
| Pengaturan | kunci, nilai (budget, email, status notifikasi) |

### Struktur file Apps Script

| File | Isi |
| --- | --- |
| Code.gs | `doGet`, simpan dan baca data, email, export, pengecekan harian |
| Setup.gs | Membuat sheet, header, kategori awal, dan trigger harian; aman dijalankan ulang tanpa menghapus data |
| Index.html | Tampilan semua layar, CSS di dalam tag `<style>` (termasuk aturan responsif), dan JavaScript di dalam tag `<script>` yang memanggil server lewat `google.script.run` |

`doGet` memakai `HtmlService.createHtmlOutputFromFile` dan menambahkan meta tag viewport agar tampilan pas di HP.

## 7. Rencana pengerjaan

1. Struktur sheet dan catat kilat.
2. Beranda dan ringkasan.
3. Batas budget dan email.
4. Export CSV.
5. Tagihan rutin dan trigger.

## 8. Risiko

| Risiko | Penanganan |
| --- | --- |
| Web app terasa lambat saat dibuka | Muat data bulan berjalan saja, tampilkan indikator loading |
| Tebakan kategori meleset | Koreksi manual sebelum simpan |
| Data terhapus tidak sengaja | Konfirmasi hapus, manfaatkan riwayat versi Sheets |
