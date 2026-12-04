import React, { useState } from 'react';
import {
  Building2,
  Plus,
  Trash2,
  Edit3,
  Download,
  Upload,
  RotateCcw,
  Save,
  Image as ImageIcon,
  CheckCircle2,
  Link2,
  RefreshCw,
  AlertTriangle,
  Sliders,
} from 'lucide-react';
import {
  CustomerMaster,
  AppSettings,
  MetodeTF,
  AturanKwitansi,
  InvoiceRecord,
} from '../types';
import { DEFAULT_COLLECTORS } from '../demoData';
import {
  SheetsConnectionConfig,
  getSheetsConfig,
  saveSheetsConfig,
  pingSheetsBridge,
  DEFAULT_USER_WEBAPP_URL,
} from '../services/sheetsBridge';

interface MasterSettingsModuleProps {
  customers: CustomerMaster[];
  onSaveCustomers: (next: CustomerMaster[]) => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  invoices: InvoiceRecord[];
  isConnectedToSheets: boolean;
  onSwitchToDemoMode: () => void;
  onRestoreBackup: (data: {
    invoices: InvoiceRecord[];
    customers: CustomerMaster[];
    settings: AppSettings;
  }) => void;
  onResetDemo: () => void;
  onSheetsConnected: (tabs: string[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const MasterSettingsModule: React.FC<MasterSettingsModuleProps> = ({
  customers,
  onSaveCustomers,
  settings,
  onUpdateSettings,
  invoices,
  isConnectedToSheets,
  onSwitchToDemoMode,
  onRestoreBackup,
  onResetDemo,
  onSheetsConnected,
  onNotify,
}) => {
  const [sheetsConfig, setSheetsConfig] = useState<SheetsConnectionConfig>(() =>
    getSheetsConfig()
  );
  const [isTestingSheets, setIsTestingSheets] = useState(false);
  const [testResultMsg, setTestResultMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<CustomerMaster | null>(
    null
  );
  const [confirmReset, setConfirmReset] = useState(false);

  // New / Edit Customer form fields
  const [formNama, setFormNama] = useState('');
  const [formKolektor, setFormKolektor] = useState<string>('Ackhif');
  const [formMetodeTF, setFormMetodeTF] = useState<MetodeTF>('TF Kolektor');
  const [formHariTF, setFormHariTF] = useState('Senin, Selasa, Rabu, Kamis, Jumat');
  const [formJamTF, setFormJamTF] = useState('09:00 - 15:00');
  const [formTopHari, setFormTopHari] = useState(30);
  const [formDefaultSyarat, setFormDefaultSyarat] = useState('Net 30');
  const [formAturanKwitansi, setFormAturanKwitansi] =
    useState<AturanKwitansi>('Gabung');
  const [formKontak, setFormKontak] = useState('');

  const handleTestAndSaveSheets = async () => {
    const cleanUrl = sheetsConfig.webAppUrl.trim();
    if (!cleanUrl) {
      onNotify('Masukkan Web App URL (.../exec) terlebih dahulu');
      return;
    }

    setIsTestingSheets(true);
    setTestResultMsg(null);
    try {
      const nextCfg: SheetsConnectionConfig = {
        webAppUrl: cleanUrl,
        secretKey: sheetsConfig.secretKey.trim(),
      };
      saveSheetsConfig(nextCfg);
      setSheetsConfig(nextCfg);

      const res = await pingSheetsBridge(nextCfg);
      if (res.ok) {
        setTestResultMsg({ ok: true, text: res.message });
        onNotify(res.message);
        await onSheetsConnected(res.sheets || []);
      } else {
        setTestResultMsg({ ok: false, text: res.message });
        onNotify(res.message);
      }
    } finally {
      setIsTestingSheets(false);
    }
  };

  const openEditModal = (c?: CustomerMaster) => {
    if (c) {
      setEditingCustomer(c);
      setFormNama(c.namaPelanggan);
      setFormKolektor(c.defaultKolektor);
      setFormMetodeTF(c.metodeTF);
      setFormHariTF(c.hariTF.join(', '));
      setFormJamTF(c.jamTF || '09:00 - 15:00');
      setFormTopHari(c.topHari);
      setFormDefaultSyarat(c.defaultSyarat);
      setFormAturanKwitansi(c.aturanKwitansi);
      setFormKontak(c.emailAtauPortalOnline || '');
    } else {
      const newCust: CustomerMaster = {
        id: `CUST-${Date.now()}`,
        noPelanggan: `C-${String(customers.length + 101).padStart(4, '0')}`,
        namaPelanggan: '',
        defaultSyarat: 'Net 30',
        topHari: 30,
        jenisPajak: 'S',
        defaultKolektor: 'Ackhif',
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
      setEditingCustomer(newCust);
      setFormNama('');
      setFormKolektor('Ackhif');
      setFormMetodeTF('TF Kolektor');
      setFormHariTF('Senin, Selasa, Rabu, Kamis, Jumat');
      setFormJamTF('09:00 - 15:00');
      setFormTopHari(30);
      setFormDefaultSyarat('Net 30');
      setFormAturanKwitansi('Gabung');
      setFormKontak('');
    }
  };

  const handleSaveCustomerForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer || !formNama.trim()) return;

    const newRecord: CustomerMaster = {
      ...editingCustomer,
      namaPelanggan: formNama.trim().toUpperCase(),
      defaultKolektor: formKolektor,
      metodeTF: formMetodeTF,
      hariTF: formHariTF
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      jamTF: formJamTF.trim(),
      topHari: Number(formTopHari) || 0,
      defaultSyarat: formDefaultSyarat.trim() || `Net ${formTopHari}`,
      aturanKwitansi: formAturanKwitansi,
      emailAtauPortalOnline: formKontak.trim() || undefined,
    };

    const exists = customers.some((c) => c.id === newRecord.id);
    const nextList = exists
      ? customers.map((c) => (c.id === newRecord.id ? newRecord : c))
      : [newRecord, ...customers];

    onSaveCustomers(nextList);
    setEditingCustomer(null);
    onNotify(`Master pelanggan ${newRecord.namaPelanggan} berhasil disimpan`);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateSettings({
          ...settings,
          logoBase64: reader.result,
        });
        onNotify('Logo perusahaan berhasil diperbarui');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      company: settings.namaPerusahaan,
      invoices,
      customers,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BACKUP_AR_DAGSAP_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Backup JSON berhasil diunduh');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed.invoices) && Array.isArray(parsed.customers)) {
          onRestoreBackup({
            invoices: parsed.invoices,
            customers: parsed.customers,
            settings: parsed.settings || settings,
          });
        } else {
          onNotify('Format file backup JSON tidak valid');
        }
      } catch {
        onNotify('Gagal membaca file JSON');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredCustomers = customers.filter(
    (c) =>
      c.namaPelanggan.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.defaultKolektor.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-5">
      {/* KARTU PALING ATAS: KONEKSI GOOGLE SHEETS ("DATABASE COLLECTION") */}
      <div className="bg-white rounded-xl border-2 border-blue-600/80 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Koneksi Google Sheets 2 Arah (&ldquo;Database Collection&rdquo;)
              </h2>
              <p className="text-xs text-slate-500">
                Hubungkan langsung ke Google Apps Script Web App URL untuk tarik
                tab bulanan, simpan No. Kwitansi, &amp; update hasil tagihan.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                isConnectedToSheets
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {isConnectedToSheets
                ? 'Terhubung ke Google Sheets'
                : 'Mode Demo Lokal'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-7">
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Google Apps Script Web App URL (.../exec)
            </label>
            <input
              type="url"
              value={sheetsConfig.webAppUrl}
              onChange={(e) =>
                setSheetsConfig({ ...sheetsConfig, webAppUrl: e.target.value })
              }
              placeholder="https://script.google.com/macros/s/.../exec"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Secret Key (Opsional / Sesuai Script)
            </label>
            <input
              type="text"
              value={sheetsConfig.secretKey}
              onChange={(e) =>
                setSheetsConfig({ ...sheetsConfig, secretKey: e.target.value })
              }
              placeholder="DAGSAP2026"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>

          <div className="md:col-span-2 flex gap-1.5">
            <button
              onClick={handleTestAndSaveSheets}
              disabled={isTestingSheets}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer shadow-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isTestingSheets ? 'animate-spin' : ''
                }`}
              />
              {isTestingSheets ? 'Mengetes...' : 'Tes Koneksi & Simpan'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                setSheetsConfig({
                  ...sheetsConfig,
                  webAppUrl: DEFAULT_USER_WEBAPP_URL,
                })
              }
              className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
            >
              Isi URL Deployment Default Anda
            </button>
            <span className="text-slate-300">•</span>
            <button
              onClick={() => {
                onSwitchToDemoMode();
                setTestResultMsg({
                  ok: true,
                  text: 'Beralih ke Mode Demo Lokal (Data tersimpan di browser).',
                });
              }}
              className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
            >
              Gunakan Mode Demo Lokal
            </button>
          </div>
        </div>

        {testResultMsg && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
              testResultMsg.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            {testResultMsg.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div className="leading-relaxed">{testResultMsg.text}</div>
          </div>
        )}
      </div>

      {/* KARTU 2: PENGATURAN DOKUMEN, PENOMORAN KWITANSI & KALIBRASI EPSON LX-300+II */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/90 shadow-xs p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Pengaturan Dokumen &amp; Kalibrasi Default Epson LX-300+II
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Prefix Nomor Kwitansi
              </label>
              <input
                type="text"
                value={settings.prefixKwitansi}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    prefixKwitansi: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Counter Nomor Terakhir
              </label>
              <input
                type="number"
                value={settings.counterKwitansi}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    counterKwitansi: Number(e.target.value) || 0,
                  })
                }
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Kota Cetak (Tanda Tangan)
              </label>
              <input
                type="text"
                value={settings.kotaKwitansi}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    kotaKwitansi: e.target.value,
                  })
                }
                placeholder="Depok / Jakarta"
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Email Pelaporan Footer Tanda Terima
              </label>
              <input
                type="email"
                value={settings.emailFooterTT}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    emailFooterTT: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Nama Penandatangan Default
              </label>
              <input
                type="text"
                value={settings.penandatanganKwitansi}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    penandatanganKwitansi: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Kalibrasi Default Margin Atas & Kiri (mm) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Default Offset Atas LX-300+II (mm)
              </label>
              <input
                type="number"
                value={settings.printerKalibrasi.offsetAtasMm}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    printerKalibrasi: {
                      ...settings.printerKalibrasi,
                      offsetAtasMm: Number(e.target.value) || 0,
                    },
                  })
                }
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Default Offset Kiri LX-300+II (mm)
              </label>
              <input
                type="number"
                value={settings.printerKalibrasi.offsetKiriMm}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    printerKalibrasi: {
                      ...settings.printerKalibrasi,
                      offsetKiriMm: Number(e.target.value) || 0,
                    },
                  })
                }
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <div className="flex items-center gap-3">
              {settings.logoBase64 && (
                <img
                  src={settings.logoBase64}
                  alt="Logo"
                  className="h-9 w-auto border border-slate-200 rounded p-1 bg-slate-50"
                />
              )}
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer">
                <ImageIcon className="w-3.5 h-3.5" />
                Upload Logo PNG
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
              </label>
            </div>
            <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Tersimpan otomatis di localStorage
            </span>
          </div>
        </div>

        {/* KARTU 3: BACKUP JSON & RESET DATA DEMO */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/90 shadow-xs p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">
              Cadangan Data Lokal &amp; Reset Demo
            </h3>
            <p className="text-xs text-slate-500">
              Ekspor seluruh data faktur, master pelanggan, dan kalibrasi
              printer ke file JSON lokal, atau kembalikan ke 20 faktur demo
              awal.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Backup (.json)
            </button>

            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Impor Backup (.json)
              <input
                type="file"
                accept="application/json,.json"
                onChange={handleImportJson}
                className="hidden"
              />
            </label>

            {!confirmReset ? (
              <button
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Data Demo
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    onResetDemo();
                    setConfirmReset(false);
                  }}
                  className="px-3 py-2 rounded-lg text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                >
                  Ya, Reset Sekarang
                </button>
                <button
                  onClick={() => setConfirmReset(false)}
                  className="px-2.5 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 cursor-pointer"
                >
                  Batal
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MASTER PELANGGAN TABLE */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Daftar Master Pelanggan ({customers.length} PT / Toko)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama PT atau kolektor..."
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-56"
            />
            <button
              onClick={() => openEditModal()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Pelanggan
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-2.5 px-4">Nama Pelanggan (PT / Toko)</th>
                <th className="py-2.5 px-3">Kolektor Default</th>
                <th className="py-2.5 px-3">Mode Tukar Faktur</th>
                <th className="py-2.5 px-3">Jadwal Hari &amp; Jam TF</th>
                <th className="py-2.5 px-3">TOP</th>
                <th className="py-2.5 px-3">Aturan Kwitansi</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 text-xs">
              {filteredCustomers.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/80">
                  <td className="py-2.5 px-4 font-bold text-slate-900">
                    <div>{c.namaPelanggan}</div>
                    {c.emailAtauPortalOnline && (
                      <div className="text-[10px] font-mono text-indigo-600">
                        {c.emailAtauPortalOnline}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-semibold text-slate-700">
                    {c.defaultKolektor}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        c.metodeTF === 'TF Online'
                          ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {c.metodeTF}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {c.hariTF.join(', ')} • {c.jamTF || '09:00 - 15:00'}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">
                    {c.defaultSyarat}
                  </td>
                  <td className="py-2.5 px-3">
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                      {c.aturanKwitansi}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => openEditModal(c)}
                        className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                        title="Edit Pelanggan"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          onSaveCustomers(
                            customers.filter((item) => item.id !== c.id)
                          );
                          onNotify(`Pelanggan ${c.namaPelanggan} dihapus`);
                        }}
                        className="p-1.5 rounded hover:bg-rose-50 text-rose-600 cursor-pointer"
                        title="Hapus Pelanggan"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Tambah/Edit Pelanggan */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCustomerForm}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-5 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              {editingCustomer.namaPelanggan
                ? 'Edit Master Pelanggan'
                : 'Tambah Pelanggan Baru'}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nama PT / Pelanggan
                </label>
                <input
                  type="text"
                  required
                  value={formNama}
                  onChange={(e) => setFormNama(e.target.value)}
                  placeholder="PT. CONTOH MAKMUR JAYA"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Kolektor Default
                  </label>
                  <select
                    value={formKolektor}
                    onChange={(e) => setFormKolektor(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    {DEFAULT_COLLECTORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Mode TF
                  </label>
                  <select
                    value={formMetodeTF}
                    onChange={(e) =>
                      setFormMetodeTF(e.target.value as MetodeTF)
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="TF Kolektor">TF Kolektor</option>
                    <option value="TF Online">TF Online</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Aturan Kwitansi
                  </label>
                  <select
                    value={formAturanKwitansi}
                    onChange={(e) =>
                      setFormAturanKwitansi(e.target.value as AturanKwitansi)
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="Gabung">Gabung</option>
                    <option value="Pisah">Pisah (1-on-1)</option>
                    <option value="Tidak Wajib">Tidak Wajib</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Hari Tukar Faktur
                  </label>
                  <input
                    type="text"
                    value={formHariTF}
                    onChange={(e) => setFormHariTF(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Jam Operasional TF
                  </label>
                  <input
                    type="text"
                    value={formJamTF}
                    onChange={(e) => setFormJamTF(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    TOP (Hari)
                  </label>
                  <input
                    type="number"
                    value={formTopHari}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setFormTopHari(v);
                      setFormDefaultSyarat(v === 0 ? 'C.O.D' : `Net ${v}`);
                    }}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Email / Portal TF Online
                  </label>
                  <input
                    type="text"
                    value={formKontak}
                    onChange={(e) => setFormKontak(e.target.value)}
                    placeholder="finance@pelanggan.co.id"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Pelanggan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
