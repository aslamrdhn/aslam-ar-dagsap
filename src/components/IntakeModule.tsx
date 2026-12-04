import React, { useMemo, useState } from 'react';
import {
  ClipboardPaste,
  PlusCircle,
  CheckCircle2,
  AlertOctagon,
  Sparkles,
  Trash2,
  Check,
} from 'lucide-react';
import { AsalLokasi, CustomerMaster, InvoiceRecord, TipeKegiatan } from '../types';
import { formatRupiah, getInfoHariIni } from '../utils/terbilang';
import { sanitizeInvoiceId } from '../firebaseService';

interface IntakeModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  collectors: string[];
  onAddInvoices: (newInvoices: InvoiceRecord[]) => void;
}

interface ParsedRow {
  rawLine: string;
  tglFaktur: string;
  noFaktur: string;
  namaPelanggan: string;
  nominal: number;
  asalLokasi: AsalLokasi;
  matchedCustomer?: CustomerMaster;
  kolektor: string;
  tipeKegiatan: TipeKegiatan;
  isDuplicateInDb: boolean;
  isDuplicateInPaste: boolean;
  verifikasiPajak: boolean;
}

function normalisasiTanggalInput(raw: string, fallbackYmd: string): string {
  const s = (raw || '').trim();
  if (!s) return fallbackYmd;
  // Cek YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Cek DD/MM/YYYY atau DD-MM-YYYY
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    const d = m[1].padStart(2, '0');
    const mo = m[2].padStart(2, '0');
    let y = m[3];
    if (y.length === 2) y = '20' + y;
    return `${y}-${mo}-${d}`;
  }
  return fallbackYmd;
}

function bersihkanNominal(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return 0;
  // Hilangkan Rp dan spasi
  const clean = s.replace(/[Rp\s]/gi, '');
  // Deteksi jika berakhir dengan .00 atau ,00
  const withoutDec = clean.replace(/[.,]\d{2}$/, '');
  const digitsOnly = withoutDec.replace(/[^\d]/g, '');
  return parseInt(digitsOnly || '0', 10);
}

const SAMPLE_PASTE_TSV = `26/11/2026\t12600060477\tPT. SURYA BUANA LESTARIJAYA\t857.100\tSentul
28/11/2026\t12600088101\tPT. HERO SUPERMARKET TBK\t14.250.000\tGW
28/11/2026\t12600088102\tPT. BUMI BERKAH BOGA\t6.780.000\tGW
28/11/2026\t12600088103\tABBASY MART\t3.420.000\tSentul`;

export const IntakeModule: React.FC<IntakeModuleProps> = ({
  invoices,
  customers,
  collectors,
  onAddInvoices,
}) => {
  const { ymd } = getInfoHariIni();
  const [activeTab, setActiveTab] = useState<'paste' | 'manual'>('paste');
  const [defaultAsal, setDefaultAsal] = useState<AsalLokasi>('Sentul');
  const [rawPaste, setRawPaste] = useState<string>('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // State Input Manual Cepat
  const [manTgl, setManTgl] = useState<string>(ymd);
  const [manNoFaktur, setManNoFaktur] = useState<string>('');
  const [manPelanggan, setManPelanggan] = useState<string>('');
  const [manNominal, setManNominal] = useState<string>('');
  const [manAsal, setManAsal] = useState<AsalLokasi>('Sentul');
  const [manKolektor, setManKolektor] = useState<string>(collectors[0] || 'Ackhif');
  const [manKegiatan, setManKegiatan] = useState<TipeKegiatan>('Tukar Faktur');
  const [manPajak, setManPajak] = useState<boolean>(true);
  const [manDok, setManDok] = useState({
    siAsli: true,
    siCopy: false,
    doAsli: true,
    doCopy: false,
    po: false,
    btb: false,
  });

  const existingIds = useMemo(() => {
    const s = new Set<string>();
    invoices.forEach((i) => {
      s.add(i.noFaktur.trim().toUpperCase());
      s.add(sanitizeInvoiceId(i.noFaktur).toUpperCase());
    });
    return s;
  }, [invoices]);

  const findCustomerMatch = (name: string): CustomerMaster | undefined => {
    const q = (name || '').toUpperCase().trim();
    if (!q) return undefined;
    const exact = customers.find((c) => c.namaPelanggan.toUpperCase().trim() === q);
    if (exact) return exact;
    return customers.find(
      (c) =>
        c.namaPelanggan.toUpperCase().includes(q) ||
        q.includes(c.namaPelanggan.toUpperCase())
    );
  };

  // Auto-parse TSV / CSV
  const parsedRows: ParsedRow[] = useMemo(() => {
    if (!rawPaste.trim()) return [];
    const lines = rawPaste
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const seenInPaste = new Set<string>();
    const results: ParsedRow[] = [];

    for (const line of lines) {
      // Abaikan baris header jika ada kata "No Faktur" atau "Pelanggan"
      if (/no\.?\s*faktur|nama\s*pelanggan/i.test(line)) continue;

      const cols = line.includes('\t')
        ? line.split('\t').map((c) => c.trim())
        : line.split(/[;|]/).map((c) => c.trim());

      let tglFaktur = ymd;
      let noFaktur = '';
      let namaPelanggan = '';
      let nominal = 0;
      let asalLokasi: AsalLokasi = defaultAsal;

      if (cols.length >= 4) {
        // Deteksi cerdas kolom Tanggal | No Faktur | Nama Pelanggan | Nominal | [Asal]
        const col0IsDate = /\d{1,4}[\/\-]\d{1,2}[\/\-]\d{1,4}/.test(cols[0]);
        if (col0IsDate) {
          tglFaktur = normalisasiTanggalInput(cols[0], ymd);
          noFaktur = cols[1].replace(/\s+/g, '');
          namaPelanggan = cols[2];
          nominal = bersihkanNominal(cols[3]);
          if (cols[4] && /gw/i.test(cols[4])) asalLokasi = 'GW';
          else if (cols[4] && /sentul/i.test(cols[4])) asalLokasi = 'Sentul';
        } else {
          // Format alternatif: No Faktur | Tanggal | Nama Pelanggan | Nominal
          noFaktur = cols[0].replace(/\s+/g, '');
          tglFaktur = normalisasiTanggalInput(cols[1], ymd);
          namaPelanggan = cols[2];
          nominal = bersihkanNominal(cols[3]);
        }
      } else if (cols.length === 3) {
        noFaktur = cols[0].replace(/\s+/g, '');
        namaPelanggan = cols[1];
        nominal = bersihkanNominal(cols[2]);
      } else {
        continue;
      }

      if (!noFaktur) continue;

      const upperNo = noFaktur.toUpperCase();
      const isDuplicateInDb = existingIds.has(upperNo);
      const isDuplicateInPaste = seenInPaste.has(upperNo);
      seenInPaste.add(upperNo);

      const matched = findCustomerMatch(namaPelanggan);
      const kolektor = matched ? matched.defaultKolektor : collectors[0] || 'Ackhif';
      const tipeKegiatan: TipeKegiatan =
        matched?.metodeTF === 'TF Online'
          ? 'Tukar Faktur Online'
          : matched?.topHari === 0
          ? 'Antar Faktur Lunas'
          : 'Tukar Faktur';

      results.push({
        rawLine: line,
        tglFaktur,
        noFaktur,
        namaPelanggan: matched ? matched.namaPelanggan : namaPelanggan.toUpperCase(),
        nominal,
        asalLokasi,
        matchedCustomer: matched,
        kolektor,
        tipeKegiatan,
        isDuplicateInDb,
        isDuplicateInPaste,
        verifikasiPajak: true,
      });
    }

    return results;
  }, [rawPaste, ymd, defaultAsal, existingIds, customers, collectors]);

  const validRows = useMemo(
    () => parsedRows.filter((r) => !r.isDuplicateInDb && !r.isDuplicateInPaste && r.noFaktur),
    [parsedRows]
  );

  const handleImportValidRows = () => {
    if (validRows.length === 0) return;
    const nowIso = new Date().toISOString();
    const records: InvoiceRecord[] = validRows.map((r) => {
      const cust = r.matchedCustomer;
      const cleanId = sanitizeInvoiceId(r.noFaktur);
      return {
        id: cleanId,
        noFaktur: r.noFaktur,
        tglFaktur: r.tglFaktur,
        namaPelanggan: r.namaPelanggan,
        customerId: cust?.id,
        nominal: r.nominal,
        asalLokasi: r.asalLokasi,
        verifikasiPajak: r.verifikasiPajak,
        cekDokumen: {
          siAsli: cust ? cust.wajibDokumen.siAsli : true,
          siCopy: cust ? cust.wajibDokumen.siCopy : false,
          doAsli: cust ? cust.wajibDokumen.doAsli : true,
          doCopy: cust ? cust.wajibDokumen.doCopy : false,
          po: cust ? cust.wajibDokumen.po : false,
          btb: cust ? cust.wajibDokumen.btb : false,
        },
        kolektor: r.kolektor,
        tipeKegiatan: r.tipeKegiatan,
        status: r.tipeKegiatan === 'Tukar Faktur Online' ? 'Proses Online' : 'Siap Jalan',
        onlineChecklist:
          r.tipeKegiatan === 'Tukar Faktur Online'
            ? { pdfInvoice: true, fakturPajak: true, btbPo: false }
            : undefined,
        timeline: [
          {
            timestamp: nowIso,
            aksi: `Diterima dari ${r.asalLokasi} (Smart Paste Intake)`,
            catatan: cust
              ? `Auto-match Master: ${cust.noPelanggan} · Kolektor ${r.kolektor}`
              : 'Pelanggan baru / belum terdaftar di Master',
          },
        ],
      };
    });

    onAddInvoices(records);
    setRawPaste('');
    setToastMsg(`Berhasil menyimpan ${records.length} faktur baru ke database.`);
    setTimeout(() => setToastMsg(null), 4000);
  };

  // Handler saat nama pelanggan manual diketik -> auto-fill dari Master
  const handleManualCustomerChange = (val: string) => {
    setManPelanggan(val);
    const matched = findCustomerMatch(val);
    if (matched) {
      setManKolektor(matched.defaultKolektor);
      setManKegiatan(
        matched.metodeTF === 'TF Online'
          ? 'Tukar Faktur Online'
          : matched.topHari === 0
          ? 'Antar Faktur Lunas'
          : 'Tukar Faktur'
      );
      setManDok({
        siAsli: matched.wajibDokumen.siAsli,
        siCopy: matched.wajibDokumen.siCopy,
        doAsli: matched.wajibDokumen.doAsli,
        doCopy: matched.wajibDokumen.doCopy,
        po: matched.wajibDokumen.po,
        btb: matched.wajibDokumen.btb,
      });
    }
  };

  const manualIsDuplicate = useMemo(() => {
    if (!manNoFaktur.trim()) return false;
    return existingIds.has(manNoFaktur.trim().toUpperCase());
  }, [manNoFaktur, existingIds]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manNoFaktur.trim() || !manPelanggan.trim() || manualIsDuplicate) return;

    const matched = findCustomerMatch(manPelanggan);
    const cleanId = sanitizeInvoiceId(manNoFaktur.trim());
    const nominalNum = bersihkanNominal(manNominal);

    const newRecord: InvoiceRecord = {
      id: cleanId,
      noFaktur: manNoFaktur.trim(),
      tglFaktur: manTgl,
      namaPelanggan: matched ? matched.namaPelanggan : manPelanggan.toUpperCase().trim(),
      customerId: matched?.id,
      nominal: nominalNum,
      asalLokasi: manAsal,
      verifikasiPajak: manPajak,
      cekDokumen: { ...manDok },
      kolektor: manKolektor,
      tipeKegiatan: manKegiatan,
      status: manKegiatan === 'Tukar Faktur Online' ? 'Proses Online' : 'Siap Jalan',
      onlineChecklist:
        manKegiatan === 'Tukar Faktur Online'
          ? { pdfInvoice: true, fakturPajak: manPajak, btbPo: manDok.btb || manDok.po }
          : undefined,
      timeline: [
        {
          timestamp: new Date().toISOString(),
          aksi: `Input Manual Faktur (${manAsal})`,
          catatan: `Kolektor: ${manKolektor} · ${manKegiatan}`,
        },
      ],
    };

    onAddInvoices([newRecord]);
    setManNoFaktur('');
    setManNominal('');
    setToastMsg(`Faktur #${newRecord.noFaktur} berhasil ditambahkan.`);
    setTimeout(() => setToastMsg(null), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Header & Segmented Switch */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Intake Faktur Kiriman Sentul & GW
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Auto-match Master Pelanggan, pengisian jadwal & kolektor otomatis, serta proteksi anti-duplikat nomor faktur
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            onClick={() => setActiveTab('paste')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'paste'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            Tab 1: Smart Paste Spreadsheet
          </button>
          <button
            onClick={() => setActiveTab('manual')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'manual'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <PlusCircle className="w-3.5 h-3.5" />
            Tab 2: Input Manual Cepat
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {toastMsg}
        </div>
      )}

      {activeTab === 'paste' ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Tempel Baris dari Google Sheets / Excel (SENTUL / GW)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Format kolom yang didukung: <span className="font-mono">Tanggal | No Faktur | Nama Pelanggan | Nominal | [Sentul/GW]</span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 text-xs">
                <span className="text-slate-600 font-medium">Default Asal:</span>
                <select
                  value={defaultAsal}
                  onChange={(e) => setDefaultAsal(e.target.value as AsalLokasi)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-semibold text-slate-900"
                >
                  <option value="Sentul">Sentul</option>
                  <option value="GW">GW</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setRawPaste(SAMPLE_PASTE_TSV)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors flex items-center gap-1 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Muat Contoh Paste (1 Duplikat + 3 Baru)
              </button>

              {rawPaste && (
                <button
                  type="button"
                  onClick={() => setRawPaste('')}
                  className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 rounded-md transition-colors flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Bersihkan
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={6}
            value={rawPaste}
            onChange={(e) => setRawPaste(e.target.value)}
            placeholder="Salin (Ctrl+C) baris dari spreadsheet kiriman Sentul/GW lalu tempel (Ctrl+V) di sini..."
            className="w-full p-3.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:bg-white"
          />

          {/* Tabel Preview Hasil Parse */}
          {parsedRows.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs text-slate-600">
                  Terdeteksi <span className="font-bold text-slate-900">{parsedRows.length}</span> baris ·{' '}
                  <span className="font-bold text-emerald-700">{validRows.length} Siap Masuk</span> ·{' '}
                  <span className="font-bold text-rose-700">
                    {parsedRows.length - validRows.length} Duplikat Dilewati
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleImportValidRows}
                  disabled={validRows.length === 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <Check className="w-4 h-4" />
                  Simpan {validRows.length} Faktur Valid ke Database
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Status Validasi</th>
                      <th className="py-2.5 px-3">Tgl Faktur</th>
                      <th className="py-2.5 px-3">No. Faktur</th>
                      <th className="py-2.5 px-3">Nama Pelanggan (Auto-Match)</th>
                      <th className="py-2.5 px-3 text-right">Nominal</th>
                      <th className="py-2.5 px-3">Asal</th>
                      <th className="py-2.5 px-3">Kolektor & Metode</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {parsedRows.map((row, idx) => {
                      const isDup = row.isDuplicateInDb || row.isDuplicateInPaste;
                      return (
                        <tr
                          key={idx}
                          className={isDup ? 'bg-rose-50/80 text-rose-900' : 'bg-white'}
                        >
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {isDup ? (
                              <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                                <AlertOctagon className="w-3.5 h-3.5" />
                                DUPLIKAT — DILEWATI
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                SIAP IMPORT
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums">{row.tglFaktur}</td>
                          <td className="py-2.5 px-3 font-mono font-bold tabular-nums">
                            {row.noFaktur}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold">{row.namaPelanggan}</div>
                            {row.matchedCustomer ? (
                              <div className="text-[11px] text-emerald-700">
                                Match Master: {row.matchedCustomer.noPelanggan} · {row.matchedCustomer.defaultSyarat} · Kwitansi {row.matchedCustomer.aturanKwitansi}
                              </div>
                            ) : (
                              <div className="text-[11px] text-amber-700">
                                Belum ada di Master (Menggunakan aturan default)
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatRupiah(row.nominal)}
                          </td>
                          <td className="py-2.5 px-3">{row.asalLokasi}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold">{row.kolektor}</span> ·{' '}
                            <span className="text-slate-600">{row.tipeKegiatan}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Form Input Manual Cepat */
        <form
          onSubmit={handleManualSubmit}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-5"
        >
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Tambah Faktur Satuan (Autocomplete Master Pelanggan)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ketik nama pelanggan untuk otomatis mengisi Kolektor, Tipe Kegiatan, dan Checklist Dokumen Wajib
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nomor Faktur *
              </label>
              <input
                type="text"
                required
                value={manNoFaktur}
                onChange={(e) => setManNoFaktur(e.target.value)}
                placeholder="Contoh: 12600060499"
                className={`w-full px-3 py-2 text-xs font-mono border rounded-lg focus:outline-none focus:ring-2 ${
                  manualIsDuplicate
                    ? 'border-rose-400 bg-rose-50 text-rose-900 focus:ring-rose-600'
                    : 'border-slate-300 bg-white text-slate-900 focus:ring-slate-900'
                }`}
              />
              {manualIsDuplicate && (
                <p className="text-[11px] font-bold text-rose-600 mt-1">
                  DUPLIKAT: Nomor faktur ini sudah terdaftar!
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tanggal Faktur *
              </label>
              <input
                type="date"
                required
                value={manTgl}
                onChange={(e) => setManTgl(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Pelanggan *
              </label>
              <input
                type="text"
                required
                list="daftar-master-pelanggan"
                value={manPelanggan}
                onChange={(e) => handleManualCustomerChange(e.target.value)}
                placeholder="Ketik atau pilih dari Master Pelanggan..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <datalist id="daftar-master-pelanggan">
                {customers.map((c) => (
                  <option key={c.id} value={c.namaPelanggan}>
                    {c.noPelanggan} — Kolektor: {c.defaultKolektor} ({c.metodeTF})
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nominal Faktur (Rp) *
              </label>
              <input
                type="text"
                required
                value={manNominal}
                onChange={(e) => setManNominal(e.target.value)}
                placeholder="Contoh: 857100 atau 10.500.000"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Lokasi Asal
              </label>
              <select
                value={manAsal}
                onChange={(e) => setManAsal(e.target.value as AsalLokasi)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Sentul">Sentul</option>
                <option value="GW">GW</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kolektor Penanggung Jawab
              </label>
              <select
                value={manKolektor}
                onChange={(e) => setManKolektor(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {collectors.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tipe Kegiatan
              </label>
              <select
                value={manKegiatan}
                onChange={(e) => setManKegiatan(e.target.value as TipeKegiatan)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Tukar Faktur">Tukar Faktur</option>
                <option value="Tukar Faktur Online">Tukar Faktur Online</option>
                <option value="Mengurus Faktur pending">Mengurus Faktur pending</option>
                <option value="Antar Faktur Lunas">Antar Faktur Lunas</option>
              </select>
            </div>
          </div>

          {/* Checklist Verifikasi Fisik & Pajak */}
          <div className="pt-2 border-t border-slate-200">
            <div className="text-xs font-semibold text-slate-700 mb-2.5">
              Checklist Verifikasi Fisik & Pajak
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 font-semibold text-emerald-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manPajak}
                  onChange={(e) => setManPajak(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Verifikasi Pajak OK (E-Faktur)
              </label>
              {[
                { key: 'siAsli', label: 'SI Asli' },
                { key: 'siCopy', label: 'SI Copy' },
                { key: 'doAsli', label: 'DO Asli' },
                { key: 'doCopy', label: 'DO Copy' },
                { key: 'po', label: 'PO' },
                { key: 'btb', label: 'BTB' },
              ].map((item) => (
                <label key={item.key} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={manDok[item.key as keyof typeof manDok]}
                    onChange={(e) =>
                      setManDok((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="rounded border-slate-300"
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={manualIsDuplicate || !manNoFaktur.trim()}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors flex items-center gap-1.5"
            >
              <PlusCircle className="w-4 h-4" />
              Simpan Faktur Baru
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
