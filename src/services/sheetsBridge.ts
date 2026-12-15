import { CustomerMaster, InvoiceRecord, StatusFaktur, TipeKegiatan } from '../types';
import { getInfoHariIni, parseTopHari } from '../utils/terbilang';

export interface ServerAuthStatus {
  ok: boolean;
  authenticated: boolean;
  requiresBootstrap: boolean;
  hasServerSheetsConfig: boolean;
  hasWriteBackWebApp?: boolean;
  maskedUrl: string;
}

export type DiagnosisErrorType =
  | 'NONE'
  | 'UNAUTHORIZED_SESSION'
  | 'DEV_URL_USED'
  | 'GOOGLE_LOGIN_REDIRECT'
  | 'SECRET_KEY_MISMATCH'
  | 'STANDALONE_NULL_SHEET'
  | 'HTML_ERROR_RESPONSE'
  | 'SSRF_BLOCKED'
  | 'NETWORK_ERROR';

export interface SheetsDiagnosisResult {
  ok: boolean;
  errorType: DiagnosisErrorType;
  httpStatus?: number;
  message: string;
  sheets?: string[];
  counters?: {
    counterKwitansi?: number;
    counterTT?: number;
  };
}

export interface SheetWriteBackUpdate {
  rowIndex?: number;
  sheetName?: string;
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

export function sanitizeInvoiceId(noFaktur: string): string {
  return (
    (noFaktur || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) ||
    `INV-${Date.now()}`
  );
}

/**
 * Fallback clipboard universal
 */
export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback ke execCommand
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
 * Parser Angka Universal dari Google Sheets / Excel:
 * - Mendukung angka negatif: "-500.000", "-Rp 500.000", atau format akuntansi "(500.000)" -> -500000
 * - Mendukung desimal 1 atau 2 digit: "1500000.5" -> 1500001, "Rp 618,368.03" -> 618368
 * - Mendukung pemisah ribuan ribuan titik/koma: "857.100" -> 857100, "1,375,400" -> 1375400
 */
export function parseSheetNumber(raw: unknown): number {
  if (typeof raw === 'number') return isNaN(raw) ? 0 : Math.round(raw);
  const rawStr = String(raw ?? '').trim();
  if (!rawStr) return 0;

  const isNegative =
    rawStr.includes('-') || /^\s*\(.*\)\s*$/.test(rawStr);
  const sign = isNegative ? -1 : 1;

  const clean = rawStr.replace(/(Rp|IDR|\s|"|'|\(|\)|-|\+)/gi, '');
  if (!clean) return 0;

  // Kasus 1: Mengandung koma DAN titik sekaligus (misal "618,368.03" atau "618.368,03")
  if (clean.includes(',') && clean.includes('.')) {
    const lastComma = clean.lastIndexOf(',');
    const lastDot = clean.lastIndexOf('.');
    if (lastDot > lastComma) {
      const intPart = clean.slice(0, lastDot).replace(/,/g, '');
      const decPart = clean.slice(lastDot + 1);
      const val = parseFloat(`${intPart}.${decPart}`);
      return isNaN(val) ? 0 : sign * Math.round(val);
    } else {
      const intPart = clean.slice(0, lastComma).replace(/\./g, '');
      const decPart = clean.slice(lastComma + 1);
      const val = parseFloat(`${intPart}.${decPart}`);
      return isNaN(val) ? 0 : sign * Math.round(val);
    }
  }

  // Kasus 2: Hanya ada 1 titik atau 1 koma dengan 1-2 digit di belakangnya (desimal, misal "1500000.5" atau "1250.75")
  const singleDecimalMatch = clean.match(/^(\d+)[.,](\d{1,2})$/);
  if (singleDecimalMatch) {
    const val = parseFloat(`${singleDecimalMatch[1]}.${singleDecimalMatch[2]}`);
    return isNaN(val) ? 0 : sign * Math.round(val);
  }

  // Kasus 3: Pemisah ribuan (misal "857.100" atau "15.058.252")
  const digits = clean.replace(/[^\d]/g, '');
  const parsed = parseInt(digits || '0', 10);
  return isNaN(parsed) ? 0 : sign * parsed;
}

const INDO_MONTH_MAP: Record<string, string> = {
  jan: '01',
  januari: '01',
  january: '01',
  feb: '02',
  februari: '02',
  february: '02',
  mar: '03',
  maret: '03',
  march: '03',
  apr: '04',
  april: '04',
  mei: '05',
  may: '05',
  jun: '06',
  juni: '06',
  june: '06',
  jul: '07',
  juli: '07',
  july: '07',
  agu: '08',
  ags: '08',
  agustus: '08',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  okt: '10',
  oktober: '10',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  nop: '11',
  nopember: '11',
  des: '12',
  desember: '12',
  dec: '12',
  december: '12',
};

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return false;
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(year, month - 1, day);
  return (
    check.getFullYear() === year &&
    check.getMonth() === month - 1 &&
    check.getDate() === day
  );
}

/**
 * Normalisasi Tanggal dari Google Sheets / Excel:
 * Mendukung ISO (YYYY-MM-DD), DD/MM/YYYY, dan bulan teks Indonesia ("05-Des-26", "1 Desember 2026").
 * Jika tidak valid, mengembalikan fallbackYmd (kirim '' untuk mendeteksi tanggal tidak valid).
 */
export function parseSheetDate(raw: unknown, fallbackYmd = ''): string {
  if (!raw) return fallbackYmd;
  // Buang awalan nama hari seperti "Rabu, 09 Desember 2026" atau "Kamis, 10 Desember 2026"
  const s = String(raw)
    .trim()
    .replace(
      /^(senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|ahad|mon|tue|wed|thu|fri|sat|sun)[a-z']*\s*,\s*/i,
      ''
    )
    .trim();
  if (!s) return fallbackYmd;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return isValidCalendarYmd(y, m, d) ? s : fallbackYmd;
  }

  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }

  // Format YYYY/MM/DD atau YYYY-M-D
  const ymdSlash = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymdSlash) {
    const y = Number(ymdSlash[1]);
    const m = Number(ymdSlash[2]);
    const d = Number(ymdSlash[3]);
    if (isValidCalendarYmd(y, m, d)) {
      return `${ymdSlash[1]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Format DD/MM/YYYY atau DD-MM-YY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const dayNum = Number(dmy[1]);
    const monthNum = Number(dmy[2]);
    let y = dmy[3];
    if (y.length === 2) y = '20' + y;
    const yearNum = Number(y);
    if (isValidCalendarYmd(yearNum, monthNum, dayNum)) {
      return `${y}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    }
  }

  // Format dengan nama bulan Indonesia/Inggris: "05-Des-26", "1 Desember 2026", "15/Agu/2026"
  const namedMonth = s.match(
    /^(\d{1,2})[\s\-\/.,]+([a-zA-Z]+)[\s\-\/.,]+(\d{2,4})$/
  );
  if (namedMonth) {
    const dayNum = Number(namedMonth[1]);
    const monthKey = namedMonth[2].toLowerCase();
    let y = namedMonth[3];
    if (y.length === 2) y = '20' + y;
    const mappedMonth = INDO_MONTH_MAP[monthKey];
    const yearNum = Number(y);
    if (mappedMonth && isValidCalendarYmd(yearNum, Number(mappedMonth), dayNum)) {
      return `${y}-${mappedMonth}-${String(dayNum).padStart(2, '0')}`;
    }
  }

  return fallbackYmd;
}

/**
 * Parser Status Faktur yang memeriksa kata negatif/pending terlebih dahulu dengan word-boundary (\b)
 * sehingga "Pending - dokumen kurang" atau "Belum berhasil TF" tidak pernah salah terbaca sebagai "Berhasil TF".
 */
export function parseSheetStatus(raw: unknown, hasTanggalDibawa = false): StatusFaktur {
  const stStr = String(raw ?? '').toLowerCase().trim();
  if (!stStr) {
    return hasTanggalDibawa ? 'Dibawa Kolektor' : 'Siap Jalan';
  }
  if (/\b(pending|tolak|ditolak|revisi|kurang|belum|tidak|gagal|retur|batal|selisih)\b/i.test(stStr)) {
    return 'Pending';
  }
  if (/\b(arsip|lunas)\b/i.test(stStr)) {
    return 'Selesai / Arsip';
  }
  if (/\b(berhasil|selesai tf|ok|done)\b/i.test(stStr)) {
    return 'Berhasil TF';
  }
  if (/\b(tunggu tt|tt balik)\b/i.test(stStr)) {
    return 'Tunggu TT Balik';
  }
  if (/\b(online|email|e-mail|portal)\b/i.test(stStr)) {
    return 'Proses Online';
  }
  if (/\b(dibawa|jalan)\b/i.test(stStr) || hasTanggalDibawa) {
    return 'Dibawa Kolektor';
  }
  return 'Siap Jalan';
}

const HARI_KERJA = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];
const KODE_HARI = ['sen', 'sel', 'rab', 'kam', 'jum'];

/**
 * Parser Jadwal Hari Tukar Faktur:
 * Mendukung rentang "Senin - Jumat", "Senin s/d Kamis", "Sen-Jum" maupun daftar hari "Selasa & Kamis".
 */
export function parseHariTF(raw: unknown): string[] {
  const s = String(raw ?? '').toLowerCase().trim();
  if (!s || s.includes('setiap hari') || s.includes('all day')) {
    return [...HARI_KERJA];
  }

  const rangeMatch = s.match(
    /(sen|sel|rab|kam|jum)[a-z']*\s*(?:-|–|—|s\/d|sd|sampai|hingga|to)\s*(sen|sel|rab|kam|jum)/i
  );
  if (rangeMatch) {
    const startIdx = KODE_HARI.indexOf(rangeMatch[1].toLowerCase());
    const endIdx = KODE_HARI.indexOf(rangeMatch[2].toLowerCase());
    if (startIdx !== -1 && endIdx !== -1 && startIdx <= endIdx) {
      return HARI_KERJA.slice(startIdx, endIdx + 1);
    }
  }

  const list = HARI_KERJA.filter((_, i) => s.includes(KODE_HARI[i]));
  return list.length > 0 ? list : [...HARI_KERJA];
}

function pickField(
  obj: Record<string, unknown>,
  candidates: string[],
  excludeSubstrings: string[] = []
): unknown {
  const keys = Object.keys(obj);
  const isExcluded = (k: string) => {
    const lk = k.toLowerCase();
    return excludeSubstrings.some((ex) => lk.includes(ex.toLowerCase()));
  };

  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    const exactKey = keys.find(
      (k) => !isExcluded(k) && k.toLowerCase().trim() === lowerCand
    );
    if (exactKey !== undefined && obj[exactKey] !== undefined && obj[exactKey] !== '') {
      return obj[exactKey];
    }
  }
  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    const partialKey = keys.find(
      (k) => !isExcluded(k) && k.toLowerCase().includes(lowerCand)
    );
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
  // Kecualikan kolom yang mengandung "tgl" atau "tanggal" agar "Tanggal Faktur" tidak pernah dibaca sebagai "No. Faktur"
  const noFakturRaw = pickField(
    raw,
    [
      'noFaktur',
      'no_faktur',
      'nomor faktur',
      'no faktur',
      'no. faktur',
      'no invoice',
      'nomor invoice',
      'invoice',
    ],
    ['tgl', 'tanggal', 'date', 'nilai', 'nominal']
  );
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
  const parsedTgl = parseSheetDate(tglRaw, '');
  const tglFaktur = parsedTgl || ymd;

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
  const tanggalDibawa = dibawaRaw ? parseSheetDate(dibawaRaw, '') || undefined : undefined;

  const kwRaw = pickField(raw, [
    'noKwitansi',
    'no_kwitansi',
    'nomor kwitansi',
    'no kwitansi',
    'kwitansi',
  ]);
  const rawKwStr = kwRaw ? String(kwRaw).trim() : '';
  const noKwitansi = rawKwStr && rawKwStr !== 'TT-CETAK' ? rawKwStr : undefined;

  const ttRaw = pickField(raw, [
    'noTandaTerima',
    'no_tanda_terima',
    'nomor tanda terima',
    'no tt',
    'tanda terima',
  ]);
  const noTandaTerima = ttRaw ? String(ttRaw).trim() : undefined;

  const statusRaw = pickField(raw, ['status', 'hasil', 'keterangan hasil', 'status tf']);
  const status = parseSheetStatus(statusRaw, Boolean(tanggalDibawa));

  const alasanRaw = pickField(raw, ['alasanPending', 'alasan', 'catatan', 'kendala', 'keterangan']);
  const catatan = alasanRaw ? String(alasanRaw).trim() : undefined;

  const asalRaw = pickField(raw, ['asalLokasi', 'asal', 'lokasi']);
  const asalLokasi = String(asalRaw ?? '').toUpperCase().includes('GW') ? 'GW' : 'Sentul';

  const rowIndexRaw = pickField(raw, ['rowIndex', 'row', '_row', 'baris']);
  const rowIndex = rowIndexRaw ? Number(rowIndexRaw) : idx + 2;

  const noUrutRaw = pickField(raw, ['no', 'no.', 'noUrut', 'nomor urut'], ['faktur', 'kwitansi', 'invoice', 'tanda']);
  const parsedNoUrut = noUrutRaw !== undefined ? parseInt(String(noUrutRaw).replace(/[^\d]/g, ''), 10) : NaN;
  const noUrut = !isNaN(parsedNoUrut) && parsedNoUrut > 0 ? parsedNoUrut : Math.max(1, rowIndex - 1);

  return {
    id: `${sanitizeInvoiceId(noFaktur)}_${sheetName}_${rowIndex}`,
    noUrut,
    rowIndex,
    sheetName,
    noFaktur,
    tglFaktur,
    namaPelanggan,
    nominal,
    asalLokasi,
    // Jangan tandai verifikasi pajak / dokumen fisik lengkap secara palsu saat baru diimpor
    verifikasiPajak: Boolean(raw.verifikasiPajak === true || raw.verifikasiPajak === 'TRUE'),
    cekDokumen: {
      siAsli: Boolean(raw.siAsli === true),
      siCopy: Boolean(raw.siCopy === true),
      doAsli: Boolean(raw.doAsli === true),
      doCopy: Boolean(raw.doCopy === true),
      po: Boolean(raw.po === true),
      btb: Boolean(raw.btb === true),
    },
    kolektor,
    tipeKegiatan,
    tanggalDibawa,
    status,
    noKwitansi,
    noTandaTerima,
    alasanPending: status === 'Pending' ? catatan : undefined,
    catatan: !parsedTgl && tglRaw ? `[Periksa Tgl: ${String(tglRaw)}] ${catatan || ''}`.trim() : catatan,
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

  const hariRaw = pickField(raw, ['hariTF', 'hari', 'jadwal', 'hari tf']) ?? 'Senin - Jumat';
  const hariList = parseHariTF(hariRaw);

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

// ==================== API AUTH & SERVER PROXY CALLS ====================

function getAuthHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
  };
}

export async function fetchServerAuthStatus(): Promise<ServerAuthStatus> {
  try {
    const res = await fetch('/api/auth/status', {
      method: 'GET',
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      return {
        ok: false,
        authenticated: false,
        requiresBootstrap: false,
        hasServerSheetsConfig: false,
        maskedUrl: '',
      };
    }
    return await res.json();
  } catch {
    return {
      ok: false,
      authenticated: false,
      requiresBootstrap: false,
      hasServerSheetsConfig: false,
      maskedUrl: '',
    };
  }
}

function safeParseJsonResponse(rawText: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function saveServerSheetsConfig(params: {
  webAppUrl?: string;
  secretKey?: string;
  disconnect?: boolean;
}): Promise<{ ok: boolean; message: string; maskedUrl?: string }> {
  try {
    const res = await fetch('/api/sheets-config', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(params),
    });
    const rawText = await res.text();
    const json = safeParseJsonResponse(rawText);
    if (!json) {
      return {
        ok: false,
        message: `Server mengembalikan respons non-JSON (HTTP ${res.status}). Periksa koneksi atau coba beberapa saat lagi.`,
      };
    }
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        message: String(json.error || 'Gagal menyimpan konfigurasi di server.'),
      };
    }
    return {
      ok: true,
      message: String(json.message || 'Konfigurasi Google Sheets disimpan di server.'),
      maskedUrl: typeof json.maskedUrl === 'string' ? json.maskedUrl : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal menghubungi server.',
    };
  }
}

/**
 * Pemanggilan Tunggal ke `/api/sheets-proxy` (TANPA retry otomatis yang bisa menggandakan baris POST)
 */
async function callServerSheetsProxy(payload: {
  action: string;
  sheetName?: string;
  rows?: unknown[];
  updates?: SheetWriteBackUpdate[];
  kwitansiCount?: number;
  ttCount?: number;
  overrideUrl?: string;
  overrideKey?: string;
}): Promise<{
  ok: boolean;
  errorType: DiagnosisErrorType;
  httpStatus?: number;
  error?: string;
  data?: Record<string, unknown>;
}> {
  try {
    const res = await fetch('/api/sheets-proxy', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    });

    const rawText = await res.text();
    const json = safeParseJsonResponse(rawText);
    if (!json) {
      return {
        ok: false,
        errorType: 'HTML_ERROR_RESPONSE',
        httpStatus: res.status,
        error: `Server proxy mengembalikan respons non-JSON (HTTP ${res.status}). Silakan coba lagi sebentar lagi.`,
      };
    }

    if (res.status === 401 || json.errorType === 'UNAUTHORIZED_SESSION') {
      return {
        ok: false,
        errorType: 'UNAUTHORIZED_SESSION',
        httpStatus: 401,
        error: String(json.error || 'Silakan login sebagai Admin terlebih dahulu.'),
      };
    }

    if (!res.ok || !json.ok) {
      const errStr = String(json.error || 'Terjadi kesalahan pada Google Apps Script.');
      let errType: DiagnosisErrorType =
        (typeof json.errorType === 'string'
          ? (json.errorType as DiagnosisErrorType)
          : undefined) || 'HTML_ERROR_RESPONSE';
      if (/unauthorized|key|secret|token/i.test(errStr)) {
        errType = 'SECRET_KEY_MISMATCH';
      } else if (/null|getActiveSpreadsheet|belum terikat/i.test(errStr)) {
        errType = 'STANDALONE_NULL_SHEET';
      }
      return {
        ok: false,
        errorType: errType,
        httpStatus:
          typeof json.httpStatus === 'number' ? json.httpStatus : res.status,
        error: errStr,
        data:
          json.data && typeof json.data === 'object'
            ? (json.data as Record<string, unknown>)
            : undefined,
      };
    }

    return {
      ok: true,
      errorType: 'NONE',
      data:
        json.data && typeof json.data === 'object'
          ? (json.data as Record<string, unknown>)
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      errorType: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function filterMonthlyInvoiceTabs(rawTabs: string[]): string[] {
  const cleaned = rawTabs.map((t) => String(t).trim()).filter(Boolean);
  const filtered = cleaned.filter(
    (name) =>
      !/jadwal\s*tukar\s*faktur|rekomendasi|otomasi|^master$|master\s*pelanggan/i.test(
        name
      )
  );
  return filtered.length > 0 ? filtered : cleaned;
}

export async function pingSheetsBridge(override?: {
  webAppUrl?: string;
  secretKey?: string;
}): Promise<SheetsDiagnosisResult> {
  const res = await callServerSheetsProxy({
    action: 'listSheets',
    overrideUrl: override?.webAppUrl,
    overrideKey: override?.secretKey,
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
  const rawSheets: string[] = Array.isArray(json.sheets)
    ? json.sheets.map(String)
    : Array.isArray(json.data)
    ? json.data.map(String)
    : [];
  const sheets = filterMonthlyInvoiceTabs(rawSheets);

  const counters =
    json.counters && typeof json.counters === 'object'
      ? (json.counters as { counterKwitansi?: number; counterTT?: number })
      : undefined;

  return {
    ok: true,
    errorType: 'NONE',
    message: `Terhubung ke Google Sheets! Ditemukan ${sheets.length} tab faktur bulanan.`,
    sheets,
    counters,
  };
}

const DEFAULT_SPREADSHEET_ID = '12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw';

function parseBrowserCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (csvText[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function fetchDirectCsvFromGoogleBrowser(
  sheetName: string
): Promise<Record<string, unknown>[]> {
  const csvUrl = `https://docs.google.com/spreadsheets/d/${DEFAULT_SPREADSHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(
    sheetName
  )}`;
  const resp = await fetch(csvUrl);
  if (!resp.ok) {
    throw new Error(`Gagal membuka Google Sheets tab ${sheetName}`);
  }
  const csvText = await resp.text();
  const allRows = parseBrowserCsvRows(csvText);
  if (allRows.length < 2) return [];

  let headerIdx = 0;
  for (let r = 0; r < Math.min(5, allRows.length); r++) {
    const joined = allRows[r].join(' ').toLowerCase();
    if (joined.includes('faktur')) {
      headerIdx = r;
      break;
    }
  }

  const headers = allRows[headerIdx].map((h) => String(h || '').trim());
  const result: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < allRows.length; r++) {
    const row = allRows[r];
    const obj: Record<string, unknown> = { rowIndex: r + 1 };
    let hasContent = false;
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c] || `col_${c}`;
      const val = String(row[c] || '').trim();
      obj[key] = val;
      if (val) hasContent = true;
    }
    if (hasContent) result.push(obj);
  }
  return result;
}

export async function fetchSheetTabList(): Promise<string[]> {
  const res = await callServerSheetsProxy({ action: 'listSheets' });
  if (!res.ok) {
    return ['DES 2026', 'NOV 26', 'OKT 26', 'SEP 26', 'AGU 26', 'JULI 26'];
  }
  const json = res.data || {};
  const list = Array.isArray(json.sheets)
    ? json.sheets
    : Array.isArray(json.data)
    ? json.data
    : [];
  const filtered = filterMonthlyInvoiceTabs(list.map(String));
  return filtered.length > 0
    ? filtered
    : ['DES 2026', 'NOV 26', 'OKT 26', 'SEP 26', 'AGU 26', 'JULI 26'];
}

export async function fetchSheetInvoices(sheetName: string): Promise<InvoiceRecord[]> {
  const res = await callServerSheetsProxy({
    action: 'getData',
    sheetName,
  });

  let rawRows: Record<string, unknown>[] = [];
  if (res.ok && res.data) {
    const json = res.data;
    rawRows = Array.isArray(json.rows)
      ? (json.rows as Record<string, unknown>[])
      : Array.isArray(json.data)
      ? (json.data as Record<string, unknown>[])
      : [];
  } else {
    // Fallback langsung dari browser ke Google Sheets CSV publik jika proxy belum terkonfigurasi
    rawRows = await fetchDirectCsvFromGoogleBrowser(sheetName);
  }

  const records: InvoiceRecord[] = [];
  rawRows.forEach((r, idx) => {
    const parsed = normalizeSheetRowToInvoice(r, idx, sheetName);
    if (parsed) records.push(parsed);
  });
  return records;
}

export async function fetchSheetMasterCustomers(): Promise<CustomerMaster[]> {
  const res = await callServerSheetsProxy({ action: 'getMaster' });
  if (!res.ok) {
    return [];
  }

  const json = res.data || {};
  const rawRows: Record<string, unknown>[] = Array.isArray(json.master)
    ? (json.master as Record<string, unknown>[])
    : Array.isArray(json.customers)
    ? (json.customers as Record<string, unknown>[])
    : Array.isArray(json.rows)
    ? (json.rows as Record<string, unknown>[])
    : [];

  const list: CustomerMaster[] = [];
  rawRows.forEach((r, idx) => {
    const parsed = normalizeSheetRowToCustomer(r, idx);
    if (parsed) list.push(parsed);
  });
  return list;
}

/**
 * Meminta nomor urut Kwitansi & Tanda Terima secara atomik dari LockService di Google Apps Script
 */
export async function issueNumbersFromSheets(
  kwitansiCount: number,
  ttCount: number
): Promise<{
  ok: boolean;
  issuedKwSequences?: number[];
  issuedTTSequences?: number[];
  counterKwitansi?: number;
  counterTT?: number;
}> {
  const res = await callServerSheetsProxy({
    action: 'issueNumbers',
    kwitansiCount,
    ttCount,
  });

  if (!res.ok || !res.data || res.data.localOnly) {
    return { ok: false };
  }

  const d = res.data;
  return {
    ok: true,
    issuedKwSequences: Array.isArray(d.issuedKwSequences)
      ? d.issuedKwSequences.map(Number)
      : undefined,
    issuedTTSequences: Array.isArray(d.issuedTTSequences)
      ? d.issuedTTSequences.map(Number)
      : undefined,
    counterKwitansi:
      typeof d.counterKwitansi === 'number' ? d.counterKwitansi : undefined,
    counterTT: typeof d.counterTT === 'number' ? d.counterTT : undefined,
  };
}

/**
 * Menulis balik perubahan ke Google Sheets.
 * Jika server sedang dalam mode Baca Langsung Google Sheets (tanpa Web App /exec),
 * kembalikan `ok: true, localOnly: true` agar proses cetak Epson LX-300+II TIDAK PERNAH terblokir atau gagal!
 */
export async function writeBackToSheets(
  defaultSheetName: string,
  updates: SheetWriteBackUpdate[]
): Promise<{ ok: boolean; localOnly?: boolean; message: string }> {
  if (updates.length === 0) {
    return { ok: true, message: 'Tidak ada perubahan untuk ditulis.' };
  }

  const bySheet = new Map<string, SheetWriteBackUpdate[]>();
  updates.forEach((u) => {
    const targetTab = (u.sheetName || defaultSheetName).trim();
    const list = bySheet.get(targetTab) || [];
    const normalizedUpdate: SheetWriteBackUpdate = {
      ...u,
      hasil: u.hasil ?? u.status,
      status: u.status ?? u.hasil,
    };
    list.push(normalizedUpdate);
    bySheet.set(targetTab, list);
  });

  const succeededTabs: string[] = [];
  for (const [tabName, tabUpdates] of bySheet.entries()) {
    const res = await callServerSheetsProxy({
      action: 'writeBack',
      sheetName: tabName,
      updates: tabUpdates,
    });
    if (!res.ok) {
      const errMsg = String(res.error || '');
      // Jika error karena belum ada URL Apps Script /exec (mode baca langsung spreadsheet), jangan anggap gagal cetak!
      if (
        /belum dikonfigurasi|sesi admin|unable to open the file|unauthorized/i.test(
          errMsg
        )
      ) {
        return {
          ok: true,
          localOnly: true,
          message: `Nomor Kwitansi & Tanda Terima berhasil dikunci (${updates.length} faktur) & siap dicetak.`,
        };
      }
      const prefixMsg =
        succeededTabs.length > 0
          ? `Tab ${succeededTabs.join(', ')} tersimpan, namun `
          : '';
      return {
        ok: false,
        message: `${prefixMsg}${res.error || `gagal melakukan writeBack ke tab "${tabName}"`}.`,
      };
    }
    if (res.data?.localOnly) {
      return {
        ok: true,
        localOnly: true,
        message: `Nomor Kwitansi & Tanda Terima berhasil dikunci (${updates.length} faktur) & siap dicetak.`,
      };
    }
    succeededTabs.push(tabName);
  }

  return {
    ok: true,
    message: `Berhasil menulis balik ${updates.length} baris ke Google Sheets.`,
  };
}

export async function appendRowsToSheets(
  sheetName: string,
  newInvoices: InvoiceRecord[]
): Promise<{ ok: boolean; localOnly?: boolean; message: string }> {
  const rows = newInvoices.map((inv) => ({
    tglFaktur: inv.tglFaktur,
    noFaktur: inv.noFaktur,
    namaPelanggan: inv.namaPelanggan,
    nominal: inv.nominal,
    asalLokasi: inv.asalLokasi,
    lokasiFaktur: inv.asalLokasi,
    kolektor: inv.kolektor,
    tipeKegiatan: inv.tipeKegiatan,
    tanggalDibawa: inv.tanggalDibawa || '',
    noKwitansi: inv.noKwitansi || '',
    noTandaTerima: inv.noTandaTerima || '',
    status: inv.status,
    hasil: inv.status,
    catatan: inv.alasanPending || inv.catatan || '',
  }));

  const res = await callServerSheetsProxy({
    action: 'appendRows',
    sheetName,
    rows,
  });

  if (!res.ok || res.data?.localOnly) {
    return {
      ok: true,
      localOnly: true,
      message: `${rows.length} faktur baru disimpan di aplikasi.`,
    };
  }

  return {
    ok: true,
    message: `Berhasil menambahkan ${rows.length} faktur baru ke tab "${sheetName}" di Google Sheets.`,
  };
}
