import React, { useMemo, useState } from 'react';
import {
  Globe,
  Mail,
  FileCheck2,
  Copy,
  CheckCircle2,
  ArrowRight,
  FileText,
} from 'lucide-react';
import { AppSettings, CustomerMaster, InvoiceRecord, StatusFaktur } from '../types';
import {
  formatRupiah,
  formatTanggalIndo,
  getInfoHariIni,
  tambahHariKalender,
} from '../utils/terbilang';

interface OnlineTFModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  settings: AppSettings;
  onUpdateInvoices: (updated: InvoiceRecord[]) => void;
  onOpenPdfBundler: (invoiceIds: string[]) => void;
}

export const OnlineTFModule: React.FC<OnlineTFModuleProps> = ({
  invoices,
  customers,
  settings,
  onUpdateInvoices,
  onOpenPdfBundler,
}) => {
  const { ymd } = getInfoHariIni();
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3800);
  };

  const customerMap = useMemo(() => {
    const m = new Map<string, CustomerMaster>();
    customers.forEach((c) => {
      m.set(c.id, c);
      m.set(c.namaPelanggan.toUpperCase().trim(), c);
    });
    return m;
  }, [customers]);

  const onlineInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      const cust = customerMap.get(inv.namaPelanggan.toUpperCase().trim());
      return inv.tipeKegiatan === 'Tukar Faktur Online' || cust?.metodeTF === 'TF Online';
    });
  }, [invoices, customerMap]);

  const groupedByCustomer = useMemo(() => {
    const map = new Map<string, InvoiceRecord[]>();
    onlineInvoices.forEach((inv) => {
      const list = map.get(inv.namaPelanggan) || [];
      list.push(inv);
      map.set(inv.namaPelanggan, list);
    });

    const groups: {
      namaPelanggan: string;
      customer?: CustomerMaster;
      invoices: InvoiceRecord[];
      totalNominal: number;
    }[] = [];

    map.forEach((list, namaPelanggan) => {
      groups.push({
        namaPelanggan,
        customer: customerMap.get(namaPelanggan.toUpperCase().trim()),
        invoices: list,
        totalNominal: list.reduce((s, i) => s + i.nominal, 0),
      });
    });

    return groups;
  }, [onlineInvoices, customerMap]);

  const toggleChecklist = (
    inv: InvoiceRecord,
    field: 'pdfInvoice' | 'fakturPajak' | 'btbPo'
  ) => {
    const current = inv.onlineChecklist || {
      pdfInvoice: true,
      fakturPajak: inv.verifikasiPajak,
      btbPo: inv.cekDokumen.btb || inv.cekDokumen.po,
    };
    const updated: InvoiceRecord = {
      ...inv,
      onlineChecklist: {
        ...current,
        [field]: !current[field],
      },
    };
    onUpdateInvoices([updated]);
  };

  const handleAdvanceStatus = (inv: InvoiceRecord, nextStatus: StatusFaktur, labelLog: string) => {
    const cust = customerMap.get(inv.namaPelanggan.toUpperCase().trim());
    const topHari = cust ? cust.topHari : 30;
    const nowIso = new Date().toISOString();

    const updated: InvoiceRecord = {
      ...inv,
      status: nextStatus,
      tanggalBerhasilTF: nextStatus === 'Berhasil TF' ? ymd : inv.tanggalBerhasilTF,
      tanggalJatuhTempo:
        nextStatus === 'Berhasil TF'
          ? tambahHariKalender(ymd, topHari)
          : inv.tanggalJatuhTempo,
      timeline: [
        ...inv.timeline,
        {
          timestamp: nowIso,
          aksi: `TF Online: ${labelLog}`,
          catatan:
            nextStatus === 'Berhasil TF'
              ? `Confirmed! Jatuh Tempo: ${formatTanggalIndo(tambahHariKalender(ymd, topHari))}`
              : undefined,
        },
      ],
    };

    onUpdateInvoices([updated]);
    showToast(`Status Faktur #${inv.noFaktur} diperbarui ke: ${labelLog}`);
  };

  const handleCopyEmailTemplate = async (
    namaPelanggan: string,
    emailTujuan: string,
    list: InvoiceRecord[],
    total: number
  ) => {
    const daftarFakturLines = list
      .map(
        (i, idx) =>
          `${idx + 1}. No. Faktur: ${i.noFaktur} | Tgl: ${formatTanggalIndo(
            i.tglFaktur
          )} | Nominal: ${formatRupiah(i.nominal)}`
      )
      .join('\n');

    const subject = `Tukar Faktur Online - ${settings.namaPerusahaan} - ${namaPelanggan} (${list.length} Faktur)`;
    const body = `Kepada Yth.
Tim Finance / Accounts Payable
${namaPelanggan}
(${emailTujuan})

Dengan hormat,
Bersama email ini kami kirimkan dokumen Tukar Faktur Online dari ${settings.namaPerusahaan} dengan rincian sebagai berikut:

${daftarFakturLines}

Total Nilai Tagihan : ${formatRupiah(total)}

Terlampir dalam 1 bundel PDF:
- Tanda Terima Faktur
- Sales Invoice (SI)
- Faktur Pajak (E-Faktur PPN)
- Bukti Terima Barang (BTB) / PO

Mohon bantuannya untuk membalas email ini beserta Tanda Terima yang telah ditandatangani/dikonfirmasi ke alamat email: ${settings.emailFooterTT}.

Terima kasih atas kerja samanya.

Salam,
${settings.telahTerimaDari}
${settings.namaPerusahaan}`;

    const fullText = `SUBJEK EMAIL:\n${subject}\n\nISI EMAIL:\n${body}`;
    try {
      await navigator.clipboard.writeText(fullText);
      showToast(`Template Email TF Online untuk ${namaPelanggan} berhasil disalin!`);
    } catch {
      showToast('Template email siap disalin.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Globe className="w-5 h-5 text-slate-800" />
            Workspace Tukar Faktur Online (Email & Portal Digital)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kelola kelengkapan file PDF digital, salin template email profesional 1-klik, buka PDF Bundler, dan pantau konfirmasi TT balik
          </p>
        </div>
        <div className="text-xs font-mono text-slate-600">
          Total Antrean Online: <strong className="text-slate-900">{onlineInvoices.length}</strong> Faktur
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {toastMsg}
        </div>
      )}

      {groupedByCustomer.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-xs text-slate-500">
          Belum ada transaksi bertipe Tukar Faktur Online.
        </div>
      ) : (
        <div className="space-y-5">
          {groupedByCustomer.map(({ namaPelanggan, customer, invoices: grpInvs, totalNominal }) => {
            const emailPortal =
              customer?.emailAtauPortalOnline || 'belum-diatur@pelanggan.co.id';

            return (
              <div
                key={namaPelanggan}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                {/* Header Kartu Pelanggan Online */}
                <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900">{namaPelanggan}</h2>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs font-mono text-slate-700 flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5 text-slate-500" />
                        {emailPortal}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      PIC: {customer?.defaultKolektor || 'Ripgie'} · Aturan Kwitansi:{' '}
                      <strong className="text-slate-700">
                        {customer?.aturanKwitansi || 'Tidak Wajib'}
                      </strong>{' '}
                      · Total Paket:{' '}
                      <strong className="font-mono text-slate-900">
                        {formatRupiah(totalNominal)}
                      </strong>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() =>
                        handleCopyEmailTemplate(
                          namaPelanggan,
                          emailPortal,
                          grpInvs,
                          totalNominal
                        )
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 transition-colors flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Salin Template Email TF
                    </button>

                    <button
                      onClick={() => onOpenPdfBundler(grpInvs.map((i) => i.id))}
                      className="px-3.5 py-1.5 text-xs font-bold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Buka PDF Bundler ({grpInvs.length} Faktur)
                    </button>
                  </div>
                </div>

                {/* Tabel Faktur & Alur Status Online */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-white text-[11px] font-semibold text-slate-500">
                        <th className="py-2.5 px-4">No. Faktur & Tgl</th>
                        <th className="py-2.5 px-4 text-right">Nominal</th>
                        <th className="py-2.5 px-4">Checklist File Digital</th>
                        <th className="py-2.5 px-4">Status Saat Ini</th>
                        <th className="py-2.5 px-4 text-right">
                          Progres Status TF Online (1-Klik)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {grpInvs.map((inv) => {
                        const chk = inv.onlineChecklist || {
                          pdfInvoice: true,
                          fakturPajak: inv.verifikasiPajak,
                          btbPo: inv.cekDokumen.btb || inv.cekDokumen.po,
                        };
                        const allFilesReady =
                          chk.pdfInvoice && chk.fakturPajak && chk.btbPo;

                        return (
                          <tr key={inv.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                              <div className="font-bold text-slate-900 tabular-nums">
                                {inv.noFaktur}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {formatTanggalIndo(inv.tglFaktur)} · {inv.asalLokasi}
                              </div>
                            </td>

                            <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatRupiah(inv.nominal)}
                            </td>

                            <td className="py-2.5 px-4">
                              <div className="flex flex-wrap items-center gap-3">
                                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={chk.pdfInvoice}
                                    onChange={() => toggleChecklist(inv, 'pdfInvoice')}
                                    className="rounded border-slate-300"
                                  />
                                  <span>PDF Invoice</span>
                                </label>
                                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={chk.fakturPajak}
                                    onChange={() => toggleChecklist(inv, 'fakturPajak')}
                                    className="rounded border-slate-300"
                                  />
                                  <span>Faktur Pajak</span>
                                </label>
                                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={chk.btbPo}
                                    onChange={() => toggleChecklist(inv, 'btbPo')}
                                    className="rounded border-slate-300"
                                  />
                                  <span>BTB / PO</span>
                                </label>
                                {allFilesReady && (
                                  <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                                    <FileCheck2 className="w-3.5 h-3.5" /> Siap Bundle
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-slate-900">{inv.status}</div>
                              {inv.tanggalJatuhTempo && (
                                <div className="text-[11px] text-emerald-700 font-mono">
                                  JT: {formatTanggalIndo(inv.tanggalJatuhTempo)}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  onClick={() =>
                                    handleAdvanceStatus(inv, 'Proses Online', 'Belum Kirim')
                                  }
                                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                                    inv.status === 'Proses Online' || inv.status === 'Siap Jalan'
                                      ? 'bg-slate-900 text-white border-slate-900 font-bold'
                                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  1. Belum Kirim
                                </button>
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <button
                                  onClick={() =>
                                    handleAdvanceStatus(
                                      inv,
                                      'Tunggu TT Balik',
                                      'Sudah Email / Upload'
                                    )
                                  }
                                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                                    inv.status === 'Tunggu TT Balik'
                                      ? 'bg-amber-600 text-white border-amber-600 font-bold'
                                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  2. Tunggu TT Balik
                                </button>
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <button
                                  onClick={() =>
                                    handleAdvanceStatus(inv, 'Berhasil TF', 'Confirmed (Selesai)')
                                  }
                                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                                    inv.status === 'Berhasil TF'
                                      ? 'bg-emerald-600 text-white border-emerald-600 font-bold'
                                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  3. Confirmed
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
