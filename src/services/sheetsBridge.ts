import { CustomerMaster, InvoiceRecord, StatusFaktur, TipeKegiatan } from '../types';
import { getInfoHariIni, parseTopHari } from '../utils/terbilang';

const LS_WEBAPP_URL_KEY = 'dee_ar_sheets_webapp_url';
const LS_SECRET_KEY = 'dee_ar_sheets_secret_key';

export const DEFAULT_USER_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbxAow2k7kz1xj-JCgKebQ-NFujzAX9xuE6UtsRHIvPZAV1UBg56MliKTW_z560siGMsWQ/exec';

export const DEFAULT_USER_DEV_URL =
  'https://script.google.com/macros/s/AKfycbxOj5-UZgh7K1LEkkb5ZUl88W2ksJvFuE6MhPDTDdMz/dev';

export const DEFAULT_SECRET_KEY_HINT = 'aslam1478';

export interface SheetsConnectionConfig {
  webAppUrl: string;
  secretKey: string;
}

export type DiagnosisErrorType =
  | 'NONE'
  | 'DEV_URL_USED'
  | 'GOOGLE_LOGIN_REDIRECT'
  | 'SECRET_KEY_MISMATCH'
  | 'STANDALONE_NULL_SHEET'
  | 'HTML_ERROR_RESPONSE'
  | 'NETWORK_ERROR';

export interface SheetsDiagnosisResult {
  ok: boolean;
  errorType: DiagnosisErrorType;
  httpStatus?: number;
  message: string;
  technicalDetail?: string;
  sheets?: string[];
}

export interface SheetWriteBackUpdate {
  rowIndex?: number;
  noFaktur: string;
  noKwitansi?: string;
  noTandaTerima?: string;
  nominal?: number;
  kolektor?: string;
  tipeKegiatan?: string;
  tanggalDibawa?: string;
  status?: string;
  hasil?: string;
  tanggalBerhasilTF?: string;
  tanggalJatuhTempo?: string;
  alasanPending?: string;
  catatan?: string;
}

export function getSheetsConfig(): SheetsConnectionConfig {
  const storedUrl = localStorage.getItem(LS_WEBAPP_URL_KEY);
  const storedKey = localStorage.getItem(LS_SECRET_KEY);
  return {
    webAppUrl:
      storedUrl !== null && storedUrl.trim() !== ''
        ? storedUrl.trim()
        : DEFAULT_USER_WEBAPP_URL,
    secretKey:
      storedKey !== null && storedKey.trim() !== ''
        ? storedKey.trim()
        : DEFAULT_SECRET_KEY_HINT,
  };
}

export function saveSheetsConfig(cfg: SheetsConnectionConfig): void {
  localStorage.setItem(LS_WEBAPP_URL_KEY, (cfg.webAppUrl || '').trim());
  localStorage.setItem(LS_SECRET_KEY, (cfg.secretKey || '').trim());
}

export function isSheetsConfigured(): boolean {
  const { webAppUrl } = getSheetsConfig();
  return Boolean(webAppUrl && webAppUrl.startsWith('https://'));
}

export function sanitizeInvoiceId(noFaktur: string): string {
  return (
    (noFaktur || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) ||
    `INV-${Date.now()}`
  );
}

/**
 * Fallback clipboard universal yang bekerja di dalam iframe
 */
export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // lanjut ke fallback execCommand
  }

  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    textArea.style.top = '0';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textArea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Parser Angka Universal dari Google Sheets / Excel
 */
export function parseSheetNumber(raw: unknown): number {
  if (typeof raw === 'number') return isNaN(raw) ? 0 : Math.round(raw);
  const s = String(raw ?? '').trim();
  if (!s) return 0;

  const clean = s.replace(/(Rp|IDR|\s|"|')/gi, '');
  if (clean.includes(',') && clean.includes('.')) {
    const lastComma = clean.lastIndexOf(',');
    const lastDot = clean.lastIndexOf('.');
    if (lastDot > lastComma) {
      const intPart = clean.slice(0, lastDot).replace(/,/g, '');
      const decPart = clean.slice(lastDot + 1);
      const val = parseFloat(`${intPart}.${decPart}`);
      return isNaN(val) ? 0 : Math.round(val);
    } else {
      const intPart = clean.slice(0, lastComma).replace(/\./g, '');
      const decPart = clean.slice(lastComma + 1);
      const val = parseFloat(`${intPart}.${decPart}`);
      return isNaN(val) ? 0 : Math.round(val);
    }
  }

  if (/^[0-9]+([.,][0-9]{2})$/.test(clean)) {
    return Math.round(parseFloat(clean.replace(',', '.')));
  }

  const digits = clean.replace(/[^\d]/g, '');
  return parseInt(digits || '0', 10);
}

/**
 * Normalisasi Tanggal dari Google Sheets (ISO, DD/MM/YYYY, YYYY-MM-DD)
 */
export function parseSheetDate(raw: unknown, fallbackYmd?: string): string {
  const fb = fallbackYmd !== undefined ? fallbackYmd : getInfoHariIni().ymd;
  if (!raw) return fb;
  const s = String(raw).trim();
  if (!s) return fb;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }

  const ymdSlash = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymdSlash) {
    return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
  }

  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const d = dmy[1].padStart(2, '0');
    const mo = dmy[2].padStart(2, '0');
    let y = dmy[3];
    if (y.length === 2) y = '20' + y;
    return `${y}-${mo}-${d}`;
  }

  return fb;
}

function pickField(obj: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(obj);
  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    const exactKey = keys.find((k) => k.toLowerCase().trim() === lowerCand);
    if (exactKey !== undefined && obj[exactKey] !== undefined && obj[exactKey] !== '') {
      return obj[exactKey];
    }
  }
  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    const partialKey = keys.find((k) => k.toLowerCase().includes(lowerCand));
    if (partialKey !== undefined && obj[partialKey] !== undefined && obj[partialKey] !== '') {
      return obj[partialKey];
    }
  }
  return undefined;
}

export function normalizeSheetRowToInvoice(
  raw: Record<string, unknown>,
  idx: number,
  sheetName: string
): InvoiceRecord | null {
  const { ymd } = getInfoHariIni();
  const noFakturRaw = pickField(raw, [
    'noFaktur',
    'no_faktur',
    'nomor faktur',
    'no faktur',
    'no. faktur',
    'invoice',
    'faktur',
  ]);
  const noFaktur = String(noFakturRaw ?? '').trim();
  if (!noFaktur) return null;

  const tglRaw = pickField(raw, [
    'tglFaktur',
    'tgl_faktur',
    'tanggal faktur',
    'tgl faktur',
    'tanggal',
    'tgl',
  ]);
  const tglFaktur = parseSheetDate(tglRaw, ymd);

  const pelangganRaw = pickField(raw, [
    'namaPelanggan',
    'nama_pelanggan',
    'nama pelanggan',
    'pelanggan',
    'customer',
    'nama pt',
  ]);
  const namaPelanggan = String(pelangganRaw ?? 'TANPA NAMA PELANGGAN')
    .toUpperCase()
    .trim();

  const nominalRaw = pickField(raw, [
    'nominal',
    'nilai faktur',
    'nilai',
    'jumlah',
    'amount',
    'total',
  ]);
  const nominal = parseSheetNumber(nominalRaw);

  const kolektorRaw = pickField(raw, ['kolektor', 'collector', 'pic', 'nama kolektor']);
  const kolektor = String(kolektorRaw ?? '').trim() || 'Belum Di-assign';

  const kegiatanRaw = pickField(raw, [
    'tipeKegiatan',
    'kegiatan',
    'jenis kegiatan',
    'keterangan kegiatan',
  ]);
  const kegStr = String(kegiatanRaw ?? '').toLowerCase();
  let tipeKegiatan: TipeKegiatan = 'Tukar Faktur';
  if (kegStr.includes('online')) tipeKegiatan = 'Tukar Faktur Online';
  else if (kegStr.includes('pending')) tipeKegiatan = 'Mengurus Faktur pending';
  else if (kegStr.includes('lunas') || kegStr.includes('antar')) {
    tipeKegiatan = 'Antar Faktur Lunas';
  }

  const dibawaRaw = pickField(raw, ['tanggalDibawa', 'tgl dibawa', 'tanggal dibawa', 'dibawa']);
  const tanggalDibawa = dibawaRaw ? parseSheetDate(dibawaRaw, '') : undefined;

  const kwRaw = pickField(raw, [
    'noKwitansi',
    'no_kwitansi',
    'nomor kwitansi',
    'no kwitansi',
    'kwitansi',
  ]);
  const noKwitansi = kwRaw ? String(kwRaw).trim() : undefined;

  const ttRaw = pickField(raw, [
    'noTandaTerima',
    'no_tanda_terima',
    'nomor tanda terima',
    'no tt',
    'tanda terima',
  ]);
  const noTandaTerima = ttRaw ? String(ttRaw).trim() : undefined;

  const statusRaw = pickField(raw, ['status', 'hasil', 'keterangan hasil', 'status tf']);
  const stStr = String(statusRaw ?? '').toLowerCase();
  let status: StatusFaktur = 'Siap Jalan';
  if (
    stStr.includes('berhasil') ||
    stStr.includes('selesai tf') ||
    stStr.includes('ok') ||
    stStr.includes('done')
  ) {
    status = 'Berhasil TF';
  } else if (stStr.includes('pending') || stStr.includes('tolak') || stStr.includes('revisi')) {
    status = 'Pending';
  } else if (stStr.includes('online')) {
    status = 'Proses Online';
  } else if (stStr.includes('arsip')) {
    status = 'Selesai / Arsip';
  } else if (tanggalDibawa) {
    status = 'Dibawa Kolektor';
  }

  const alasanRaw = pickField(raw, ['alasanPending', 'alasan', 'catatan', 'kendala', 'keterangan']);
  const catatan = alasanRaw ? String(alasanRaw).trim() : undefined;

  const asalRaw = pickField(raw, ['asalLokasi', 'asal', 'lokasi']);
  const asalLokasi = String(asalRaw ?? '').toUpperCase().includes('GW') ? 'GW' : 'Sentul';

  const rowIndexRaw = pickField(raw, ['rowIndex', 'row', '_row', 'baris']);
  const rowIndex = rowIndexRaw ? Number(rowIndexRaw) : idx + 2;

  return {
    id: `${sanitizeInvoiceId(noFaktur)}_${rowIndex}`,
    rowIndex,
    sheetName,
    noFaktur,
    tglFaktur,
    namaPelanggan,
    nominal,
    asalLokasi,
    verifikasiPajak: true,
    cekDokumen: {
      siAsli: true,
      siCopy: false,
      doAsli: true,
      doCopy: false,
      po: false,
      btb: false,
    },
    kolektor,
    tipeKegiatan,
    tanggalDibawa,
    status,
    noKwitansi: noKwitansi || undefined,
    noTandaTerima: noTandaTerima || undefined,
    alasanPending: status === 'Pending' ? catatan : undefined,
    catatan,
    timeline: [
      {
        timestamp: new Date().toISOString(),
        aksi: `Dimuat dari Tab Google Sheets "${sheetName}" (Baris #${rowIndex})`,
      },
    ],
  };
}

export function normalizeSheetRowToCustomer(
  raw: Record<string, unknown>,
  idx: number
): CustomerMaster | null {
  const namaRaw = pickField(raw, [
    'namaPelanggan',
    'nama pelanggan',
    'pelanggan',
    'customer',
    'nama pt',
  ]);
  const namaPelanggan = String(namaRaw ?? '').toUpperCase().trim();
  if (!namaPelanggan) return null;

  const noPelRaw = pickField(raw, ['noPelanggan', 'no. pelanggan', 'kode pelanggan', 'kode']);
  const noPelanggan = String(noPelRaw ?? `C-${String(idx + 1).padStart(4, '0')}`).trim();

  const syaratRaw = pickField(raw, ['defaultSyarat', 'syarat', 'top', 'term']);
  const defaultSyarat = String(syaratRaw ?? 'Net 30').trim();

  const kolRaw = pickField(raw, ['defaultKolektor', 'kolektor', 'collector', 'pic']);
  const defaultKolektor = String(kolRaw ?? 'Ackhif').trim();

  const metodeRaw = String(pickField(raw, ['metodeTF', 'metode', 'jenis tf']) ?? '').toLowerCase();
  const metodeTF = metodeRaw.includes('online') ? 'TF Online' : 'TF Kolektor';

  const kwRaw = String(pickField(raw, ['aturanKwitansi', 'kwitansi']) ?? '').toLowerCase();
  const aturanKwitansi =
    kwRaw.includes('pisah') || kwRaw.includes('sendiri')
      ? 'Pisah'
      : kwRaw.includes('tidak') || kwRaw.includes('tanpa')
      ? 'Tidak Wajib'
      : 'Gabung';

  const hariRaw = String(
    pickField(raw, ['hariTF', 'hari', 'jadwal', 'hari tf']) ?? 'Senin - Jumat'
  );
  const hariList: string[] = [];
  if (/sen/i.test(hariRaw)) hariList.push('Senin');
  if (/sel/i.test(hariRaw)) hariList.push('Selasa');
  if (/rab/i.test(hariRaw)) hariList.push('Rabu');
  if (/kam/i.test(hariRaw)) hariList.push('Kamis');
  if (/jum/i.test(hariRaw)) hariList.push('Jumat');
  if (hariList.length === 0) {
    hariList.push('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat');
  }

  const jamRaw = pickField(raw, ['jamTF', 'jam', 'jam tf']);
  const emailRaw = pickField(raw, ['email', 'emailAtauPortalOnline', 'portal']);

  return {
    id: `CUST-SH-${idx + 1}`,
    noPelanggan,
    namaPelanggan,
    defaultSyarat,
    topHari: parseTopHari(defaultSyarat),
    jenisPajak: 'S',
    defaultKolektor,
    metodeTF,
    hariTF: hariList,
    jamTF: jamRaw ? String(jamRaw) : '09:00 - 15:00',
    aturanKwitansi,
    wajibDokumen: {
      siAsli: true,
      siCopy: false,
      doAsli: true,
      doCopy: false,
      po: false,
      btb: false,
      kwitansiAsli: aturanKwitansi !== 'Tidak Wajib',
      fakturPajak: true,
    },
    emailAtauPortalOnline: emailRaw ? String(emailRaw) : undefined,
  };
}

/**
 * Helper terpusat untuk memanggil Google Apps Script melalui:
 * 1. Backend Proxy `/api/sheets-proxy` (Bebas CORS & bisa mendeteksi redirect 302 Login Google)
 * 2. Fallback Direct Browser Fetch (jika di-deploy statis)
 */
async function callAppsScriptBridge(params: {
  webAppUrl: string;
  method: 'GET' | 'POST';
  queryParams?: Record<string, string>;
  payload?: unknown;
}): Promise<{
  ok: boolean;
  errorType: DiagnosisErrorType;
  httpStatus?: number;
  error?: string;
  data?: Record<string, unknown>;
}> {
  const { webAppUrl, method, queryParams = {}, payload } = params;
  const cleanUrl = webAppUrl.trim();

  // Deteksi dini jika user memasukkan link /dev (Test Deployment)
  const isDevUrl = cleanUrl.endsWith('/dev') || cleanUrl.includes('/dev?');

  // 1. Coba lewat Backend Proxy (/api/sheets-proxy)
  try {
    const proxyRes = await fetch('/api/sheets-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webAppUrl: cleanUrl,
        method,
        queryParams,
        payload,
      }),
    });

    if (proxyRes.ok) {
      const proxyJson = await proxyRes.json();
      if (proxyJson.errorType === 'GOOGLE_LOGIN_REDIRECT') {
        return {
          ok: false,
          errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
          httpStatus: proxyJson.httpStatus || 302,
          error: isDevUrl
            ? 'Anda menggunakan URL "/dev" (Test Deployment). URL "/dev" selalu dikunci Google ke sesi login internal dan menolak koneksi aplikasi luar. Gunakan URL "/exec" dan pastikan akses disetel ke "Siapa saja".'
            : proxyJson.error,
        };
      }

      if (!proxyJson.ok) {
        const errStr = String(proxyJson.error || 'Terjadi kesalahan pada Apps Script');
        let errType: DiagnosisErrorType = 'HTML_ERROR_RESPONSE';
        if (
          /key|unauthorized|secret|token|forbidden|akses ditolak/i.test(errStr)
        ) {
          errType = 'SECRET_KEY_MISMATCH';
        } else if (/null|getActiveSpreadsheet|openById/i.test(errStr)) {
          errType = 'STANDALONE_NULL_SHEET';
        }
        return {
          ok: false,
          errorType: errType,
          error: errStr,
          data: proxyJson.data,
        };
      }

      return {
        ok: true,
        errorType: 'NONE',
        data: proxyJson.data,
      };
    }
  } catch {
    // Jika /api/sheets-proxy tidak tersedia, lanjut ke direct browser fetch
  }

  // 2. Fallback: Direct Browser Fetch
  try {
    const urlObj = new URL(cleanUrl);
    Object.entries(queryParams).forEach(([k, v]) => {
      urlObj.searchParams.set(k, v);
    });

    const directRes = await fetch(urlObj.toString(), {
      method,
      headers:
        method === 'POST'
          ? { 'Content-Type': 'text/plain;charset=utf-8' }
          : undefined,
      body:
        method === 'POST' && payload !== undefined
          ? JSON.stringify(payload)
          : undefined,
      redirect: 'follow',
    });

    const text = await directRes.text();
    if (
      text.includes('accounts.google.com') ||
      text.includes('ServiceLogin') ||
      text.trim().startsWith('<!doctype html>') ||
      text.trim().startsWith('<html')
    ) {
      return {
        ok: false,
        errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
        error: isDevUrl
          ? 'URL berakhiran "/dev" tidak bisa diakses dari luar. Gunakan URL "/exec" dengan akses "Siapa saja".'
          : 'Akses Web App ditolak oleh Halaman Login Google (302). Pastikan di Apps Script bagian "Siapa yang memiliki akses" dipilih "Siapa saja" (pilihan paling bawah).',
      };
    }

    const parsed = JSON.parse(text);
    if (parsed.ok === false || parsed.error) {
      const errMsg = String(parsed.error || parsed.message || 'Error dari script');
      return {
        ok: false,
        errorType: /key|unauthorized|secret/i.test(errMsg)
          ? 'SECRET_KEY_MISMATCH'
          : 'HTML_ERROR_RESPONSE',
        error: errMsg,
        data: parsed,
      };
    }

    return {
      ok: true,
      errorType: 'NONE',
      data: parsed,
    };
  } catch (err) {
    return {
      ok: false,
      errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
      error:
        err instanceof Error
          ? `Koneksi diblokir CORS / Redirect Login Google (${err.message}).`
          : String(err),
    };
  }
}

export async function pingSheetsBridge(
  customConfig?: SheetsConnectionConfig
): Promise<SheetsDiagnosisResult> {
  const { webAppUrl, secretKey } = customConfig || getSheetsConfig();
  if (!webAppUrl || !webAppUrl.startsWith('https://')) {
    return {
      ok: false,
      errorType: 'NETWORK_ERROR',
      message:
        'Web App URL belum valid (harus diawali https://script.google.com/macros/s/.../exec)',
    };
  }

  const res = await callAppsScriptBridge({
    webAppUrl,
    method: 'GET',
    queryParams: {
      action: 'listSheets',
      key: secretKey,
    },
  });

  if (!res.ok) {
    return {
      ok: false,
      errorType: res.errorType,
      httpStatus: res.httpStatus,
      message: res.error || 'Gagal terhubung ke Google Apps Script.',
    };
  }

  const json = res.data || {};
  const sheets: string[] = Array.isArray(json.sheets)
    ? json.sheets.map(String)
    : Array.isArray(json.data)
    ? json.data.map(String)
    : Array.isArray(json)
    ? (json as unknown[]).map(String)
    : [];

  return {
    ok: true,
    errorType: 'NONE',
    message: `Terhubung ke Google Sheets! Ditemukan ${
      sheets.length || 'beberapa'
    } tab bulan (${sheets.slice(0, 4).join(', ')}).`,
    sheets,
  };
}

export async function fetchSheetTabList(): Promise<string[]> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) return [];

  const res = await callAppsScriptBridge({
    webAppUrl,
    method: 'GET',
    queryParams: {
      action: 'listSheets',
      key: secretKey,
    },
  });

  if (!res.ok) {
    throw new Error(res.error || 'Gagal mengambil daftar tab Sheets.');
  }

  const json = res.data || {};
  const list = Array.isArray(json.sheets)
    ? json.sheets
    : Array.isArray(json.data)
    ? json.data
    : Array.isArray(json)
    ? (json as unknown[])
    : [];
  return list.map(String);
}

export async function fetchSheetInvoices(
  sheetName: string
): Promise<InvoiceRecord[]> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) return [];

  const res = await callAppsScriptBridge({
    webAppUrl,
    method: 'GET',
    queryParams: {
      action: 'getData',
      sheet: sheetName,
      key: secretKey,
    },
  });

  if (!res.ok) {
    throw new Error(res.error || `Gagal membaca tab ${sheetName}.`);
  }

  const json = res.data || {};
  const rawRows: Record<string, unknown>[] = Array.isArray(json.rows)
    ? (json.rows as Record<string, unknown>[])
    : Array.isArray(json.data)
    ? (json.data as Record<string, unknown>[])
    : Array.isArray(json)
    ? (json as Record<string, unknown>[])
    : [];

  const records: InvoiceRecord[] = [];
  rawRows.forEach((r, idx) => {
    const parsed = normalizeSheetRowToInvoice(r, idx, sheetName);
    if (parsed) records.push(parsed);
  });
  return records;
}

export async function fetchSheetMasterCustomers(): Promise<CustomerMaster[]> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) return [];

  const res = await callAppsScriptBridge({
    webAppUrl,
    method: 'GET',
    queryParams: {
      action: 'getMaster',
      key: secretKey,
    },
  });

  if (!res.ok) {
    throw new Error(res.error || 'Gagal membaca Master Pelanggan.');
  }

  const json = res.data || {};
  const rawRows: Record<string, unknown>[] = Array.isArray(json.master)
    ? (json.master as Record<string, unknown>[])
    : Array.isArray(json.rows)
    ? (json.rows as Record<string, unknown>[])
    : Array.isArray(json.data)
    ? (json.data as Record<string, unknown>[])
    : Array.isArray(json)
    ? (json as Record<string, unknown>[])
    : [];

  const list: CustomerMaster[] = [];
  rawRows.forEach((r, idx) => {
    const parsed = normalizeSheetRowToCustomer(r, idx);
    if (parsed) list.push(parsed);
  });
  return list;
}

/**
 * POST action=writeBack
 */
export async function writeBackToSheets(
  sheetName: string,
  updates: SheetWriteBackUpdate[]
): Promise<{ ok: boolean; message: string }> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) {
    return { ok: false, message: 'Mode Demo Lokal (Disimpan di browser)' };
  }

  const res = await callAppsScriptBridge({
    webAppUrl,
    method: 'POST',
    payload: {
      key: secretKey,
      action: 'writeBack',
      sheetName,
      updates,
    },
  });

  if (!res.ok) {
    return {
      ok: false,
      message: res.error || 'Gagal melakukan writeBack ke Google Sheets.',
    };
  }

  return {
    ok: true,
    message: `Berhasil menulis balik ${updates.length} baris ke tab "${sheetName}" di Google Sheets.`,
  };
}

/**
 * POST action=appendRows
 */
export async function appendRowsToSheets(
  sheetName: string,
  newInvoices: InvoiceRecord[]
): Promise<{ ok: boolean; message: string }> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) {
    return { ok: false, message: 'Mode Demo Lokal (Disimpan di browser)' };
  }

  const rows = newInvoices.map((inv) => ({
    tglFaktur: inv.tglFaktur,
    noFaktur: inv.noFaktur,
    namaPelanggan: inv.namaPelanggan,
    nominal: inv.nominal,
    asalLokasi: inv.asalLokasi,
    kolektor: inv.kolektor,
    tipeKegiatan: inv.tipeKegiatan,
    tanggalDibawa: inv.tanggalDibawa || '',
    noKwitansi: inv.noKwitansi || '',
    noTandaTerima: inv.noTandaTerima || '',
    status: inv.status,
    catatan: inv.alasanPending || inv.catatan || '',
  }));

  const res = await callAppsScriptBridge({
    webAppUrl,
    method: 'POST',
    payload: {
      key: secretKey,
      action: 'appendRows',
      sheetName,
      rows,
    },
  });

  if (!res.ok) {
    return {
      ok: false,
      message: res.error || 'Gagal melakukan appendRows ke Google Sheets.',
    };
  }

  return {
    ok: true,
    message: `Berhasil menambahkan ${rows.length} faktur baru ke tab "${sheetName}" di Google Sheets.`,
  };
}

/**
 * Parser untuk "Jembatan Tab Browser":
 * Jika user membuka URL getData/listSheets di tab baru Chrome (karena masih memakai /dev atau belum set Anyone)
 * lalu menempelkan JSON hasilnya ke kotak impor instan.
 */
export function parseManualJsonFromBrowserTab(
  rawJsonText: string,
  targetSheetName: string
): {
  sheets?: string[];
  invoices?: InvoiceRecord[];
  customers?: CustomerMaster[];
} {
  const parsed = JSON.parse(rawJsonText.trim());
  if (Array.isArray(parsed.sheets)) {
    return { sheets: parsed.sheets.map(String) };
  }
  const rows: Record<string, unknown>[] = Array.isArray(parsed.rows)
    ? parsed.rows
    : Array.isArray(parsed.data)
    ? parsed.data
    : Array.isArray(parsed)
    ? parsed
    : [];

  if (rows.length > 0) {
    const invoices: InvoiceRecord[] = [];
    rows.forEach((r, idx) => {
      const inv = normalizeSheetRowToInvoice(r, idx, targetSheetName);
      if (inv) invoices.push(inv);
    });
    return { invoices };
  }

  return {};
}
