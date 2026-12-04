/**
 * Cloudflare Pages Function — /api/*
 * Menangani autentikasi Admin (/api/auth/*), konfigurasi server (/api/sheets-config),
 * dan proxy bebas CORS + anti-SSRF (/api/sheets-proxy) saat di-deploy ke Cloudflare Pages.
 */

interface Env {
  AR_ADMIN_PASSCODE?: string;
  SHEETS_WEBAPP_URL?: string;
  SHEETS_SECRET_KEY?: string;
}

const ALLOWED_SCRIPT_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
]);

// Runtime fallback state within isolate for session configuration
let runtimePasscode = '';
let runtimeWebAppUrl = '';
let runtimeSecretKey = '';
let isolateSigningSecret = '';

function isAllowedAppsScriptUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (!ALLOWED_SCRIPT_HOSTS.has(parsed.hostname)) return false;
    if (
      parsed.hostname === 'script.google.com' &&
      !parsed.pathname.startsWith('/macros/s/')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function maskAppsScriptUrl(rawUrl: string): string {
  if (!rawUrl) return '';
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function getSigningSecret(env: Env): Promise<string> {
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

async function verifyToken(token: string, secret: string): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'admin') return false;
  const expMs = Number(parts[1]);
  if (!Number.isFinite(expMs) || Date.now() > expMs) return false;
  const expected = await signToken(secret, expMs);
  if (expected.length !== token.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    mismatch |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  }
  return mismatch === 0;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export const onRequest = async (context: {
  request: Request;
  env: Env;
}): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  const effectivePasscode = (env.AR_ADMIN_PASSCODE || runtimePasscode || '').trim();
  const effectiveWebAppUrl = (env.SHEETS_WEBAPP_URL || runtimeWebAppUrl || '').trim();
  const effectiveSecretKey = (env.SHEETS_SECRET_KEY || runtimeSecretKey || '').trim();

  const authHeader = request.headers.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const signingSecret = await getSigningSecret(env);
  const isAuthenticated =
    Boolean(effectivePasscode) &&
    (await verifyToken(bearerToken, signingSecret));

  // 1. GET /api/auth/status
  if (path === '/api/auth/status' && method === 'GET') {
    return jsonResponse({
      ok: true,
      authenticated: isAuthenticated,
      requiresBootstrap: !effectivePasscode,
      hasServerSheetsConfig: Boolean(effectiveWebAppUrl),
      sheetsConfigured: Boolean(effectiveWebAppUrl),
      maskedUrl: maskAppsScriptUrl(effectiveWebAppUrl),
    });
  }

  // 2. POST /api/auth/claim
  if (path === '/api/auth/claim' && method === 'POST') {
    if (effectivePasscode) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Kode akses Admin sudah dikonfigurasi. Silakan gunakan form Login Admin.',
        },
        403
      );
    }
    const body = (await request.json().catch(() => ({}))) as {
      passcode?: string;
    };
    const pass = String(body.passcode || '').trim();
    if (pass.length < 8) {
      return jsonResponse(
        { ok: false, error: 'Kode akses Admin minimal 8 karakter.' },
        400
      );
    }
    runtimePasscode = pass;
    const secret = await getSigningSecret(env);
    const token = await signToken(secret, Date.now() + 12 * 60 * 60 * 1000);
    return jsonResponse({ ok: true, token });
  }

  // 3. POST /api/auth/login
  if (path === '/api/auth/login' && method === 'POST') {
    if (!effectivePasscode) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Kode akses Admin belum dibuat. Silakan klaim kode akses pertama.',
        },
        400
      );
    }
    const body = (await request.json().catch(() => ({}))) as {
      passcode?: string;
    };
    const pass = String(body.passcode || '').trim();
    if (!constantTimeEquals(pass, effectivePasscode)) {
      return jsonResponse({ ok: false, error: 'Kode akses Admin salah.' }, 401);
    }
    const token = await signToken(
      signingSecret,
      Date.now() + 12 * 60 * 60 * 1000
    );
    return jsonResponse({ ok: true, token });
  }

  // 4. POST /api/auth/logout
  if (path === '/api/auth/logout' && method === 'POST') {
    return jsonResponse({ ok: true });
  }

  // All remaining /api/sheets-* routes require authentication
  if (!isAuthenticated) {
    return jsonResponse(
      {
        ok: false,
        error: 'Sesi Admin belum aktif. Silakan login terlebih dahulu.',
      },
      401
    );
  }

  // 5. POST /api/sheets-config
  if (path === '/api/sheets-config' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      webAppUrl?: string;
      secretKey?: string;
      disconnect?: boolean;
    };

    if (body.disconnect) {
      runtimeWebAppUrl = '';
      runtimeSecretKey = '';
      return jsonResponse({
        ok: true,
        sheetsConfigured: false,
        maskedUrl: '',
      });
    }

    const nextUrl = String(body.webAppUrl || effectiveWebAppUrl || '').trim();
    if (!nextUrl) {
      return jsonResponse(
        { ok: false, error: 'Masukkan Web App URL terlebih dahulu.' },
        400
      );
    }

    if (!isAllowedAppsScriptUrl(nextUrl)) {
      return jsonResponse(
        {
          ok: false,
          error:
            'URL ditolak (proteksi SSRF): Hanya URL resmi https://script.google.com/macros/s/.../exec yang diizinkan.',
        },
        400
      );
    }

    runtimeWebAppUrl = nextUrl;
    if (typeof body.secretKey === 'string' && body.secretKey.trim()) {
      runtimeSecretKey = body.secretKey.trim();
    }

    return jsonResponse({
      ok: true,
      sheetsConfigured: true,
      maskedUrl: maskAppsScriptUrl(runtimeWebAppUrl),
    });
  }

  // 6. POST /api/sheets-proxy
  if (path === '/api/sheets-proxy' && method === 'POST') {
    const targetUrl = (env.SHEETS_WEBAPP_URL || runtimeWebAppUrl || '').trim();
    const targetKey = (env.SHEETS_SECRET_KEY || runtimeSecretKey || '').trim();

    if (!targetUrl) {
      return jsonResponse(
        {
          ok: false,
          reason: 'NOT_CONFIGURED',
          error: 'URL Google Apps Script belum dikonfigurasi di server.',
        },
        400
      );
    }

    if (!isAllowedAppsScriptUrl(targetUrl)) {
      return jsonResponse(
        {
          ok: false,
          reason: 'SSRF_BLOCKED',
          error: 'Host URL tidak berada dalam daftar izin Google Apps Script.',
        },
        400
      );
    }

    if (targetUrl.endsWith('/dev') || targetUrl.includes('/dev?')) {
      return jsonResponse({
        ok: false,
        reason: 'DEV_URL_REQUIRES_GOOGLE_SESSION',
        error:
          'URL berakhiran /dev adalah Test Deployment yang wajib menggunakan sesi browser pemilik. Gunakan URL produksi berakhiran /exec.',
      });
    }

    const body = (await request.json().catch(() => ({}))) as {
      payload?: Record<string, unknown>;
    };
    const outboundPayload = {
      ...(body.payload || {}),
      key: targetKey,
    };

    try {
      const firstRes = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
          Accept: 'application/json, text/plain, */*',
        },
        body: JSON.stringify(outboundPayload),
      });

      const location = firstRes.headers.get('location') || '';

      if (
        location.includes('accounts.google.com') ||
        location.includes('ServiceLogin')
      ) {
        return jsonResponse({
          ok: false,
          reason: 'DEPLOYMENT_NOT_PUBLIC_ANYONE',
          status: firstRes.status,
          error:
            'Deployment Apps Script meminta Login Google. Pastikan "Siapa yang memiliki akses" disetel ke "Siapa saja" (Anyone).',
        });
      }

      let finalRes = firstRes;
      if (
        location &&
        (firstRes.status === 301 ||
          firstRes.status === 302 ||
          firstRes.status === 303 ||
          firstRes.status === 307 ||
          firstRes.status === 308)
      ) {
        if (!isAllowedAppsScriptUrl(location)) {
          return jsonResponse(
            {
              ok: false,
              reason: 'SSRF_REDIRECT_BLOCKED',
              error: 'Redirect menuju host di luar Google Apps Script ditolak.',
            },
            400
          );
        }
        finalRes = await fetch(location, {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'application/json, text/plain, */*' },
        });
      }

      const text = await finalRes.text();
      try {
        const data = JSON.parse(text);
        return jsonResponse({
          ok: true,
          status: finalRes.status,
          data,
        });
      } catch {
        return jsonResponse({
          ok: false,
          reason: 'NON_JSON_RESPONSE',
          status: finalRes.status,
          error: 'Respons dari Google Apps Script bukan format JSON yang valid.',
        });
      }
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          reason: 'NETWORK_ERROR',
          error: err instanceof Error ? err.message : String(err),
        },
        502
      );
    }
  }

  return jsonResponse({ ok: false, error: 'Endpoint API tidak ditemukan.' }, 404);
};
