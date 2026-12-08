/**
 * Code.gs — Backend Google Apps Script untuk aplikasi pencatat pengeluaran pribadi exoda.
 */

var TIMEZONE = 'Asia/Jakarta';

/**
 * Entry point web app exoda.
 */
function doGet() {
  ensureSetupReady_();
  var template = HtmlService.createHtmlOutputFromFile('Index');
  template.setTitle('exoda — Pencatat Pengeluaran');
  template.addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover');
  return template;
}

/**
 * Memastikan sheet sudah tersedia sebelum operasi baca/tulis pertama.
 */
function ensureSetupReady_() {
  var ss = getExodaSpreadsheet_();
  var hasAll =
    ss.getSheetByName(SHEET_NAMES.TRANSAKSI) &&
    ss.getSheetByName(SHEET_NAMES.KATEGORI) &&
    ss.getSheetByName(SHEET_NAMES.TAGIHAN) &&
    ss.getSheetByName(SHEET_NAMES.PENGATURAN);
  if (!hasAll) {
    setupExoda();
  }
}

/* ============================================================================
 * Utilitas Tanggal & Format (Asia/Jakarta)
 * ========================================================================== */

function getNowJakarta_(nowDate) {
  var d = (nowDate && Object.prototype.toString.call(nowDate) === '[object Date]' && !isNaN(nowDate.getTime()))
    ? nowDate
    : new Date();
  var dateStr = Utilities.formatDate(d, TIMEZONE, 'yyyy-MM-dd');
  var monthKey = Utilities.formatDate(d, TIMEZONE, 'yyyy-MM');
  var timestamp = Utilities.formatDate(d, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  var parts = dateStr.split('-');
  return {
    date: d,
    year: parseInt(parts[0], 10),
    month: parseInt(parts[1], 10),
    day: parseInt(parts[2], 10),
    dateStr: dateStr,
    monthKey: monthKey,
    timestamp: timestamp
  };
}

function daysInMonth_(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatYmd_(year, month, day) {
  return year + '-' + pad2_(month) + '-' + pad2_(day);
}

function formatYm_(year, month) {
  return year + '-' + pad2_(month);
}

function parseYmdToUtcMs_(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!m) return NaN;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
  var ms = Date.UTC(y, mo - 1, d);
  var check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) {
    return NaN;
  }
  return ms;
}

function addMonthsYm_(ym, deltaMonths) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return '';
  var totalMonths = parseInt(m[1], 10) * 12 + (parseInt(m[2], 10) - 1) + deltaMonths;
  var y = Math.floor(totalMonths / 12);
  var mo = (totalMonths % 12 + 12) % 12 + 1;
  return formatYm_(y, mo);
}

function dueDateForYm_(ym, tglJatuhTempo) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return null;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var day = Math.min(Math.max(1, tglJatuhTempo), daysInMonth_(y, mo));
  return {
    monthKey: ym,
    year: y,
    month: mo,
    day: day,
    ymd: formatYmd_(y, mo, day)
  };
}

function diffCalendarDays_(fromYmd, toYmd) {
  var fromMs = parseYmdToUtcMs_(fromYmd);
  var toMs = parseYmdToUtcMs_(toYmd);
  if (isNaN(fromMs) || isNaN(toMs)) return NaN;
  return Math.round((toMs - fromMs) / 86400000);
}

function addDaysYmd_(ymd, deltaDays) {
  var ms = parseYmdToUtcMs_(ymd);
  if (isNaN(ms)) return '';
  var d = new Date(ms + deltaDays * 86400000);
  return formatYmd_(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function normalizeDateCell_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM-dd');
  }
  var s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s;
  }
  var slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slashMatch) {
    return slashMatch[3] + '-' + pad2_(parseInt(slashMatch[2], 10)) + '-' + pad2_(parseInt(slashMatch[1], 10));
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    return s.slice(0, 10);
  }
  return s;
}

function normalizeMonthCell_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM');
  }
  var s = String(val || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) {
    return s;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 7);
  }
  return '';
}

function formatRupiah_(amount) {
  var num = Math.round(Number(amount) || 0);
  var abs = Math.abs(num);
  var formatted = String(abs).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (num < 0 ? '-Rp' : 'Rp') + formatted;
}

function generateId_(prefix) {
  var uuid = '';
  try {
    uuid = Utilities.getUuid().slice(0, 8);
  } catch (e) {
    uuid = Math.random().toString(36).slice(2, 10);
  }
  return (prefix || 'id') + '_' + Date.now() + '_' + uuid;
}

/* ============================================================================
 * Pembacaan & Penulisan Sheet
 * ========================================================================== */

function readCategories_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var nama = String(rows[i][0] || '').trim();
    if (!nama) continue;
    list.push({
      rowNumber: i + 2,
      nama: nama,
      kata_kunci: String(rows[i][1] || '').trim(),
      ikon: String(rows[i][2] || 'grid').trim() || 'grid',
      warna: String(rows[i][3] || '#6B7280').trim() || '#6B7280'
    });
  }
  return list;
}

function readSettingsMap_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
  var map = {
    budget_bulanan: 0,
    email_tujuan: '',
    nama_pengguna: 'Pemilik',
    notif_80_bulan: '',
    notif_100_bulan: ''
  };
  if (!sheet || sheet.getLastRow() <= 1) return map;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i][0] || '').trim();
    if (!k) continue;
    var v = rows[i][1];
    if (k === 'budget_bulanan') {
      map[k] = Math.max(0, Math.round(Number(v) || 0));
    } else if (k === 'notif_80_bulan' || k === 'notif_100_bulan') {
      map[k] = normalizeMonthCell_(v);
    } else {
      map[k] = String(v === null || v === undefined ? '' : v).trim();
    }
  }
  return map;
}

function upsertSettings_(ss, updates) {
  var sheet = ss.getSheetByName(SHEET_NAMES.PENGATURAN);
  var lastRow = sheet.getLastRow();
  var rowIndexByKey = {};
  if (lastRow > 1) {
    var rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      var k = String(rows[i][0] || '').trim();
      if (k) rowIndexByKey[k] = i + 2;
    }
  }

  var keys = Object.keys(updates);
  for (var j = 0; j < keys.length; j++) {
    var key = keys[j];
    var val = String(updates[key] === null || updates[key] === undefined ? '' : updates[key]);
    if (rowIndexByKey[key]) {
      var cell = sheet.getRange(rowIndexByKey[key], 2);
      cell.setNumberFormat('@');
      cell.setValue(val);
    } else {
      var nextRow = Math.max(sheet.getLastRow() + 1, 2);
      var range = sheet.getRange(nextRow, 1, 1, 2);
      range.setNumberFormat('@');
      range.setValues([[key, val]]);
      rowIndexByKey[key] = nextRow;
    }
  }
}

function readAllTransactions_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i][0] || '').trim();
    var tanggal = normalizeDateCell_(rows[i][1]);
    var keterangan = String(rows[i][2] || '').trim();
    var nominal = Math.round(Number(rows[i][3]) || 0);
    var kategori = String(rows[i][4] || '').trim() || 'Lainnya';
    var sumber = String(rows[i][5] || 'manual').trim();
    var dibuatPada = rows[i][6] instanceof Date
      ? Utilities.formatDate(rows[i][6], TIMEZONE, 'yyyy-MM-dd HH:mm:ss')
      : String(rows[i][6] || '').trim();

    if (!id && !tanggal && !keterangan && nominal === 0) continue;
    list.push({
      rowNumber: i + 2,
      id: id || ('row_' + (i + 2)),
      tanggal: tanggal,
      keterangan: keterangan,
      nominal: nominal,
      kategori: kategori,
      sumber: sumber,
      dibuat_pada: dibuatPada
    });
  }
  return list;
}

function readBills_(ss) {
  var sheet = ss.getSheetByName(SHEET_NAMES.TAGIHAN);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i][0] || '').trim();
    var nama = String(rows[i][1] || '').trim();
    if (!id && !nama) continue;
    var aktifRaw = rows[i][4];
    var aktif = !(aktifRaw === false || String(aktifRaw).toLowerCase() === 'false');
    list.push({
      rowNumber: i + 2,
      id: id,
      nama: nama,
      nominal: Math.max(0, Math.round(Number(rows[i][2]) || 0)),
      tgl_jatuh_tempo: Math.min(31, Math.max(1, Math.round(Number(rows[i][3]) || 1))),
      aktif: aktif,
      bulan_terakhir_bayar: normalizeMonthCell_(rows[i][5]),
      bulan_terakhir_diingatkan: normalizeMonthCell_(rows[i][6])
    });
  }
  return list;
}

/* ============================================================================
 * Parser Catat Kilat (F1)
 * ========================================================================== */

/**
 * Memisahkan input teks cepat menjadi keterangan, nominal rupiah, dan tebakan kategori.
 * Contoh: "kopi 15rb" -> { ok: true, keterangan: "kopi", nominal: 15000, kategori: "Minuman", kategoriDikenali: true }
 */
function parseQuickInput(rawInput, categories) {
  var text = String(rawInput || '').trim().replace(/\s+/g, ' ');
  if (!text) {
    return {
      ok: false,
      error: 'Ketik pengeluaran terlebih dahulu, contoh: "kopi 15rb".'
    };
  }

  // Kandidat 1: Token dengan akhiran satuan (boleh menempel huruf, mis. kopi15rb, atau spasi, serta tanda baca di akhir)
  // Kandidat 2: Token dengan pemisah ribuan (15.000 / 15,000) atau prefix Rp atau angka polos >= 100
  var regex = /(?:(?:^|\s)((?:rp\.?\s*)?(?:\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:jt|juta|rb|ribu|k)|(?:rp\.?\s*)?\d{1,3}(?:\.\d{3})+|(?:rp\.?\s*)?\d{1,3}(?:,\d{3})+|(?:rp\.?\s*)\d+|\d+)|([a-zA-Z]+)(\d+(?:[.,]\d+)?\s*(?:jt|juta|rb|ribu|k)))(?=$|\s|[.,!?;:)])/gi;
  var matches = [];
  var ambiguousErrors = [];
  var match;
  while ((match = regex.exec(text)) !== null) {
    var fullToken;
    var startIdx;
    if (match[1]) {
      fullToken = match[1];
      startIdx = match.index + (match[0].length - fullToken.length);
    } else {
      fullToken = match[3];
      startIdx = match.index + match[2].length;
    }
    var endIdx = startIdx + fullToken.length;
    var parsed = parseNominalToken_(fullToken);
    if (parsed && parsed.error) {
      ambiguousErrors.push(parsed.error);
    } else if (parsed !== null) {
      matches.push({
        token: fullToken,
        start: startIdx,
        end: endIdx,
        value: parsed.value,
        hasSuffixOrFormat: parsed.hasSuffixOrFormat,
        hasPrefixRp: parsed.hasPrefixRp
      });
    }
  }

  if (matches.length === 0) {
    return {
      ok: false,
      error: ambiguousErrors[0] || 'Nominal tidak ditemukan. Gunakan format seperti 15000, 15.000, 15rb, 15k, atau 1,5jt.'
    };
  }

  // Pilih kandidat terbaik: prioritas yang punya satuan (rb/k/jt) atau format ribuan (15.000 / 15,000) atau prefix Rp, lalu >= 100
  var chosen = null;
  for (var i = matches.length - 1; i >= 0; i--) {
    if (matches[i].hasSuffixOrFormat || matches[i].hasPrefixRp) {
      chosen = matches[i];
      break;
    }
  }
  if (!chosen) {
    for (var j = matches.length - 1; j >= 0; j--) {
      if (matches[j].value >= 100) {
        chosen = matches[j];
        break;
      }
    }
  }

  if (!chosen) {
    return {
      ok: false,
      error: ambiguousErrors[0] || 'Nominal tidak ditemukan. Gunakan format seperti 15000, 15.000, 15rb, 15k, atau 1,5jt.'
    };
  }

  if (chosen.value <= 0) {
    return {
      ok: false,
      error: 'Nominal harus lebih dari Rp 0.'
    };
  }

  var before = text.slice(0, chosen.start).trim();
  var after = text.slice(chosen.end).replace(/^[.,!?;:)]+/, '').trim();
  var keterangan = (before + ' ' + after).trim().replace(/\s+/g, ' ');
  if (!keterangan) {
    return {
      ok: false,
      error: 'Keterangan pengeluaran belum diisi, contoh: "kopi 15rb".'
    };
  }

  var guessed = guessCategoryByKeywords_(keterangan, categories || []);
  return {
    ok: true,
    keterangan: keterangan,
    nominal: chosen.value,
    kategori: guessed.kategori,
    kategoriDikenali: guessed.matched,
    matchedKeyword: guessed.keyword
  };
}

function parseNominalToken_(token) {
  var raw = String(token || '').trim().toLowerCase();
  var hasPrefixRp = /^rp\.?\s*/.test(raw);
  var cleaned = raw.replace(/^rp\.?\s*/, '').replace(/\s+/g, '');
  if (!cleaned) return null;

  var unitMatch = /^(\d+(?:[.,]\d+)*)(jt|juta|rb|ribu|k)$/.exec(cleaned);
  if (unitMatch) {
    var rawNum = unitMatch[1];
    var unit = unitMatch[2];
    if (/^\d{1,3}([.,]\d{3})+$/.test(rawNum)) {
      return {
        error: 'Format nominal "' + token.trim() + '" ambigu. Gunakan format tanpa satuan (mis. 15.000) atau tanpa titik ribuan (mis. 15rb).'
      };
    }
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(rawNum)) {
      return null;
    }
    var multiplier = (unit === 'jt' || unit === 'juta') ? 1000000 : 1000;
    var numVal = parseFloat(rawNum.replace(',', '.'));
    if (isNaN(numVal)) return null;
    return {
      value: Math.round(numVal * multiplier),
      hasSuffixOrFormat: true,
      hasPrefixRp: hasPrefixRp
    };
  }

  if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
    return {
      value: parseInt(cleaned.replace(/\./g, ''), 10),
      hasSuffixOrFormat: true,
      hasPrefixRp: hasPrefixRp
    };
  }

  if (/^\d{1,3}(?:,\d{3})+$/.test(cleaned)) {
    return {
      value: parseInt(cleaned.replace(/,/g, ''), 10),
      hasSuffixOrFormat: true,
      hasPrefixRp: hasPrefixRp
    };
  }

  if (/^\d+$/.test(cleaned)) {
    return {
      value: parseInt(cleaned, 10),
      hasSuffixOrFormat: false,
      hasPrefixRp: hasPrefixRp
    };
  }

  return null;
}

function guessCategoryByKeywords_(keterangan, categories) {
  var text = String(keterangan || '').toLowerCase();
  var bestScore = 0;
  var bestCategory = '';
  var bestKeyword = '';

  for (var i = 0; i < categories.length; i++) {
    var cat = categories[i];
    var rawKeywords = String(cat.kata_kunci || '').split(',');
    for (var j = 0; j < rawKeywords.length; j++) {
      var kw = rawKeywords[j].trim().toLowerCase();
      if (!kw) continue;

      var escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var wordRegex = new RegExp('(?:^|\\s|[^a-z0-9])' + escaped + '(?:$|\\s|[^a-z0-9])', 'i');
      var score = 0;
      if (wordRegex.test(text)) {
        score = 100 + kw.length;
      } else if (kw.length >= 4 && text.indexOf(kw) !== -1) {
        score = 10 + kw.length;
      }

      if (score > bestScore) {
        bestScore = score;
        bestCategory = cat.nama;
        bestKeyword = kw;
      }
    }
  }

  if (bestScore > 0) {
    return { matched: true, kategori: bestCategory, keyword: bestKeyword };
  }
  return { matched: false, kategori: '', keyword: '' };
}

/* ============================================================================
 * Ringkasan, Dashboard & Laporan (F3)
 * ========================================================================== */

function getInitialData() {
  ensureSetupReady_();
  var ss = getExodaSpreadsheet_();
  var now = getNowJakarta_();
  return buildAppPayload_(ss, now.monthKey, now);
}

function getMonthlyReport(yearMonth) {
  ensureSetupReady_();
  var ss = getExodaSpreadsheet_();
  var now = getNowJakarta_();
  var targetMonth = /^\d{4}-\d{2}$/.test(String(yearMonth || '')) ? String(yearMonth) : now.monthKey;
  return buildMonthlyReportPayload_(ss, targetMonth, now);
}

function buildAppPayload_(ss, targetMonth, now) {
  var categories = readCategories_(ss);
  var settings = readSettingsMap_(ss);
  var allTransactions = readAllTransactions_(ss);
  var bills = readBills_(ss);

  var report = computeMonthlySummary_(allTransactions, categories, targetMonth, now);
  var enrichedBills = enrichBillsStatus_(bills, now);

  return {
    ok: true,
    today: now.dateStr,
    currentMonth: now.monthKey,
    settings: settings,
    categories: categories,
    bills: enrichedBills,
    report: report
  };
}

function buildMonthlyReportPayload_(ss, targetMonth, now) {
  var categories = readCategories_(ss);
  var allTransactions = readAllTransactions_(ss);
  return {
    ok: true,
    today: now.dateStr,
    currentMonth: now.monthKey,
    report: computeMonthlySummary_(allTransactions, categories, targetMonth, now)
  };
}

function computeMonthlySummary_(allTransactions, categories, targetMonth, now) {
  var catMap = {};
  for (var c = 0; c < categories.length; c++) {
    catMap[categories[c].nama] = categories[c];
  }

  var monthSet = {};
  monthSet[now.monthKey] = true;
  monthSet[targetMonth] = true;

  var monthTransactions = [];
  var monthTotal = 0;
  var todayTotal = 0;
  var dailyTotalsMap = {};
  var catTotalsMap = {};

  for (var i = 0; i < allTransactions.length; i++) {
    var trx = allTransactions[i];
    if (!trx.tanggal || trx.tanggal.length < 7) continue;
    var ym = trx.tanggal.slice(0, 7);
    monthSet[ym] = true;

    if (trx.tanggal === now.dateStr) {
      todayTotal += trx.nominal;
    }

    if (ym === targetMonth) {
      monthTransactions.push(trx);
      monthTotal += trx.nominal;
      dailyTotalsMap[trx.tanggal] = (dailyTotalsMap[trx.tanggal] || 0) + trx.nominal;
      catTotalsMap[trx.kategori] = (catTotalsMap[trx.kategori] || 0) + trx.nominal;
    } else if (targetMonth === now.monthKey) {
      // Tetap kumpulkan harian 7 hari terakhir meskipun lintas awal bulan (mis. tgl 1-6)
      dailyTotalsMap[trx.tanggal] = (dailyTotalsMap[trx.tanggal] || 0) + trx.nominal;
    }
  }

  // Urutkan transaksi terbaru dulu (berdasarkan tanggal desc, lalu dibuat_pada desc, lalu rowNumber desc)
  monthTransactions.sort(function (a, b) {
    if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? 1 : -1;
    if (a.dibuat_pada !== b.dibuat_pada) return a.dibuat_pada < b.dibuat_pada ? 1 : -1;
    return b.rowNumber - a.rowNumber;
  });

  // Donat per kategori, diurutkan dari yang terbesar
  var categoryBreakdown = [];
  var catNames = Object.keys(catTotalsMap);
  for (var j = 0; j < catNames.length; j++) {
    var name = catNames[j];
    var total = catTotalsMap[name];
    var meta = catMap[name] || { nama: name, ikon: 'grid', warna: '#6B7280' };
    categoryBreakdown.push({
      nama: name,
      ikon: meta.ikon,
      warna: meta.warna,
      total: total,
      percentage: monthTotal > 0 ? Math.round((total / monthTotal) * 10000) / 100 : 0
    });
  }
  categoryBreakdown.sort(function (a, b) {
    return b.total - a.total;
  });

  // Grafik batang pengeluaran 7 hari terakhir
  var anchorDate = now.dateStr;
  if (targetMonth !== now.monthKey) {
    var ymParts = targetMonth.split('-');
    var y = parseInt(ymParts[0], 10);
    var m = parseInt(ymParts[1], 10);
    anchorDate = formatYmd_(y, m, daysInMonth_(y, m));
  }

  var dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  var last7Days = [];
  for (var d = 6; d >= 0; d--) {
    var ymd = addDaysYmd_(anchorDate, -d);
    var utcMs = parseYmdToUtcMs_(ymd);
    var dayObj = new Date(utcMs);
    var dayLabel = dayNames[dayObj.getUTCDay()];
    last7Days.push({
      date: ymd,
      dayLabel: dayLabel,
      shortDate: ymd.slice(8, 10) + '/' + ymd.slice(5, 7),
      total: dailyTotalsMap[ymd] || 0
    });
  }

  var availableMonths = Object.keys(monthSet).sort().reverse();

  return {
    month: targetMonth,
    todayTotal: todayTotal,
    monthTotal: monthTotal,
    transactionCount: monthTransactions.length,
    transactions: monthTransactions,
    categoryBreakdown: categoryBreakdown,
    last7Days: last7Days,
    availableMonths: availableMonths
  };
}

function resolveTargetBillCycle_(bill, now) {
  var prevYm = addMonthsYm_(now.monthKey, -1);
  var nextYm = addMonthsYm_(now.monthKey, 1);
  var currDue = dueDateForYm_(now.monthKey, bill.tgl_jatuh_tempo);
  var nextDue = dueDateForYm_(nextYm, bill.tgl_jatuh_tempo);
  var diffNext = diffCalendarDays_(now.dateStr, nextDue.ymd);
  var paidYm = bill.bulan_terakhir_bayar || '';

  // 1. Cek tunggakan bulan sebelumnya yang memang aktif dan belum dibayar
  if (paidYm < prevYm && (paidYm !== '' || bill.bulan_terakhir_diingatkan === prevYm)) {
    var prevDue = dueDateForYm_(prevYm, bill.tgl_jatuh_tempo);
    return {
      targetMonthKey: prevYm,
      dueDay: prevDue.day,
      dueDate: prevDue.ymd,
      isPaid: false,
      isCarryOver: true
    };
  }

  // 2. Belum dibayar untuk bulan berjalan
  if (paidYm < now.monthKey) {
    // Jika dalam jendela H-3 bulan depan dan sudah diingatkan untuk bulan depan (atau belum pernah ada catatan bayar sebelumnya)
    if (diffNext >= 0 && diffNext <= 3 && (bill.bulan_terakhir_diingatkan === nextYm || paidYm === '')) {
      return {
        targetMonthKey: nextYm,
        dueDay: nextDue.day,
        dueDate: nextDue.ymd,
        isPaid: false,
        isCarryOver: false
      };
    }
    return {
      targetMonthKey: now.monthKey,
      dueDay: currDue.day,
      dueDate: currDue.ymd,
      isPaid: false,
      isCarryOver: false
    };
  }

  // 3. Sudah dibayar sampai bulan berjalan, cek jika masuk jendela H-3 untuk bulan depan
  if (paidYm === now.monthKey && diffNext >= 0 && diffNext <= 3) {
    return {
      targetMonthKey: nextYm,
      dueDay: nextDue.day,
      dueDate: nextDue.ymd,
      isPaid: false,
      isCarryOver: false
    };
  }

  // 4. Lunas untuk siklus aktif (atau sudah dibayar lebih awal untuk bulan depan)
  var paidDue = paidYm > now.monthKey ? dueDateForYm_(paidYm, bill.tgl_jatuh_tempo) : currDue;
  return {
    targetMonthKey: paidDue.monthKey,
    dueDay: paidDue.day,
    dueDate: paidDue.ymd,
    isPaid: true,
    isCarryOver: false
  };
}

function enrichBillsStatus_(bills, now) {
  var result = [];
  for (var i = 0; i < bills.length; i++) {
    var b = bills[i];
    var cycle = resolveTargetBillCycle_(b, now);
    var diffDays = diffCalendarDays_(now.dateStr, cycle.dueDate);

    var status = 'aktif';
    var statusLabel = 'Menunggu';
    if (!b.aktif) {
      status = 'nonaktif';
      statusLabel = 'Nonaktif';
    } else if (cycle.isPaid) {
      status = 'lunas';
      statusLabel = cycle.targetMonthKey > now.monthKey ? ('Lunas (' + cycle.targetMonthKey + ')') : 'Lunas';
    } else if (diffDays < 0) {
      status = 'terlewat';
      statusLabel = 'Terlewat ' + Math.abs(diffDays) + ' hari' + (cycle.isCarryOver ? ' (' + cycle.targetMonthKey + ')' : '');
    } else if (diffDays === 0) {
      status = 'jatuh_tempo';
      statusLabel = 'Jatuh tempo hari ini';
    } else if (diffDays <= 3) {
      status = 'segera';
      statusLabel = 'H-' + diffDays;
    } else {
      status = 'terjadwal';
      statusLabel = 'Tgl ' + cycle.dueDay;
    }

    result.push({
      id: b.id,
      nama: b.nama,
      nominal: b.nominal,
      tgl_jatuh_tempo: b.tgl_jatuh_tempo,
      dueDayThisMonth: cycle.dueDay,
      dueDateThisMonth: cycle.dueDate,
      targetMonthKey: cycle.targetMonthKey,
      aktif: b.aktif,
      bulan_terakhir_bayar: b.bulan_terakhir_bayar,
      bulan_terakhir_diingatkan: b.bulan_terakhir_diingatkan,
      isPaidThisMonth: cycle.isPaid,
      status: status,
      statusLabel: statusLabel
    });
  }
  result.sort(function (a, b) {
    return a.dueDayThisMonth - b.dueDayThisMonth;
  });
  return result;
}

/* ============================================================================
 * CRUD Transaksi & Notifikasi Budget (F1, F4)
 * ========================================================================== */

function addTransaction(payload) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var validated = validateTransactionPayload_(payload, now);
    if (!validated.ok) {
      return validated;
    }

    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    var id = generateId_('trx');
    var row = [
      id,
      validated.tanggal,
      validated.keterangan,
      validated.nominal,
      validated.kategori,
      validated.sumber,
      now.timestamp
    ];

    var nextRow = Math.max(sheet.getLastRow() + 1, 2);
    sheet.getRange(nextRow, 1, 1, 3).setNumberFormat('@');
    sheet.getRange(nextRow, 5, 1, 3).setNumberFormat('@');
    sheet.getRange(nextRow, 1, 1, 7).setValues([row]);

    var alertResult = null;
    if (validated.tanggal.slice(0, 7) === now.monthKey) {
      alertResult = checkAndSendBudgetAlerts_(ss, now);
    }

    var appData = buildAppPayload_(ss, now.monthKey, now);
    appData.savedId = id;
    appData.budgetAlert = alertResult;
    return appData;
  } finally {
    lock.releaseLock();
  }
}

function updateTransaction(payload) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var id = String(payload && payload.id || '').trim();
    if (!id) {
      return { ok: false, error: 'ID transaksi tidak valid.' };
    }
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var validated = validateTransactionPayload_(payload, now);
    if (!validated.ok) {
      return validated;
    }

    var all = readAllTransactions_(ss);
    var target = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id) {
        target = all[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, error: 'Transaksi tidak ditemukan.' };
    }

    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    sheet.getRange(target.rowNumber, 2, 1, 2).setNumberFormat('@');
    sheet.getRange(target.rowNumber, 5).setNumberFormat('@');
    sheet.getRange(target.rowNumber, 2, 1, 4).setValues([[
      validated.tanggal,
      validated.keterangan,
      validated.nominal,
      validated.kategori
    ]]);

    var alertResult = null;
    if (validated.tanggal.slice(0, 7) === now.monthKey) {
      alertResult = checkAndSendBudgetAlerts_(ss, now);
    }

    var viewMonth = /^\d{4}-\d{2}$/.test(String(payload.viewMonth || '')) ? payload.viewMonth : now.monthKey;
    var appData = buildAppPayload_(ss, now.monthKey, now);
    if (viewMonth !== now.monthKey) {
      appData.activeReport = buildMonthlyReportPayload_(ss, viewMonth, now).report;
    }
    appData.budgetAlert = alertResult;
    return appData;
  } finally {
    lock.releaseLock();
  }
}

function deleteTransaction(id, viewMonth) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var targetId = String(id || '').trim();
    if (!targetId) {
      return { ok: false, error: 'ID transaksi tidak valid.' };
    }
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var all = readAllTransactions_(ss);
    var target = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === targetId) {
        target = all[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, error: 'Transaksi tidak ditemukan.' };
    }

    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    sheet.deleteRow(target.rowNumber);

    if (target.sumber === 'tagihan') {
      recomputeBillPaidMonthAfterDelete_(ss, target, now);
    }

    var targetMonth = /^\d{4}-\d{2}$/.test(String(viewMonth || '')) ? viewMonth : now.monthKey;
    var appData = buildAppPayload_(ss, now.monthKey, now);
    if (targetMonth !== now.monthKey) {
      appData.activeReport = buildMonthlyReportPayload_(ss, targetMonth, now).report;
    }
    return appData;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mengembalikan status lunas tagihan jika transaksi pembayarannya dihapus.
 */
function recomputeBillPaidMonthAfterDelete_(ss, deletedTrx, now) {
  var bills = readBills_(ss);
  var remainingTrx = readAllTransactions_(ss);
  var billSheet = ss.getSheetByName(SHEET_NAMES.TAGIHAN);

  for (var i = 0; i < bills.length; i++) {
    var bill = bills[i];
    if (!bill.bulan_terakhir_bayar) continue;
    if (bill.nama !== deletedTrx.keterangan) continue;

    var paidYm = bill.bulan_terakhir_bayar;
    var dueInfo = dueDateForYm_(paidYm, bill.tgl_jatuh_tempo);
    var cycleWindowStart = dueInfo ? addDaysYmd_(dueInfo.ymd, -3) : (paidYm + '-01');
    var billTrxList = [];
    var stillHasPaidCycle = false;

    for (var j = 0; j < remainingTrx.length; j++) {
      var t = remainingTrx[j];
      if (t.sumber === 'tagihan' && t.keterangan === bill.nama) {
        billTrxList.push(t);
        if (t.tanggal && (t.tanggal.slice(0, 7) === paidYm || t.tanggal >= cycleWindowStart)) {
          stillHasPaidCycle = true;
        }
      }
    }

    if (!stillHasPaidCycle) {
      var prevPaidYm = '';
      var prevCapYm = addMonthsYm_(paidYm, -1);
      for (var k = 0; k < billTrxList.length; k++) {
        var ym = billTrxList[k].tanggal ? billTrxList[k].tanggal.slice(0, 7) : '';
        if (ym && ym <= prevCapYm && ym > prevPaidYm) {
          prevPaidYm = ym;
        }
      }
      var cell = billSheet.getRange(bill.rowNumber, 6);
      cell.setNumberFormat('@');
      cell.setValue(prevPaidYm);
    }
  }
}

function validateTransactionPayload_(payload, now) {
  if (!payload) {
    return { ok: false, error: 'Data transaksi kosong.' };
  }
  var keterangan = String(payload.keterangan || '').trim();
  if (!keterangan) {
    return { ok: false, error: 'Keterangan pengeluaran wajib diisi.' };
  }
  var nominal = Math.round(Number(payload.nominal) || 0);
  if (nominal <= 0) {
    return { ok: false, error: 'Nominal harus lebih dari Rp 0.' };
  }
  var kategori = String(payload.kategori || '').trim();
  if (!kategori) {
    return { ok: false, error: 'Kategori wajib dipilih.' };
  }
  var tanggal = normalizeDateCell_(payload.tanggal || now.dateStr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || isNaN(parseYmdToUtcMs_(tanggal))) {
    return { ok: false, error: 'Format tanggal tidak valid (gunakan YYYY-MM-DD).' };
  }
  var sumber = String(payload.sumber || 'catat_kilat').trim();
  return {
    ok: true,
    keterangan: keterangan,
    nominal: nominal,
    kategori: kategori,
    tanggal: tanggal,
    sumber: sumber
  };
}

/**
 * Mengecek pemakaian budget bulan berjalan dan mengirim email peringatan 80% atau 100%
 * maksimal 1 kali per bulan per level. Jika satu transaksi langsung melewati 100%,
 * hanya email 100% yang dikirim.
 */
function checkAndSendBudgetAlerts_(ss, nowObj) {
  var now = nowObj || getNowJakarta_();
  var settings = readSettingsMap_(ss);
  var budget = settings.budget_bulanan;
  var email = settings.email_tujuan;
  if (!budget || budget <= 0 || !email) {
    return { sent: false, level: null };
  }

  var all = readAllTransactions_(ss);
  var monthTotal = 0;
  for (var i = 0; i < all.length; i++) {
    if (all[i].tanggal && all[i].tanggal.slice(0, 7) === now.monthKey) {
      monthTotal += all[i].nominal;
    }
  }

  var ratio = monthTotal / budget;
  var pctText = Math.round(ratio * 100) + '%';

  if (ratio >= 1.0) {
    if (settings.notif_100_bulan !== now.monthKey) {
      var subject100 = '[exoda] Peringatan Budget 100% (' + now.monthKey + ')';
      var body100 =
        'Halo ' + (settings.nama_pengguna || 'Pemilik') + ',\n\n' +
        'Pengeluaran bulan ' + now.monthKey + ' sudah mencapai ' + pctText + ' dari batas budget bulanan.\n\n' +
        '- Total pengeluaran: ' + formatRupiah_(monthTotal) + '\n' +
        '- Batas budget: ' + formatRupiah_(budget) + '\n' +
        '- Selisih: ' + formatRupiah_(budget - monthTotal) + '\n\n' +
        'Email ini hanya dikirim sekali untuk bulan ini.\n— exoda';
      try {
        MailApp.sendEmail(email, subject100, body100);
        // Tandai notif_80_bulan dan notif_100_bulan agar email 80% tidak pernah menyusul di bulan yang sama
        upsertSettings_(ss, {
          notif_100_bulan: now.monthKey,
          notif_80_bulan: now.monthKey
        });
        return { sent: true, level: 100 };
      } catch (err100) {
        return { sent: false, level: 100, error: String(err100 && err100.message ? err100.message : err100) };
      }
    }
    return { sent: false, level: 100 };
  }

  if (ratio >= 0.8) {
    if (settings.notif_80_bulan !== now.monthKey) {
      var subject80 = '[exoda] Peringatan Budget 80% (' + now.monthKey + ')';
      var body80 =
        'Halo ' + (settings.nama_pengguna || 'Pemilik') + ',\n\n' +
        'Pengeluaran bulan ' + now.monthKey + ' telah mencapai ' + pctText + ' dari budget bulanan Anda.\n\n' +
        '- Total pengeluaran: ' + formatRupiah_(monthTotal) + '\n' +
        '- Batas budget: ' + formatRupiah_(budget) + '\n' +
        '- Sisa budget: ' + formatRupiah_(budget - monthTotal) + '\n\n' +
        'Email ini hanya dikirim sekali untuk level 80% di bulan ini.\n— exoda';
      try {
        MailApp.sendEmail(email, subject80, body80);
        upsertSettings_(ss, {
          notif_80_bulan: now.monthKey
        });
        return { sent: true, level: 80 };
      } catch (err80) {
        return { sent: false, level: 80, error: String(err80 && err80.message ? err80.message : err80) };
      }
    }
    return { sent: false, level: 80 };
  }

  return { sent: false, level: null };
}

/* ============================================================================
 * Tagihan Rutin & Pengingat Harian (F2)
 * ========================================================================== */

function saveBill(payload) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var nama = String(payload && payload.nama || '').trim();
    var nominal = Math.round(Number(payload && payload.nominal) || 0);
    var tgl = Math.round(Number(payload && payload.tgl_jatuh_tempo) || 0);
    var aktif = payload && payload.aktif === false ? false : true;

    if (!nama) {
      return { ok: false, error: 'Nama tagihan wajib diisi.' };
    }
    if (nominal <= 0) {
      return { ok: false, error: 'Nominal tagihan harus lebih dari Rp 0.' };
    }
    if (tgl < 1 || tgl > 31) {
      return { ok: false, error: 'Tanggal jatuh tempo harus antara 1 sampai 31.' };
    }

    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var sheet = ss.getSheetByName(SHEET_NAMES.TAGIHAN);
    var id = String(payload && payload.id || '').trim();

    if (id) {
      var bills = readBills_(ss);
      var found = null;
      for (var i = 0; i < bills.length; i++) {
        if (bills[i].id === id) {
          found = bills[i];
          break;
        }
      }
      if (!found) {
        return { ok: false, error: 'Tagihan tidak ditemukan.' };
      }
      sheet.getRange(found.rowNumber, 2).setNumberFormat('@');
      sheet.getRange(found.rowNumber, 2, 1, 4).setValues([[nama, nominal, tgl, aktif]]);
    } else {
      var newId = generateId_('bill');
      var nextRow = Math.max(sheet.getLastRow() + 1, 2);
      sheet.getRange(nextRow, 1, 1, 2).setNumberFormat('@');
      sheet.getRange(nextRow, 6, 1, 2).setNumberFormat('@');
      sheet.getRange(nextRow, 1, 1, 7).setValues([[newId, nama, nominal, tgl, aktif, '', '']]);
    }

    return buildAppPayload_(ss, now.monthKey, now);
  } finally {
    lock.releaseLock();
  }
}

function deleteBill(id) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var targetId = String(id || '').trim();
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var bills = readBills_(ss);
    var found = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].id === targetId) {
        found = bills[i];
        break;
      }
    }
    if (!found) {
      return { ok: false, error: 'Tagihan tidak ditemukan.' };
    }
    ss.getSheetByName(SHEET_NAMES.TAGIHAN).deleteRow(found.rowNumber);
    return buildAppPayload_(ss, now.monthKey, now);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menandai tagihan lunas untuk bulan berjalan dan otomatis menambahkan transaksi pengeluaran.
 * Satu tagihan hanya bisa ditandai lunas sekali per bulan.
 */
function payBill(id) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var targetId = String(id || '').trim();
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var bills = readBills_(ss);
    var bill = null;
    for (var i = 0; i < bills.length; i++) {
      if (bills[i].id === targetId) {
        bill = bills[i];
        break;
      }
    }
    if (!bill) {
      return { ok: false, error: 'Tagihan tidak ditemukan.' };
    }
    var cycle = resolveTargetBillCycle_(bill, now);
    if (cycle.isPaid) {
      return { ok: false, error: 'Tagihan "' + bill.nama + '" sudah ditandai lunas untuk ' + cycle.targetMonthKey + '.' };
    }

    var categories = readCategories_(ss);
    var billCategory = 'Tagihan';
    var hasBillCat = false;
    for (var c = 0; c < categories.length; c++) {
      if (categories[c].nama.toLowerCase() === 'tagihan') {
        billCategory = categories[c].nama;
        hasBillCat = true;
        break;
      }
    }
    if (!hasBillCat && categories.length > 0) {
      billCategory = categories[categories.length - 1].nama;
    }

    var trxSheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
    var trxId = generateId_('trx');
    var nextRow = Math.max(trxSheet.getLastRow() + 1, 2);
    trxSheet.getRange(nextRow, 1, 1, 3).setNumberFormat('@');
    trxSheet.getRange(nextRow, 5, 1, 3).setNumberFormat('@');
    trxSheet.getRange(nextRow, 1, 1, 7).setValues([[
      trxId,
      now.dateStr,
      bill.nama,
      bill.nominal,
      billCategory,
      'tagihan',
      now.timestamp
    ]]);

    var billSheet = ss.getSheetByName(SHEET_NAMES.TAGIHAN);
    var paidCell = billSheet.getRange(bill.rowNumber, 6);
    paidCell.setNumberFormat('@');
    paidCell.setValue(cycle.targetMonthKey);

    var alertResult = checkAndSendBudgetAlerts_(ss, now);
    var appData = buildAppPayload_(ss, now.monthKey, now);
    appData.savedId = trxId;
    appData.paidMonthKey = cycle.targetMonthKey;
    appData.budgetAlert = alertResult;
    return appData;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Fungsi yang dijalankan oleh time-driven trigger harian untuk mengirim pengingat tagihan H-3.
 */
function runDailyChecks(overrideNowDate) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_(overrideNowDate);
    var remindersSent = checkAndSendBillReminders_(ss, now);
    var budgetResult = checkAndSendBudgetAlerts_(ss, now);
    return {
      ok: true,
      date: now.dateStr,
      remindersSent: remindersSent,
      budgetResult: budgetResult
    };
  } finally {
    lock.releaseLock();
  }
}

function checkAndSendBillReminders_(ss, now) {
  var settings = readSettingsMap_(ss);
  var email = settings.email_tujuan;
  if (!email) {
    return 0;
  }

  var bills = readBills_(ss);
  var billSheet = ss.getSheetByName(SHEET_NAMES.TAGIHAN);
  var sentCount = 0;

  var nextMonthYear = now.month === 12 ? now.year + 1 : now.year;
  var nextMonthNum = now.month === 12 ? 1 : now.month + 1;
  var candidates = [
    { year: now.year, month: now.month, monthKey: now.monthKey },
    { year: nextMonthYear, month: nextMonthNum, monthKey: formatYm_(nextMonthYear, nextMonthNum) }
  ];

  for (var i = 0; i < bills.length; i++) {
    var bill = bills[i];
    if (!bill.aktif) continue;

    for (var c = 0; c < candidates.length; c++) {
      var cand = candidates[c];
      if (bill.bulan_terakhir_bayar >= cand.monthKey) continue;
      if (bill.bulan_terakhir_diingatkan >= cand.monthKey) continue;

      var effectiveDay = Math.min(bill.tgl_jatuh_tempo, daysInMonth_(cand.year, cand.month));
      var dueYmd = formatYmd_(cand.year, cand.month, effectiveDay);
      var diffDays = diffCalendarDays_(now.dateStr, dueYmd);

      if (diffDays >= 0 && diffDays <= 3) {
        var labelH = diffDays === 0 ? 'hari ini' : 'H-' + diffDays;
        var subject = '[exoda] Pengingat Tagihan: ' + bill.nama + ' (' + labelH + ')';
        var body =
          'Halo ' + (settings.nama_pengguna || 'Pemilik') + ',\n\n' +
          'Tagihan rutin berikut akan jatuh tempo (' + labelH + '):\n\n' +
          '- Nama tagihan: ' + bill.nama + '\n' +
          '- Nominal: ' + formatRupiah_(bill.nominal) + '\n' +
          '- Jatuh tempo: ' + dueYmd + '\n\n' +
          'Buka aplikasi exoda dan tekan "Sudah bayar" setelah melakukan pembayaran.\n— exoda';
        try {
          MailApp.sendEmail(email, subject, body);
          var cell = billSheet.getRange(bill.rowNumber, 7);
          cell.setNumberFormat('@');
          cell.setValue(cand.monthKey);
          sentCount++;
        } catch (errReminder) {
          // Jangan tandai sudah diingatkan bila pengiriman email gagal
        }
        break;
      }
    }
  }

  return sentCount;
}

/* ============================================================================
 * Pengaturan & Kategori
 * ========================================================================== */

function saveSettings(payload) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var budget = Math.round(Number(payload && payload.budget_bulanan) || 0);
    var email = String(payload && payload.email_tujuan || '').trim();
    var nama = String(payload && payload.nama_pengguna || '').trim() || 'Pemilik';

    if (budget < 0) {
      return { ok: false, error: 'Budget bulanan tidak boleh negatif.' };
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, error: 'Format email tujuan tidak valid.' };
    }

    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    upsertSettings_(ss, {
      budget_bulanan: String(budget),
      email_tujuan: email,
      nama_pengguna: nama
    });

    return buildAppPayload_(ss, now.monthKey, now);
  } finally {
    lock.releaseLock();
  }
}

function saveCategory(payload) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var originalNama = String(payload && payload.originalNama || '').trim();
    var nama = String(payload && payload.nama || '').trim();
    var kataKunci = String(payload && payload.kata_kunci || '').trim();
    var ikon = String(payload && payload.ikon || 'grid').trim() || 'grid';
    var warna = String(payload && payload.warna || '#6B7280').trim() || '#6B7280';

    if (!nama) {
      return { ok: false, error: 'Nama kategori wajib diisi.' };
    }

    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var sheet = ss.getSheetByName(SHEET_NAMES.KATEGORI);
    var categories = readCategories_(ss);

    var targetRow = -1;
    for (var i = 0; i < categories.length; i++) {
      if (originalNama && categories[i].nama.toLowerCase() === originalNama.toLowerCase()) {
        targetRow = categories[i].rowNumber;
      } else if (categories[i].nama.toLowerCase() === nama.toLowerCase()) {
        return { ok: false, error: 'Nama kategori "' + nama + '" sudah ada.' };
      }
    }

    if (targetRow !== -1) {
      sheet.getRange(targetRow, 1, 1, 4).setNumberFormat('@');
      sheet.getRange(targetRow, 1, 1, 4).setValues([[nama, kataKunci, ikon, warna]]);
      // Sinkronkan nama kategori di sheet Transaksi jika berubah
      if (originalNama && originalNama !== nama) {
        var trxList = readAllTransactions_(ss);
        var trxSheet = ss.getSheetByName(SHEET_NAMES.TRANSAKSI);
        for (var t = 0; t < trxList.length; t++) {
          if (trxList[t].kategori === originalNama) {
            trxSheet.getRange(trxList[t].rowNumber, 5).setNumberFormat('@');
            trxSheet.getRange(trxList[t].rowNumber, 5).setValue(nama);
          }
        }
      }
    } else {
      var nextRow = Math.max(sheet.getLastRow() + 1, 2);
      sheet.getRange(nextRow, 1, 1, 4).setNumberFormat('@');
      sheet.getRange(nextRow, 1, 1, 4).setValues([[nama, kataKunci, ikon, warna]]);
    }

    return buildAppPayload_(ss, now.monthKey, now);
  } finally {
    lock.releaseLock();
  }
}

function deleteCategory(nama) {
  ensureSetupReady_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var targetNama = String(nama || '').trim();
    if (!targetNama) {
      return { ok: false, error: 'Nama kategori tidak valid.' };
    }
    var ss = getExodaSpreadsheet_();
    var now = getNowJakarta_();
    var categories = readCategories_(ss);
    if (categories.length <= 1) {
      return { ok: false, error: 'Minimal harus ada satu kategori.' };
    }

    var targetRow = -1;
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].nama.toLowerCase() === targetNama.toLowerCase()) {
        targetRow = categories[i].rowNumber;
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, error: 'Kategori tidak ditemukan.' };
    }

    ss.getSheetByName(SHEET_NAMES.KATEGORI).deleteRow(targetRow);
    return buildAppPayload_(ss, now.monthKey, now);
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * Export CSV (F5)
 * ========================================================================== */

function exportMonthlyCsv(yearMonth) {
  ensureSetupReady_();
  var now = getNowJakarta_();
  var targetMonth = /^\d{4}-\d{2}$/.test(String(yearMonth || '')) ? String(yearMonth) : now.monthKey;
  var ss = getExodaSpreadsheet_();
  var all = readAllTransactions_(ss);

  var rows = [];
  var total = 0;
  for (var i = 0; i < all.length; i++) {
    var trx = all[i];
    if (trx.tanggal && trx.tanggal.slice(0, 7) === targetMonth) {
      rows.push(trx);
      total += trx.nominal;
    }
  }

  rows.sort(function (a, b) {
    if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? -1 : 1;
    if (a.dibuat_pada !== b.dibuat_pada) return a.dibuat_pada < b.dibuat_pada ? -1 : 1;
    return a.rowNumber - b.rowNumber;
  });

  var lines = ['tanggal,keterangan,kategori,nominal'];
  for (var j = 0; j < rows.length; j++) {
    var r = rows[j];
    lines.push([
      escapeCsvCell_(r.tanggal),
      escapeCsvCell_(r.keterangan),
      escapeCsvCell_(r.kategori),
      String(r.nominal)
    ].join(','));
  }

  return {
    ok: true,
    month: targetMonth,
    filename: 'exoda-' + targetMonth + '.csv',
    csv: lines.join('\r\n'),
    total: total,
    count: rows.length
  };
}

function escapeCsvCell_(val) {
  var s = String(val === null || val === undefined ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}
