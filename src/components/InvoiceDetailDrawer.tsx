import React from 'react';
import {
  X,
  Clock,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Archive,
  Printer,
  Calendar,
  MapPin,
  UserCheck,
} from 'lucide-react';
import { CustomerMaster, InvoiceRecord } from '../types';
import {
  formatRupiah,
  formatTanggalIndo,
  hitungUmurHariKerja,
} from '../utils/terbilang';

interface InvoiceDetailDrawerProps {
  invoice: InvoiceRecord | null;
  customer?: CustomerMaster;
  onClose: () => void;
  onSendToPrint: (invoiceIds: string[]) => void;
}

export const InvoiceDetailDrawer: React.FC<InvoiceDetailDrawerProps> = ({
  invoice,
  customer,
  onClose,
  onSendToPrint,
}) => {
  if (!invoice) return null;

  const umurPending =
    invoice.status === 'Pending'
      ? hitungUmurHariKerja(invoice.tanggalMulaiPending || invoice.tglFaktur)
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px] no-print">
      <div className="relative w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col justify-between overflow-y-auto">
        <div>
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
            <div>
              <div className="text-xs text-slate-500 font-medium">
                Detail & Tracking Faktur · Asal {invoice.asalLokasi}
              </div>
              <h2 className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                #{invoice.noFaktur}
              </h2>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors"
              aria-label="Tutup Drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Info Utama */}
          <div className="p-6 space-y-6">
            <div className="grid grid-cols-2 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div>
                <div className="text-xs text-slate-500">Pelanggan</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {invoice.namaPelanggan}
                </div>
                {customer && (
                  <div className="text-xs text-slate-500 mt-1">
                    {customer.noPelanggan} · {customer.defaultSyarat} ({customer.topHari} Hari)
                  </div>
                )}
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Nilai Faktur</div>
                <div className="text-base font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                  {formatRupiah(invoice.nominal)}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Tgl Faktur: <span className="font-mono">{formatTanggalIndo(invoice.tglFaktur)}</span>
                </div>
              </div>
            </div>

            {/* Metadata Baris */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5" /> Kolektor
                </div>
                <div className="font-semibold text-slate-900 mt-1">
                  {invoice.kolektor || 'Belum Di-assign'}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" /> Kegiatan
                </div>
                <div className="font-semibold text-slate-900 mt-1">{invoice.tipeKegiatan}</div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" /> Status Saat Ini
                </div>
                <div className="font-semibold text-slate-900 mt-1">{invoice.status}</div>
              </div>
            </div>

            {/* Nomor Dokumen Tercetak & Jatuh Tempo */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">No. Tanda Terima / Kwitansi</div>
                <div className="font-mono font-semibold text-slate-900 mt-1">
                  TT: {invoice.noTandaTerima || 'Belum dicetak'}
                </div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  KW: {invoice.noKwitansi || 'Belum dicetak'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> Estimasi Jatuh Tempo & Arsip
                </div>
                <div className="font-mono font-semibold text-slate-900 mt-1">
                  JT: {formatTanggalIndo(invoice.tanggalJatuhTempo)}
                </div>
                <div className="font-mono text-slate-700 mt-0.5 flex items-center gap-1">
                  <Archive className="w-3 h-3" /> Box: {invoice.nomorBoxArsip || '-'}
                </div>
              </div>
            </div>

            {/* Peringatan Pending jika status Pending */}
            {invoice.status === 'Pending' && (
              <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  Status Pending ({umurPending} Hari Kerja)
                </div>
                <div className="mt-1">
                  Alasan Kendala: <span className="font-semibold">{invoice.alasanPending || '-'}</span>
                </div>
                <div className="mt-0.5 text-rose-700">
                  Mulai Pending: {formatTanggalIndo(invoice.tanggalMulaiPending)}
                </div>
              </div>
            )}

            {/* Kelengkapan Dokumen Fisik & Pajak */}
            <div>
              <h3 className="text-xs font-bold text-slate-700 mb-2">
                Kelengkapan Berkas & Verifikasi Pajak
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 text-xs">
                <div
                  className={`p-2 border rounded-md flex items-center gap-1.5 ${
                    invoice.verifikasiPajak
                      ? 'border-emerald-200 bg-emerald-50/50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50/60 text-amber-900'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Pajak: {invoice.verifikasiPajak ? 'OK' : 'Belum'}</span>
                </div>
                {[
                  { key: 'siAsli', label: 'SI Asli', val: invoice.cekDokumen.siAsli },
                  { key: 'siCopy', label: 'SI Copy', val: invoice.cekDokumen.siCopy },
                  { key: 'doAsli', label: 'DO Asli', val: invoice.cekDokumen.doAsli },
                  { key: 'doCopy', label: 'DO Copy', val: invoice.cekDokumen.doCopy },
                  { key: 'po', label: 'PO', val: invoice.cekDokumen.po },
                  { key: 'btb', label: 'BTB', val: invoice.cekDokumen.btb },
                ].map((d) => (
                  <div
                    key={d.key}
                    className={`p-2 border rounded-md ${
                      d.val
                        ? 'border-slate-300 bg-white text-slate-900 font-medium'
                        : 'border-slate-200 bg-slate-50 text-slate-400'
                    }`}
                  >
                    {d.label}: {d.val ? 'Ada' : '-'}
                  </div>
                ))}
              </div>
            </div>

            {/* Tracking Timeline */}
            <div>
              <h3 className="text-xs font-bold text-slate-700 mb-3 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Riwayat & Tracking Timeline
              </h3>
              <div className="space-y-3 border-l border-slate-200 ml-2 pl-4">
                {invoice.timeline.map((ev, idx) => (
                  <div key={idx} className="relative text-xs">
                    <div className="font-semibold text-slate-900">{ev.aksi}</div>
                    {ev.catatan && <div className="text-slate-600 mt-0.5">{ev.catatan}</div>}
                    <div className="text-slate-400 font-mono text-[11px] mt-0.5">
                      {new Date(ev.timestamp).toLocaleString('id-ID')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors"
          >
            Tutup
          </button>
          <button
            onClick={() => {
              onSendToPrint([invoice.id]);
              onClose();
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            Buka di Generator TT & Kwitansi
          </button>
        </div>
      </div>
    </div>
  );
};
