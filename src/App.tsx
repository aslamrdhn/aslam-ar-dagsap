import React, { useState, useEffect, useCallback } from 'react';
import {
  FileSpreadsheet,
  Printer,
  Settings,
  CheckCircle2,
  AlertCircle,
  Info,
  Link2,
  AlertTriangle,
} from 'lucide-react';
import {
  InvoiceRecord,
  CustomerMaster,
  AppSettings,
  ActiveTopTab,
} from './types';
import {
  DEMO_CUSTOMERS,
  generateDemoInvoices,
  DEFAULT_SETTINGS,
} from './demoData';
import {
  getSheetsConfig,
  fetchSheetTabList,
  fetchSheetInvoices,
  fetchSheetMasterCustomers,
  writeBackToSheets,
  appendRowsToSheets,
  SheetWriteBackUpdate,
} from './services/sheetsBridge';
import { DataFakturModule } from './components/DataFakturModule';
import { GeneratorModule } from './components/GeneratorModule';
import { MasterSettingsModule } from './components/MasterSettingsModule';

const LS_INVOICES_KEY = 'ar_ops_dee_invoices_v3';
const LS_CUSTOMERS_KEY = 'ar_ops_dee_customers_v3';
const LS_SETTINGS_KEY = 'ar_ops_dee_settings_v3';
const LS_SHEET_TABS_KEY = 'ar_ops_dee_sheet_tabs_v3';
const LS_ACTIVE_SHEET_TAB_KEY = 'ar_ops_dee_active_tab_v3';

interface ToastState {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTopTab>('faktur');

  // LocalStorage-backed state (instant, non-blocking)
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(() => {
    try {
      const raw = localStorage.getItem(LS_INVOICES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // fallback
    }
    return generateDemoInvoices();
  });

  const [customers, setCustomers] = useState<CustomerMaster[]>(() => {
    try {
      const raw = localStorage.getItem(LS_CUSTOMERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // fallback
    }
    return DEMO_CUSTOMERS;
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(LS_SETTINGS_KEY);
      if (raw) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      }
    } catch {
      // fallback
    }
    return DEFAULT_SETTINGS;
  });

  // Google Sheets Tabs state
  const [sheetTabs, setSheetTabs] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(LS_SHEET_TABS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return ['DES 2026', 'NOV 2026', 'OKT 2026'];
  });

  const [activeSheetTab, setActiveSheetTab] = useState<string>(() => {
    return localStorage.getItem(LS_ACTIVE_SHEET_TAB_KEY) || 'DES 2026';
  });

  const [isLoadingSheets, setIsLoadingSheets] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => {
    const cfg = getSheetsConfig();
    return !cfg.webAppUrl;
  });

  // Selected invoices for Print & Actions
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>(() =>
    invoices.slice(0, 2).map((i) => i.id)
  );

  // Toast notifications
  const [toasts, setToasts] = useState<ToastState[]>([]);

  const showToast = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'success') => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  // Persist to localStorage automatically
  useEffect(() => {
    try {
      localStorage.setItem(LS_INVOICES_KEY, JSON.stringify(invoices));
    } catch (e) {
      console.error('Gagal menyimpan faktur ke localStorage:', e);
    }
  }, [invoices]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_CUSTOMERS_KEY, JSON.stringify(customers));
    } catch (e) {
      console.error('Gagal menyimpan master pelanggan ke localStorage:', e);
    }
  }, [customers]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
      console.error('Gagal menyimpan pengaturan ke localStorage:', e);
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SHEET_TABS_KEY, JSON.stringify(sheetTabs));
    } catch {
      // ignore
    }
  }, [sheetTabs]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_ACTIVE_SHEET_TAB_KEY, activeSheetTab);
    } catch {
      // ignore
    }
  }, [activeSheetTab]);

  // Pull tab data from Google Sheets
  const loadTabFromGoogleSheets = useCallback(
    async (targetTab?: string, silentOnDemoFallback = false) => {
      const cfg = getSheetsConfig();
      if (!cfg.webAppUrl.trim()) {
        setIsDemoMode(true);
        return;
      }

      setIsLoadingSheets(true);
      try {
        let currentTab = targetTab || activeSheetTab;
        if (!targetTab) {
          const tabs = await fetchSheetTabList();
          if (tabs.length > 0) {
            setSheetTabs(tabs);
            currentTab = tabs[0];
            setActiveSheetTab(currentTab);
          }
        }

        const fetchedInvoices = await fetchSheetInvoices(currentTab);
        if (fetchedInvoices.length > 0) {
          setInvoices(fetchedInvoices);
        }
        setIsDemoMode(false);

        const fetchedMaster = await fetchSheetMasterCustomers().catch(() => []);
        if (fetchedMaster && fetchedMaster.length > 0) {
          setCustomers(fetchedMaster);
        }

        if (!silentOnDemoFallback) {
          showToast(
            `Berhasil menarik ${fetchedInvoices.length} faktur dari tab "${currentTab}"`,
            'success'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setIsDemoMode(true);
        if (!silentOnDemoFallback) {
          showToast(
            `Mode Demo Aktif (${msg.slice(0, 110)})`,
            'info'
          );
        }
      } finally {
        setIsLoadingSheets(false);
      }
    },
    [activeSheetTab, showToast]
  );

  // Attempt initial sync on mount (silent fallback to Demo Mode if Apps Script isn't authorized yet)
  useEffect(() => {
    const cfg = getSheetsConfig();
    if (cfg.webAppUrl) {
      loadTabFromGoogleSheets(undefined, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectSheetTab = async (tabName: string) => {
    setActiveSheetTab(tabName);
    const cfg = getSheetsConfig();
    if (cfg.webAppUrl && !isDemoMode) {
      await loadTabFromGoogleSheets(tabName, false);
    } else {
      showToast(`Tab aktif diubah ke "${tabName}" (Mode Demo Lokal)`, 'info');
    }
  };

  // Add / Paste invoices + appendRows to Google Sheets if connected
  const handleAddInvoices = async (newItems: InvoiceRecord[]) => {
    setInvoices((prev) => [...newItems, ...prev]);

    const cfg = getSheetsConfig();
    if (cfg.webAppUrl && !isDemoMode) {
      const res = await appendRowsToSheets(activeSheetTab, newItems);
      if (res.ok) {
        showToast(res.message, 'success');
      } else {
        showToast(
          `Tersimpan lokal, gagal append ke Sheets: ${res.message}`,
          'error'
        );
      }
    }
  };

  // Update invoices + writeBack to Google Sheets
  const handleUpdateInvoicesAndWriteBack = async (
    updatedList: InvoiceRecord[],
    sheetUpdates: SheetWriteBackUpdate[]
  ) => {
    setInvoices(updatedList);

    const cfg = getSheetsConfig();
    if (cfg.webAppUrl && !isDemoMode && sheetUpdates.length > 0) {
      const res = await writeBackToSheets(activeSheetTab, sheetUpdates);
      if (res.ok) {
        showToast(res.message, 'success');
      } else {
        showToast(
          `Diperbarui di lokal, gagal writeBack Sheets: ${res.message}`,
          'error'
        );
      }
    }
  };

  // Commit Print Numbers from Menu 2 + writeBack to Google Sheets
  const handleCommitPrintNumbersAndWriteBack = async (
    updatedInvoices: InvoiceRecord[],
    nextSettings: AppSettings,
    sheetUpdates: SheetWriteBackUpdate[]
  ) => {
    setInvoices(updatedInvoices);
    setSettings(nextSettings);

    const cfg = getSheetsConfig();
    if (cfg.webAppUrl && !isDemoMode && sheetUpdates.length > 0) {
      const res = await writeBackToSheets(activeSheetTab, sheetUpdates);
      if (res.ok) {
        showToast(
          `Nomor Kwitansi & Nominal berhasil disimpan ke Google Sheets (${sheetUpdates.length} baris)`,
          'success'
        );
      } else {
        showToast(
          `Nomor Kwitansi dikunci lokal (Gagal simpan ke Sheets: ${res.message})`,
          'info'
        );
      }
    } else {
      showToast(
        `Nomor Kwitansi berhasil dikunci (${sheetUpdates.length} faktur)`,
        'success'
      );
    }
  };

  // Inline nominal update from Menu 2 Left Panel
  const handleUpdateNominalInline = async (
    invoiceId: string,
    newNominal: number
  ) => {
    const target = invoices.find((i) => i.id === invoiceId);
    if (!target) return;

    const updated = invoices.map((inv) =>
      inv.id === invoiceId ? { ...inv, nominal: newNominal } : inv
    );
    await handleUpdateInvoicesAndWriteBack(updated, [
      {
        rowIndex: target.rowIndex,
        noFaktur: target.noFaktur,
        nominal: newNominal,
      },
    ]);
    showToast(`Nominal faktur ${target.noFaktur} diperbarui`, 'success');
  };

  const handleResetDemo = () => {
    const demoInvs = generateDemoInvoices();
    setInvoices(demoInvs);
    setCustomers(DEMO_CUSTOMERS);
    setSettings(DEFAULT_SETTINGS);
    setSelectedInvoiceIds(demoInvs.slice(0, 2).map((i) => i.id));
    localStorage.setItem(LS_INVOICES_KEY, JSON.stringify(demoInvs));
    localStorage.setItem(LS_CUSTOMERS_KEY, JSON.stringify(DEMO_CUSTOMERS));
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(DEFAULT_SETTINGS));
    showToast(
      'Data Demo berhasil di-reset ke 20 Faktur & 10 Pelanggan awal',
      'info'
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 text-slate-900">
      {/* BANNER KUNING TIPIS SAAT MODE DEMO LOKAL */}
      {isDemoMode && (
        <div className="bg-amber-100 border-b border-amber-300 px-4 py-1.5 text-xs text-amber-950 flex items-center justify-between no-print">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              <strong>Mode Demo</strong> — Sambungkan Google Sheets di menu{' '}
              <button
                onClick={() => setActiveTab('pengaturan')}
                className="underline font-bold hover:text-blue-700 cursor-pointer"
              >
                Pengaturan &amp; Koneksi Sheets
              </button>
            </span>
          </div>
          <button
            onClick={() => setActiveTab('pengaturan')}
            className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-200/80 hover:bg-amber-300 text-amber-950 cursor-pointer"
          >
            Konfigurasi Sheets →
          </button>
        </div>
      )}

      {/* TOP HEADER DENGAN 3 MENU UTAMA */}
      <header className="bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-30 no-print">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Brand Identity */}
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-extrabold text-sm tracking-tighter shadow-xs">
              DEE
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm tracking-tight text-white">
                  AR Ops &amp; Collector Hub
                </span>
                <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] font-mono font-semibold uppercase bg-slate-800 text-blue-400 rounded border border-slate-700">
                  PT. DAGSAP ENDURA EATORE
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden md:block">
                Kontrol Faktur Google Sheets • Generator Epson LX-300+II • Gabung PDF
              </p>
            </div>
          </div>

          {/* 3-TAB NAVIGATION */}
          <nav className="flex items-center gap-1 bg-slate-800/90 p-1 rounded-xl border border-slate-700/80">
            <button
              onClick={() => setActiveTab('faktur')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'faktur'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>1. Data Faktur</span>
              <span
                className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                  activeTab === 'faktur'
                    ? 'bg-blue-700 text-blue-100'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                {invoices.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('cetak')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'cetak'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>2. Cetak Kwitansi &amp; TT</span>
              {selectedInvoiceIds.length > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                    activeTab === 'cetak'
                      ? 'bg-blue-700 text-white'
                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  }`}
                >
                  {selectedInvoiceIds.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('pengaturan')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'pengaturan'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>3. Pengaturan &amp; Koneksi Sheets</span>
            </button>
          </nav>

          {/* Status Indicator */}
          <div className="hidden lg:flex items-center gap-2">
            <button
              onClick={() => setActiveTab('pengaturan')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                !isDemoMode
                  ? 'bg-emerald-950/60 border-emerald-700/70 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-amber-300'
              }`}
              title="Status Koneksi Google Sheets"
            >
              <Link2 className="w-3 h-3" />
              <span>
                {!isDemoMode
                  ? `Sheets: ${activeSheetTab}`
                  : 'Mode Demo Lokal'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-4">
        {activeTab === 'faktur' && (
          <DataFakturModule
            invoices={invoices}
            customers={customers}
            settings={settings}
            sheetTabs={sheetTabs}
            activeSheetTab={activeSheetTab}
            isLoadingSheet={isLoadingSheets}
            onSelectSheetTab={handleSelectSheetTab}
            onRefreshSheet={() =>
              loadTabFromGoogleSheets(activeSheetTab, false)
            }
            onAddInvoices={handleAddInvoices}
            onUpdateInvoicesAndWriteBack={handleUpdateInvoicesAndWriteBack}
            onSendToPrint={(ids) => {
              setSelectedInvoiceIds(ids);
              setActiveTab('cetak');
            }}
            onSelectInvoice={(inv) => {
              setSelectedInvoiceIds([inv.id]);
            }}
            onNotify={(msg) => showToast(msg, 'success')}
          />
        )}

        {activeTab === 'cetak' && (
          <GeneratorModule
            invoices={invoices}
            customers={customers}
            selectedInvoiceIds={selectedInvoiceIds}
            onSelectBatch={setSelectedInvoiceIds}
            settings={settings}
            onUpdateSettings={setSettings}
            onCommitPrintNumbersAndWriteBack={
              handleCommitPrintNumbersAndWriteBack
            }
            onUpdateNominalInline={handleUpdateNominalInline}
            onNotify={(msg) => showToast(msg, 'success')}
          />
        )}

        {activeTab === 'pengaturan' && (
          <MasterSettingsModule
            customers={customers}
            onSaveCustomers={setCustomers}
            settings={settings}
            onUpdateSettings={setSettings}
            invoices={invoices}
            activeSheetTab={activeSheetTab}
            isConnectedToSheets={!isDemoMode}
            onSwitchToDemoMode={() => {
              setIsDemoMode(true);
              showToast('Mode Demo Lokal diaktifkan', 'info');
            }}
            onRestoreBackup={(data) => {
              setInvoices(data.invoices);
              setCustomers(data.customers);
              setSettings(data.settings);
              showToast('Data backup JSON berhasil dipulihkan!', 'success');
            }}
            onManualImportFromTab={(payload) => {
              if (payload.sheets && payload.sheets.length > 0) {
                setSheetTabs(payload.sheets);
                setActiveSheetTab(payload.sheets[0]);
              }
              if (payload.invoices && payload.invoices.length > 0) {
                setInvoices(payload.invoices);
                setIsDemoMode(false);
                setActiveTab('faktur');
              }
            }}
            onResetDemo={handleResetDemo}
            onSheetsConnected={async (tabs) => {
              if (tabs.length > 0) {
                setSheetTabs(tabs);
                setActiveSheetTab(tabs[0]);
                await loadTabFromGoogleSheets(tabs[0], false);
              } else {
                await loadTabFromGoogleSheets(activeSheetTab, false);
              }
            }}
            onNotify={(msg) => showToast(msg, 'success')}
          />
        )}
      </main>

      {/* TOAST NOTIFICATIONS */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-xs font-semibold transition-all ${
              t.type === 'error'
                ? 'bg-rose-950 text-white border-rose-800'
                : t.type === 'info'
                ? 'bg-slate-900 text-white border-slate-700'
                : 'bg-emerald-950 text-white border-emerald-800'
            }`}
          >
            {t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : t.type === 'info' ? (
              <Info className="w-4 h-4 text-blue-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
