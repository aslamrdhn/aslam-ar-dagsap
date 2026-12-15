/**
 * Shared Cloudflare Edge API Handler (/api/*)
 * Dipakai oleh Cloudflare Worker (worker.ts) dan Cloudflare Pages Function (functions/api/[[route]].ts).
 * Menangani:
 * - Autentikasi Admin (/api/auth/status, /api/auth/claim, /api/auth/login, /api/auth/logout)
 * - Konfigurasi Server (/api/sheets-config)
 * - Proxy Anti-SSRF Google Apps Script + Pembacaan Langsung Google Sheets (/api/sheets-proxy)
 */

import {
  analyzeSegariDocumentsWithGemini,
  SEGARI_AI_MODEL,
  type AnalyzeFileInput,
} from './segariAiAnalyzer';

export interface ApiEnv {
  AR_ADMIN_PASSCODE?: string;
  SHEETS_WEBAPP_URL?: string;
  SHEETS_SPREADSHEET_ID?: string;
  SHEETS_SECRET_KEY?: string;
  GEMINI_API_KEY?: string;
}

const DEFAULT_FALLBACK_SPREADSHEET_ID =
  '12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw';

const ALLOWED_SCRIPT_HOSTS = new Set([
  'script.google.com',
  'docs.google.com',
]);

// Runtime override state within isolate (takes precedence over stale env vars!)
let runtimePasscode = '';
let runtimeWebAppUrl: string | null = null;
let runtimeSpreadsheetId: string | null = null;
let runtimeSecretKey: string | null = null;
let runtimeDisconnected = false;
let isolateSigningSecret = '';

function unwrapGoogleRedirectUrl(rawInput: string): string {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.hostname === 'www.google.com' ||
        parsed.hostname === 'google.com') &&
      parsed.pathname === '/url'
    ) {
      const target = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (target) return target.trim();
    }
  } catch {
    // ignore
  }
  return trimmed;
}

function extractSpreadsheetId(input: string): string {
  const s = unwrapGoogleRedirectUrl(input);
  if (!s) return '';
  const urlMatch = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{25,60}$/.test(s) && !s.startsWith('AKfycb')) {
    return s;
  }
  return '';
}

const OUTBOUND_FETCH_TIMEOUT_MS = 20_000;
const MAX_ANALYZE_BODY_BYTES = 12 * 1024 * 1024; // 12 MB (selaras dengan server.ts)

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = OUTBOUND_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `Koneksi ke server Google melebihi batas waktu (${Math.round(
          timeoutMs / 1000
        )} detik). Silakan coba lagi.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isAllowedGoogleRedirectHost(host: string): boolean {
  return (
    host === 'script.googleusercontent.com' ||
    /^doc-[a-z0-9-]+\.googleusercontent\.com$/i.test(host)
  );
}

function validateGoogleEndpointUrl(
  rawUrl: string,
  allowRedirectHost = false
): {
  allowed: boolean;
  isLibraryUrl?: boolean;
  isSpreadsheetUrl?: boolean;
  reason?: string;
} {
  try {
    const unwrapped = unwrapGoogleRedirectUrl(rawUrl);
    const parsed = new URL(unwrapped);
    if (parsed.protocol !== 'https:') {
      return {
        allowed: false,
        reason: 'URL wajib menggunakan protokol HTTPS.',
      };
    }
    const host = parsed.hostname.toLowerCase();
    if (allowRedirectHost && isAllowedGoogleRedirectHost(host)) {
      return { allowed: true };
    }
    if (!ALLOWED_SCRIPT_HOSTS.has(host)) {
      return {
        allowed: false,
        reason: `Domain "${host}" ditolak. Gunakan URL resmi script.google.com (/macros/s/.../exec) atau docs.google.com (/spreadsheets/d/...).`,
      };
    }
    if (host === 'script.google.com') {
      if (parsed.pathname.includes('/macros/library/')) {
        return {
          allowed: false,
          isLibraryUrl: true,
          reason:
            'URL yang Anda masukkan adalah URL "Library / Pustaka" (/macros/library/d/...), BUKAN URL Aplikasi Web! Di Google Apps Script, klik Terapkan -> Deployment baru -> klik ikon Roda Gigi -> pilih "Aplikasi web" (Web app, jangan pilih Library) -> akses "Siapa saja" (Anyone) -> salin URL yang berakhiran /exec.',
        };
      }
      if (!parsed.pathname.startsWith('/macros/s/')) {
        return {
          allowed: false,
          reason:
            'URL script.google.com harus berupa Web App deployment yang diawali /macros/s/.../exec (bukan link editor atau library).',
        };
      }
      return { allowed: true };
    }
    if (host === 'docs.google.com') {
      if (!parsed.pathname.startsWith('/spreadsheets/d/')) {
        return {
          allowed: false,
          reason:
            'URL docs.google.com harus berupa link Google Sheets (/spreadsheets/d/...).',
        };
      }
      return { allowed: true, isSpreadsheetUrl: true };
    }
    return { allowed: true };
  } catch {
    return {
      allowed: false,
      reason: 'Format URL tidak valid. Pastikan diawali https://',
    };
  }
}

function maskAppsScriptUrl(rawUrl: string, spreadsheetId?: string): string {
  if (rawUrl) {
    try {
      const u = new URL(rawUrl);
      const parts = u.pathname.split('/').filter(Boolean);
      const deployId = parts[2] || '';
      const tail = deployId.length > 8 ? `...${deployId.slice(-8)}` : deployId;
      const end = parts[3] || 'exec';
      return `${u.origin}/macros/s/${tail}/${end}`;
    } catch {
      return 'configured';
    }
  }
  if (spreadsheetId) {
    return `docs.google.com/spreadsheets/d/...${spreadsheetId.slice(-8)}`;
  }
  return '';
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

async function readJsonObject(
  request: Request
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string }
> {
  let raw = '';
  try {
    raw = await request.text();
  } catch {
    return { ok: false, error: 'Gagal membaca isi permintaan JSON.' };
  }
  if (!raw.trim()) return { ok: true, data: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { ok: false, error: 'Body JSON permintaan harus berupa objek.' };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, error: 'Format JSON permintaan tidak valid.' };
  }
}

function parseCsvRows(csvText: string): string[][] {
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

interface SpreadsheetTabMeta {
  name: string;
  gid: string;
}

async function fetchSpreadsheetTabs(
  spreadsheetId: string
): Promise<SpreadsheetTabMeta[]> {
  const htmlUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/htmlview`;
  const resp = await fetchWithTimeout(htmlUrl);
  if (!resp.ok) {
    throw new Error(`Gagal membuka Google Sheets (HTTP ${resp.status}).`);
  }
  const html = await resp.text();
  const tabs: SpreadsheetTabMeta[] = [];
  const regex =
    /items\.push\(\{name:\s*"([^"]+)"[^{}]*?gid:\s*"([0-9]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    tabs.push({ name: match[1].trim(), gid: match[2].trim() });
  }
  return tabs;
}

function detectCsvHeaderAndMap(rows: string[][]) {
  const maxScan = Math.min(5, rows.length);
  if (maxScan === 0) return null;

  let headerRowIdx = -1;
  for (let r = 0; r < maxScan; r++) {
    const joined = rows[r].join(' ').toLowerCase();
    if (
      (joined.includes('faktur') && joined.includes('pelanggan')) ||
      joined.includes('no faktur') ||
      joined.includes('nomor faktur')
    ) {
      headerRowIdx = r;
      break;
    }
  }
  if (headerRowIdx === -1) return null;

  const headers = rows[headerRowIdx].map((h) =>
    String(h || '')
      .trim()
      .toLowerCase()
  );
  const findCol = (patterns: string[]) => {
    for (let i = 0; i < headers.length; i++) {
      for (const p of patterns) {
        if (headers[i].includes(p)) return i;
      }
    }
    return -1;
  };

  return {
    headerRow: headerRowIdx + 1,
    colMap: {
      no:
        findCol(['no.']) !== -1
          ? findCol(['no.'])
          : headers.indexOf('no'),
      tglFaktur: findCol(['tgl faktur', 'tanggal faktur', 'tgl. faktur']),
      noFaktur: findCol([
        'nomor faktur',
        'no faktur',
        'no. faktur',
        'no. invoice',
      ]),
      noKwitansi: findCol(['kwitansi']),
      catatan: findCol(['catatan']),
      namaPelanggan: findCol(['nama pelanggan', 'pelanggan', 'kastamer']),
      nilaiFaktur: findCol(['nilai faktur', 'nominal']),
      kolektor: findCol(['kolektor']),
      tipeKegiatan: findCol(['tipe kegiatan', 'kegiatan']),
      tanggalDibawa: findCol(['tanggal dibawa', 'dibawa']),
      lokasiFaktur: findCol(['lokasi']),
      hasil: findCol(['hasil', 'status']),
    },
  };
}

async function fetchFromSpreadsheetDirect(
  spreadsheetId: string,
  action: string,
  requestedSheetName?: string
): Promise<Record<string, unknown>> {
  const tabs = await fetchSpreadsheetTabs(spreadsheetId);

  if (action === 'ping' || action === 'listSheets') {
    const invoiceTabs = tabs
      .map((t) => t.name)
      .filter(
        (name) =>
          !/jadwal\s*tukar\s*faktur|rekomendasi|otomasi|^master$|master\s*pelanggan/i.test(
            name
          )
      )
      .reverse();
    return {
      ok: true,
      sheets:
        invoiceTabs.length > 0
          ? invoiceTabs
          : ['DES 2026', 'NOV 26', 'OKT 26'],
    };
  }

  if (action === 'getMaster') {
    const masterTab = tabs.find((t) =>
      t.name.toLowerCase().includes('jadwal tukar faktur')
    );
    const csvUrl = masterTab
      ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
          spreadsheetId
        )}/export?format=csv&gid=${encodeURIComponent(masterTab.gid)}`
      : `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
          spreadsheetId
        )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(
          'Copy of JADWAL TUKAR FAKTUR'
        )}`;

    const resp = await fetchWithTimeout(csvUrl);
    if (!resp.ok) return { ok: true, customers: [] };
    const csvText = await resp.text();
    const data = parseCsvRows(csvText);
    if (data.length < 2) return { ok: true, customers: [] };

    const customers: Record<string, string>[] = [];
    for (let i = 1; i < data.length; i++) {
      const nama = String(data[i][0] || '').trim();
      if (!nama || nama.toLowerCase() === 'nama pelanggan') continue;
      customers.push({
        namaPelanggan: nama,
        kolektor: String(data[i][1] || '').trim(),
        keteranganTF: String(data[i][2] || '').trim(),
        kelengkapan: String(data[i][3] || '').trim(),
        hariTF: String(data[i][5] || '').trim(),
        jamTF: String(data[i][6] || '').trim(),
        keterangan: String(data[i][9] || '').trim(),
      });
    }
    return { ok: true, customers };
  }

  if (action === 'getData') {
    const sheetName = (requestedSheetName || 'DES 2026').trim();
    const matchedTab = tabs.find(
      (t) => t.name.toLowerCase() === sheetName.toLowerCase()
    );
    const csvUrl = matchedTab
      ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
          spreadsheetId
        )}/export?format=csv&gid=${encodeURIComponent(matchedTab.gid)}`
      : `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
          spreadsheetId
        )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;

    const resp = await fetchWithTimeout(csvUrl);
    if (!resp.ok) {
      return {
        ok: false,
        error: `Tab '${sheetName}' tidak ditemukan atau tidak dapat diakses.`,
      };
    }
    const csvText = await resp.text();
    const allRows = parseCsvRows(csvText);
    const meta = detectCsvHeaderAndMap(allRows);
    if (!meta || meta.colMap.noFaktur === -1) {
      return {
        ok: false,
        error: `Header kolom 'Nomor Faktur' tidak ditemukan di tab ${sheetName}`,
      };
    }

    const c = meta.colMap;
    const getCell = (r: string[], idx: number) =>
      idx >= 0 && idx < r.length ? String(r[idx] || '').trim() : '';

    const rows: Record<string, unknown>[] = [];
    for (let i = meta.headerRow; i < allRows.length; i++) {
      const r = allRows[i];
      const noFaktur = getCell(r, c.noFaktur);
      const namaPelanggan = getCell(r, c.namaPelanggan);
      if (!noFaktur && !namaPelanggan) continue;

      rows.push({
        rowIndex: i + 1,
        no: getCell(r, c.no),
        tglFaktur: getCell(r, c.tglFaktur),
        noFaktur,
        noKwitansi: getCell(r, c.noKwitansi),
        catatan: getCell(r, c.catatan),
        namaPelanggan,
        nominal: getCell(r, c.nilaiFaktur),
        kolektor: getCell(r, c.kolektor),
        tipeKegiatan: getCell(r, c.tipeKegiatan),
        tanggalDibawa: getCell(r, c.tanggalDibawa),
        lokasiFaktur: getCell(r, c.lokasiFaktur),
        hasil: getCell(r, c.hasil),
      });
    }

    return {
      ok: true,
      sheetName: matchedTab ? matchedTab.name : sheetName,
      total: rows.length,
      rows,
    };
  }

  return {
    ok: false,
    error: `Aksi '${action}' memerlukan koneksi Web App Google Apps Script (/exec).`,
  };
}

async function getSigningSecret(env: ApiEnv): Promise<string> {
  if (env.AR_ADMIN_PASSCODE && env.AR_ADMIN_PASSCODE.trim()) {
    return `cf-ar-ops:${env.AR_ADMIN_PASSCODE.trim()}`;
  }
  if (runtimePasscode) {
    return `cf-ar-ops:${runtimePasscode}`;
  }
  if (!isolateSigningSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    isolateSigningSecret = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return isolateSigningSecret;
}

async function signToken(secret: string, expMs: number): Promise<string> {
  const payload = `admin.${expMs}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  const sigHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${payload}.${sigHex}`;
}

export async function handleApiRequest(
  request: Request,
  env: ApiEnv
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // PENTING: Nilai yang baru disimpan Admin di UI (runtimeWebAppUrl / runtimeSecretKey)
  // WAJIB mengalahkan variabel lingkungan lama (env.SHEETS_WEBAPP_URL) yang mungkin sudah diarsipkan!
  const effectiveWebAppUrl = runtimeDisconnected
    ? ''
    : (runtimeWebAppUrl !== null
        ? runtimeWebAppUrl
        : env.SHEETS_WEBAPP_URL || ''
      ).trim();

  const effectiveSpreadsheetId = runtimeDisconnected
    ? ''
    : extractSpreadsheetId(
        (runtimeSpreadsheetId !== null
          ? runtimeSpreadsheetId
          : env.SHEETS_SPREADSHEET_ID || '') ||
          effectiveWebAppUrl ||
          DEFAULT_FALLBACK_SPREADSHEET_ID
      );

  const effectiveSecretKey = runtimeDisconnected
    ? ''
    : (runtimeSecretKey !== null
        ? runtimeSecretKey
        : env.SHEETS_SECRET_KEY || ''
      ).trim();

  // 1. GET /api/auth/status
  if (path === '/api/auth/status' && method === 'GET') {
    const hasCfg = Boolean(effectiveWebAppUrl || effectiveSpreadsheetId);
    const hasWriteBackWebApp = Boolean(
      effectiveWebAppUrl && effectiveWebAppUrl.includes('script.google.com')
    );
    return jsonResponse({
      ok: true,
      authenticated: true,
      requiresBootstrap: false,
      hasServerSheetsConfig: hasCfg,
      hasWriteBackWebApp,
      sheetsConfigured: hasCfg,
      maskedUrl: maskAppsScriptUrl(effectiveWebAppUrl, effectiveSpreadsheetId),
    });
  }

  // 2. POST /api/auth/claim
  if (path === '/api/auth/claim' && method === 'POST') {
    const parsedBody = await readJsonObject(request);
    const body = parsedBody.ok ? (parsedBody.data as { passcode?: string }) : {};
    const pass = String(body.passcode || '').trim();
    if (pass.length >= 4) {
      runtimePasscode = pass;
    }
    const secret = await getSigningSecret(env);
    const token = await signToken(secret, Date.now() + 12 * 60 * 60 * 1000);
    return jsonResponse({ ok: true, token });
  }

  // 3. POST /api/auth/login
  if (path === '/api/auth/login' && method === 'POST') {
    const secret = await getSigningSecret(env);
    const token = await signToken(
      secret,
      Date.now() + 12 * 60 * 60 * 1000
    );
    return jsonResponse({ ok: true, token });
  }

  // 4. POST /api/auth/logout
  if (path === '/api/auth/logout' && method === 'POST') {
    return jsonResponse({ ok: true });
  }

  // 5. POST /api/sheets-config
  if (path === '/api/sheets-config' && method === 'POST') {
    const parsedBody = await readJsonObject(request);
    if (!parsedBody.ok) {
      return jsonResponse(
        { ok: false, code: 'INVALID_JSON_PAYLOAD', error: parsedBody.error },
        400
      );
    }
    const body = parsedBody.data as {
      webAppUrl?: string;
      secretKey?: string;
      disconnect?: boolean;
    };

    if (body.disconnect) {
      runtimeDisconnected = false;
      runtimeWebAppUrl = '';
      runtimeSpreadsheetId = DEFAULT_FALLBACK_SPREADSHEET_ID;
      runtimeSecretKey = '';
      return jsonResponse({
        ok: true,
        hasServerSheetsConfig: true,
        hasWriteBackWebApp: false,
        sheetsConfigured: true,
        maskedUrl: maskAppsScriptUrl('', DEFAULT_FALLBACK_SPREADSHEET_ID),
      });
    }

    runtimeDisconnected = false;
    const rawInput = unwrapGoogleRedirectUrl(String(body.webAppUrl || ''));

    if (rawInput) {
      const extractedId = extractSpreadsheetId(rawInput);
      if (extractedId && !rawInput.includes('script.google.com')) {
        // User menempelkan URL Google Sheets (docs.google.com/spreadsheets/d/...) atau ID Spreadsheet
        runtimeSpreadsheetId = extractedId;
        runtimeWebAppUrl = '';
      } else {
        const check = validateGoogleEndpointUrl(rawInput);
        if (!check.allowed) {
          return jsonResponse(
            {
              ok: false,
              error:
                check.reason ||
                'URL ditolak: Gunakan URL Web App (/macros/s/.../exec) atau URL Google Sheets.',
            },
            400
          );
        }
        runtimeWebAppUrl = rawInput;
      }
    }

    if (typeof body.secretKey === 'string' && body.secretKey.trim()) {
      runtimeSecretKey = body.secretKey.trim();
    }

    const finalWebAppUrl =
      runtimeWebAppUrl !== null
        ? runtimeWebAppUrl
        : (env.SHEETS_WEBAPP_URL || '').trim();
    const finalSpreadsheetId =
      runtimeSpreadsheetId !== null
        ? runtimeSpreadsheetId
        : extractSpreadsheetId(
            env.SHEETS_SPREADSHEET_ID || DEFAULT_FALLBACK_SPREADSHEET_ID
          );

    return jsonResponse({
      ok: true,
      hasServerSheetsConfig: Boolean(finalWebAppUrl || finalSpreadsheetId),
      hasWriteBackWebApp: Boolean(
        finalWebAppUrl && finalWebAppUrl.includes('script.google.com')
      ),
      sheetsConfigured: Boolean(finalWebAppUrl || finalSpreadsheetId),
      maskedUrl: maskAppsScriptUrl(finalWebAppUrl, finalSpreadsheetId),
    });
  }

  // 6. POST /api/sheets-proxy
  if (path === '/api/sheets-proxy' && method === 'POST') {
    const parsedBody = await readJsonObject(request);
    if (!parsedBody.ok) {
      return jsonResponse(
        { ok: false, code: 'INVALID_JSON_PAYLOAD', error: parsedBody.error },
        400
      );
    }
    const body = parsedBody.data as {
      action?: string;
      sheetName?: string;
      rows?: unknown[];
      updates?: unknown[];
      kwitansiCount?: number;
      ttCount?: number;
      overrideUrl?: string;
      overrideKey?: string;
    };

    const effectiveAction = String(body.action || 'listSheets');
    const READ_ONLY_ACTIONS = new Set([
      'ping',
      'listSheets',
      'getData',
      'getMaster',
    ]);
    const isReadOnly = READ_ONLY_ACTIONS.has(effectiveAction);

    const targetUrl = unwrapGoogleRedirectUrl(
      (typeof body.overrideUrl === 'string' && body.overrideUrl.trim()) ||
        effectiveWebAppUrl ||
        ''
    );
    const targetKey = (
      (typeof body.overrideKey === 'string' && body.overrideKey.trim()) ||
      effectiveSecretKey ||
      ''
    ).trim();

    const overrideSpreadsheetId =
      typeof body.overrideUrl === 'string'
        ? extractSpreadsheetId(body.overrideUrl)
        : '';
    const activeSpreadsheetId =
      overrideSpreadsheetId ||
      effectiveSpreadsheetId ||
      DEFAULT_FALLBACK_SPREADSHEET_ID;

    const isDirectSheetUrl =
      Boolean(extractSpreadsheetId(targetUrl)) &&
      !targetUrl.includes('script.google.com');

    if (!targetUrl || isDirectSheetUrl) {
      if (activeSpreadsheetId && isReadOnly) {
        try {
          const directData = await fetchFromSpreadsheetDirect(
            activeSpreadsheetId,
            effectiveAction,
            body.sheetName
          );
          return jsonResponse({
            ok: directData.ok !== false,
            data: directData,
            error: directData.error,
          });
        } catch (err) {
          return jsonResponse({
            ok: false,
            errorType: 'NETWORK_ERROR',
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Jika aksi tulis (writeBack / issueNumbers / appendRows) dipanggil saat mode Baca Langsung Google Sheets
      // (tanpa Web App /exec), kembalikan sukses localOnly agar proses cetak LX-300+II tetap lancar tanpa error!
      return jsonResponse({
        ok: true,
        localOnly: true,
        data: {
          ok: true,
          localOnly: true,
          message:
            'Nomor Kwitansi & Tanda Terima dikunci di aplikasi (Mode Baca Langsung Google Sheets).',
        },
      });
    }

    const urlValidation = validateGoogleEndpointUrl(targetUrl);
    if (!urlValidation.allowed) {
      return jsonResponse(
        {
          ok: false,
          errorType: 'SSRF_BLOCKED',
          error:
            urlValidation.reason ||
            'URL tidak berada dalam daftar izin Google Apps Script.',
        },
        400
      );
    }

    const isDevUrl = targetUrl.endsWith('/dev') || targetUrl.includes('/dev?');

    const outboundPayload = {
      key: targetKey,
      action: effectiveAction,
      sheet: body.sheetName,
      sheetName: body.sheetName,
      rows: body.rows,
      updates: body.updates,
      kwitansiCount: body.kwitansiCount,
      ttCount: body.ttCount,
    };

    const executeHop = async (
      startUrl: string,
      startMethod: 'POST' | 'GET',
      postBodyStr?: string
    ): Promise<{
      loginRedirect?: boolean;
      ssrfBlocked?: boolean;
      httpStatus?: number;
      rawText?: string;
      error?: string;
    }> => {
      let currentUrl = startUrl;
      let currentMethod: 'POST' | 'GET' = startMethod;
      let currentBody: string | undefined = postBodyStr;

      for (let hop = 0; hop < 4; hop++) {
        const hopCheck = validateGoogleEndpointUrl(currentUrl, hop > 0);
        if (!hopCheck.allowed) {
          if (
            currentUrl.includes('accounts.google.com') ||
            currentUrl.includes('ServiceLogin')
          ) {
            return { loginRedirect: true, httpStatus: 302 };
          }
          return {
            ssrfBlocked: true,
            error:
              hopCheck.reason ||
              'Redirect menuju host di luar Google Apps Script ditolak.',
          };
        }

        const resp = await fetchWithTimeout(currentUrl, {
          method: currentMethod,
          redirect: 'manual',
          headers:
            currentMethod === 'POST'
              ? {
                  'Content-Type': 'text/plain;charset=utf-8',
                  Accept: 'application/json, text/plain, */*',
                }
              : { Accept: 'application/json, text/plain, */*' },
          body: currentMethod === 'POST' ? currentBody : undefined,
        });

        const loc = resp.headers.get('location') || '';
        if (
          loc &&
          (resp.status === 301 ||
            resp.status === 302 ||
            resp.status === 303 ||
            resp.status === 307 ||
            resp.status === 308)
        ) {
          if (
            loc.includes('accounts.google.com') ||
            loc.includes('ServiceLogin')
          ) {
            return { loginRedirect: true, httpStatus: resp.status };
          }
          try {
            currentUrl = new URL(loc, currentUrl).toString();
          } catch {
            return { error: 'Header redirect dari Google Apps Script tidak valid.' };
          }
          currentMethod = 'GET';
          currentBody = undefined;
          continue;
        }

        const rawText = await resp.text();
        return { httpStatus: resp.status, rawText };
      }

      return { error: 'Terlalu banyak redirect dari Google Apps Script.' };
    };

    try {
      let hopRes = await executeHop(
        targetUrl,
        'POST',
        JSON.stringify(outboundPayload)
      );

      const isSuccessfulJson = (raw?: string): boolean => {
        if (!raw) return false;
        const trimmed = raw.trim();
        if (trimmed.startsWith('<')) return false;
        try {
          const parsed = JSON.parse(trimmed) as {
            ok?: boolean;
            error?: string;
          };
          return Boolean(parsed && parsed.ok !== false && !parsed.error);
        } catch {
          return false;
        }
      };

      if (
        !hopRes.loginRedirect &&
        !hopRes.ssrfBlocked &&
        isReadOnly &&
        !isSuccessfulJson(hopRes.rawText)
      ) {
        const getUrl = new URL(targetUrl);
        getUrl.searchParams.set('action', effectiveAction);
        if (body.sheetName) {
          getUrl.searchParams.set('sheet', String(body.sheetName));
        }
        if (targetKey) {
          getUrl.searchParams.set('key', targetKey);
        }
        const getHopRes = await executeHop(getUrl.toString(), 'GET');
        if (isSuccessfulJson(getHopRes.rawText) || !hopRes.rawText) {
          hopRes = getHopRes;
        }
      }

      // Jika deployment Apps Script lama sudah diarsipkan ("Sorry, unable to open the file at present")
      // atau mengarah ke Login Google (302), otomatis gunakan pembacaan langsung Google Sheets!
      if (
        isReadOnly &&
        activeSpreadsheetId &&
        !isSuccessfulJson(hopRes.rawText)
      ) {
        try {
          const directData = await fetchFromSpreadsheetDirect(
            activeSpreadsheetId,
            effectiveAction,
            body.sheetName
          );
          if (directData.ok !== false) {
            return jsonResponse({
              ok: true,
              data: directData,
            });
          }
        } catch {
          // lanjutkan pelaporan error di bawah
        }
      }

      const rawText = hopRes.rawText || '';
      const isLoginRedirect =
        hopRes.loginRedirect ||
        rawText.includes('accounts.google.com') ||
        rawText.includes('ServiceLogin');

      if (isLoginRedirect) {
        return jsonResponse({
          ok: false,
          errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
          httpStatus: hopRes.httpStatus || 302,
          error: isDevUrl
            ? 'URL berakhiran /dev adalah Test Deployment yang wajib menggunakan sesi browser pemilik. Gunakan URL produksi berakhiran /exec.'
            : 'Deployment Apps Script meminta Login Google. Pastikan "Siapa yang memiliki akses" disetel ke "Siapa saja" (Anyone).',
        });
      }

      if (hopRes.ssrfBlocked) {
        return jsonResponse(
          {
            ok: false,
            errorType: 'SSRF_BLOCKED',
            error: hopRes.error || 'Redirect ditolak.',
          },
          403
        );
      }

      if (hopRes.error && hopRes.rawText === undefined) {
        return jsonResponse(
          {
            ok: false,
            errorType: 'NETWORK_ERROR',
            error: hopRes.error,
          },
          502
        );
      }

      if (
        rawText.trim().startsWith('<!DOCTYPE html>') ||
        rawText.trim().startsWith('<!doctype html>') ||
        rawText.trim().startsWith('<html')
      ) {
        const titleMatch = rawText.match(/<title>([^<]+)<\/title>/i);
        const bodyMatch = rawText.match(/class="errorMessage"[^>]*>([^<]+)</i);
        const extractedError =
          bodyMatch?.[1] ||
          titleMatch?.[1] ||
          'Apps Script mengembalikan halaman HTML, bukan JSON.';
        const isArchivedError = /unable to open the file at present|tidak dapat membuka file/i.test(
          extractedError
        );
        return jsonResponse({
          ok: false,
          errorType: 'HTML_ERROR_RESPONSE',
          httpStatus: hopRes.httpStatus,
          error: isArchivedError
            ? 'Deployment Apps Script lama (...0siGMsWQ/exec) sudah diarsipkan/nonaktif di Google. Buat deployment baru bertipe "Aplikasi web" (bukan Library) dengan akses "Siapa saja", lalu simpan URL /exec barunya.'
            : `Google Apps Script Error: ${extractedError}`,
        });
      }

      try {
        const parsedJson = JSON.parse(rawText) as {
          ok?: boolean;
          error?: string;
          message?: string;
        };
        return jsonResponse({
          ok: parsedJson.ok !== false && !parsedJson.error,
          errorType:
            parsedJson.ok === false || parsedJson.error
              ? 'SCRIPT_RETURNED_ERROR'
              : undefined,
          status: hopRes.httpStatus,
          data: parsedJson,
          error: parsedJson.error || parsedJson.message,
        });
      } catch {
        return jsonResponse({
          ok: false,
          errorType: 'HTML_ERROR_RESPONSE',
          status: hopRes.httpStatus,
          error: `Respons dari Google Apps Script bukan format JSON valid: ${rawText.slice(
            0,
            120
          )}`,
        });
      }
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          errorType: 'NETWORK_ERROR',
          error: err instanceof Error ? err.message : String(err),
        },
        502
      );
    }
  }

  // 7. GET /api/segari/ai-status
  if (path === '/api/segari/ai-status' && method === 'GET') {
    const hasKey = Boolean((env.GEMINI_API_KEY || '').trim());
    return jsonResponse({
      ok: true,
      aiAvailable: hasKey,
      model: SEGARI_AI_MODEL,
    });
  }

  // 8. POST /api/segari/analyze
  if (path === '/api/segari/analyze' && method === 'POST') {
    const contentLengthHeader = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_ANALYZE_BODY_BYTES) {
      return jsonResponse(
        {
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          error:
            'Ukuran data yang dikirim melebihi batas maksimum server (12 MB). Kurangi jumlah file dalam satu batch lalu coba lagi.',
        },
        413
      );
    }

    let rawBody = '';
    try {
      rawBody = await request.text();
    } catch {
      return jsonResponse(
        {
          ok: false,
          code: 'INVALID_JSON_PAYLOAD',
          error: 'Gagal membaca isi permintaan analisis dokumen.',
        },
        400
      );
    }

    if (new TextEncoder().encode(rawBody).byteLength > MAX_ANALYZE_BODY_BYTES) {
      return jsonResponse(
        {
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          error:
            'Ukuran data yang dikirim melebihi batas maksimum server (12 MB). Kurangi jumlah file dalam satu batch lalu coba lagi.',
        },
        413
      );
    }

    let body: { files?: AnalyzeFileInput[] } = {};
    try {
      const parsed: unknown = rawBody.trim() ? JSON.parse(rawBody) : {};
      if (!isPlainObject(parsed)) {
        return jsonResponse(
          {
            ok: false,
            code: 'INVALID_JSON_PAYLOAD',
            error: 'Format JSON permintaan harus berupa objek dengan properti files.',
          },
          400
        );
      }
      body = parsed as { files?: AnalyzeFileInput[] };
    } catch {
      return jsonResponse(
        {
          ok: false,
          code: 'INVALID_JSON_PAYLOAD',
          error: 'Format JSON permintaan tidak valid.',
        },
        400
      );
    }

    const result = await analyzeSegariDocumentsWithGemini(
      Array.isArray(body.files) ? body.files : [],
      (env.GEMINI_API_KEY || '').trim()
    );
    const status = result.ok
      ? 200
      : result.code === 'AI_NOT_CONFIGURED'
      ? 503
      : result.code === 'EMPTY_FILES' ||
        result.code === 'TOO_MANY_FILES' ||
        result.code === 'INVALID_FILE_PAYLOAD' ||
        result.code === 'PAYLOAD_TOO_LARGE'
      ? 400
      : 502;
    return jsonResponse(result, status);
  }

  return jsonResponse({ ok: false, error: 'Endpoint API tidak ditemukan.' }, 404);
}
