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
  Lock,
  LogOut,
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
  claimInitialAdminPasscode,
  loginAdminPasscode,
  logoutAdminSession,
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
  onNotify: (msg: string) => void;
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
      var count = Math.max(1, Math.min(500, Number(payload.count) || 1));
      var lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        var props = PropertiesService.getScriptProperties();
        var currentCounter = Number(props.getProperty('KWITANSI_COUNTER') || payload.fallbackCounter || 0);
        var startCounter = currentCounter + 1;
        var endCounter = currentCounter + count;
        props.setProperty('KWITANSI_COUNTER', String(endCounter));
        return jsonResponse({ ok: true, startCounter: startCounter, endCounter: endCounter });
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
  // Admin Auth state
  const [passcodeInput, setPasscodeInput] = useState('');
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  // Server Sheets Connection form (sent to server memory, never stored in browser storage)
  const [webAppUrlInput, setWebAppUrlInput] = useState('');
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

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcodeInput.trim().length < 6) {
      onNotify('Kode akses Admin minimal 6 karakter.');
      return;
    }

    setIsSubmittingAuth(true);
    try {
      const res = authStatus?.requiresBootstrap
        ? await claimInitialAdminPasscode(passcodeInput.trim())
        : await loginAdminPasscode(passcodeInput.trim());

      if (!res.ok) {
        onNotify(res.message || 'Autentikasi gagal');
        return;
      }

      setPasscodeInput('');
      const updatedStatus = await fetchServerAuthStatus();
      onAuthStatusChanged(updatedStatus);
      onNotify('Sesi Admin aktif. Anda dapat mengelola koneksi Google Sheets.');

      if (updatedStatus.hasServerSheetsConfig) {
        const ping = await pingSheetsBridge();
        setDiagnosis(ping);
        if (ping.ok) {
          await onSheetsConnected(ping.sheets || []);
        }
      }
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleLogout = async () => {
    await logoutAdminSession();
    const updatedStatus = await fetchServerAuthStatus();
    onAuthStatusChanged(updatedStatus);
    setDiagnosis(null);
    onSwitchToDemoMode();
    onNotify('Sesi Admin ditutup. Aplikasi kembali ke Mode Demo Lokal.');
  };

  const runLiveDiagnosisAndSave = async () => {
    if (!authStatus?.authenticated) {
      onNotify('Silakan login sebagai Admin terlebih dahulu.');
      return;
    }

    setIsTestingSheets(true);
    try {
      // Save to server memory if user typed a new URL or Secret Key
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
    if (authStatus?.authenticated) {
      await saveServerSheetsConfig({ disconnect: true });
      const nextAuth = await fetchServerAuthStatus();
      onAuthStatusChanged(nextAuth);
    }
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
    webAppUrlInput.trim().endsWith('/dev') ||
    webAppUrlInput.includes('/dev?');

  const isLibraryUrlActive =
    webAppUrlInput.toLowerCase().includes('/macros/library/') ||
    decodeURIComponent(webAppUrlInput).toLowerCase().includes('/macros/library/');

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
    <div className="space-y-5">
      {/* KARTU 1: AUTENTIKASI ADMIN & KONEKSI SERVER GOOGLE SHEETS */}
      <div className="bg-white rounded-xl border-2 border-blue-600/80 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Autentikasi Admin &amp; Koneksi Google Sheets 2 Arah (Server Proxy)
              </h2>
              <p className="text-xs text-slate-500">
                URL Apps Script &amp; Secret Key disimpan eksklusif di server
                (Environment Variables) dan tidak pernah diekspos ke browser.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowCloudflareModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5 text-amber-600" />
              Panduan Deploy Cloudflare
            </button>

            <button
              onClick={() => setShowScriptModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5 text-blue-600" />
              Lihat Kode Apps Script (Code.gs)
            </button>

            <span
              className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                isConnectedToSheets
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {isConnectedToSheets
                ? `Terhubung: ${activeSheetTab}`
                : 'Mode Demo Lokal'}
            </span>
          </div>
        </div>

        {/* PANEL LOGIN / CLAIM ADMIN PASSCODE */}
        {!authStatus?.authenticated ? (
          <form
            onSubmit={handleAuthSubmit}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div className="text-xs">
                <div className="font-bold text-slate-900">
                  {authStatus?.requiresBootstrap
                    ? 'Langkah Pertama: Buat Kode Akses Admin AR (Minimal 8 Karakter)'
                    : 'Login Admin AR Ops untuk Mengakses Google Sheets'}
                </div>
                <p className="text-slate-600 mt-0.5">
                  {authStatus?.requiresBootstrap
                    ? 'Variabel lingkungan AR_ADMIN_PASSCODE belum diatur di server. Tetapkan kode akses Admin untuk sesi server ini.'
                    : 'Masukkan kode akses Admin AR (AR_ADMIN_PASSCODE) untuk membuka akses baca/tulis ke Google Sheets perusahaan.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Masukkan Kode Akses Admin (min. 8 karakter)..."
                aria-label="Kode Akses Admin"
                className="flex-1 min-w-[240px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={isSubmittingAuth}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {isSubmittingAuth
                  ? 'Memverifikasi...'
                  : authStatus?.requiresBootstrap
                  ? 'Klaim & Aktifkan Sesi Admin'
                  : 'Masuk sebagai Admin'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-emerald-50/80 border border-emerald-200 text-xs">
              <div className="flex items-center gap-2 text-emerald-950 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Sesi Admin Terautentikasi •{' '}
                  {authStatus.hasServerSheetsConfig
                    ? `Endpoint Server Aktif (${authStatus.maskedUrl})`
                    : 'URL Apps Script belum dikonfigurasi di server'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {isConnectedToSheets && (
                  <button
                    type="button"
                    onClick={handleDisconnectToDemo}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] cursor-pointer"
                  >
                    <Unplug className="w-3 h-3" />
                    Putuskan Koneksi (Mode Demo)
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-[11px] cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  Keluar Sesi Admin
                </button>
              </div>
            </div>

            {/* Form Input URL & Secret Key ke Server Memory */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-6">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-bold text-slate-700">
                    URL Google Apps Script (<code className="text-blue-700">/exec</code>) atau URL Google Sheets (<code className="text-emerald-700">docs.google.com/spreadsheets/d/...</code>)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setWebAppUrlInput(
                        'https://docs.google.com/spreadsheets/d/12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw/edit'
                      )
                    }
                    className="text-[11px] font-bold text-blue-600 hover:text-blue-800 underline cursor-pointer"
                  >
                    Isi URL Sheets Database Collection
                  </button>
                </div>
                <input
                  type="text"
                  value={webAppUrlInput}
                  onChange={(e) => handleUrlInputChange(e.target.value)}
                  placeholder={
                    authStatus.maskedUrl ||
                    'https://script.google.com/macros/s/.../exec atau URL Google Sheets'
                  }
                  className={`w-full px-3 py-2 text-xs font-mono border rounded-lg focus:outline-none focus:ring-2 ${
                    isDevUrlActive || isLibraryUrlActive
                      ? 'border-rose-400 bg-rose-50/40 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:ring-blue-500/20 focus:border-blue-600'
                  }`}
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Secret Key (Properti Skrip <code>SECRET_KEY</code>)
                </label>
                <input
                  type="password"
                  value={secretKeyInput}
                  onChange={(e) => setSecretKeyInput(e.target.value)}
                  placeholder={
                    authStatus.hasServerSheetsConfig
                      ? '•••••••• (Sudah tersimpan di server)'
                      : 'Masukkan SECRET_KEY...'
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div className="md:col-span-3 flex gap-1.5">
                <button
                  onClick={runLiveDiagnosisAndSave}
                  disabled={isTestingSheets}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isTestingSheets ? 'animate-spin' : ''
                    }`}
                  />
                  {isTestingSheets
                    ? 'Memeriksa...'
                    : 'Tes Koneksi & Simpan di Server'}
                </button>
              </div>
            </div>

            {/* Peringatan instan jika pengguna menempelkan URL Library (/macros/library/d/...) */}
            {isLibraryUrlActive && (
              <div className="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-400 text-amber-950 text-xs space-y-1.5">
                <div className="font-extrabold flex items-center gap-1.5 text-amber-900">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    PERHATIAN: URL yang Anda masukkan adalah URL &quot;Library / Pustaka&quot; (<code>/macros/library/d/...</code>), BUKAN URL Aplikasi Web!
                  </span>
                </div>
                <p className="leading-relaxed">
                  URL Library tidak dapat menerima koneksi HTTP. Cara mendapatkan URL Web App yang benar di Google Apps Script:
                </p>
                <ol className="list-decimal list-inside space-y-0.5 font-medium">
                  <li>
                    Klik tombol biru <strong>Terapkan (Deploy)</strong> di kanan atas editor Apps Script &rarr; pilih <strong>Penerapan baru (New deployment)</strong>.
                  </li>
                  <li>
                    Klik ikon <strong>Roda Gigi (Pilih jenis / Select type)</strong> di sebelah kiri atas jendela popup &rarr; centang <strong>Aplikasi web (Web app)</strong> (jangan pilih Library/Pustaka).
                  </li>
                  <li>
                    Setel <em>Jalankan sebagai</em>: <strong>Saya (Me)</strong> dan <em>Siapa yang memiliki akses</em>: <strong>Siapa saja (Anyone)</strong> &rarr; klik <strong>Terapkan</strong>.
                  </li>
                  <li>
                    Salin <strong>URL aplikasi web</strong> yang berformat <code>https://script.google.com/macros/s/AKfycb.../exec</code> (atau tempel langsung URL Google Sheets Anda: <code>https://docs.google.com/spreadsheets/d/12JsNdab744EOf2sXbrrpf7xt4Q8Tb9T4QBfd8sJXOGw/edit</code>).
                  </li>
                </ol>
              </div>
            )}
          </div>
        )}

        {/* PANEL HASIL DIAGNOSIS SERVER */}
        {diagnosis && (
          <div
            className={`p-4 rounded-xl border-2 space-y-2 ${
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
                    ? 'KONEKSI GOOGLE SHEETS BERHASIL'
                    : 'DIAGNOSIS KONEKSI SERVER:'}
                </div>
                <p className="text-xs font-semibold leading-relaxed">
                  {diagnosis.message}
                </p>
                {!diagnosis.ok &&
                  diagnosis.message.includes('unable to open the file at present') && (
                    <div className="mt-2 p-2.5 rounded-lg bg-white/90 border border-rose-300 text-slate-800 text-[11px] space-y-1">
                      <div className="font-bold text-rose-800">
                        Mengapa muncul &quot;Sorry, unable to open the file at present&quot;?
                      </div>
                      <p>
                        Pesan ini muncul karena URL deployment lama (<code>...0siGMsWQ/exec</code>) yang tersimpan di variabel <code>SHEETS_WEBAPP_URL</code> Cloudflare Worker sudah <strong>diarsipkan (Archived)</strong> di Google Apps Script.
                      </p>
                      <p>
                        <strong>Solusi:</strong> Buat deployment baru dengan jenis <strong>Aplikasi web (Web app)</strong> yang berakhiran <code>/exec</code> (bukan <code>/macros/library/</code>), lalu tempel di kotak URL di atas atau perbarui variabel <code>SHEETS_WEBAPP_URL</code> di Cloudflare Worker Settings &rarr; Variables and Secrets.
                      </p>
                    </div>
                  )}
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
              aria-label="Cari Master Pelanggan"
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
                            className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                          >
                            Hapus
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(c.id)}
                          className="p-1.5 rounded hover:bg-rose-50 text-rose-600 cursor-pointer"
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {customers.some((c) => c.id === editingCustomer.id)
                  ? 'Edit Master Pelanggan'
                  : 'Tambah Master Pelanggan Baru'}
              </h3>
              <button
                onClick={() => setEditingCustomer(null)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Tutup ✕
              </button>
            </div>

            <form onSubmit={handleSaveCustomerForm} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nama Perusahaan / Pelanggan (PT / CV / Toko)
                </label>
                <input
                  type="text"
                  required
                  value={formNama}
                  onChange={(e) => setFormNama(e.target.value)}
                  placeholder="PT. SURYA BUANA SENTOSA"
                  className="w-full px-3 py-2 text-xs font-bold uppercase border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Kolektor Default
                  </label>
                  <select
                    value={formKolektor}
                    onChange={(e) => setFormKolektor(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    {DEFAULT_COLLECTORS.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Metode Tukar Faktur
                  </label>
                  <select
                    value={formMetodeTF}
                    onChange={(e) =>
                      setFormMetodeTF(e.target.value as MetodeTF)
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="TF Kolektor">TF Kolektor (Fisik)</option>
                    <option value="TF Online">
                      TF Online (Email / Portal)
                    </option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Hari Tukar Faktur (Pisah Koma)
                  </label>
                  <input
                    type="text"
                    value={formHariTF}
                    onChange={(e) => setFormHariTF(e.target.value)}
                    placeholder="Selasa, Kamis"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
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
                    placeholder="09:00 - 14:30"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    TOP (Hari)
                  </label>
                  <input
                    type="number"
                    value={formTopHari}
                    onChange={(e) => setFormTopHari(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Label Syarat
                  </label>
                  <input
                    type="text"
                    value={formDefaultSyarat}
                    onChange={(e) => setFormDefaultSyarat(e.target.value)}
                    placeholder="Net 30"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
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
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="Gabung">Gabung (1 Kwitansi)</option>
                    <option value="Pisah">Pisah per Faktur</option>
                    <option value="Tidak Wajib">Tanpa Kwitansi</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Email / Portal TF Online (Opsional)
                </label>
                <input
                  type="text"
                  value={formKontak}
                  onChange={(e) => setFormKontak(e.target.value)}
                  placeholder="ap-portal@perusahaan.co.id"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCustomer(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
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
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  Panduan Deploy ke Cloudflare Workers (aslam-ar-dagsap)
                </h3>
                <p className="text-[11px] text-slate-300">
                  Proyek ini sudah dikonfigurasi untuk{' '}
                  <strong>Cloudflare Workers with Static Assets</strong> (
                  <code>worker.ts</code> &amp; <code>wrangler.toml</code>).
                </p>
              </div>
              <button
                onClick={() => setShowCloudflareModal(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
              >
                Tutup ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-700 leading-relaxed">
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-950">
                <strong>Arsitektur Cloudflare Worker + Static Assets:</strong>{' '}
                Seluruh rute backend (<code>/api/auth/*</code>,{' '}
                <code>/api/sheets-config</code>, dan{' '}
                <code>/api/sheets-proxy</code>) dijalankan langsung oleh{' '}
                <code>worker.ts</code>, sedangkan frontend Vite (
                <code>./dist</code>) dilayani oleh Cloudflare Static Assets.
              </div>

              <ol className="list-decimal list-inside space-y-3 font-medium text-slate-800">
                <li>
                  <strong>Pengaturan Build di Cloudflare Workers:</strong>{' '}
                  Buka{' '}
                  <code className="bg-slate-100 px-1.5 py-0.5 rounded">
                    Workers &amp; Pages &rarr; aslam-ar-dagsap &rarr; Settings
                    &rarr; Build
                  </code>
                  :
                  <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-slate-600 font-normal">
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
                  <ul className="list-disc list-inside ml-4 mt-1 space-y-1 text-slate-600 font-normal">
                    <li>
                      <code>SHEETS_SPREADSHEET_ID</code>: ID Google Sheets
                      &ldquo;Database Collection&rdquo; Anda (agar tab bulanan
                      &amp; data faktur langsung terbaca).
                    </li>
                    <li>
                      <code>AR_ADMIN_PASSCODE</code>: Kode akses login Admin AR
                      (minimal 6 karakter).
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
                  </ul>
                </li>
              </ol>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KODE APPS SCRIPT (CODE.GS) */}
      {showScriptModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  Kode Produksi Google Apps Script (File:{' '}
                  <code>/apps-script/Code.gs</code>)
                </h3>
                <p className="text-[11px] text-slate-300">
                  Menggunakan <code>PropertiesService</code> (tanpa hardcode
                  kunci), <code>LockService</code> anti-bentrok nomor, dan
                  validasi baris <code>assertRowMatchesInvoice</code>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    await copyTextSafe(PRODUCTION_APPS_SCRIPT_REFERENCE);
                    onNotify('Ringkasan kode Apps Script berhasil disalin!');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin Kode
                </button>
                <button
                  onClick={() => setShowScriptModal(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
                >
                  Tutup ✕
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto bg-slate-950 text-slate-100 font-mono text-[11px] leading-relaxed">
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
