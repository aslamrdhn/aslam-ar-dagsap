/**
 * AR OPS & COLLECTOR HUB — GOOGLE APPS SCRIPT BRIDGE (HARDENED PRODUCTION EDITION)
 * Perusahaan: PT. DAGSAP ENDURA EATORE
 *
 * PANDUAN PEMASANGAN AMAN:
 * 1. Buka Google Sheets "Database Collection" -> menu Ekstensi -> Apps Script.
 * 2. Tempel seluruh kode ini ke dalam Code.gs.
 * 3. Buka Project Settings (ikon Roda Gigi di kiri) -> Script Properties -> Add script property:
 *    - Property: SECRET_KEY
 *    - Value   : <buat kunci acak minimal 24 karakter, jangan tulis di dalam kode!>
 *    - (Opsional) Property: COUNTER_KWITANSI -> isi dengan nomor urut kwitansi terakhir (misal: 14)
 *    - (Opsional) Property: COUNTER_TT       -> isi dengan nomor urut tanda terima terakhir (misal: 28)
 * 4. Klik "Terapkan" (Deploy) -> "Deployment baru" (atau "Kelola penerapan" -> Edit):
 *    - Jenis: Aplikasi Web (Web App)
 *    - Jalankan sebagai (Execute as): Saya (Me)
 *    - Siapa yang memiliki akses (Who has access): Siapa saja (Anyone) [pilihan paling bawah]
 */

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function isAuthorized(inputKey) {
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET_KEY');
  if (!secret || String(secret).trim() === '') {
    return false;
  }
  var expected = String(secret).trim();
  var provided = String(inputKey || '').trim();
  if (!provided || provided.length !== expected.length) {
    return false;
  }
  var mismatch = 0;
  for (var i = 0; i < expected.length; i++) {
    mismatch |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return mismatch === 0;
}

function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function nextNumber(propName, defaultStart) {
  var props = PropertiesService.getScriptProperties();
  var current = Number(props.getProperty(propName) || defaultStart || 0);
  var next = current + 1;
  props.setProperty(propName, String(next));
  return next;
}

/**
 * Mencegah Formula Injection di Google Sheets:
 * Teks yang diawali =, +, -, @, Tab, atau CR diberi awalan tanda petik tunggal (')
 */
function sanitizeCell(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  var str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Memastikan baris yang akan ditimpa masih berisi nomor faktur yang sama
 */
function assertRowMatchesInvoice(sheet, rowIndex, colFakturIdx, expectedNoFaktur) {
  if (colFakturIdx < 0) {
    throw new Error('Kolom No. Faktur tidak ditemukan pada tab ' + sheet.getName());
  }
  var actual = sheet.getRange(rowIndex, colFakturIdx + 1).getDisplayValue().trim();
  if (actual !== String(expectedNoFaktur || '').trim()) {
    throw new Error(
      'Baris #' + rowIndex + ' telah bergeser (isi saat ini: "' + actual + '", diharapkan: "' + expectedNoFaktur + '"). Muat ulang tab.'
    );
  }
}

function findColumnIndex(headers, candidates, excludeCandidates) {
  for (var i = 0; i < candidates.length; i++) {
    var cand = candidates[i].toLowerCase();
    for (var c = 0; c < headers.length; c++) {
      if (headers[c] === cand) return c;
    }
  }
  for (var j = 0; j < candidates.length; j++) {
    var partial = candidates[j].toLowerCase();
    for (var k = 0; k < headers.length; k++) {
      var h = headers[k];
      var excluded = false;
      if (excludeCandidates) {
        for (var x = 0; x < excludeCandidates.length; x++) {
          if (h.indexOf(excludeCandidates[x]) !== -1) {
            excluded = true;
            break;
          }
        }
      }
      if (!excluded && h.indexOf(partial) !== -1) return k;
    }
  }
  return -1;
}

function handleReadAction(action, params) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    return jsonResponse({
      ok: false,
      error: 'Script belum terikat ke Google Sheets. Buka dari menu Ekstensi > Apps Script di dalam Google Sheets.',
    });
  }

  if (action === 'ping' || action === 'listSheets') {
    var sheets = ss.getSheets().map(function (s) {
      return s.getName();
    });
    var props = PropertiesService.getScriptProperties();
    return jsonResponse({
      ok: true,
      sheets: sheets,
      counters: {
        counterKwitansi: Number(props.getProperty('COUNTER_KWITANSI') || 879),
        counterTT: Number(props.getProperty('COUNTER_TT') || 28),
      },
    });
  }

  if (action === 'getData') {
    var sheetName = params.sheet || ss.getSheets()[0].getName();
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      return jsonResponse({ ok: false, error: 'Tab tidak ditemukan: ' + sheetName });
    }

    var values = sheet.getDataRange().getDisplayValues();
    if (values.length < 2) {
      return jsonResponse({ ok: true, sheet: sheetName, rows: [] });
    }

    var headers = values[0].map(function (h) {
      return String(h).trim();
    });
    var rows = [];
    for (var r = 1; r < values.length; r++) {
      var rowObj = { rowIndex: r + 1 };
      var hasContent = false;
      for (var c = 0; c < headers.length; c++) {
        var key = headers[c] || 'col_' + c;
        rowObj[key] = values[r][c];
        if (values[r][c] !== '') hasContent = true;
      }
      if (hasContent) rows.push(rowObj);
    }
    return jsonResponse({ ok: true, sheet: sheetName, rows: rows });
  }

  if (action === 'getMaster') {
    var masterSheet =
      ss.getSheetByName('MASTER') || ss.getSheetByName('Master Pelanggan');
    if (!masterSheet) return jsonResponse({ ok: true, master: [] });
    var mValues = masterSheet.getDataRange().getDisplayValues();
    if (mValues.length < 2) return jsonResponse({ ok: true, master: [] });
    var mHeaders = mValues[0].map(function (h) {
      return String(h).trim();
    });
    var master = [];
    for (var mr = 1; mr < mValues.length; mr++) {
      var obj = {};
      for (var mc = 0; mc < mHeaders.length; mc++) {
        obj[mHeaders[mc] || 'col_' + mc] = mValues[mr][mc];
      }
      master.push(obj);
    }
    return jsonResponse({ ok: true, master: master });
  }

  return jsonResponse({ ok: false, error: 'Action tidak dikenal: ' + action });
}

function doGet(e) {
  try {
    var params = e && e.parameter ? e.parameter : {};
    if (!isAuthorized(params.key)) {
      return jsonResponse({ ok: false, error: 'Unauthorized' });
    }
    var action = params.action || 'listSheets';
    return handleReadAction(action, params);
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function doPost(e) {
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    if (!isAuthorized(payload.key)) {
      return jsonResponse({ ok: false, error: 'Unauthorized' });
    }

    var action = payload.action || 'listSheets';

    // Mendukung operasi baca melalui POST agar SECRET_KEY tidak pernah lewat URL query string
    if (action === 'ping' || action === 'listSheets' || action === 'getData' || action === 'getMaster') {
      return handleReadAction(action, payload);
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      return jsonResponse({ ok: false, error: 'Spreadsheet aktif tidak ditemukan.' });
    }

    // Penerbitan nomor dokumen terpusat dengan LockService
    if (action === 'issueNumbers') {
      return withLock(function () {
        var kwCount = Math.max(0, Math.min(200, Math.floor(Number(payload.kwitansiCount) || 0)));
        var ttCount = Math.max(0, Math.min(200, Math.floor(Number(payload.ttCount) || 0)));
        var issuedKw = [];
        var issuedTT = [];
        for (var i = 0; i < kwCount; i++) {
          issuedKw.push(nextNumber('COUNTER_KWITANSI', 879));
        }
        for (var j = 0; j < ttCount; j++) {
          issuedTT.push(nextNumber('COUNTER_TT', 28));
        }
        var props = PropertiesService.getScriptProperties();
        return jsonResponse({
          ok: true,
          issuedKwSequences: issuedKw,
          issuedTTSequences: issuedTT,
          counterKwitansi: Number(props.getProperty('COUNTER_KWITANSI') || 879),
          counterTT: Number(props.getProperty('COUNTER_TT') || 28),
        });
      });
    }

    var sheet = ss.getSheetByName(payload.sheetName);
    if (!sheet) {
      return jsonResponse({
        ok: false,
        error: 'Tab tujuan "' + payload.sheetName + '" tidak ditemukan di Google Sheets.',
      });
    }

    if (action === 'appendRows' && Array.isArray(payload.rows)) {
      return withLock(function () {
        var lastCol = Math.max(sheet.getLastColumn(), 9);
        var headerRow =
          sheet.getLastRow() >= 1
            ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0]
            : [];
        var headers = headerRow.map(function (h) {
          return String(h).toLowerCase().trim();
        });

        var colTgl = findColumnIndex(headers, ['tgl faktur', 'tanggal faktur', 'tglfaktur', 'tanggal']);
        var colNoFaktur = findColumnIndex(headers, ['no faktur', 'nomor faktur', 'nofaktur', 'no. faktur', 'invoice'], ['tgl', 'tanggal']);
        var colPelanggan = findColumnIndex(headers, ['nama pelanggan', 'pelanggan', 'namapelanggan', 'customer', 'nama pt']);
        var colNominal = findColumnIndex(headers, ['nominal', 'nilai faktur', 'nilai', 'jumlah', 'total']);
        var colAsal = findColumnIndex(headers, ['asal lokasi', 'asallokasi', 'asal', 'lokasi']);
        var colKolektor = findColumnIndex(headers, ['kolektor', 'collector', 'pic']);
        var colKegiatan = findColumnIndex(headers, ['tipe kegiatan', 'kegiatan', 'jenis kegiatan']);
        var colDibawa = findColumnIndex(headers, ['tanggal dibawa', 'tgl dibawa', 'tanggaldibawa', 'dibawa']);
        var colKwitansi = findColumnIndex(headers, ['no kwitansi', 'nomor kwitansi', 'nokwitansi', 'kwitansi']);
        var colTT = findColumnIndex(headers, ['no tanda terima', 'no tt', 'notandaterima', 'tanda terima']);
        var colStatus = findColumnIndex(headers, ['status', 'hasil', 'status tf']);
        var colCatatan = findColumnIndex(headers, ['catatan', 'alasan', 'keterangan', 'kendala']);

        payload.rows.forEach(function (r) {
          if (colNoFaktur >= 0) {
            var newRow = new Array(headers.length).fill('');
            if (colTgl >= 0) newRow[colTgl] = sanitizeCell(r.tglFaktur || '');
            newRow[colNoFaktur] = sanitizeCell(r.noFaktur || '');
            if (colPelanggan >= 0) newRow[colPelanggan] = sanitizeCell(r.namaPelanggan || '');
            if (colNominal >= 0) newRow[colNominal] = Number(r.nominal) || 0;
            if (colAsal >= 0) newRow[colAsal] = sanitizeCell(r.asalLokasi || '');
            if (colKolektor >= 0) newRow[colKolektor] = sanitizeCell(r.kolektor || '');
            if (colKegiatan >= 0) newRow[colKegiatan] = sanitizeCell(r.tipeKegiatan || '');
            if (colDibawa >= 0) newRow[colDibawa] = sanitizeCell(r.tanggalDibawa || '');
            if (colKwitansi >= 0) newRow[colKwitansi] = sanitizeCell(r.noKwitansi || '');
            if (colTT >= 0) newRow[colTT] = sanitizeCell(r.noTandaTerima || '');
            if (colStatus >= 0) newRow[colStatus] = sanitizeCell(r.status || '');
            if (colCatatan >= 0) newRow[colCatatan] = sanitizeCell(r.catatan || '');
            sheet.appendRow(newRow);
          } else {
            sheet.appendRow([
              sanitizeCell(r.tglFaktur || ''),
              sanitizeCell(r.noFaktur || ''),
              sanitizeCell(r.namaPelanggan || ''),
              Number(r.nominal) || 0,
              sanitizeCell(r.kolektor || ''),
              sanitizeCell(r.tanggalDibawa || ''),
              sanitizeCell(r.noKwitansi || ''),
              sanitizeCell(r.noTandaTerima || ''),
              sanitizeCell(r.status || ''),
              sanitizeCell(r.catatan || ''),
            ]);
          }
        });
        return jsonResponse({ ok: true, added: payload.rows.length });
      });
    }

    if (action === 'writeBack' && Array.isArray(payload.updates)) {
      return withLock(function () {
        var data = sheet.getDataRange().getDisplayValues();
        if (data.length < 2) {
          return jsonResponse({ ok: false, error: 'Tab kosong, tidak ada baris untuk di-update.' });
        }
        var headers = (data[0] || []).map(function (h) {
          return String(h).toLowerCase().trim();
        });

        var colFaktur = findColumnIndex(headers, ['no faktur', 'nomor faktur', 'nofaktur', 'no. faktur', 'invoice'], ['tgl', 'tanggal']);
        var colKwitansi = findColumnIndex(headers, ['no kwitansi', 'nomor kwitansi', 'nokwitansi', 'kwitansi']);
        var colTT = findColumnIndex(headers, ['no tanda terima', 'no tt', 'notandaterima', 'tanda terima']);
        var colNominal = findColumnIndex(headers, ['nominal', 'nilai faktur', 'nilai', 'jumlah', 'total']);
        var colKolektor = findColumnIndex(headers, ['kolektor', 'collector', 'pic']);
        var colKegiatan = findColumnIndex(headers, ['tipe kegiatan', 'kegiatan', 'jenis kegiatan']);
        var colDibawa = findColumnIndex(headers, ['tanggal dibawa', 'tgl dibawa', 'tanggaldibawa', 'dibawa']);
        var colStatus = findColumnIndex(headers, ['status', 'hasil', 'status tf']);
        var colBerhasil = findColumnIndex(headers, ['tanggal berhasil', 'tgl berhasil', 'tanggalberhasiltf']);
        var colJatuhTempo = findColumnIndex(headers, ['jatuh tempo', 'tgl jatuh tempo', 'tanggaljatuhtempo']);
        var colCatatan = findColumnIndex(headers, ['catatan', 'alasan', 'keterangan', 'kendala']);

        var updatedCount = 0;
        payload.updates.forEach(function (u) {
          var targetRow = u.rowIndex;
          // Verifikasi apakah rowIndex masih cocok dengan noFaktur; jika bergeser, cari berdasarkan noFaktur
          if (targetRow && targetRow >= 2 && targetRow <= data.length && colFaktur >= 0) {
            var currentVal = String(data[targetRow - 1][colFaktur]).trim();
            if (currentVal !== String(u.noFaktur || '').trim()) {
              targetRow = undefined;
            }
          }
          if (!targetRow && colFaktur >= 0) {
            for (var r = 1; r < data.length; r++) {
              if (String(data[r][colFaktur]).trim() === String(u.noFaktur || '').trim()) {
                targetRow = r + 1;
                break;
              }
            }
          }

          if (!targetRow || targetRow < 2) {
            throw new Error('Faktur ' + u.noFaktur + ' tidak ditemukan pada tab ' + sheet.getName());
          }

          assertRowMatchesInvoice(sheet, targetRow, colFaktur, u.noFaktur);

          if (u.noKwitansi !== undefined && colKwitansi >= 0) {
            sheet.getRange(targetRow, colKwitansi + 1).setValue(sanitizeCell(u.noKwitansi));
          }
          if (u.noTandaTerima !== undefined && colTT >= 0) {
            sheet.getRange(targetRow, colTT + 1).setValue(sanitizeCell(u.noTandaTerima));
          }
          if (u.nominal !== undefined && colNominal >= 0) {
            sheet.getRange(targetRow, colNominal + 1).setValue(Number(u.nominal) || 0);
          }
          if (u.kolektor !== undefined && colKolektor >= 0) {
            sheet.getRange(targetRow, colKolektor + 1).setValue(sanitizeCell(u.kolektor));
          }
          if (u.tipeKegiatan !== undefined && colKegiatan >= 0) {
            sheet.getRange(targetRow, colKegiatan + 1).setValue(sanitizeCell(u.tipeKegiatan));
          }
          if (u.tanggalDibawa !== undefined && colDibawa >= 0) {
            sheet.getRange(targetRow, colDibawa + 1).setValue(sanitizeCell(u.tanggalDibawa));
          }
          if (u.status !== undefined && colStatus >= 0) {
            sheet.getRange(targetRow, colStatus + 1).setValue(sanitizeCell(u.status));
          }
          if (u.tanggalBerhasilTF !== undefined && colBerhasil >= 0) {
            sheet.getRange(targetRow, colBerhasil + 1).setValue(sanitizeCell(u.tanggalBerhasilTF));
          }
          if (u.tanggalJatuhTempo !== undefined && colJatuhTempo >= 0) {
            sheet.getRange(targetRow, colJatuhTempo + 1).setValue(sanitizeCell(u.tanggalJatuhTempo));
          }
          if ((u.alasanPending !== undefined || u.catatan !== undefined) && colCatatan >= 0) {
            sheet.getRange(targetRow, colCatatan + 1).setValue(
              sanitizeCell(u.alasanPending || u.catatan || '')
            );
          }
          updatedCount++;
        });

        return jsonResponse({ ok: true, updated: updatedCount });
      });
    }

    return jsonResponse({ ok: false, error: 'Action POST tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}
