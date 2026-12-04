import React, { useState, useEffect } from 'react';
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
  ExternalLink,
  ClipboardPaste,
  Code2,
  Copy,
  ShieldAlert,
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
  SheetsDiagnosisResult,
  getSheetsConfig,
  saveSheetsConfig,
  pingSheetsBridge,
  parseManualJsonFromBrowserTab,
  copyTextSafe,
  DEFAULT_USER_WEBAPP_URL,
  DEFAULT_USER_DEV_URL,
} from '../services/sheetsBridge';

interface MasterSettingsModuleProps {
  customers: CustomerMaster[];
  onSaveCustomers: (next: CustomerMaster[]) => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  invoices: InvoiceRecord[];
  activeSheetTab: string;
  isConnectedToSheets: boolean;
  onSwitchToDemoMode: () => void;
  onRestoreBackup: (data: {
    invoices: InvoiceRecord[];
    customers: CustomerMaster[];
    settings: AppSettings;
  }) => void;
  onManualImportFromTab: (payload: {
    sheets?: string[];
    invoices?: InvoiceRecord[];
  }) => void;
  onResetDemo: () => void;
  onSheetsConnected: (tabs: string[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

const RECOMMENDED_APPS_SCRIPT_CODE = `/**
 * AR OPS BRIDGE - Koneksi 2 Arah Google Sheets (Database Collection) <-> Web App
 * CARA DEPLOY WAJIB AGAR BISA KONEK:
 * 1. Klik "Terapkan" (Deploy) > "Kelola penerapan" (Manage deployments) > Klik ikon Pensil (Edit)
 * 2. Pilih Versi: "Versi baru" (New version)
 * 3. Jalankan sebagai (Execute as): "Saya" (Me)
 * 4. Siapa yang memiliki akses (Who has access): WAJIB pilih "Siapa saja" (Anyone) - pilihan paling bawah!
 */

const SECRET_KEY = "aslam1478"; // Kosongkan "" jika tidak ingin pakai password, atau samakan dengan di Web App

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function checkKey(inputKey) {
  if (!SECRET_KEY) return true;
  return String(inputKey || "").trim() === SECRET_KEY;
}

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (!checkKey(params.key)) {
      return jsonResponse({ ok: false, error: "SECRET_KEY tidak cocok! Pastikan Secret Key di aplikasi diisi: " + SECRET_KEY });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      return jsonResponse({ ok: false, error: "Script ini belum terhubung ke Google Sheets. Buka dari menu Ekstensi > Apps Script di dalam Google Sheets Anda." });
    }

    const action = params.action || "listSheets";

    if (action === "ping" || action === "listSheets") {
      const sheets = ss.getSheets().map(s => s.getName());
      return jsonResponse({ ok: true, sheets: sheets });
    }

    if (action === "getData") {
      const sheetName = params.sheet || ss.getSheets()[0].getName();
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) return jsonResponse({ ok: false, error: "Tab tidak ditemukan: " + sheetName });

      const values = sheet.getDataRange().getDisplayValues();
      if (values.length < 2) return jsonResponse({ ok: true, rows: [] });

      const headers = values[0].map(h => String(h).trim());
      const rows = [];
      for (let r = 1; r < values.length; r++) {
        const rowObj = { rowIndex: r + 1 };
        let hasContent = false;
        for (let c = 0; c < headers.length; c++) {
          const key = headers[c] || ("col_" + c);
          rowObj[key] = values[r][c];
          if (values[r][c] !== "") hasContent = true;
        }
        if (hasContent) rows.push(rowObj);
      }
      return jsonResponse({ ok: true, sheet: sheetName, rows: rows });
    }

    if (action === "getMaster") {
      const masterSheet = ss.getSheetByName("MASTER") || ss.getSheetByName("Master Pelanggan");
      if (!masterSheet) return jsonResponse({ ok: true, master: [] });
      const values = masterSheet.getDataRange().getDisplayValues();
      if (values.length < 2) return jsonResponse({ ok: true, master: [] });
      const headers = values[0].map(h => String(h).trim());
      const master = [];
      for (let r = 1; r < values.length; r++) {
        const obj = {};
        for (let c = 0; c < headers.length; c++) {
          obj[headers[c] || ("col_" + c)] = values[r][c];
        }
        master.push(obj);
      }
      return jsonResponse({ ok: true, master: master });
    }

    return jsonResponse({ ok: false, error: "Action tidak dikenal: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function doPost(e) {
  try {
    const rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const payload = JSON.parse(rawBody);
    if (!checkKey(payload.key)) {
      return jsonResponse({ ok: false, error: "SECRET_KEY tidak cocok!" });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(payload.sheetName) || ss.getSheets()[0];
    const action = payload.action;

    if (action === "appendRows" && Array.isArray(payload.rows)) {
      payload.rows.forEach(r => {
        sheet.appendRow([
          r.tglFaktur || "",
          r.noFaktur || "",
          r.namaPelanggan || "",
          r.nominal || 0,
          r.kolektor || "",
          r.tanggalDibawa || "",
          r.noKwitansi || "",
          r.status || "",
          r.catatan || ""
        ]);
      });
      return jsonResponse({ ok: true, added: payload.rows.length });
    }

    if (action === "writeBack" && Array.isArray(payload.updates)) {
      const data = sheet.getDataRange().getDisplayValues();
      const headers = (data[0] || []).map(h => String(h).toLowerCase().trim());
      const colFaktur = headers.findIndex(h => h.includes("faktur") || h.includes("invoice"));
      const colKwitansi = headers.findIndex(h => h.includes("kwitansi"));
      const colNominal = headers.findIndex(h => h.includes("nominal") || h.includes("nilai") || h.includes("jumlah"));
      const colKolektor = headers.findIndex(h => h.includes("kolektor"));
      const colDibawa = headers.findIndex(h => h.includes("dibawa"));
      const colStatus = headers.findIndex(h => h.includes("status") || h.includes("hasil"));

      let updatedCount = 0;
      payload.updates.forEach(u => {
        let targetRow = u.rowIndex;
        if (!targetRow && colFaktur >= 0) {
          for (let r = 1; r < data.length; r++) {
            if (String(data[r][colFaktur]).trim() === String(u.noFaktur).trim()) {
              targetRow = r + 1;
              break;
            }
          }
        }
        if (targetRow && targetRow >= 2) {
          if (u.noKwitansi !== undefined && colKwitansi >= 0) sheet.getRange(targetRow, colKwitansi + 1).setValue(u.noKwitansi);
          if (u.nominal !== undefined && colNominal >= 0) sheet.getRange(targetRow, colNominal + 1).setValue(u.nominal);
          if (u.kolektor !== undefined && colKolektor >= 0) sheet.getRange(targetRow, colKolektor + 1).setValue(u.kolektor);
          if (u.tanggalDibawa !== undefined && colDibawa >= 0) sheet.getRange(targetRow, colDibawa + 1).setValue(u.tanggalDibawa);
          if (u.status !== undefined && colStatus >= 0) sheet.getRange(targetRow, colStatus + 1).setValue(u.status);
          updatedCount++;
        }
      });
      return jsonResponse({ ok: true, updated: updatedCount });
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}`;

export const MasterSettingsModule: React.FC<MasterSettingsModuleProps> = ({
  customers,
  onSaveCustomers,
  settings,
  onUpdateSettings,
  invoices,
  activeSheetTab,
  isConnectedToSheets,
  onSwitchToDemoMode,
  onRestoreBackup,
  onManualImportFromTab,
  onResetDemo,
  onSheetsConnected,
  onNotify,
}) => {
  const [sheetsConfig, setSheetsConfig] = useState<SheetsConnectionConfig>(() =>
    getSheetsConfig()
  );
  const [isTestingSheets, setIsTestingSheets] = useState(false);
  const [diagnosis, setDiagnosis] = useState<SheetsDiagnosisResult | null>(null);
  const [showBrowserBridge, setShowBrowserBridge] = useState(false);
  const [manualJsonText, setManualJsonText] = useState('');
  const [showScriptModal, setShowScriptModal] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<CustomerMaster | null>(
    null
  );
  const [confirmReset, setConfirmReset] = useState(false);

  // New / Edit Customer form fields
  const [formNama, setFormNama] = useState('');
  const [formKolektor, setFormKolektor] = useState<string>('Ackhif');
  const [formMetodeTF, setFormMetodeTF] = useState<MetodeTF>('TF Kolektor');
  const [formHariTF, setFormHariTF] = useState(
    'Senin, Selasa, Rabu, Kamis, Jumat'
  );
  const [formJamTF, setFormJamTF] = useState('09:00 - 15:00');
  const [formTopHari, setFormTopHari] = useState(30);
  const [formDefaultSyarat, setFormDefaultSyarat] = useState('Net 30');
  const [formAturanKwitansi, setFormAturanKwitansi] =
    useState<AturanKwitansi>('Gabung');
  const [formKontak, setFormKontak] = useState('');

  const runLiveDiagnosis = async (cfgToTest?: SheetsConnectionConfig) => {
    const targetCfg = cfgToTest || sheetsConfig;
    const cleanUrl = targetCfg.webAppUrl.trim();
    if (!cleanUrl) {
      onNotify('Masukkan Web App URL (.../exec) terlebih dahulu');
      return;
    }

    setIsTestingSheets(true);
    try {
      const nextCfg: SheetsConnectionConfig = {
        webAppUrl: cleanUrl,
        secretKey: targetCfg.secretKey.trim(),
      };
      saveSheetsConfig(nextCfg);
      setSheetsConfig(nextCfg);

      const res = await pingSheetsBridge(nextCfg);
      setDiagnosis(res);
      if (res.ok) {
        onNotify(res.message);
        await onSheetsConnected(res.sheets || []);
      } else {
        onNotify('Diagnosis menemukan kendala akses pada URL Apps Script Anda.');
      }
    } finally {
      setIsTestingSheets(false);
    }
  };

  // Jalankan diagnosis otomatis saat halaman Pengaturan dibuka jika belum terkoneksi
  useEffect(() => {
    if (!isConnectedToSheets && sheetsConfig.webAppUrl) {
      runLiveDiagnosis(sheetsConfig);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleManualJsonImport = () => {
    if (!manualJsonText.trim()) {
      onNotify('Tempelkan teks JSON dari tab browser terlebih dahulu');
      return;
    }
    try {
      const result = parseManualJsonFromBrowserTab(
        manualJsonText,
        activeSheetTab
      );
      if (result.sheets && result.sheets.length > 0) {
        onManualImportFromTab({ sheets: result.sheets });
        setManualJsonText('');
        onNotify(
          `Berhasil memuat ${result.sheets.length} nama tab dari JSON browser!`
        );
      } else if (result.invoices && result.invoices.length > 0) {
        onManualImportFromTab({ invoices: result.invoices });
        setManualJsonText('');
        onNotify(
          `Berhasil memuat ${result.invoices.length} faktur asli dari JSON browser!`
        );
      } else {
        onNotify(
          'JSON valid, tetapi tidak ditemukan array "rows" atau "sheets" di dalamnya.'
        );
      }
    } catch (e) {
      onNotify(
        `Gagal membaca JSON: Pastikan Anda menyalin seluruh teks JSON ({...}) dari tab browser. (${
          e instanceof Error ? e.message : ''
        })`
      );
    }
  };

  const buildDirectBrowserTestUrl = (
    action: 'listSheets' | 'getData',
    sheet?: string
  ) => {
    const base = sheetsConfig.webAppUrl.trim() || DEFAULT_USER_WEBAPP_URL;
    const sep = base.includes('?') ? '&' : '?';
    const sheetParam =
      action === 'getData'
        ? `&sheet=${encodeURIComponent(sheet || activeSheetTab)}`
        : '';
    return `${base}${sep}action=${action}${sheetParam}&key=${encodeURIComponent(
      sheetsConfig.secretKey.trim()
    )}`;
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

  const isDevUrlActive =
    sheetsConfig.webAppUrl.trim().endsWith('/dev') ||
    sheetsConfig.webAppUrl.includes('/dev?');

  return (
    <div className="space-y-5">
      {/* KARTU PALING ATAS: KONEKSI GOOGLE SHEETS ("DATABASE COLLECTION") & DIAGNOSIS MENYELURUH */}
      <div className="bg-white rounded-xl border-2 border-blue-600/80 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Koneksi Google Sheets 2 Arah (&ldquo;Database Collection&rdquo;)
                &amp; Diagnosis Server
              </h2>
              <p className="text-xs text-slate-500">
                Terhubung melalui Server Proxy bebas CORS untuk membaca daftar
                tab, tarik faktur, simpan No. Kwitansi, &amp; update status.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowScriptModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5 text-blue-600" />
              Lihat Kode aslam.gs Anti-Gagal
            </button>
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

        {/* Form Input URL & Secret Key */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-7">
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Google Apps Script Web App URL (Wajib Berakhiran{' '}
              <code className="text-blue-700">/exec</code>, Bukan{' '}
              <code className="text-rose-600">/dev</code>)
            </label>
            <input
              type="url"
              value={sheetsConfig.webAppUrl}
              onChange={(e) =>
                setSheetsConfig({ ...sheetsConfig, webAppUrl: e.target.value })
              }
              placeholder="https://script.google.com/macros/s/.../exec"
              className={`w-full px-3 py-2 text-xs font-mono border rounded-lg focus:outline-none focus:ring-2 ${
                isDevUrlActive
                  ? 'border-rose-400 bg-rose-50/40 focus:ring-rose-500/20'
                  : 'border-slate-300 focus:ring-blue-500/20 focus:border-blue-600'
              }`}
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Secret Key (Baris ke-6 di <code>aslam.gs</code>)
            </label>
            <input
              type="text"
              value={sheetsConfig.secretKey}
              onChange={(e) =>
                setSheetsConfig({ ...sheetsConfig, secretKey: e.target.value })
              }
              placeholder="aslam1478..."
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>

          <div className="md:col-span-2 flex gap-1.5">
            <button
              onClick={() => runLiveDiagnosis()}
              disabled={isTestingSheets}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer shadow-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isTestingSheets ? 'animate-spin' : ''
                }`}
              />
              {isTestingSheets ? 'Memeriksa...' : 'Tes Koneksi & Simpan'}
            </button>
          </div>
        </div>

        {/* Quick Switch Buttons between User's /exec URL and /dev URL */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                const next = {
                  ...sheetsConfig,
                  webAppUrl: DEFAULT_USER_WEBAPP_URL,
                };
                setSheetsConfig(next);
                runLiveDiagnosis(next);
              }}
              className="px-2.5 py-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold hover:bg-blue-100 cursor-pointer"
            >
              Gunakan URL Produksi (/exec): ...560siGMsWQ/exec
            </button>
            <button
              onClick={() => {
                const next = {
                  ...sheetsConfig,
                  webAppUrl: DEFAULT_USER_DEV_URL,
                };
                setSheetsConfig(next);
                runLiveDiagnosis(next);
              }}
              className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold hover:bg-slate-200 cursor-pointer"
            >
              Cek URL Uji (/dev): ...MhPDTDdMz/dev
            </button>
            <button
              onClick={() =>
                setShowBrowserBridge((prev) => !prev)
              }
              className="px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold hover:bg-indigo-100 cursor-pointer"
            >
              {showBrowserBridge
                ? 'Tutup Jembatan Tab Browser'
                : '⚡ Jembatan Tab Browser (Bypass Login Google)'}
            </button>
          </div>
        </div>

        {/* PANEL HASIL PEMERIKSAAN MENYELURUH (LIVE SERVER DIAGNOSIS) */}
        {diagnosis && (
          <div
            className={`p-4 rounded-xl border-2 space-y-3 ${
              diagnosis.ok
                ? 'bg-emerald-50/90 border-emerald-400 text-emerald-950'
                : 'bg-rose-50/90 border-rose-400 text-rose-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {diagnosis.ok ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 flex-1">
                <div className="text-xs font-extrabold uppercase tracking-wide">
                  {diagnosis.ok
                    ? 'KONEKSI BERHASIL 100%'
                    : 'HASIL PEMERIKSAAN MENYELURUH — PENYEBAB BELUM BISA KONEK:'}
                </div>
                <p className="text-xs font-semibold leading-relaxed">
                  {diagnosis.message}
                </p>
              </div>
            </div>

            {!diagnosis.ok && (
              <div className="bg-white/95 rounded-lg border border-rose-200 p-3.5 text-xs text-slate-800 space-y-2.5">
                <div className="font-bold text-slate-900">
                  3 Hal yang Ditemukan dari Tangkapan Layar{' '}
                  <code>aslam.gs</code> &amp; URL Anda:
                </div>
                <ol className="list-decimal list-inside space-y-2 text-[11px] leading-relaxed">
                  <li>
                    <strong className="text-rose-700">
                      Status Server URL Anda Saat Ini: HTTP 302 Redirect ke{' '}
                      <code>accounts.google.com/ServiceLogin</code>
                    </strong>
                    <br />
                    Saat aplikasi menghubungi URL{' '}
                    <code>...560siGMsWQ/exec</code> maupun{' '}
                    <code>...MhPDTDdMz/dev</code>, server Google menolak dan
                    meminta Login Akun Google. Ini terjadi karena:
                    <ul className="list-disc list-inside ml-4 mt-1 space-y-0.5 text-slate-700">
                      <li>
                        URL berakhiran <code>/dev</code> adalah link{' '}
                        <em>Test Deployment</em> yang <strong>selalu</strong>{' '}
                        dikunci Google hanya untuk tab browser pembuatnya. Wajib
                        gunakan URL yang berakhiran <code>/exec</code>.
                      </li>
                      <li>
                        Di Apps Script Anda, klik tombol biru{' '}
                        <strong>Terapkan</strong> (kanan atas) &rarr;{' '}
                        <strong>Kelola penerapan</strong> &rarr; klik ikon{' '}
                        <strong>Pensil (Edit)</strong>. Pada bagian{' '}
                        <strong>Siapa yang memiliki akses</strong>, pilih opsi{' '}
                        <strong>paling bawah</strong> yaitu{' '}
                        <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-900 font-bold rounded">
                          Siapa saja
                        </span>{' '}
                        (<strong>JANGAN</strong> pilih{' '}
                        <em>&ldquo;Hanya saya&rdquo;</em> dan{' '}
                        <strong>JANGAN</strong> pilih{' '}
                        <em>
                          &ldquo;Siapa saja yang memiliki akun Google&rdquo;
                        </em>
                        ), lalu pilih <strong>Versi: Versi baru</strong> dan
                        klik <strong>Terapkan</strong>.
                      </li>
                    </ul>
                  </li>

                  <li>
                    <strong className="text-amber-800">
                      Periksa <code>SECRET_KEY</code> di Baris ke-6{' '}
                      <code>aslam.gs</code> Anda:
                    </strong>
                    <br />
                    Di tangkapan layar Anda terlihat baris ke-6:{' '}
                    <code className="bg-amber-100 px-1.5 py-0.5 rounded font-bold text-amber-950">
                      const SECRET_KEY = &quot;aslam1478...&quot;;
                    </code>{' '}
                    dan baris ke-11:{' '}
                    <code>if (params.key !== SECRET_KEY)</code>. Pastikan kotak{' '}
                    <strong>Secret Key</strong> di atas diisi{' '}
                    <strong>sama persis</strong> dengan isi tanda kutip pada
                    baris ke-6 <code>aslam.gs</code> Anda.
                  </li>

                  <li>
                    <strong className="text-blue-800">
                      Pastikan Script Dibuka dari Dalam Google Sheets (Bukan
                      Standalone):
                    </strong>
                    <br />
                    Jika <code>aslam.gs</code> memakai{' '}
                    <code>SpreadsheetApp.getActiveSpreadsheet()</code>, script
                    tersebut harus dibuat dari menu{' '}
                    <strong>Ekstensi &rarr; Apps Script</strong> di dalam file
                    Google Sheets Anda (atau gunakan{' '}
                    <code>
                      SpreadsheetApp.openById(&quot;ID_SPREADSHEET_ANDA&quot;)
                    </code>
                    ).
                  </li>
                </ol>

                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-indigo-800">
                    Ingin langsung menarik data faktur sekarang juga lewat sesi
                    login Chrome Anda?
                  </span>
                  <button
                    onClick={() => setShowBrowserBridge(true)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer"
                  >
                    Buka Jembatan Tab Browser &rarr;
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* JEMBATAN TAB BROWSER (BYPASS LOGIN GOOGLE VIA TAB CHROME USER) */}
        {showBrowserBridge && (
          <div className="p-4 rounded-xl bg-indigo-50/90 border-2 border-indigo-300 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-extrabold uppercase text-indigo-950">
                  ⚡ Jembatan Tab Browser (Bypass Redirect Login Google)
                </h3>
                <p className="text-[11px] text-indigo-800">
                  Karena Chrome Anda sudah login ke akun Google pemilik script,
                  Anda bisa membuka link data langsung di tab baru lalu
                  menempelkan JSON-nya di sini:
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={buildDirectBrowserTestUrl('listSheets')}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-indigo-300 text-indigo-800 text-xs font-bold hover:bg-indigo-100"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                1A. Buka Daftar Tab (listSheets) di Tab Baru
              </a>

              <a
                href={buildDirectBrowserTestUrl('getData', activeSheetTab)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                1B. Buka Data Faktur Tab &ldquo;{activeSheetTab}&rdquo; di Tab
                Baru
              </a>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-bold text-indigo-950">
                2. Salin (Ctrl+A lalu Ctrl+C) teks JSON yang muncul di tab baru
                tersebut, lalu tempel di bawah ini:
              </label>
              <textarea
                rows={3}
                value={manualJsonText}
                onChange={(e) => setManualJsonText(e.target.value)}
                placeholder='Contoh: {"ok":true,"rows":[{"noFaktur":"12600060477","namaPelanggan":"PT. SURYA BUANA..."}]}'
                className="w-full p-2.5 text-xs font-mono bg-white border border-indigo-300 rounded-lg"
              />
              <div className="flex justify-end">
                <button
                  onClick={handleManualJsonImport}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Muat Data JSON ke Aplikasi Sekarang
                </button>
              </div>
            </div>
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

      {/* Modal Kode aslam.gs Anti-Gagal */}
      {showScriptModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Kode Lengkap <code>aslam.gs</code> &amp; Panduan Deploy
                  (&ldquo;Siapa saja&rdquo;)
                </h3>
                <p className="text-xs text-slate-500">
                  Pastikan saat Deploy di Apps Script, bagian &ldquo;Siapa yang
                  memiliki akses&rdquo; dipilih &ldquo;Siapa saja&rdquo;
                  (pilihan paling bawah).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    await copyTextSafe(RECOMMENDED_APPS_SCRIPT_CODE);
                    onNotify('Kode aslam.gs berhasil disalin ke clipboard!');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin Kode aslam.gs
                </button>
                <button
                  onClick={() => setShowScriptModal(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-y-auto p-3.5 rounded-xl bg-slate-950 text-emerald-400 font-mono text-[11px] leading-relaxed select-all">
              {RECOMMENDED_APPS_SCRIPT_CODE}
            </pre>
          </div>
        </div>
      )}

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
