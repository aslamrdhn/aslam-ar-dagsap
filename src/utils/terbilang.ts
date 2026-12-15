/**
 * Konversi angka ke teks Terbilang Bahasa Indonesia secara presisi
 * Menangani satuan hingga triliunan, kasus khusus 11 (Sebelas), 100 (Seratus), 1000 (Seribu), tanpa spasi ganda.
 */
export function terbilang(nilaiInput: number): string {
  const safeVal = Number.isFinite(nilaiInput) ? nilaiInput : 0;
  const angka = Math.floor(Math.abs(safeVal));
  if (angka === 0) return 'Nol Rupiah';

  const satuan = [
    '',
    'Satu',
    'Dua',
    'Tiga',
    'Empat',
    'Lima',
    'Enam',
    'Tujuh',
    'Delapan',
    'Sembilan',
    'Sepuluh',
    'Sebelas',
  ];

  function konversiInti(n: number): string {
    if (n < 12) {
      return satuan[n];
    }
    if (n < 20) {
      return `${konversiInti(n - 10)} Belas`;
    }
    if (n < 100) {
      const depan = Math.floor(n / 10);
      const sisa = n % 10;
      return `${konversiInti(depan)} Puluh${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 200) {
      const sisa = n - 100;
      return `Seratus${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 1000) {
      const depan = Math.floor(n / 100);
      const sisa = n % 100;
      return `${konversiInti(depan)} Ratus${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 2000) {
      const sisa = n - 1000;
      return `Seribu${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 1_000_000) {
      const depan = Math.floor(n / 1000);
      const sisa = n % 1000;
      return `${konversiInti(depan)} Ribu${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 1_000_000_000) {
      const depan = Math.floor(n / 1_000_000);
      const sisa = n % 1_000_000;
      return `${konversiInti(depan)} Juta${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 1_000_000_000_000) {
      const depan = Math.floor(n / 1_000_000_000);
      const sisa = n % 1_000_000_000;
      return `${konversiInti(depan)} Miliar${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    if (n < 1_000_000_000_000_000) {
      const depan = Math.floor(n / 1_000_000_000_000);
      const sisa = n % 1_000_000_000_000;
      return `${konversiInti(depan)} Triliun${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
    }
    const depan = Math.floor(n / 1_000_000_000_000);
    const sisa = n % 1_000_000_000_000;
    return `${konversiInti(depan)} Triliun${sisa > 0 ? ' ' + konversiInti(sisa) : ''}`;
  }

  const hasil = konversiInti(angka).replace(/\s+/g, ' ').trim();
  return hasil ? `${hasil} Rupiah` : 'Nol Rupiah';
}

export function formatRupiah(nominal: number, denganRp = true): string {
  const safeVal = Number.isFinite(nominal) ? nominal : 0;
  const formatted = new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(safeVal));
  return denganRp ? `Rp ${formatted}` : formatted;
}

export const DEFAULT_POTONGAN_ANTOFROZEN = 11_000;

export function isAntofrozenCustomer(namaPelanggan?: string): boolean {
  return /anto\s*froz/i.test(namaPelanggan || '');
}

export function formatRupiahKurung(nominalPotongan: number): string {
  const absVal = Math.abs(Math.round(Number.isFinite(nominalPotongan) ? nominalPotongan : 0));
  return `Rp (${formatRupiah(absVal, false)})`;
}

export function parseTopHari(syarat: string): number {
  const s = (syarat || '').toUpperCase().trim();
  if (s.includes('COD') || s.includes('C.O.D') || s.includes('CASH') || s.includes('TUNAI')) {
    return 0;
  }
  const match = s.match(/(\d+)/);
  if (match) {
    return parseInt(match[1], 10);
  }
  return 30;
}

export function tambahHariKalender(tglYmd: string, hari: number): string {
  const parts = (tglYmd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return tglYmd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (isNaN(d.getTime())) return tglYmd;
  const safeHari = Number.isFinite(hari) ? Math.trunc(hari) : 0;
  d.setDate(d.getDate() + safeHari);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function hitungUmurHariKerja(tglMulaiYmd?: string, tglSekarangYmd?: string): number {
  if (!tglMulaiYmd) return 0;
  const startParts = tglMulaiYmd.split('-').map(Number);
  if (startParts.length !== 3 || startParts.some((n) => !Number.isFinite(n))) return 0;
  const start = new Date(startParts[0], startParts[1] - 1, startParts[2]);
  const end = tglSekarangYmd
    ? (() => {
        const p = tglSekarangYmd.split('-').map(Number);
        if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return new Date(NaN);
        return new Date(p[0], p[1] - 1, p[2]);
      })()
    : new Date();

  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;

  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);

  if (end <= start) return 0;

  let hariKerja = 0;
  const cur = new Date(start);
  while (cur < end) {
    cur.setDate(cur.getDate() + 1);
    const dayOfWeek = cur.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      hariKerja++;
    }
  }
  return hariKerja;
}

export function formatTanggalIndo(tglYmd?: string): string {
  if (!tglYmd) return '-';
  const parts = tglYmd.split('-');
  if (parts.length !== 3) return tglYmd;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function getInfoHariIni(): { namaHari: string; mingguKe: number; ymd: string } {
  const now = new Date();
  const daftarHari = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const namaHari = daftarHari[now.getDay()];
  const tanggal = now.getDate();
  const mingguKe = Math.ceil(tanggal / 7);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return { namaHari, mingguKe, ymd: `${y}-${m}-${d}` };
}

export function formatTanggalKwitansiPendek(tglYmd?: string): string {
  if (!tglYmd) return '-';
  const bulanSingkat = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
  ];
  const parts = tglYmd.split('-').map(Number);
  if (
    parts.length !== 3 ||
    parts.some((n) => !Number.isFinite(n)) ||
    !bulanSingkat[parts[1] - 1]
  ) {
    return tglYmd;
  }
  const d = parts[2];
  const m = bulanSingkat[parts[1] - 1];
  const yy = String(parts[0]).slice(-2);
  return `${d}-${m}-${yy}`;
}

export function formatAngkaKwitansiDesimal(nominal: number): string {
  const safeVal = Number.isFinite(nominal) ? nominal : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeVal);
}

/**
 * Format Terbilang gaya FINA AnyWhere:
 * Huruf pertama kapital, kata tengah huruf kecil, dan diakhiri "Rupiah" dengan R kapital.
 * Contoh: "Seratus tiga puluh tujuh juta seratus tujuh belas ribu seratus tiga puluh delapan Rupiah"
 */
export function terbilangKalimat(nilaiInput: number): string {
  const raw = terbilang(nilaiInput).trim();
  const tanpaRupiah = raw.replace(/\s*Rupiah$/i, '').trim();
  if (!tanpaRupiah) return 'Nol Rupiah';
  const lower = tanpaRupiah.toLowerCase();
  const kalimat = lower.charAt(0).toUpperCase() + lower.slice(1);
  return `${kalimat} Rupiah`;
}

/**
 * Format Tanggal gaya FINA AnyWhere: "8 Des 2026" (tanpa leading zero pada tanggal)
 */
export function formatTanggalFina(tglYmd?: string): string {
  if (!tglYmd) return '-';
  const bulanSingkat = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
  ];
  const parts = tglYmd.split('-').map(Number);
  if (
    parts.length !== 3 ||
    parts.some((n) => !Number.isFinite(n)) ||
    !bulanSingkat[parts[1] - 1]
  ) {
    return tglYmd;
  }
  const d = parts[2];
  const m = bulanSingkat[parts[1] - 1];
  const yyyy = parts[0];
  return `${d} ${m} ${yyyy}`;
}

/**
 * Format Total Faktur gaya FINA AnyWhere: "Rp. 137,117,138" (pemisah ribuan koma)
 */
export function formatRupiahFina(nominal: number): string {
  const safeVal = Number.isFinite(nominal) ? nominal : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(safeVal));
  return `Rp. ${formatted}`;
}

/**
 * Format No. Faktur Pajak gaya FINA AnyWhere: "26.12600062834"
 */
export function formatNoFakturPajak(noFaktur: string, tglYmd?: string): string {
  const clean = (noFaktur || '').trim();
  if (!clean) return '-';
  if (/^\d{2}\./.test(clean)) return clean;
  const yy =
    tglYmd && tglYmd.length >= 4
      ? tglYmd.slice(2, 4)
      : String(new Date().getFullYear()).slice(-2);
  return `${yy}.${clean}`;
}

/**
 * Format Timestamp footer kiri bawah gaya FINA AnyWhere: "ASLAM-12/9/2026-4:07:37 PM"
 */
export function formatTimestampFina(userPrefix = 'ASLAM', dateObj = new Date()): string {
  const month = dateObj.getMonth() + 1;
  const day = dateObj.getDate();
  const year = dateObj.getFullYear();
  let hours = dateObj.getHours();
  const minutes = String(dateObj.getMinutes()).padStart(2, '0');
  const seconds = String(dateObj.getSeconds()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${userPrefix}-${month}/${day}/${year}-${hours}:${minutes}:${seconds} ${ampm}`;
}

export function formatNomorDokumen(
  prefix: string,
  counter: number,
  dateYmd?: string
): string {
  const cleanPrefix = (prefix || 'KW').trim();
  const safeCounter = Number.isFinite(counter) ? Math.max(0, Math.floor(counter)) : 0;
  // Jika prefix adalah "KW" (tanpa garis miring), gunakan format Excel user: KW0880
  if (!cleanPrefix.includes('/')) {
    const seq = String(safeCounter).padStart(4, '0');
    return `${cleanPrefix}${seq}`;
  }
  let now = new Date();
  if (dateYmd && /^\d{4}-\d{2}-\d{2}$/.test(dateYmd.trim())) {
    const [y, m, d] = dateYmd.trim().split('-').map(Number);
    const localDate = new Date(y, m - 1, d);
    if (!isNaN(localDate.getTime())) now = localDate;
  } else if (dateYmd) {
    const parsed = new Date(dateYmd);
    if (!isNaN(parsed.getTime())) now = parsed;
  }
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const seq = String(safeCounter).padStart(3, '0');
  return `${cleanPrefix}/${yy}/${mm}/${seq}`;
}
