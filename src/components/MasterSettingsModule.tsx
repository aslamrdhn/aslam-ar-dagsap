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
  Sliders,
  Code2,
  Copy,
  ShieldAlert,
  Cloud,
  Unplug,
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
  SheetsDiagnosisResult,
  ServerAuthStatus,
  fetchServerAuthStatus,
  saveServerSheetsConfig,
  pingSheetsBridge,
  copyTextSafe,
} from '../services/sheetsBridge';

interface MasterSettingsModuleProps {
  customers: CustomerMaster[];
  onSaveCustomers: (next: CustomerMaster[]) => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  invoices: InvoiceRecord[];
  activeSheetTab: string;
  isConnectedToSheets: boolean;
  authStatus: ServerAuthStatus | null;
  onAuthStatusChanged: (next: ServerAuthStatus) => void;
  onSwitchToDemoMode: () => void;
  onRestoreBackup: (data: {
    invoices: InvoiceRecord[];
    customers: CustomerMaster[];
    settings: AppSettings;
  }) => void;
  onResetDemo: () => void;
  onSheetsConnected: (tabs: string[]) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const PRODUCTION_APPS_SCRIPT_REFERENCE = `/**
 * AR OPS & COLLECTOR HUB — PT. DAGSAP ENDURA EATORE
 * Google Apps Script Bridge (File: apps-script/Code.gs)
 *
 * CARA KONFIGURASI AMAN (TANPA HARDCODE SECRET KEY DI KODE):
 * 1. Buka Google Sheets -> Ekstensi -> Apps Script
 * 2. Klik ikon Roda Gigi (Pengaturan Proyek / Project Settings) di kiri
 * 3. Scroll ke "Properti Skrip" (Script Properties) -> Tambah properti:
 *    - Properti: SECRET_KEY
 *    - Nilai   : (isi kunci rahasia acak minimal 16 karakter)
 * 4. Klik "Terapkan" (Deploy) -> "Penerapan Baru" (New deployment) -> Aplikasi Web:
 *    - Jalankan sebagai: Saya (Me)
 *    - Siapa yang memiliki akses: Siapa saja (Anyone)
 */

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getConfiguredSecretKey() {
  var prop = PropertiesService.getScriptProperties().getProperty('SECRET_KEY');
  return prop ? String(prop).trim() : '';
}

function isAuthorizedRequest(inputKey) {
  var expected = getConfiguredSecretKey();
  if (!expected) return false;
  var provided = String(inputKey || '').trim();
  if (!provided || provided.length !== expected.length) return false;
  var mismatch = 0;
  for (var i = 0; i < expected.length; i++) {
    mismatch |= (expected.charCodeAt(i) ^ provided.charCodeAt(i));
  }
  return mismatch === 0;
}

function sanitizeCell(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return val;
  var str = String(val);
  if (/^[=+\\-@\\t\\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function doGet() {
  return jsonResponse({
    ok: false,
    error: 'Gunakan metode POST melalui Server Proxy AR Ops.'
  });
}

function doPost(e) {
  try {
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);

    if (!isAuthorizedRequest(payload.key)) {
      return jsonResponse({ ok: false, error: 'Unauthorized' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      return jsonResponse({ ok: false, error: 'Spreadsheet aktif tidak ditemukan.' });
    }

    var action = String(payload.action || 'listSheets');

    if (action === 'ping' || action === 'listSheets') {
      var sheets = ss.getSheets().map(function(s) { return s.getName(); });
      return jsonResponse({ ok: true, sheets: sheets });
    }

    if (action === 'getData') {
      var sheetName = payload.sheet || ss.getSheets()[0].getName();
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet) return jsonResponse({ ok: false, error: 'Tab tidak ditemukan: ' + sheetName });
      var values = sheet.getDataRange().getDisplayValues();
      if (values.length < 2) return jsonResponse({ ok: true, sheet: sheetName, rows: [] });
      var headers = values[0].map(function(h) { return String(h).trim(); });
      var rows = [];
      for (var r = 1; r < values.length; r++) {
        var rowObj = { rowIndex: r + 1 };
        var hasContent = false;
        for (var c = 0; c < headers.length; c++) {
          var key = headers[c] || ('col_' + c);
          rowObj[key] = values[r][c];
          if (values[r][c] !== '') hasContent = true;
        }
        if (hasContent) rows.push(rowObj);
      }
      return jsonResponse({ ok: true, sheet: sheetName, rows: rows });
    }

    if (action === 'getMaster') {
      var masterSheet = ss.getSheetByName('MASTER') || ss.getSheetByName('Master Pelanggan');
      if (!masterSheet) return jsonResponse({ ok: true, master: [] });
      var mValues = masterSheet.getDataRange().getDisplayValues();
      if (mValues.length < 2) return jsonResponse({ ok: true, master: [] });
      var mHeaders = mValues[0].map(function(h) { return String(h).trim(); });
      var master = [];
      for (var mr = 1; mr < mValues.length; mr++) {
        var obj = {};
        for (var mc = 0; mc < mHeaders.length; mc++) {
          obj[mHeaders[mc] || ('col_' + mc)] = mValues[mr][mc];
        }
        master.push(obj);
      }
      return jsonResponse({ ok: true, master: master });
    }

    if (action === 'issueNumbers') {
      var kwCount = Math.max(0, Math.min(200, Math.floor(Number(payload.kwitansiCount) || 0)));
      var ttCount = Math.max(0, Math.min(200, Math.floor(Number(payload.ttCount) || 0)));
      var lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        var props = PropertiesService.getScriptProperties();
        var curKw = Number(props.getProperty('COUNTER_KWITANSI') || 879);
        var curTT = Number(props.getProperty('COUNTER_TT') || 28);
        var issuedKwSequences = [];
        var issuedTTSequences = [];
        for (var i = 0; i < kwCount; i++) {
          curKw += 1;
          issuedKwSequences.push(curKw);
        }
        for (var j = 0; j < ttCount; j++) {
          curTT += 1;
          issuedTTSequences.push(curTT);
        }
        props.setProperty('COUNTER_KWITANSI', String(curKw));
        props.setProperty('COUNTER_TT', String(curTT));
        return jsonResponse({
          ok: true,
          issuedKwSequences: issuedKwSequences,
          issuedTTSequences: issuedTTSequences,
          counterKwitansi: curKw,
          counterTT: curTT
        });
      } finally {
        lock.releaseLock();
      }
    }

    // Untuk appendRows & writeBack lengkap dengan LockService + assertRowMatchesInvoice,
    // salin langsung dari file /apps-script/Code.gs di repositori proyek ini.
    return jsonResponse({ ok: false, error: 'Lihat file /apps-script/Code.gs lengkap di repo.' });
  } catch (err) {
    return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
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
  authStatus,
  onAuthStatusChanged,
  onSwitchToDemoMode,
  onRestoreBackup,
  onResetDemo,
  onSheetsConnected,
  onNotify,
}) => {
  // Server Sheets Connection form
  const [webAppUrlInput, setWebAppUrlInput] = useState(
    'https://docs.google.com/spreadsheets/d/12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw/edit'
  );
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [isTestingSheets, setIsTestingSheets] = useState(false);
  const [diagnosis, setDiagnosis] = useState<SheetsDiagnosisResult | null>(null);
  const [showScriptModal, setShowScriptModal] = useState(false);
  const [showCloudflareModal, setShowCloudflareModal] = useState(false);

  // Master customer table state
  const [searchQuery, setSearchQuery] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<CustomerMaster | null>(
    null
  );
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

  useEffect(() => {
    fetchServerAuthStatus().then((st) => {
      onAuthStatusChanged(st);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runLiveDiagnosisAndSave = async () => {
    setIsTestingSheets(true);
    try {
      if (webAppUrlInput.trim() || secretKeyInput.trim()) {
        const saveRes = await saveServerSheetsConfig({
          webAppUrl: webAppUrlInput.trim(),
          secretKey: secretKeyInput.trim(),
        });
        if (!saveRes.ok) {
          onNotify(saveRes.message || 'Gagal menyimpan konfigurasi di server.');
          return;
        }
        setSecretKeyInput('');
      }

      const nextAuth = await fetchServerAuthStatus();
      onAuthStatusChanged(nextAuth);

      const res = await pingSheetsBridge();
      setDiagnosis(res);
      if (res.ok) {
        onNotify(res.message);
        await onSheetsConnected(res.sheets || []);
      } else {
        onNotify(res.message);
      }
    } finally {
      setIsTestingSheets(false);
    }
  };

  const handleDisconnectToDemo = async () => {
    await saveServerSheetsConfig({ disconnect: true });
    const nextAuth = await fetchServerAuthStatus();
    onAuthStatusChanged(nextAuth);
    setDiagnosis(null);
    onSwitchToDemoMode();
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
    if (!file.type.startsWith('image/')) {
      onNotify('File logo harus berupa gambar (PNG, JPG, atau WebP)');
      e.target.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      onNotify('Ukuran file logo maksimal 1 MB agar penyimpanan browser tetap ringan');
      e.target.value = '';
      return;
    }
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
    e.target.value = '';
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
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify('Backup JSON berhasil diunduh');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      onNotify('Ukuran file backup JSON maksimal 10 MB', 'error');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (
          parsed &&
          typeof parsed === 'object' &&
          Array.isArray(parsed.invoices) &&
          Array.isArray(parsed.customers)
        ) {
          onRestoreBackup({
            invoices: parsed.invoices,
            customers: parsed.customers,
            settings:
              parsed.settings && typeof parsed.settings === 'object'
                ? parsed.settings
                : settings,
          });
        } else {
          onNotify('Format file backup JSON tidak valid', 'error');
        }
      } catch {
        onNotify('Gagal membaca file JSON', 'error');
      }
    };
    reader.onerror = () => {
      onNotify('Gagal membaca file JSON dari perangkat', 'error');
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
    webAppUrlInput.trim().endsWith('/dev') ||
    webAppUrlInput.includes('/dev?');

  const isLibraryUrlActive = (() => {
    const lowerRaw = webAppUrlInput.toLowerCase();
    if (lowerRaw.includes('/macros/library/')) return true;
    try {
      return decodeURIComponent(webAppUrlInput)
        .toLowerCase()
        .includes('/macros/library/');
    } catch {
      return false;
    }
  })();

  const handleUrlInputChange = (rawVal: string) => {
    let cleaned = rawVal.trim();
    try {
      if (cleaned.startsWith('https://www.google.com/url')) {
        const parsed = new URL(cleaned);
        const q = parsed.searchParams.get('q') || parsed.searchParams.get('url');
        if (q) cleaned = q.trim();
      }
    } catch {
      // keep rawVal
    }
    setWebAppUrlInput(cleaned);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* KARTU 1: KONEKSI REALTIME GOOGLE SHEETS (APPLE PRO DARK HEADER + GRAY SURFACE) */}
      <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] overflow-hidden shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
        <div className="bg-[#1D1D1F] text-[#FFFFFF] px-6 py-4 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#FFFFFF]/12 text-[#FFFFFF] flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#F5F5F7]/70">
                Realtime Cloud Sync
              </div>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#FFFFFF]">
                Koneksi Realtime Google Sheets &amp; Apps Script
              </h2>
              <p className="text-xs text-[#F5F5F7]/70 mt-0.5">
                Terhubung langsung ke Spreadsheet PT. Dagsap Endura Eatore untuk baca faktur realtime &amp; cetak ke Epson LX-300+II.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowCloudflareModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 text-[#FFFFFF] border border-[#FFFFFF]/15 cursor-pointer transition-colors"
            >
              <Cloud className="w-3.5 h-3.5 text-[#FFFFFF]" />
              Panduan Deploy Cloudflare
            </button>

            <button
              onClick={() => setShowScriptModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 text-[#FFFFFF] border border-[#FFFFFF]/15 cursor-pointer transition-colors"
            >
              <Code2 className="w-3.5 h-3.5 text-[#FFFFFF]" />
              Kode Apps Script (Code.gs)
            </button>

            <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-medium border border-[#FFFFFF]/15 bg-[#FFFFFF]/10 text-[#FFFFFF]">
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnectedToSheets ? 'bg-[#0066CC]' : 'bg-[#F5F5F7]/40'
                }`}
              />
              {isConnectedToSheets
                ? `Live · ${activeSheetTab}`
                : 'Mode Lokal'}
            </span>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.1] text-xs">
            <div className="flex items-center gap-2 text-[#1D1D1F] font-medium">
              <CheckCircle2 className="w-4 h-4 text-[#0066CC] shrink-0" />
              <span>
                Status Koneksi:{' '}
                {authStatus?.maskedUrl
                  ? `Aktif (${authStatus.maskedUrl})`
                  : 'Google Sheets Realtime Aktif (12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw)'}
              </span>
            </div>
            {isConnectedToSheets && (
              <button
                type="button"
                onClick={handleDisconnectToDemo}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1D1D1F] hover:bg-[#1D1D1F]/90 text-[#FFFFFF] font-medium text-[11px] cursor-pointer"
              >
                <Unplug className="w-3 h-3" />
                Gunakan Data Lokal
              </button>
            )}
          </div>

          {/* Form Input URL & Secret Key */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
            <div className="md:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="block text-[12px] font-medium text-[#1D1D1F]/70">
                  URL Google Sheets atau Apps Script (/exec)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setWebAppUrlInput(
                      'https://docs.google.com/spreadsheets/d/12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw/edit'
                    )
                  }
                  className="text-[11px] font-semibold text-[#1D1D1F] hover:underline cursor-pointer"
                >
                  Isi URL Sheets Database Collection
                </button>
              </div>
              <input
                type="text"
                value={webAppUrlInput}
                onChange={(e) => handleUrlInputChange(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw/edit"
                className={`w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-mono border focus:outline-none transition-all ${
                  isDevUrlActive || isLibraryUrlActive
                    ? 'border-[#1D1D1F] bg-[#F5F5F7]'
                    : 'border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:ring-3 focus:ring-[#1D1D1F]/10'
                }`}
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Secret Key (Opsional)
              </label>
              <input
                type="password"
                value={secretKeyInput}
                onChange={(e) => setSecretKeyInput(e.target.value)}
                placeholder="Kosongkan jika URL Sheets..."
                className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>

            <div className="md:col-span-3 flex gap-1.5">
              <button
                onClick={runLiveDiagnosisAndSave}
                disabled={isTestingSheets}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-[13px] font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-50 cursor-pointer transition-all"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isTestingSheets ? 'animate-spin' : ''
                  }`}
                />
                {isTestingSheets
                  ? 'Menghubungkan...'
                  : 'Hubungkan & Muat Sheets'}
              </button>
            </div>
          </div>

          {isLibraryUrlActive && (
            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] text-[#1D1D1F] text-xs space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-[#1D1D1F] shrink-0" />
                <span>
                  Perhatian: URL yang Anda masukkan adalah URL &quot;Library / Pustaka&quot; (<code>/macros/library/d/...</code>), bukan URL Spreadsheet atau Web App.
                </span>
              </div>
              <p className="leading-relaxed text-[#1D1D1F]/70">
                Klik tombol <strong>&quot;Isi URL Sheets Database Collection&quot;</strong> di atas untuk langsung terhubung ke Google Sheets Anda secara realtime.
              </p>
            </div>
          )}

          {/* PANEL HASIL DIAGNOSIS SERVER */}
          {diagnosis && (
            <div
              className={`p-4 rounded-xl border space-y-2 ${
                diagnosis.ok
                  ? 'bg-[#F5F5F7] border-[#1D1D1F]/[0.16] text-[#1D1D1F]'
                  : 'bg-[#F5F5F7] border-[#1D1D1F]/[0.2] text-[#1D1D1F]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {diagnosis.ok ? (
                  <CheckCircle2 className="w-5 h-5 text-[#0066CC] shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-[#1D1D1F] shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 flex-1">
                  <div className="text-xs font-semibold">
                    {diagnosis.ok
                      ? 'Koneksi Google Sheets Berhasil'
                      : 'Diagnosis Koneksi Server'}
                  </div>
                  <p className="text-xs text-[#1D1D1F]/70 leading-relaxed">
                    {diagnosis.message}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* KARTU 2: PENGATURAN DOKUMEN, PENOMORAN KWITANSI & KALIBRASI EPSON LX-300+II */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] p-6 space-y-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
          <div className="flex items-center gap-2.5 pb-3.5 border-b border-[#1D1D1F]/[0.1]">
            <div className="w-8 h-8 rounded-lg bg-[#1D1D1F] text-[#FFFFFF] flex items-center justify-center shrink-0">
              <Sliders className="w-4 h-4" />
            </div>
            <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              Pengaturan Kwitansi (KW0880 + BCA) &amp; Kalibrasi LX-300+II
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Prefix Kwitansi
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
                placeholder="KW"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Counter Terakhir (879 &rarr; KW0880)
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
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Kota Cetak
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
                placeholder="Jakarta"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
              Nomor Rekening Bank pada Kwitansi (BCA PT. Dagsap Endura Eator)
            </label>
            <input
              type="text"
              value={settings.rekeningBankKwitansi ?? ''}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  rekeningBankKwitansi: e.target.value,
                })
              }
              placeholder="BCA 566-042-9800 a/n PT. DAGSAP ENDURA EATOR"
              className="w-full min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-mono font-semibold text-[#1D1D1F] border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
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
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
                Nama Penandatangan Kwitansi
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
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
          </div>

          {/* Kalibrasi Default Margin Atas & Kiri (mm) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-3.5 border-t border-[#1D1D1F]/[0.1]">
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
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
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#1D1D1F]/70 mb-1.5">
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
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.14] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3.5 border-t border-[#1D1D1F]/[0.1]">
            <div className="flex items-center gap-3">
              {settings.logoBase64 && (
                <img
                  src={settings.logoBase64}
                  alt="Logo"
                  className="h-9 w-auto rounded-lg border border-[#1D1D1F]/[0.14] p-1 bg-[#F5F5F7]"
                />
              )}
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-[#1D1D1F] hover:bg-[#1D1D1F]/90 text-[#FFFFFF] cursor-pointer transition-colors">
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
            <span className="text-[11px] text-[#1D1D1F]/65 font-medium flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0066CC]" />
              Tersimpan otomatis di perangkat
            </span>
          </div>

          <p className="text-[11px] text-[#1D1D1F]/60 leading-relaxed pt-1">
            Catatan tampilan: <strong>Prefix</strong>, <strong>Counter</strong> (untuk nomor baru), dan <strong>Kota Cetak</strong> tampil di <strong>Desain Excel (KW0880)</strong>, PDF &amp; ESC/P; <strong>Penandatangan</strong> &amp; <strong>Nomor Rekening</strong> tampil di Desain Excel maupun FINA (centang <em>+ Rek. Bank</em> pada Desain FINA).
          </p>
        </div>

        {/* KARTU 3: BACKUP JSON & RESET DATA DEMO (DARK #1D1D1F APPLE PRO CARD) */}
        <div className="lg:col-span-5 bg-[#1D1D1F] text-[#FFFFFF] rounded-2xl border border-[#1D1D1F] p-6 space-y-4 flex flex-col justify-between shadow-[0_8px_28px_rgba(29,29,31,0.16)]">
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[#F5F5F7]/65">
              Data Snapshot &amp; Recovery
            </div>
            <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-[#FFFFFF]">
              Cadangan Data Lokal &amp; Reset Demo
            </h3>
            <p className="text-xs text-[#F5F5F7]/75 leading-relaxed">
              Ekspor seluruh data faktur, master pelanggan, dan kalibrasi
              printer ke file JSON lokal, atau kembalikan ke 20 faktur demo
              awal bila dibutuhkan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3.5 border-t border-[#FFFFFF]/12">
            <button
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 cursor-pointer transition-all"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Backup (.json)
            </button>

            <label className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-medium bg-[#FFFFFF]/12 border border-[#FFFFFF]/15 text-[#FFFFFF] hover:bg-[#FFFFFF]/20 cursor-pointer transition-colors">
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-medium bg-[#FFFFFF]/10 text-[#F5F5F7] border border-[#FFFFFF]/15 hover:bg-[#FFFFFF]/18 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Demo
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    onResetDemo();
                    setConfirmReset(false);
                  }}
                  className="px-4 py-2.5 rounded-full text-xs font-medium bg-[#FFFFFF] text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                >
                  Ya, Reset Sekarang
                </button>
                <button
                  onClick={() => setConfirmReset(false)}
                  className="px-3.5 py-2.5 rounded-full text-xs font-medium bg-[#FFFFFF]/12 text-[#FFFFFF] cursor-pointer"
                >
                  Batal
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MASTER PELANGGAN TABLE */}
      <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] overflow-hidden shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
        <div className="p-5 bg-[#F5F5F7] border-b border-[#1D1D1F]/[0.1] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#1D1D1F] text-[#FFFFFF] flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                Daftar Master Pelanggan ({customers.length} PT / Toko)
              </h3>
              <p className="text-[12px] text-[#1D1D1F]/65">
                Aturan penagihan kolektor, jadwal tukar faktur, dan penggabungan kwitansi otomatis.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama PT atau kolektor..."
              aria-label="Cari Master Pelanggan"
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs border border-[#1D1D1F]/[0.14] bg-[#FFFFFF] focus:border-[#1D1D1F] focus:outline-none flex-1 sm:w-60"
            />
            <button
              onClick={() => openEditModal()}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[13px] font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 cursor-pointer transition-all"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Pelanggan
            </button>
          </div>
        </div>

        {/* MOBILE VIEW: DAFTAR KARTU MASTER PELANGGAN */}
        <div className="md:hidden divide-y divide-[#1D1D1F]/[0.08]">
          {filteredCustomers.map((c, idx) => (
            <div
              key={c.id}
              className={`p-4 space-y-2 ${idx % 2 === 1 ? 'bg-[#F5F5F7]/75' : 'bg-[#FFFFFF]'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[#1D1D1F]">
                    {c.namaPelanggan}
                  </div>
                  <div className="text-[11px] text-[#1D1D1F]/65 mt-0.5">
                    Kolektor: <strong className="text-[#1D1D1F]">{c.defaultKolektor}</strong> · {c.metodeTF} · {c.defaultSyarat}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => openEditModal(c)}
                    className="p-2 rounded-xl border border-[#1D1D1F]/[0.12] bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer"
                    aria-label={`Edit ${c.namaPelanggan}`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  {confirmDeleteId === c.id ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => {
                          onSaveCustomers(customers.filter((item) => item.id !== c.id));
                          setConfirmDeleteId(null);
                          onNotify(`Pelanggan ${c.namaPelanggan} dihapus`);
                        }}
                        className="px-2.5 py-1 rounded-full bg-[#1D1D1F] text-[#FFFFFF] text-[10px] font-medium cursor-pointer"
                      >
                        Hapus
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1 rounded-full bg-[#F5F5F7] text-[#1D1D1F] text-[10px] font-medium cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(c.id)}
                      className="p-2 rounded-xl border border-[#1D1D1F]/[0.12] bg-[#FFFFFF] text-[#1D1D1F]/70 cursor-pointer"
                      aria-label={`Hapus ${c.namaPelanggan}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="text-[11px] text-[#1D1D1F]/65">
                Jadwal TF: {c.hariTF.join(', ')} · {c.jamTF || '09:00 - 15:00'} · Kwitansi: <strong className="text-[#1D1D1F]">{c.aturanKwitansi}</strong>
              </div>
            </div>
          ))}
        </div>

        {/* DESKTOP VIEW: TABEL MASTER PELANGGAN WITH DARK #1D1D1F HEADER */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#1D1D1F] border-b border-[#1D1D1F] text-[11px] font-semibold text-[#F5F5F7]">
                <th className="py-3.5 px-5">Nama Pelanggan (PT / Toko)</th>
                <th className="py-3.5 px-3">Kolektor Default</th>
                <th className="py-3.5 px-3">Mode Tukar Faktur</th>
                <th className="py-3.5 px-3">Jadwal Hari &amp; Jam TF</th>
                <th className="py-3.5 px-3">TOP</th>
                <th className="py-3.5 px-3">Aturan Kwitansi</th>
                <th className="py-3.5 px-5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D1D1F]/[0.08] text-xs">
              {filteredCustomers.map((c, idx) => (
                <tr
                  key={c.id}
                  className={`transition-colors ${
                    idx % 2 === 1
                      ? 'bg-[#F5F5F7]/75 hover:bg-[#1D1D1F]/[0.05]'
                      : 'bg-[#FFFFFF] hover:bg-[#1D1D1F]/[0.05]'
                  }`}
                >
                  <td className="py-3.5 px-5 font-semibold text-[13px] text-[#1D1D1F]">
                    <div>{c.namaPelanggan}</div>
                    {c.emailAtauPortalOnline && (
                      <div className="text-[11px] font-mono font-normal text-[#1D1D1F]/60">
                        {c.emailAtauPortalOnline}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-3 font-medium text-[#1D1D1F]">
                    {c.defaultKolektor}
                  </td>
                  <td className="py-3.5 px-3 text-[#1D1D1F]">
                    {c.metodeTF}
                  </td>
                  <td className="py-3.5 px-3 text-[#1D1D1F]/70">
                    {c.hariTF.join(', ')} · {c.jamTF || '09:00 - 15:00'}
                  </td>
                  <td className="py-3.5 px-3 font-mono text-[#1D1D1F]">
                    {c.defaultSyarat}
                  </td>
                  <td className="py-3.5 px-3">
                    <span className="font-semibold text-[#1D1D1F] bg-[#1D1D1F]/[0.08] px-2 py-0.5 rounded-md">
                      {c.aturanKwitansi}
                    </span>
                  </td>
                  <td className="py-3.5 px-5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => openEditModal(c)}
                        className="p-1.5 rounded-lg hover:bg-[#1D1D1F]/[0.08] text-[#1D1D1F] cursor-pointer"
                        title="Edit Pelanggan"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {confirmDeleteId === c.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => {
                              onSaveCustomers(
                                customers.filter((item) => item.id !== c.id)
                              );
                              setConfirmDeleteId(null);
                              onNotify(`Pelanggan ${c.namaPelanggan} dihapus`);
                            }}
                            className="px-2.5 py-1 rounded-full bg-[#1D1D1F] text-[#FFFFFF] text-[10px] font-medium cursor-pointer"
                          >
                            Hapus
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1 rounded-full bg-[#F5F5F7] text-[#1D1D1F] text-[10px] font-medium cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(c.id)}
                          className="p-1.5 rounded-lg hover:bg-[#1D1D1F]/[0.08] text-[#1D1D1F]/65 cursor-pointer"
                          title="Hapus Pelanggan"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL EDIT / TAMBAH PELANGGAN */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 bg-[#1D1D1F]/45 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-3xl border border-[#1D1D1F]/[0.08] shadow-[0_24px_60px_rgba(29,29,31,0.18)] max-w-lg w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-[#1D1D1F]/[0.06] flex items-center justify-between">
              <h3 className="text-base font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                {customers.some((c) => c.id === editingCustomer.id)
                  ? 'Edit Master Pelanggan'
                  : 'Tambah Master Pelanggan Baru'}
              </h3>
              <button
                onClick={() => setEditingCustomer(null)}
                className="text-xs text-[#1D1D1F]/60 hover:text-[#1D1D1F] cursor-pointer"
              >
                Tutup ✕
              </button>
            </div>

            <form onSubmit={handleSaveCustomerForm} className="p-6 space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                  Nama Perusahaan / Pelanggan (PT / CV / Toko)
                </label>
                <input
                  type="text"
                  required
                  value={formNama}
                  onChange={(e) => setFormNama(e.target.value)}
                  placeholder="PT. SURYA BUANA SENTOSA"
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold uppercase border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Kolektor Default
                  </label>
                  <select
                    value={formKolektor}
                    onChange={(e) => setFormKolektor(e.target.value)}
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  >
                    {formKolektor && !DEFAULT_COLLECTORS.includes(formKolektor) && (
                      <option key={formKolektor} value={formKolektor}>
                        {formKolektor}
                      </option>
                    )}
                    {DEFAULT_COLLECTORS.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Metode Tukar Faktur
                  </label>
                  <select
                    value={formMetodeTF}
                    onChange={(e) =>
                      setFormMetodeTF(e.target.value as MetodeTF)
                    }
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  >
                    <option value="TF Kolektor">TF Kolektor (Fisik)</option>
                    <option value="TF Online">
                      TF Online (Email / Portal)
                    </option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Hari Tukar Faktur (Pisah Koma)
                  </label>
                  <input
                    type="text"
                    value={formHariTF}
                    onChange={(e) => setFormHariTF(e.target.value)}
                    placeholder="Selasa, Kamis"
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Jam Operasional TF
                  </label>
                  <input
                    type="text"
                    value={formJamTF}
                    onChange={(e) => setFormJamTF(e.target.value)}
                    placeholder="09:00 - 14:30"
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    TOP (Hari)
                  </label>
                  <input
                    type="number"
                    value={formTopHari}
                    onChange={(e) => setFormTopHari(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Label Syarat
                  </label>
                  <input
                    type="text"
                    value={formDefaultSyarat}
                    onChange={(e) => setFormDefaultSyarat(e.target.value)}
                    placeholder="Net 30"
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                    Aturan Kwitansi
                  </label>
                  <select
                    value={formAturanKwitansi}
                    onChange={(e) =>
                      setFormAturanKwitansi(e.target.value as AturanKwitansi)
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  >
                    <option value="Gabung">Gabung (1 Kwitansi)</option>
                    <option value="Pisah">Pisah per Faktur</option>
                    <option value="Tidak Wajib">Tanpa Kwitansi</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#1D1D1F]/65 mb-1.5">
                  Email / Portal TF Online (Opsional)
                </label>
                <input
                  type="text"
                  value={formKontak}
                  onChange={(e) => setFormKontak(e.target.value)}
                  placeholder="ap-portal@perusahaan.co.id"
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-mono border border-[#1D1D1F]/[0.08] bg-[#F5F5F7] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="pt-4 border-t border-[#1D1D1F]/[0.06] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCustomer(null)}
                  className="px-4 py-2 rounded-full text-xs font-medium bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#1D1D1F]/[0.06] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Simpan Pelanggan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PANDUAN DEPLOY CLOUDFLARE WORKERS */}
      {showCloudflareModal && (
        <div className="fixed inset-0 z-50 bg-[#1D1D1F]/45 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-3xl border border-[#1D1D1F]/[0.08] shadow-[0_24px_60px_rgba(29,29,31,0.18)] max-w-2xl w-full overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-[#1D1D1F]/[0.06] flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  Panduan Deploy ke Cloudflare Workers (aslam-ar-dagsap)
                </h3>
                <p className="text-[12px] text-[#1D1D1F]/60 mt-0.5">
                  Proyek ini sudah dikonfigurasi untuk{' '}
                  <strong>Cloudflare Workers with Static Assets</strong> (
                  <code>worker.ts</code> &amp; <code>wrangler.toml</code>).
                </p>
              </div>
              <button
                onClick={() => setShowCloudflareModal(false)}
                className="px-3.5 py-1.5 rounded-full bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#1D1D1F]/[0.06] text-xs font-medium cursor-pointer"
              >
                Tutup ✕
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs text-[#1D1D1F] leading-relaxed">
              <div className="p-4 rounded-2xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.06]">
                <strong>Arsitektur Cloudflare Worker + Static Assets:</strong>{' '}
                Seluruh rute backend (<code>/api/auth/*</code>,{' '}
                <code>/api/sheets-config</code>,{' '}
                <code>/api/sheets-proxy</code>, dan{' '}
                <code>/api/segari/*</code>) dijalankan langsung oleh{' '}
                <code>worker.ts</code>, sedangkan frontend Vite (
                <code>./dist</code>) dilayani oleh Cloudflare Static Assets.
              </div>

              <ol className="list-decimal list-inside space-y-3 font-medium">
                <li>
                  <strong>Pengaturan Build di Cloudflare Workers:</strong>{' '}
                  Buka{' '}
                  <code className="bg-[#F5F5F7] px-2 py-0.5 rounded-md border border-[#1D1D1F]/[0.06]">
                    Workers &amp; Pages &rarr; aslam-ar-dagsap &rarr; Settings
                    &rarr; Build
                  </code>
                  :
                  <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-[#1D1D1F]/65 font-normal">
                    <li>
                      Build command: <code>npm run build</code>
                    </li>
                    <li>
                      Deploy command: <code>npx wrangler deploy</code>
                    </li>
                  </ul>
                </li>
                <li>
                  <strong>
                    Tambahkan Variables &amp; Secrets (Settings &rarr; Variables
                    and Secrets):
                  </strong>
                  <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-[#1D1D1F]/65 font-normal">
                    <li>
                      <code>SHEETS_SPREADSHEET_ID</code>: ID Google Sheets
                      &ldquo;Database Collection&rdquo; Anda (agar tab bulanan
                      &amp; data faktur langsung terbaca).
                    </li>
                    <li>
                      <code>SHEETS_WEBAPP_URL</code>: URL Google Apps Script
                      produksi yang berakhiran <code>/exec</code> (untuk tulis
                      balik Kwitansi &amp; Status).
                    </li>
                    <li>
                      <code>SHEETS_SECRET_KEY</code>: Kunci rahasia yang sama
                      dengan <code>SECRET_KEY</code> di Apps Script.
                    </li>
                    <li>
                      <code>GEMINI_API_KEY</code> (Secret, opsional): Kunci API
                      untuk fitur AI Vision pemilahan otomatis di tab Tukar
                      Faktur Online Segari (<code>npx wrangler secret put GEMINI_API_KEY</code>).
                    </li>
                  </ul>
                </li>
              </ol>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KODE APPS SCRIPT (CODE.GS) */}
      {showScriptModal && (
        <div className="fixed inset-0 z-50 bg-[#1D1D1F]/45 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-3xl border border-[#1D1D1F]/[0.08] shadow-[0_24px_60px_rgba(29,29,31,0.18)] max-w-3xl w-full overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-[#1D1D1F]/[0.06] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  Kode Produksi Google Apps Script (<code>/apps-script/Code.gs</code>)
                </h3>
                <p className="text-[12px] text-[#1D1D1F]/60 mt-0.5">
                  Menggunakan <code>PropertiesService</code>, <code>LockService</code> anti-bentrok nomor, dan validasi baris.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    await copyTextSafe(PRODUCTION_APPS_SCRIPT_REFERENCE);
                    onNotify('Ringkasan kode Apps Script berhasil disalin!');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 text-xs font-medium cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin Kode
                </button>
                <button
                  onClick={() => setShowScriptModal(false)}
                  className="px-3.5 py-1.5 rounded-full bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#1D1D1F]/[0.06] text-xs font-medium cursor-pointer"
                >
                  Tutup ✕
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto bg-[#1D1D1F] text-[#F5F5F7] font-mono text-[11px] leading-relaxed">
              <pre className="whitespace-pre-wrap">
                {PRODUCTION_APPS_SCRIPT_REFERENCE}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
