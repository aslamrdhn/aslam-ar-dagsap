import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { AppSettings, AturanKwitansi, InvoiceRecord } from '../types';
import {
  formatRupiah,
  formatRupiahKurung,
  formatTanggalIndo,
  terbilang,
} from './terbilang';

export interface UploadedPdfAttachment {
  id: string;
  name: string;
  size: number;
  bytes: Uint8Array;
}

export type BundleSectionType = 'TANDA_TERIMA' | 'KWITANSI' | 'ATTACHMENT';

export interface BundleOrderItem {
  id: string;
  type: BundleSectionType;
  label: string;
  enabled: boolean;
  attachmentId?: string;
}

export interface GeneratePdfBundleParams {
  namaPelanggan: string;
  noTandaTerima: string;
  keteranganTT?: string;
  untukPembayaranKwitansi?: string;
  aturanKwitansi: AturanKwitansi;
  daftarNoKwitansi: string[];
  invoices: InvoiceRecord[];
  potonganKhusus?: number;
  settings: AppSettings;
  tanggalCetakYmd: string;
  orderItems: BundleOrderItem[];
  attachments: UploadedPdfAttachment[];
}

/**
 * Membersihkan seluruh karakter non-WinAnsi (emoji, simbol ✓, √, karakter Unicode di luar 0x20-0x7E / Latin-1)
 * agar page.drawText() pada pdf-lib tidak pernah crash karena WinAnsiEncoding error.
 */
export function sanitizeWinAnsi(input?: string): string {
  if (!input) return '';
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[✓✔√]/g, 'OK')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function splitTextToLines(text: string, maxChars: number): string[] {
  const safe = sanitizeWinAnsi(text);
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

export async function generateMergedPdfBundle(
  params: GeneratePdfBundleParams
): Promise<Uint8Array> {
  const {
    namaPelanggan,
    noTandaTerima,
    keteranganTT,
    untukPembayaranKwitansi,
    aturanKwitansi,
    daftarNoKwitansi,
    invoices,
    potonganKhusus = 0,
    settings,
    tanggalCetakYmd,
    orderItems,
    attachments,
  } = params;
  const safePotongan = Math.max(0, potonganKhusus || 0);

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  let embeddedLogo: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  if (settings.logoBase64) {
    try {
      const base64Data = settings.logoBase64.includes(',')
        ? settings.logoBase64.split(',')[1]
        : settings.logoBase64;
      const binaryStr = atob(base64Data);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      if (
        settings.logoBase64.includes('image/jpeg') ||
        settings.logoBase64.includes('image/jpg')
      ) {
        embeddedLogo = await pdfDoc.embedJpg(bytes);
      } else {
        embeddedLogo = await pdfDoc.embedPng(bytes);
      }
    } catch {
      embeddedLogo = null;
    }
  }

  const safeText = (s?: string) => sanitizeWinAnsi(s);

  const drawTandaTerimaPages = () => {
    const chunkSize = 12;
    const chunks: InvoiceRecord[][] = [];
    for (let i = 0; i < invoices.length; i += chunkSize) {
      chunks.push(invoices.slice(i, i + chunkSize));
    }
    if (chunks.length === 0) chunks.push([]);

    chunks.forEach((chunkInvoices, chunkIdx) => {
      const page = pdfDoc.addPage([595.28, 841.89]);
      const { width, height } = page.getSize();
      const margin = 36;
      const boxWidth = width - margin * 2;
      const topY = height - margin;
      const applyPotonganOnThisChunk =
        safePotongan > 0 && chunkIdx === chunks.length - 1;
      const minRows = Math.max(
        5,
        chunkInvoices.length + (applyPotonganOnThisChunk ? 1 : 0)
      );
      const dynamicRowH = 18;
      // 176 (header + meta) + (minRows + 2) * rowH + 112 (TTD & footer note)
      const neededBoxHeight = 176 + (minRows + 2) * dynamicRowH + 114;
      const boxHeight = Math.min(height - margin * 2, Math.max(440, neededBoxHeight));
      const bottomY = topY - boxHeight;

      page.drawRectangle({
        x: margin,
        y: bottomY,
        width: boxWidth,
        height: boxHeight,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.5,
      });

      if (embeddedLogo) {
        const dims = embeddedLogo.scale(1);
        const targetH = 34;
        const targetW = Math.min(110, (dims.width / dims.height) * targetH);
        page.drawImage(embeddedLogo, {
          x: margin + 14,
          y: topY - 46,
          width: targetW,
          height: targetH,
        });
      } else {
        page.drawRectangle({
          x: margin + 14,
          y: topY - 44,
          width: 48,
          height: 28,
          borderColor: rgb(0.1, 0.1, 0.1),
          borderWidth: 1.2,
        });
        page.drawText('DAGSAP', {
          x: margin + 19,
          y: topY - 33,
          size: 9,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
      }

      const companyText = safeText(settings.namaPerusahaan) || 'PT. DAGSAP ENDURA EATORE';
      const compWidth = fontRegular.widthOfTextAtSize(companyText, 14);
      page.drawText(companyText, {
        x: width - margin - compWidth - 14,
        y: topY - 25,
        size: 14,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });

      const titleText =
        chunks.length > 1
          ? `TANDA TERIMA (Hal ${chunkIdx + 1}/${chunks.length})`
          : 'TANDA TERIMA';
      const titleWidth = fontRegular.widthOfTextAtSize(titleText, 13);
      page.drawText(titleText, {
        x: width - margin - titleWidth - 14,
        y: topY - 42,
        size: 13,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });

      const noTTText = safeText(`No. TT: ${noTandaTerima}`);
      const noTTWidth = fontRegular.widthOfTextAtSize(noTTText, 10.5);
      page.drawText(noTTText, {
        x: width - margin - noTTWidth - 14,
        y: topY - 56,
        size: 10.5,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });

      page.drawLine({
        start: { x: margin, y: topY - 63 },
        end: { x: width - margin, y: topY - 63 },
        thickness: 1.5,
        color: rgb(0, 0, 0),
      });

      const infoStartY = topY - 82;
      page.drawText('Telah Terima Dari', {
        x: margin + 14,
        y: infoStartY,
        size: 11,
        font: fontRegular,
      });
      page.drawText(safeText(`:  ${settings.telahTerimaDari}`), {
        x: margin + 125,
        y: infoStartY,
        size: 11,
        font: fontRegular,
      });

      page.drawText('Untuk Finance', {
        x: margin + 14,
        y: infoStartY - 17,
        size: 11,
        font: fontRegular,
      });
      page.drawText(safeText(`:  ${namaPelanggan}`), {
        x: margin + 125,
        y: infoStartY - 17,
        size: 11.5,
        font: fontRegular,
      });

      page.drawText('Keterangan', {
        x: margin + 14,
        y: infoStartY - 34,
        size: 11,
        font: fontRegular,
      });
      page.drawText(safeText(`:  ${keteranganTT || '-'}`), {
        x: margin + 125,
        y: infoStartY - 34,
        size: 11,
        font: fontRegular,
      });

      const tableTopY = infoStartY - 50;
      const tableLeft = margin + 14;
      const tableWidth = boxWidth - 28;
      const colNoW = 40;
      const colTglW = 100;
      const colFakW = 205;
      const rowH = 20;

      page.drawRectangle({
        x: tableLeft,
        y: tableTopY - rowH,
        width: tableWidth,
        height: rowH,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.2,
      });

      page.drawText('No.', { x: tableLeft + 8, y: tableTopY - 14, size: 10.5, font: fontRegular });
      page.drawText('Tgl', {
        x: tableLeft + colNoW + 8,
        y: tableTopY - 14,
        size: 10.5,
        font: fontRegular,
      });
      page.drawText('No Faktur', {
        x: tableLeft + colNoW + colTglW + 8,
        y: tableTopY - 14,
        size: 10.5,
        font: fontRegular,
      });
      page.drawText('Nilai Faktur', {
        x: tableLeft + colNoW + colTglW + colFakW + 8,
        y: tableTopY - 14,
        size: 10.5,
        font: fontRegular,
      });

      let currentY = tableTopY - rowH;

      for (let r = 0; r < minRows; r++) {
        currentY -= rowH;
        const inv = chunkInvoices[r];
        const globalNo = chunkIdx * chunkSize + r + 1;
        const isDeductionRow =
          applyPotonganOnThisChunk && !inv && r === minRows - 1;

        page.drawRectangle({
          x: tableLeft,
          y: currentY,
          width: tableWidth,
          height: rowH,
          borderColor: rgb(0, 0, 0),
          borderWidth: 1,
        });

        if (isDeductionRow) {
          const potStr = safeText(formatRupiahKurung(safePotongan));
          const potW = fontRegular.widthOfTextAtSize(potStr, 10.5);
          page.drawText(potStr, {
            x: tableLeft + tableWidth - potW - 8,
            y: currentY + 5,
            size: 10.5,
            font: fontRegular,
          });
        } else {
          page.drawText(`${globalNo}.`, {
            x: tableLeft + 8,
            y: currentY + 5,
            size: 10.5,
            font: fontRegular,
          });

          if (inv) {
            page.drawText(safeText(formatTanggalIndo(inv.tglFaktur)), {
              x: tableLeft + colNoW + 8,
              y: currentY + 5,
              size: 10.5,
              font: fontRegular,
            });
            page.drawText(safeText(inv.noFaktur), {
              x: tableLeft + colNoW + colTglW + 8,
              y: currentY + 5,
              size: 10.5,
              font: fontRegular,
            });
            const valStr = safeText(formatRupiah(inv.nominal));
            const valW = fontRegular.widthOfTextAtSize(valStr, 10.5);
            page.drawText(valStr, {
              x: tableLeft + tableWidth - valW - 8,
              y: currentY + 5,
              size: 10.5,
              font: fontRegular,
            });
          }
        }
      }

      const tableBottomY = currentY;
      [colNoW, colNoW + colTglW, colNoW + colTglW + colFakW].forEach((offsetX) => {
        page.drawLine({
          start: { x: tableLeft + offsetX, y: tableTopY },
          end: { x: tableLeft + offsetX, y: tableBottomY },
          thickness: 1,
          color: rgb(0, 0, 0),
        });
      });

      currentY -= rowH + 2;
      const chunkGross = chunkInvoices.reduce((s, i) => s + i.nominal, 0);
      const pageNominal = applyPotonganOnThisChunk
        ? Math.max(0, chunkGross - safePotongan)
        : chunkGross;
      page.drawRectangle({
        x: tableLeft,
        y: currentY,
        width: tableWidth,
        height: rowH + 2,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.2,
      });

      page.drawText(chunks.length > 1 ? `TOTAL HAL ${chunkIdx + 1} :` : 'TOTAL :', {
        x: tableLeft + colNoW + colTglW + colFakW - 85,
        y: currentY + 6,
        size: 11,
        font: fontRegular,
      });

      const totalStr = safeText(formatRupiah(pageNominal));
      const totalW = fontRegular.widthOfTextAtSize(totalStr, 11.5);
      page.drawText(totalStr, {
        x: tableLeft + tableWidth - totalW - 8,
        y: currentY + 6,
        size: 11.5,
        font: fontRegular,
      });

      const signY = currentY - 26;
      page.drawText('Menyerahkan,', {
        x: tableLeft + 36,
        y: signY,
        size: 11,
        font: fontRegular,
      });
      page.drawText('Penerima,', {
        x: tableLeft + tableWidth - 115,
        y: signY,
        size: 11,
        font: fontRegular,
      });

      page.drawText('(.....................................)', {
        x: tableLeft + 14,
        y: signY - 48,
        size: 10.5,
        font: fontRegular,
      });
      page.drawText('(.....................................)', {
        x: tableLeft + tableWidth - 160,
        y: signY - 48,
        size: 10.5,
        font: fontRegular,
      });

      page.drawText(
        safeText(`Note : Tanda terima harap di / E-mail : ${settings.emailFooterTT}`),
        {
          x: margin + 14,
          y: bottomY + 12,
          size: 10,
          font: fontRegular,
        }
      );
    });
  };

  const drawSingleKwitansiBox = (
    page: ReturnType<typeof pdfDoc.addPage>,
    topY: number,
    kwInvoices: InvoiceRecord[],
    noKw: string,
    kwPotongan = 0
  ) => {
    const { width } = page.getSize();
    const margin = 36;
    const boxWidth = width - margin * 2;
    const boxHeight = 310;
    const bottomY = topY - boxHeight;

    const grossTotal = kwInvoices.reduce((acc, i) => acc + i.nominal, 0);
    const total = Math.max(0, grossTotal - Math.max(0, kwPotongan || 0));
    const teksTerbilang = `# ${terbilang(total)} #`;
    const daftarNoFaktur = kwInvoices.map((i) => safeText(i.noFaktur)).join(', ');
    const wajibMaterai = total > 5_000_000;

    page.drawRectangle({
      x: margin,
      y: bottomY,
      width: boxWidth,
      height: boxHeight,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.5,
    });

    page.drawText(safeText(settings.namaPerusahaan), {
      x: margin + 14,
      y: topY - 24,
      size: 12,
      font: fontBold,
    });

    page.drawText('K W I T A N S I', {
      x: margin + 14,
      y: topY - 40,
      size: 11,
      font: fontBold,
    });

    const noText = safeText(`No. : ${noKw}`);
    const noW = fontMono.widthOfTextAtSize(noText, 10);
    page.drawText(noText, {
      x: width - margin - noW - 14,
      y: topY - 28,
      size: 10,
      font: fontMono,
    });

    page.drawLine({
      start: { x: margin, y: topY - 50 },
      end: { x: width - margin, y: topY - 50 },
      thickness: 1,
      color: rgb(0, 0, 0),
    });

    let curY = topY - 74;
    page.drawText('Sudah Terima Dari', {
      x: margin + 14,
      y: curY,
      size: 9.5,
      font: fontRegular,
    });
    page.drawText(safeText(`:  ${namaPelanggan}`), {
      x: margin + 120,
      y: curY,
      size: 10,
      font: fontBold,
    });

    curY -= 24;
    page.drawText('Banyaknya Uang', {
      x: margin + 14,
      y: curY,
      size: 9.5,
      font: fontRegular,
    });
    const terbLines = splitTextToLines(teksTerbilang, 62);
    terbLines.forEach((line, idx) => {
      page.drawText(safeText(idx === 0 ? `:  ${line}` : `   ${line}`), {
        x: margin + 120,
        y: curY - idx * 14,
        size: 9.5,
        font: fontOblique,
      });
    });

    curY -= Math.max(28, terbLines.length * 14 + 12);
    page.drawText('Untuk Pembayaran', {
      x: margin + 14,
      y: curY,
      size: 9.5,
      font: fontRegular,
    });
    const bayarText =
      untukPembayaranKwitansi?.trim()
        ? aturanKwitansi === 'Pisah'
          ? `${untukPembayaranKwitansi.trim()} (Faktur: ${daftarNoFaktur})`
          : untukPembayaranKwitansi.trim()
        : `Pembayaran Invoice / Faktur No. : ${daftarNoFaktur}`;
    const bayarLines = splitTextToLines(bayarText, 64);
    bayarLines.forEach((line, idx) => {
      page.drawText(safeText(idx === 0 ? `:  ${line}` : `   ${line}`), {
        x: margin + 120,
        y: curY - idx * 14,
        size: 9.5,
        font: fontRegular,
      });
    });

    const jumlahBoxY = bottomY + 38;
    page.drawRectangle({
      x: margin + 14,
      y: jumlahBoxY,
      width: 220,
      height: 32,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.2,
    });
    page.drawText(safeText(`Jumlah :  ${formatRupiah(total)}`), {
      x: margin + 24,
      y: jumlahBoxY + 11,
      size: 11,
      font: fontBold,
    });

    const rightColX = width - margin - 175;
    page.drawText(
      safeText(`${settings.kotaKwitansi}, ${formatTanggalIndo(tanggalCetakYmd)}`),
      {
        x: rightColX,
        y: bottomY + 108,
        size: 9.5,
        font: fontRegular,
      }
    );

    if (wajibMaterai) {
      page.drawRectangle({
        x: rightColX + 10,
        y: bottomY + 52,
        width: 95,
        height: 40,
        borderColor: rgb(0.3, 0.3, 0.3),
        borderWidth: 0.8,
      });
      page.drawText('Materai', {
        x: rightColX + 38,
        y: bottomY + 74,
        size: 8,
        font: fontBold,
      });
      page.drawText('Rp 10.000', {
        x: rightColX + 34,
        y: bottomY + 62,
        size: 8,
        font: fontMono,
      });
    }

    page.drawText(safeText(`( ${settings.penandatanganKwitansi} )`), {
      x: rightColX + 8,
      y: bottomY + 24,
      size: 9.5,
      font: fontBold,
    });
  };

  const drawKwitansiPages = () => {
    if (aturanKwitansi === 'Tidak Wajib' || invoices.length === 0) return;

    if (aturanKwitansi === 'Gabung') {
      const page = pdfDoc.addPage([595.28, 841.89]);
      const { height } = page.getSize();
      drawSingleKwitansiBox(
        page,
        height - 36,
        invoices,
        daftarNoKwitansi[0] || 'KW/DEE/DRAFT',
        safePotongan
      );
    } else {
      for (let i = 0; i < invoices.length; i += 2) {
        const page = pdfDoc.addPage([595.28, 841.89]);
        const { height } = page.getSize();
        drawSingleKwitansiBox(
          page,
          height - 36,
          [invoices[i]],
          daftarNoKwitansi[i] || `KW/DEE/DRAFT-${i + 1}`,
          i === 0 ? safePotongan : 0
        );
        if (invoices[i + 1]) {
          drawSingleKwitansiBox(
            page,
            height - 420,
            [invoices[i + 1]],
            daftarNoKwitansi[i + 1] || `KW/DEE/DRAFT-${i + 2}`,
            0
          );
        }
      }
    }
  };

  for (const item of orderItems) {
    if (!item.enabled) continue;

    if (item.type === 'TANDA_TERIMA') {
      drawTandaTerimaPages();
    } else if (item.type === 'KWITANSI') {
      drawKwitansiPages();
    } else if (item.type === 'ATTACHMENT' && item.attachmentId) {
      const found = attachments.find((a) => a.id === item.attachmentId);
      if (found) {
        try {
          const extPdf = await PDFDocument.load(found.bytes.slice());
          if (extPdf.isEncrypted) {
            throw new Error(`File PDF "${found.name}" terproteksi password.`);
          }
          const copiedPages = await pdfDoc.copyPages(extPdf, extPdf.getPageIndices());
          copiedPages.forEach((p) => pdfDoc.addPage(p));
        } catch (err) {
          console.error('Gagal menggabungkan PDF lampiran:', found.name, err);
          throw new Error(`File PDF "${found.name}" tidak valid atau terproteksi password.`);
        }
      }
    }
  }

  return await pdfDoc.save();
}
