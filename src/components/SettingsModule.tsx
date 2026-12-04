import React, { useState } from 'react';
import {
  Settings,
  Cloud,
  HardDrive,
  RotateCcw,
  Download,
  Upload,
  CheckCircle2,
  ShieldCheck,
  LogIn,
  LogOut,
  Copy,
  Image as ImageIcon,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { AppSettings, CustomerMaster, InvoiceRecord } from '../types';
import {
  CustomFirebaseConfig,
  getActiveFirebaseConfig,
  loginWithEmail,
  loginWithGoogle,
  logoutFirebase,
  saveCustomFirebaseConfig,
  testConnection,
} from '../firebaseService';

interface SettingsModuleProps {
  settings: AppSettings;
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  storageMode: 'local' | 'firebase';
  currentUser: User | null;
  onUpdateSettings: (next: AppSettings) => void;
  onSwitchStorageMode: (mode: 'local' | 'firebase') => void;
  onResetDemoData: () => void;
  onRestoreBackup: (data: {
    settings: AppSettings;
    customers: CustomerMaster[];
    invoices: InvoiceRecord[];
  }) => void;
  onSyncAllToCloud: () => Promise<void>;
}

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  settings,
  invoices,
  customers,
  storageMode,
  currentUser,
  onUpdateSettings,
  onSwitchStorageMode,
  onResetDemoData,
  onRestoreBackup,
  onSyncAllToCloud,
}) => {
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [kolektorInput, setKolektorInput] = useState<string>(
    settings.daftarKolektor.join(', ')
  );
  const [firebaseJsonText, setFirebaseJsonText] = useState<string>(() =>
    JSON.stringify(getActiveFirebaseConfig(), null, 2)
  );
  const [connStatus, setConnStatus] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmResetModal, setConfirmResetModal] = useState<boolean>(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const handleSaveCompanySettings = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedCols = kolektorInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateSettings({
      ...settings,
      daftarKolektor: parsedCols.length > 0 ? parsedCols : settings.daftarKolektor,
    });
    showToast('Pengaturan Perusahaan, Penomoran & Kalibrasi LX-300+II berhasil disimpan.');
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateSettings({ ...settings, logoBase64: reader.result });
        showToast('Logo PNG perusahaan berhasil disimpan ke penyimpanan lokal.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveFirebaseConfig = () => {
    try {
      const parsed = JSON.parse(firebaseJsonText) as CustomFirebaseConfig;
      if (!parsed.apiKey || !parsed.projectId) {
        showToast('JSON konfigurasi harus memiliki apiKey dan projectId.');
        return;
      }
      saveCustomFirebaseConfig(parsed);
      showToast('Konfigurasi Firebase berhasil diperbarui.');
    } catch {
      showToast('Format JSON Firebase tidak valid.');
    }
  };

  const handleTestFirestore = async () => {
    setConnStatus('Sedang menguji koneksi ke server Firestore...');
    const res = await testConnection();
    setConnStatus(res.message);
  };

  const handleExportJsonBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'AR Ops & Collector Hub — PT. Dagsap Endura Eatore',
      settings,
      customers,
      invoices,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Backup_AR_Dagsap_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('File cadangan JSON lengkap berhasil diunduh.');
  };

  const handleImportJsonBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed.customers && parsed.invoices && parsed.settings) {
          onRestoreBackup({
            settings: parsed.settings,
            customers: parsed.customers,
            invoices: parsed.invoices,
          });
          showToast(
            `Restore berhasil: ${parsed.invoices.length} Faktur & ${parsed.customers.length} Pelanggan dipulihkan.`
          );
        } else {
          showToast('File JSON tidak berisi struktur backup yang lengkap.');
        }
      } catch {
        showToast('Gagal membaca file JSON backup.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const singleUidRuleSnippet = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == "${
        currentUser?.uid || 'UID_ANDA_DI_SINI'
      }";
    }
  }
}`;

  return (
    <div className="space-y-6">
      {/* Header & Mode Switch */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-5 h-5 text-slate-800" />
            Pengaturan Perusahaan, Kalibrasi LX-300+II, Firebase & Backup
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Mode Penyimpanan Saat Ini:{' '}
            <strong className="text-slate-900">
              {storageMode === 'local'
                ? 'Mode Demo Lokal (localStorage 100% Offline-First)'
                : 'Mode Cloud Firebase (Spark Plan Hemat Kuota)'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              onClick={() => onSwitchStorageMode('local')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                storageMode === 'local'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              Mode Demo Lokal
            </button>
            <button
              onClick={() => onSwitchStorageMode('firebase')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                storageMode === 'firebase'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              Mode Cloud Firebase
            </button>
          </div>

          <button
            onClick={() => setConfirmResetModal(true)}
            className="px-3.5 py-2 text-xs font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Data Demo
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {toastMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* KOLOM KIRI: Pengaturan Perusahaan, Penomoran & Printer (6 Kolom) */}
        <form
          onSubmit={handleSaveCompanySettings}
          className="xl:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2.5">
            1. Profil PT. Dagsap Endura Eatore & Default Dokumen
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nama Perusahaan</label>
              <input
                type="text"
                value={settings.namaPerusahaan}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, namaPerusahaan: e.target.value })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Baris &quot;Telah Terima Dari&quot;
              </label>
              <input
                type="text"
                value={settings.telahTerimaDari}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, telahTerimaDari: e.target.value })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Email Footer Tanda Terima
              </label>
              <input
                type="email"
                value={settings.emailFooterTT}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, emailFooterTT: e.target.value })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Kota & Penandatangan Kwitansi
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={settings.kotaKwitansi}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, kotaKwitansi: e.target.value })
                  }
                  placeholder="Depok"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={settings.penandatanganKwitansi}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, penandatanganKwitansi: e.target.value })
                  }
                  placeholder="Accounting / AR"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Prefix & Counter Nomor Kwitansi Berikutnya
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={settings.prefixKwitansi}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, prefixKwitansi: e.target.value })
                  }
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                />
                <input
                  type="number"
                  min={1}
                  value={settings.counterKwitansi}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      counterKwitansi: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Counter Nomor Tanda Terima (TT/DEE)
              </label>
              <input
                type="number"
                min={1}
                value={settings.counterTT}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    counterTT: Number(e.target.value) || 1,
                  })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Daftar 7 Kolektor Lapangan (Dipisah Koma)
              </label>
              <input
                type="text"
                value={kolektorInput}
                onChange={(e) => setKolektorInput(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {/* Upload Logo PNG Lokal */}
          <div className="pt-2 border-t border-slate-200 text-xs space-y-2">
            <div className="font-semibold text-slate-700 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5" />
              Logo Perusahaan (Disimpan Lokal Base64 — Tanpa Firebase Storage)
            </div>
            <div className="flex items-center gap-3">
              <label className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md font-semibold text-slate-800 cursor-pointer">
                Pilih File Logo PNG/JPG
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
              </label>
              {settings.logoBase64 && (
                <div className="flex items-center gap-2">
                  <img
                    src={settings.logoBase64}
                    alt="Preview Logo"
                    className="h-8 object-contain border border-slate-200 p-0.5 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, logoBase64: undefined })}
                    className="text-rose-600 hover:underline"
                  >
                    Hapus Logo
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              Simpan Pengaturan Perusahaan
            </button>
          </div>
        </form>

        {/* KOLOM KANAN: Single-User Firebase Auth, Config & Backup JSON (6 Kolom) */}
        <div className="xl:col-span-6 space-y-5">
          {/* Backup & Restore JSON */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">
              2. Cadangan Offline (Backup & Restore JSON)
            </h2>
            <p className="text-xs text-slate-500">
              Unduh seluruh data Faktur, 3.000+ Master Pelanggan, dan Pengaturan ke 1 file JSON lokal sebagai cadangan tambahan.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleExportJsonBackup}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Backup Semua Data ke JSON
              </button>

              <label className="px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                Restore dari File JSON
                <input
                  type="file"
                  accept="application/json"
                  onChange={handleImportJsonBackup}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Konfigurasi Firebase & Single-User Auth */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                3. Koneksi Firebase Single-User (Spark Plan Gratis)
              </h2>
              <button
                type="button"
                onClick={handleTestFirestore}
                className="px-3 py-1 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded"
              >
                Tes Koneksi Firestore
              </button>
            </div>

            {connStatus && (
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-800">
                Status: {connStatus}
              </div>
            )}

            {/* Status Login User */}
            {currentUser ? (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold text-emerald-950">
                      Login Aktif: {currentUser.email || currentUser.displayName}
                    </div>
                    <div className="font-mono text-[11px] text-emerald-800 mt-0.5">
                      UID Pemilik: {currentUser.uid}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => logoutFirebase()}
                    className="px-3 py-1.5 bg-white text-rose-700 border border-rose-200 rounded font-semibold flex items-center gap-1"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Keluar
                  </button>
                </div>

                <div className="pt-2 border-t border-emerald-200 flex items-center justify-between">
                  <span className="text-emerald-800">
                    Sinkronkan seluruh Faktur & Chunk Master Pelanggan ke Firestore:
                  </span>
                  <button
                    type="button"
                    onClick={onSyncAllToCloud}
                    className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-bold rounded"
                  >
                    Upload & Sync ke Firestore
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-3">
                <div className="font-semibold text-slate-800">
                  Login Pemilik Tunggal (Untuk Mengaktifkan Sinkronisasi Cloud Firestore):
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setAuthError(null);
                      try {
                        await loginWithGoogle();
                        showToast('Berhasil login dengan Google.');
                      } catch (err) {
                        setAuthError(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="px-3.5 py-2 bg-slate-900 text-white font-semibold rounded-md hover:bg-slate-800 flex items-center gap-1.5"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Login dengan Google
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200">
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="Email pemilik..."
                    className="px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                  />
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Password..."
                    className="px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      setAuthError(null);
                      try {
                        await loginWithEmail(emailInput, passwordInput);
                        showToast('Berhasil login dengan Email.');
                      } catch (err) {
                        setAuthError(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-900 font-semibold rounded"
                  >
                    Login Email
                  </button>
                </div>

                {authError && (
                  <div className="text-[11px] text-rose-600 font-medium">{authError}</div>
                )}
              </div>
            )}

            {/* Form firebaseConfig JSON */}
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">
                  Konfigurasi Project Firebase JSON (Opsional Custom Project)
                </label>
                <button
                  type="button"
                  onClick={handleSaveFirebaseConfig}
                  className="text-xs font-bold text-slate-900 hover:underline"
                >
                  Simpan JSON Config
                </button>
              </div>
              <textarea
                rows={5}
                value={firebaseJsonText}
                onChange={(e) => setFirebaseJsonText(e.target.value)}
                className="w-full p-2.5 font-mono text-[11px] bg-slate-50 border border-slate-300 rounded-lg"
              />
            </div>

            {/* Panduan Copy-Paste Security Rules 1-UID */}
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">
                  Template Firestore Security Rules (1-UID Pemilik Tunggal):
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(singleUidRuleSnippet);
                    showToast('Firestore Security Rules 1-UID disalin ke clipboard.');
                  }}
                  className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-semibold"
                >
                  <Copy className="w-3.5 h-3.5" /> Salin Rules
                </button>
              </div>
              <pre className="p-3 bg-slate-900 text-slate-100 font-mono text-[11px] rounded-lg overflow-x-auto">
                {singleUidRuleSnippet}
              </pre>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Konfirmasi Reset Data Demo */}
      {confirmResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              Kembalikan ke Data Demo Awal PT. Dagsap Endura Eatore?
            </h3>
            <p className="text-xs text-slate-600">
              Tindakan ini akan memuat ulang 7 Kolektor, 10 Master Pelanggan, dan 20 Data Faktur Demo awal (termasuk faktur #12600060477) ke penyimpanan lokal.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmResetModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
              >
                Batal
              </button>
              <button
                onClick={() => {
                  onResetDemoData();
                  setConfirmResetModal(false);
                  showToast('Data Demo Awal berhasil dimuat ulang!');
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >
                Ya, Reset Data Demo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
