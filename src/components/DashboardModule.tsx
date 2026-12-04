import React, { useMemo, useState } from 'react';
import {
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Printer,
  ArrowRight,
  Clock,
  FileWarning,
  Users,
  Globe,
  Send,
} from 'lucide-react';
import { ActiveModule, CustomerMaster, InvoiceRecord } from '../types';
import {
  formatRupiah,
  formatTanggalIndo,
  getInfoHariIni,
  hitungUmurHariKerja,
} from '../utils/terbilang';

interface DashboardModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  onSelectInvoice: (inv: InvoiceRecord) => void;
  onNavigateModule: (mod: ActiveModule) => void;
  onSendToPrint: (invoiceIds: string[]) => void;
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({
  invoices,
  customers,
  onSelectInvoice,
  onNavigateModule,
  onSendToPrint,
}) => {
  const { namaHari, mingguKe, ymd } = getInfoHariIni();
  const [simulasiHari, setSimulasiHari] = useState<string>(namaHari);
  const [simulasiMinggu, setSimulasiMinggu] = useState<number>(mingguKe);

  const customerMap = useMemo(() => {
    const map = new Map<string, CustomerMaster>();
    customers.forEach((c) => {
      map.set(c.namaPelanggan.toUpperCase().trim(), c);
      map.set(c.id, c);
    });
    return map;
  }, [customers]);

  // 4 KPI Cards
  const kpiStats = useMemo(() => {
    const siapJalan = invoices.filter(
      (i) => i.status === 'Siap Jalan' || i.status === 'Baru Masuk'
    );
    const dibawaKolektor = invoices.filter((i) => i.status === 'Dibawa Kolektor');
    const antreanOnline = invoices.filter(
      (i) =>
        i.tipeKegiatan === 'Tukar Faktur Online' &&
        (i.status === 'Proses Online' || i.status === 'Tunggu TT Balik' || i.status === 'Siap Jalan')
    );
    const pendingKritis = invoices.filter(
      (i) =>
        i.status === 'Pending' &&
        hitungUmurHariKerja(i.tanggalMulaiPending || i.tglFaktur, ymd) > 3
    );

    return {
      siapJalanCount: siapJalan.length,
      siapJalanNominal: siapJalan.reduce((s, i) => s + i.nominal, 0),
      dibawaCount: dibawaKolektor.length,
      dibawaNominal: dibawaKolektor.reduce((s, i) => s + i.nominal, 0),
      onlineCount: antreanOnline.length,
      onlineNominal: antreanOnline.reduce((s, i) => s + i.nominal, 0),
      pendingKritisCount: pendingKritis.length,
      pendingKritisNominal: pendingKritis.reduce((s, i) => s + i.nominal, 0),
    };
  }, [invoices, ymd]);

  // Radar Jadwal TF Hari Ini
  const radarFakturHariIni = useMemo(() => {
    return invoices
      .filter(
        (inv) =>
          inv.status === 'Siap Jalan' ||
          inv.status === 'Baru Masuk' ||
          inv.status === 'Proses Online'
      )
      .map((inv) => {
        const cust =
          (inv.customerId && customerMap.get(inv.customerId)) ||
          customerMap.get(inv.namaPelanggan.toUpperCase().trim());

        const cocokHari = cust ? cust.hariTF.includes(simulasiHari) : true;
        const cocokMinggu =
          cust && cust.mingguTF && cust.mingguTF.length > 0
            ? cust.mingguTF.includes(simulasiMinggu)
            : true;

        // Pre-Flight Check kelengkapan dokumen wajib pelanggan
        const kurangList: string[] = [];
        if (!inv.verifikasiPajak && (!cust || cust.wajibDokumen.fakturPajak)) {
          kurangList.push('Pajak');
        }
        if (cust) {
          if (cust.wajibDokumen.siAsli && !inv.cekDokumen.siAsli) kurangList.push('SI Asli');
          if (cust.wajibDokumen.doAsli && !inv.cekDokumen.doAsli) kurangList.push('DO Asli');
          if (cust.wajibDokumen.doCopy && !inv.cekDokumen.doCopy) kurangList.push('DO Copy');
          if (cust.wajibDokumen.po && !inv.cekDokumen.po) kurangList.push('PO');
          if (cust.wajibDokumen.btb && !inv.cekDokumen.btb) kurangList.push('BTB');
        }

        return {
          invoice: inv,
          customer: cust,
          cocokJadwal: cocokHari && cocokMinggu,
          kurangList,
        };
      })
      .filter((item) => item.cocokJadwal);
  }, [invoices, customerMap, simulasiHari, simulasiMinggu]);

  // Papan Pantau Pending & Masih Dibawa Lintas Bulan
  const daftarPantauPending = useMemo(() => {
    return invoices
      .filter((i) => i.status === 'Pending' || i.status === 'Dibawa Kolektor')
      .map((inv) => {
        const tglAcuan =
          inv.status === 'Pending'
            ? inv.tanggalMulaiPending || inv.tglFaktur
            : inv.tanggalDibawa || inv.tglFaktur;
        const hariKerja = hitungUmurHariKerja(tglAcuan, ymd);
        return {
          invoice: inv,
          hariKerja,
          isKritis: inv.status === 'Pending' && hariKerja > 3,
        };
      })
      .sort((a, b) => b.hariKerja - a.hariKerja);
  }, [invoices, ymd]);

  return (
    <div className="space-y-6">
      {/* Baris Info Kontekstual & Filter Hari Radar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 border border-slate-200 rounded-lg">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Radar Operasional AR & Jadwal Tukar Faktur
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            PT. Dagsap Endura Eatore · Tanggal Sistem: <span className="font-mono">{formatTanggalIndo(ymd)}</span> ({namaHari}, Minggu ke-{mingguKe})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">Simulasi Hari Radar:</span>
          <select
            value={simulasiHari}
            onChange={(e) => setSimulasiHari(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            {['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'].map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          <select
            value={simulasiMinggu}
            onChange={(e) => setSimulasiMinggu(Number(e.target.value))}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            {[1, 2, 3, 4, 5].map((m) => (
              <option key={m} value={m}>
                Minggu ke-{m}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 4 Kartu KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => onNavigateModule('dispatch')}
          className="bg-white p-4 border border-slate-200 rounded-lg cursor-pointer hover:border-slate-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Siap Jalan Hari Ini</span>
            <Send className="w-4 h-4 text-slate-700" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
            {kpiStats.siapJalanCount} <span className="text-sm font-normal text-slate-500">Faktur</span>
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums mt-1">
            Total: {formatRupiah(kpiStats.siapJalanNominal)}
          </div>
        </div>

        <div
          onClick={() => onNavigateModule('dispatch')}
          className="bg-white p-4 border border-slate-200 rounded-lg cursor-pointer hover:border-slate-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Sedang Dibawa Kolektor</span>
            <Users className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
            {kpiStats.dibawaCount} <span className="text-sm font-normal text-slate-500">Faktur</span>
          </div>
          <div className="text-xs text-emerald-700 font-mono tabular-nums mt-1">
            Total: {formatRupiah(kpiStats.dibawaNominal)}
          </div>
        </div>

        <div
          onClick={() => onNavigateModule('online')}
          className="bg-white p-4 border border-slate-200 rounded-lg cursor-pointer hover:border-slate-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Antrean TF Online</span>
            <Globe className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
            {kpiStats.onlineCount} <span className="text-sm font-normal text-slate-500">Faktur</span>
          </div>
          <div className="text-xs text-amber-700 font-mono tabular-nums mt-1">
            Total: {formatRupiah(kpiStats.onlineNominal)}
          </div>
        </div>

        <div
          onClick={() => onNavigateModule('dispatch')}
          className={`p-4 border rounded-lg cursor-pointer transition-colors ${
            kpiStats.pendingKritisCount > 0
              ? 'bg-rose-50/70 border-rose-200 hover:border-rose-400'
              : 'bg-white border-slate-200 hover:border-slate-400'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-rose-800">
            <span>Pending Kritis (&gt;3 Hari Kerja)</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-bold text-rose-900 font-mono tabular-nums mt-2">
            {kpiStats.pendingKritisCount} <span className="text-sm font-normal text-rose-700">Faktur</span>
          </div>
          <div className="text-xs text-rose-800 font-mono tabular-nums mt-1">
            Tertahan: {formatRupiah(kpiStats.pendingKritisNominal)}
          </div>
        </div>
      </div>

      {/* Grid 2 Kolom: Radar Jadwal TF Hari Ini & Papan Pantau Pending */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Radar Jadwal TF Hari Ini (7 kolom) */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-700" />
                Radar Jadwal TF Hari Ini ({simulasiHari}, Minggu ke-{simulasiMinggu})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Menampilkan faktur siap jalan yang cocok dengan jadwal hari/minggu pelanggan beserta Pre-Flight Check dokumen
              </p>
            </div>
            <button
              onClick={() =>
                onSendToPrint(radarFakturHariIni.map((r) => r.invoice.id))
              }
              disabled={radarFakturHariIni.length === 0}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak TT Semua ({radarFakturHariIni.length})
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-4">No. Faktur</th>
                  <th className="py-2.5 px-4">Pelanggan & Jam TF</th>
                  <th className="py-2.5 px-4">Kolektor</th>
                  <th className="py-2.5 px-4 text-right">Nominal</th>
                  <th className="py-2.5 px-4">Pre-Flight Check</th>
                  <th className="py-2.5 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {radarFakturHariIni.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Tidak ada antrean faktur siap jalan untuk jadwal hari {simulasiHari} Minggu ke-{simulasiMinggu}.
                    </td>
                  </tr>
                ) : (
                  radarFakturHariIni.map(({ invoice, customer, kurangList }) => (
                    <tr
                      key={invoice.id}
                      onClick={() => onSelectInvoice(invoice)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {invoice.noFaktur}
                        <div className="text-[11px] font-normal text-slate-500">
                          {invoice.asalLokasi} · {formatTanggalIndo(invoice.tglFaktur)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{invoice.namaPelanggan}</div>
                        <div className="text-[11px] text-slate-500">
                          {customer?.metodeTF || invoice.tipeKegiatan} · Jam: {customer?.jamTF || '09:00-15:00'} · Kwitansi: {customer?.aturanKwitansi || 'Gabung'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-800 whitespace-nowrap">
                        {invoice.kolektor}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatRupiah(invoice.nominal)}
                        {invoice.nominal > 5_000_000 && (
                          <div className="text-[10px] font-normal text-amber-700">
                            Wajib Materai 10rb
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        {kurangList.length === 0 ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Dokumen & Pajak OK
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                            <FileWarning className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            Belum Lengkap: Kurang {kurangList.join(' / ')}
                          </span>
                        )}
                      </td>
                      <td
                        className="py-2.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => onSendToPrint([invoice.id])}
                          className="px-2.5 py-1 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
                        >
                          Cetak TT
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Papan Pantau Pending Terpadu Lintas Bulan (5 kolom) */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-rose-600" />
                Papan Pantau Pending & Berkas Dibawa (Lintas Bulan)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Otomatis menghitung umur hari kerja; &gt;3 hari kerja menyala merah
              </p>
            </div>
            <button
              onClick={() => onNavigateModule('dispatch')}
              className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-1 whitespace-nowrap"
            >
              Ke Settlement <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200 max-h-[520px] overflow-y-auto">
            {daftarPantauPending.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Tidak ada faktur berstatus Pending atau sedang dibawa kolektor.
              </div>
            ) : (
              daftarPantauPending.map(({ invoice, hariKerja, isKritis }) => (
                <div
                  key={invoice.id}
                  onClick={() => onSelectInvoice(invoice)}
                  className={`p-4 cursor-pointer transition-colors ${
                    isKritis
                      ? 'bg-rose-50 hover:bg-rose-100/70'
                      : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-xs text-slate-900 tabular-nums">
                          #{invoice.noFaktur}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="text-xs font-semibold text-slate-800">
                          {invoice.namaPelanggan}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-1">
                        Kolektor: <span className="font-semibold">{invoice.kolektor}</span> ·{' '}
                        <span>{invoice.status}</span> ·{' '}
                        <span className="font-mono tabular-nums font-semibold">
                          {formatRupiah(invoice.nominal)}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      {isKritis ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          ALARM &gt;3 HARI ({hariKerja} HK)
                        </span>
                      ) : (
                        <span className="text-[11px] font-mono text-slate-600">
                          {hariKerja} Hari Kerja
                        </span>
                      )}
                    </div>
                  </div>

                  {invoice.alasanPending && (
                    <div
                      className={`mt-2 text-xs p-2 rounded border ${
                        isKritis
                          ? 'bg-white/80 border-rose-200 text-rose-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="font-semibold">Kendala:</span> {invoice.alasanPending}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
