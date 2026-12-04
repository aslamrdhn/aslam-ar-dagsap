/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  ClipboardPaste,
  Truck,
  Printer,
  Globe,
  Database,
  Settings,
  Search,
  RotateCcw,
  HardDrive,
  Cloud,
  X,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  ActiveModule,
  AppSettings,
  CustomerMaster,
  InvoiceRecord,
} from './types';
import {
  DEFAULT_SETTINGS,
  DEMO_CUSTOMERS,
  generateDemoInvoices,
} from './demoData';
import {
  formatRupiah,
  formatTanggalIndo,
  hitungUmurHariKerja,
} from './utils/terbilang';
import {
  fetchCustomersFromFirestoreIfNewer,
  fetchInvoicesFromFirestore,
  getStoredMode,
  saveInvoicesBatchToFirestore,
  saveInvoiceToFirestore,
  setStoredMode,
  subscribeAuth,
  syncCustomersToFirestoreChunks,
  testConnection,
} from './firebaseService';
import { DashboardModule } from './components/DashboardModule';
import { IntakeModule } from './components/IntakeModule';
import { DispatchModule } from './components/DispatchModule';
import { GeneratorModule } from './components/GeneratorModule';
import { OnlineTFModule } from './components/OnlineTFModule';
import { MasterCustomerModule } from './components/MasterCustomerModule';
import { SettingsModule } from './components/SettingsModule';
import { InvoiceDetailDrawer } from './components/InvoiceDetailDrawer';

const LS_INVOICES_KEY = 'dee_ar_invoices_v1';
const LS_CUSTOMERS_KEY = 'dee_ar_customers_v1';
const LS_SETTINGS_KEY = 'dee_ar_settings_v1';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorMessage: error.message || String(error) };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="bg-white border border-rose-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center gap-2 text-rose-700 font-bold text-sm">
              <AlertTriangle className="w-5 h-5" />
              Terjadi Gangguan Sistem / Akses Database
            </div>
            <pre className="p-3 bg-slate-900 text-rose-300 font-mono text-xs rounded overflow-x-auto">
              {this.state.errorMessage}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setStoredMode('local');
                  window.location.reload();
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-900 rounded-lg"
              >
                Kembali ke Mode Demo Lokal & Muat Ulang
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <ArOpsHubWorkspace />
    </AppErrorBoundary>
  );
}

function ArOpsHubWorkspace() {
  const [activeModule, setActiveModule] = useState<ActiveModule>('dashboard');
  const [storageMode, setStorageMode] = useState<'local' | 'firebase'>(() =>
    getStoredMode()
  );
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState<boolean>(false);

  // State Data Utama dengan Auto-Fallback ke Pre-Loaded Demo Data
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(LS_SETTINGS_KEY);
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

  const [customers, setCustomers] = useState<CustomerMaster[]>(() => {
    try {
      const raw = localStorage.getItem(LS_CUSTOMERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return DEMO_CUSTOMERS;
  });

  const [invoices, setInvoices] = useState<InvoiceRecord[]>(() => {
    try {
      const raw = localStorage.getItem(LS_INVOICES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return generateDemoInvoices();
  });

  const [selectedInvoiceForDrawer, setSelectedInvoiceForDrawer] =
    useState<InvoiceRecord | null>(null);
  const [preselectedPrintIds, setPreselectedPrintIds] = useState<string[]>([]);

  // Global Quick Search (Ctrl+K atau /)
  const [quickSearchQuery, setQuickSearchQuery] = useState<string>('');
  const [isSearchFocused, setIsSearchFocused] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Persistensi otomatis ke localStorage setiap ada perubahan
  useEffect(() => {
    try {
      localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
      console.warn('Gagal menyimpan pengaturan ke localStorage:', e);
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_CUSTOMERS_KEY, JSON.stringify(customers));
    } catch (e) {
      console.warn('Gagal menyimpan master pelanggan ke localStorage:', e);
    }
  }, [customers]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_INVOICES_KEY, JSON.stringify(invoices));
    } catch (e) {
      console.warn('Gagal menyimpan faktur ke localStorage:', e);
    }
  }, [invoices]);

  // Startup Firestore testConnection & Auth Listener
  useEffect(() => {
    testConnection().catch(() => {});
    const unsub = subscribeAuth((u) => {
      setCurrentUser(u);
    });
    return () => unsub();
  }, []);

  // Jika Mode Firebase aktif dan user sudah login, cek versi chunk Master Pelanggan (1 read) & tarik faktur
  useEffect(() => {
    if (storageMode !== 'firebase' || !currentUser) return;
    let cancelled = false;

    async function syncFromCloud() {
      try {
        const metaCheck = await fetchCustomersFromFirestoreIfNewer();
        if (!cancelled && metaCheck.updated && metaCheck.customers && metaCheck.customers.length > 0) {
          setCustomers(metaCheck.customers);
        }
        if (!cancelled && metaCheck.settings) {
          setSettings((prev) => ({ ...prev, ...metaCheck.settings }));
        }
        const remoteInvoices = await fetchInvoicesFromFirestore();
        if (!cancelled && remoteInvoices.length > 0) {
          setInvoices(remoteInvoices);
        }
      } catch (err) {
        console.warn('Sinkronisasi awal Firestore dilewati (menggunakan cache lokal):', err);
      }
    }

    syncFromCloud();
    return () => {
      cancelled = true;
    };
  }, [storageMode, currentUser]);

  // Shortcut Keyboard Ctrl+K atau / untuk Global Quick Search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const isInputActive = tag === 'input' || tag === 'textarea' || tag === 'select';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchFocused(true);
      } else if (e.key === '/' && !isInputActive) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchFocused(true);
      } else if (e.key === 'Escape') {
        setIsSearchFocused(false);
        setQuickSearchQuery('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Pencarian 1 Detik: 5 digit terakhir noFaktur, nomor utuh, noKwitansi, noTandaTerima, atau namaPelanggan
  const quickSearchResults = useMemo(() => {
    const q = quickSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return invoices
      .filter((inv) => {
        const last5 = inv.noFaktur.slice(-5).toLowerCase();
        return (
          last5.includes(q) ||
          inv.noFaktur.toLowerCase().includes(q) ||
          inv.namaPelanggan.toLowerCase().includes(q) ||
          (inv.noKwitansi || '').toLowerCase().includes(q) ||
          (inv.noTandaTerima || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [invoices, quickSearchQuery]);

  // Handlers Mutasi Data
  const handleAddInvoices = async (newRecords: InvoiceRecord[]) => {
    setInvoices((prev) => [...newRecords, ...prev]);
    if (storageMode === 'firebase' && currentUser) {
      try {
        await saveInvoicesBatchToFirestore(newRecords);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleUpdateInvoices = async (updatedList: InvoiceRecord[]) => {
    const mapUpdated = new Map<string, InvoiceRecord>();
    updatedList.forEach((u) => mapUpdated.set(u.id, u));

    setInvoices((prev) =>
      prev.map((inv) => (mapUpdated.has(inv.id) ? mapUpdated.get(inv.id)! : inv))
    );

    if (selectedInvoiceForDrawer && mapUpdated.has(selectedInvoiceForDrawer.id)) {
      setSelectedInvoiceForDrawer(mapUpdated.get(selectedInvoiceForDrawer.id)!);
    }

    if (storageMode === 'firebase' && currentUser) {
      for (const u of updatedList) {
        try {
          await saveInvoiceToFirestore(u);
        } catch (e) {
          console.error(e);
        }
      }
    }
  };

  const handleSaveCustomer = (cust: CustomerMaster) => {
    setCustomers((prev) => {
      const exists = prev.some((c) => c.id === cust.id);
      if (exists) {
        return prev.map((c) => (c.id === cust.id ? cust : c));
      }
      return [cust, ...prev];
    });
  };

  const handleDeleteCustomer = (id: string) => {
    setCustomers((prev) => prev.filter((c) => c.id !== id));
  };

  const handleSendToPrint = (invoiceIds: string[]) => {
    setPreselectedPrintIds(invoiceIds);
    setActiveModule('generator');
  };

  const handleResetDemoData = () => {
    const freshInvs = generateDemoInvoices();
    setSettings(DEFAULT_SETTINGS);
    setCustomers(DEMO_CUSTOMERS);
    setInvoices(freshInvs);
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(DEFAULT_SETTINGS));
    localStorage.setItem(LS_CUSTOMERS_KEY, JSON.stringify(DEMO_CUSTOMERS));
    localStorage.setItem(LS_INVOICES_KEY, JSON.stringify(freshInvs));
  };

  const handleSwitchStorageMode = (mode: 'local' | 'firebase') => {
    setStorageMode(mode);
    setStoredMode(mode);
  };

  const handleSyncChunksToCloud = async () => {
    setIsSyncingCloud(true);
    try {
      await syncCustomersToFirestoreChunks(customers, settings);
      await saveInvoicesBatchToFirestore(invoices);
    } finally {
      setIsSyncingCloud(false);
    }
  };

  // Hitung badge di sidebar
  const pendingAlarmCount = useMemo(
    () =>
      invoices.filter(
        (i) =>
          i.status === 'Pending' &&
          hitungUmurHariKerja(i.tanggalMulaiPending || i.tglFaktur) > 3
      ).length,
    [invoices]
  );

  const onlineQueueCount = useMemo(
    () =>
      invoices.filter(
        (i) =>
          i.tipeKegiatan === 'Tukar Faktur Online' &&
          i.status !== 'Berhasil TF' &&
          i.status !== 'Selesai / Arsip'
      ).length,
    [invoices]
  );

  const navItems: {
    id: ActiveModule;
    label: string;
    icon: React.FC<{ className?: string }>;
    count?: number;
    alert?: boolean;
  }[] = [
    {
      id: 'dashboard',
      label: '1. Dashboard & Radar TF',
      icon: LayoutDashboard,
      count: pendingAlarmCount > 0 ? pendingAlarmCount : undefined,
      alert: pendingAlarmCount > 0,
    },
    {
      id: 'intake',
      label: '2. Intake & Smart Paste',
      icon: ClipboardPaste,
    },
    {
      id: 'dispatch',
      label: '3. Dispatch 7 Kolektor',
      icon: Truck,
      count: invoices.filter(
        (i) => i.status === 'Siap Jalan' || i.status === 'Dibawa Kolektor'
      ).length,
    },
    {
      id: 'generator',
      label: '4. Cetak TT, Kwitansi & PDF',
      icon: Printer,
    },
    {
      id: 'online',
      label: '5. Workspace TF Online',
      icon: Globe,
      count: onlineQueueCount > 0 ? onlineQueueCount : undefined,
    },
    {
      id: 'master',
      label: '6. Master Pelanggan',
      icon: Database,
      count: customers.length,
    },
    {
      id: 'settings',
      label: '7. Pengaturan & Firebase',
      icon: Settings,
    },
  ];

  const drawerCustomer = useMemo(() => {
    if (!selectedInvoiceForDrawer) return undefined;
    return customers.find(
      (c) =>
        c.id === selectedInvoiceForDrawer.customerId ||
        c.namaPelanggan.toUpperCase().trim() ===
          selectedInvoiceForDrawer.namaPelanggan.toUpperCase().trim()
    );
  }, [selectedInvoiceForDrawer, customers]);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* SIDEBAR NAVIGASI (260px Desktop) */}
      <aside className="w-full lg:w-64 bg-slate-900 text-slate-100 shrink-0 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800 no-print">
        <div>
          {/* Brand Header */}
          <div className="px-5 py-4 border-b border-slate-800">
            <div className="text-xs font-mono text-emerald-400 font-semibold">
              PT. DAGSAP ENDURA EATORE
            </div>
            <div className="text-base font-bold tracking-tight text-white mt-0.5">
              AR Ops &amp; Collector Hub
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Sentul &amp; GW · LX-300+II Edition
            </div>
          </div>

          {/* 7 Menu Utama */}
          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveModule(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? 'bg-white text-slate-900'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                  {item.count !== undefined && (
                    <span
                      className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                        item.alert
                          ? 'bg-rose-600 text-white font-bold'
                          : isActive
                          ? 'bg-slate-200 text-slate-900'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Footer Sidebar: Status Mode & Tombol Reset Cepat */}
        <div className="p-4 border-t border-slate-800 space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="flex items-center gap-1.5">
              {storageMode === 'local' ? (
                <>
                  <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Mode Demo Lokal</span>
                </>
              ) : (
                <>
                  <Cloud className="w-3.5 h-3.5 text-sky-400" />
                  <span>Mode Firebase</span>
                </>
              )}
            </span>
            <button
              onClick={() => setActiveModule('settings')}
              className="text-[11px] text-slate-300 hover:text-white underline"
            >
              Ubah
            </button>
          </div>

          <button
            onClick={handleResetDemoData}
            className="w-full py-1.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-medium flex items-center justify-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Data Demo Awal
          </button>
        </div>
      </aside>

      {/* MAIN WORKSPACE */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* TOP HEADER: Global Quick Search 1 Detik (5 Digit Terakhir / Ctrl+K) */}
        <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between gap-6 sticky top-0 z-30 no-print">
          {/* Breadcrumb / Context */}
          <div className="hidden md:block text-xs text-slate-500 whitespace-nowrap">
            Operasional AR <span className="mx-1">/</span>{' '}
            <strong className="text-slate-900">
              {navItems.find((n) => n.id === activeModule)?.label}
            </strong>
          </div>

          {/* Global Quick Search Bar */}
          <div className="relative flex-1 max-w-xl">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={quickSearchQuery}
                onFocus={() => setIsSearchFocused(true)}
                onChange={(e) => {
                  setQuickSearchQuery(e.target.value);
                  setIsSearchFocused(true);
                }}
                placeholder="Pencarian 1 Detik (Ketik 5 digit terakhir misal 60477, No Kwitansi, atau Nama PT)... [Ctrl+K /]"
                className="w-full pl-9 pr-16 py-1.5 text-xs bg-slate-100 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 transition-colors"
              />
              {quickSearchQuery ? (
                <button
                  onClick={() => setQuickSearchQuery('')}
                  className="absolute right-2.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <span className="absolute right-2.5 text-[10px] font-mono text-slate-400 border border-slate-300 rounded px-1.5 py-0.5 pointer-events-none">
                  Ctrl+K
                </span>
              )}
            </div>

            {/* Dropdown Hasil Quick Search */}
            {isSearchFocused && quickSearchQuery.trim() !== '' && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-300 rounded-lg shadow-lg overflow-hidden z-50">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    Hasil Pencarian Cepat ({quickSearchResults.length} ditemukan) — Klik untuk buka Tracking Timeline
                  </span>
                  <button
                    onClick={() => setIsSearchFocused(false)}
                    className="text-slate-600 hover:text-slate-900 font-semibold"
                  >
                    Tutup
                  </button>
                </div>

                {quickSearchResults.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Tidak ditemukan faktur dengan kata kunci &quot;{quickSearchQuery}&quot;.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-96 overflow-y-auto">
                    {quickSearchResults.map((inv) => {
                      const prefix = inv.noFaktur.slice(0, -5);
                      const last5 = inv.noFaktur.slice(-5);
                      return (
                        <div
                          key={inv.id}
                          onClick={() => {
                            setSelectedInvoiceForDrawer(inv);
                            setIsSearchFocused(false);
                          }}
                          className="p-3 hover:bg-slate-50 cursor-pointer flex items-center justify-between gap-4 text-xs transition-colors"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-slate-500">
                                #{prefix}
                                <strong className="text-slate-950 bg-amber-100 px-0.5 rounded">
                                  {last5}
                                </strong>
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="font-bold text-slate-900">
                                {inv.namaPelanggan}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Asal: {inv.asalLokasi} · Tgl: {formatTanggalIndo(inv.tglFaktur)} · Kolektor:{' '}
                              <strong className="text-slate-700">{inv.kolektor}</strong> · Status:{' '}
                              <strong className="text-slate-800">{inv.status}</strong>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-slate-900 tabular-nums">
                              {formatRupiah(inv.nominal)}
                            </div>
                            <div className="text-[11px] text-slate-500 flex items-center justify-end gap-1 mt-0.5">
                              Detail Timeline <ArrowRight className="w-3 h-3" />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Primary Action Button (1 Primary CTA in Header) */}
          <div className="shrink-0">
            <button
              onClick={() => setActiveModule('generator')}
              className="px-3.5 py-1.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak TT &amp; Kwitansi
            </button>
          </div>
        </header>

        {/* MAIN CONTENT VIEWPORT */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeModule === 'dashboard' && (
            <DashboardModule
              invoices={invoices}
              customers={customers}
              onSelectInvoice={(inv) => setSelectedInvoiceForDrawer(inv)}
              onNavigateModule={(mod) => setActiveModule(mod)}
              onSendToPrint={handleSendToPrint}
            />
          )}

          {activeModule === 'intake' && (
            <IntakeModule
              invoices={invoices}
              customers={customers}
              collectors={settings.daftarKolektor}
              onAddInvoices={handleAddInvoices}
            />
          )}

          {activeModule === 'dispatch' && (
            <DispatchModule
              invoices={invoices}
              customers={customers}
              settings={settings}
              onUpdateInvoices={handleUpdateInvoices}
              onSendToPrint={handleSendToPrint}
              onSelectInvoice={(inv) => setSelectedInvoiceForDrawer(inv)}
            />
          )}

          {activeModule === 'generator' && (
            <GeneratorModule
              invoices={invoices}
              customers={customers}
              settings={settings}
              preselectedInvoiceIds={preselectedPrintIds}
              onUpdateInvoices={handleUpdateInvoices}
              onUpdateSettings={setSettings}
            />
          )}

          {activeModule === 'online' && (
            <OnlineTFModule
              invoices={invoices}
              customers={customers}
              settings={settings}
              onUpdateInvoices={handleUpdateInvoices}
              onOpenPdfBundler={handleSendToPrint}
            />
          )}

          {activeModule === 'master' && (
            <MasterCustomerModule
              customers={customers}
              collectors={settings.daftarKolektor}
              onSaveCustomer={handleSaveCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onBulkMergeCustomers={setCustomers}
              storageMode={storageMode}
              onSyncChunksToCloud={handleSyncChunksToCloud}
              isSyncingCloud={isSyncingCloud}
            />
          )}

          {activeModule === 'settings' && (
            <SettingsModule
              settings={settings}
              invoices={invoices}
              customers={customers}
              storageMode={storageMode}
              currentUser={currentUser}
              onUpdateSettings={setSettings}
              onSwitchStorageMode={handleSwitchStorageMode}
              onResetDemoData={handleResetDemoData}
              onRestoreBackup={(data) => {
                setSettings(data.settings);
                setCustomers(data.customers);
                setInvoices(data.invoices);
              }}
              onSyncAllToCloud={handleSyncChunksToCloud}
            />
          )}
        </main>
      </div>

      {/* DRAWER DETAIL & TRACKING TIMELINE FAKTUR */}
      <InvoiceDetailDrawer
        invoice={selectedInvoiceForDrawer}
        customer={drawerCustomer}
        onClose={() => setSelectedInvoiceForDrawer(null)}
        onSendToPrint={handleSendToPrint}
      />
    </div>
  );
}
