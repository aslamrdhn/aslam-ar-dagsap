import { PDFDocument } from 'pdf-lib';
import { zipSync } from 'fflate';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  OnlineDocSlot,
  OnlineUploadedDoc,
  SegariMetadata,
  OnlineTfHistoryEntry,
} from '../types';
import { formatRupiah } from './terbilang';

if (typeof pdfjsWorkerUrl === 'string' && pdfjsWorkerUrl) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;
}

export const SEGARI_ORDERED_SLOTS: readonly Exclude<
  OnlineDocSlot,
  'UNASSIGNED'
>[] = ['INVOICE', 'GOODS_RECEIPT', 'FAKTUR_PAJAK', 'OTHERS1', 'OTHERS2'];

export interface SegariSlotDefinition {
  slot: Exclude<OnlineDocSlot, 'UNASSIGNED'>;
  index: number;
  label: string;
  shortLabel: string;
  description: string;
}

export const SEGARI_SLOT_DEFINITIONS: readonly SegariSlotDefinition[] = [
  {
    slot: 'INVOICE',
    index: 1,
    label: 'Invoice & Surat Jalan',
    shortLabel: 'Invoice',
    description:
      'Scan asli Surat Jalan (1/2) & Faktur Penjualan (2/2) PT Dagsap',
  },
  {
    slot: 'GOODS_RECEIPT',
    index: 2,
    label: 'Goods Receipt (GR)',
    shortLabel: 'Goods Receipt',
    description:
      'GR Segari (1 hal utuh atau 2 file terpisah: tabel barang + TTD persetujuan)',
  },
  {
    slot: 'FAKTUR_PAJAK',
    index: 3,
    label: 'Faktur Pajak',
    shortLabel: 'Faktur Pajak',
    description: 'e-Faktur Pajak DJP (1 hal utuh 1/1 atau gabungan 2 file hal 1 & 2)',
  },
  {
    slot: 'OTHERS1',
    index: 4,
    label: 'Others1 (Kwitansi)',
    shortLabel: 'Others1 (Kwitansi)',
    description: 'Kwitansi asli PT Dagsap bermeterai & berstempel Finance',
  },
  {
    slot: 'OTHERS2',
    index: 5,
    label: 'Others2 (Purchase Order)',
    shortLabel: 'Others2 (PO)',
    description:
      'PO Segari berstempel DISETUJUI (PDF 1–2 hal atau foto JPG/PNG WhatsApp)',
  },
];

export interface BuiltSlotFile {
  slot: Exclude<OnlineDocSlot, 'UNASSIGNED'>;
  filename: string;
  bytes: Uint8Array;
  pageCount: number;
  sourceCount: number;
}

export interface BuiltSegariPackage {
  files: BuiltSlotFile[];
  zipFilename: string;
  zipBytes: Uint8Array;
}

export interface SegariFormattedEmail {
  to: string;
  subject: string;
  body: string;
  gmailComposeUrl: string;
}

export interface SegariPreFlightResult {
  canBuild: boolean;
  errors: string[];
  warnings: string[];
  isDuplicate: boolean;
}

const NAMA_BULAN_INDO = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

/**
 * Format tanggal panjang Bahasa Indonesia khusus Body Email Segari:
 * '2026-10-23' -> '23 Oktober 2026'
 * '2026-11-05' -> '5 November 2026' (tanpa leading zero pada hari)
 */
export function formatTanggalPanjangIndo(tglYmd?: string): string {
  const raw = (tglYmd || '').trim();
  if (!raw) return '-';
  const parts = raw.split('-');
  if (parts.length !== 3) return raw;
  const year = parseInt(parts[0], 10);
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(day) ||
    monthIdx < 0 ||
    monthIdx > 11 ||
    day < 1 ||
    day > 31
  ) {
    return raw;
  }
  return `${day} ${NAMA_BULAN_INDO[monthIdx]} ${year}`;
}

/**
 * Bersihkan karakter ilegal OS dari segmen nama file tanpa memotong karakter valid
 * seperti huruf, angka, spasi, titik, dan tanda hubung '-' (untuk No. GR utuh).
 */
export function sanitizeFilenameSegment(input: string): string {
  return (input || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Nama file output EXACT sesuai kontrak Segari Category DRY.
 */
export function getSlotOutputFilename(
  slot: OnlineDocSlot,
  meta: SegariMetadata
): string {
  switch (slot) {
    case 'INVOICE':
      return `Invoice - ${
        sanitizeFilenameSegment(meta.noInvoice) || 'TANPA_NOMOR'
      }.pdf`;
    case 'GOODS_RECEIPT':
      return `Goods Receipt - ${
        sanitizeFilenameSegment(meta.noGR) || 'TANPA_NOMOR'
      }.pdf`;
    case 'FAKTUR_PAJAK':
      return 'Faktur Pajak.pdf';
    case 'OTHERS1':
      return 'Others1.pdf';
    case 'OTHERS2':
      return 'Others2.pdf';
    default:
      return 'Unassigned.pdf';
  }
}

function detectSupportedMime(file: File): string | null {
  const mime = (file.type || '').toLowerCase().trim();
  if (
    mime === 'application/pdf' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/png' ||
    mime === 'image/webp'
  ) {
    return mime === 'image/jpg' ? 'image/jpeg' : mime;
  }
  const lowerName = (file.name || '').toLowerCase();
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  return null;
}

function loadImageElementFromBytes(
  bytes: Uint8Array,
  mimeType: string
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([bytes.slice().buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal memuat gambar scan untuk pratinjau.'));
    };
    img.src = url;
  });
}

async function convertWebpBytesToPngBytes(
  bytes: Uint8Array
): Promise<Uint8Array> {
  const img = await loadImageElementFromBytes(bytes, 'image/webp');
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D tidak tersedia untuk konversi gambar WebP.');
  }
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) {
    throw new Error('Gagal mengonversi gambar WebP ke PNG.');
  }
  return new Uint8Array(await blob.arrayBuffer());
}

const MAX_SEGARI_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file

function hasJpegMagicBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function hasPngMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

async function convertImageBytesToPngBytes(
  bytes: Uint8Array,
  mimeType: string
): Promise<Uint8Array> {
  const img = await loadImageElementFromBytes(bytes, mimeType || 'image/png');
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth || img.width);
  canvas.height = Math.max(1, img.naturalHeight || img.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D tidak tersedia untuk konversi gambar.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) {
    throw new Error('Gagal mengonversi gambar ke format PNG.');
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Baca file unggahan (PDF atau JPG/PNG/WebP), pertahankan bytes biner asli 100% utuh,
 * dan render thumbnail <= 1024px untuk pratinjau UI & pengiriman ke AI Vision.
 */
export async function prepareUploadedFile(
  file: File
): Promise<OnlineUploadedDoc> {
  const resolvedMime = detectSupportedMime(file);
  if (!resolvedMime) {
    throw new Error(
      `File "${file.name}" tidak didukung. Hanya menerima PDF, JPG, PNG, atau WebP.`
    );
  }

  if (file.size > MAX_SEGARI_FILE_BYTES) {
    throw new Error(
      `File "${file.name}" terlalu besar (${(file.size / (1024 * 1024)).toFixed(
        1
      )} MB). Batas maksimum per file adalah 25 MB.`
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error(`File "${file.name}" kosong (0 byte).`);
  }

  const docId = `DOC-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  if (resolvedMime === 'application/pdf') {
    // PENTING: gunakan bytes.slice() agar buffer biner asli tidak di-detach oleh Web Worker pdfjs
    const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
    try {
      const pdf = await loadingTask.promise;
      const pageCount = pdf.numPages;
      const page1 = await pdf.getPage(1);
      const baseViewport = page1.getViewport({ scale: 1 });
      const longestSide = Math.max(baseViewport.width, baseViewport.height, 1);
      const scale = Math.min(1024 / longestSide, 2);
      const viewport = page1.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error(`Canvas 2D gagal diinisialisasi untuk "${file.name}".`);
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page1.render({
        canvas,
        canvasContext: ctx,
        viewport,
      }).promise;

      const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const aiImageBase64 = thumbnailDataUrl.replace(
        /^data:image\/jpeg;base64,/,
        ''
      );

      return {
        id: docId,
        originalName: file.name,
        mimeType: 'application/pdf',
        size: bytes.byteLength,
        bytes,
        pageCount,
        thumbnailDataUrl,
        aiImageBase64,
        aiImageMimeType: 'image/jpeg',
        slot: 'UNASSIGNED',
        orderInSlot: 0,
      };
    } finally {
      try {
        await loadingTask.destroy();
      } catch {
        // abaikan error cleanup worker jika dokumen sudah gagal terbuka
      }
    }
  }

  // Gambar scan asli (JPEG / PNG / WebP)
  const img = await loadImageElementFromBytes(bytes, resolvedMime);
  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);
  const longestSide = Math.max(srcW, srcH);
  const scale = longestSide > 1024 ? 1024 / longestSide : 1;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error(`Canvas 2D gagal diinisialisasi untuk "${file.name}".`);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.75);
  const aiImageBase64 = thumbnailDataUrl.replace(
    /^data:image\/jpeg;base64,/,
    ''
  );

  return {
    id: docId,
    originalName: file.name,
    mimeType: resolvedMime,
    size: bytes.byteLength,
    bytes,
    pageCount: 1,
    thumbnailDataUrl,
    aiImageBase64,
    aiImageMimeType: 'image/jpeg',
    slot: 'UNASSIGNED',
    orderInSlot: 0,
  };
}

/**
 * Gabungkan file-file dalam satu slot secara BINER ASLI (copyPages untuk PDF,
 * embedJpg/embedPng ke halaman A4 proporsional untuk gambar scan/foto WhatsApp).
 * ZERO drawText — tanda tangan basah, stempel, dan meterai 100% utuh!
 */
export async function buildSlotPdfBytes(
  docsInSlot: OnlineUploadedDoc[]
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const sorted = [...docsInSlot].sort(
    (a, b) => a.orderInSlot - b.orderInSlot
  );
  const mergedPdf = await PDFDocument.create();

  const A4_W = 595.28;
  const A4_H = 841.89;
  const MARGIN = 12;

  for (const doc of sorted) {
    const isPdf =
      doc.mimeType === 'application/pdf' ||
      doc.originalName.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      try {
        const srcPdf = await PDFDocument.load(doc.bytes.slice(), {
          ignoreEncryption: true,
        });
        if (srcPdf.isEncrypted) {
          throw new Error(
            'File PDF terkunci password sehingga isinya tidak dapat disalin. Hapus proteksi password terlebih dahulu.'
          );
        }
        const copiedPages = await mergedPdf.copyPages(
          srcPdf,
          srcPdf.getPageIndices()
        );
        copiedPages.forEach((p) => mergedPdf.addPage(p));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Gagal membaca/menyalin file PDF "${doc.originalName}" (${detail}). Pastikan file tidak korup atau terkunci password.`
        );
      }
    } else {
      try {
        const lowerMime = (doc.mimeType || '').toLowerCase();
        const rawBytes = doc.bytes.slice();
        let embeddedImg;

        if (hasJpegMagicBytes(rawBytes)) {
          embeddedImg = await mergedPdf.embedJpg(rawBytes);
        } else if (hasPngMagicBytes(rawBytes)) {
          embeddedImg = await mergedPdf.embedPng(rawBytes);
        } else {
          const pngBytes =
            lowerMime === 'image/webp'
              ? await convertWebpBytesToPngBytes(rawBytes)
              : await convertImageBytesToPngBytes(rawBytes, lowerMime);
          embeddedImg = await mergedPdf.embedPng(pngBytes);
        }

        const maxW = A4_W - MARGIN * 2;
        const maxH = A4_H - MARGIN * 2;
        const scale = Math.min(
          maxW / embeddedImg.width,
          maxH / embeddedImg.height
        );
        const drawW = embeddedImg.width * scale;
        const drawH = embeddedImg.height * scale;
        const x = (A4_W - drawW) / 2;
        const y = (A4_H - drawH) / 2;

        const page = mergedPdf.addPage([A4_W, A4_H]);
        page.drawImage(embeddedImg, { x, y, width: drawW, height: drawH });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Gagal menyematkan gambar "${doc.originalName}" ke PDF A4 (${detail}).`
        );
      }
    }
  }

  const outBytes = await mergedPdf.save();
  return {
    bytes: outBytes,
    pageCount: mergedPdf.getPageCount(),
  };
}

/**
 * Bangun paket lengkap 1–5 file PDF biner asli sesuai urutan & nama file exact Segari,
 * sekaligus kemas ke arsip ZIP via fflate (level 6).
 */
export async function buildSegariPackage(
  docs: OnlineUploadedDoc[],
  meta: SegariMetadata
): Promise<BuiltSegariPackage> {
  const builtFiles: BuiltSlotFile[] = [];
  const zipEntries: Record<string, Uint8Array> = {};

  for (const slot of SEGARI_ORDERED_SLOTS) {
    const docsInSlot = docs.filter((d) => d.slot === slot);
    if (docsInSlot.length === 0) continue;

    const { bytes, pageCount } = await buildSlotPdfBytes(docsInSlot);
    const filename = getSlotOutputFilename(slot, meta);

    builtFiles.push({
      slot,
      filename,
      bytes,
      pageCount,
      sourceCount: docsInSlot.length,
    });
    zipEntries[filename] = bytes;
  }

  if (builtFiles.length === 0) {
    throw new Error(
      'Belum ada file dokumen yang dipetakan ke 5 slot Segari. Petakan minimal 1 dokumen terlebih dahulu.'
    );
  }

  const zipBytes = zipSync(zipEntries, { level: 6 });
  const vendorCode = sanitizeFilenameSegment(meta.vendorCode || 'DEE') || 'DEE';
  const noInv = sanitizeFilenameSegment(meta.noInvoice || 'DRAFT') || 'DRAFT';
  const zipFilename = `Lampiran_Tukar_Faktur_${vendorCode}_${noInv}.zip`;

  return {
    files: builtFiles,
    zipFilename,
    zipBytes,
  };
}

/**
 * Format Email Resmi Tukar Faktur Online PT Sayur Untuk Semua (Segari · Category DRY)
 * agar lolos parsing otomatis sistem n8n@segari.id.
 */
export function formatSegariEmail(meta: SegariMetadata): SegariFormattedEmail {
  const to = (meta.emailTo || 'tukarfaktur-category@segari.id').trim();
  const vendorCode = (meta.vendorCode || 'DEE').trim();
  const category = (meta.category || 'DRY').trim();
  const noGR = (meta.noGR || '').trim();
  const noInvoice = (meta.noInvoice || '').trim();
  const tanggalPanjangIndo = formatTanggalPanjangIndo(meta.tglInvoiceYmd);
  const nominalTanpaSpasi = formatRupiah(
    Math.round(Number(meta.nominal) || 0),
    false
  );
  const topHari =
    Number.isFinite(Number(meta.topHari)) && Number(meta.topHari) > 0
      ? Math.round(Number(meta.topHari))
      : 14;

  const subject = `${vendorCode} - ${category} - GR - ${noGR} - Category`;

  const body = [
    'Yth. Tim Finance Segari,',
    '',
    'Mohon bantuan untuk proses tukar faktur online atas transaksi PT Dagsap Endura Eatore dengan detail sebagai berikut:',
    '',
    '- Vendor: PT Dagsap Endura Eatore',
    `- No. Invoice: ${noInvoice}`,
    `- Tanggal Invoice: ${tanggalPanjangIndo}`,
    `- Nilai Invoice: Rp${nominalTanpaSpasi}`,
    `- TOP: ${topHari} Hari`,
    '',
    'Dokumen pendukung telah kami lampirkan sesuai dengan ketentuan tukar faktur online Segari.',
    '',
    'Mohon dapat diproses lebih lanjut.',
    '',
    'Terima kasih atas perhatian dan kerja samanya.',
    '',
    'Hormat kami,',
    '',
    'PT Dagsap Endura Eatore',
  ].join('\n');

  const gmailComposeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
    to
  )}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return {
    to,
    subject,
    body,
    gmailComposeUrl,
  };
}

/**
 * Pre-flight validator sebelum membangun paket PDF/ZIP & mengirim email ke Segari.
 */
export function validateSegariPreFlight(
  docs: OnlineUploadedDoc[],
  meta: SegariMetadata,
  history: OnlineTfHistoryEntry[]
): SegariPreFlightResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const assignedDocs = docs.filter((d) => d.slot !== 'UNASSIGNED');
  const unassignedDocs = docs.filter((d) => d.slot === 'UNASSIGNED');

  if (assignedDocs.length === 0) {
    errors.push(
      'Belum ada file pada 5 slot dokumen wajib. Unggah & petakan minimal 1 dokumen.'
    );
  }

  const cleanInv = (meta.noInvoice || '').trim();
  const cleanGR = (meta.noGR || '').trim();
  const hasGRSlot = docs.some((d) => d.slot === 'GOODS_RECEIPT');

  if (!cleanInv) {
    errors.push(
      'No. Invoice wajib diisi untuk penamaan file "Invoice - {noInvoice}.pdf" dan arsip ZIP.'
    );
  }

  if (hasGRSlot && !cleanGR) {
    errors.push(
      'No. Goods Receipt (GR) wajib diisi karena slot Goods Receipt terisi (untuk nama file & Subject email).'
    );
  }

  const filledSlotCount = SEGARI_ORDERED_SLOTS.filter((slot) =>
    docs.some((d) => d.slot === slot)
  ).length;

  for (const def of SEGARI_SLOT_DEFINITIONS) {
    const count = docs.filter((d) => d.slot === def.slot).length;
    if (count === 0 && assignedDocs.length > 0) {
      warnings.push(
        `Slot ${def.label} kosong — Anda tetap dapat membuat paket ${filledSlotCount} file PDF jika dokumen belum tersedia.`
      );
    }
  }

  if (cleanGR && !/-GR-/i.test(cleanGR)) {
    warnings.push(
      `Format No. GR "${cleanGR}" tidak mengandung pola "-GR-". Pastikan nomor GR lengkap (contoh: 231026-GR-655881-SUS-DC-Daan Mogot-PO).`
    );
  }

  if (!meta.nominal || meta.nominal <= 0) {
    warnings.push(
      'Nilai Invoice masih Rp0 — periksa kembali angka bulat dari Kwitansi sebelum mengirim email.'
    );
  }

  if (!meta.tglInvoiceYmd) {
    warnings.push('Tanggal Invoice belum diisi untuk Body Email.');
  }

  if (unassignedDocs.length > 0) {
    warnings.push(
      `Masih ada ${unassignedDocs.length} file di area Belum Dipetakan (tidak akan ikut masuk paket PDF/ZIP).`
    );
  }

  const duplicateEntry = history.find(
    (h) =>
      (cleanInv && h.noInvoice.trim() === cleanInv) ||
      (cleanGR && h.noGR.trim() === cleanGR)
  );
  const isDuplicate = Boolean(duplicateEntry);
  if (duplicateEntry) {
    const waktu = new Date(duplicateEntry.processedAt).toLocaleString('id-ID');
    warnings.push(
      `Invoice / GR ini sudah pernah diproses sebelumnya pada ${waktu}. Pastikan tidak mengirim ganda.`
    );
  }

  return {
    canBuild: errors.length === 0,
    errors,
    warnings,
    isDuplicate,
  };
}

/**
 * Helper unduh biner universal di browser (safe ArrayBuffer slice untuk TS strict mode).
 */
export function downloadBytes(
  bytes: Uint8Array,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], {
    type: mimeType,
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
