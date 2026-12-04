/**
 * Konversi angka ke teks Terbilang Bahasa Indonesia secara presisi
 * Menangani satuan hingga triliunan, kasus khusus 11 (Sebelas), 100 (Seratus), 1000 (Seribu), tanpa spasi ganda.
 */
export function terbilang(nilaiInput: number): string {
  const angka = Math.floor(Math.abs(nilaiInput));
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
    return '';
  }

  const hasil = konversiInti(angka).replace(/\s+/g, ' ').trim();
  return `${hasil} Rupiah`;
}

export function formatRupiah(nominal: number, denganRp = true): string {
  const formatted = new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(nominal));
  return denganRp ? `Rp ${formatted}` : formatted;
}

export function formatRupiahDesimal(nominal: number): string {
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(nominal);
  return `Rp ${formatted}`;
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
  const parts = tglYmd.split('-').map(Number);
  if (parts.length !== 3 || isNaN(parts[0])) return tglYmd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() + hari);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function hitungUmurHariKerja(tglMulaiYmd?: string, tglSekarangYmd?: string): number {
  if (!tglMulaiYmd) return 0;
  const startParts = tglMulaiYmd.split('-').map(Number);
  if (startParts.length !== 3) return 0;
  const start = new Date(startParts[0], startParts[1] - 1, startParts[2]);
  const end = tglSekarangYmd
    ? (() => {
        const p = tglSekarangYmd.split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]);
      })()
    : new Date();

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

export function formatTanggalLengkapIndo(tglYmd?: string): string {
  if (!tglYmd) return '-';
  const bulan = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  const parts = tglYmd.split('-').map(Number);
  if (parts.length !== 3 || isNaN(parts[1])) return tglYmd;
  return `${parts[2]} ${bulan[parts[1] - 1] || ''} ${parts[0]}`;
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

export function formatNomorDokumen(prefix: string, counter: number, dateYmd?: string): string {
  const now = dateYmd ? new Date(dateYmd) : new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const seq = String(counter).padStart(3, '0');
  return `${prefix}/${yy}/${mm}/${seq}`;
}
