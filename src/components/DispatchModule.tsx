import React, { useMemo, useState } from 'react';
import {
  Copy,
  MessageSquareShare,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Archive,
  FileSpreadsheet,
  X,
  Check,
} from 'lucide-react';
import {
  AppSettings,
  CustomerMaster,
  InvoiceRecord,
  StatusFaktur,
  TipeKegiatan,
} from '../types';
import {
  formatRupiah,
  formatTanggalIndo,
  getInfoHariIni,
  tambahHariKalender,
} from '../utils/terbilang';

interface DispatchModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  settings: AppSettings;
  onUpdateInvoices: (updated: InvoiceRecord[]) => void;
  onSendToPrint: (invoiceIds: string[]) => void;
  onSelectInvoice: (inv: InvoiceRecord) => void;
}

const ALASAN_PENDING_CEPAT = [
  'Revisi Pajak',
  'Kurang PO',
  'Kurang BTB',
  'Finance Tutup',
  'Selisih Qty / Harga',
  'Lainnya',
];

export const DispatchModule: React.FC<DispatchModuleProps> = ({
  invoices,
  customers,
  settings,
  onUpdateInvoices,
  onSendToPrint,
  onSelectInvoice,
}) => {
  const { ymd } = getInfoHariIni();
  const [selectedCollector, setSelectedCollector] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedActivity, setSelectedActivity] = useState<string>('ALL');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // State Bulk Action
  const [bulkKolektor, setBulkKolektor] = useState<string>('');
  const [bulkKegiatan, setBulkKegiatan] = useState<string>('');
  const [bulkTglDibawa, setBulkTglDibawa] = useState<string>(ymd);
  const [bulkStatus, setBulkStatus] = useState<string>('');

  // State Settlement Popover per baris
  const [activeSettlementId, setActiveSettlementId] = useState<string | null>(null);
  const [settlementMode, setSettlementMode] = useState<'TF' | 'PENDING' | 'ARSIP' | null>(null);
  const [inputTglTF, setInputTglTF] = useState<string>(ymd);
  const [inputAlasanPending, setInputAlasanPending] = useState<string>('Kurang PO');
  const [inputCatatanTambahan, setInputCatatanTambahan] = useState<string>('');
  const [inputBoxArsip, setInputBoxArsip] = useState<string>('BOX-DES-01');

  // State Modal Manifest Pagi
  const [showManifestModal, setShowManifestModal] = useState<boolean>(false);
  const [manifestKolektor, setManifestKolektor] = useState<string>(
    settings.daftarKolektor[0] || 'Ackhif'
  );
  const [manifestTanggal, setManifestTanggal] = useState<string>(ymd);

  const customerMap = useMemo(() => {
    const m = new Map<string, CustomerMaster>();
    customers.forEach((c) => {
      m.set(c.id, c);
      m.set(c.namaPelanggan.toUpperCase().trim(), c);
    });
    return m;
  }, [customers]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3800);
  };

  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (selectedCollector === 'UNASSIGNED') {
        if (inv.kolektor && inv.kolektor.trim() !== '') return false;
      } else if (selectedCollector !== 'ALL') {
        if (inv.kolektor !== selectedCollector) return false;
      }

      if (selectedStatus !== 'ALL' && inv.status !== selectedStatus) return false;
      if (selectedActivity !== 'ALL' && inv.tipeKegiatan !== selectedActivity) return false;
      return true;
    });
  }, [invoices, selectedCollector, selectedStatus, selectedActivity]);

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
    if (selectedInvoices.length === filteredInvoices.length && filteredInvoices.length > 0) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(filteredInvoices.map((i) => i.id)));
    }
  };

  // Micro-Utility 1: Salin 5 Digit (, )
  const handleCopy5Digits = async () => {
    if (selectedInvoices.length === 0) return;
    const digits = selectedInvoices.map((inv) => inv.noFaktur.trim().slice(-5)).join(', ');
    try {
      await navigator.clipboard.writeText(digits);
      showToast(`5 Digit Tersalin (${selectedInvoices.length} faktur): ${digits}`);
    } catch {
      showToast(`Salin 5 Digit: ${digits}`);
    }
  };

  // Micro-Utility 2: Salin Tugas WA Kolektor
  const handleCopyWhatsAppTask = async () => {
    if (selectedInvoices.length === 0) return;
    const grouped = new Map<string, InvoiceRecord[]>();
    selectedInvoices.forEach((inv) => {
      const list = grouped.get(inv.namaPelanggan) || [];
      list.push(inv);
      grouped.set(inv.namaPelanggan, list);
    });

    const namaKol =
      selectedCollector !== 'ALL' && selectedCollector !== 'UNASSIGNED'
        ? selectedCollector
        : selectedInvoices[0].kolektor || 'Kolektor';

    const lines: string[] = [];
    lines.push(`*DAFTAR TUGAS KOLEKTOR — ${settings.namaPerusahaan}*`);
    lines.push(`Kolektor : *${namaKol}*`);
    lines.push(`Tanggal  : ${formatTanggalIndo(ymd)}`);
    lines.push(`Total    : ${selectedInvoices.length} Faktur (${grouped.size} Pelanggan)`);
    lines.push(`-----------------------------------------`);

    let idx = 1;
    grouped.forEach((list, ptName) => {
      const subtotal = list.reduce((s, i) => s + i.nominal, 0);
      const daftar5Digit = list.map((i) => i.noFaktur.slice(-5)).join(', ');
      const cust = customerMap.get(ptName.toUpperCase().trim());
      lines.push(
        `${idx}. *${ptName}* (${list[0].tipeKegiatan})`
      );
      lines.push(`   • ${list.length} Faktur [${daftar5Digit}] = ${formatRupiah(subtotal)}`);
      if (cust) {
        lines.push(`   • Jam TF: ${cust.jamTF || '09:00-15:00'} | Kwitansi: ${cust.aturanKwitansi}`);
      }
      idx++;
    });

    lines.push(`-----------------------------------------`);
    lines.push(`Mohon cek kelengkapan SI/DO/PO/BTB & pastikan TT kembali berstempel.`);

    const payload = lines.join('\n');
    try {
      await navigator.clipboard.writeText(payload);
      showToast(`Ringkasan Tugas WhatsApp (${grouped.size} PT) berhasil disalin ke clipboard!`);
    } catch {
      showToast('Teks WhatsApp berhasil disiapkan.');
    }
  };

  // Apply Bulk Action
  const handleApplyBulk = () => {
    if (selectedInvoices.length === 0) return;
    const nowIso = new Date().toISOString();
    const updated = selectedInvoices.map((inv) => {
      const next: InvoiceRecord = { ...inv, timeline: [...inv.timeline] };
      const changes: string[] = [];

      if (bulkKolektor) {
        next.kolektor = bulkKolektor;
        changes.push(`Kolektor -> ${bulkKolektor}`);
      }
      if (bulkKegiatan) {
        next.tipeKegiatan = bulkKegiatan as TipeKegiatan;
        changes.push(`Kegiatan -> ${bulkKegiatan}`);
      }
      if (bulkTglDibawa) {
        next.tanggalDibawa = bulkTglDibawa;
        changes.push(`Tgl Dibawa -> ${formatTanggalIndo(bulkTglDibawa)}`);
      }
      if (bulkStatus) {
        next.status = bulkStatus as StatusFaktur;
        changes.push(`Status -> ${bulkStatus}`);
      }

      if (changes.length > 0) {
        next.timeline.push({
          timestamp: nowIso,
          aksi: `Update Massal: ${changes.join(', ')}`,
        });
      }
      return next;
    });

    onUpdateInvoices(updated);
    showToast(`Berhasil memperbarui ${updated.length} faktur secara massal.`);
    setBulkKolektor('');
    setBulkKegiatan('');
    setBulkStatus('');
  };

  // Settlement 1-Klik Sore
  const handleConfirmSettlement = (inv: InvoiceRecord) => {
    const nowIso = new Date().toISOString();
    const cust =
      (inv.customerId && customerMap.get(inv.customerId)) ||
      customerMap.get(inv.namaPelanggan.toUpperCase().trim());
    const topHari = cust ? cust.topHari : 30;

    const next: InvoiceRecord = { ...inv, timeline: [...inv.timeline] };

    if (settlementMode === 'TF') {
      const jt = tambahHariKalender(inputTglTF, topHari);
      next.status = 'Berhasil TF';
      next.tanggalBerhasilTF = inputTglTF;
      next.tanggalJatuhTempo = jt;
      next.alasanPending = undefined;
      next.timeline.push({
        timestamp: nowIso,
        aksi: `Berhasil Tukar Faktur (${formatTanggalIndo(inputTglTF)})`,
        catatan: `Jatuh Tempo: ${formatTanggalIndo(jt)} (TOP ${topHari} Hari)`,
      });
      showToast(`Faktur #${inv.noFaktur} Berhasil TF · Jatuh Tempo: ${formatTanggalIndo(jt)}`);
    } else if (settlementMode === 'PENDING') {
      const alasanLengkap = inputCatatanTambahan.trim()
        ? `${inputAlasanPending}: ${inputCatatanTambahan.trim()}`
        : inputAlasanPending;
      next.status = 'Pending';
      next.alasanPending = alasanLengkap;
      next.tanggalMulaiPending = ymd;
      next.timeline.push({
        timestamp: nowIso,
        aksi: 'Status Pending (Ceklis Sore)',
        catatan: alasanLengkap,
      });
      showToast(`Faktur #${inv.noFaktur} ditandai Pending (${alasanLengkap})`);
    } else if (settlementMode === 'ARSIP') {
      next.status = 'Selesai / Arsip';
      next.nomorBoxArsip = inputBoxArsip.trim() || 'BOX-ARSIP';
      next.timeline.push({
        timestamp: nowIso,
        aksi: `Diarsipkan ke Box ${next.nomorBoxArsip}`,
      });
      showToast(`Faktur #${inv.noFaktur} diarsipkan ke ${next.nomorBoxArsip}`);
    }

    onUpdateInvoices([next]);
    setActiveSettlementId(null);
    setSettlementMode(null);
    setInputCatatanTambahan('');
  };

  // Daftar Faktur untuk Manifest Pagi Kolektor
  const manifestInvoices = useMemo(() => {
    return invoices.filter(
      (i) =>
        i.kolektor === manifestKolektor &&
        (i.status === 'Siap Jalan' ||
          i.status === 'Dibawa Kolektor' ||
          i.tanggalDibawa === manifestTanggal)
    );
  }, [invoices, manifestKolektor, manifestTanggal]);

  return (
    <div className="space-y-5">
      {/* Header & Tombol Cetak Manifest Pagi */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Dispatch 7 Kolektor, Manifest Pagi & Settlement Sore
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kelola penugasan harian 7 kolektor lapangan, salin 5 digit cepat, cetak manifest serah terima, dan ceklis balik sore
          </p>
        </div>

        <button
          onClick={() => setShowManifestModal(true)}
          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap"
        >
          <FileSpreadsheet className="w-4 h-4" />
          Cetak Manifest Pagi (Serah Terima Kolektor)
        </button>
      </div>

      {/* Filter Bar: 7 Kolektor + Status + Kegiatan */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setSelectedCollector('ALL')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              selectedCollector === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Semua ({invoices.length})
          </button>
          {settings.daftarKolektor.map((kol) => {
            const count = invoices.filter((i) => i.kolektor === kol).length;
            return (
              <button
                key={kol}
                onClick={() => setSelectedCollector(kol)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  selectedCollector === kol
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {kol} ({count})
              </button>
            );
          })}
          <button
            onClick={() => setSelectedCollector('UNASSIGNED')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              selectedCollector === 'UNASSIGNED'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Belum Di-assign
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Filter Status:</span>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-medium text-slate-800"
            >
              <option value="ALL">Semua Status</option>
              <option value="Baru Masuk">Baru Masuk</option>
              <option value="Siap Jalan">Siap Jalan</option>
              <option value="Dibawa Kolektor">Dibawa Kolektor</option>
              <option value="Proses Online">Proses Online</option>
              <option value="Tunggu TT Balik">Tunggu TT Balik</option>
              <option value="Pending">Pending</option>
              <option value="Berhasil TF">Berhasil TF</option>
              <option value="Selesai / Arsip">Selesai / Arsip</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Tipe Kegiatan:</span>
            <select
              value={selectedActivity}
              onChange={(e) => setSelectedActivity(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-medium text-slate-800"
            >
              <option value="ALL">Semua Kegiatan</option>
              <option value="Tukar Faktur">Tukar Faktur</option>
              <option value="Tukar Faktur Online">Tukar Faktur Online</option>
              <option value="Mengurus Faktur pending">Mengurus Faktur pending</option>
              <option value="Antar Faktur Lunas">Antar Faktur Lunas</option>
            </select>
          </div>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-slate-900 text-white rounded-lg text-xs font-medium flex items-center justify-between">
          <span>{toastMsg}</span>
          <button onClick={() => setToastMsg(null)} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bulk Action Bar (muncul otomatis saat >= 1 faktur dicentang) */}
      {selectedInvoices.length > 0 && (
        <div className="bg-slate-900 text-white p-4 rounded-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-semibold">
              {selectedInvoices.length} Faktur Terpilih · Total:{' '}
              <span className="font-mono tabular-nums text-emerald-400">
                {formatRupiah(selectedInvoices.reduce((s, i) => s + i.nominal, 0))}
              </span>
            </div>

            {/* Micro-Utilities & Kirim ke Cetak */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleCopy5Digits}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-md transition-colors flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-400" />
                Salin 5 Digit (, )
              </button>

              <button
                onClick={handleCopyWhatsAppTask}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-md transition-colors flex items-center gap-1.5"
              >
                <MessageSquareShare className="w-3.5 h-3.5 text-amber-400" />
                Salin Tugas WA
              </button>

              <button
                onClick={() => onSendToPrint(selectedInvoices.map((i) => i.id))}
                className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                Kirim ke Cetak TT & Kwitansi ({selectedInvoices.length})
              </button>
            </div>
          </div>

          {/* Form Ubah Massal */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-800 text-xs">
            <select
              value={bulkKolektor}
              onChange={(e) => setBulkKolektor(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded text-white"
            >
              <option value="">-- Ubah Kolektor Massal --</option>
              {settings.daftarKolektor.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>

            <select
              value={bulkKegiatan}
              onChange={(e) => setBulkKegiatan(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded text-white"
            >
              <option value="">-- Ubah Kegiatan Massal --</option>
              <option value="Tukar Faktur">Tukar Faktur</option>
              <option value="Tukar Faktur Online">Tukar Faktur Online</option>
              <option value="Mengurus Faktur pending">Mengurus Faktur pending</option>
              <option value="Antar Faktur Lunas">Antar Faktur Lunas</option>
            </select>

            <input
              type="date"
              value={bulkTglDibawa}
              onChange={(e) => setBulkTglDibawa(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded text-white font-mono"
            />

            <select
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded text-white"
            >
              <option value="">-- Ubah Status Massal --</option>
              <option value="Siap Jalan">Siap Jalan</option>
              <option value="Dibawa Kolektor">Dibawa Kolektor</option>
              <option value="Proses Online">Proses Online</option>
              <option value="Berhasil TF">Berhasil TF</option>
              <option value="Pending">Pending</option>
              <option value="Selesai / Arsip">Selesai / Arsip</option>
            </select>

            <button
              onClick={handleApplyBulk}
              className="px-3 py-1.5 bg-white text-slate-900 font-bold rounded hover:bg-slate-100 transition-colors"
            >
              Terapkan Perubahan Massal
            </button>
          </div>
        </div>
      )}

      {/* Tabel Dispatch & Ceklis Balik Sore */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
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
                <th className="py-2.5 px-3">No. Faktur & Tgl</th>
                <th className="py-2.5 px-3">Pelanggan</th>
                <th className="py-2.5 px-3">Kolektor & Kegiatan</th>
                <th className="py-2.5 px-3 text-right">Nominal</th>
                <th className="py-2.5 px-3">Status & No. Dokumen</th>
                <th className="py-2.5 px-3 text-right">Ceklis Balik Sore (Settlement 1-Klik)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Tidak ada faktur yang sesuai dengan filter di atas.
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => {
                  const isChecked = checkedIds.has(inv.id);
                  const isPopOpen = activeSettlementId === inv.id;

                  return (
                    <React.Fragment key={inv.id}>
                      <tr
                        className={`transition-colors ${
                          isChecked ? 'bg-slate-100/80' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleCheck(inv.id)}
                            className="rounded border-slate-300"
                          />
                        </td>
                        <td
                          onClick={() => onSelectInvoice(inv)}
                          className="py-2.5 px-3 cursor-pointer whitespace-nowrap"
                        >
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
                            {inv.noFaktur}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {formatTanggalIndo(inv.tglFaktur)} · {inv.asalLokasi}
                          </div>
                        </td>
                        <td
                          onClick={() => onSelectInvoice(inv)}
                          className="py-2.5 px-3 cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900">{inv.namaPelanggan}</div>
                          {inv.alasanPending && (
                            <div className="text-[11px] text-rose-700 font-medium mt-0.5">
                              Kendala: {inv.alasanPending}
                            </div>
                          )}
                          {inv.tanggalJatuhTempo && (
                            <div className="text-[11px] text-emerald-700 font-mono mt-0.5">
                              Jatuh Tempo: {formatTanggalIndo(inv.tanggalJatuhTempo)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{inv.kolektor}</div>
                          <div className="text-[11px] text-slate-500">{inv.tipeKegiatan}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatRupiah(inv.nominal)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div
                            className={`font-semibold ${
                              inv.status === 'Berhasil TF'
                                ? 'text-emerald-700'
                                : inv.status === 'Pending'
                                ? 'text-rose-700'
                                : 'text-slate-800'
                            }`}
                          >
                            {inv.status}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {inv.noTandaTerima ? `TT: ${inv.noTandaTerima}` : ''}
                            {inv.noKwitansi ? ` · KW: ${inv.noKwitansi}` : ''}
                            {inv.nomorBoxArsip ? ` · Box: ${inv.nomorBoxArsip}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => {
                                setActiveSettlementId(inv.id);
                                setSettlementMode('TF');
                                setInputTglTF(ymd);
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Berhasil TF
                            </button>
                            <button
                              onClick={() => {
                                setActiveSettlementId(inv.id);
                                setSettlementMode('PENDING');
                                setInputAlasanPending('Kurang PO');
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors inline-flex items-center gap-1"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Pending
                            </button>
                            <button
                              onClick={() => {
                                setActiveSettlementId(inv.id);
                                setSettlementMode('ARSIP');
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded transition-colors inline-flex items-center gap-1"
                            >
                              <Archive className="w-3 h-3" />
                              Arsipkan
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Baris Popover Settlement Cepat */}
                      {isPopOpen && (
                        <tr className="bg-slate-900 text-white">
                          <td colSpan={7} className="p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              {settlementMode === 'TF' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="font-bold text-emerald-400">
                                    Konfirmasi Berhasil Tukar Faktur #{inv.noFaktur}:
                                  </span>
                                  <label className="flex items-center gap-1.5">
                                    <span>Tanggal TF:</span>
                                    <input
                                      type="date"
                                      value={inputTglTF}
                                      onChange={(e) => setInputTglTF(e.target.value)}
                                      className="px-2.5 py-1 bg-slate-800 border border-slate-700 rounded text-white font-mono"
                                    />
                                  </label>
                                  <span className="text-slate-300">
                                    (Otomatis hitung Jatuh Tempo + TOP Pelanggan)
                                  </span>
                                </div>
                              )}

                              {settlementMode === 'PENDING' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="font-bold text-rose-400">
                                    Catat Kendala Pending #{inv.noFaktur}:
                                  </span>
                                  <select
                                    value={inputAlasanPending}
                                    onChange={(e) => setInputAlasanPending(e.target.value)}
                                    className="px-2.5 py-1 bg-slate-800 border border-slate-700 rounded text-white"
                                  >
                                    {ALASAN_PENDING_CEPAT.map((al) => (
                                      <option key={al} value={al}>
                                        {al}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="text"
                                    value={inputCatatanTambahan}
                                    onChange={(e) => setInputCatatanTambahan(e.target.value)}
                                    placeholder="Keterangan detail kendala..."
                                    className="px-2.5 py-1 bg-slate-800 border border-slate-700 rounded text-white w-64"
                                  />
                                </div>
                              )}

                              {settlementMode === 'ARSIP' && (
                                <div className="flex flex-wrap items-center gap-3 text-xs">
                                  <span className="font-bold text-slate-200">
                                    Simpan Nomor Box Arsip #{inv.noFaktur}:
                                  </span>
                                  <input
                                    type="text"
                                    value={inputBoxArsip}
                                    onChange={(e) => setInputBoxArsip(e.target.value)}
                                    placeholder="Contoh: BOX-DES-01"
                                    className="px-2.5 py-1 bg-slate-800 border border-slate-700 rounded text-white font-mono"
                                  />
                                </div>
                              )}

                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => handleConfirmSettlement(inv)}
                                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded text-xs flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Simpan
                                </button>
                                <button
                                  onClick={() => {
                                    setActiveSettlementId(null);
                                    setSettlementMode(null);
                                  }}
                                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-xs"
                                >
                                  Batal
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Pratinjau & Cetak Manifest Pagi Kolektor */}
      {showManifestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50 no-print">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-bold text-slate-900">
                  Lembar Manifest Pagi (Serah Terima Berkas Kolektor)
                </h2>
                <select
                  value={manifestKolektor}
                  onChange={(e) => setManifestKolektor(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white font-semibold"
                >
                  {settings.daftarKolektor.map((k) => (
                    <option key={k} value={k}>
                      Kolektor: {k}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={manifestTanggal}
                  onChange={(e) => setManifestTanggal(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak Manifest (LX-300+II / Browser)
                </button>
                <button
                  onClick={() => setShowManifestModal(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto dot-matrix-sheet">
              <div className="border-2 border-black p-5">
                <div className="flex justify-between items-start border-b border-black pb-3 mb-3">
                  <div>
                    <div className="text-base font-bold">{settings.namaPerusahaan}</div>
                    <div className="text-xs font-bold">
                      MANIFEST SERAH TERIMA FAKTUR KOLEKTOR
                    </div>
                  </div>
                  <div className="text-right text-xs font-mono">
                    <div>Kolektor : {manifestKolektor}</div>
                    <div>Tanggal  : {formatTanggalIndo(manifestTanggal)}</div>
                  </div>
                </div>

                <table className="w-full text-xs border-collapse border border-black">
                  <thead>
                    <tr className="border-b border-black">
                      <th className="border border-black py-1.5 px-2 text-left w-10">No.</th>
                      <th className="border border-black py-1.5 px-2 text-left">Nama Pelanggan</th>
                      <th className="border border-black py-1.5 px-2 text-left">No. Faktur</th>
                      <th className="border border-black py-1.5 px-2 text-left">Jenis Kegiatan</th>
                      <th className="border border-black py-1.5 px-2 text-right">Nominal</th>
                      <th className="border border-black py-1.5 px-2 text-center w-24">Cek Sore</th>
                    </tr>
                  </thead>
                  <tbody>
                    {manifestInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center">
                          Tidak ada berkas aktif untuk kolektor {manifestKolektor}.
                        </td>
                      </tr>
                    ) : (
                      manifestInvoices.map((inv, idx) => (
                        <tr key={inv.id} className="border-b border-black">
                          <td className="border border-black py-1 px-2 font-mono">{idx + 1}.</td>
                          <td className="border border-black py-1 px-2 font-bold">
                            {inv.namaPelanggan}
                          </td>
                          <td className="border border-black py-1 px-2 font-mono">
                            {inv.noFaktur}
                          </td>
                          <td className="border border-black py-1 px-2">{inv.tipeKegiatan}</td>
                          <td className="border border-black py-1 px-2 text-right font-mono">
                            {formatRupiah(inv.nominal)}
                          </td>
                          <td className="border border-black py-1 px-2 text-center">[ &nbsp; ]</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold">
                      <td colSpan={4} className="border border-black py-1.5 px-2 text-right">
                        TOTAL ({manifestInvoices.length} Lembar Faktur) :
                      </td>
                      <td className="border border-black py-1.5 px-2 text-right font-mono">
                        {formatRupiah(
                          manifestInvoices.reduce((s, i) => s + i.nominal, 0)
                        )}
                      </td>
                      <td className="border border-black"></td>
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
                    <div>( {manifestKolektor} )</div>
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
