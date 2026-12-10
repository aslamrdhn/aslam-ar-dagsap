import React, { useMemo, useState } from 'react';
import {
  ClipboardPaste,
  PlusCircle,
  CheckCircle2,
  AlertOctagon,
  Sparkles,
  Trash2,
  Check,
  X,
  AlertTriangle,
} from 'lucide-react';
import { AsalLokasi, CustomerMaster, InvoiceRecord, TipeKegiatan } from '../types';
import { formatRupiah, getInfoHariIni } from '../utils/terbilang';
import {
  parseSheetDate,
  parseSheetNumber,
  sanitizeInvoiceId,
} from '../services/sheetsBridge';

interface IntakeModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  collectors: string[];
  activeSheetName: string;
  onAddInvoices: (newInvoices: InvoiceRecord[]) => void;
  onClose?: () => void;
}

interface ParsedRow {
  rawLine: string;
  tglFaktur: string;
  hasInvalidDate: boolean;
  noFaktur: string;
  namaPelanggan: string;
  nominal: number;
  asalLokasi: AsalLokasi;
  matchedCustomer?: CustomerMaster;
  kolektor: string;
  tipeKegiatan: TipeKegiatan;
  isDuplicateInDb: boolean;
  isDuplicateInPaste: boolean;
}

const SAMPLE_PASTE_TSV = `26/11/2026\t12600060477\tPT. SURYA BUANA LESTARIJAYA\t857.100\tSentul
28/11/2026\t12600088101\tPT. HERO SUPERMARKET TBK\tRp9.636.454\tGW
05-Des-26\t12600088102\tPT. BUMI BERKAH BOGA\tRp 618,368.03\tGW
2026-11-28\t12600088103\tABBASY MART\t1,375,400\tSentul`;

function normalizeCompanyName(name: string): string {
  return (name || '')
    .toUpperCase()
    .replace(/\b(PT|CV|UD|TBK|PERSERO)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

export const IntakeModule: React.FC<IntakeModuleProps> = ({
  invoices,
  customers,
  collectors,
  activeSheetName,
  onAddInvoices,
  onClose,
}) => {
  const { ymd } = getInfoHariIni();
  const [activeTab, setActiveTab] = useState<'paste' | 'manual'>('paste');
  const [defaultAsal, setDefaultAsal] = useState<AsalLokasi>('Sentul');
  const [rawPaste, setRawPaste] = useState<string>('');

  const [manTgl, setManTgl] = useState<string>(ymd);
  const [manNoFaktur, setManNoFaktur] = useState<string>('');
  const [manPelanggan, setManPelanggan] = useState<string>('');
  const [manNominal, setManNominal] = useState<string>('');
  const [manAsal, setManAsal] = useState<AsalLokasi>('Sentul');
  const [manKolektor, setManKolektor] = useState<string>(collectors[0] || 'Ackhif');
  const [manKegiatan, setManKegiatan] = useState<TipeKegiatan>('Tukar Faktur');
  const [manTglDibawa, setManTglDibawa] = useState<string>(ymd);

  const existingIds = useMemo(() => {
    const s = new Set<string>();
    invoices.forEach((i) => {
      s.add(i.noFaktur.trim().toUpperCase());
    });
    return s;
  }, [invoices]);

  // Pencocokan nama pelanggan presisi (exact match atau normalized core company name match)
  const findCustomerMatch = (name: string): CustomerMaster | undefined => {
    const q = (name || '').toUpperCase().trim();
    if (!q) return undefined;
    const exact = customers.find((c) => c.namaPelanggan.toUpperCase().trim() === q);
    if (exact) return exact;

    const normQ = normalizeCompanyName(q);
    if (!normQ) return undefined;
    return customers.find((c) => normalizeCompanyName(c.namaPelanggan) === normQ);
  };

  const parsedRows: ParsedRow[] = useMemo(() => {
    if (!rawPaste.trim()) return [];
    const lines = rawPaste
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const seenInPaste = new Set<string>();
    const results: ParsedRow[] = [];

    for (const line of lines) {
      if (/no\.?\s*faktur|nama\s*pelanggan/i.test(line)) continue;

      const cols = line.includes('\t')
        ? line.split('\t').map((c) => c.trim())
        : line.split(/[;|]/).map((c) => c.trim());

      let tglFaktur = ymd;
      let hasInvalidDate = false;
      let noFaktur = '';
      let namaPelanggan = '';
      let nominal = 0;
      let asalLokasi: AsalLokasi = defaultAsal;

      if (cols.length >= 4) {
        const parsedCol0Date = parseSheetDate(cols[0], '');
        const parsedCol1Date = parseSheetDate(cols[1], '');

        if (parsedCol0Date) {
          tglFaktur = parsedCol0Date;
          noFaktur = cols[1].replace(/\s+/g, '');
          namaPelanggan = cols[2];
          nominal = parseSheetNumber(cols[3]);
          if (cols[4] && /gw/i.test(cols[4])) asalLokasi = 'GW';
          else if (cols[4] && /sentul/i.test(cols[4])) asalLokasi = 'Sentul';
        } else if (parsedCol1Date) {
          noFaktur = cols[0].replace(/\s+/g, '');
          tglFaktur = parsedCol1Date;
          namaPelanggan = cols[2];
          nominal = parseSheetNumber(cols[3]);
          if (cols[4] && /gw/i.test(cols[4])) asalLokasi = 'GW';
          else if (cols[4] && /sentul/i.test(cols[4])) asalLokasi = 'Sentul';
        } else {
          // Format tanggal tidak dikenali: tandai peringatan
          hasInvalidDate = true;
          tglFaktur = ymd;
          noFaktur = cols[1].replace(/\s+/g, '');
          namaPelanggan = cols[2];
          nominal = parseSheetNumber(cols[3]);
        }
      } else if (cols.length === 3) {
        noFaktur = cols[0].replace(/\s+/g, '');
        namaPelanggan = cols[1];
        nominal = parseSheetNumber(cols[2]);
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
        hasInvalidDate,
        noFaktur,
        namaPelanggan: matched ? matched.namaPelanggan : namaPelanggan.toUpperCase(),
        nominal,
        asalLokasi,
        matchedCustomer: matched,
        kolektor,
        tipeKegiatan,
        isDuplicateInDb,
        isDuplicateInPaste,
      });
    }

    return results;
  }, [rawPaste, ymd, defaultAsal, existingIds, customers, collectors]);

  const validRows = useMemo(
    () =>
      parsedRows.filter(
        (r) =>
          !r.isDuplicateInDb &&
          !r.isDuplicateInPaste &&
          !r.hasInvalidDate &&
          Boolean(r.noFaktur)
      ),
    [parsedRows]
  );

  const handleImportValidRows = () => {
    if (validRows.length === 0) return;
    const nowIso = new Date().toISOString();
    const records: InvoiceRecord[] = validRows.map((r, idx) => {
      const cust = r.matchedCustomer;
      const cleanId = `${sanitizeInvoiceId(r.noFaktur)}_${activeSheetName}_${Date.now()}_${idx}`;
      return {
        id: cleanId,
        sheetName: activeSheetName,
        noFaktur: r.noFaktur,
        tglFaktur: r.tglFaktur,
        namaPelanggan: r.namaPelanggan,
        customerId: cust?.id,
        nominal: r.nominal,
        asalLokasi: r.asalLokasi,
        // Faktur baru masuk belum diverifikasi pajak/dokumen fisiknya
        verifikasiPajak: false,
        cekDokumen: {
          siAsli: false,
          siCopy: false,
          doAsli: false,
          doCopy: false,
          po: false,
          btb: false,
        },
        kolektor: r.kolektor,
        tipeKegiatan: r.tipeKegiatan,
        tanggalDibawa: ymd,
        status: r.tipeKegiatan === 'Tukar Faktur Online' ? 'Proses Online' : 'Siap Jalan',
        timeline: [
          {
            timestamp: nowIso,
            aksi: `Ditambahkan ke Tab "${activeSheetName}" via Smart Paste`,
          },
        ],
      };
    });

    onAddInvoices(records);
    setRawPaste('');
    if (onClose) onClose();
  };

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
    const cleanId = `${sanitizeInvoiceId(manNoFaktur.trim())}_${activeSheetName}_${Date.now()}`;
    const nominalNum = parseSheetNumber(manNominal);

    const newRecord: InvoiceRecord = {
      id: cleanId,
      sheetName: activeSheetName,
      noFaktur: manNoFaktur.trim(),
      tglFaktur: manTgl,
      namaPelanggan: matched ? matched.namaPelanggan : manPelanggan.toUpperCase().trim(),
      customerId: matched?.id,
      nominal: nominalNum,
      asalLokasi: manAsal,
      verifikasiPajak: false,
      cekDokumen: {
        siAsli: false,
        siCopy: false,
        doAsli: false,
        doCopy: false,
        po: false,
        btb: false,
      },
      kolektor: manKolektor,
      tipeKegiatan: manKegiatan,
      tanggalDibawa: manTglDibawa,
      status: manKegiatan === 'Tukar Faktur Online' ? 'Proses Online' : 'Siap Jalan',
      timeline: [
        {
          timestamp: new Date().toISOString(),
          aksi: `Ditambahkan ke Tab "${activeSheetName}" via Input Manual`,
        },
      ],
    };

    onAddInvoices([newRecord]);
    setManNoFaktur('');
    setManNominal('');
    if (onClose) onClose();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1D1D1F]/[0.1] pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-[-0.02em] text-[#1D1D1F]">
            Tambah Faktur ke Tab &ldquo;{activeSheetName}&rdquo;
          </h2>
          <p className="text-[12px] text-[#1D1D1F]/65 mt-0.5">
            Otomatis dikirim ke Google Sheets (<code className="font-mono font-semibold text-[#1D1D1F]">appendRows</code>) &amp; disimpan lokal
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F5F5F7] rounded-full border border-[#1D1D1F]/[0.12]">
            <button
              type="button"
              onClick={() => setActiveTab('paste')}
              className={`px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'paste'
                  ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                  : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste Excel / Sheets
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('manual')}
              className={`px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'manual'
                  ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                  : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
              }`}
            >
              <PlusCircle className="w-3.5 h-3.5" />
              Input Manual
            </button>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal"
              className="w-8 h-8 rounded-full bg-[#1D1D1F] hover:bg-[#1D1D1F]/85 flex items-center justify-center text-[#FFFFFF] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {activeTab === 'paste' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-[#1D1D1F]/65">
              Format: Tanggal · No Faktur · Nama Pelanggan · Nominal · [Sentul/GW]
            </span>
            <div className="flex items-center gap-2">
              <select
                aria-label="Pilih asal lokasi default"
                value={defaultAsal}
                onChange={(e) => setDefaultAsal(e.target.value as AsalLokasi)}
                className="px-3 py-1.5 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] font-medium text-[#1D1D1F] focus:outline-none focus:border-[#1D1D1F]"
              >
                <option value="Sentul">Asal: Sentul</option>
                <option value="GW">Asal: GW</option>
              </select>

              <button
                type="button"
                onClick={() => setRawPaste(SAMPLE_PASTE_TSV)}
                className="px-3 py-1.5 rounded-xl font-medium text-[#1D1D1F] bg-[#1D1D1F]/[0.08] hover:bg-[#1D1D1F]/[0.14] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Contoh Paste
              </button>

              {rawPaste && (
                <button
                  type="button"
                  onClick={() => setRawPaste('')}
                  className="px-2.5 py-1.5 rounded-xl font-medium text-[#1D1D1F]/70 hover:bg-[#1D1D1F]/[0.08] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Bersihkan
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={5}
            aria-label="Area tempel data faktur dari Excel atau Google Sheets"
            value={rawPaste}
            onChange={(e) => setRawPaste(e.target.value)}
            placeholder="Tempel (Ctrl+V) baris dari spreadsheet Sentul / GW di sini..."
            className="w-full p-3.5 rounded-2xl text-xs font-mono bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] focus:outline-none focus:border-[#1D1D1F] focus:bg-[#FFFFFF] focus:ring-3 focus:ring-[#1D1D1F]/10 transition-all"
          />

          {parsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[#1D1D1F]/70">
                  Terbaca <strong className="text-[#1D1D1F]">{parsedRows.length}</strong> baris ·{' '}
                  <strong className="text-[#0066CC]">{validRows.length} Siap Tambah</strong> ·{' '}
                  <strong className="text-[#1D1D1F]">
                    {parsedRows.length - validRows.length} Ditolak (Duplikat / Tanggal Invalid)
                  </strong>
                </div>

                <button
                  type="button"
                  onClick={handleImportValidRows}
                  disabled={validRows.length === 0}
                  className="px-5 py-2.5 text-[13px] font-medium text-[#FFFFFF] bg-[#0066CC] hover:bg-[#0066CC]/90 rounded-full disabled:opacity-40 flex items-center gap-1.5 cursor-pointer transition-all"
                >
                  <Check className="w-4 h-4" />
                  Tambahkan {validRows.length} Baris ke Tab &ldquo;{activeSheetName}&rdquo;
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-[#1D1D1F]/[0.14] max-h-60">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1D1D1F] bg-[#1D1D1F] text-[11px] font-semibold text-[#F5F5F7]">
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Tgl Faktur</th>
                      <th className="py-2.5 px-3">No. Faktur</th>
                      <th className="py-2.5 px-3">Pelanggan</th>
                      <th className="py-2.5 px-3 text-right">Nominal</th>
                      <th className="py-2.5 px-3">Kolektor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1D1D1F]/[0.08] text-xs">
                    {parsedRows.map((row, idx) => {
                      const isDup = row.isDuplicateInDb || row.isDuplicateInPaste;
                      return (
                        <tr
                          key={idx}
                          className={
                            isDup || row.hasInvalidDate
                              ? 'bg-[#F5F5F7] text-[#1D1D1F]/60'
                              : idx % 2 === 1
                              ? 'bg-[#F5F5F7]/70'
                              : 'bg-[#FFFFFF]'
                          }
                        >
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {isDup ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-[#1D1D1F]">
                                <AlertOctagon className="w-3.5 h-3.5" />
                                Duplikat
                              </span>
                            ) : row.hasInvalidDate ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-[#1D1D1F]">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Tgl Invalid
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-[#0066CC]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Siap
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono">{row.tglFaktur}</td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-[#1D1D1F]">{row.noFaktur}</td>
                          <td className="py-2.5 px-3 font-semibold text-[#1D1D1F]">{row.namaPelanggan}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatRupiah(row.nominal)}
                          </td>
                          <td className="py-2.5 px-3">{row.kolektor}</td>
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
        <form onSubmit={handleManualSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
            <div>
              <label htmlFor="man-no-faktur" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Nomor Faktur *
              </label>
              <input
                id="man-no-faktur"
                type="text"
                required
                value={manNoFaktur}
                onChange={(e) => setManNoFaktur(e.target.value)}
                placeholder="12600060499"
                className={`w-full px-3.5 min-h-[40px] rounded-xl font-mono border focus:outline-none transition-all ${
                  manualIsDuplicate
                    ? 'border-[#1D1D1F] bg-[#F5F5F7]'
                    : 'border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:ring-3 focus:ring-[#1D1D1F]/10'
                }`}
              />
            </div>

            <div>
              <label htmlFor="man-tgl-faktur" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Tanggal Faktur *
              </label>
              <input
                id="man-tgl-faktur"
                type="date"
                required
                value={manTgl}
                onChange={(e) => setManTgl(e.target.value)}
                className="w-full px-3.5 min-h-[40px] rounded-xl font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="man-pelanggan" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Nama Pelanggan *
              </label>
              <input
                id="man-pelanggan"
                type="text"
                required
                list="master-cust-list"
                value={manPelanggan}
                onChange={(e) => handleManualCustomerChange(e.target.value)}
                placeholder="Ketik nama PT..."
                className="w-full px-3.5 min-h-[40px] rounded-xl border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
              <datalist id="master-cust-list">
                {customers.map((c) => (
                  <option key={c.id} value={c.namaPelanggan}>
                    {c.defaultKolektor} — {c.metodeTF}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label htmlFor="man-nominal" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Nominal (Rp)
              </label>
              <input
                id="man-nominal"
                type="text"
                value={manNominal}
                onChange={(e) => setManNominal(e.target.value)}
                placeholder="857.100 (Bisa 0 dulu)"
                className="w-full px-3.5 min-h-[40px] rounded-xl font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="man-kolektor" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Kolektor
              </label>
              <select
                id="man-kolektor"
                value={manKolektor}
                onChange={(e) => setManKolektor(e.target.value)}
                className="w-full px-3.5 min-h-[40px] rounded-xl border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              >
                {collectors.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="man-kegiatan" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Kegiatan
              </label>
              <select
                id="man-kegiatan"
                value={manKegiatan}
                onChange={(e) => setManKegiatan(e.target.value as TipeKegiatan)}
                className="w-full px-3.5 min-h-[40px] rounded-xl border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              >
                <option value="Tukar Faktur">Tukar Faktur</option>
                <option value="Tukar Faktur Online">Tukar Faktur Online</option>
                <option value="Mengurus Faktur pending">Mengurus Faktur pending</option>
                <option value="Antar Faktur Lunas">Antar Faktur Lunas</option>
              </select>
            </div>

            <div>
              <label htmlFor="man-tgl-dibawa" className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Tanggal Dibawa
              </label>
              <input
                id="man-tgl-dibawa"
                type="date"
                value={manTglDibawa}
                onChange={(e) => setManTglDibawa(e.target.value)}
                className="w-full px-3.5 min-h-[40px] rounded-xl font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end pt-4 border-t border-[#1D1D1F]/[0.1]">
            <button
              type="submit"
              disabled={manualIsDuplicate || !manNoFaktur.trim()}
              className="px-6 py-2.5 text-[13px] font-medium text-[#FFFFFF] bg-[#0066CC] hover:bg-[#0066CC]/90 rounded-full disabled:opacity-40 cursor-pointer transition-all"
            >
              Simpan &amp; Append ke Sheets
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
