import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FileSpreadsheet,
  Printer,
  Settings,
  CheckCircle2,
  AlertCircle,
  Info,
  Link2,
  Send,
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
import { TukarFakturOnlineModule } from './components/TukarFakturOnlineModule';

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
        <div className="p-8 max-w-lg mx-auto mt-12 bg-white rounded-3xl border border-black/[0.06] space-y-4 text-center shadow-[0_8px_30px_rgba(0,0,0,0.04)]">
          <div className="text-base font-semibold tracking-[-0.02em] text-[#1D1D1F]">
            Data Lokal Tidak Valid
          </div>
          <p className="text-xs text-[#1D1D1F]/60">{this.state.errorMessage}</p>
          <button
            onClick={() => {
              this.props.onResetLocalData();
              this.setState({ hasError: false, errorMessage: '' });
            }}
            className="px-5 py-2.5 bg-[#0066CC] hover:bg-[#0066CC]/90 text-[#FFFFFF] text-xs font-medium rounded-full transition-all cursor-pointer"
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
  const [preselectedOnlineInvoiceId, setPreselectedOnlineInvoiceId] = useState<
    string | null
  >(null);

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
            Number.isFinite(parsed.counterKwitansi) &&
            parsed.counterKwitansi >= 0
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
              typeof parsed.rekeningBankKwitansi === 'string'
                ? parsed.rekeningBankKwitansi.trim().toUpperCase() ===
                  'BCA 566-042-9800 A/N PT. DAGSAP ENDURA EATORE'
                  ? DEFAULT_SETTINGS.rekeningBankKwitansi
                  : parsed.rekeningBankKwitansi
                : DEFAULT_SETTINGS.rekeningBankKwitansi,
            printerKalibrasi: {
              ...DEFAULT_SETTINGS.printerKalibrasi,
              ...(parsed.printerKalibrasi || {}),
              tinggiSetengahHalamanMm:
                !parsed.printerKalibrasi?.tinggiSetengahHalamanMm ||
                parsed.printerKalibrasi?.tinggiSetengahHalamanMm === 114
                  ? 139
                  : parsed.printerKalibrasi.tinggiSetengahHalamanMm,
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

  const sheetsLoadVersionRef = useRef(0);

  // Pull tab data from Google Sheets in real time
  const loadTabFromGoogleSheets = useCallback(
    async (targetTab?: string, silentOnDemoFallback = false) => {
      const requestVersion = ++sheetsLoadVersionRef.current;
      setIsLoadingSheets(true);
      try {
        let currentTab = targetTab || activeSheetTab;
        if (!targetTab) {
          const tabs = await fetchSheetTabList();
          if (requestVersion !== sheetsLoadVersionRef.current) return;
          if (tabs.length > 0) {
            setSheetTabs(tabs);
            currentTab = tabs.includes(activeSheetTab)
              ? activeSheetTab
              : tabs[0];
            setActiveSheetTab(currentTab);
          }
        }

        const fetchedInvoices = await fetchSheetInvoices(currentTab);
        if (requestVersion !== sheetsLoadVersionRef.current) return;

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
        if (requestVersion !== sheetsLoadVersionRef.current) return;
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
        if (requestVersion !== sheetsLoadVersionRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setIsDemoMode(true);
        if (!silentOnDemoFallback) {
          showToast(`Mode Lokal Aktif (${msg.slice(0, 110)})`, 'info');
        }
      } finally {
        if (requestVersion === sheetsLoadVersionRef.current) {
          setIsLoadingSheets(false);
        }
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
    try {
      localStorage.setItem(LS_INVOICES_KEY, JSON.stringify(demoInvs));
      localStorage.setItem(LS_CUSTOMERS_KEY, JSON.stringify(DEMO_CUSTOMERS));
      localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(DEFAULT_SETTINGS));
    } catch {
      // abaikan error kuota penyimpanan browser
    }
    showToast('Data lokal berhasil di-reset ke pengaturan awal', 'info');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F5F7] text-[#1D1D1F] pb-20 md:pb-8">
      {/* APPLE PRO DARK FROSTED GLASS GLOBAL NAVIGATION BAR (#1D1D1F) */}
      <header className="bg-[#1D1D1F]/95 backdrop-blur-2xl saturate-180 text-[#FFFFFF] border-b border-[#FFFFFF]/10 sticky top-0 z-30 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
          {/* ZONE 1 (LEFT): Brand Identity */}
          <div
            className="flex items-center gap-3 min-w-0"
            title="Suaslam Ramadhan — Receivable & Collection"
          >
            <div className="w-8 h-8 rounded-[9px] bg-[#F5F5F7] text-[#1D1D1F] flex items-center justify-center font-bold text-[11.5px] tracking-tight shrink-0 select-none shadow-2xs">
              SR
            </div>
            <div className="min-w-0 flex flex-col justify-center">
              <span className="font-semibold text-[14px] tracking-[-0.02em] text-[#FFFFFF] leading-tight truncate">
                Suaslam Ramadhan
              </span>
              <span className="text-[10px] sm:text-[10.5px] font-medium tracking-[0.06em] uppercase text-[#F5F5F7]/70 leading-tight truncate">
                Receivable &amp; Collection
              </span>
            </div>
          </div>

          {/* ZONE 2 (CENTER - DESKTOP): Apple Dark Segmented Pill Navigation */}
          <nav
            aria-label="Navigasi Utama"
            className="hidden md:flex items-center bg-[#FFFFFF]/10 p-1 rounded-full border border-[#FFFFFF]/10"
          >
            <button
              type="button"
              onClick={() => setActiveTab('faktur')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                activeTab === 'faktur'
                  ? 'bg-[#F5F5F7] text-[#1D1D1F] shadow-xs'
                  : 'text-[#F5F5F7]/75 hover:text-[#FFFFFF]'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Data Faktur</span>
              <span
                className={`text-[11px] tabular-nums px-1.5 py-0.2 rounded-full ${
                  activeTab === 'faktur'
                    ? 'bg-[#1D1D1F]/10 text-[#1D1D1F] font-semibold'
                    : 'text-[#F5F5F7]/60'
                }`}
              >
                {invoices.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('cetak')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                activeTab === 'cetak'
                  ? 'bg-[#F5F5F7] text-[#1D1D1F] shadow-xs'
                  : 'text-[#F5F5F7]/75 hover:text-[#FFFFFF]'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Studio Cetak</span>
              {selectedInvoiceIds.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[#0066CC] text-[#FFFFFF] text-[11px] font-semibold tabular-nums">
                  {selectedInvoiceIds.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('online')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                activeTab === 'online'
                  ? 'bg-[#F5F5F7] text-[#1D1D1F] shadow-xs'
                  : 'text-[#F5F5F7]/75 hover:text-[#FFFFFF]'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Tukar Faktur Online</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('pengaturan')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                activeTab === 'pengaturan'
                  ? 'bg-[#F5F5F7] text-[#1D1D1F] shadow-xs'
                  : 'text-[#F5F5F7]/75 hover:text-[#FFFFFF]'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Pengaturan &amp; Sheets</span>
            </button>
          </nav>

          {/* ZONE 3 (RIGHT): Cloud Sync Status Pill */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadTabFromGoogleSheets(activeSheetTab, false)}
              disabled={isLoadingSheets}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 min-h-[34px] rounded-full bg-[#FFFFFF]/10 hover:bg-[#FFFFFF]/18 text-[#F5F5F7] border border-[#FFFFFF]/12 text-[12px] font-medium transition-all cursor-pointer disabled:opacity-50"
              title="Klik untuk sinkronisasi ulang dari Google Sheets"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isLoadingSheets
                    ? 'bg-[#0066CC] animate-pulse'
                    : !isDemoMode
                    ? 'bg-[#0066CC]'
                    : 'bg-[#F5F5F7]/40'
                }`}
              />
              <Link2 className="w-3.5 h-3.5 text-[#F5F5F7]/80 shrink-0 hidden sm:inline" />
              <span className="truncate max-w-[140px] sm:max-w-none">
                {isLoadingSheets
                  ? 'Sinkronisasi...'
                  : !isDemoMode
                  ? `Sheets · ${activeSheetTab}`
                  : 'Mode Lokal'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-6">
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
              onSendToOnlineTF={(inv) => {
                setPreselectedOnlineInvoiceId(inv.id);
                setActiveTab('online');
              }}
              onSelectInvoice={(inv) => {
                setSelectedInvoiceIds([inv.id]);
              }}
              onNotify={(msg, type) => showToast(msg, type)}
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
              onNotify={(msg, type) => showToast(msg, type)}
            />
          )}

          {activeTab === 'online' && (
            <TukarFakturOnlineModule
              invoices={invoices}
              customers={customers}
              activeSheetTab={activeSheetTab}
              isConnectedToSheets={!isDemoMode}
              preselectedInvoiceId={preselectedOnlineInvoiceId}
              onClearPreselectedInvoice={() =>
                setPreselectedOnlineInvoiceId(null)
              }
              onUpdateInvoicesAndWriteBack={handleUpdateInvoicesAndWriteBack}
              onNotify={(msg, type) => showToast(msg, type)}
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
                  setSelectedInvoiceIds(data.invoices.slice(0, 2).map((i) => i.id));
                  setSettings({
                    ...DEFAULT_SETTINGS,
                    ...(data.settings && typeof data.settings === 'object'
                      ? data.settings
                      : {}),
                    printerKalibrasi: {
                      ...DEFAULT_SETTINGS.printerKalibrasi,
                      ...(data.settings?.printerKalibrasi || {}),
                    },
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
              onNotify={(msg, type) => showToast(msg, type)}
            />
          )}
        </WorkspaceErrorBoundary>
      </main>

      {/* MOBILE IOS DARK FROSTED GLASS TAB BAR (#1D1D1F) */}
      <nav
        aria-label="Navigasi Bawah Mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#1D1D1F]/95 backdrop-blur-2xl saturate-180 border-t border-[#FFFFFF]/12 grid grid-cols-4 no-print"
      >
        <button
          type="button"
          onClick={() => setActiveTab('faktur')}
          className={`min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
            activeTab === 'faktur'
              ? 'text-[#FFFFFF]'
              : 'text-[#F5F5F7]/55'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Faktur ({invoices.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('cetak')}
          className={`min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
            activeTab === 'cetak'
              ? 'text-[#FFFFFF]'
              : 'text-[#F5F5F7]/55'
          }`}
        >
          <Printer className="w-4 h-4" />
          <span>Cetak ({selectedInvoiceIds.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('online')}
          className={`min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
            activeTab === 'online'
              ? 'text-[#FFFFFF]'
              : 'text-[#F5F5F7]/55'
          }`}
        >
          <Send className="w-4 h-4" />
          <span>TF Online</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('pengaturan')}
          className={`min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
            activeTab === 'pengaturan'
              ? 'text-[#FFFFFF]'
              : 'text-[#F5F5F7]/55'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Pengaturan</span>
        </button>
      </nav>

      {/* APPLE DYNAMIC ISLAND / MACOS FLOATING TOAST NOTIFICATIONS */}
      <div className="fixed bottom-18 md:bottom-6 right-4 z-50 flex flex-col gap-2 max-w-md no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-[0_12px_32px_rgba(29,29,31,0.25)] border text-[13px] font-medium tracking-[-0.01em] backdrop-blur-2xl transition-all bg-[#1D1D1F] text-[#FFFFFF] border-[#FFFFFF]/15"
          >
            {t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#FFFFFF] shrink-0" />
            ) : t.type === 'info' ? (
              <Info className="w-4 h-4 text-[#F5F5F7] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#0066CC] shrink-0" />
            )}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
