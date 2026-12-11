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
  noPelanggan: string;
  namaPelanggan: string;
  telepon?: string;
  namaKontak?: string;
  penjual?: string;
  defaultSyarat: string;
  topHari: number;
  jenisPajak: string;
  defaultKolektor: string;
  metodeTF: MetodeTF;
  hariTF: string[];
  mingguTF?: number[];
  jamTF?: string;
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
  timestamp: string;
  aksi: string;
  catatan?: string;
}

export interface OnlineChecklist {
  pdfInvoice: boolean;
  fakturPajak: boolean;
  btbPo: boolean;
}

export interface InvoiceRecord {
  id: string;
  noUrut?: number;            // nomor urut pada Kolom A ("No") di Google Sheets (misal: 275..298)
  rowIndex?: number;          // nomor baris asli di Google Sheets untuk writeBack presisi
  sheetName?: string;         // nama tab bulan di Google Sheets (misal: "DES 2026")
  noFaktur: string;
  tglFaktur: string;          // YYYY-MM-DD
  namaPelanggan: string;
  customerId?: string;
  nominal: number;
  asalLokasi: AsalLokasi;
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
  tanggalDibawa?: string;
  status: StatusFaktur;
  noKwitansi?: string;
  noTandaTerima?: string;
  tanggalBerhasilTF?: string;
  tanggalJatuhTempo?: string;
  alasanPending?: string;
  tanggalMulaiPending?: string;
  nomorBoxArsip?: string;
  catatan?: string;
  timeline: TimelineEvent[];
  onlineChecklist?: OnlineChecklist;
}

export type PrintSequenceMode =
  | 'PASANGKAN_PER_PELANGGAN'
  | 'SEMUA_TT_LALU_KW'
  | 'PISAH_LEMBAR_TT_KW'
  | 'HANYA_TT'
  | 'HANYA_KW';

export interface AppSettings {
  namaPerusahaan: string;
  alamatBaris1: string;
  alamatBaris2: string;
  teleponFax: string;
  rekeningBankKwitansi: string;
  telahTerimaDari: string;
  emailFooterTT: string;
  kotaKwitansi: string;
  penandatanganKwitansi: string;
  daftarKolektor: string[];
  prefixKwitansi: string;
  counterKwitansi: number;
  counterTT: number;
  logoBase64?: string;
  printerKalibrasi: {
    ukuranKertas: 'PRS_5_5' | 'FULL_11' | 'A4';
    offsetAtasMm: number;
    offsetKiriMm: number;
    tinggiSetengahHalamanMm?: number;
    urutanCetakDuaDokumen?: PrintSequenceMode;
    tampilkanGarisBantuSobekan?: boolean;
    tampilkanLogoDotMatrix: boolean;
    modeCondensed80Col: boolean;
  };
}

export type ActiveTopTab = 'faktur' | 'cetak' | 'pengaturan';
