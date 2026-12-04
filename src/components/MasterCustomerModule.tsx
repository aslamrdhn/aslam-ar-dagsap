import React, { useMemo, useState } from 'react';
import {
  Database,
  Plus,
  Edit3,
  Trash2,
  UploadCloud,
  CheckCircle2,
  Sparkles,
  Search,
  X,
} from 'lucide-react';
import { AturanKwitansi, CustomerMaster, MetodeTF } from '../types';
import { parseTopHari } from '../utils/terbilang';

interface MasterCustomerModuleProps {
  customers: CustomerMaster[];
  collectors: string[];
  onSaveCustomer: (cust: CustomerMaster) => void;
  onDeleteCustomer: (id: string) => void;
  onBulkMergeCustomers: (merged: CustomerMaster[]) => void;
  storageMode: 'local' | 'firebase';
  onSyncChunksToCloud?: () => Promise<void>;
  isSyncingCloud?: boolean;
}

const SAMPLE_SHEET_DB = `C-0201\tPT. DIAMOND COLD STORAGE\t021-88997711\tSls-KeyAccount\tNet 30\tS\tSI Asli, DO Asli, PO, BTB
C-0202\tPT. SUPARMA TBK\t031-7491234\tSls-GW 02\tNet 14\tS\tSI Asli, DO Asli, Kwitansi Asli
C-0203\tCV. PANGAN MAKMUR SENTOSA\t0251-8654321\tSls-Sentul 01\tC.O.D\tS\tSI Asli, DO Asli`;

const SAMPLE_SHEET_JADWAL = `PT. DIAMOND COLD STORAGE\tAckhif\tTF Kolektor\tSelasa, Kamis\t09:00 - 14:00\tPisah\tWajib BTB stempel gudang
PT. SUPARMA TBK\tRipgie\tTF Online\tSenin, Selasa, Rabu, Kamis, Jumat\t08:00 - 16:00\tGabung\tap@suparma.co.id
CV. PANGAN MAKMUR SENTOSA\tHendra\tTF Kolektor\tSenin, Rabu, Jumat\t09:00 - 15:00\tGabung\tAntar Faktur Lunas`;

function parseHariList(raw: string): string[] {
  const s = (raw || '').toLowerCase();
  if (s.includes('sen-jum') || s.includes('senin-jumat') || s.includes('setiap hari')) {
    return ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];
  }
  const mapHari: { key: string; val: string }[] = [
    { key: 'sen', val: 'Senin' },
    { key: 'sel', val: 'Selasa' },
    { key: 'rab', val: 'Rabu' },
    { key: 'kam', val: 'Kamis' },
    { key: 'jum', val: 'Jumat' },
    { key: 'sab', val: 'Sabtu' },
  ];
  const hasil: string[] = [];
  mapHari.forEach((h) => {
    if (s.includes(h.key)) hasil.push(h.val);
  });
  return hasil.length > 0 ? hasil : ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];
}

export const MasterCustomerModule: React.FC<MasterCustomerModuleProps> = ({
  customers,
  collectors,
  onSaveCustomer,
  onDeleteCustomer,
  onBulkMergeCustomers,
  storageMode,
  onSyncChunksToCloud,
  isSyncingCloud,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterMetode, setFilterMetode] = useState<string>('ALL');
  const [activeView, setActiveView] = useState<'table' | 'wizard'>('table');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Modal Form Edit / Tambah Pelanggan
  const [editingCustomer, setEditingCustomer] = useState<CustomerMaster | null>(null);

  // Wizard 2-Langkah Bulk Import (3.000 Data)
  const [rawDbPaste, setRawDbPaste] = useState<string>('');
  const [rawJadwalPaste, setRawJadwalPaste] = useState<string>('');

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (filterMetode !== 'ALL' && c.metodeTF !== filterMetode) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        c.namaPelanggan.toLowerCase().includes(q) ||
        c.noPelanggan.toLowerCase().includes(q) ||
        c.defaultKolektor.toLowerCase().includes(q) ||
        (c.emailAtauPortalOnline || '').toLowerCase().includes(q)
      );
    });
  }, [customers, searchQuery, filterMetode]);

  const totalChunksNeeded = Math.ceil(customers.length / 250) || 1;

  const handleOpenNewModal = () => {
    setEditingCustomer({
      id: `CUST-${Date.now()}`,
      noPelanggan: `C-${String(customers.length + 101).padStart(4, '0')}`,
      namaPelanggan: '',
      telepon: '',
      namaKontak: '',
      penjual: '',
      defaultSyarat: 'Net 30',
      topHari: 30,
      jenisPajak: 'S',
      defaultKolektor: collectors[0] || 'Ackhif',
      metodeTF: 'TF Kolektor',
      hariTF: ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'],
      jamTF: '09:00 - 15:00',
      aturanKwitansi: 'Gabung',
      wajibDokumen: {
        siAsli: true,
        siCopy: false,
        doAsli: true,
        doCopy: false,
        po: false,
        btb: false,
        kwitansiAsli: false,
        fakturPajak: true,
      },
      emailAtauPortalOnline: '',
      keterangan: '',
    });
  };

  const handleSaveModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer || !editingCustomer.namaPelanggan.trim()) return;
    const normalized: CustomerMaster = {
      ...editingCustomer,
      namaPelanggan: editingCustomer.namaPelanggan.toUpperCase().trim(),
      topHari: parseTopHari(editingCustomer.defaultSyarat),
    };
    onSaveCustomer(normalized);
    setEditingCustomer(null);
    showToast(`Data pelanggan ${normalized.namaPelanggan} berhasil disimpan.`);
  };

  // Proses 2-Langkah Bulk Import (Tab DB + Tab JADWAL TUKAR FAKTUR)
  const handleProcessBulkWizard = () => {
    const mapByName = new Map<string, CustomerMaster>();
    customers.forEach((c) => {
      mapByName.set(c.namaPelanggan.toUpperCase().trim(), { ...c });
    });

    let importedDbCount = 0;
    let mergedJadwalCount = 0;

    // Langkah 1: Parse Sheet DB (No Pelanggan | Nama Pelanggan | Telepon | Penjual | Syarat | Jenis Pajak | Dokumen)
    if (rawDbPaste.trim()) {
      const lines = rawDbPaste
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      lines.forEach((line, idx) => {
        if (/no\.?\s*pelanggan|nama\s*pelanggan/i.test(line)) return;
        const cols = line.includes('\t')
          ? line.split('\t').map((s) => s.trim())
          : line.split(/[;|]/).map((s) => s.trim());

        if (cols.length < 2) return;
        const noPel = cols[0] || `C-IMP-${idx + 1}`;
        const nama = (cols[1] || '').toUpperCase().trim();
        if (!nama) return;

        const telp = cols[2] || '';
        const penjual = cols[3] || '';
        const syarat = cols[4] || 'Net 30';
        const pajak = cols[5] || 'S';
        const dokRaw = (cols[6] || '').toLowerCase();

        const existing = mapByName.get(nama);
        const cust: CustomerMaster = existing || {
          id: `CUST-IMP-${Date.now()}-${idx}`,
          noPelanggan: noPel,
          namaPelanggan: nama,
          defaultSyarat: syarat,
          topHari: parseTopHari(syarat),
          jenisPajak: pajak,
          defaultKolektor: collectors[0] || 'Ackhif',
          metodeTF: 'TF Kolektor',
          hariTF: ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'],
          jamTF: '09:00 - 15:00',
          aturanKwitansi: 'Gabung',
          wajibDokumen: {
            siAsli: true,
            siCopy: false,
            doAsli: true,
            doCopy: false,
            po: false,
            btb: false,
            kwitansiAsli: false,
            fakturPajak: true,
          },
        };

        cust.noPelanggan = noPel;
        cust.telepon = telp || cust.telepon;
        cust.penjual = penjual || cust.penjual;
        cust.defaultSyarat = syarat;
        cust.topHari = parseTopHari(syarat);
        cust.jenisPajak = pajak;

        if (dokRaw) {
          cust.wajibDokumen = {
            siAsli: dokRaw.includes('si') || true,
            siCopy: dokRaw.includes('si copy'),
            doAsli: dokRaw.includes('do') || dokRaw.includes('sj'),
            doCopy: dokRaw.includes('do copy'),
            po: dokRaw.includes('po'),
            btb: dokRaw.includes('btb'),
            kwitansiAsli: dokRaw.includes('kwitansi'),
            fakturPajak: dokRaw.includes('pajak') || pajak === 'S',
          };
        }

        mapByName.set(nama, cust);
        importedDbCount++;
      });
    }

    // Langkah 2: Parse Sheet JADWAL TUKAR FAKTUR (Nama Pelanggan | Kolektor | Metode TF | Hari TF | Jam TF | Aturan Kwitansi | Email/Ket)
    if (rawJadwalPaste.trim()) {
      const lines = rawJadwalPaste
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      lines.forEach((line, idx) => {
        if (/nama\s*pelanggan|kolektor/i.test(line)) return;
        const cols = line.includes('\t')
          ? line.split('\t').map((s) => s.trim())
          : line.split(/[;|]/).map((s) => s.trim());

        if (cols.length < 2) return;
        const nama = (cols[0] || '').toUpperCase().trim();
        if (!nama) return;

        const kol = cols[1] || collectors[0] || 'Ackhif';
        const metodeRaw = (cols[2] || '').toLowerCase();
        const metodeTF: MetodeTF = metodeRaw.includes('online') ? 'TF Online' : 'TF Kolektor';
        const hariTF = parseHariList(cols[3] || '');
        const jamTF = cols[4] || '09:00 - 15:00';
        const kwRaw = (cols[5] || '').toLowerCase();
        const aturanKwitansi: AturanKwitansi = kwRaw.includes('pisah')
          ? 'Pisah'
          : kwRaw.includes('tidak')
          ? 'Tidak Wajib'
          : 'Gabung';
        const infoExtra = cols[6] || '';

        const existing = mapByName.get(nama) || {
          id: `CUST-JDW-${Date.now()}-${idx}`,
          noPelanggan: `C-JDW-${idx + 1}`,
          namaPelanggan: nama,
          defaultSyarat: 'Net 30',
          topHari: 30,
          jenisPajak: 'S',
          defaultKolektor: kol,
          metodeTF,
          hariTF,
          jamTF,
          aturanKwitansi,
          wajibDokumen: {
            siAsli: true,
            siCopy: false,
            doAsli: true,
            doCopy: false,
            po: false,
            btb: false,
            kwitansiAsli: false,
            fakturPajak: true,
          },
        };

        existing.defaultKolektor = kol;
        existing.metodeTF = metodeTF;
        existing.hariTF = hariTF;
        existing.jamTF = jamTF;
        existing.aturanKwitansi = aturanKwitansi;
        if (infoExtra.includes('@')) {
          existing.emailAtauPortalOnline = infoExtra;
        } else if (infoExtra) {
          existing.keterangan = infoExtra;
        }

        mapByName.set(nama, existing);
        mergedJadwalCount++;
      });
    }

    const finalList = Array.from(mapByName.values());
    onBulkMergeCustomers(finalList);
    setRawDbPaste('');
    setRawJadwalPaste('');
    setActiveView('table');
    showToast(
      `Import Selesai! ${importedDbCount} baris DB & ${mergedJadwalCount} baris Jadwal TF digabungkan (Total: ${finalList.length} Pelanggan).`
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Indikator Chunk Cache */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-5 h-5 text-slate-800" />
            Master Pelanggan & Wizard Bulk Import 3.000 Data
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Total Terdaftar: <strong className="text-slate-900 font-mono">{customers.length}</strong> Pelanggan · Arsitektur Hemat Kuota:{' '}
            <strong className="text-emerald-700 font-mono">
              {totalChunksNeeded} Dokumen Chunk JSON
            </strong>{' '}
            (Maks 250 pelanggan/chunk)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              onClick={() => setActiveView('table')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                activeView === 'table'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tabel Master ({customers.length})
            </button>
            <button
              onClick={() => setActiveView('wizard')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                activeView === 'wizard'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              Wizard Bulk Import (DB + Jadwal TF)
            </button>
          </div>

          {storageMode === 'firebase' && onSyncChunksToCloud && (
            <button
              onClick={onSyncChunksToCloud}
              disabled={isSyncingCloud}
              className="px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-lg transition-colors"
            >
              {isSyncingCloud
                ? 'Menyimpan Chunk...'
                : `Sync ${totalChunksNeeded} Chunk ke Firestore`}
            </button>
          )}

          <button
            onClick={handleOpenNewModal}
            className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Tambah Pelanggan
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {toastMsg}
        </div>
      )}

      {activeView === 'table' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari Nama PT, Kode Pelanggan, Kolektor, atau Email..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 font-medium">Metode TF:</span>
              <select
                value={filterMetode}
                onChange={(e) => setFilterMetode(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md font-semibold"
              >
                <option value="ALL">Semua Metode</option>
                <option value="TF Kolektor">TF Kolektor</option>
                <option value="TF Online">TF Online</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Kode & Nama Pelanggan</th>
                  <th className="py-2.5 px-4">Kolektor & Metode</th>
                  <th className="py-2.5 px-4">Jadwal Hari & Jam TF</th>
                  <th className="py-2.5 px-4">TOP / Syarat</th>
                  <th className="py-2.5 px-4">Aturan Kwitansi</th>
                  <th className="py-2.5 px-4">Dokumen Wajib</th>
                  <th className="py-2.5 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredCustomers.map((c) => {
                  const wajibList: string[] = [];
                  if (c.wajibDokumen.siAsli) wajibList.push('SI Asli');
                  if (c.wajibDokumen.doAsli) wajibList.push('DO Asli');
                  if (c.wajibDokumen.doCopy) wajibList.push('DO Copy');
                  if (c.wajibDokumen.po) wajibList.push('PO');
                  if (c.wajibDokumen.btb) wajibList.push('BTB');
                  if (c.wajibDokumen.kwitansiAsli) wajibList.push('Kwitansi');
                  if (c.wajibDokumen.fakturPajak) wajibList.push('Pajak');

                  return (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900">{c.namaPelanggan}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {c.noPelanggan} {c.emailAtauPortalOnline ? `· ${c.emailAtauPortalOnline}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{c.defaultKolektor}</div>
                        <div className="text-[11px] text-slate-500">{c.metodeTF}</div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-800">{c.hariTF.join(', ')}</div>
                        <div className="text-[11px] text-slate-500">
                          {c.mingguTF && c.mingguTF.length > 0
                            ? `Minggu ke-${c.mingguTF.join('&')} · `
                            : ''}
                          Jam: {c.jamTF || '09:00-15:00'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        {c.defaultSyarat} ({c.topHari} hr)
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                        {c.aturanKwitansi}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {wajibList.join(' · ')}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => setEditingCustomer({ ...c })}
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                            title="Edit Pelanggan"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => onDeleteCustomer(c.id)}
                            className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded"
                            title="Hapus Pelanggan"
                          >
                            <Trash2 className="w-4 h-4" />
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
      ) : (
        /* WIZARD BULK IMPORT 2 LANGKAH */
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Wizard Bulk Import & Auto-Merge 3.000+ Master Pelanggan (2 Langkah)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Tempel langsung dari sheet <code className="font-mono">DB</code> dan sheet{' '}
                <code className="font-mono">JADWAL TUKAR FAKTUR</code>. Sistem otomatis menggabungkan berdasarkan Nama Pelanggan.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setRawDbPaste(SAMPLE_SHEET_DB);
                setRawJadwalPaste(SAMPLE_SHEET_JADWAL);
              }}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1.5 self-start"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Muat Contoh Data Sheet DB & Jadwal TF
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Langkah 1: Paste dari Tab &quot;DB&quot; (Opsional)
              </label>
              <p className="text-[11px] text-slate-500 font-mono">
                Kolom: No. Pelanggan | Nama Pelanggan | Telepon | Penjual | Default Syarat | Jenis Pajak | Dokumen Wajib
              </p>
              <textarea
                rows={7}
                value={rawDbPaste}
                onChange={(e) => setRawDbPaste(e.target.value)}
                placeholder="Tempel baris dari sheet DB di sini..."
                className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Langkah 2: Paste dari Tab &quot;JADWAL TUKAR FAKTUR&quot; (Opsional)
              </label>
              <p className="text-[11px] text-slate-500 font-mono">
                Kolom: Nama Pelanggan | Kolektor | Metode TF | Hari TF | Jam TF | Aturan Kwitansi | Email/Keterangan
              </p>
              <textarea
                rows={7}
                value={rawJadwalPaste}
                onChange={(e) => setRawJadwalPaste(e.target.value)}
                placeholder="Tempel baris dari sheet JADWAL TUKAR FAKTUR di sini..."
                className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setActiveView('table')}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleProcessBulkWizard}
              disabled={!rawDbPaste.trim() && !rawJadwalPaste.trim()}
              className="px-5 py-2 text-xs font-bold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40"
            >
              Proses & Gabungkan ke Master Pelanggan
            </button>
          </div>
        </div>
      )}

      {/* Modal Form Edit / Tambah Pelanggan */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveModal}
            className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Pengaturan Master Pelanggan & Aturan Tukar Faktur
              </h3>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="text-slate-400 hover:text-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">No. Pelanggan</label>
                <input
                  type="text"
                  required
                  value={editingCustomer.noPelanggan}
                  onChange={(e) =>
                    setEditingCustomer({ ...editingCustomer, noPelanggan: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Pelanggan *</label>
                <input
                  type="text"
                  required
                  value={editingCustomer.namaPelanggan}
                  onChange={(e) =>
                    setEditingCustomer({ ...editingCustomer, namaPelanggan: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-bold"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Default Kolektor</label>
                <select
                  value={editingCustomer.defaultKolektor}
                  onChange={(e) =>
                    setEditingCustomer({ ...editingCustomer, defaultKolektor: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  {collectors.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Metode TF</label>
                <select
                  value={editingCustomer.metodeTF}
                  onChange={(e) =>
                    setEditingCustomer({
                      ...editingCustomer,
                      metodeTF: e.target.value as MetodeTF,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="TF Kolektor">TF Kolektor</option>
                  <option value="TF Online">TF Online</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Aturan Kwitansi</label>
                <select
                  value={editingCustomer.aturanKwitansi}
                  onChange={(e) =>
                    setEditingCustomer({
                      ...editingCustomer,
                      aturanKwitansi: e.target.value as AturanKwitansi,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="Gabung">Gabung</option>
                  <option value="Pisah">Pisah (1-on-1)</option>
                  <option value="Tidak Wajib">Tidak Wajib</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Syarat Bayar (TOP)
                </label>
                <input
                  type="text"
                  value={editingCustomer.defaultSyarat}
                  onChange={(e) =>
                    setEditingCustomer({ ...editingCustomer, defaultSyarat: e.target.value })
                  }
                  placeholder="Net 30 / Net 14 / C.O.D"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jam Operasional TF</label>
                <input
                  type="text"
                  value={editingCustomer.jamTF || ''}
                  onChange={(e) =>
                    setEditingCustomer({ ...editingCustomer, jamTF: e.target.value })
                  }
                  placeholder="09:00 - 15:00"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Email / Portal TF Online
                </label>
                <input
                  type="text"
                  value={editingCustomer.emailAtauPortalOnline || ''}
                  onChange={(e) =>
                    setEditingCustomer({
                      ...editingCustomer,
                      emailAtauPortalOnline: e.target.value,
                    })
                  }
                  placeholder="finance@perusahaan.co.id"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            {/* Hari TF */}
            <div className="text-xs">
              <div className="font-semibold text-slate-700 mb-1.5">Hari Tukar Faktur:</div>
              <div className="flex flex-wrap gap-3">
                {['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'].map((hari) => {
                  const active = editingCustomer.hariTF.includes(hari);
                  return (
                    <label key={hari} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={() => {
                          const next = active
                            ? editingCustomer.hariTF.filter((h) => h !== hari)
                            : [...editingCustomer.hariTF, hari];
                          setEditingCustomer({ ...editingCustomer, hariTF: next });
                        }}
                        className="rounded border-slate-300"
                      />
                      <span>{hari}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Dokumen Wajib */}
            <div className="text-xs">
              <div className="font-semibold text-slate-700 mb-1.5">Kelengkapan Dokumen Wajib:</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { key: 'siAsli', label: 'SI Asli' },
                  { key: 'siCopy', label: 'SI Copy' },
                  { key: 'doAsli', label: 'DO Asli' },
                  { key: 'doCopy', label: 'DO Copy' },
                  { key: 'po', label: 'PO' },
                  { key: 'btb', label: 'BTB' },
                  { key: 'kwitansiAsli', label: 'Kwitansi Asli' },
                  { key: 'fakturPajak', label: 'Faktur Pajak' },
                ].map((d) => (
                  <label key={d.key} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={
                        editingCustomer.wajibDokumen[
                          d.key as keyof typeof editingCustomer.wajibDokumen
                        ]
                      }
                      onChange={(e) =>
                        setEditingCustomer({
                          ...editingCustomer,
                          wajibDokumen: {
                            ...editingCustomer.wajibDokumen,
                            [d.key]: e.target.checked,
                          },
                        })
                      }
                      className="rounded border-slate-300"
                    />
                    <span>{d.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-bold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
              >
                Simpan Pelanggan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
