import React, { useMemo, useState, useEffect } from 'react';
import {
  Search,
  Plus,
  RefreshCw,
  Copy,
  MessageSquareShare,
  Printer,
  FileSpreadsheet,
  Check,
  Edit3,
  X,
  CheckCircle2,
  Clock,
  Send,
} from 'lucide-react';
import {
  AppSettings,
  CustomerMaster,
  InvoiceRecord,
  StatusFaktur,
} from '../types';
import {
  formatRupiah,
  formatTanggalIndo,
  getInfoHariIni,
  tambahHariKalender,
} from '../utils/terbilang';
import {
  copyTextSafe,
  parseSheetNumber,
  SheetWriteBackUpdate,
} from '../services/sheetsBridge';
import { IntakeModule } from './IntakeModule';

interface DataFakturModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  settings: AppSettings;
  sheetTabs: string[];
  activeSheetTab: string;
  isLoadingSheet: boolean;
  onSelectSheetTab: (tabName: string) => void;
  onRefreshSheet: () => void;
  onAddInvoices: (newInvoices: InvoiceRecord[]) => void;
  onUpdateInvoicesAndWriteBack: (
    updated: InvoiceRecord[],
    sheetUpdates: SheetWriteBackUpdate[]
  ) => void;
  onSendToPrint: (invoiceIds: string[]) => void;
  onSendToOnlineTF?: (invoice: InvoiceRecord) => void;
  onSelectInvoice: (inv: InvoiceRecord) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type PrintFilterStatus = 'ALL' | 'BELUM_KWITANSI' | 'SUDAH_CETAK';

export const DataFakturModule: React.FC<DataFakturModuleProps> = ({
  invoices,
  customers,
  settings,
  sheetTabs,
  activeSheetTab,
  isLoadingSheet,
  onSelectSheetTab,
  onRefreshSheet,
  onAddInvoices,
  onUpdateInvoicesAndWriteBack,
  onSendToPrint,
  onSendToOnlineTF,
  onSelectInvoice,
  onNotify,
}) => {
  const { ymd, namaHari } = getInfoHariIni();

  // Filter & Pencarian
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterCollector, setFilterCollector] = useState<string>('ALL');
  const [filterTglDibawa, setFilterTglDibawa] = useState<string>('');
  const [filterPrintStatus, setFilterPrintStatus] = useState<PrintFilterStatus>('ALL');
  const [sortOrder, setSortOrder] = useState<'NEWEST_FIRST' | 'OLDEST_FIRST'>('NEWEST_FIRST');
  const [showAddModal, setShowAddModal] = useState<boolean>(false);

  // Pilihan Checkbox & Floating Action Bar
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  // Inline Quick Edit Nominal
  const [editingNominalId, setEditingNominalId] = useState<string | null>(null);
  const [tempNominalText, setTempNominalText] = useState<string>('');

  // Modal Update Hasil (Floating Action Bar -> writeBack ke Sheets)
  const [showUpdateHasilModal, setShowUpdateHasilModal] = useState<boolean>(false);
  const [hasilStatus, setHasilStatus] = useState<'Berhasil TF' | 'Pending' | ''>('');
  const [hasilCatatan, setHasilCatatan] = useState<string>('');
  const [hasilKolektor, setHasilKolektor] = useState<string>('');
  const [hasilTglDibawa, setHasilTglDibawa] = useState<string>('');

  // Modal Cetak Manifest Kolektor
  const [showManifestModal, setShowManifestModal] = useState<boolean>(false);

  // Bersihkan ID tercentang yang sudah tidak ada ketika berganti tab atau data disinkronkan
  useEffect(() => {
    setCheckedIds((prev) => {
      if (prev.size === 0) return prev;
      const validSet = new Set(invoices.map((i) => i.id));
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validSet.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [invoices, activeSheetTab]);

  const customerMap = useMemo(() => {
    const m = new Map<string, CustomerMaster>();
    customers.forEach((c) => {
      m.set(c.id, c);
      m.set(c.namaPelanggan.toUpperCase().trim(), c);
    });
    return m;
  }, [customers]);

  // Daftar Kolektor unik yang otomatis terisi dari data tab yang aktif + default kolektor
  const availableCollectors = useMemo(() => {
    const set = new Set<string>(settings.daftarKolektor);
    invoices.forEach((i) => {
      if (i.kolektor && i.kolektor.trim()) set.add(i.kolektor.trim());
    });
    return Array.from(set);
  }, [invoices, settings.daftarKolektor]);

  // Daftar Tanggal Dibawa unik di tab aktif (diurutkan dari tanggal terbaru)
  const availableTglDibawaList = useMemo(() => {
    const counts = new Map<string, number>();
    invoices.forEach((inv) => {
      if (inv.tanggalDibawa) {
        counts.set(inv.tanggalDibawa, (counts.get(inv.tanggalDibawa) || 0) + 1);
      }
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 8);
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const matches = invoices.filter((inv) => {
      if (filterCollector !== 'ALL' && inv.kolektor !== filterCollector) {
        return false;
      }
      if (filterTglDibawa && inv.tanggalDibawa !== filterTglDibawa) {
        return false;
      }
      if (filterPrintStatus === 'BELUM_KWITANSI' && inv.noKwitansi) {
        return false;
      }
      if (filterPrintStatus === 'SUDAH_CETAK' && !inv.noKwitansi) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const last5 = inv.noFaktur.slice(-5).toLowerCase();
        const noUrutStr = String(inv.noUrut || '').toLowerCase();
        const match =
          last5.includes(q) ||
          noUrutStr === q ||
          inv.noFaktur.toLowerCase().includes(q) ||
          inv.namaPelanggan.toLowerCase().includes(q) ||
          (inv.catatan || '').toLowerCase().includes(q) ||
          (inv.noKwitansi || '').toLowerCase().includes(q) ||
          (inv.noTandaTerima || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });

    return [...matches].sort((a, b) => {
      const idxA = a.rowIndex ?? a.noUrut ?? 0;
      const idxB = b.rowIndex ?? b.noUrut ?? 0;
      return sortOrder === 'NEWEST_FIRST' ? idxB - idxA : idxA - idxB;
    });
  }, [
    invoices,
    filterCollector,
    filterTglDibawa,
    filterPrintStatus,
    searchQuery,
    sortOrder,
  ]);

  const summaryStats = useMemo(() => {
    const totalNilai = filteredInvoices.reduce((s, i) => s + (i.nominal || 0), 0);
    const sudahKwitansi = filteredInvoices.filter((i) => Boolean(i.noKwitansi)).length;
    const belumKwitansi = filteredInvoices.length - sudahKwitansi;
    return {
      totalBaris: filteredInvoices.length,
      totalNilai,
      sudahKwitansi,
      belumKwitansi,
    };
  }, [filteredInvoices]);

  const selectedInvoices = useMemo(
    () => filteredInvoices.filter((i) => checkedIds.has(i.id)),
    [filteredInvoices, checkedIds]
  );

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCheckAll = () => {
    if (
      selectedInvoices.length === filteredInvoices.length &&
      filteredInvoices.length > 0
    ) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(filteredInvoices.map((i) => i.id)));
    }
  };

  // Simpan Edit Cepat Nominal & WriteBack ke Sheets
  const handleSaveInlineNominal = (inv: InvoiceRecord) => {
    if (!tempNominalText.trim()) {
      setEditingNominalId(null);
      setTempNominalText('');
      return;
    }
    const newNom = parseSheetNumber(tempNominalText);
    if (newNom <= 0) {
      onNotify('Nominal harus lebih besar dari Rp 0.');
      return;
    }
    const updated: InvoiceRecord = {
      ...inv,
      nominal: newNom,
      timeline: [
        ...inv.timeline,
        {
          timestamp: new Date().toISOString(),
          aksi: `Nominal diperbarui menjadi ${formatRupiah(newNom)}`,
        },
      ],
    };
    onUpdateInvoicesAndWriteBack(
      [updated],
      [
        {
          rowIndex: inv.rowIndex,
          sheetName: inv.sheetName || activeSheetTab,
          noFaktur: inv.noFaktur,
          nominal: newNom,
        },
      ]
    );
    setEditingNominalId(null);
    setTempNominalText('');
  };

  // Floating Action 1: Salin 5 Digit (, )
  const handleCopy5Digits = async () => {
    if (selectedInvoices.length === 0) return;
    const digits = selectedInvoices.map((i) => i.noFaktur.trim().slice(-5)).join(', ');
    await copyTextSafe(digits);
    onNotify(`5 Digit Tersalin (${selectedInvoices.length} faktur): ${digits}`);
  };

  // Floating Action 2: Salin WA Kolektor
  const handleCopyWAKolektor = async () => {
    if (selectedInvoices.length === 0) return;
    const grouped = new Map<string, InvoiceRecord[]>();
    selectedInvoices.forEach((inv) => {
      const arr = grouped.get(inv.namaPelanggan) || [];
      arr.push(inv);
      grouped.set(inv.namaPelanggan, arr);
    });

    const uniqueCollectors = Array.from(
      new Set(selectedInvoices.map((i) => i.kolektor || 'Kolektor'))
    );
    const namaKol =
      filterCollector !== 'ALL'
        ? filterCollector
        : uniqueCollectors.join(', ');

    const lines: string[] = [];
    lines.push(`*DAFTAR TUGAS KOLEKTOR — ${settings.namaPerusahaan}*`);
    lines.push(`Tab Bulan : ${activeSheetTab}`);
    lines.push(`Kolektor  : *${namaKol}* | Tgl: ${formatTanggalIndo(ymd)}`);
    lines.push(`Total     : ${selectedInvoices.length} Faktur (${grouped.size} Pelanggan)`);
    lines.push(`-----------------------------------------`);

    let idx = 1;
    grouped.forEach((list, pt) => {
      const sub = list.reduce((s, i) => s + i.nominal, 0);
      const d5 = list.map((i) => i.noFaktur.slice(-5)).join(', ');
      const kolLabel =
        uniqueCollectors.length > 1 ? ` - PIC: ${list[0].kolektor}` : '';
      lines.push(`${idx}. *${pt}* (${list[0].tipeKegiatan}${kolLabel})`);
      lines.push(`   • ${list.length} Faktur [${d5}] = ${formatRupiah(sub)}`);
      idx++;
    });

    await copyTextSafe(lines.join('\n'));
    onNotify(`Daftar Tugas WhatsApp (${grouped.size} PT) disalin ke clipboard!`);
  };

  // Floating Action 4: Update Hasil Massal & WriteBack ke Sheets
  const handleConfirmUpdateHasil = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedInvoices.length === 0) return;
    if (!hasilStatus) {
      onNotify('Pilih status hasil Tukar Faktur terlebih dahulu (Berhasil TF atau Pending).');
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedRecords: InvoiceRecord[] = [];
    const sheetUpdates: SheetWriteBackUpdate[] = [];

    selectedInvoices.forEach((inv) => {
      const cust = customerMap.get(inv.namaPelanggan.toUpperCase().trim());
      const topHari = cust ? cust.topHari : 30;
      const nextStatus: StatusFaktur = hasilStatus;
      const jt =
        nextStatus === 'Berhasil TF' ? tambahHariKalender(ymd, topHari) : inv.tanggalJatuhTempo;

      const preservedTglDibawa = hasilTglDibawa.trim()
        ? hasilTglDibawa.trim()
        : inv.tanggalDibawa;

      const nextInv: InvoiceRecord = {
        ...inv,
        status: nextStatus,
        kolektor: hasilKolektor || inv.kolektor,
        tanggalDibawa: preservedTglDibawa,
        tanggalBerhasilTF: nextStatus === 'Berhasil TF' ? ymd : inv.tanggalBerhasilTF,
        tanggalJatuhTempo: jt,
        alasanPending: nextStatus === 'Pending' ? hasilCatatan : undefined,
        catatan: hasilCatatan || inv.catatan,
        timeline: [
          ...inv.timeline,
          {
            timestamp: nowIso,
            aksi: `Update Hasil: ${nextStatus}${hasilCatatan ? ` (${hasilCatatan})` : ''}`,
          },
        ],
      };

      updatedRecords.push(nextInv);
      sheetUpdates.push({
        rowIndex: inv.rowIndex,
        sheetName: inv.sheetName || activeSheetTab,
        noFaktur: inv.noFaktur,
        status: nextStatus,
        hasil: hasilCatatan ? `${nextStatus} - ${hasilCatatan}` : nextStatus,
        kolektor: nextInv.kolektor,
        tanggalDibawa: nextInv.tanggalDibawa,
        tanggalBerhasilTF: nextInv.tanggalBerhasilTF,
        tanggalJatuhTempo: nextInv.tanggalJatuhTempo,
        alasanPending: nextInv.alasanPending,
        catatan: nextInv.catatan,
      });
    });

    onUpdateInvoicesAndWriteBack(updatedRecords, sheetUpdates);
    setShowUpdateHasilModal(false);
    setHasilStatus('');
    setHasilCatatan('');
    setHasilTglDibawa('');
  };

  return (
    <div className="space-y-5 pb-28">
      {/* APPLE PRO BENTO KPI SUMMARY GRID (Dominant Black #1D1D1F & Gray #F5F5F7 Accents) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 no-print">
        <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.12] p-5 shadow-[0_2px_10px_rgba(29,29,31,0.03)]">
          <div className="text-[12px] font-medium text-[#1D1D1F]/65">
            Faktur Terfilter ({activeSheetTab})
          </div>
          <div className="mt-1.5 text-2xl sm:text-[28px] font-semibold tracking-[-0.03em] text-[#1D1D1F] tabular-nums">
            {summaryStats.totalBaris}
          </div>
        </div>

        <div className="bg-[#1D1D1F] text-[#FFFFFF] rounded-2xl border border-[#1D1D1F] p-5 shadow-[0_6px_20px_rgba(29,29,31,0.14)]">
          <div className="text-[12px] font-medium text-[#F5F5F7]/70">
            Total Nilai Faktur
          </div>
          <div className="mt-1.5 text-xl sm:text-[26px] font-semibold tracking-[-0.03em] text-[#FFFFFF] tabular-nums truncate">
            {formatRupiah(summaryStats.totalNilai)}
          </div>
        </div>

        <div className="bg-[#1D1D1F]/[0.06] rounded-2xl border border-[#1D1D1F]/[0.14] p-5">
          <div className="text-[12px] font-medium text-[#1D1D1F]/70">
            Sudah Cetak Kwitansi
          </div>
          <div className="mt-1.5 text-2xl sm:text-[28px] font-semibold tracking-[-0.03em] text-[#0066CC] tabular-nums">
            {summaryStats.sudahKwitansi}
          </div>
        </div>

        <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.12] p-5 shadow-[0_2px_10px_rgba(29,29,31,0.03)]">
          <div className="text-[12px] font-medium text-[#1D1D1F]/65">
            Belum Ada Kwitansi
          </div>
          <div className="mt-1.5 text-2xl sm:text-[28px] font-semibold tracking-[-0.03em] text-[#1D1D1F] tabular-nums">
            {summaryStats.belumKwitansi}
          </div>
        </div>
      </div>

      {/* APPLE PRO FILTER & ACTION BAR (Tonal Gray & Black Surfaces) */}
      <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.12] overflow-hidden no-print shadow-[0_2px_12px_rgba(29,29,31,0.03)]">
        {/* Top Dark/Gray Bar */}
        <div className="bg-[#1D1D1F]/[0.05] border-b border-[#1D1D1F]/[0.1] px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          {/* Kiri: Dropdown Pilih Tab Bulan + Refresh */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 bg-[#1D1D1F] text-[#FFFFFF] rounded-xl px-3.5 min-h-[38px] text-xs">
              <span className="text-[#F5F5F7]/70 font-medium text-[12px]">
                Tab Sheets:
              </span>
              <select
                aria-label="Pilih Tab Bulan Google Sheets"
                value={activeSheetTab}
                onChange={(e) => onSelectSheetTab(e.target.value)}
                className="font-semibold text-[#FFFFFF] bg-[#1D1D1F] focus:outline-none cursor-pointer"
              >
                {sheetTabs.map((tab) => (
                  <option key={tab} value={tab} className="bg-[#1D1D1F] text-[#FFFFFF]">
                    {tab}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onRefreshSheet}
              disabled={isLoadingSheet}
              className="px-3.5 min-h-[38px] rounded-xl text-[12px] font-medium text-[#1D1D1F] bg-[#FFFFFF] hover:bg-[#1D1D1F]/[0.08] border border-[#1D1D1F]/[0.14] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              title="Tarik ulang data dari Google Sheets"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#1D1D1F] ${isLoadingSheet ? 'animate-spin' : ''}`} />
              <span>{isLoadingSheet ? 'Menarik...' : 'Muat Ulang'}</span>
            </button>
          </div>

          {/* Kanan: Tombol + Tambah / Paste */}
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="px-4 min-h-[38px] text-[13px] font-medium text-[#FFFFFF] bg-[#0066CC] hover:bg-[#0066CC]/90 rounded-full flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all shadow-2xs"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah / Paste Faktur</span>
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5">
          {/* Baris Filter & Pencarian Cepat */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
            <div className="relative sm:col-span-2 lg:col-span-4">
              <Search className="w-4 h-4 text-[#1D1D1F]/60 absolute left-3.5 top-3 pointer-events-none" />
              <input
                type="text"
                aria-label="Cari nomor faktur, 5 digit terakhir, kwitansi, atau nama pelanggan"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari 5 digit (60477), Kwitansi, atau PT..."
                className="w-full pl-9 pr-8 min-h-[40px] rounded-xl text-xs bg-[#F5F5F7] focus:bg-[#FFFFFF] border border-[#1D1D1F]/[0.14] focus:border-[#1D1D1F] focus:ring-3 focus:ring-[#1D1D1F]/10 focus:outline-none transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Bersihkan pencarian"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-[#1D1D1F]/55 hover:text-[#1D1D1F] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="lg:col-span-2">
              <select
                aria-label="Filter Kolektor"
                value={filterCollector}
                onChange={(e) => setFilterCollector(e.target.value)}
                className="w-full px-3 min-h-[40px] rounded-xl text-xs bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] font-medium text-[#1D1D1F] focus:outline-none focus:border-[#1D1D1F]"
              >
                <option value="ALL">Semua Kolektor</option>
                {availableCollectors.map((k) => (
                  <option key={k} value={k}>
                    Kolektor: {k}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 lg:col-span-2">
              <input
                type="date"
                aria-label="Filter Tanggal Dibawa"
                value={filterTglDibawa}
                onChange={(e) => setFilterTglDibawa(e.target.value)}
                title="Filter Tanggal Dibawa"
                className="w-full px-3 min-h-[40px] rounded-xl text-xs font-mono bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] text-[#1D1D1F] focus:outline-none focus:border-[#1D1D1F]"
              />
              {filterTglDibawa && (
                <button
                  type="button"
                  onClick={() => setFilterTglDibawa('')}
                  className="text-[11px] font-semibold text-[#1D1D1F] hover:underline shrink-0 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="lg:col-span-2">
              <select
                aria-label="Filter Status Cetak Kwitansi"
                value={filterPrintStatus}
                onChange={(e) => setFilterPrintStatus(e.target.value as PrintFilterStatus)}
                className="w-full px-3 min-h-[40px] rounded-xl text-xs bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] font-medium text-[#1D1D1F] focus:outline-none focus:border-[#1D1D1F]"
              >
                <option value="ALL">Semua Kwitansi</option>
                <option value="BELUM_KWITANSI">Belum Kwitansi</option>
                <option value="SUDAH_CETAK">Sudah Kwitansi</option>
              </select>
            </div>

            <div className="lg:col-span-2">
              <button
                type="button"
                onClick={() =>
                  setSortOrder((prev) =>
                    prev === 'NEWEST_FIRST' ? 'OLDEST_FIRST' : 'NEWEST_FIRST'
                  )
                }
                className="w-full px-3 min-h-[40px] rounded-xl text-xs bg-[#1D1D1F]/[0.07] hover:bg-[#1D1D1F]/[0.12] border border-[#1D1D1F]/[0.14] font-medium text-[#1D1D1F] cursor-pointer truncate transition-colors"
                title="Ubah urutan baris tabel (Baris Bawah/Terbaru vs Baris Atas/Awal)"
              >
                {sortOrder === 'NEWEST_FIRST'
                  ? 'Urutan: Terbaru (Bawah → Atas)'
                  : 'Urutan: Awal (Atas → Bawah)'}
              </button>
            </div>
          </div>

          {/* Filter Cepat Tanggal Dibawa */}
          {availableTglDibawaList.length > 0 && (
            <div className="pt-3 border-t border-[#1D1D1F]/[0.08] flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[#1D1D1F]/70 mr-1">
                Tgl Dibawa:
              </span>
              <button
                type="button"
                onClick={() => setFilterTglDibawa('')}
                className={`px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                  filterTglDibawa === ''
                    ? 'bg-[#1D1D1F] text-[#FFFFFF]'
                    : 'bg-[#F5F5F7] text-[#1D1D1F] border border-[#1D1D1F]/[0.1] hover:bg-[#1D1D1F]/[0.08]'
                }`}
              >
                Semua ({invoices.length})
              </button>
              {availableTglDibawaList.map(([tgl, count]) => (
                <button
                  key={tgl}
                  type="button"
                  onClick={() =>
                    setFilterTglDibawa((prev) => (prev === tgl ? '' : tgl))
                  }
                  className={`px-3 py-1.5 rounded-full text-xs font-medium font-mono cursor-pointer transition-all ${
                    filterTglDibawa === tgl
                      ? 'bg-[#1D1D1F] text-[#FFFFFF] ring-2 ring-[#0066CC]'
                      : 'bg-[#F5F5F7] text-[#1D1D1F] border border-[#1D1D1F]/[0.1] hover:bg-[#1D1D1F]/[0.08]'
                  }`}
                >
                  {formatTanggalIndo(tgl)} ({count})
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* DESKTOP VIEW: APPLE PRO DATA TABLE WITH DARK #1D1D1F HEADER & GRAY #F5F5F7 STRIPING */}
      <div className="hidden md:block bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] overflow-hidden no-print shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1D1D1F] bg-[#1D1D1F] text-[11px] font-semibold text-[#F5F5F7]">
                <th className="py-3.5 px-4 w-10">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua faktur yang tampil"
                    checked={
                      filteredInvoices.length > 0 &&
                      selectedInvoices.length === filteredInvoices.length
                    }
                    onChange={toggleCheckAll}
                    className="w-4 h-4 accent-[#0066CC] rounded cursor-pointer"
                  />
                </th>
                <th className="py-3.5 px-2 w-14">No</th>
                <th className="py-3.5 px-3">Tgl &amp; No. Faktur</th>
                <th className="py-3.5 px-3">Nama Pelanggan · Jadwal TF</th>
                <th className="py-3.5 px-3 text-right">Nominal</th>
                <th className="py-3.5 px-3">Kolektor · Kegiatan</th>
                <th className="py-3.5 px-3">Tgl Dibawa</th>
                <th className="py-3.5 px-3">No. Kwitansi</th>
                <th className="py-3.5 px-4">Hasil / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D1D1F]/[0.08] text-xs">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-[#1D1D1F]/60 bg-[#F5F5F7]/50">
                    Tidak ada baris faktur yang cocok dengan filter di atas.
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv, rowIdx) => {
                  const isChecked = checkedIds.has(inv.id);
                  const cust = customerMap.get(inv.namaPelanggan.toUpperCase().trim());
                  const cocokHariIni = cust ? cust.hariTF.includes(namaHari) : false;
                  const prefix = inv.noFaktur.slice(0, -5);
                  const last5 = inv.noFaktur.slice(-5);
                  const isEditingNom = editingNominalId === inv.id;

                  return (
                    <tr
                      key={inv.id}
                      onClick={() => onSelectInvoice(inv)}
                      className={`group cursor-pointer transition-colors ${
                        isChecked
                          ? 'bg-[#1D1D1F]/[0.08]'
                          : rowIdx % 2 === 1
                          ? 'bg-[#F5F5F7]/75 hover:bg-[#1D1D1F]/[0.05]'
                          : 'bg-[#FFFFFF] hover:bg-[#1D1D1F]/[0.05]'
                      }`}
                    >
                      <td
                        className="py-3.5 px-4"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Pilih faktur ${inv.noFaktur}`}
                          checked={isChecked}
                          onChange={() => toggleCheck(inv.id)}
                          className="w-4 h-4 accent-[#0066CC] rounded cursor-pointer"
                        />
                      </td>

                      {/* Kolom A: No Urut di Google Sheets */}
                      <td className="py-3.5 px-2 font-mono font-medium text-[#1D1D1F]/65 tabular-nums whitespace-nowrap">
                        {inv.noUrut ?? (inv.rowIndex ? inv.rowIndex - 1 : '-')}
                      </td>

                      {/* Tgl Faktur & No Faktur */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className="font-mono text-[#1D1D1F] tabular-nums">
                          <span className="text-[#1D1D1F]/55">{prefix}</span>
                          <strong className="font-bold text-[#1D1D1F] bg-[#1D1D1F]/[0.08] px-1 py-0.5 rounded">
                            {last5}
                          </strong>
                        </div>
                        <div className="text-[11px] text-[#1D1D1F]/60 font-mono tabular-nums mt-0.5">
                          {formatTanggalIndo(inv.tglFaktur)}
                          {inv.rowIndex ? ` · Baris #${inv.rowIndex}` : ''}
                        </div>
                      </td>

                      {/* Nama Pelanggan + Catatan + Jadwal TF (Zero-Pill Static Metadata) */}
                      <td className="py-3.5 px-3">
                        <div className="font-semibold text-[13px] text-[#1D1D1F] tracking-[-0.01em]">
                          {inv.namaPelanggan}
                        </div>
                        {inv.catatan && (
                          <div className="text-[11px] font-medium text-[#1D1D1F]/75 mt-0.5">
                            Catatan: {inv.catatan}
                          </div>
                        )}
                        {cust ? (
                          <div className="text-[11px] text-[#1D1D1F]/60 mt-0.5">
                            <span
                              className={
                                cocokHariIni
                                  ? 'text-[#0066CC] font-semibold'
                                  : 'text-[#1D1D1F]/60'
                              }
                            >
                              Jadwal: {cust.hariTF.join(', ')}
                            </span>
                            {' · '}
                            <span>TOP: {cust.defaultSyarat}</span>
                            {' · '}
                            <span>KW: {cust.aturanKwitansi}</span>
                          </div>
                        ) : (
                          <div className="text-[11px] text-[#1D1D1F]/60">
                            Lokasi: {inv.asalLokasi}
                          </div>
                        )}
                      </td>

                      {/* Nominal */}
                      <td
                        className="py-3.5 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isEditingNom ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              aria-label={`Input nominal untuk faktur ${inv.noFaktur}`}
                              value={tempNominalText}
                              onChange={(e) => setTempNominalText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveInlineNominal(inv);
                                if (e.key === 'Escape') setEditingNominalId(null);
                              }}
                              placeholder="Rp..."
                              className="w-28 px-2.5 py-1 rounded-lg text-xs font-mono border border-[#1D1D1F] text-right bg-[#FFFFFF] focus:outline-none"
                            />
                            <button
                              type="button"
                              aria-label="Simpan nominal"
                              onClick={() => handleSaveInlineNominal(inv)}
                              className="p-1.5 rounded-lg bg-[#1D1D1F] text-[#FFFFFF] cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : inv.nominal <= 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNominalId(inv.id);
                              setTempNominalText('');
                            }}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#1D1D1F] bg-[#1D1D1F]/[0.08] hover:bg-[#1D1D1F]/[0.14] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Edit3 className="w-3 h-3" />
                            + Isi Nominal
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNominalId(inv.id);
                              setTempNominalText(String(inv.nominal));
                            }}
                            title="Klik untuk ubah nominal"
                            className="font-mono font-semibold text-[#1D1D1F] tabular-nums hover:text-[#0066CC] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <span>{formatRupiah(inv.nominal)}</span>
                            <Edit3 className="w-3 h-3 text-[#1D1D1F]/50 opacity-0 group-hover:opacity-100" />
                          </button>
                        )}
                      </td>

                      {/* Kolektor & Tipe Kegiatan */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className="font-medium text-[#1D1D1F]">{inv.kolektor}</div>
                        <div className="text-[11px] text-[#1D1D1F]/60">{inv.tipeKegiatan}</div>
                      </td>

                      {/* Tgl Dibawa */}
                      <td className="py-3.5 px-3 font-mono tabular-nums text-[#1D1D1F]/70 whitespace-nowrap">
                        {formatTanggalIndo(inv.tanggalDibawa)}
                      </td>

                      {/* No. Kwitansi */}
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        {inv.noKwitansi ? (
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#1D1D1F] bg-[#1D1D1F]/[0.07] px-2 py-0.5 rounded-md">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#0066CC]" />
                            {inv.noKwitansi}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-[#1D1D1F]/55">
                            <Clock className="w-3 h-3" />
                            Belum Cetak
                          </span>
                        )}
                      </td>

                      {/* Hasil / Status */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div
                              className={`font-semibold ${
                                inv.status === 'Berhasil TF'
                                  ? 'text-[#0066CC]'
                                  : 'text-[#1D1D1F]'
                              }`}
                            >
                              {inv.status}
                            </div>
                            {(inv.alasanPending || inv.catatan) && (
                              <div className="text-[11px] text-[#1D1D1F]/60 max-w-[160px] truncate">
                                {inv.alasanPending || inv.catatan}
                              </div>
                            )}
                          </div>
                          {onSendToOnlineTF && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSendToOnlineTF(inv);
                              }}
                              title="Proses Tukar Faktur Online"
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 cursor-pointer transition-all ${
                                cust?.metodeTF === 'TF Online' ||
                                /SAYUR|SEGARI/i.test(inv.namaPelanggan)
                                  ? 'bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 shadow-2xs'
                                  : 'bg-[#F5F5F7] text-[#1D1D1F]/75 border border-[#1D1D1F]/[0.12] hover:bg-[#1D1D1F] hover:text-[#FFFFFF]'
                              }`}
                            >
                              <Send className="w-3 h-3" />
                              <span>TF Online</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MOBILE VIEW: APPLE SQUIRCLE CARDS (< md) */}
      <div className="md:hidden space-y-2.5 no-print">
        <div className="bg-[#1D1D1F] text-[#FFFFFF] rounded-2xl px-4 py-3 flex items-center justify-between text-xs shadow-2xs">
          <label className="inline-flex items-center gap-2.5 font-medium text-[#FFFFFF] min-h-[36px] cursor-pointer">
            <input
              type="checkbox"
              checked={
                filteredInvoices.length > 0 &&
                selectedInvoices.length === filteredInvoices.length
              }
              onChange={toggleCheckAll}
              className="w-5 h-5 accent-[#0066CC] rounded"
            />
            <span>Pilih Semua ({filteredInvoices.length} Faktur)</span>
          </label>
          {selectedInvoices.length > 0 && (
            <span className="font-mono font-semibold text-[#F5F5F7]">
              {selectedInvoices.length} Terpilih
            </span>
          )}
        </div>

        {filteredInvoices.length === 0 ? (
          <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.12] p-8 text-center text-xs text-[#1D1D1F]/60">
            Tidak ada baris faktur yang cocok dengan filter di atas.
          </div>
        ) : (
          filteredInvoices.map((inv) => {
            const isChecked = checkedIds.has(inv.id);
            const prefix = inv.noFaktur.slice(0, -5);
            const last5 = inv.noFaktur.slice(-5);
            const isEditingNom = editingNominalId === inv.id;

            return (
              <div
                key={inv.id}
                className={`bg-[#FFFFFF] rounded-2xl border transition-all p-4 space-y-2.5 shadow-[0_2px_10px_rgba(29,29,31,0.03)] ${
                  isChecked
                    ? 'border-[#1D1D1F] bg-[#F5F5F7] ring-2 ring-[#1D1D1F]/15'
                    : 'border-[#1D1D1F]/[0.12]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleCheck(inv.id)}
                      className="w-5 h-5 mt-0.5 accent-[#0066CC] rounded shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#1D1D1F] leading-snug break-words">
                        {inv.namaPelanggan}
                      </div>
                      <div className="font-mono text-xs text-[#1D1D1F]/60 tabular-nums mt-0.5">
                        #{inv.noUrut ?? '-'} · {prefix}
                        <strong className="font-bold text-[#1D1D1F] bg-[#1D1D1F]/[0.08] px-1 rounded">
                          {last5}
                        </strong>
                      </div>
                    </div>
                  </label>

                  {/* Nominal atau Edit Nominal Mobile */}
                  <div className="text-right shrink-0">
                    {isEditingNom ? (
                      <div className="inline-flex items-center gap-1">
                        <input
                          type="text"
                          autoFocus
                          value={tempNominalText}
                          onChange={(e) => setTempNominalText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveInlineNominal(inv);
                            if (e.key === 'Escape') setEditingNominalId(null);
                          }}
                          placeholder="Rp..."
                          className="w-24 px-2 py-1 rounded-lg text-xs font-mono border border-[#1D1D1F] text-right bg-[#FFFFFF]"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveInlineNominal(inv)}
                          className="p-1.5 rounded-lg bg-[#1D1D1F] text-[#FFFFFF]"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNominalId(inv.id);
                          setTempNominalText(inv.nominal > 0 ? String(inv.nominal) : '');
                        }}
                        className={`font-mono text-xs font-semibold tabular-nums inline-flex items-center gap-1 px-2.5 py-1 rounded-lg ${
                          inv.nominal <= 0
                            ? 'bg-[#1D1D1F]/[0.08] text-[#1D1D1F]'
                            : 'text-[#1D1D1F] bg-[#F5F5F7] border border-[#1D1D1F]/[0.08]'
                        }`}
                      >
                        <span>
                          {inv.nominal <= 0 ? '+ Isi Nominal' : formatRupiah(inv.nominal)}
                        </span>
                        <Edit3 className="w-3 h-3 text-[#1D1D1F]/50" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Metadata Baris 2 (Zero-Pill Discipline) */}
                <div className="pl-8 text-[11px] text-[#1D1D1F]/65 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Tgl Faktur: {formatTanggalIndo(inv.tglFaktur)}</span>
                  <span>·</span>
                  <span>Kolektor: <strong className="text-[#1D1D1F]">{inv.kolektor}</strong></span>
                  <span>·</span>
                  <span>Dibawa: {formatTanggalIndo(inv.tanggalDibawa)}</span>
                </div>

                {/* Status Kwitansi & Tombol Cetak Cepat Mobile */}
                <div className="pl-8 pt-2.5 border-t border-[#1D1D1F]/[0.08] flex items-center justify-between gap-2 text-xs">
                  <div>
                    {inv.noKwitansi ? (
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#1D1D1F]">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#0066CC]" />
                        {inv.noKwitansi}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-[#1D1D1F]/55">
                        <Clock className="w-3.5 h-3.5" />
                        Belum Kwitansi
                      </span>
                    )}
                    <span className="mx-1.5 text-[#1D1D1F]/25">·</span>
                    <span
                      className={`font-semibold ${
                        inv.status === 'Berhasil TF'
                          ? 'text-[#0066CC]'
                          : 'text-[#1D1D1F]'
                      }`}
                    >
                      {inv.status}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onSendToOnlineTF && (
                      <button
                        type="button"
                        onClick={() => onSendToOnlineTF(inv)}
                        title="Proses Tukar Faktur Online"
                        className="px-3 py-1.5 min-h-[34px] rounded-full bg-[#0066CC] hover:bg-[#0066CC]/90 text-[#FFFFFF] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
                      >
                        <Send className="w-3 h-3" />
                        <span>TF Online</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSendToPrint([inv.id])}
                      className="px-3.5 py-1.5 min-h-[34px] rounded-full bg-[#1D1D1F] hover:bg-[#1D1D1F]/90 text-[#FFFFFF] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
                    >
                      <Printer className="w-3 h-3" />
                      <span>Cetak</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* APPLE MACOS FLOATING ACTION DOCK */}
      {selectedInvoices.length > 0 && (
        <div className="fixed bottom-17 md:bottom-5 left-3 right-3 z-40 max-w-5xl mx-auto bg-[#1D1D1F]/95 backdrop-blur-2xl saturate-180 text-[#FFFFFF] p-3.5 rounded-2xl shadow-[0_16px_40px_rgba(29,29,31,0.24)] border border-[#FFFFFF]/15 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-medium bg-[#FFFFFF]/10 rounded-xl px-3.5 py-1.5">
              {selectedInvoices.length} Faktur ·{' '}
              <span className="font-mono font-semibold text-[#FFFFFF] tabular-nums">
                {formatRupiah(selectedInvoices.reduce((s, i) => s + i.nominal, 0))}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setCheckedIds(new Set())}
              className="text-[#FFFFFF]/70 hover:text-[#FFFFFF] text-xs cursor-pointer transition-colors"
            >
              Batal Pilih
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleCopy5Digits}
              className="px-3 min-h-[36px] rounded-xl font-medium bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-[#FFFFFF]" />
              <span>Salin 5 Digit</span>
            </button>

            <button
              type="button"
              onClick={handleCopyWAKolektor}
              className="px-3 min-h-[36px] rounded-xl font-medium bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <MessageSquareShare className="w-3.5 h-3.5 text-[#FFFFFF]" />
              <span>Salin WA</span>
            </button>

            <button
              type="button"
              onClick={() => setShowManifestModal(true)}
              className="px-3 min-h-[36px] rounded-xl font-medium bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#FFFFFF]" />
              <span>Manifest</span>
            </button>

            <button
              type="button"
              onClick={() => setShowUpdateHasilModal(true)}
              className="px-3 min-h-[36px] rounded-xl font-medium bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-[#FFFFFF]" />
              <span>Update Hasil</span>
            </button>

            <button
              type="button"
              onClick={() => onSendToPrint(selectedInvoices.map((i) => i.id))}
              className="px-4 min-h-[36px] font-medium bg-[#0066CC] hover:bg-[#0066CC]/90 text-[#FFFFFF] rounded-full flex items-center gap-1.5 cursor-pointer transition-all shadow-sm"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak Kwitansi &amp; TT ({selectedInvoices.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* MODAL + TAMBAH / PASTE KE TAB SHEETS */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1D1F]/45 backdrop-blur-sm p-4 no-print">
          <div className="bg-[#FFFFFF] rounded-3xl border border-[#1D1D1F]/[0.08] max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-[0_24px_60px_rgba(29,29,31,0.18)]">
            <IntakeModule
              invoices={invoices}
              customers={customers}
              collectors={availableCollectors}
              activeSheetName={activeSheetTab}
              onAddInvoices={onAddInvoices}
              onClose={() => setShowAddModal(false)}
            />
          </div>
        </div>
      )}

      {/* MODAL UPDATE HASIL & WRITEBACK KE GOOGLE SHEETS */}
      {showUpdateHasilModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1D1F]/45 backdrop-blur-sm p-4 no-print">
          <form
            onSubmit={handleConfirmUpdateHasil}
            className="bg-[#FFFFFF] rounded-3xl border border-[#1D1D1F]/[0.08] max-w-md w-full p-6 space-y-4 shadow-[0_24px_60px_rgba(29,29,31,0.18)]"
          >
            <div className="flex items-center justify-between border-b border-[#1D1D1F]/[0.06] pb-3.5">
              <h3 className="text-base font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                Update Hasil ({selectedInvoices.length} Faktur)
              </h3>
              <button
                type="button"
                aria-label="Tutup modal update hasil"
                onClick={() => setShowUpdateHasilModal(false)}
                className="w-8 h-8 rounded-full bg-[#F5F5F7] hover:bg-[#1D1D1F]/[0.06] flex items-center justify-center text-[#1D1D1F]/60 hover:text-[#1D1D1F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                  Status / Hasil Tukar Faktur
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setHasilStatus('Berhasil TF')}
                    className={`py-2.5 px-3 rounded-xl font-medium border transition-all cursor-pointer ${
                      hasilStatus === 'Berhasil TF'
                        ? 'bg-[#0066CC] text-[#FFFFFF] border-[#0066CC]'
                        : 'bg-[#F5F5F7] text-[#1D1D1F] border-[#1D1D1F]/[0.08]'
                    }`}
                  >
                    Berhasil TF
                  </button>
                  <button
                    type="button"
                    onClick={() => setHasilStatus('Pending')}
                    className={`py-2.5 px-3 rounded-xl font-medium border transition-all cursor-pointer ${
                      hasilStatus === 'Pending'
                        ? 'bg-[#1D1D1F] text-[#FFFFFF] border-[#1D1D1F]'
                        : 'bg-[#F5F5F7] text-[#1D1D1F] border-[#1D1D1F]/[0.08]'
                    }`}
                  >
                    Pending / Kendala
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                  Catatan / Alasan Pending (Opsional)
                </label>
                <input
                  type="text"
                  value={hasilCatatan}
                  onChange={(e) => setHasilCatatan(e.target.value)}
                  placeholder="Misal: Kurang PO / Revisi Pajak / Sudah diterima Finance"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.08] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Ubah Kolektor
                  </label>
                  <select
                    value={hasilKolektor}
                    onChange={(e) => setHasilKolektor(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#1D1D1F]/[0.08] bg-[#F5F5F7]"
                  >
                    <option value="">-- Tetap --</option>
                    {availableCollectors.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Ubah Tgl Dibawa
                  </label>
                  <input
                    type="date"
                    value={hasilTglDibawa}
                    onChange={(e) => setHasilTglDibawa(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#1D1D1F]/[0.06] text-xs">
              <button
                type="button"
                onClick={() => setShowUpdateHasilModal(false)}
                className="px-4 py-2 rounded-full bg-[#F5F5F7] hover:bg-[#1D1D1F]/[0.06] font-medium text-[#1D1D1F] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!hasilStatus}
                className="px-5 py-2 rounded-full bg-[#0066CC] text-[#FFFFFF] font-medium hover:bg-[#0066CC]/90 disabled:opacity-40 cursor-pointer"
              >
                Simpan &amp; WriteBack
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL CETAK MANIFEST KELUAR KOLEKTOR */}
      {showManifestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1D1F]/45 backdrop-blur-sm p-4">
          <div className="bg-[#FFFFFF] rounded-3xl border border-[#1D1D1F]/[0.08] max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-[0_24px_60px_rgba(29,29,31,0.2)]">
            <div className="px-6 py-4 border-b border-[#1D1D1F]/[0.06] flex items-center justify-between bg-[#F5F5F7]/80 no-print">
              <h3 className="text-base font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                Pratinjau Manifest Keluar Kolektor ({selectedInvoices.length} Faktur)
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    window.focus();
                    window.print();
                  }}
                  className="px-4 py-2 rounded-full text-xs font-medium text-[#FFFFFF] bg-[#0066CC] hover:bg-[#0066CC]/90 flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak Manifest Sekarang
                </button>
                <button
                  type="button"
                  aria-label="Tutup pratinjau manifest"
                  onClick={() => setShowManifestModal(false)}
                  className="w-8 h-8 rounded-full bg-[#FFFFFF] hover:bg-[#1D1D1F]/[0.06] flex items-center justify-center text-[#1D1D1F]/60 hover:text-[#1D1D1F] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto print-only-root dot-matrix-sheet">
              <div className="border-2 border-black p-5">
                <div className="flex justify-between items-start border-b border-black pb-3 mb-3">
                  <div>
                    <div className="text-base font-bold">{settings.namaPerusahaan}</div>
                    <div className="text-xs font-bold">
                      MANIFEST DAFTAR KELUAR FAKTUR KOLEKTOR ({activeSheetTab})
                    </div>
                  </div>
                  <div className="text-right text-xs font-mono">
                    <div>Tanggal Cetak : {formatTanggalIndo(ymd)}</div>
                  </div>
                </div>

                <table className="w-full text-xs border-collapse border border-black">
                  <thead>
                    <tr className="border-b border-black">
                      <th className="border border-black py-1.5 px-2 text-left w-10">No</th>
                      <th className="border border-black py-1.5 px-2 text-left">Tgl Faktur</th>
                      <th className="border border-black py-1.5 px-2 text-left">No Faktur</th>
                      <th className="border border-black py-1.5 px-2 text-left">Pelanggan</th>
                      <th className="border border-black py-1.5 px-2 text-right">Nilai</th>
                      <th className="border border-black py-1.5 px-2 text-left">Dibawa</th>
                      <th className="border border-black py-1.5 px-2 text-left">Kolektor</th>
                      <th className="border border-black py-1.5 px-2 text-center w-20">Paraf</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedInvoices.map((inv, idx) => (
                      <tr key={inv.id} className="border-b border-black">
                        <td className="border border-black py-1 px-2 font-mono">{idx + 1}.</td>
                        <td className="border border-black py-1 px-2 font-mono">
                          {formatTanggalIndo(inv.tglFaktur)}
                        </td>
                        <td className="border border-black py-1 px-2 font-mono font-bold">
                          {inv.noFaktur}
                        </td>
                        <td className="border border-black py-1 px-2 font-bold">
                          {inv.namaPelanggan}
                        </td>
                        <td className="border border-black py-1 px-2 text-right font-mono">
                          {formatRupiah(inv.nominal)}
                        </td>
                        <td className="border border-black py-1 px-2 font-mono">
                          {formatTanggalIndo(inv.tanggalDibawa || ymd)}
                        </td>
                        <td className="border border-black py-1 px-2">{inv.kolektor}</td>
                        <td className="border border-black py-1 px-2 text-center">[ &nbsp; ]</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold">
                      <td colSpan={4} className="border border-black py-1.5 px-2 text-right">
                        TOTAL ({selectedInvoices.length} Faktur) :
                      </td>
                      <td className="border border-black py-1.5 px-2 text-right font-mono">
                        {formatRupiah(
                          selectedInvoices.reduce((s, i) => s + i.nominal, 0)
                        )}
                      </td>
                      <td colSpan={3} className="border border-black"></td>
                    </tr>
                  </tfoot>
                </table>

                <div className="grid grid-cols-2 gap-8 mt-6 text-xs text-center">
                  <div>
                    <div className="font-bold underline">Diserahkan Oleh (Staff AR)</div>
                    <div className="h-14"></div>
                    <div>(.......................................)</div>
                  </div>
                  <div>
                    <div className="font-bold underline">Diterima Oleh (Kolektor)</div>
                    <div className="h-14"></div>
                    <div>(.......................................)</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
