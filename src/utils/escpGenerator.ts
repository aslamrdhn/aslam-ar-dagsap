import { AppSettings, InvoiceRecord } from '../types';
import {
  formatRupiah,
  formatRupiahKurung,
  formatTanggalIndo,
  terbilang,
} from './terbilang';

const ESC = '\x1B';
const FF = '\x0C';
const SI_CONDENSED_ON = '\x0F';
const DC2_CONDENSED_OFF = '\x12';
const RESET = `${ESC}@`;
const BOLD_ON = `${ESC}E`;
const BOLD_OFF = `${ESC}F`;
const PAGE_LEN_33 = `${ESC}C\x21`; // 33 baris @ 6 LPI = 5.5 inch (Continuous Form PRS / Half-Letter)
const PAGE_LEN_66 = `${ESC}C\x42`; // 66 baris @ 6 LPI = 11 inch (Continuous Form Full)

function padRight(str: string, len: number): string {
  const s = (str || '').slice(0, len);
  return s + ' '.repeat(Math.max(0, len - s.length));
}

function padLeft(str: string, len: number): string {
  const s = (str || '').slice(0, len);
  return ' '.repeat(Math.max(0, len - s.length)) + s;
}

function centerText(str: string, width = 80): string {
  const s = (str || '').slice(0, width);
  const left = Math.floor((width - s.length) / 2);
  const right = width - s.length - left;
  return ' '.repeat(Math.max(0, left)) + s + ' '.repeat(Math.max(0, right));
}

function wrapText(text: string, maxWidth: number): string[] {
  const words = (text || '').split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxWidth) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function applyCalibrationOffsets(lines: string[], settings: AppSettings): string[] {
  // Konversi offsetAtasMm (~4.23mm per baris @ 6 LPI) & offsetKiriMm (~2.54mm per karakter @ 10 CPI)
  const extraTopLines = Math.max(
    0,
    Math.round((settings.printerKalibrasi.offsetAtasMm || 0) / 4.2)
  );
  const extraLeftSpaces = Math.max(
    0,
    Math.round((settings.printerKalibrasi.offsetKiriMm || 0) / 2.5)
  );
  const leftPad = ' '.repeat(extraLeftSpaces);
  const topLines = new Array(extraTopLines).fill('');
  return [...topLines, ...lines.map((l) => (l ? leftPad + l : l))];
}

export interface EscpTTParams {
  namaPelanggan: string;
  noTandaTerima: string;
  keterangan?: string;
  invoices: InvoiceRecord[];
  grandTotalNominal?: number;
  halamanKe?: number;
  totalHalaman?: number;
  potonganKhusus?: number;
  settings: AppSettings;
  includeEscBytes: boolean;
}

/**
 * Menghasilkan Tanda Terima 80 Kolom Presisi untuk Epson LX-300+II
 */
export function generateEscpTandaTerima(params: EscpTTParams): string {
  const {
    namaPelanggan,
    noTandaTerima,
    keterangan,
    invoices,
    grandTotalNominal,
    halamanKe = 1,
    totalHalaman = 1,
    potonganKhusus = 0,
    settings,
    includeEscBytes,
  } = params;
  const bOn = includeEscBytes ? BOLD_ON : '';
  const bOff = includeEscBytes ? BOLD_OFF : '';

  const lines: string[] = [];
  const lineEq = '='.repeat(80);
  const lineDash = '-'.repeat(80);

  lines.push(lineEq);
  lines.push(
    padRight(settings.printerKalibrasi.tampilkanLogoDotMatrix ? '[DEE]' : '', 16) +
      `${bOn}${padLeft(settings.namaPerusahaan, 64)}${bOff}`
  );
  const titleRight =
    totalHalaman > 1
      ? `TANDA TERIMA (Hal ${halamanKe}/${totalHalaman})`
      : 'TANDA TERIMA';
  lines.push(
    padRight(`No. TT: ${noTandaTerima}`, 40) +
      `${bOn}${padLeft(titleRight, 40)}${bOff}`
  );
  lines.push(lineEq);
  lines.push(`Telah Terima Dari : ${settings.telahTerimaDari}`);
  lines.push(`Untuk Finance     : ${bOn}${namaPelanggan}${bOff}`);
  lines.push(`Keterangan        : ${keterangan || '-'}`);
  lines.push(lineDash);
  lines.push(
    `| ${padRight('No.', 4)} | ${padRight('Tgl Faktur', 12)} | ${padRight('No Faktur', 32)} | ${padLeft('Nilai Faktur', 19)} |`
  );
  lines.push(lineDash);

  const safePotongan = Math.max(0, potonganKhusus || 0);
  const minRows = Math.max(5, invoices.length);
  let pageTotal = 0;

  for (let i = 0; i < minRows; i++) {
    const inv = invoices[i];
    if (inv) {
      pageTotal += inv.nominal;
      const noStr = padRight(`${i + 1}.`, 4);
      const tglStr = padRight(formatTanggalIndo(inv.tglFaktur), 12);
      const fakStr = padRight(inv.noFaktur, 32);
      const nomStr = padLeft(formatRupiah(inv.nominal), 19);
      lines.push(`| ${noStr} | ${tglStr} | ${fakStr} | ${nomStr} |`);
    } else if (safePotongan > 0 && i === minRows - 1) {
      // Baris potongan khusus (tanpa No/Tgl/Faktur) tepat di atas TOTAL seperti format Excel Antofrozen
      lines.push(
        `| ${padRight('', 4)} | ${padRight('', 12)} | ${padRight('', 32)} | ${padLeft(formatRupiahKurung(safePotongan), 19)} |`
      );
    } else {
      lines.push(
        `| ${padRight(`${i + 1}.`, 4)} | ${padRight('', 12)} | ${padRight('', 32)} | ${padLeft('', 19)} |`
      );
    }
  }

  if (safePotongan > 0 && invoices.length >= minRows) {
    lines.push(
      `| ${padRight('', 4)} | ${padRight('', 12)} | ${padRight('', 32)} | ${padLeft(formatRupiahKurung(safePotongan), 19)} |`
    );
  }

  pageTotal = Math.max(0, pageTotal - safePotongan);

  lines.push(lineDash);
  const totalLabel =
    totalHalaman > 1 ? `SUBTOTAL HAL ${halamanKe}/${totalHalaman} :` : 'TOTAL :';
  const totalVal = formatRupiah(pageTotal);
  lines.push(
    `| ${padLeft(totalLabel, 54)} | ${bOn}${padLeft(totalVal, 19)}${bOff} |`
  );

  if (
    totalHalaman > 1 &&
    halamanKe === totalHalaman &&
    grandTotalNominal !== undefined
  ) {
    lines.push(
      `| ${padLeft('TOTAL KESELURUHAN :', 54)} | ${bOn}${padLeft(
        formatRupiah(grandTotalNominal),
        19
      )}${bOff} |`
    );
  }

  lines.push(lineEq);
  lines.push('');
  lines.push(
    padRight('      Menyerahkan,', 40) + padLeft('Penerima,             ', 40)
  );
  lines.push('');
  lines.push('');
  lines.push(
    padRight('  (.........................)', 40) +
      padLeft('(.........................)  ', 40)
  );
  lines.push(lineDash);
  lines.push(`Note : Tanda terima harap di / E-mail : ${settings.emailFooterTT}`);
  lines.push(lineEq);

  return applyCalibrationOffsets(lines, settings).join('\r\n');
}

export interface EscpKwitansiParams {
  namaPelanggan: string;
  noKwitansi: string;
  untukPembayaran?: string;
  invoices: InvoiceRecord[];
  potonganKhusus?: number;
  settings: AppSettings;
  tanggalCetakYmd: string;
  includeEscBytes: boolean;
}

/**
 * Menghasilkan Kwitansi 80 Kolom Presisi untuk Epson LX-300+II
 */
export function generateEscpKwitansi(params: EscpKwitansiParams): string {
  const {
    namaPelanggan,
    noKwitansi,
    untukPembayaran,
    invoices,
    potonganKhusus = 0,
    settings,
    tanggalCetakYmd,
    includeEscBytes,
  } = params;
  const bOn = includeEscBytes ? BOLD_ON : '';
  const bOff = includeEscBytes ? BOLD_OFF : '';

  const grossTotal = invoices.reduce((acc, cur) => acc + cur.nominal, 0);
  const total = Math.max(0, grossTotal - Math.max(0, potonganKhusus || 0));
  const teksTerbilang = `# ${terbilang(total)} #`;
  const daftarNoFaktur = invoices.map((i) => i.noFaktur).join(', ');
  const wajibMaterai = total > 5_000_000;

  const lines: string[] = [];
  const lineEq = '='.repeat(80);
  const lineDash = '-'.repeat(80);

  lines.push(lineEq);
  lines.push(
    `${bOn}${padRight(settings.namaPerusahaan, 42)}${bOff}` +
      padLeft(`No. : ${noKwitansi}`, 38)
  );
  lines.push(centerText('K W I T A N S I', 80));
  lines.push(lineEq);

  lines.push(`Sudah Terima Dari : ${bOn}${namaPelanggan}${bOff}`);
  lines.push(lineDash);

  const terbilangLines = wrapText(teksTerbilang, 58);
  terbilangLines.forEach((tl, idx) => {
    const prefix = idx === 0 ? 'Banyaknya Uang    : ' : '                    ';
    lines.push(`${prefix}${tl}`);
  });
  lines.push(lineDash);

  const pembayaranText =
    untukPembayaran?.trim() ||
    `Pembayaran Invoice / Faktur No. : ${daftarNoFaktur}`;
  const bayarLines = wrapText(pembayaranText, 58);
  bayarLines.forEach((bl, idx) => {
    const prefix = idx === 0 ? 'Untuk Pembayaran  : ' : '                    ';
    lines.push(`${prefix}${bl}`);
  });

  lines.push(lineDash);
  lines.push('');

  const tglCetakStr = `${settings.kotaKwitansi}, ${formatTanggalIndo(tanggalCetakYmd)}`;
  lines.push(
    padRight('+------------------------------------+', 42) +
      padLeft(tglCetakStr, 38)
  );
  lines.push(
    padRight(`| JUMLAH : ${padLeft(formatRupiah(total), 25)} |`, 42) +
      padLeft(wajibMaterai ? '[ Materai Rp 10.000 ]' : '', 38)
  );
  lines.push(
    padRight('+------------------------------------+', 42) + padLeft('', 38)
  );
  lines.push('');
  lines.push(
    padRight('', 42) + padLeft(`(${settings.penandatanganKwitansi})`, 38)
  );
  lines.push(lineEq);

  return applyCalibrationOffsets(lines, settings).join('\r\n');
}

export function buildCompleteEscpPayload(
  pages: string[],
  ukuranKertas: 'PRS_5_5' | 'FULL_11' | 'A4',
  includeEscBytes: boolean,
  modeCondensed80Col = true
): string {
  if (!includeEscBytes) {
    return pages.join(
      '\r\n\r\n' + '.'.repeat(80) + ' [BATAS SOBEKAN KERTAS] ' + '\r\n\r\n'
    );
  }
  const pageLenCmd = ukuranKertas === 'PRS_5_5' ? PAGE_LEN_33 : PAGE_LEN_66;
  const pitchCmd = modeCondensed80Col ? SI_CONDENSED_ON : DC2_CONDENSED_OFF;
  const headerInit = `${RESET}${pageLenCmd}${pitchCmd}`;
  return headerInit + pages.map((p) => p + FF).join('');
}
