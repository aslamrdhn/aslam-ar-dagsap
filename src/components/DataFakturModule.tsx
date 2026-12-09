import React, { useMemo, useState } from 'react';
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
  onSelectInvoice: (inv: InvoiceRecord) => void;
  onNotify: (msg: string) => void;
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
  onSelectInvoice,
  onNotify,
}) => {
  const { ymd, namaHari } = getInfoHariIni();

  // Toolbar Atas (1 Baris Rapi)
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterCollector, setFilterCollector] = useState<string>('ALL');
  const [filterTglDibawa, setFilterTglDibawa] = useState<string>('');
  const [filterPrintStatus, setFilterPrintStatus] = useState<PrintFilterStatus>('ALL');
  const [sortOrder, setSortOrder] = useState<'NEWEST_FIRST' | 'OLDEST_FIRST'>('NEWEST_FIRST');
  const [showAddModal, setShowAddModal] = useState<boolean>(false);

  // Pilihan Checkbox & Floating Action Bar
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  // Inline Quick Edit Nominal (khusus jika nominal = 0 atau klik edit nominal)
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

  // Daftar Tanggal Dibawa unik di tab aktif (diurutkan dari tanggal terbaru seperti 10 Des 2026 & 09 Des 2026)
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
      // Filter Kolektor
      if (filterCollector !== 'ALL' && inv.kolektor !== filterCollector) {
        return false;
      }
      // Filter Tanggal Dibawa
      if (filterTglDibawa && inv.tanggalDibawa !== filterTglDibawa) {
        return false;
      }
      // Filter Status Cetak Kwitansi
      if (filterPrintStatus === 'BELUM_KWITANSI' && inv.noKwitansi) {
        return false;
      }
      if (filterPrintStatus === 'SUDAH_CETAK' && !inv.noKwitansi) {
        return false;
      }
      // Kotak Cari Cepat (5 digit terakhir noFaktur, noUrut, noKwitansi, catatan, atau nama pelanggan)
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

  // Simpan Edit Cepat Nominal & WriteBack ke Sheets (Tolak input kosong atau <= 0 agar tidak menimpa jadi Rp 0)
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

  // Floating Action 2: Salin WA Kolektor (Mendukung multi-kolektor)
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

      // Jangan timpa tanggalDibawa lama jika user tidak mengisi hasilTglDibawa baru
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
    <div className="space-y-4 pb-24">
      {/* TOOLBAR ATAS (1 BARIS RAPI) */}
      <div className="bg-white p-3.5 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2.5 no-print">
        {/* Kiri: Dropdown Pilih Tab Bulan + Refresh */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1.5 bg-slate-100 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs">
            <span className="text-slate-500 font-semibold">Tab Bulan:</span>
            <select
              value={activeSheetTab}
              onChange={(e) => onSelectSheetTab(e.target.value)}
              className="font-bold text-slate-900 bg-transparent focus:outline-none"
            >
              {sheetTabs.map((tab) => (
                <option key={tab} value={tab}>
                  {tab}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onRefreshSheet}
            disabled={isLoadingSheet}
            className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg flex items-center gap-1 transition-colors"
            title="Tarik ulang data dari Google Sheets"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSheet ? 'animate-spin' : ''}`} />
            <span>{isLoadingSheet ? 'Menarik...' : 'Refresh'}</span>
          </button>
        </div>

        {/* Tengah: Kotak Cari Cepat 5 Digit + Filter Kolektor + Tgl Dibawa + Status Cetak */}
        <div className="flex flex-wrap items-center gap-2 flex-1 justify-center">
          <div className="relative flex-1 min-w-[210px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari 5 digit (60477), Kwitansi, PT..."
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={filterCollector}
            onChange={(e) => setFilterCollector(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-800"
          >
            <option value="ALL">Semua Kolektor</option>
            {availableCollectors.map((k) => (
              <option key={k} value={k}>
                Kolektor: {k}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={filterTglDibawa}
            onChange={(e) => setFilterTglDibawa(e.target.value)}
            title="Filter Tanggal Dibawa"
            className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-800"
          />
          {filterTglDibawa && (
            <button
              type="button"
              onClick={() => setFilterTglDibawa('')}
              className="text-[11px] text-slate-500 hover:text-slate-900 underline"
            >
              Reset Tgl
            </button>
          )}

          <select
            value={filterPrintStatus}
            onChange={(e) => setFilterPrintStatus(e.target.value as PrintFilterStatus)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-800"
          >
            <option value="ALL">Semua Status Kwitansi</option>
            <option value="BELUM_KWITANSI">Belum Ada Kwitansi</option>
            <option value="SUDAH_CETAK">Sudah Cetak Kwitansi</option>
          </select>

          <button
            type="button"
            onClick={() =>
              setSortOrder((prev) =>
                prev === 'NEWEST_FIRST' ? 'OLDEST_FIRST' : 'NEWEST_FIRST'
              )
            }
            className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg font-semibold text-slate-800 cursor-pointer"
            title="Ubah urutan baris tabel (Baris Bawah/Terbaru vs Baris Atas/Awal)"
          >
            {sortOrder === 'NEWEST_FIRST'
              ? 'Urutan: Baris Terbaru (Bawah → Atas)'
              : 'Urutan: Baris Awal (Atas → Bawah)'}
          </button>
        </div>

        {/* Kanan: Tombol + Tambah / Paste */}
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          + Tambah / Paste
        </button>
      </div>

      {/* BARIS FILTER CEPAT TANGGAL DIBAWA (TERMASUK RABU 09 DES & KAMIS 10 DES 2026) */}
      {availableTglDibawaList.length > 0 && (
        <div className="bg-white px-3.5 py-2 border border-slate-200 rounded-lg flex flex-wrap items-center gap-1.5 no-print">
          <span className="text-[11px] font-bold text-slate-500 mr-1">
            Filter Cepat Tgl Dibawa:
          </span>
          <button
            type="button"
            onClick={() => setFilterTglDibawa('')}
            className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
              filterTglDibawa === ''
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
              className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                filterTglDibawa === tgl
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {formatTanggalIndo(tgl)} ({count})
            </button>
          ))}
        </div>
      )}

      {/* TABEL DATA PADAT & JELAS (tabular-nums) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3 w-9">
                  <input
                    type="checkbox"
                    checked={
                      filteredInvoices.length > 0 &&
                      selectedInvoices.length === filteredInvoices.length
                    }
                    onChange={toggleCheckAll}
                    className="rounded border-slate-300"
                  />
                </th>
                <th className="py-2.5 px-2 w-14">No</th>
                <th className="py-2.5 px-3">Tgl Faktur &amp; No Faktur</th>
                <th className="py-2.5 px-3">Nama Pelanggan (+ Jadwal TF)</th>
                <th className="py-2.5 px-3 text-right">Nominal</th>
                <th className="py-2.5 px-3">Kolektor &amp; Kegiatan</th>
                <th className="py-2.5 px-3">Tgl Dibawa</th>
                <th className="py-2.5 px-3">No. Kwitansi</th>
                <th className="py-2.5 px-3">Hasil / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    Tidak ada baris faktur yang cocok dengan filter di atas.
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => {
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
                      className={`cursor-pointer transition-colors ${
                        isChecked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td
                        className="py-2.5 px-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleCheck(inv.id)}
                          className="rounded border-slate-300"
                        />
                      </td>

                      {/* Kolom A: No Urut di Google Sheets (275..298) */}
                      <td className="py-2.5 px-2 font-mono font-bold text-slate-700 tabular-nums whitespace-nowrap">
                        {inv.noUrut ?? (inv.rowIndex ? inv.rowIndex - 1 : '-')}
                      </td>

                      {/* Tgl Faktur & No Faktur */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono text-slate-900 tabular-nums">
                          <span className="text-slate-500">{prefix}</span>
                          <strong className="font-bold text-slate-950">{last5}</strong>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {formatTanggalIndo(inv.tglFaktur)}
                          {inv.rowIndex ? ` · Baris #${inv.rowIndex}` : ''}
                        </div>
                      </td>

                      {/* Nama Pelanggan + Catatan Kolom E + Info Jadwal TF dari Master */}
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">
                            {inv.namaPelanggan}
                          </span>
                          {inv.catatan && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-semibold">
                              {inv.catatan}
                            </span>
                          )}
                        </div>
                        {cust ? (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            <span
                              className={
                                cocokHariIni
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-slate-600'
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
                          <div className="text-[11px] text-slate-400">
                            {inv.asalLokasi}
                          </div>
                        )}
                      </td>

                      {/* Nominal (Klik cepat jika nominal = 0 atau ingin edit) */}
                      <td
                        className="py-2.5 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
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
                              className="w-28 px-2 py-1 text-xs font-mono border border-blue-500 rounded text-right"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveInlineNominal(inv)}
                              className="p-1 bg-emerald-600 text-white rounded"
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
                            className="px-2.5 py-1 text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" />
                            + Isi Nominal
                          </button>
                        ) : (
                          <div
                            onClick={() => {
                              setEditingNominalId(inv.id);
                              setTempNominalText(String(inv.nominal));
                            }}
                            title="Klik untuk ubah nominal"
                            className="font-mono font-bold text-slate-900 tabular-nums hover:text-blue-700 inline-flex items-center gap-1"
                          >
                            <span>{formatRupiah(inv.nominal)}</span>
                            <Edit3 className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100" />
                          </div>
                        )}
                      </td>

                      {/* Kolektor & Tipe Kegiatan */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{inv.kolektor}</div>
                        <div className="text-[11px] text-slate-500">{inv.tipeKegiatan}</div>
                      </td>

                      {/* Tgl Dibawa */}
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatTanggalIndo(inv.tanggalDibawa)}
                      </td>

                      {/* No. Kwitansi (Hijau jika sudah terisi, Abu-abu jika kosong) */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {inv.noKwitansi ? (
                          <span className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {inv.noKwitansi}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-slate-400">
                            <Clock className="w-3 h-3" />
                            Belum Cetak
                          </span>
                        )}
                      </td>

                      {/* Hasil / Status */}
                      <td className="py-2.5 px-3">
                        <div
                          className={`font-bold ${
                            inv.status === 'Berhasil TF'
                              ? 'text-emerald-700'
                              : inv.status === 'Pending'
                              ? 'text-rose-700'
                              : 'text-slate-800'
                          }`}
                        >
                          {inv.status}
                        </div>
                        {(inv.alasanPending || inv.catatan) && (
                          <div className="text-[11px] text-slate-500 max-w-[180px] truncate">
                            {inv.alasanPending || inv.catatan}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* FLOATING ACTION BAR (MUNCUL OTOMATIS SAAT >= 1 FAKTUR DICENTANG) */}
      {selectedInvoices.length > 0 && (
        <div className="fixed bottom-4 left-4 right-4 z-40 max-w-6xl mx-auto bg-slate-900 text-white p-3.5 rounded-xl shadow-2xl border border-slate-700 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-md">
              {selectedInvoices.length} Faktur ·{' '}
              <span className="font-mono text-emerald-400">
                {formatRupiah(selectedInvoices.reduce((s, i) => s + i.nominal, 0))}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setCheckedIds(new Set())}
              className="text-slate-400 hover:text-white underline text-[11px]"
            >
              Batal Pilih
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleCopy5Digits}
              className="px-3 py-2 font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-400" />
              Salin 5 Digit
            </button>

            <button
              type="button"
              onClick={handleCopyWAKolektor}
              className="px-3 py-2 font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg flex items-center gap-1.5"
            >
              <MessageSquareShare className="w-3.5 h-3.5 text-amber-400" />
              Salin WA Kolektor
            </button>

            <button
              type="button"
              onClick={() => setShowManifestModal(true)}
              className="px-3 py-2 font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400" />
              Cetak Manifest
            </button>

            <button
              type="button"
              onClick={() => setShowUpdateHasilModal(true)}
              className="px-3 py-2 font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Update Hasil
            </button>

            <button
              type="button"
              onClick={() => onSendToPrint(selectedInvoices.map((i) => i.id))}
              className="px-4 py-2 font-bold bg-blue-600 hover:bg-blue-500 text-white rounded-lg flex items-center gap-1.5 shadow-md"
            >
              <Printer className="w-4 h-4" />
              Cetak Kwitansi &amp; Tanda Terima ({selectedInvoices.length})
            </button>
          </div>
        </div>
      )}

      {/* MODAL + TAMBAH / PASTE KE TAB SHEETS */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-xl">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print">
          <form
            onSubmit={handleConfirmUpdateHasil}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Update Hasil &amp; Tulis Balik ke Sheets ({selectedInvoices.length} Faktur)
              </h3>
              <button
                type="button"
                onClick={() => setShowUpdateHasilModal(false)}
                className="text-slate-400 hover:text-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Status / Hasil Tukar Faktur
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setHasilStatus('Berhasil TF')}
                    className={`py-2 px-3 rounded-lg font-bold border ${
                      hasilStatus === 'Berhasil TF'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Berhasil TF
                  </button>
                  <button
                    type="button"
                    onClick={() => setHasilStatus('Pending')}
                    className={`py-2 px-3 rounded-lg font-bold border ${
                      hasilStatus === 'Pending'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Pending / Kendala
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Catatan / Alasan Pending (Opsional)
                </label>
                <input
                  type="text"
                  value={hasilCatatan}
                  onChange={(e) => setHasilCatatan(e.target.value)}
                  placeholder="Misal: Kurang PO / Revisi Pajak / Sudah diterima Finance"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ubah Kolektor (Opsional)
                  </label>
                  <select
                    value={hasilKolektor}
                    onChange={(e) => setHasilKolektor(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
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
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ubah Tanggal Dibawa (Kosongkan jika tetap)
                  </label>
                  <input
                    type="date"
                    value={hasilTglDibawa}
                    onChange={(e) => setHasilTglDibawa(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setShowUpdateHasilModal(false)}
                className="px-4 py-2 bg-slate-100 rounded-lg font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!hasilStatus}
                className="px-4 py-2 bg-slate-900 text-white font-bold rounded-lg hover:bg-slate-800 disabled:opacity-40"
              >
                Simpan &amp; WriteBack ke Sheets
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL CETAK MANIFEST KELUAR KOLEKTOR */}
      {showManifestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 no-print">
              <h3 className="text-sm font-bold text-slate-900">
                Pratinjau Manifest Keluar Kolektor ({selectedInvoices.length} Faktur)
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-slate-900 rounded-lg hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak Manifest Sekarang
                </button>
                <button
                  type="button"
                  onClick={() => setShowManifestModal(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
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
