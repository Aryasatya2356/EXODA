const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createGasMock(initialNowIso = '2026-12-08T10:00:00+07:00') {
  let currentNow = new Date(initialNowIso);
  const sheets = new Map();
  const sentEmails = [];
  const triggers = [];
  const scriptProps = new Map();
  let lockCount = 0;
  let mailError = null;

  class MockRange {
    constructor(sheet, row, col, numRows, numCols) {
      this.sheet = sheet;
      this.row = row;
      this.col = col;
      this.numRows = numRows;
      this.numCols = numCols;
    }
    getValues() {
      const out = [];
      for (let r = 0; r < this.numRows; r++) {
        const rowArr = this.sheet._rows[this.row - 1 + r] || [];
        const slice = [];
        for (let c = 0; c < this.numCols; c++) {
          const val = rowArr[this.col - 1 + c];
          slice.push(val === undefined ? '' : val);
        }
        out.push(slice);
      }
      return out;
    }
    setValues(values) {
      for (let r = 0; r < values.length; r++) {
        const targetRowIdx = this.row - 1 + r;
        while (this.sheet._rows.length <= targetRowIdx) {
          this.sheet._rows.push([]);
        }
        for (let c = 0; c < values[r].length; c++) {
          this.sheet._rows[targetRowIdx][this.col - 1 + c] = values[r][c];
        }
      }
      return this;
    }
    setValue(val) {
      return this.setValues([[val]]);
    }
    setFontWeight() { return this; }
    setNumberFormat() { return this; }
  }

  class MockSheet {
    constructor(name) {
      this.name = name;
      this._rows = [];
    }
    getName() { return this.name; }
    getLastRow() { return this._rows.length; }
    getMaxRows() { return Math.max(this._rows.length, 100); }
    setFrozenRows() {}
    getRange(row, col, numRows = 1, numCols = 1) {
      return new MockRange(this, row, col, numRows, numCols);
    }
    deleteRow(rowNumber) {
      this._rows.splice(rowNumber - 1, 1);
    }
  }

  const spreadsheet = {
    getSheetByName(name) {
      return sheets.get(name) || null;
    },
    insertSheet(name) {
      const s = new MockSheet(name);
      sheets.set(name, s);
      return s;
    }
  };

  function formatInJakarta(date, fmt) {
    const ms = date.getTime() + 7 * 3600 * 1000;
    const d = new Date(ms);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    if (fmt === 'yyyy-MM-dd') return `${yyyy}-${mm}-${dd}`;
    if (fmt === 'yyyy-MM') return `${yyyy}-${mm}`;
    if (fmt === 'yyyy-MM-dd HH:mm:ss') return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
    throw new Error('Unsupported format: ' + fmt);
  }

  const sandbox = {
    console,
    Date: class extends Date {
      constructor(...args) {
        if (args.length === 0) {
          super(currentNow.getTime());
        } else {
          super(...args);
        }
      }
      static now() { return currentNow.getTime(); }
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      openById: () => spreadsheet
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => scriptProps.get(k) || null,
        setProperty: (k, v) => scriptProps.set(k, v)
      })
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => 'pemilik@example.com' }),
      getActiveUser: () => ({ getEmail: () => 'pemilik@example.com' })
    },
    Utilities: {
      formatDate: (d, _tz, fmt) => formatInJakarta(d, fmt),
      getUuid: () => crypto.randomUUID()
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => { lockCount++; },
        releaseLock: () => {}
      })
    },
    MailApp: {
      sendEmail: (to, subject, body) => {
        if (mailError) throw mailError;
        sentEmails.push({ to, subject, body });
      }
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      newTrigger: (handlerName) => {
        const builder = {
          timeBased: () => builder,
          atHour: () => builder,
          everyDays: () => builder,
          inTimezone: () => builder,
          create: () => {
            const t = { getHandlerFunction: () => handlerName };
            triggers.push(t);
            return t;
          }
        };
        return builder;
      }
    },
    HtmlService: {
      createHtmlOutputFromFile: (name) => ({
        _name: name,
        setTitle() { return this; },
        addMetaTag() { return this; }
      })
    }
  };

  const setupCode = fs.readFileSync(path.join(__dirname, '..', 'Setup.gs'), 'utf8');
  const codeGs = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');

  vm.createContext(sandbox);
  vm.runInContext(setupCode, sandbox);
  vm.runInContext(codeGs, sandbox);

  return {
    gas: sandbox,
    sheets,
    sentEmails,
    triggers,
    setNow(iso) { currentNow = new Date(iso); },
    setMailError(err) { mailError = err; },
    getLockCount() { return lockCount; }
  };
}

test('Setup.gs idempotency: creates sheets, seeds data once, and keeps data on re-run', () => {
  const env = createGasMock();
  const res1 = env.gas.setupExoda();
  assert.equal(res1.ok, true);
  assert.equal(env.triggers.length, 1);

  assert.ok(env.sheets.has('Transaksi'));
  assert.ok(env.sheets.has('Kategori'));
  assert.ok(env.sheets.has('Tagihan'));
  assert.ok(env.sheets.has('Pengaturan'));

  assert.deepEqual(Array.from(env.sheets.get('Transaksi')._rows[0]), [
    'id', 'tanggal', 'keterangan', 'nominal', 'kategori', 'sumber', 'dibuat_pada'
  ]);

  // Add a transaction then re-run setupExoda
  env.gas.addTransaction({
    tanggal: '2026-12-08',
    keterangan: 'kopi susu',
    nominal: 18000,
    kategori: 'Minuman'
  });
  const countBefore = env.sheets.get('Transaksi').getLastRow();
  env.gas.setupExoda();
  const countAfter = env.sheets.get('Transaksi').getLastRow();

  assert.equal(countBefore, 2);
  assert.equal(countAfter, 2);
  assert.equal(env.triggers.length, 1);
});

test('F1 Catat Kilat: parses nominal formats, guesses categories, rejects missing nominal & flags unknown words', () => {
  const env = createGasMock();
  env.gas.setupExoda();
  const cats = env.gas.getInitialData().categories;

  const cases = [
    ['kopi 15rb', 'kopi', 15000, 'Minuman', true],
    ['makan siang 25.000', 'makan siang', 25000, 'Makanan', true],
    ['parkir 5000', 'parkir', 5000, 'Transportasi', true],
    ['bensin 35k', 'bensin', 35000, 'Transportasi', true],
    ['sewa kos 1,5jt', 'sewa kos', 1500000, 'Tagihan', true],
    ['beli 2 kopi 30rb', 'beli 2 kopi', 30000, 'Minuman', true]
  ];

  for (const [input, expDesc, expNom, expCat, expKnown] of cases) {
    const parsed = env.gas.parseQuickInput(input, cats);
    assert.equal(parsed.ok, true, `Failed on "${input}"`);
    assert.equal(parsed.keterangan, expDesc);
    assert.equal(parsed.nominal, expNom);
    assert.equal(parsed.kategori, expCat);
    assert.equal(parsed.kategoriDikenali, expKnown);
  }

  const noNominal = env.gas.parseQuickInput('kopi susu gula aren', cats);
  assert.equal(noNominal.ok, false);
  assert.match(noNominal.error, /Nominal/i);

  const unknownWord = env.gas.parseQuickInput('beli akuarium 75rb', cats);
  assert.equal(unknownWord.ok, true);
  assert.equal(unknownWord.nominal, 75000);
  assert.equal(unknownWord.kategoriDikenali, false);
  assert.equal(unknownWord.kategori, '');

  // Ensure short keyword "es" does not falsely match inside "pesawat"
  const noFalseSubstr = env.gas.parseQuickInput('tiket pesawat 850rb', cats);
  assert.equal(noFalseSubstr.kategoriDikenali, false);

  // Verify Index.html client parser matches Code.gs behavior
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch);
  const clientCtx = {
    document: { addEventListener: () => {} },
    window: { addEventListener: () => {} },
    setInterval: () => {}
  };
  vm.createContext(clientCtx);
  vm.runInContext(scriptMatch[1], clientCtx);
  clientCtx.APP.categories = JSON.parse(JSON.stringify(cats));

  for (const [input, expDesc, expNom, expCat, expKnown] of cases) {
    const cp = clientCtx.parseQuickInputClient(input);
    assert.equal(cp.ok, true);
    assert.equal(cp.keterangan, expDesc);
    assert.equal(cp.nominal, expNom);
    assert.equal(cp.kategori, expCat);
    assert.equal(cp.kategoriDikenali, expKnown);
  }
});

test('F3 Ringkasan + Edit/Hapus: updates totals, sorted donut breakdown, 7-day bars, and previous month filter', () => {
  const env = createGasMock('2026-12-08T12:00:00+07:00');
  env.gas.setupExoda();

  const d1 = env.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'kopi', nominal: 15000, kategori: 'Minuman' });
  const d2 = env.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'makan', nominal: 45000, kategori: 'Makanan' });
  env.gas.addTransaction({ tanggal: '2026-12-06', keterangan: 'bensin', nominal: 30000, kategori: 'Transportasi' });
  env.gas.addTransaction({ tanggal: '2026-11-20', keterangan: 'belanja', nominal: 120000, kategori: 'Belanja' });

  let initial = env.gas.getInitialData();
  assert.equal(initial.report.todayTotal, 60000);
  assert.equal(initial.report.monthTotal, 90000);
  assert.deepEqual(
    Array.from(initial.report.categoryBreakdown.map((c) => c.nama)),
    ['Makanan', 'Transportasi', 'Minuman']
  );
  assert.equal(initial.report.last7Days.length, 7);
  assert.equal(initial.report.last7Days[6].date, '2026-12-08');
  assert.equal(initial.report.last7Days[6].total, 60000);
  assert.equal(initial.report.last7Days[4].date, '2026-12-06');
  assert.equal(initial.report.last7Days[4].total, 30000);

  // Edit transaction d1
  env.gas.updateTransaction({
    id: d1.savedId,
    tanggal: '2026-12-08',
    keterangan: 'kopi banyak',
    nominal: 50000,
    kategori: 'Minuman'
  });
  initial = env.gas.getInitialData();
  assert.equal(initial.report.todayTotal, 95000);
  assert.equal(initial.report.monthTotal, 125000);

  // Delete transaction d2
  env.gas.deleteTransaction(d2.savedId, '2026-12');
  initial = env.gas.getInitialData();
  assert.equal(initial.report.todayTotal, 50000);
  assert.equal(initial.report.monthTotal, 80000);

  // Previous month report
  const nov = env.gas.getMonthlyReport('2026-11');
  assert.equal(nov.report.monthTotal, 120000);
  assert.equal(nov.report.transactions.length, 1);
});

test('F4 Budget alerts: sends 80% once, 100% once, and skips 80% when jumping straight past 100%', () => {
  // Case A: gradual 80% then 100%
  const envA = createGasMock('2026-12-08T10:00:00+07:00');
  envA.gas.setupExoda();
  envA.gas.saveSettings({ budget_bulanan: 1000000, email_tujuan: 'user@example.com', nama_pengguna: 'Raka' });

  envA.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'belanja', nominal: 800000, kategori: 'Belanja' });
  assert.equal(envA.sentEmails.length, 1);
  assert.match(envA.sentEmails[0].subject, /80%/);

  // Second transaction at 85% should NOT send email again
  envA.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'kopi', nominal: 50000, kategori: 'Minuman' });
  assert.equal(envA.sentEmails.length, 1);

  // Cross 100%
  envA.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'listrik', nominal: 200000, kategori: 'Tagihan' });
  assert.equal(envA.sentEmails.length, 2);
  assert.match(envA.sentEmails[1].subject, /100%/);

  // Further spending does NOT resend 100%
  envA.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'bakso', nominal: 25000, kategori: 'Makanan' });
  assert.equal(envA.sentEmails.length, 2);

  // Case B: single transaction jumps straight past 100%
  const envB = createGasMock('2026-12-08T10:00:00+07:00');
  envB.gas.setupExoda();
  envB.gas.saveSettings({ budget_bulanan: 1000000, email_tujuan: 'user@example.com', nama_pengguna: 'Raka' });

  envB.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'sewa', nominal: 1200000, kategori: 'Tagihan' });
  assert.equal(envB.sentEmails.length, 1);
  assert.match(envB.sentEmails[0].subject, /100%/);

  envB.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'kopi', nominal: 15000, kategori: 'Minuman' });
  assert.equal(envB.sentEmails.length, 1);
});

test('F2 Tagihan rutin: pay once per month, H-3 reminder with short-month 29-31 clamping', () => {
  const env = createGasMock('2026-02-24T08:00:00+07:00');
  env.gas.setupExoda();
  env.gas.saveSettings({ budget_bulanan: 5000000, email_tujuan: 'user@example.com', nama_pengguna: 'Raka' });

  const billsRes = env.gas.saveBill({
    nama: 'Internet Biznet',
    nominal: 350000,
    tgl_jatuh_tempo: 31,
    aktif: true
  });
  const billId = billsRes.bills[0].id;

  // 2026-02-24: Feb 2026 has 28 days, so due date is Feb 28 -> H-4 (no email yet)
  let check1 = env.gas.runDailyChecks();
  assert.equal(check1.remindersSent, 0);

  // 2026-02-25: H-3 before Feb 28 -> sends 1 email!
  env.setNow('2026-02-25T08:00:00+07:00');
  let check2 = env.gas.runDailyChecks();
  assert.equal(check2.remindersSent, 1);
  assert.equal(env.sentEmails.length, 1);
  assert.match(env.sentEmails[0].subject, /Internet Biznet/);
  assert.match(env.sentEmails[0].body, /2026-02-28/);

  // 2026-02-26: already reminded -> 0 emails
  env.setNow('2026-02-26T08:00:00+07:00');
  let check3 = env.gas.runDailyChecks();
  assert.equal(check3.remindersSent, 0);

  // Pay bill -> creates transaction & blocks duplicate pay in same month
  const pay1 = env.gas.payBill(billId);
  assert.equal(pay1.ok, true);
  assert.equal(pay1.report.monthTotal, 350000);
  assert.equal(pay1.report.transactions[0].sumber, 'tagihan');

  const pay2 = env.gas.payBill(billId);
  assert.equal(pay2.ok, false);
  assert.match(pay2.error, /lunas/i);
});

test('F5 Export CSV: outputs exoda-YYYY-MM.csv with matching monthly total', () => {
  const env = createGasMock('2026-12-08T10:00:00+07:00');
  env.gas.setupExoda();

  env.gas.addTransaction({ tanggal: '2026-12-01', keterangan: 'kopi, roti', nominal: 25000, kategori: 'Makanan' });
  env.gas.addTransaction({ tanggal: '2026-12-08', keterangan: 'ojek', nominal: 18000, kategori: 'Transportasi' });
  env.gas.addTransaction({ tanggal: '2026-11-30', keterangan: 'november item', nominal: 99000, kategori: 'Lainnya' });

  const reportDec = env.gas.getMonthlyReport('2026-12');
  const csvRes = env.gas.exportMonthlyCsv('2026-12');

  assert.equal(csvRes.filename, 'exoda-2026-12.csv');
  assert.equal(csvRes.total, reportDec.report.monthTotal);
  assert.equal(csvRes.total, 43000);

  const lines = csvRes.csv.split('\r\n');
  assert.equal(lines[0], 'tanggal,keterangan,kategori,nominal');
  assert.equal(lines[1], '2026-12-01,"kopi, roti",Makanan,25000');
  assert.equal(lines[2], '2026-12-08,ojek,Transportasi,18000');
});

test('Regression #1: runDailyChecks handles GAS time-driven trigger event object without crashing', () => {
  const env = createGasMock('2026-02-25T08:00:00+07:00');
  env.gas.setupExoda();
  env.gas.saveSettings({ budget_bulanan: 5000000, email_tujuan: 'user@example.com', nama_pengguna: 'Raka' });
  env.gas.saveBill({ nama: 'Air PDAM', nominal: 100000, tgl_jatuh_tempo: 28, aktif: true });

  const gasEventObj = {
    year: 2026,
    month: 2,
    'day-of-month': 25,
    'day-of-week': 3,
    hour: 8,
    minute: 0,
    second: 1,
    timezone: 'Asia/Jakarta',
    triggerUid: 'trig-123'
  };
  const res = env.gas.runDailyChecks(gasEventObj);
  assert.equal(res.ok, true);
  assert.equal(res.date, '2026-02-25');
  assert.equal(res.remindersSent, 1);
  assert.equal(env.sentEmails.length, 1);
});

test('Regression #2: category edit and delete target exact rowNumber even with blank rows in Kategori sheet', () => {
  const env = createGasMock();
  env.gas.setupExoda();

  // Insert blank row after Minuman (row 3) so Transportasi shifts to row 5
  const catSheet = env.sheets.get('Kategori');
  catSheet._rows.splice(3, 0, ['', '', '', '']);

  const afterDel = env.gas.deleteCategory('Transportasi');
  assert.equal(afterDel.ok, true);
  const namesAfterDel = Array.from(afterDel.categories.map((c) => c.nama));
  assert.ok(namesAfterDel.includes('Minuman'));
  assert.ok(!namesAfterDel.includes('Transportasi'));

  const afterEdit = env.gas.saveCategory({
    originalNama: 'Minuman',
    nama: 'Kopi & Minuman',
    kata_kunci: 'kopi, teh',
    ikon: 'coffee',
    warna: '#3B82F6'
  });
  assert.equal(afterEdit.ok, true);
  const namesAfterEdit = Array.from(afterEdit.categories.map((c) => c.nama));
  assert.ok(namesAfterEdit.includes('Kopi & Minuman'));
  assert.ok(namesAfterEdit.includes('Makanan'));
});

test('Regression #3: MailApp failure does not fail addTransaction/payBill or mark alert sent', () => {
  const env = createGasMock('2026-12-08T10:00:00+07:00');
  env.gas.setupExoda();
  env.gas.saveSettings({ budget_bulanan: 1000000, email_tujuan: 'user@example.com', nama_pengguna: 'Raka' });
  env.setMailError(new Error('Service invoked too many times for one day: email.'));

  const res = env.gas.addTransaction({
    tanggal: '2026-12-08',
    keterangan: 'belanja besar',
    nominal: 850000,
    kategori: 'Belanja'
  });
  assert.equal(res.ok, true);
  assert.equal(res.report.monthTotal, 850000);
  assert.equal(res.budgetAlert.sent, false);
  assert.match(res.budgetAlert.error, /too many times/i);

  // When MailApp recovers, next transaction or daily check can still deliver the alert
  env.setMailError(null);
  const daily = env.gas.runDailyChecks();
  assert.equal(daily.budgetResult.sent, true);
  assert.equal(env.sentEmails.length, 1);
});

test('Regression #4 & #5 & #12: early bill payment credits reminded next month, cross-month overdue persists, deleting trx reverts Lunas', () => {
  // Scenario A: Kos due on 1st, paid for Dec, reminded & paid on Dec 30 for Jan
  const env = createGasMock('2026-12-30T09:00:00+07:00');
  env.gas.setupExoda();
  env.gas.saveSettings({ budget_bulanan: 5000000, email_tujuan: 'user@example.com', nama_pengguna: 'Raka' });
  const saved = env.gas.saveBill({ nama: 'Kos', nominal: 1500000, tgl_jatuh_tempo: 1, aktif: true });
  const kosId = saved.bills[0].id;

  // Mark Dec already paid directly in sheet
  const billSheet = env.sheets.get('Tagihan');
  billSheet.getRange(2, 6).setValue('2026-12');

  // Dec 30 daily check reminds for 2027-01 (H-2)
  const daily = env.gas.runDailyChecks();
  assert.equal(daily.remindersSent, 1);

  let data = env.gas.getInitialData();
  assert.equal(data.bills[0].isPaidThisMonth, false);
  assert.equal(data.bills[0].targetMonthKey, '2027-01');
  assert.equal(data.bills[0].status, 'segera');

  // Pay on Dec 30 -> credits 2027-01
  const payRes = env.gas.payBill(kosId);
  assert.equal(payRes.ok, true);
  assert.equal(payRes.paidMonthKey, '2027-01');
  assert.equal(payRes.bills[0].isPaidThisMonth, true);

  // Move to Jan 1 -> still Lunas and cannot be paid again
  env.setNow('2027-01-01T09:00:00+07:00');
  data = env.gas.getInitialData();
  assert.equal(data.bills[0].isPaidThisMonth, true);
  assert.equal(data.bills[0].status, 'lunas');
  const doublePay = env.gas.payBill(kosId);
  assert.equal(doublePay.ok, false);

  // Delete the bill transaction -> reverts status back to unpaid (2026-12 paid, 2027-01 unpaid)
  const delRes = env.gas.deleteTransaction(payRes.savedId, '2027-01');
  assert.equal(delRes.bills[0].isPaidThisMonth, false);
  assert.equal(delRes.bills[0].bulan_terakhir_bayar, ''); // no Dec trx row existed in Transaksi

  // Pay again now succeeds
  const repay = env.gas.payBill(kosId);
  assert.equal(repay.ok, true);

  // Scenario B: Unpaid Nov bill stays "terlewat" on Dec 2
  const envB = createGasMock('2026-12-02T09:00:00+07:00');
  envB.gas.setupExoda();
  envB.gas.saveBill({ nama: 'Listrik', nominal: 300000, tgl_jatuh_tempo: 25, aktif: true });
  envB.sheets.get('Tagihan').getRange(2, 6).setValue('2026-10');
  const bData = envB.gas.getInitialData();
  assert.equal(bData.bills[0].status, 'terlewat');
  assert.equal(bData.bills[0].targetMonthKey, '2026-11');
});

test('Regression #6: Index.html avoids inline onclick interpolation with apostrophe in category name', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  const elements = new Map();
  const makeEl = (id) => ({
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    className: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false }
  });
  const doc = {
    addEventListener: () => {},
    getElementById: (id) => {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    }
  };
  const ctx = { document: doc, window: { addEventListener: () => {} }, setInterval: () => {} };
  vm.createContext(ctx);
  vm.runInContext(scriptMatch[1], ctx);

  ctx.APP.categories = [{ nama: "Si'Kecil", kata_kunci: 'susu, popok', ikon: 'grid', warna: '#3B82F6' }];
  ctx.renderQuickCategoryChips();
  ctx.renderSettingsScreen();

  const chipsHtml = doc.getElementById('quickCatChips').innerHTML;
  const manageHtml = doc.getElementById('categoriesManageList').innerHTML;
  assert.ok(!chipsHtml.includes('onclick='));
  assert.ok(!manageHtml.includes('onclick='));
  assert.ok(chipsHtml.includes('data-action="select-quick-cat"'));
  assert.ok(chipsHtml.includes("data-cat=\"Si&#39;Kecil\""));
  assert.ok(manageHtml.includes('data-action="edit-cat"'));
  assert.ok(manageHtml.includes("data-cat=\"Si&#39;Kecil\""));
});

test('Regression #7: Parser handles bare small numbers, ambiguous 15.000rb, comma thousands, trailing dot, and attached units', () => {
  const env = createGasMock();
  env.gas.setupExoda();
  const cats = env.gas.getInitialData().categories;

  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  const clientCtx = { document: { addEventListener: () => {} }, window: { addEventListener: () => {} }, setInterval: () => {} };
  vm.createContext(clientCtx);
  vm.runInContext(scriptMatch[1], clientCtx);
  clientCtx.APP.categories = JSON.parse(JSON.stringify(cats));

  const rejected = ['iphone 15 case', 'beli ayam 2 ekor', 'token 15.000rb'];
  for (const inp of rejected) {
    const srv = env.gas.parseQuickInput(inp, cats);
    const cli = clientCtx.parseQuickInputClient(inp);
    assert.equal(srv.ok, false, `Server should reject "${inp}"`);
    assert.equal(cli.ok, false, `Client should reject "${inp}"`);
  }

  const valid = [
    ['kopi 15,000', 'kopi', 15000, 'Minuman'],
    ['makan 25rb.', 'makan', 25000, 'Makanan'],
    ['kopi15rb', 'kopi', 15000, 'Minuman']
  ];
  for (const [inp, expDesc, expNom, expCat] of valid) {
    const srv = env.gas.parseQuickInput(inp, cats);
    const cli = clientCtx.parseQuickInputClient(inp);
    assert.equal(srv.ok, true, `Server should accept "${inp}"`);
    assert.equal(srv.keterangan, expDesc);
    assert.equal(srv.nominal, expNom);
    assert.equal(srv.kategori, expCat);
    assert.equal(cli.ok, true, `Client should accept "${inp}"`);
    assert.equal(cli.keterangan, expDesc);
    assert.equal(cli.nominal, expNom);
    assert.equal(cli.kategori, expCat);
  }
});

test('Regression #8, #9, #13: Rejects impossible dates, neutralizes CSV formulas, and preserves homeReport on past-month edit', () => {
  const env = createGasMock('2026-12-08T10:00:00+07:00');
  env.gas.setupExoda();

  const badFeb = env.gas.addTransaction({ tanggal: '2026-02-31', keterangan: 'kopi', nominal: 15000, kategori: 'Minuman' });
  assert.equal(badFeb.ok, false);
  const badLeap = env.gas.addTransaction({ tanggal: '2025-02-29', keterangan: 'kopi', nominal: 15000, kategori: 'Minuman' });
  assert.equal(badLeap.ok, false);
  const goodLeap = env.gas.addTransaction({ tanggal: '2024-02-29', keterangan: 'kopi', nominal: 15000, kategori: 'Minuman' });
  assert.equal(goodLeap.ok, true);

  // Formula injection neutralization in CSV
  env.gas.addTransaction({ tanggal: '2026-12-08', keterangan: '=1+1', nominal: 10000, kategori: 'Lainnya' });
  env.gas.addTransaction({ tanggal: '2026-12-08', keterangan: '+SUM(A1:A2)', nominal: 20000, kategori: 'Lainnya' });
  const csvRes = env.gas.exportMonthlyCsv('2026-12');
  const lines = csvRes.csv.split('\r\n');
  assert.equal(lines[1], "2026-12-08,'=1+1,Lainnya,10000");
  assert.equal(lines[2], "2026-12-08,'+SUM(A1:A2),Lainnya,20000");

  // Past-month edit keeps home report on currentMonth and returns activeReport for viewMonth
  const novAdd = env.gas.addTransaction({ tanggal: '2026-11-15', keterangan: 'buku', nominal: 50000, kategori: 'Hiburan' });
  const updNov = env.gas.updateTransaction({
    id: novAdd.savedId,
    tanggal: '2026-11-15',
    keterangan: 'buku tebal',
    nominal: 75000,
    kategori: 'Hiburan',
    viewMonth: '2026-11'
  });
  assert.equal(updNov.report.month, '2026-12');
  assert.equal(updNov.activeReport.month, '2026-11');
  assert.equal(updNov.activeReport.monthTotal, 75000);
});
