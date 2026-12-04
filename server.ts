import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ limit: '10mb', type: '*/*' }));

  /**
   * Proxy Server-Side untuk Google Apps Script Web App Bridge
   * Menghindari blokir CORS browser dan mendeteksi secara akurat:
   * 1. Redirect 302 ke accounts.google.com/ServiceLogin (jika "Siapa yang memiliki akses" belum disetel ke "Siapa saja")
   * 2. Error SECRET_KEY tidak cocok (params.key !== SECRET_KEY di aslam.gs)
   * 3. Error SpreadsheetApp.getActiveSpreadsheet() null (jika script dibuat standalone tanpa openById)
   */
  app.post('/api/sheets-proxy', async (req, res) => {
    try {
      const body =
        typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const { webAppUrl, method = 'GET', queryParams = {}, payload } = body || {};

      if (!webAppUrl || typeof webAppUrl !== 'string' || !webAppUrl.startsWith('https://')) {
        return res.status(400).json({
          ok: false,
          errorType: 'INVALID_URL',
          error: 'Web App URL tidak valid. Harus diawali https://script.google.com/macros/s/.../exec',
        });
      }

      // Bangun URL lengkap dengan query params
      const urlObj = new URL(webAppUrl.trim());
      Object.entries(queryParams).forEach(([k, v]) => {
        if (v !== undefined && v !== null) {
          urlObj.searchParams.set(k, String(v));
        }
      });

      const targetUrl = urlObj.toString();

      // Langkah 1: Cek hop pertama dengan redirect: 'manual' untuk melihat apakah diarahkan ke accounts.google.com
      const firstHop = await fetch(targetUrl, {
        method: method === 'POST' ? 'POST' : 'GET',
        headers:
          method === 'POST'
            ? { 'Content-Type': 'text/plain;charset=utf-8' }
            : undefined,
        body:
          method === 'POST' && payload !== undefined
            ? typeof payload === 'string'
              ? payload
              : JSON.stringify(payload)
            : undefined,
        redirect: 'manual',
      });

      const locationHeader = firstHop.headers.get('location') || '';

      // Jika Google Apps Script me-redirect ke accounts.google.com/ServiceLogin
      if (
        locationHeader.includes('accounts.google.com') ||
        locationHeader.includes('ServiceLogin')
      ) {
        return res.status(200).json({
          ok: false,
          errorType: 'GOOGLE_LOGIN_REDIRECT',
          httpStatus: firstHop.status,
          redirectLocation: locationHeader,
          error:
            'URL Apps Script Anda masih menolak akses publik (Redirect 302 ke Halaman Login Google). Di Apps Script, buka "Terapkan" > "Kelola penerapan" > klik ikon Pensil (Edit) > ubah "Siapa yang memiliki akses" menjadi "Siapa saja" (pilihan paling bawah, BUKAN "Siapa saja yang memiliki akun Google").',
        });
      }

      // Langkah 2: Jika redirect ke script.googleusercontent.com (normal untuk Apps Script), ikuti redirect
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
          redirect: 'follow',
        });
      } else if (firstHop.status >= 300 && firstHop.status < 400) {
        finalResponse = await fetch(targetUrl, {
          method: method === 'POST' ? 'POST' : 'GET',
          headers:
            method === 'POST'
              ? { 'Content-Type': 'text/plain;charset=utf-8' }
              : undefined,
          body:
            method === 'POST' && payload !== undefined
              ? typeof payload === 'string'
                ? payload
                : JSON.stringify(payload)
              : undefined,
          redirect: 'follow',
        });
      }

      const rawText = await finalResponse.text();

      // Cek apakah respons akhir berupa halaman HTML Login Google atau Error HTML Apps Script
      if (
        rawText.includes('accounts.google.com') ||
        rawText.includes('ServiceLogin')
      ) {
        return res.status(200).json({
          ok: false,
          errorType: 'GOOGLE_LOGIN_REDIRECT',
          httpStatus: finalResponse.status,
          error:
            'URL Apps Script Anda masih meminta Login Google. Pastikan di Apps Script ("Terapkan" > "Kelola penerapan" > Edit), bagian "Siapa yang memiliki akses" disetel ke "Siapa saja" (Anyone).',
        });
      }

      if (
        rawText.trim().startsWith('<!DOCTYPE html>') ||
        rawText.trim().startsWith('<!doctype html>') ||
        rawText.trim().startsWith('<html')
      ) {
        // Ekstrak pesan error dari HTML Google Apps Script jika ada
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
          rawSnippet: rawText.slice(0, 300),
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
          error: `Respons dari Apps Script bukan JSON valid: ${rawText.slice(0, 150)}`,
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
