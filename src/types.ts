export type AsalLokasi = 'Sentul' | 'GW';
export type MetodeTF = 'TF Kolektor' | 'TF Online';
export type AturanKwitansi = 'Gabung' | 'Pisah' | 'Tidak Wajib';
export type TipeKegiatan =
  | 'Tukar Faktur'
  | 'Tukar Faktur Online'
  | 'Mengurus Faktur pending'
  | 'Antar Faktur Lunas';

export type StatusFaktur =
  | 'Baru Masuk'
  | 'Siap Jalan'
  | 'Dibawa Kolektor'
  | 'Proses Online'
  | 'Tunggu TT Balik'
  | 'Pending'
  | 'Berhasil TF'
  | 'Selesai / Arsip';

export interface CustomerMaster {
  id: string;
  noPelanggan: string;        // dari sheet DB (misal: C-001)
  namaPelanggan: string;      // kunci pencocokan (normalized uppercase trim)
  telepon?: string;
  namaKontak?: string;
  penjual?: string;
  defaultSyarat: string;      // misal: "Net 30", "Net 14", "C.O.D"
  topHari: number;            // hasil parsing otomatis dari defaultSyarat (Net 30 -> 30, COD -> 0)
  jenisPajak: string;         // "S" (Standar 11%), "D" (Sederhana), dll.
  defaultKolektor: string;    // dari sheet JADWAL TUKAR FAKTUR
  metodeTF: MetodeTF;
  hariTF: string[];           // misal: ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"]
  mingguTF?: number[];        // opsional: [2, 4] untuk "minggu 2 & 4", kosong = setiap minggu
  jamTF?: string;             // misal: "09:00 - 15:00"
  aturanKwitansi: AturanKwitansi;
  wajibDokumen: {
    siAsli: boolean;
    siCopy: boolean;
    doAsli: boolean;
    doCopy: boolean;
    po: boolean;
    btb: boolean;
    kwitansiAsli: boolean;
    fakturPajak: boolean;
  };
  emailAtauPortalOnline?: string;
  formatNamaFileOnline?: string;
  keterangan?: string;
}

export interface TimelineEvent {
  timestamp: string;          // ISO date
  aksi: string;               // misal: "Diterima dari Sentul", "Dibawa Kolektor Ackhif"
  catatan?: string;
}

export interface OnlineChecklist {
  pdfInvoice: boolean;
  fakturPajak: boolean;
  btbPo: boolean;
}

export interface InvoiceRecord {
  id: string;                 // sama dengan noFaktur (unik, anti-duplikat)
  noFaktur: string;           // contoh: "12600060477"
  tglFaktur: string;          // YYYY-MM-DD
  namaPelanggan: string;
  customerId?: string;
  nominal: number;
  asalLokasi: AsalLokasi;     // "Sentul" | "GW"
  rute?: string;
  verifikasiPajak: boolean;
  cekDokumen: {
    siAsli: boolean;
    siCopy: boolean;
    doAsli: boolean;
    doCopy: boolean;
    po: boolean;
    btb: boolean;
  };
  kolektor: string;
  tipeKegiatan: TipeKegiatan;
  tanggalDibawa?: string;     // YYYY-MM-DD
  status: StatusFaktur;
  noKwitansi?: string;        // otomatis terisi saat dicetak: KW/DEE/26/12/001
  noTandaTerima?: string;     // otomatis terisi saat dicetak: TT/DEE/26/12/001
  tanggalBerhasilTF?: string; // YYYY-MM-DD
  tanggalJatuhTempo?: string; // otomatis = tanggalBerhasilTF + topHari
  alasanPending?: string;
  tanggalMulaiPending?: string; // untuk hitung Aging Alert hari kerja
  nomorBoxArsip?: string;
  catatan?: string;
  timeline: TimelineEvent[];
  ownerUid?: string;
  onlineChecklist?: OnlineChecklist;
}

export interface AppSettings {
  namaPerusahaan: string;     // "PT. DAGSAP ENDURA EATORE"
  telahTerimaDari: string;    // "Accounting PT. Dagsap Endura Eatore"
  emailFooterTT: string;      // "aslamramadhan08@gmail.com"
  kotaKwitansi: string;       // "Depok" atau "Jakarta"
  penandatanganKwitansi: string; // "Accounting / AR"
  daftarKolektor: string[];   // 7 kolektor default
  prefixKwitansi: string;     // "KW/DEE"
  counterKwitansi: number;
  counterTT: number;
  logoBase64?: string;        // opsional upload logo PNG PT. Dagsap untuk PDF & Browser Print
  printerKalibrasi: {
    ukuranKertas: 'PRS_5_5' | 'FULL_11' | 'A4';
    offsetAtasMm: number;     // default 0 (bisa -15 s/d +15 mm untuk kalibrasi LX-300+II)
    offsetKiriMm: number;     // default 0 (bisa -15 s/d +15 mm)
    tampilkanLogoDotMatrix: boolean; // default false agar hemat pita & cepat
    modeCondensed80Col: boolean;
  };
}

export type ActiveModule =
  | 'dashboard'
  | 'intake'
  | 'dispatch'
  | 'generator'
  | 'online'
  | 'master'
  | 'settings';
