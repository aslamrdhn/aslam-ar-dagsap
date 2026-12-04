import { CustomerMaster, InvoiceRecord, StatusFaktur, TipeKegiatan } from '../types';
import { getInfoHariIni, parseTopHari } from '../utils/terbilang';

const LS_WEBAPP_URL_KEY = 'dee_ar_sheets_webapp_url';
const LS_SECRET_KEY = 'dee_ar_sheets_secret_key';

export const DEFAULT_USER_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbxAow2k7kz1xj-JCgKebQ-NFujzAX9xuE6UtsRHIvPZAV1UBg56MliKTW_z560siGMsWQ/exec';

export interface SheetsConnectionConfig {
  webAppUrl: string;
  secretKey: string;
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
  return {
    webAppUrl:
      storedUrl !== null ? storedUrl.trim() : DEFAULT_USER_WEBAPP_URL,
    secretKey: (localStorage.getItem(LS_SECRET_KEY) || '').trim(),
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
  return (noFaktur || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `INV-${Date.now()}`;
}

/**
 * Fallback clipboard universal yang bekerja di dalam iframe (navigator.clipboard + execCommand('copy'))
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
 * Parser Angka Universal dari Google Sheets / Excel:
 * Mendukung "Rp9.636.454", "Rp 618,368.03", "857.100", "1,375,400", maupun number murni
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

async function parseAppsScriptResponse(res: Response) {
  const text = await res.text();
  if (
    text.includes('accounts.google.com') ||
    text.includes('ServiceLogin') ||
    text.trim().startsWith('<!doctype html>') ||
    text.trim().startsWith('<html')
  ) {
    throw new Error(
      'Akses Web App meminta Login Google. Pastikan saat Deploy di Apps Script bagian "Who has access" dipilih "Anyone" (Siapa saja).'
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Respons bukan JSON valid: ${text.slice(0, 120)}`);
  }
}

export async function pingSheetsBridge(
  customConfig?: SheetsConnectionConfig
): Promise<{ ok: boolean; message: string; sheets?: string[] }> {
  const { webAppUrl, secretKey } = customConfig || getSheetsConfig();
  if (!webAppUrl || !webAppUrl.startsWith('https://')) {
    return {
      ok: false,
      message: 'Web App URL belum valid (harus diawali https://script.google.com/.../exec)',
    };
  }

  try {
    const sep = webAppUrl.includes('?') ? '&' : '?';
    const url = `${webAppUrl}${sep}action=listSheets&key=${encodeURIComponent(secretKey)}`;
    const res = await fetch(url, { method: 'GET', redirect: 'follow' });
    if (!res.ok) {
      return { ok: false, message: `HTTP Error ${res.status}: ${res.statusText}` };
    }
    const json = await parseAppsScriptResponse(res);
    if (json && json.error) {
      return { ok: false, message: `Apps Script Error: ${json.error}` };
    }
    const sheets: string[] = Array.isArray(json.sheets)
      ? json.sheets
      : Array.isArray(json.data)
      ? json.data
      : Array.isArray(json)
      ? json
      : [];
    return {
      ok: true,
      message: `Terhubung ke Google Sheets! Ditemukan ${sheets.length || 'beberapa'} tab bulan.`,
      sheets,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function fetchSheetTabList(): Promise<string[]> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) return [];
  const sep = webAppUrl.includes('?') ? '&' : '?';
  const url = `${webAppUrl}${sep}action=listSheets&key=${encodeURIComponent(secretKey)}`;
  const res = await fetch(url, { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} saat mengambil daftar tab Sheets.`);
  const json = await parseAppsScriptResponse(res);
  if (json.error) throw new Error(String(json.error));
  const list = Array.isArray(json.sheets)
    ? json.sheets
    : Array.isArray(json.data)
    ? json.data
    : Array.isArray(json)
    ? json
    : [];
  return list.map(String);
}

export async function fetchSheetInvoices(sheetName: string): Promise<InvoiceRecord[]> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) return [];
  const sep = webAppUrl.includes('?') ? '&' : '?';
  const url = `${webAppUrl}${sep}action=getData&sheet=${encodeURIComponent(
    sheetName
  )}&key=${encodeURIComponent(secretKey)}`;

  const res = await fetch(url, { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} saat membaca tab ${sheetName}.`);
  const json = await parseAppsScriptResponse(res);
  if (json.error) throw new Error(String(json.error));

  const rawRows: Record<string, unknown>[] = Array.isArray(json.rows)
    ? json.rows
    : Array.isArray(json.data)
    ? json.data
    : Array.isArray(json)
    ? json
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
  const sep = webAppUrl.includes('?') ? '&' : '?';
  const url = `${webAppUrl}${sep}action=getMaster&key=${encodeURIComponent(secretKey)}`;

  const res = await fetch(url, { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} saat membaca Master Pelanggan.`);
  const json = await parseAppsScriptResponse(res);
  if (json.error) throw new Error(String(json.error));

  const rawRows: Record<string, unknown>[] = Array.isArray(json.master)
    ? json.master
    : Array.isArray(json.rows)
    ? json.rows
    : Array.isArray(json.data)
    ? json.data
    : Array.isArray(json)
    ? json
    : [];

  const list: CustomerMaster[] = [];
  rawRows.forEach((r, idx) => {
    const parsed = normalizeSheetRowToCustomer(r, idx);
    if (parsed) list.push(parsed);
  });
  return list;
}

/**
 * POST action=writeBack (ANTI-CORS PREFLIGHT: Content-Type: text/plain;charset=utf-8)
 */
export async function writeBackToSheets(
  sheetName: string,
  updates: SheetWriteBackUpdate[]
): Promise<{ ok: boolean; message: string }> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) {
    return { ok: false, message: 'Mode Demo Lokal (Disimpan di browser)' };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({
        key: secretKey,
        action: 'writeBack',
        sheetName,
        updates,
      }),
    });

    if (!res.ok) {
      return { ok: false, message: `WriteBack gagal (HTTP ${res.status})` };
    }
    const json = await parseAppsScriptResponse(res).catch(() => ({ ok: true }));
    if (json && json.error) {
      return { ok: false, message: `WriteBack Error: ${json.error}` };
    }
    return {
      ok: true,
      message: `Berhasil menulis balik ${updates.length} baris ke tab "${sheetName}" di Google Sheets.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Gagal writeBack ke Google Sheets: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

/**
 * POST action=appendRows (ANTI-CORS PREFLIGHT: Content-Type: text/plain;charset=utf-8)
 */
export async function appendRowsToSheets(
  sheetName: string,
  newInvoices: InvoiceRecord[]
): Promise<{ ok: boolean; message: string }> {
  const { webAppUrl, secretKey } = getSheetsConfig();
  if (!webAppUrl) {
    return { ok: false, message: 'Mode Demo Lokal (Disimpan di browser)' };
  }

  try {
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

    const res = await fetch(webAppUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({
        key: secretKey,
        action: 'appendRows',
        sheetName,
        rows,
      }),
    });

    if (!res.ok) {
      return { ok: false, message: `AppendRows gagal (HTTP ${res.status})` };
    }
    const json = await parseAppsScriptResponse(res).catch(() => ({ ok: true }));
    if (json && json.error) {
      return { ok: false, message: `AppendRows Error: ${json.error}` };
    }
    return {
      ok: true,
      message: `Berhasil menambahkan ${rows.length} faktur baru ke tab "${sheetName}" di Google Sheets.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Gagal appendRows ke Google Sheets: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}
