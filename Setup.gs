/**
 * Setup.gs — Inisialisasi struktur Google Sheets dan trigger harian untuk exoda.
 * Aman dijalankan ulang tanpa menghapus data yang sudah ada.
 */

var EXODA_TIMEZONE = 'Asia/Jakarta';

var SHEET_NAMES = {
  TRANSAKSI: 'Transaksi',
  KATEGORI: 'Kategori',
  TAGIHAN: 'Tagihan',
  PENGATURAN: 'Pengaturan'
};

var SHEET_HEADERS = {
  Transaksi: ['id', 'tanggal', 'keterangan', 'nominal', 'kategori', 'sumber', 'dibuat_pada'],
  Kategori: ['nama', 'kata_kunci', 'ikon', 'warna'],
  Tagihan: ['id', 'nama', 'nominal', 'tgl_jatuh_tempo', 'aktif', 'bulan_terakhir_bayar', 'bulan_terakhir_diingatkan'],
  Pengaturan: ['kunci', 'nilai']
};

var DEFAULT_CATEGORIES = [
  ['Makanan', 'makan, nasi, sarapan, lunch, dinner, bakso, mie, ayam, warteg, soto, sate, snack, roti, cemilan, gorengan, geprek, padang', 'utensils', '#F97316'],
  ['Minuman', 'kopi, teh, es, boba, matcha, jus, air, galon, susu, cafe, kafe, latte, americano, minuman', 'coffee', '#3B82F6'],
  ['Transportasi', 'bensin, pertalite, pertamax, parkir, tol, ojek, gojek, grab, maxim, transjakarta, krl, mrt, kereta, bus, taxi, taksi', 'car', '#8B5CF6'],
  ['Belanja', 'belanja, indomaret, alfamart, supermarket, minimarket, tokped, tokopedia, shopee, lazada, baju, sabun, skincare, tisu', 'shopping-bag', '#EC4899'],
  ['Tagihan', 'listrik, pln, pdam, internet, wifi, indihome, biznet, kos, kontrakan, sewa, pulsa, paket data, telkom, bpjs, asuransi, cicilan', 'receipt', '#14B8A6'],
  ['Hiburan', 'nonton, bioskop, netflix, spotify, youtube, game, steam, konser, liburan, wisata, karaoke, buku', 'film', '#F59E0B'],
  ['Kesehatan', 'obat, apotek, dokter, klinik, rumah sakit, vitamin, cek lab, dokter gigi', 'heart-pulse', '#10B981'],
  ['Lainnya', 'lainnya, lain, sedekah, infak, donasi, hadiah, kado, servis, laundry', 'grid', '#6B7280']
];

/**
 * Mengambil objek Spreadsheet aktif atau berdasarkan Script Property SPREADSHEET_ID.
 * @return {GoogleAppsScript.Spreadsheet.Spreadsheet}
 */
function getExodaSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) {
    return ss;
  }
  var props = PropertiesService.getScriptProperties();
  var ssId = props ? props.getProperty('SPREADSHEET_ID') : null;
  if (ssId) {
    return SpreadsheetApp.openById(ssId);
  }
  throw new Error('Spreadsheet tidak ditemukan. Jalankan script ini terikat pada Google Sheets atau atur Script Property SPREADSHEET_ID.');
}

/**
 * Membuat seluruh sheet, header, kategori awal, pengaturan awal, dan trigger harian.
 * Aman dijalankan ulang berkali-kali tanpa menghapus data pengguna.
 */
function setupExoda() {
  var ss = getExodaSpreadsheet_();

  ensureSheetWithHeader_(ss, SHEET_NAMES.TRANSAKSI, SHEET_HEADERS.Transaksi, [1, 2, 3, 5, 6, 7]);
  ensureSheetWithHeader_(ss, SHEET_NAMES.KATEGORI, SHEET_HEADERS.Kategori, [1, 2, 3, 4]);
  ensureSheetWithHeader_(ss, SHEET_NAMES.TAGIHAN, SHEET_HEADERS.Tagihan, [1, 2, 6, 7]);
  ensureSheetWithHeader_(ss, SHEET_NAMES.PENGATURAN, SHEET_HEADERS.Pengaturan, [1, 2]);

  seedDefaultCategoriesIfEmpty_(ss);
  seedDefaultSettingsIfMissing_(ss);
  ensureDailyTrigger_();

  return {
    ok: true,
    message: 'Setup exoda selesai tanpa menghapus data yang ada.'
  };
}

/**
 * Memastikan sheet ada dan memiliki baris header pada baris 1.
 * Kolom pada textColIndexes diformat sebagai plain text (@) agar tanggal/bulan tidak berubah otomatis.
 */
function ensureSheetWithHeader_(ss, sheetName, headers, textColIndexes) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  var lastRow = sheet.getLastRow();
  if (lastRow === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else {
    var existingHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    var isHeaderEmpty = existingHeaders.every(function (cell) {
      return String(cell || '').trim() === '';
    });
    if (isHeaderEmpty) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  }

  if (textColIndexes && textColIndexes.length > 0) {
    var maxRows = Math.max(sheet.getMaxRows(), 2);
    for (var i = 0; i < textColIndexes.length; i++) {
      sheet.getRange(2, textColIndexes[i], maxRows - 1, 1).setNumberFormat('@');
    }
  }

  return sheet;
}

/**
 * Mengisi kategori awal hanya jika sheet Kategori masih kosong (hanya header).
 */
function seedDefaultCategoriesIfEmpty_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
  if (sheet.getLastRow() <= 1) {
    sheet.getRange(2, 1, DEFAULT_CATEGORIES.length, DEFAULT_CATEGORIES[0].length).setValues(DEFAULT_CATEGORIES);
  }
}

/**
 * Mengisi pengaturan default jika kunci belum ada di sheet Pengaturan.
 */
function seedDefaultSettingsIfMissing_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
  var lastRow = sheet.getLastRow();
  var existingKeys = {};

  if (lastRow > 1) {
    var rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      var key = String(rows[i][0] || '').trim();
      if (key) {
        existingKeys[key] = true;
      }
    }
  }

  var ownerEmail = '';
  try {
    ownerEmail = Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail() || '';
  } catch (e) {
    ownerEmail = '';
  }

  var defaults = [
    ['budget_bulanan', '3000000'],
    ['email_tujuan', ownerEmail],
    ['nama_pengguna', 'Pemilik'],
    ['notif_80_bulan', ''],
    ['notif_100_bulan', '']
  ];

  var toAppend = [];
  for (var j = 0; j < defaults.length; j++) {
    if (!existingKeys[defaults[j][0]]) {
      toAppend.push(defaults[j]);
    }
  }

  if (toAppend.length > 0) {
    var startRow = Math.max(sheet.getLastRow() + 1, 2);
    var range = sheet.getRange(startRow, 1, toAppend.length, 2);
    range.setNumberFormat('@');
    range.setValues(toAppend);
  }
}

/**
 * Memastikan trigger harian untuk runDailyChecks hanya dibuat sekali.
 */
function ensureDailyTrigger_() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'runDailyChecks') {
      return;
    }
  }
  ScriptApp.newTrigger('runDailyChecks')
    .timeBased()
    .atHour(8)
    .everyDays(1)
    .inTimezone(EXODA_TIMEZONE)
    .create();
}
