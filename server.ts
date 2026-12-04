import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import crypto from 'crypto';

/**
 * Validasi ketat URL Google Apps Script untuk mencegah SSRF:
 * Hanya mengizinkan HTTPS ke host resmi Google Apps Script:
 * - script.google.com (/macros/s/...)
 * - script.googleusercontent.com (/macros/...)
 */
function isAllowedAppsScriptUrl(rawUrl: string, allowRedirectHost = false): {
  allowed: boolean;
  isGoogleLoginRedirect?: boolean;
  reason?: string;
} {
  try {
    const parsed = new URL(rawUrl.trim());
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

    if (host === 'script.google.com') {
      if (!parsed.pathname.startsWith('/macros/s/')) {
        return {
          allowed: false,
          reason: 'Path URL script.google.com harus diawali /macros/s/...',
        };
      }
      return { allowed: true };
    }

    if (allowRedirectHost && host === 'script.googleusercontent.com') {
      if (!parsed.pathname.startsWith('/macros/')) {
        return {
          allowed: false,
          reason: 'Path redirect script.googleusercontent.com tidak valid.',
        };
      }
      return { allowed: true };
    }

    return {
      allowed: false,
      reason: `Host "${host}" ditolak oleh kebijakan keamanan server (hanya script.google.com yang diizinkan).`,
    };
  } catch {
    return { allowed: false, reason: 'Format URL tidak valid.' };
  }
}

// Penyimpanan konfigurasi & sesi di memori server (tidak pernah bocor ke kode frontend)
let runtimeWebAppUrl = (process.env.SHEETS_WEBAPP_URL || '').trim();
let runtimeSecretKey = (process.env.SHEETS_SECRET_KEY || '').trim();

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
      error: 'Sesi login diperlukan untuk mengakses koneksi Google Sheets server.',
    });
  }
  next();
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '10mb' }));

  // 1. Status Autentikasi & Konfigurasi Server (Tanpa membocorkan URL/Secret Key)
  app.get('/api/auth/status', (req, res) => {
    const authenticated = isValidSessionToken(req);
    const requiresBootstrap = !isPasscodeConfigured();
    const hasServerSheetsConfig = Boolean(runtimeWebAppUrl && runtimeSecretKey);
    const maskedUrl = runtimeWebAppUrl
      ? `${runtimeWebAppUrl.slice(0, 38)}.../${runtimeWebAppUrl.split('/').pop()}`
      : '';

    res.json({
      ok: true,
      authenticated,
      requiresBootstrap,
      hasServerSheetsConfig,
      maskedUrl: authenticated ? maskedUrl : '',
    });
  });

  // 2. First-Run Admin Claim (Hanya aktif 1 kali jika AR_ADMIN_PASSCODE di .env belum diatur)
  app.post('/api/auth/claim', (req, res) => {
    if (isPasscodeConfigured()) {
      return res.status(403).json({
        ok: false,
        error: 'Kode akses Admin sudah diklaim atau sudah diatur melalui variabel lingkungan AR_ADMIN_PASSCODE.',
      });
    }
    const { passcode } = req.body || {};
    if (!passcode || typeof passcode !== 'string' || passcode.trim().length < 6) {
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
    if (!passcode || typeof passcode !== 'string' || !verifyPasscode(passcode.trim())) {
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
      return res.json({
        ok: true,
        hasServerSheetsConfig: false,
        message: 'Koneksi Google Sheets diputus. Aplikasi beralih ke Mode Demo Lokal.',
      });
    }

    const candidateUrl = typeof webAppUrl === 'string' && webAppUrl.trim()
      ? webAppUrl.trim()
      : runtimeWebAppUrl;
    const candidateKey = typeof secretKey === 'string' && secretKey.trim()
      ? secretKey.trim()
      : runtimeSecretKey;

    if (!candidateUrl) {
      return res.status(400).json({
        ok: false,
        error: 'Masukkan URL Web App Google Apps Script (.../exec).',
      });
    }

    const check = isAllowedAppsScriptUrl(candidateUrl, false);
    if (!check.allowed) {
      return res.status(400).json({
        ok: false,
        error: check.reason || 'URL ditolak oleh filter keamanan.',
      });
    }

    runtimeWebAppUrl = candidateUrl;
    if (candidateKey) {
      runtimeSecretKey = candidateKey;
    }

    res.json({
      ok: true,
      hasServerSheetsConfig: Boolean(runtimeWebAppUrl),
      maskedUrl: `${runtimeWebAppUrl.slice(0, 38)}.../${runtimeWebAppUrl.split('/').pop()}`,
    });
  });

  /**
   * 6. Proxy Server-Side Terproteksi untuk Google Apps Script Web App Bridge
   * - Memerlukan token sesi Admin (`requireAuth`)
   * - Hanya mengizinkan host `script.google.com` & redirect `script.googleusercontent.com` (Anti-SSRF)
   * - Mengirim seluruh request sebagai POST dengan `key` di dalam body JSON agar `SECRET_KEY` tidak pernah bocor di URL log
   */
  app.post('/api/sheets-proxy', requireAuth, async (req, res) => {
    try {
      const { action, sheetName, rows, updates, kwitansiCount, ttCount, overrideUrl, overrideKey } =
        req.body || {};

      const targetUrl =
        typeof overrideUrl === 'string' && overrideUrl.trim()
          ? overrideUrl.trim()
          : runtimeWebAppUrl;
      const secretKey =
        typeof overrideKey === 'string' && overrideKey.trim()
          ? overrideKey.trim()
          : runtimeSecretKey;

      if (!targetUrl) {
        return res.status(400).json({
          ok: false,
          errorType: 'INVALID_URL',
          error: 'URL Google Apps Script belum dikonfigurasi di server.',
        });
      }

      const urlCheck = isAllowedAppsScriptUrl(targetUrl, false);
      if (!urlCheck.allowed) {
        return res.status(403).json({
          ok: false,
          errorType: 'SSRF_BLOCKED',
          error: urlCheck.reason || 'URL tidak diizinkan.',
        });
      }

      const isDevUrl = targetUrl.endsWith('/dev') || targetUrl.includes('/dev?');

      // Selalu kirim lewat POST body agar SECRET_KEY tidak pernah berada di URL query string
      const postBody = JSON.stringify({
        key: secretKey,
        action: action || 'listSheets',
        sheet: sheetName,
        sheetName,
        rows,
        updates,
        kwitansiCount,
        ttCount,
      });

      const firstHop = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: postBody,
        redirect: 'manual',
      });

      const locationHeader = firstHop.headers.get('location') || '';

      if (locationHeader) {
        const redirectCheck = isAllowedAppsScriptUrl(locationHeader, true);
        if (redirectCheck.isGoogleLoginRedirect) {
          return res.status(200).json({
            ok: false,
            errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
            httpStatus: firstHop.status,
            error: isDevUrl
              ? 'URL berakhiran "/dev" (Uji deployment) hanya dapat dibuka di tab internal pembuat script. Gunakan URL produksi "/exec" dengan akses "Siapa saja".'
              : 'Deployment Apps Script mengarahkan ke Halaman Login Google (302). Pastikan saat Deploy, bagian "Siapa yang memiliki akses" disetel ke "Siapa saja" (Anyone).',
          });
        }

        if (!redirectCheck.allowed) {
          return res.status(403).json({
            ok: false,
            errorType: 'SSRF_BLOCKED',
            error: `Tujuan redirect ditolak oleh kebijakan keamanan: ${redirectCheck.reason}`,
          });
        }
      }

      let finalResponse = firstHop;
      if (
        (firstHop.status === 301 ||
          firstHop.status === 302 ||
          firstHop.status === 303 ||
          firstHop.status === 307 ||
          firstHop.status === 308) &&
        locationHeader
      ) {
        finalResponse = await fetch(locationHeader, {
          method: 'GET',
          redirect: 'manual',
        });
      }

      const rawText = await finalResponse.text();

      if (
        rawText.includes('accounts.google.com') ||
        rawText.includes('ServiceLogin')
      ) {
        return res.status(200).json({
          ok: false,
          errorType: isDevUrl ? 'DEV_URL_USED' : 'GOOGLE_LOGIN_REDIRECT',
          httpStatus: finalResponse.status,
          error:
            'Deployment Apps Script masih meminta Login Google. Pastikan "Siapa yang memiliki akses" diatur ke "Siapa saja" (Anyone).',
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
          httpStatus: finalResponse.status,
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
          error: `Respons dari Apps Script bukan JSON valid: ${rawText.slice(0, 120)}`,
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
    console.log(`AR Ops & Collector Hub server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
