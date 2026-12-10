import React, { useState, useEffect, useCallback } from 'react';
import {
  FileSpreadsheet,
  Printer,
  Settings,
  CheckCircle2,
  AlertCircle,
  Info,
  Link2,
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
  ServerAuthStatus,
  fetchServerAuthStatus,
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

function isValidInvoiceArray(val: unknown): val is InvoiceRecord[] {
  return (
    Array.isArray(val) &&
    val.every(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof (item as InvoiceRecord).id === 'string' &&
        typeof (item as InvoiceRecord).noFaktur === 'string' &&
        typeof (item as InvoiceRecord).namaPelanggan === 'string'
    )
  );
}

function isValidCustomerArray(val: unknown): val is CustomerMaster[] {
  return (
    Array.isArray(val) &&
    val.every(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof (item as CustomerMaster).id === 'string' &&
        typeof (item as CustomerMaster).namaPelanggan === 'string' &&
        Array.isArray((item as CustomerMaster).hariTF)
    )
  );
}

class WorkspaceErrorBoundary extends React.Component<
  { onResetLocalData: () => void; children: React.ReactNode },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: {
    onResetLocalData: () => void;
    children: React.ReactNode;
  }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi kesalahan render data lokal.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 max-w-lg mx-auto mt-10 bg-white rounded-2xl border-2 border-rose-300 shadow-lg space-y-4 text-center">
          <div className="text-sm font-bold text-rose-900">
            Data Lokal Tidak Valid / Korup
          </div>
          <p className="text-xs text-slate-600">{this.state.errorMessage}</p>
          <button
            onClick={() => {
              this.props.onResetLocalData();
              this.setState({ hasError: false, errorMessage: '' });
            }}
            className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 cursor-pointer"
          >
            Pulihkan Data Default Aplikasi
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTopTab>('faktur');

  // Validated LocalStorage-backed state
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(() => {
    try {
      const raw = localStorage.getItem(LS_INVOICES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidInvoiceArray(parsed) && parsed.length > 0) return parsed;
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
        if (isValidCustomerArray(parsed) && parsed.length > 0) return parsed;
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
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          // Auto-migrate legacy KW/DEE settings to Excel KW0880 format
          const migratedPrefix =
            parsed.prefixKwitansi === 'KW/DEE'
              ? DEFAULT_SETTINGS.prefixKwitansi
              : parsed.prefixKwitansi || DEFAULT_SETTINGS.prefixKwitansi;
          const migratedCounter =
            typeof parsed.counterKwitansi === 'number' &&
            parsed.counterKwitansi > 50
              ? parsed.counterKwitansi
              : DEFAULT_SETTINGS.counterKwitansi;
          const migratedKota =
            parsed.kotaKwitansi === 'Depok'
              ? DEFAULT_SETTINGS.kotaKwitansi
              : parsed.kotaKwitansi || DEFAULT_SETTINGS.kotaKwitansi;
          const migratedPenandatangan =
            parsed.penandatanganKwitansi === 'Accounting / AR'
              ? DEFAULT_SETTINGS.penandatanganKwitansi
              : parsed.penandatanganKwitansi ||
                DEFAULT_SETTINGS.penandatanganKwitansi;

          return {
            ...DEFAULT_SETTINGS,
            ...parsed,
            prefixKwitansi: migratedPrefix,
            counterKwitansi: migratedCounter,
            kotaKwitansi: migratedKota,
            penandatanganKwitansi: migratedPenandatangan,
            rekeningBankKwitansi:
              parsed.rekeningBankKwitansi ||
              DEFAULT_SETTINGS.rekeningBankKwitansi,
            printerKalibrasi: {
              ...DEFAULT_SETTINGS.printerKalibrasi,
              ...(parsed.printerKalibrasi || {}),
            },
          };
        }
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
  const [isDemoMode, setIsDemoMode] = useState<boolean>(false);
  const [authStatus, setAuthStatus] = useState<ServerAuthStatus | null>(null);

  // Selected invoices for Print & Actions
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>(() =>
    invoices.slice(0, 2).map((i) => i.id)
  );

  // Toast notifications
  const [toasts, setToasts] = useState<ToastState[]>([]);

  const showToast = useCallback(
    (message: string, type?: 'success' | 'error' | 'info') => {
      const resolvedType: 'success' | 'error' | 'info' =
        type ||
        (/gagal|ditolak|salah|error|tidak valid|bukan url|unable to open/i.test(
          message
        )
          ? 'error'
          : 'success');
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev, { id, message, type: resolvedType }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  // Pull tab data from Google Sheets in real time
  const loadTabFromGoogleSheets = useCallback(
    async (targetTab?: string, silentOnDemoFallback = false) => {
      setIsLoadingSheets(true);
      try {
        let currentTab = targetTab || activeSheetTab;
        if (!targetTab) {
          const tabs = await fetchSheetTabList();
          if (tabs.length > 0) {
            setSheetTabs(tabs);
            currentTab = tabs.includes(activeSheetTab)
              ? activeSheetTab
              : tabs[0];
            setActiveSheetTab(currentTab);
          }
        }

        const fetchedInvoices = await fetchSheetInvoices(currentTab);

        // Preserve locally locked No. Kwitansi / No. TT / edited Nominal when refreshing
        setInvoices((prevInvoices) => {
          const localMap = new Map<string, InvoiceRecord>();
          prevInvoices.forEach((inv) => {
            if (inv.noFaktur) localMap.set(inv.noFaktur, inv);
          });

          const merged = fetchedInvoices.map((remoteInv) => {
            const localPrev = localMap.get(remoteInv.noFaktur);
            if (!localPrev) return remoteInv;
            return {
              ...remoteInv,
              nominal:
                remoteInv.nominal > 0 ? remoteInv.nominal : localPrev.nominal,
              noKwitansi: remoteInv.noKwitansi || localPrev.noKwitansi,
              noTandaTerima:
                remoteInv.noTandaTerima || localPrev.noTandaTerima,
              tanggalDibawa:
                remoteInv.tanggalDibawa || localPrev.tanggalDibawa,
            };
          });

          // Sync highest KWxxxx counter found in the sheet
          let maxKwNum = 0;
          merged.forEach((inv) => {
            const match = String(inv.noKwitansi || '').match(/KW\s*0*(\d+)/i);
            if (match) {
              const num = parseInt(match[1], 10);
              if (Number.isFinite(num) && num > maxKwNum) {
                maxKwNum = num;
              }
            }
          });
          if (maxKwNum > 0) {
            setSettings((prevSettings) =>
              maxKwNum > prevSettings.counterKwitansi
                ? { ...prevSettings, counterKwitansi: maxKwNum }
                : prevSettings
            );
          }

          return merged;
        });

        setSelectedInvoiceIds((prevSelected) => {
          if (
            prevSelected.length > 0 &&
            fetchedInvoices.some((inv) => prevSelected.includes(inv.id))
          ) {
            return prevSelected.filter((id) =>
              fetchedInvoices.some((inv) => inv.id === id)
            );
          }
          return fetchedInvoices.slice(0, 2).map((i) => i.id);
        });
        setIsDemoMode(false);

        const fetchedMaster = await fetchSheetMasterCustomers().catch(() => []);
        if (fetchedMaster && fetchedMaster.length > 0) {
          setCustomers(fetchedMaster);
        }

        if (!silentOnDemoFallback) {
          showToast(
            `Berhasil memuat ${fetchedInvoices.length} faktur realtime dari tab "${currentTab}"`,
            'success'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setIsDemoMode(true);
        if (!silentOnDemoFallback) {
          showToast(`Mode Lokal Aktif (${msg.slice(0, 110)})`, 'info');
        }
      } finally {
        setIsLoadingSheets(false);
      }
    },
    [activeSheetTab, showToast]
  );

  // Auto-connect to Google Sheets on mount
  useEffect(() => {
    fetchServerAuthStatus().then((st) => {
      setAuthStatus(st);
    });
    loadTabFromGoogleSheets(undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const handleSelectSheetTab = async (tabName: string) => {
    setActiveSheetTab(tabName);
    await loadTabFromGoogleSheets(tabName, false);
  };

  // Add / Paste invoices + appendRows to Google Sheets if connected
  const handleAddInvoices = async (newItems: InvoiceRecord[]) => {
    const taggedItems = newItems.map((item) => ({
      ...item,
      sheetName: item.sheetName || activeSheetTab,
    }));
    setInvoices((prev) => [...taggedItems, ...prev]);

    if (!isDemoMode) {
      const res = await appendRowsToSheets(activeSheetTab, taggedItems);
      if (res.ok && !res.localOnly) {
        showToast(res.message, 'success');
      } else {
        showToast(
          `${taggedItems.length} faktur baru ditambahkan & siap dicetak`,
          'success'
        );
      }
    }
  };

  // Merge partial or full invoice updates by ID
  const handleUpdateInvoicesAndWriteBack = async (
    updatedList: InvoiceRecord[],
    sheetUpdates: SheetWriteBackUpdate[]
  ) => {
    const byId = new Map(updatedList.map((i) => [i.id, i]));
    setInvoices((prev) => prev.map((i) => byId.get(i.id) ?? i));

    if (!isDemoMode && sheetUpdates.length > 0) {
      const res = await writeBackToSheets(activeSheetTab, sheetUpdates);
      if (res.ok && !res.localOnly) {
        showToast(res.message, 'success');
      }
    }
  };

  // Commit Print Numbers from Menu 2 + writeBack to Google Sheets (NEVER blocks printing)
  const handleCommitPrintNumbersAndWriteBack = async (
    updatedInvoices: InvoiceRecord[],
    nextSettings: AppSettings,
    sheetUpdates: SheetWriteBackUpdate[]
  ): Promise<boolean> => {
    const byId = new Map(updatedInvoices.map((i) => [i.id, i]));
    setInvoices((prev) => prev.map((i) => byId.get(i.id) ?? i));
    setSettings(nextSettings);

    if (!isDemoMode && sheetUpdates.length > 0) {
      const res = await writeBackToSheets(activeSheetTab, sheetUpdates);
      if (res.ok && !res.localOnly) {
        showToast(
          `Nomor Kwitansi & Nominal berhasil disimpan ke Google Sheets (${sheetUpdates.length} baris)`,
          'success'
        );
      } else {
        showToast(
          `Nomor Kwitansi berhasil dikunci (${sheetUpdates.length} faktur) & siap cetak LX-300+II`,
          'success'
        );
      }
      return true;
    }

    showToast(
      `Nomor Kwitansi berhasil dikunci (${sheetUpdates.length} faktur) & siap cetak LX-300+II`,
      'success'
    );
    return true;
  };

  // Inline nominal update from Menu 2 Left Panel
  const handleUpdateNominalInline = async (
    invoiceId: string,
    newNominal: number
  ) => {
    if (!Number.isFinite(newNominal) || newNominal <= 0) {
      showToast('Nominal faktur harus lebih besar dari Rp 0', 'error');
      return;
    }
    const target = invoices.find((i) => i.id === invoiceId);
    if (!target) return;

    const updatedItem: InvoiceRecord = { ...target, nominal: newNominal };
    await handleUpdateInvoicesAndWriteBack(
      [updatedItem],
      [
        {
          rowIndex: target.rowIndex,
          sheetName: target.sheetName || activeSheetTab,
          noFaktur: target.noFaktur,
          nominal: newNominal,
        },
      ]
    );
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
    showToast('Data lokal berhasil di-reset ke pengaturan awal', 'info');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 text-slate-900">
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
                Realtime Google Sheets • Cetak Kwitansi &amp; TT Epson LX-300+II
                (Continuous Form 9 1/2&quot;)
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
              onClick={() => loadTabFromGoogleSheets(activeSheetTab, false)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                !isDemoMode
                  ? 'bg-emerald-950/60 border-emerald-700/70 text-emerald-300 hover:bg-emerald-900/70'
                  : 'bg-slate-800 border-slate-700 text-amber-300'
              }`}
              title="Klik untuk sinkronisasi ulang dari Google Sheets"
            >
              <Link2 className="w-3 h-3" />
              <span>
                {!isDemoMode
                  ? `Sheets Realtime: ${activeSheetTab}`
                  : 'Mode Lokal'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-4">
        <WorkspaceErrorBoundary onResetLocalData={handleResetDemo}>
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
              isConnectedToSheets={!isDemoMode}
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
              authStatus={authStatus}
              onAuthStatusChanged={setAuthStatus}
              onSwitchToDemoMode={() => {
                setIsDemoMode(true);
                showToast('Mode Lokal diaktifkan', 'info');
              }}
              onRestoreBackup={(data) => {
                if (
                  isValidInvoiceArray(data.invoices) &&
                  isValidCustomerArray(data.customers)
                ) {
                  setInvoices(data.invoices);
                  setCustomers(data.customers);
                  setSettings({
                    ...DEFAULT_SETTINGS,
                    ...(data.settings || {}),
                  });
                  showToast('Data backup JSON berhasil dipulihkan!', 'success');
                } else {
                  showToast('Struktur data di file backup tidak valid', 'error');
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
        </WorkspaceErrorBoundary>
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
