import type { OnlineDocSlot, SegariMetadata } from '../types';

export const SEGARI_AI_MODEL = 'gemini-2.5-flash';

export interface AnalyzeFileInput {
  id: string;
  name: string;
  pageCount: number;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
}

export interface AnalyzeClassificationItem {
  id: string;
  slot: OnlineDocSlot;
  pageOrder: number;
  detectedLabel: string;
  confidence: number;
  reason: string;
}

export interface AnalyzeResult {
  ok: boolean;
  code?: string;
  error?: string;
  model?: string;
  classifications?: AnalyzeClassificationItem[];
  metadata?: Partial<SegariMetadata>;
  warnings?: string[];
}

const VALID_SLOTS = new Set<OnlineDocSlot>([
  'INVOICE',
  'GOODS_RECEIPT',
  'FAKTUR_PAJAK',
  'OTHERS1',
  'OTHERS2',
  'UNASSIGNED',
]);

const MAX_FILES_PER_BATCH = 15;
const MAX_TOTAL_BASE64_CHARS = 8_500_000;
const GEMINI_TIMEOUT_MS = 45_000;

const SEGARI_VISION_PROMPT = `Kamu adalah auditor dokumen AR (Account Receivable) PT Dagsap Endura Eatore untuk proses Tukar Faktur Online ke PT Sayur Untuk Semua (Segari · Category DRY).

Tugasmu adalah mengklasifikasikan setiap file gambar/scan yang diberikan ke dalam 5 slot dokumen wajib Segari, menentukan urutan halaman (pageOrder) apabila satu dokumen terpecah menjadi 2 file, dan mengekstrak metadata transaksi dengan presisi tinggi.

ATURAN 5 SLOT WAJIB:
1. "INVOICE": Scan asli dokumen yang memuat FAKTUR PENJUALAN dan/atau SURAT JALAN PT Dagsap Endura Eatore (sering menyatu dalam 1 halaman: "SURAT JALAN (1 dari 2)" + "FAKTUR PENJUALAN (2 dari 2)"). JANGAN pernah memasukkan Surat Jalan ke OTHERS1/OTHERS2 — wajib masuk "INVOICE".
2. "GOODS_RECEIPT": Dokumen Goods Receipt (GR) dari Segari / PT Sayur Untuk Semua.
   - Jika terpecah menjadi 2 file: halaman 1 (header "Goods Receipt", nomor GR seperti 231026-GR-655881-SUS-DC-Daan Mogot-PO, tabel barang qty datang/lulus sortir) => pageOrder = 1; halaman 2 (Keterangan, Catatan, kotak "Tanda tangan persetujuan", Inventory Inbound, QC Inbound, PO Requestor) => pageOrder = 2.
   - Jika 1 halaman sudah utuh memuat tabel barang dan tanda tangan => pageOrder = 1.
3. "FAKTUR_PAJAK": e-Faktur Pajak DJP (Coretax / e-Faktur).
   - Jika terpecah menjadi 2 file: halaman 1 (header "Faktur Pajak", daftar BKP/JKP, Dasar Pengenaan Pajak) => pageOrder = 1; halaman 2 ("2 dari 2", "Ditandatangani secara elektronik", nama penandatangan seperti ADAR RUSMANA) => pageOrder = 2.
   - Jika tertulis "1 dari 1" (utuh 1 halaman) => pageOrder = 1.
4. "OTHERS1": Kwitansi PT Dagsap Endura Eatore (biasanya bermeterai / berstempel Finance Accounting).
5. "OTHERS2": Purchase Order (PO) Segari / PT Sayur Untuk Semua (berstempel DISETUJUI/Approved, bisa berupa PDF atau foto WhatsApp).
   - Jika terpecah menjadi 2 file: halaman 1 (header "Purchase Order", tabel item barang, Total (Rp)) => pageOrder = 1; halaman 2 (Mengajukan, PO Requestor, Menyetujui, PO Approver, stempel DISETUJUI) => pageOrder = 2.
6. "UNASSIGNED": Hanya jika file sama sekali tidak dapat dikenali sebagai salah satu dari 5 dokumen di atas.

ATURAN EKSTRAKSI METADATA (SANGAT KRITIS):
1. "noInvoice":
   - Hati-hati typo OCR dot-matrix pada faktur (sering terbaca "128000xxxxx" padahal aslinya "126000xxxxx").
   - Sumber kebenaran Prioritas 1: "(Referensi: 126000xxxxx)" pada FAKTUR PAJAK (cetak digital DJP paling bersih).
   - Prioritas 2: "No. Faktur" pada KWITANSI (OTHERS1).
   - Prioritas 3: "No. Faktur" / "No. SJ" pada FAKTUR PENJUALAN & SURAT JALAN (INVOICE).
2. "noGR":
   - Ekstrak nomor Goods Receipt SECARA UTUH tanpa memotong suffix apapun! Contoh valid: "231126-GR-670230-SUS-DC-Daan Mogot-PO".
3. "noPO":
   - Nomor Purchase Order Segari (jika terlihat pada PO atau GR).
4. "noFakturPajak":
   - Nomor Seri Faktur Pajak (NSFP) dari e-Faktur Pajak (jika terlihat).
5. "tglInvoiceYmd":
   - Wajib format ISO "YYYY-MM-DD".
   - Perhatikan singkatan bulan Bahasa Indonesia: Jan=01, Feb/Peb=02, Mar=03, Apr=04, Mei=05, Jun=06, Jul=07, Agu/Ags=08, Sep=09, Okt=10, Nov/Nop=11, Des=12.
   - Ambil dari tanggal Invoice / Faktur Penjualan atau Kwitansi.
6. "nominal":
   - Wajib INTEGER bulat rupiah penuh (tanpa koma/desimal).
   - Sumber kebenaran Prioritas 1: Angka bulat "Total Faktur" pada KWITANSI (OTHERS1), misalnya 7267600.
   - Prioritas 2 (jika Kwitansi tidak diunggah): Math.round() dari Total Faktur pada FAKTUR PENJUALAN (jangan pakai angka PO yang kadang selisih pembulatan PPN).
7. "topHari":
   - Jumlah hari Term of Payment (TOP) sebagai integer (default 14 jika tidak tercantum jelas).
8. "warnings":
   - Catat peringatan singkat dalam Bahasa Indonesia jika ada ketidaksesuaian nomor/nominal antar dokumen atau dokumen tampak buram/tidak lengkap.

Pastikan setiap FILE_ID yang diberikan muncul tepat satu kali di array "classifications".`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    classifications: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          slot: {
            type: 'STRING',
            enum: [
              'INVOICE',
              'GOODS_RECEIPT',
              'FAKTUR_PAJAK',
              'OTHERS1',
              'OTHERS2',
              'UNASSIGNED',
            ],
          },
          pageOrder: { type: 'INTEGER' },
          detectedLabel: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
          reason: { type: 'STRING' },
        },
        required: [
          'id',
          'slot',
          'pageOrder',
          'detectedLabel',
          'confidence',
          'reason',
        ],
      },
    },
    metadata: {
      type: 'OBJECT',
      properties: {
        noInvoice: { type: 'STRING' },
        noGR: { type: 'STRING' },
        noPO: { type: 'STRING' },
        noFakturPajak: { type: 'STRING' },
        tglInvoiceYmd: { type: 'STRING' },
        nominal: { type: 'INTEGER' },
        topHari: { type: 'INTEGER' },
      },
    },
    warnings: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['classifications', 'metadata', 'warnings'],
};

function sanitizeNoInvoice(raw: unknown): string {
  const s = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._/-]/g, '');
  return s;
}

function sanitizeYmd(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return s;
    }
  }
  return '';
}

function sanitizeSlot(raw: unknown): OnlineDocSlot {
  const val = String(raw ?? '').trim().toUpperCase() as OnlineDocSlot;
  return VALID_SLOTS.has(val) ? val : 'UNASSIGNED';
}

export async function analyzeSegariDocumentsWithGemini(
  files: AnalyzeFileInput[],
  apiKey: string
): Promise<AnalyzeResult> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      code: 'AI_NOT_CONFIGURED',
      error:
        'GEMINI_API_KEY belum dikonfigurasi di server. Gunakan mode sortir manual.',
      model: SEGARI_AI_MODEL,
    };
  }

  if (!Array.isArray(files) || files.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILES',
      error: 'Tidak ada file untuk dianalisis.',
      model: SEGARI_AI_MODEL,
    };
  }

  if (files.length > MAX_FILES_PER_BATCH) {
    return {
      ok: false,
      code: 'TOO_MANY_FILES',
      error: 'Maksimal 15 file dalam satu batch analisis.',
      model: SEGARI_AI_MODEL,
    };
  }

  let totalBase64Chars = 0;
  const validatedFiles: AnalyzeFileInput[] = [];

  for (const item of files) {
    if (!item || typeof item !== 'object') {
      return {
        ok: false,
        code: 'INVALID_FILE_PAYLOAD',
        error: 'Format data file tidak valid.',
        model: SEGARI_AI_MODEL,
      };
    }
    const id = String(item.id || '').trim();
    const name = String(item.name || 'dokumen').trim().slice(0, 200);
    const mimeType =
      item.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    const rawBase64 = String(item.imageBase64 || '').replace(
      /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
      ''
    );
    const pageCount = Math.max(1, Math.round(Number(item.pageCount) || 1));

    if (!id || !rawBase64) {
      return {
        ok: false,
        code: 'INVALID_FILE_PAYLOAD',
        error: `Data gambar untuk file "${name}" kosong atau tidak valid.`,
        model: SEGARI_AI_MODEL,
      };
    }

    totalBase64Chars += rawBase64.length;
    if (totalBase64Chars > MAX_TOTAL_BASE64_CHARS) {
      return {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        error:
          'Total ukuran pratinjau gambar melebihi batas 8.5 juta karakter per batch. Kurangi jumlah file atau gunakan sortir manual.',
        model: SEGARI_AI_MODEL,
      };
    }

    validatedFiles.push({
      id,
      name,
      pageCount,
      imageBase64: rawBase64,
      mimeType,
    });
  }

  const parts: Array<
    | { text: string }
    | { inline_data: { mime_type: 'image/jpeg' | 'image/png'; data: string } }
  > = [{ text: SEGARI_VISION_PROMPT }];

  for (const f of validatedFiles) {
    parts.push({
      text: `FILE_ID: ${f.id} | FILENAME: ${f.name} | PAGES: ${f.pageCount}`,
    });
    parts.push({
      inline_data: {
        mime_type: f.mimeType,
        data: f.imageBase64,
      },
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${SEGARI_AI_MODEL}:generateContent`;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const status = resp.status;
      if (status === 429) {
        return {
          ok: false,
          code: 'GEMINI_QUOTA_EXCEEDED',
          error:
            'Kuota Gemini API sedang penuh (HTTP 429). Tunggu beberapa saat atau lanjutkan dengan mode sortir manual.',
          model: SEGARI_AI_MODEL,
        };
      }
      if (status === 401 || status === 403) {
        return {
          ok: false,
          code: 'GEMINI_AUTH_ERROR',
          error:
            'GEMINI_API_KEY tidak valid atau belum diaktifkan untuk Gemini API (HTTP 401/403). Periksa secret server Anda.',
          model: SEGARI_AI_MODEL,
        };
      }
      return {
        ok: false,
        code: 'GEMINI_UPSTREAM_ERROR',
        error: `Layanan AI Vision mengembalikan error (HTTP ${status}). Anda tetap dapat memilah dokumen secara manual.`,
        model: SEGARI_AI_MODEL,
      };
    }

    const payload = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText =
      payload?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim() || '';

    if (!rawText) {
      return {
        ok: false,
        code: 'GEMINI_EMPTY_RESPONSE',
        error:
          'AI Vision tidak mengembalikan hasil klasifikasi. Silakan coba lagi atau pilah secara manual.',
        model: SEGARI_AI_MODEL,
      };
    }

    let parsed: {
      classifications?: unknown[];
      metadata?: Record<string, unknown>;
      warnings?: unknown[];
    };
    try {
      const cleaned = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsed = JSON.parse(cleaned);
    } catch {
      return {
        ok: false,
        code: 'GEMINI_INVALID_JSON',
        error:
          'Respons AI Vision tidak berformat JSON valid. Silakan coba ulang atau gunakan sortir manual.',
        model: SEGARI_AI_MODEL,
      };
    }

    const byId = new Map<string, AnalyzeClassificationItem>();
    if (Array.isArray(parsed.classifications)) {
      for (const rawItem of parsed.classifications) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const r = rawItem as Record<string, unknown>;
        const id = String(r.id || '').trim();
        if (!id) continue;
        const pageOrderNum = Math.round(Number(r.pageOrder) || 1);
        const confNum = Number(r.confidence);
        byId.set(id, {
          id,
          slot: sanitizeSlot(r.slot),
          pageOrder: pageOrderNum >= 1 ? pageOrderNum : 1,
          detectedLabel: String(r.detectedLabel || '').trim().slice(0, 120),
          confidence: Number.isFinite(confNum)
            ? Math.max(0, Math.min(1, confNum))
            : 0.5,
          reason: String(r.reason || '').trim().slice(0, 260),
        });
      }
    }

    // Pastikan setiap file input selalu punya entri klasifikasi
    const classifications: AnalyzeClassificationItem[] = validatedFiles.map(
      (f) => {
        const found = byId.get(f.id);
        if (found) return found;
        return {
          id: f.id,
          slot: 'UNASSIGNED',
          pageOrder: 1,
          detectedLabel: 'Belum dikenali otomatis',
          confidence: 0,
          reason: 'File tidak terpetakan oleh AI — silakan pilih slot manual.',
        };
      }
    );

    const rawMeta =
      parsed.metadata && typeof parsed.metadata === 'object'
        ? parsed.metadata
        : {};
    const parsedNominal = Math.round(Number(rawMeta.nominal));
    const parsedTop = Math.round(Number(rawMeta.topHari));

    const metadata: Partial<SegariMetadata> = {
      noInvoice: sanitizeNoInvoice(rawMeta.noInvoice),
      noGR: String(rawMeta.noGR ?? '').trim(),
      noPO: String(rawMeta.noPO ?? '').trim(),
      noFakturPajak: String(rawMeta.noFakturPajak ?? '').trim(),
      tglInvoiceYmd: sanitizeYmd(rawMeta.tglInvoiceYmd),
      nominal: Number.isFinite(parsedNominal) && parsedNominal > 0 ? parsedNominal : 0,
      topHari: Number.isFinite(parsedTop) && parsedTop > 0 ? parsedTop : 14,
    };

    const warnings: string[] = Array.isArray(parsed.warnings)
      ? parsed.warnings
          .map((w) => String(w ?? '').trim())
          .filter(Boolean)
          .slice(0, 12)
      : [];

    return {
      ok: true,
      model: SEGARI_AI_MODEL,
      classifications,
      metadata,
      warnings,
    };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || /abort/i.test(err.message));
    return {
      ok: false,
      code: isAbort ? 'GEMINI_TIMEOUT' : 'GEMINI_NETWORK_ERROR',
      error: isAbort
        ? 'Analisis AI Vision melebihi batas waktu 45 detik. Silakan coba lagi atau gunakan mode sortir manual.'
        : 'Gagal menghubungi server Gemini API. Anda tetap dapat memilah dokumen secara manual.',
      model: SEGARI_AI_MODEL,
    };
  } finally {
    clearTimeout(timeoutHandle);
  }
}
