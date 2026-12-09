import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

/**
 * Muat variabel lingkungan dari .env dan .env.local (jika ada) tanpa dependency eksternal
 */
function loadLocalEnvFiles() {
  for (const filename of ['.env', '.env.local']) {
    const fullPath = path.join(process.cwd(), filename);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, '');
        if (key && val && !process.env[key]) {
          process.env[key] = val;
        }
      }
    } catch {
      // abaikan error baca .env.local
    }
  }
}

loadLocalEnvFiles();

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

/**
 * Validasi ketat URL Google Apps Script / Google Sheets untuk mencegah SSRF:
 * Hanya mengizinkan HTTPS ke host resmi Google:
 * - script.google.com (/macros/s/...)
 * - script.googleusercontent.com (/macros/...)
 * - docs.google.com (/spreadsheets/d/...)
 */
function isAllowedAppsScriptUrl(
  rawUrl: string,
  allowRedirectHost = false
): {
  allowed: boolean;
  isGoogleLoginRedirect?: boolean;
  isSpreadsheetUrl?: boolean;
  reason?: string;
} {
  try {
    const parsed = new URL(unwrapGoogleRedirectUrl(rawUrl));
    if (parsed.protocol !== 'https:') {
      return { allowed: false, reason: 'Hanya protokol HTTPS yang diizinkan.' };
    }

    const host = parsed.hostname.toLowerCase();

    if (host === 'accounts.google.com') {
      return {
        allowed: false,
        isGoogleLoginRedirect: true,
        reason: 'Redirect ke Halaman Login Google (accounts.google.com).',
      };
    }

    if (host === 'docs.google.com') {
      if (!parsed.pathname.startsWith('/spreadsheets/d/')) {
        return {
          allowed: false,
          reason: 'Path URL docs.google.com harus diawali /spreadsheets/d/...',
        };
      }
      return { allowed: true, isSpreadsheetUrl: true };
    }

    if (host === 'script.google.com') {
      if (parsed.pathname.startsWith('/macros/library/')) {
        return {
          allowed: false,
          reason:
            'URL yang Anda masukkan adalah URL Library (/macros/library/d/...), BUKAN URL Web App! Di Google Apps Script, klik "Terapkan" (Deploy) -> "Penerapan baru" -> klik ikon Roda Gigi di kiri atas -> pilih jenis "Aplikasi web" (Web app), BUKAN Library/Pustaka. Salin URL yang berakhiran /exec.',
        };
      }
      if (!parsed.pathname.startsWith('/macros/s/')) {
        return {
          allowed: false,
          reason:
            'URL script.google.com harus berupa Web App (/macros/s/.../exec). Pastikan Anda memilih jenis deployment "Aplikasi web" (Web app).',
        };
      }
      return { allowed: true };
    }

    if (
      allowRedirectHost &&
      (host === 'script.googleusercontent.com' ||
        host.endsWith('.googleusercontent.com'))
    ) {
      return { allowed: true };
    }

    return {
      allowed: false,
      reason: `Host "${host}" ditolak oleh kebijakan keamanan server (hanya script.google.com & docs.google.com yang diizinkan).`,
    };
  } catch {
    return { allowed: false, reason: 'Format URL tidak valid.' };
  }
}

/**
 * Parser CSV RFC-4180 (mendukung tanda kutip, koma di dalam angka seperti "Rp 628,840.52",
 * dan tanggal dengan koma seperti "Rabu, 09 Desember 2026").
 */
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

const spreadsheetTabsCache = new Map<
  string,
  { expiresAt: number; tabs: SpreadsheetTabMeta[] }
>();

async function fetchSpreadsheetTabs(
  spreadsheetId: string
): Promise<SpreadsheetTabMeta[]> {
  const cached = spreadsheetTabsCache.get(spreadsheetId);
  if (cached && Date.now() < cached.expiresAt && cached.tabs.length > 0) {
    return cached.tabs;
  }

  const htmlUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/htmlview`;
  const resp = await fetch(htmlUrl);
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

  if (tabs.length > 0) {
    spreadsheetTabsCache.set(spreadsheetId, {
      expiresAt: Date.now() + 60 * 1000,
      tabs,
    });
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
    headerRow: headerRowIdx + 1, // 1-based di Sheets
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

/**
 * Pembacaan langsung dari Google Spreadsheet ("Database Collection")
 * menggunakan endpoint resmi /htmlview dan /export?format=csv&gid=...
 * sehingga data faktur (termasuk baris 275-298 di DES 2026) selalu termuat 100%
 * meskipun deployment Apps Script belum diatur ke "Anyone".
 */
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

    const resp = await fetch(csvUrl);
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

    const resp = await fetch(csvUrl);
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
        rowIndex: i + 1, // 1-based baris asli di Google Sheets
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
    error: `Aksi '${action}' memerlukan koneksi Web App Google Apps Script (/exec) dengan izin "Siapa saja" (Anyone).`,
  };
}

const DEFAULT_FALLBACK_SPREADSHEET_ID =
  '12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw';

// Penyimpanan konfigurasi & sesi di memori server
let runtimeWebAppUrl = (process.env.SHEETS_WEBAPP_URL || '').trim();
let runtimeSecretKey = (process.env.SHEETS_SECRET_KEY || '').trim();
let runtimeSpreadsheetId =
  extractSpreadsheetId(
    process.env.SHEETS_SPREADSHEET_ID || process.env.SHEETS_WEBAPP_URL || ''
  ) || DEFAULT_FALLBACK_SPREADSHEET_ID;

// Hash password admin untuk First-Run Claim jika process.env.AR_ADMIN_PASSCODE belum disetel
let claimedAdminSalt: string | null = null;
let claimedAdminHash: Buffer | null = null;

// Token sesi aktif di memori server (token -> expiry timestamp)
const activeSessions = new Map<string, number>();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 jam

function hashPasscode(passcode: string, salt: string): Buffer {
  return crypto.scryptSync(passcode, salt, 64);
}

function verifyPasscode(inputPasscode: string): boolean {
  const envPasscode = (process.env.AR_ADMIN_PASSCODE || '').trim();
  if (envPasscode) {
    const salt = 'ar-ops-env-salt-v1';
    const expected = hashPasscode(envPasscode, salt);
    const actual = hashPasscode(inputPasscode, salt);
    return crypto.timingSafeEqual(expected, actual);
  }
  if (claimedAdminSalt && claimedAdminHash) {
    const actual = hashPasscode(inputPasscode, claimedAdminSalt);
    return crypto.timingSafeEqual(claimedAdminHash, actual);
  }
  return false;
}

function isPasscodeConfigured(): boolean {
  const envPasscode = (process.env.AR_ADMIN_PASSCODE || '').trim();
  return Boolean(envPasscode) || Boolean(claimedAdminHash);
}

function issueSessionToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function isValidSessionToken(req: Request): boolean {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  const expiry = activeSessions.get(token);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    activeSessions.delete(token);
    return false;
  }
  return true;
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!isValidSessionToken(req)) {
    return res.status(401).json({
      ok: false,
      errorType: 'UNAUTHORIZED_SESSION',
      error:
        'Sesi login Admin diperlukan untuk mengubah konfigurasi atau menulis ke Google Sheets.',
    });
  }
  next();
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '10mb' }));

  // 1. Status Autentikasi & Konfigurasi Server
  app.get('/api/auth/status', (req, res) => {
    const authenticated = isValidSessionToken(req);
    const requiresBootstrap = !isPasscodeConfigured();
    const hasServerSheetsConfig = Boolean(
      runtimeWebAppUrl || runtimeSpreadsheetId
    );
    const maskedUrl = runtimeWebAppUrl
      ? `${runtimeWebAppUrl.slice(0, 38)}.../${runtimeWebAppUrl
          .split('/')
          .pop()}`
      : runtimeSpreadsheetId
      ? `docs.google.com/spreadsheets/d/...${runtimeSpreadsheetId.slice(-8)}`
      : '';

    res.json({
      ok: true,
      authenticated,
      requiresBootstrap,
      hasServerSheetsConfig,
      maskedUrl,
    });
  });

  // 2. First-Run Admin Claim
  app.post('/api/auth/claim', (req, res) => {
    if (isPasscodeConfigured()) {
      return res.status(403).json({
        ok: false,
        error:
          'Kode akses Admin sudah diklaim atau sudah diatur melalui variabel lingkungan AR_ADMIN_PASSCODE.',
      });
    }
    const { passcode } = req.body || {};
    if (
      !passcode ||
      typeof passcode !== 'string' ||
      passcode.trim().length < 6
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Kode akses Admin minimal harus 6 karakter.',
      });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    claimedAdminSalt = salt;
    claimedAdminHash = hashPasscode(passcode.trim(), salt);

    const token = issueSessionToken();
    res.json({
      ok: true,
      token,
      message: 'Kode akses Admin berhasil diklaim dan sesi telah aktif.',
    });
  });

  // 3. Login Admin dengan Passcode
  app.post('/api/auth/login', (req, res) => {
    if (!isPasscodeConfigured()) {
      return res.status(400).json({
        ok: false,
        error: 'Silakan klaim kode akses Admin pertama kali terlebih dahulu.',
      });
    }
    const { passcode } = req.body || {};
    if (
      !passcode ||
      typeof passcode !== 'string' ||
      !verifyPasscode(passcode.trim())
    ) {
      return res.status(401).json({
        ok: false,
        error: 'Kode akses Admin tidak valid.',
      });
    }

    const token = issueSessionToken();
    res.json({
      ok: true,
      token,
      message: 'Berhasil masuk sebagai Admin AR.',
    });
  });

  // 4. Logout Sesi
  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      activeSessions.delete(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // 5. Simpan / Putuskan Konfigurasi URL & Secret Key di Memori Server (Protected)
  app.post('/api/sheets-config', requireAuth, (req, res) => {
    const { webAppUrl, secretKey, disconnect } = req.body || {};
    if (disconnect) {
      runtimeWebAppUrl = '';
      runtimeSecretKey = '';
      runtimeSpreadsheetId = '';
      return res.json({
        ok: true,
        hasServerSheetsConfig: false,
        message:
          'Koneksi Google Sheets diputus. Aplikasi beralih ke Mode Demo Lokal.',
      });
    }

    const rawInputUrl =
      typeof webAppUrl === 'string' && webAppUrl.trim()
        ? webAppUrl.trim()
        : runtimeWebAppUrl;
    const candidateKey =
      typeof secretKey === 'string' && secretKey.trim()
        ? secretKey.trim()
        : runtimeSecretKey;

    if (!rawInputUrl && !runtimeSpreadsheetId) {
      return res.status(400).json({
        ok: false,
        error:
          'Masukkan URL Web App Google Apps Script (.../exec) atau URL Google Sheets.',
      });
    }

    if (rawInputUrl) {
      const extractedId = extractSpreadsheetId(rawInputUrl);
      if (extractedId) {
        runtimeSpreadsheetId = extractedId;
      } else {
        const check = isAllowedAppsScriptUrl(rawInputUrl, false);
        if (!check.allowed) {
          return res.status(400).json({
            ok: false,
            error: check.reason || 'URL ditolak oleh filter keamanan.',
          });
        }
        runtimeWebAppUrl = rawInputUrl;
      }
    }

    if (candidateKey) {
      runtimeSecretKey = candidateKey;
    }

    res.json({
      ok: true,
      hasServerSheetsConfig: Boolean(runtimeWebAppUrl || runtimeSpreadsheetId),
      maskedUrl: runtimeWebAppUrl
        ? `${runtimeWebAppUrl.slice(0, 38)}.../${runtimeWebAppUrl
            .split('/')
            .pop()}`
        : `docs.google.com/spreadsheets/d/...${runtimeSpreadsheetId.slice(-8)}`,
    });
  });

  const READ_ONLY_ACTIONS = new Set([
    'ping',
    'listSheets',
    'getData',
    'getMaster',
  ]);

  async function executeAppsScriptHop(
    initialUrl: string,
    method: 'POST' | 'GET',
    postBody?: string
  ): Promise<{
    blocked?: boolean;
    loginRedirect?: boolean;
    errorType?: string;
    httpStatus?: number;
    error?: string;
    rawText?: string;
  }> {
    let currentUrl = initialUrl;
    let currentMethod: 'POST' | 'GET' = method;
    let currentBody: string | undefined = postBody;

    for (let hop = 0; hop < 4; hop++) {
      const check = isAllowedAppsScriptUrl(currentUrl, hop > 0);
      if (check.isGoogleLoginRedirect) {
        return {
          loginRedirect: true,
          httpStatus: 302,
          error: check.reason,
        };
      }
      if (!check.allowed) {
        return {
          blocked: true,
          errorType: 'SSRF_BLOCKED',
          error: `Tujuan request ditolak oleh kebijakan keamanan: ${check.reason}`,
        };
      }

      const resp = await fetch(currentUrl, {
        method: currentMethod,
        headers:
          currentMethod === 'POST'
            ? {
                'Content-Type': 'text/plain;charset=utf-8',
                Accept: 'application/json, text/plain, */*',
              }
            : { Accept: 'application/json, text/plain, */*' },
        body: currentMethod === 'POST' ? currentBody : undefined,
        redirect: 'manual',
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
        const resolvedLoc = new URL(loc, currentUrl).toString();
        currentUrl = resolvedLoc;
        currentMethod = 'GET';
        currentBody = undefined;
        continue;
      }

      const rawText = await resp.text();
      return { httpStatus: resp.status, rawText };
    }

    return {
      errorType: 'NETWORK_EXCEPTION',
      error: 'Terlalu banyak redirect dari Google Apps Script.',
    };
  }

  /**
   * 6. Proxy Server-Side untuk Google Apps Script & Pembacaan Langsung Google Sheets
   * - Aksi baca (ping, listSheets, getData, getMaster) dapat langsung menarik data dari konfigurasi server
   *   dan otomatis menggunakan pembacaan langsung Google Sheets bila Apps Script mengalami redirect login 302.
   * - Aksi tulis (writeBack, appendRows, issueNumbers) atau overrideUrl wajib memiliki sesi login Admin (`isValidSessionToken`).
   */
  app.post('/api/sheets-proxy', async (req, res) => {
    try {
      const {
        action,
        sheetName,
        rows,
        updates,
        kwitansiCount,
        ttCount,
        overrideUrl,
        overrideKey,
      } = req.body || {};

      const effectiveAction = String(action || 'listSheets');
      const isReadOnly = READ_ONLY_ACTIONS.has(effectiveAction);

      // Wajibkan sesi Admin untuk seluruh aksi tulis atau jika mengirim overrideUrl/overrideKey
      if (!isReadOnly || overrideUrl || overrideKey) {
        if (!isValidSessionToken(req)) {
          return res.status(401).json({
            ok: false,
            errorType: 'UNAUTHORIZED_SESSION',
            error:
              'Sesi login Admin diperlukan untuk menulis balik ke Google Sheets.',
          });
        }
      }

      const candidateUrl =
        typeof overrideUrl === 'string' && overrideUrl.trim()
          ? overrideUrl.trim()
          : runtimeWebAppUrl;
      const secretKey =
        typeof overrideKey === 'string' && overrideKey.trim()
          ? overrideKey.trim()
          : runtimeSecretKey;

      const overrideSpreadsheetId =
        typeof overrideUrl === 'string'
          ? extractSpreadsheetId(overrideUrl)
          : '';
      const activeSpreadsheetId =
        overrideSpreadsheetId || runtimeSpreadsheetId;

      // Jika candidateUrl adalah URL Google Sheets langsung (atau tidak ada WebApp URL tetapi ada Spreadsheet ID):
      const isDirectSheetUrl = Boolean(extractSpreadsheetId(candidateUrl));
      if ((!candidateUrl || isDirectSheetUrl) && activeSpreadsheetId && isReadOnly) {
        const directData = await fetchFromSpreadsheetDirect(
          activeSpreadsheetId,
          effectiveAction,
          sheetName
        );
        return res.status(200).json({
          ok: directData.ok !== false,
          data: directData,
          error: directData.error,
        });
      }

      if (!candidateUrl) {
        if (activeSpreadsheetId && isReadOnly) {
          const directData = await fetchFromSpreadsheetDirect(
            activeSpreadsheetId,
            effectiveAction,
            sheetName
          );
          return res.status(200).json({
            ok: directData.ok !== false,
            data: directData,
            error: directData.error,
          });
        }
        return res.status(400).json({
          ok: false,
          errorType: 'INVALID_URL',
          error: 'URL Google Apps Script belum dikonfigurasi di server.',
        });
      }

      const urlCheck = isAllowedAppsScriptUrl(candidateUrl, false);
      if (!urlCheck.allowed) {
        return res.status(403).json({
          ok: false,
          errorType: 'SSRF_BLOCKED',
          error: urlCheck.reason || 'URL tidak diizinkan.',
        });
      }

      const isDevUrl =
        candidateUrl.endsWith('/dev') || candidateUrl.includes('/dev?');

      const postBody = JSON.stringify({
        key: secretKey,
        action: effectiveAction,
        sheet: sheetName,
        sheetName,
        rows,
        updates,
        kwitansiCount,
        ttCount,
      });

      let hopResult = await executeAppsScriptHop(candidateUrl, 'POST', postBody);

      // Helper untuk mengecek apakah respons dari Apps Script sudah berupa JSON sukses
      const isSuccessfulAppsScriptJson = (raw?: string): boolean => {
        if (!raw) return false;
        const trimmed = raw.trim();
        if (trimmed.startsWith('<')) return false;
        try {
          const parsed = JSON.parse(trimmed);
          return parsed && parsed.ok !== false && !parsed.error;
        } catch {
          return false;
        }
      };

      // Fallback otomatis ke server-side GET khusus aksi baca bila POST mengembalikan HTML (401/403/405) atau error action POST
      if (!hopResult.blocked && !hopResult.loginRedirect && isReadOnly && !isSuccessfulAppsScriptJson(hopResult.rawText)) {
        const getUrl = new URL(candidateUrl);
        getUrl.searchParams.set('action', effectiveAction);
        if (sheetName) {
          getUrl.searchParams.set('sheet', String(sheetName));
        }
        if (secretKey) {
          getUrl.searchParams.set('key', secretKey);
        }
        const getHopResult = await executeAppsScriptHop(getUrl.toString(), 'GET');
        if (isSuccessfulAppsScriptJson(getHopResult.rawText) || !hopResult.rawText) {
          hopResult = getHopResult;
        }
      }

      // Jika Apps Script masih gagal (302 Login Redirect, 401 HTML "Sorry, unable to open the file", dll.)
      // pada aksi baca, otomatis gunakan pembacaan langsung Google Sheets (fetchFromSpreadsheetDirect)!
      if (isReadOnly && activeSpreadsheetId && !isSuccessfulAppsScriptJson(hopResult.rawText)) {
        try {
          const directData = await fetchFromSpreadsheetDirect(
            activeSpreadsheetId,
            effectiveAction,
            sheetName
          );
          if (directData.ok !== false) {
            return res.status(200).json({
              ok: true,
              data: directData,
            });
          }
        } catch {
          // lanjutkan pelaporan error asli di bawah jika pembacaan langsung juga gagal
        }
      }

      const rawText = hopResult.rawText || '';
      const isHtmlLoginRedirect =
        hopResult.loginRedirect ||
        rawText.includes('accounts.google.com') ||
        rawText.includes('ServiceLogin');

      if (isHtmlLoginRedirect) {
        return res.status(200).json({
          ok: false,
          errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
          httpStatus: hopResult.httpStatus || 302,
          error: isDevUrl
            ? 'URL berakhiran "/dev" (Uji deployment) hanya dapat dibuka di tab internal pembuat script. Gunakan URL produksi "/exec" dengan akses "Siapa saja".'
            : 'Deployment Apps Script mengarahkan ke Halaman Login Google (302). Pastikan saat Deploy, bagian "Siapa yang memiliki akses" disetel ke "Siapa saja" (Anyone).',
        });
      }

      if (hopResult.blocked) {
        return res.status(403).json({
          ok: false,
          errorType: 'SSRF_BLOCKED',
          error: hopResult.error || 'Tujuan redirect ditolak.',
        });
      }

      if (hopResult.error && hopResult.rawText === undefined) {
        return res.status(502).json({
          ok: false,
          errorType: hopResult.errorType || 'NETWORK_EXCEPTION',
          error: hopResult.error,
        });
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
        return res.status(200).json({
          ok: false,
          errorType: 'HTML_ERROR_RESPONSE',
          httpStatus: hopResult.httpStatus,
          error: `Google Apps Script Error: ${extractedError}`,
        });
      }

      try {
        const parsedJson = JSON.parse(rawText);
        return res.status(200).json({
          ok: parsedJson.ok !== false && !parsedJson.error,
          errorType:
            parsedJson.ok === false || parsedJson.error
              ? 'SCRIPT_RETURNED_ERROR'
              : undefined,
          data: parsedJson,
          error: parsedJson.error || parsedJson.message,
        });
      } catch {
        return res.status(200).json({
          ok: false,
          errorType: 'INVALID_JSON',
          error: `Respons dari Apps Script bukan JSON valid: ${rawText.slice(
            0,
            120
          )}`,
        });
      }
    } catch (err) {
      return res.status(500).json({
        ok: false,
        errorType: 'NETWORK_EXCEPTION',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `AR Ops & Collector Hub server running on http://0.0.0.0:${PORT}`
    );
  });
}

startServer();
