import React, { useEffect, useMemo, useState } from 'react';
import {
  Printer,
  Terminal,
  FileText,
  Download,
  Copy,
  CheckCircle2,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Trash2,
  Upload,
  Sliders,
  Lock,
  RefreshCw,
} from 'lucide-react';
import {
  AppSettings,
  AturanKwitansi,
  CustomerMaster,
  InvoiceRecord,
} from '../types';
import {
  formatNomorDokumen,
  formatRupiah,
  formatTanggalIndo,
  getInfoHariIni,
  terbilang,
} from '../utils/terbilang';
import {
  buildCompleteEscpPayload,
  generateEscpKwitansi,
  generateEscpTandaTerima,
} from '../utils/escpGenerator';
import {
  BundleOrderItem,
  generateMergedPdfBundle,
  UploadedPdfAttachment,
} from '../utils/pdfBundler';

interface GeneratorModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  settings: AppSettings;
  preselectedInvoiceIds: string[];
  onUpdateInvoices: (updated: InvoiceRecord[]) => void;
  onUpdateSettings: (nextSettings: AppSettings) => void;
}

interface CustomerGroup {
  namaPelanggan: string;
  customer?: CustomerMaster;
  invoices: InvoiceRecord[];
}

export const GeneratorModule: React.FC<GeneratorModuleProps> = ({
  invoices,
  customers,
  settings,
  preselectedInvoiceIds,
  onUpdateInvoices,
  onUpdateSettings,
}) => {
  const { ymd } = getInfoHariIni();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (preselectedInvoiceIds.length > 0) return new Set(preselectedInvoiceIds);
    // Default pilih grup pelanggan pertama (PT. SURYA BUANA LESTARIJAYA)
    const defaultList = invoices
      .filter((i) => i.namaPelanggan === 'PT. SURYA BUANA LESTARIJAYA')
      .map((i) => i.id);
    return new Set(defaultList.length > 0 ? defaultList : invoices.slice(0, 2).map((i) => i.id));
  });

  useEffect(() => {
    if (preselectedInvoiceIds.length > 0) {
      setSelectedIds(new Set(preselectedInvoiceIds));
    }
  }, [preselectedInvoiceIds]);

  const [activeGroupCustomer, setActiveGroupCustomer] = useState<string>('');
  const [overrideAturanKwitansi, setOverrideAturanKwitansi] = useState<
    Record<string, AturanKwitansi>
  >({});
  const [keteranganPerPelanggan, setKeteranganPerPelanggan] = useState<Record<string, string>>({});
  const [tanggalCetak, setTanggalCetak] = useState<string>(ymd);
  const [modeReuseNomorLama, setModeReuseNomorLama] = useState<boolean>(true);
  const [splitPagination5Baris, setSplitPagination5Baris] = useState<boolean>(true);
  const [activeOutputTab, setActiveOutputTab] = useState<'dotmatrix' | 'escp' | 'pdf'>('dotmatrix');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [filterSearchLeft, setFilterSearchLeft] = useState<string>('');

  // PDF Bundler State
  const [attachments, setAttachments] = useState<UploadedPdfAttachment[]>([]);
  const [orderItems, setOrderItems] = useState<BundleOrderItem[]>([
    { id: 'sec-tt', type: 'TANDA_TERIMA', label: '1. Halaman Tanda Terima (Vector PDF)', enabled: true },
    { id: 'sec-kw', type: 'KWITANSI', label: '2. Halaman Kwitansi (Vector PDF)', enabled: true },
  ]);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const customerMap = useMemo(() => {
    const m = new Map<string, CustomerMaster>();
    customers.forEach((c) => {
      m.set(c.id, c);
      m.set(c.namaPelanggan.toUpperCase().trim(), c);
    });
    return m;
  }, [customers]);

  // Kelompokkan seluruh faktur per pelanggan untuk panel kiri
  const allGroups: CustomerGroup[] = useMemo(() => {
    const map = new Map<string, InvoiceRecord[]>();
    invoices.forEach((inv) => {
      if (filterSearchLeft.trim()) {
        const q = filterSearchLeft.toLowerCase();
        const match =
          inv.namaPelanggan.toLowerCase().includes(q) ||
          inv.noFaktur.toLowerCase().includes(q);
        if (!match) return;
      }
      const key = inv.namaPelanggan;
      const arr = map.get(key) || [];
      arr.push(inv);
      map.set(key, arr);
    });

    const list: CustomerGroup[] = [];
    map.forEach((invs, namaPelanggan) => {
      list.push({
        namaPelanggan,
        customer: customerMap.get(namaPelanggan.toUpperCase().trim()),
        invoices: invs,
      });
    });
    return list;
  }, [invoices, customerMap, filterSearchLeft]);

  // Faktur terpilih yang dikelompokkan per pelanggan
  const selectedGroups: CustomerGroup[] = useMemo(() => {
    const map = new Map<string, InvoiceRecord[]>();
    invoices
      .filter((i) => selectedIds.has(i.id))
      .forEach((inv) => {
        const arr = map.get(inv.namaPelanggan) || [];
        arr.push(inv);
        map.set(inv.namaPelanggan, arr);
      });

    const list: CustomerGroup[] = [];
    map.forEach((invs, namaPelanggan) => {
      list.push({
        namaPelanggan,
        customer: customerMap.get(namaPelanggan.toUpperCase().trim()),
        invoices: invs,
      });
    });
    return list;
  }, [invoices, selectedIds, customerMap]);

  // Grup pelanggan yang sedang aktif di pratinjau kanan
  const currentGroup: CustomerGroup | undefined = useMemo(() => {
    if (selectedGroups.length === 0) return undefined;
    const found = selectedGroups.find((g) => g.namaPelanggan === activeGroupCustomer);
    return found || selectedGroups[0];
  }, [selectedGroups, activeGroupCustomer]);

  const currentAturanKwitansi: AturanKwitansi = useMemo(() => {
    if (!currentGroup) return 'Gabung';
    const override = overrideAturanKwitansi[currentGroup.namaPelanggan];
    if (override) return override;
    return currentGroup.customer?.aturanKwitansi || 'Gabung';
  }, [currentGroup, overrideAturanKwitansi]);

  const currentKeterangan = useMemo(() => {
    if (!currentGroup) return '';
    return keteranganPerPelanggan[currentGroup.namaPelanggan] ?? '';
  }, [currentGroup, keteranganPerPelanggan]);

  // Cek apakah ada faktur di grup aktif yang sudah punya nomor TT / Kwitansi
  const existingTTNumber = useMemo(() => {
    if (!currentGroup) return undefined;
    return currentGroup.invoices.find((i) => i.noTandaTerima)?.noTandaTerima;
  }, [currentGroup]);

  const existingKWNumbers = useMemo(() => {
    if (!currentGroup) return [];
    return currentGroup.invoices.map((i) => i.noKwitansi).filter(Boolean) as string[];
  }, [currentGroup]);

  // Preview Nomor TT & Kwitansi Berikutnya
  const previewNoTT = useMemo(() => {
    if (modeReuseNomorLama && existingTTNumber) return existingTTNumber;
    return formatNomorDokumen('TT/DEE', settings.counterTT, tanggalCetak);
  }, [modeReuseNomorLama, existingTTNumber, settings.counterTT, tanggalCetak]);

  const previewDaftarNoKwitansi: string[] = useMemo(() => {
    if (!currentGroup || currentAturanKwitansi === 'Tidak Wajib') return [];
    if (currentAturanKwitansi === 'Gabung') {
      if (modeReuseNomorLama && existingKWNumbers.length > 0) {
        return [existingKWNumbers[0]];
      }
      return [
        formatNomorDokumen(settings.prefixKwitansi, settings.counterKwitansi, tanggalCetak),
      ];
    } else {
      // Mode Pisah 1-on-1
      let tempCounter = settings.counterKwitansi;
      return currentGroup.invoices.map((inv) => {
        if (modeReuseNomorLama && inv.noKwitansi) {
          return inv.noKwitansi;
        }
        const num = formatNomorDokumen(settings.prefixKwitansi, tempCounter, tanggalCetak);
        tempCounter++;
        return num;
      });
    }
  }, [
    currentGroup,
    currentAturanKwitansi,
    modeReuseNomorLama,
    existingKWNumbers,
    settings.prefixKwitansi,
    settings.counterKwitansi,
    tanggalCetak,
  ]);

  // Pagination Tanda Terima (>5 Faktur)
  const tandaTerimaPages: InvoiceRecord[][] = useMemo(() => {
    if (!currentGroup) return [];
    const list = currentGroup.invoices;
    if (!splitPagination5Baris || list.length <= 6) {
      return [list];
    }
    const pages: InvoiceRecord[][] = [];
    for (let i = 0; i < list.length; i += 6) {
      pages.push(list.slice(i, i + 6));
    }
    return pages;
  }, [currentGroup, splitPagination5Baris]);

  // Daftar Kwitansi untuk dirender (1 jika Gabung, N jika Pisah)
  const kwitansiItems: { noKwitansi: string; invoices: InvoiceRecord[]; total: number }[] =
    useMemo(() => {
      if (!currentGroup || currentAturanKwitansi === 'Tidak Wajib') return [];
      if (currentAturanKwitansi === 'Gabung') {
        const total = currentGroup.invoices.reduce((s, i) => s + i.nominal, 0);
        return [
          {
            noKwitansi: previewDaftarNoKwitansi[0] || 'KW/DEE/DRAFT',
            invoices: currentGroup.invoices,
            total,
          },
        ];
      }
      return currentGroup.invoices.map((inv, idx) => ({
        noKwitansi: previewDaftarNoKwitansi[idx] || `KW/DEE/DRAFT-${idx + 1}`,
        invoices: [inv],
        total: inv.nominal,
      }));
    }, [currentGroup, currentAturanKwitansi, previewDaftarNoKwitansi]);

  // Konfirmasi Cetak & Kunci Nomor Permanen ke Faktur
  const handleConfirmAndLockNumbers = () => {
    if (!currentGroup) return;
    const nowIso = new Date().toISOString();
    let nextCounterTT = settings.counterTT;
    let nextCounterKW = settings.counterKwitansi;

    let finalNoTT = previewNoTT;
    if (!(modeReuseNomorLama && existingTTNumber)) {
      finalNoTT = formatNomorDokumen('TT/DEE', nextCounterTT, tanggalCetak);
      nextCounterTT++;
    }

    const updatedInvoices: InvoiceRecord[] = currentGroup.invoices.map((inv, idx) => {
      let assignedKW: string | undefined = inv.noKwitansi;
      if (currentAturanKwitansi === 'Gabung') {
        if (modeReuseNomorLama && existingKWNumbers.length > 0) {
          assignedKW = existingKWNumbers[0];
        } else {
          if (idx === 0) {
            assignedKW = formatNomorDokumen(
              settings.prefixKwitansi,
              nextCounterKW,
              tanggalCetak
            );
            nextCounterKW++;
          } else {
            assignedKW = formatNomorDokumen(
              settings.prefixKwitansi,
              nextCounterKW - 1,
              tanggalCetak
            );
          }
        }
      } else if (currentAturanKwitansi === 'Pisah') {
        if (modeReuseNomorLama && inv.noKwitansi) {
          assignedKW = inv.noKwitansi;
        } else {
          assignedKW = formatNomorDokumen(
            settings.prefixKwitansi,
            nextCounterKW,
            tanggalCetak
          );
          nextCounterKW++;
        }
      }

      return {
        ...inv,
        noTandaTerima: finalNoTT,
        noKwitansi: currentAturanKwitansi === 'Tidak Wajib' ? inv.noKwitansi : assignedKW,
        timeline: [
          ...inv.timeline,
          {
            timestamp: nowIso,
            aksi: `Cetak Dokumen TT (${finalNoTT})${
              assignedKW && currentAturanKwitansi !== 'Tidak Wajib' ? ` & KW (${assignedKW})` : ''
            }`,
          },
        ],
      };
    });

    onUpdateInvoices(updatedInvoices);
    onUpdateSettings({
      ...settings,
      counterTT: nextCounterTT,
      counterKwitansi: nextCounterKW,
    });

    showToast(
      `Nomor ${finalNoTT} ${
        currentAturanKwitansi !== 'Tidak Wajib' ? '& Kwitansi ' : ''
      }dikunci permanen pada ${updatedInvoices.length} faktur.`
    );
  };

  // Raw Text ESC/P Preview & Download
  const rawEscpPreviewText = useMemo(() => {
    if (!currentGroup) return '';
    const pages: string[] = [];
    tandaTerimaPages.forEach((pageInvs) => {
      pages.push(
        generateEscpTandaTerima({
          namaPelanggan: currentGroup.namaPelanggan,
          noTandaTerima: previewNoTT,
          keterangan: currentKeterangan,
          invoices: pageInvs,
          settings,
          includeEscBytes: false,
        })
      );
    });
    kwitansiItems.forEach((kw) => {
      pages.push(
        generateEscpKwitansi({
          namaPelanggan: currentGroup.namaPelanggan,
          noKwitansi: kw.noKwitansi,
          invoices: kw.invoices,
          settings,
          tanggalCetakYmd: tanggalCetak,
          includeEscBytes: false,
        })
      );
    });
    return buildCompleteEscpPayload(
      pages,
      settings.printerKalibrasi.ukuranKertas,
      false
    );
  }, [
    currentGroup,
    tandaTerimaPages,
    kwitansiItems,
    previewNoTT,
    currentKeterangan,
    settings,
    tanggalCetak,
  ]);

  const handleDownloadEscpPrn = () => {
    if (!currentGroup) return;
    handleConfirmAndLockNumbers();
    const pages: string[] = [];
    tandaTerimaPages.forEach((pageInvs) => {
      pages.push(
        generateEscpTandaTerima({
          namaPelanggan: currentGroup.namaPelanggan,
          noTandaTerima: previewNoTT,
          keterangan: currentKeterangan,
          invoices: pageInvs,
          settings,
          includeEscBytes: true,
        })
      );
    });
    kwitansiItems.forEach((kw) => {
      pages.push(
        generateEscpKwitansi({
          namaPelanggan: currentGroup.namaPelanggan,
          noKwitansi: kw.noKwitansi,
          invoices: kw.invoices,
          settings,
          tanggalCetakYmd: tanggalCetak,
          includeEscBytes: true,
        })
      );
    });

    const binaryPayload = buildCompleteEscpPayload(
      pages,
      settings.printerKalibrasi.ukuranKertas,
      true
    );

    const bytes = new Uint8Array(binaryPayload.length);
    for (let i = 0; i < binaryPayload.length; i++) {
      bytes[i] = binaryPayload.charCodeAt(i) & 0xff;
    }

    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const cleanName = currentGroup.namaPelanggan.replace(/[^a-zA-Z0-9]/g, '_');
    a.href = url;
    a.download = `LX300_${cleanName}_${tanggalCetak}.prn`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('File .prn (Epson ESC/P 80 Kolom + Form Feed) berhasil diunduh.');
  };

  // Upload PDF Lampiran untuk PDF Bundler
  const handleUploadAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newAtts: UploadedPdfAttachment[] = [];
    const newOrders: BundleOrderItem[] = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const buf = await f.arrayBuffer();
      const attId = `att-${Date.now()}-${i}`;
      newAtts.push({
        id: attId,
        name: f.name,
        size: f.size,
        bytes: new Uint8Array(buf),
      });
      newOrders.push({
        id: `ord-${attId}`,
        type: 'ATTACHMENT',
        label: `Lampiran PDF: ${f.name}`,
        enabled: true,
        attachmentId: attId,
      });
    }

    setAttachments((prev) => [...prev, ...newAtts]);
    setOrderItems((prev) => [...prev, ...newOrders]);
    e.target.value = '';
    showToast(`${newAtts.length} file PDF lampiran berhasil ditambahkan ke antrean bundle.`);
  };

  const moveOrderItem = (index: number, direction: -1 | 1) => {
    setOrderItems((prev) => {
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return next;
    });
  };

  const removeOrderItem = (item: BundleOrderItem) => {
    if (item.type !== 'ATTACHMENT') return;
    setOrderItems((prev) => prev.filter((o) => o.id !== item.id));
    if (item.attachmentId) {
      setAttachments((prev) => prev.filter((a) => a.id !== item.attachmentId));
    }
  };

  const handleGeneratePdfBundle = async () => {
    if (!currentGroup) return;
    setIsGeneratingPdf(true);
    try {
      handleConfirmAndLockNumbers();
      const mergedBytes = await generateMergedPdfBundle({
        namaPelanggan: currentGroup.namaPelanggan,
        noTandaTerima: previewNoTT,
        keteranganTT: currentKeterangan,
        aturanKwitansi: currentAturanKwitansi,
        daftarNoKwitansi: previewDaftarNoKwitansi,
        invoices: currentGroup.invoices,
        settings,
        tanggalCetakYmd: tanggalCetak,
        orderItems,
        attachments,
      });

      const blob = new Blob([mergedBytes as unknown as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const cleanName = currentGroup.namaPelanggan.replace(/[^a-zA-Z0-9]/g, '_');
      const cleanDate = tanggalCetak.replace(/-/g, '');
      a.href = url;
      a.download = `${cleanName}_${cleanDate}_BundleTF.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Paket PDF ${cleanName}_${cleanDate}_BundleTF.pdf berhasil diunduh!`);
    } catch (err) {
      console.error(err);
      showToast('Terjadi kesalahan saat membuat bundel PDF.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const toggleGroupSelection = (group: CustomerGroup) => {
    const allInGroupSelected = group.invoices.every((i) => selectedIds.has(i.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allInGroupSelected) {
        group.invoices.forEach((i) => next.delete(i.id));
      } else {
        group.invoices.forEach((i) => next.add(i.id));
      }
      return next;
    });
    setActiveGroupCustomer(group.namaPelanggan);
  };

  const adaMaterai = useMemo(
    () => kwitansiItems.some((k) => k.total > 5_000_000),
    [kwitansiItems]
  );

  return (
    <div className="space-y-5">
      {/* Top Info Bar (No-Print) */}
      <div className="bg-white p-4 border border-slate-200 rounded-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Generator Tanda Terima, Kwitansi & PDF Bundler (Epson LX-300+II)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Otomasi Terbilang Rupiah, Deteksi Materai &gt;Rp 5 Juta, Kalibrasi Sobekan Kertas PRS 5.5&quot; / 11&quot;, Raw ESC/P 80 Kolom &amp; Gabung PDF Client-Side
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleConfirmAndLockNumbers}
            disabled={!currentGroup}
            className="px-3.5 py-2 text-xs font-semibold text-slate-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <Lock className="w-3.5 h-3.5" />
            Konfirmasi & Simpan Nomor ke Faktur
          </button>

          <button
            onClick={() => {
              handleConfirmAndLockNumbers();
              setTimeout(() => window.print(), 100);
            }}
            disabled={!currentGroup}
            className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            Cetak ke Epson LX-300+II Sekarang
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 flex items-center gap-2 no-print">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {toastMsg}
        </div>
      )}

      {/* 2 Kolom Kerja: Kiri (Pemilihan Faktur per Pelanggan) & Kanan (Live Preview & Dual Output Engine) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start no-print">
        {/* KOLOM KIRI: Daftar Faktur Dikelompokkan per Pelanggan (4 Kolom) */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col max-h-[820px]">
          <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-900">
                1. Pilih Faktur per Pelanggan ({selectedIds.size} Terpilih)
              </h2>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="text-[11px] text-slate-600 hover:text-slate-900 underline"
              >
                Reset Pilihan
              </button>
            </div>
            <input
              type="text"
              value={filterSearchLeft}
              onChange={(e) => setFilterSearchLeft(e.target.value)}
              placeholder="Cari nama PT atau nomor faktur..."
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div className="divide-y divide-slate-200 overflow-y-auto flex-1">
            {allGroups.map((grp) => {
              const selectedCount = grp.invoices.filter((i) => selectedIds.has(i.id)).length;
              const isAllSelected = selectedCount === grp.invoices.length;
              const isCurrentPreview = currentGroup?.namaPelanggan === grp.namaPelanggan;

              return (
                <div
                  key={grp.namaPelanggan}
                  className={`p-3.5 transition-colors ${
                    isCurrentPreview ? 'bg-slate-100/90' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={isAllSelected}
                        onChange={() => toggleGroupSelection(grp)}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {grp.namaPelanggan}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {grp.invoices.length} Faktur · Kwitansi Default:{' '}
                          <span className="font-semibold text-slate-700">
                            {grp.customer?.aturanKwitansi || 'Gabung'}
                          </span>
                        </div>
                      </div>
                    </label>

                    {selectedCount > 0 && (
                      <button
                        onClick={() => setActiveGroupCustomer(grp.namaPelanggan)}
                        className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                          isCurrentPreview
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                        }`}
                      >
                        Pratinjau ({selectedCount})
                      </button>
                    )}
                  </div>

                  {/* Daftar Faktur di dalam Pelanggan */}
                  <div className="mt-2 pl-5 space-y-1">
                    {grp.invoices.map((inv) => {
                      const checked = selectedIds.has(inv.id);
                      return (
                        <label
                          key={inv.id}
                          className="flex items-center justify-between text-xs py-1 px-2 rounded hover:bg-white cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(inv.id)) next.delete(inv.id);
                                  else next.add(inv.id);
                                  return next;
                                });
                                setActiveGroupCustomer(grp.namaPelanggan);
                              }}
                              className="rounded border-slate-300"
                            />
                            <span className="font-mono font-medium text-slate-800 tabular-nums">
                              {inv.noFaktur}
                            </span>
                            <span className="text-[11px] text-slate-400 font-mono">
                              ({formatTanggalIndo(inv.tglFaktur)})
                            </span>
                          </div>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatRupiah(inv.nominal)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* KOLOM KANAN: Pengaturan Dokumen & 3 Tab Output Engine (8 Kolom) */}
        <div className="xl:col-span-8 space-y-4">
          {!currentGroup ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-xs text-slate-500">
              Silakan centang minimal 1 faktur di panel kiri untuk melihat pratinjau Tanda Terima & Kwitansi.
            </div>
          ) : (
            <>
              {/* Panel Konfigurasi Pelanggan Aktif */}
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <div className="text-[11px] text-slate-500 font-medium">
                      Sedang Menampilkan Paket Dokumen Pelanggan:
                    </div>
                    <h2 className="text-base font-bold text-slate-900">
                      {currentGroup.namaPelanggan} ({currentGroup.invoices.length} Faktur)
                    </h2>
                  </div>

                  {/* Pilihan Pelanggan jika > 1 PT dicentang */}
                  {selectedGroups.length > 1 && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-500">Ganti PT:</span>
                      <select
                        value={currentGroup.namaPelanggan}
                        onChange={(e) => setActiveGroupCustomer(e.target.value)}
                        className="px-2.5 py-1.5 bg-slate-100 border border-slate-300 rounded-md font-semibold text-slate-900"
                      >
                        {selectedGroups.map((g) => (
                          <option key={g.namaPelanggan} value={g.namaPelanggan}>
                            {g.namaPelanggan} ({g.invoices.length} Faktur)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Baris Kontrol Aturan Kwitansi, Keterangan TT, Tanggal & Penomoran */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Mode Kwitansi Pelanggan
                    </label>
                    <select
                      value={currentAturanKwitansi}
                      onChange={(e) =>
                        setOverrideAturanKwitansi((prev) => ({
                          ...prev,
                          [currentGroup.namaPelanggan]: e.target.value as AturanKwitansi,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-semibold text-slate-900"
                    >
                      <option value="Gabung">Kwitansi Gabung (1 Kwitansi Semua Faktur)</option>
                      <option value="Pisah">Kwitansi Pisah 1-on-1 (1 Faktur = 1 Kwitansi)</option>
                      <option value="Tidak Wajib">Tanpa Kwitansi (Hanya Tanda Terima)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Keterangan Tanda Terima (Opsional)
                    </label>
                    <input
                      type="text"
                      value={currentKeterangan}
                      onChange={(e) =>
                        setKeteranganPerPelanggan((prev) => ({
                          ...prev,
                          [currentGroup.namaPelanggan]: e.target.value,
                        }))
                      }
                      placeholder="Contoh: Tukar Faktur Reguler / Antar Faktur Lunas"
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Tanggal Cetak Kwitansi
                    </label>
                    <input
                      type="date"
                      value={tanggalCetak}
                      onChange={(e) => setTanggalCetak(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md font-mono text-slate-900"
                    />
                  </div>
                </div>

                {/* Indikator Nomor, Cetak Ulang, Materai & Pagination > 5 Baris */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-slate-700">
                      No. TT: <strong className="text-slate-900">{previewNoTT}</strong>
                    </span>
                    {currentAturanKwitansi !== 'Tidak Wajib' && (
                      <span className="font-mono text-slate-700">
                        No. KW:{' '}
                        <strong className="text-slate-900">
                          {previewDaftarNoKwitansi.join(', ')}
                        </strong>
                      </span>
                    )}
                    {adaMaterai && (
                      <span className="inline-flex items-center gap-1 font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                        Nominal &gt; Rp 5 Juta: Wajib Materai Rp 10.000
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    {(existingTTNumber || existingKWNumbers.length > 0) && (
                      <label className="inline-flex items-center gap-1.5 font-semibold text-amber-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={modeReuseNomorLama}
                          onChange={(e) => setModeReuseNomorLama(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <RefreshCw className="w-3 h-3" />
                        Cetak Ulang (Pakai Nomor Lama)
                      </label>
                    )}

                    {currentGroup.invoices.length > 5 && (
                      <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={splitPagination5Baris}
                          onChange={(e) => setSplitPagination5Baris(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Pecah per 6 Baris (Khusus Form 5.5&quot; Anti Lewat Sobekan)
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* 3 TAB OUTPUT ENGINE */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-100 border-b border-slate-200">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setActiveOutputTab('dotmatrix')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                        activeOutputTab === 'dotmatrix'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Tab 1: Cetak Dot Matrix Browser (LX-300+II)
                    </button>
                    <button
                      onClick={() => setActiveOutputTab('escp')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                        activeOutputTab === 'escp'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      Tab 2: Raw Text ESC/P (80 Kolom .PRN)
                    </button>
                    <button
                      onClick={() => setActiveOutputTab('pdf')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                        activeOutputTab === 'pdf'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Tab 3: PDF Bundler Digital (pdf-lib)
                    </button>
                  </div>
                </div>

                {/* ISI TAB 1: CETAK DOT MATRIX BROWSER + KALIBRASI FISIK LX-300+II */}
                {activeOutputTab === 'dotmatrix' && (
                  <div className="p-4 space-y-4">
                    {/* Panel Kalibrasi Fisik LX-300+II */}
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Sliders className="w-3.5 h-3.5" />
                          Kalibrasi Posisi Kertas Continuous Form Epson LX-300+II
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.printerKalibrasi.tampilkanLogoDotMatrix}
                            onChange={(e) =>
                              onUpdateSettings({
                                ...settings,
                                printerKalibrasi: {
                                  ...settings.printerKalibrasi,
                                  tampilkanLogoDotMatrix: e.target.checked,
                                },
                              })
                            }
                            className="rounded border-slate-300"
                          />
                          Tampilkan Logo Header (Off = Cetak Lebih Cepat & Hemat Pita)
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                        <div>
                          <label className="block text-slate-600 font-medium mb-1">
                            Ukuran Kertas Continuous Form
                          </label>
                          <select
                            value={settings.printerKalibrasi.ukuranKertas}
                            onChange={(e) =>
                              onUpdateSettings({
                                ...settings,
                                printerKalibrasi: {
                                  ...settings.printerKalibrasi,
                                  ukuranKertas: e.target.value as 'PRS_5_5' | 'FULL_11' | 'A4',
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-semibold"
                          >
                            <option value="PRS_5_5">
                              Continuous Form PRS / Half-Letter (9.5&quot; x 5.5&quot;)
                            </option>
                            <option value="FULL_11">
                              Continuous Form Utuh (9.5&quot; x 11&quot; - TT Atas, KW Bawah)
                            </option>
                            <option value="A4">Kertas A4 Standar</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-slate-600 font-medium mb-1">
                            Offset Atas (Geser Vertikal):{' '}
                            <span className="font-mono font-bold text-slate-900">
                              {settings.printerKalibrasi.offsetAtasMm} mm
                            </span>
                          </label>
                          <input
                            type="range"
                            min={-15}
                            max={15}
                            step={1}
                            value={settings.printerKalibrasi.offsetAtasMm}
                            onChange={(e) =>
                              onUpdateSettings({
                                ...settings,
                                printerKalibrasi: {
                                  ...settings.printerKalibrasi,
                                  offsetAtasMm: Number(e.target.value),
                                },
                              })
                            }
                            className="w-full"
                          />
                        </div>

                        <div>
                          <label className="block text-slate-600 font-medium mb-1">
                            Offset Kiri (Geser Horizontal):{' '}
                            <span className="font-mono font-bold text-slate-900">
                              {settings.printerKalibrasi.offsetKiriMm} mm
                            </span>
                          </label>
                          <input
                            type="range"
                            min={-15}
                            max={15}
                            step={1}
                            value={settings.printerKalibrasi.offsetKiriMm}
                            onChange={(e) =>
                              onUpdateSettings({
                                ...settings,
                                printerKalibrasi: {
                                  ...settings.printerKalibrasi,
                                  offsetKiriMm: Number(e.target.value),
                                },
                              })
                            }
                            className="w-full"
                          />
                        </div>
                      </div>
                    </div>

                    {/* PRATINJAU VISUAL DOT MATRIX (HITAM MURNI, COURIER NEW) */}
                    <div className="bg-slate-200/70 p-4 rounded-lg overflow-x-auto space-y-6">
                      {tandaTerimaPages.map((pageInvs, pageIdx) => (
                        <div
                          key={`tt-preview-${pageIdx}`}
                          className="dot-matrix-sheet bg-white mx-auto border border-slate-400 p-6 max-w-[780px] shadow-xs"
                        >
                          <div className="text-[10px] text-right mb-1 font-mono">
                            [SOBEKAN TANDA TERIMA {tandaTerimaPages.length > 1 ? `HAL ${pageIdx + 1}/${tandaTerimaPages.length}` : ''} — {settings.printerKalibrasi.ukuranKertas}]
                          </div>
                          <TandaTerimaSheetView
                            namaPelanggan={currentGroup.namaPelanggan}
                            noTandaTerima={previewNoTT}
                            keterangan={currentKeterangan}
                            invoices={pageInvs}
                            totalAllInvoices={currentGroup.invoices.reduce(
                              (s, i) => s + i.nominal,
                              0
                            )}
                            settings={settings}
                            startIndex={pageIdx * 6}
                            showLogo={settings.printerKalibrasi.tampilkanLogoDotMatrix}
                          />
                        </div>
                      ))}

                      {kwitansiItems.map((kw, kwIdx) => (
                        <div
                          key={`kw-preview-${kwIdx}`}
                          className="dot-matrix-sheet bg-white mx-auto border border-slate-400 p-6 max-w-[780px] shadow-xs"
                        >
                          <div className="text-[10px] text-right mb-1 font-mono">
                            [SOBEKAN KWITANSI {kwitansiItems.length > 1 ? `${kwIdx + 1}/${kwitansiItems.length}` : ''} — {settings.printerKalibrasi.ukuranKertas}]
                          </div>
                          <KwitansiSheetView
                            namaPelanggan={currentGroup.namaPelanggan}
                            noKwitansi={kw.noKwitansi}
                            invoices={kw.invoices}
                            settings={settings}
                            tanggalCetakYmd={tanggalCetak}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ISI TAB 2: RAW TEXT ESC/P 80 KOLOM (300+ CPS) */}
                {activeOutputTab === 'escp' && (
                  <div className="p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3.5 border border-slate-200 rounded-lg">
                      <div className="text-xs text-slate-700">
                        <div className="font-bold text-slate-900">
                          Mode Raw Text ESC/P (80 Kolom Murni + Kode Kontrol Epson LX-300+II)
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Menyertakan byte <code className="font-mono bg-slate-200 px-1 rounded">\x1B\x40</code> (Init),{' '}
                          <code className="font-mono bg-slate-200 px-1 rounded">
                            {settings.printerKalibrasi.ukuranKertas === 'PRS_5_5'
                              ? '\\x1B\\x43\\x21 (33 Baris / 5.5")'
                              : '\\x1B\\x43\\x42 (66 Baris / 11")'}
                          </code>
                          , Bold On/Off, dan <code className="font-mono bg-slate-200 px-1 rounded">\x0C</code> (Form Feed Auto Tear-Off).
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={async () => {
                            await navigator.clipboard.writeText(rawEscpPreviewText);
                            showToast('Teks 80 Kolom berhasil disalin ke clipboard.');
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 flex items-center gap-1.5"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Salin Teks 80 Kolom
                        </button>
                        <button
                          onClick={handleDownloadEscpPrn}
                          className="px-3.5 py-1.5 text-xs font-bold text-white bg-slate-900 rounded-md hover:bg-slate-800 flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Unduh File .PRN (ESC/P)
                        </button>
                      </div>
                    </div>

                    <pre className="p-4 bg-slate-950 text-emerald-400 font-mono text-xs rounded-lg overflow-x-auto leading-snug">
                      {rawEscpPreviewText}
                    </pre>

                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 font-mono">
                      Tip Kirim Langsung di Windows CMD:{' '}
                      <strong className="text-slate-900">
                        copy /b LX300_{currentGroup.namaPelanggan.replace(/[^a-zA-Z0-9]/g, '_')}_{tanggalCetak}.prn \\localhost\LX300
                      </strong>
                    </div>
                  </div>
                )}

                {/* ISI TAB 3: PDF BUNDLER DIGITAL (pdf-lib) */}
                {activeOutputTab === 'pdf' && (
                  <div className="p-5 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Penggabung Paket PDF Tukar Faktur (100% Client-Side dengan pdf-lib)
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Otomatis membuat halaman Tanda Terima & Kwitansi vector PDF bersih lalu menggabungkannya dengan PDF Invoice, Faktur Pajak, PO, dan BTB.
                        </p>
                      </div>

                      <button
                        onClick={handleGeneratePdfBundle}
                        disabled={isGeneratingPdf}
                        className="px-4 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
                      >
                        <Download className="w-4 h-4" />
                        {isGeneratingPdf
                          ? 'Sedang Menggabungkan PDF...'
                          : 'Gabung & Unduh 1 File PDF'}
                      </button>
                    </div>

                    {/* Area Upload Lampiran PDF */}
                    <label className="block border-2 border-dashed border-slate-300 hover:border-slate-500 bg-slate-50 rounded-lg p-6 text-center cursor-pointer transition-colors">
                      <Upload className="w-6 h-6 text-slate-500 mx-auto mb-2" />
                      <div className="text-xs font-bold text-slate-800">
                        Klik atau Tarik File PDF Lampiran ke Sini (Bisa Banyak File Sekaligus)
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Unggah PDF Sales Invoice, Faktur Pajak (E-Faktur), PO, atau BTB untuk digabung bersama Tanda Terima & Kwitansi
                      </div>
                      <input
                        type="file"
                        accept="application/pdf"
                        multiple
                        onChange={handleUploadAttachments}
                        className="hidden"
                      />
                    </label>

                    {/* Daftar Urutan Halaman Interaktif */}
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-800">
                        Urutan Halaman Paket PDF (Gunakan Panah Naik/Turun untuk Mengatur Urutan):
                      </div>
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                        {orderItems.map((item, idx) => (
                          <div
                            key={item.id}
                            className="p-3 flex items-center justify-between gap-3 text-xs"
                          >
                            <label className="flex items-center gap-2.5 cursor-pointer font-medium text-slate-900">
                              <input
                                type="checkbox"
                                checked={item.enabled}
                                onChange={(e) =>
                                  setOrderItems((prev) =>
                                    prev.map((o) =>
                                      o.id === item.id ? { ...o, enabled: e.target.checked } : o
                                    )
                                  )
                                }
                                className="rounded border-slate-300"
                              />
                              <span className="font-mono text-slate-400">#{idx + 1}</span>
                              <span>{item.label}</span>
                            </label>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => moveOrderItem(idx, -1)}
                                disabled={idx === 0}
                                className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                                title="Geser Naik"
                              >
                                <ArrowUp className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveOrderItem(idx, 1)}
                                disabled={idx === orderItems.length - 1}
                                className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                                title="Geser Turun"
                              >
                                <ArrowDown className="w-4 h-4" />
                              </button>
                              {item.type === 'ATTACHMENT' && (
                                <button
                                  type="button"
                                  onClick={() => removeOrderItem(item)}
                                  className="p-1 text-rose-600 hover:text-rose-800 ml-1"
                                  title="Hapus Lampiran"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* AREA KHUSUS CETAK FISIK BROWSER (@media print) UNTUK EPSON LX-300+II */}
      {currentGroup && (
        <div
          className="hidden print-only-root dot-matrix-sheet"
          style={{
            paddingTop: `${Math.max(0, settings.printerKalibrasi.offsetAtasMm)}mm`,
            paddingLeft: `${Math.max(0, settings.printerKalibrasi.offsetKiriMm)}mm`,
          }}
        >
          {settings.printerKalibrasi.ukuranKertas === 'FULL_11' ? (
            /* Mode Kertas Utuh 9.5" x 11": TT di separuh atas, garis potong di tengah, Kwitansi di separuh bawah */
            <div className="space-y-6 p-4">
              {tandaTerimaPages.map((pageInvs, idx) => (
                <div key={`print-full-tt-${idx}`}>
                  <TandaTerimaSheetView
                    namaPelanggan={currentGroup.namaPelanggan}
                    noTandaTerima={previewNoTT}
                    keterangan={currentKeterangan}
                    invoices={pageInvs}
                    totalAllInvoices={currentGroup.invoices.reduce((s, i) => s + i.nominal, 0)}
                    settings={settings}
                    startIndex={idx * 6}
                    showLogo={settings.printerKalibrasi.tampilkanLogoDotMatrix}
                  />
                </div>
              ))}
              {kwitansiItems.length > 0 && (
                <>
                  <div className="border-t border-dashed border-black my-4 text-center text-[10px]">
                    --- GARIS POTONG / SOBEKAN TENGAH (5.5 INCI) ---
                  </div>
                  {kwitansiItems.map((kw, idx) => (
                    <div key={`print-full-kw-${idx}`} className="mt-4">
                      <KwitansiSheetView
                        namaPelanggan={currentGroup.namaPelanggan}
                        noKwitansi={kw.noKwitansi}
                        invoices={kw.invoices}
                        settings={settings}
                        tanggalCetakYmd={tanggalCetak}
                      />
                    </div>
                  ))}
                </>
              )}
            </div>
          ) : (
            /* Mode Continuous Form PRS / Half-Letter 5.5": Setiap dokumen dipaksa page-break-after: always tepat per 5.5 inci */
            <>
              {tandaTerimaPages.map((pageInvs, idx) => (
                <div
                  key={`print-prs-tt-${idx}`}
                  className="print-page-break p-4"
                  style={{ minHeight: '136mm' }}
                >
                  <TandaTerimaSheetView
                    namaPelanggan={currentGroup.namaPelanggan}
                    noTandaTerima={previewNoTT}
                    keterangan={currentKeterangan}
                    invoices={pageInvs}
                    totalAllInvoices={currentGroup.invoices.reduce((s, i) => s + i.nominal, 0)}
                    settings={settings}
                    startIndex={idx * 6}
                    showLogo={settings.printerKalibrasi.tampilkanLogoDotMatrix}
                  />
                </div>
              ))}
              {kwitansiItems.map((kw, idx) => (
                <div
                  key={`print-prs-kw-${idx}`}
                  className="print-page-break p-4"
                  style={{ minHeight: '136mm' }}
                >
                  <KwitansiSheetView
                    namaPelanggan={currentGroup.namaPelanggan}
                    noKwitansi={kw.noKwitansi}
                    invoices={kw.invoices}
                    settings={settings}
                    tanggalCetakYmd={tanggalCetak}
                  />
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * SUB-KOMPONEN LAYOUT STANDAR PERUSAHAAN: TANDA TERIMA & KWITANSI
 * ============================================================================ */

interface TandaTerimaSheetViewProps {
  namaPelanggan: string;
  noTandaTerima: string;
  keterangan?: string;
  invoices: InvoiceRecord[];
  totalAllInvoices: number;
  settings: AppSettings;
  startIndex: number;
  showLogo: boolean;
}

const TandaTerimaSheetView: React.FC<TandaTerimaSheetViewProps> = ({
  namaPelanggan,
  noTandaTerima,
  keterangan,
  invoices,
  totalAllInvoices,
  settings,
  startIndex,
  showLogo,
}) => {
  const minRows = Math.max(5, invoices.length);

  return (
    <div className="border-2 border-black p-4 text-xs">
      {/* Baris Header: Kiri (Logo perusahaan opsional), Kanan (PT. DAGSAP ENDURA EATORE & Tanda Terima) */}
      <div className="flex items-start justify-between border-b border-black pb-2.5 mb-2.5">
        <div>
          {showLogo && (
            settings.logoBase64 ? (
              <img
                src={settings.logoBase64}
                alt="Logo PT. Dagsap Endura Eatore"
                className="h-10 object-contain"
              />
            ) : (
              <div className="border border-black px-2.5 py-1 font-bold text-xs inline-block">
                DAGSAP ENDURA
              </div>
            )
          )}
          <div className="text-[11px] font-mono mt-1">No. TT : {noTandaTerima}</div>
        </div>

        <div className="text-right">
          <div className="text-base font-bold tracking-tight uppercase">
            {settings.namaPerusahaan}
          </div>
          <div className="text-sm font-bold mt-0.5">Tanda Terima</div>
        </div>
      </div>

      {/* Blok Info (rata kiri rapi dengan titik dua sejajar) */}
      <table className="w-full text-xs mb-2.5">
        <tbody>
          <tr>
            <td className="py-0.5 w-36 font-medium">Telah Terima Dari</td>
            <td className="py-0.5 w-3">:</td>
            <td className="py-0.5 font-semibold">{settings.telahTerimaDari}</td>
          </tr>
          <tr>
            <td className="py-0.5 font-medium">Untuk Finance</td>
            <td className="py-0.5">:</td>
            <td className="py-0.5 font-bold uppercase">{namaPelanggan}</td>
          </tr>
          <tr>
            <td className="py-0.5 font-medium">Keterangan</td>
            <td className="py-0.5">:</td>
            <td className="py-0.5">{keterangan || '-'}</td>
          </tr>
        </tbody>
      </table>

      {/* Tabel Berbingkai Penuh: No. | Tgl | No Faktur | Nilai Faktur */}
      <table className="w-full border-collapse border border-black text-xs">
        <thead>
          <tr className="border-b border-black">
            <th className="border border-black py-1 px-2 text-left w-10">No.</th>
            <th className="border border-black py-1 px-2 text-left w-28">Tgl</th>
            <th className="border border-black py-1 px-2 text-left">No Faktur</th>
            <th className="border border-black py-1 px-2 text-right w-40">Nilai Faktur</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: minRows }).map((_, idx) => {
            const inv = invoices[idx];
            return (
              <tr key={idx} className="border-b border-black h-6">
                <td className="border border-black py-0.5 px-2 font-mono">
                  {startIndex + idx + 1}.
                </td>
                <td className="border border-black py-0.5 px-2 font-mono">
                  {inv ? formatTanggalIndo(inv.tglFaktur) : ''}
                </td>
                <td className="border border-black py-0.5 px-2 font-mono font-semibold">
                  {inv ? inv.noFaktur : ''}
                </td>
                <td className="border border-black py-0.5 px-2 text-right font-mono tabular-nums">
                  {inv ? formatRupiah(inv.nominal) : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="font-bold">
            <td colSpan={3} className="border border-black py-1 px-2 text-right">
              TOTAL :
            </td>
            <td className="border border-black py-1 px-2 text-right font-mono tabular-nums">
              {formatRupiah(totalAllInvoices)}
            </td>
          </tr>
        </tfoot>
      </table>

      {/* Area Tanda Tangan Sejajar Kiri-Kanan */}
      <div className="grid grid-cols-2 gap-6 mt-3 text-center text-xs">
        <div>
          <div className="font-bold underline">Menyerahkan</div>
          <div className="h-12"></div>
          <div>(...........................)</div>
        </div>
        <div>
          <div className="font-bold underline">Penerima</div>
          <div className="h-12"></div>
          <div>(...........................)</div>
        </div>
      </div>

      {/* Baris Footer Miring Tebal */}
      <div className="mt-2 pt-1.5 border-t border-black font-bold italic text-[11px]">
        Note : Tanda terima harap di / E-mail : {settings.emailFooterTT}
      </div>
    </div>
  );
};

interface KwitansiSheetViewProps {
  namaPelanggan: string;
  noKwitansi: string;
  invoices: InvoiceRecord[];
  settings: AppSettings;
  tanggalCetakYmd: string;
}

const KwitansiSheetView: React.FC<KwitansiSheetViewProps> = ({
  namaPelanggan,
  noKwitansi,
  invoices,
  settings,
  tanggalCetakYmd,
}) => {
  const total = invoices.reduce((s, i) => s + i.nominal, 0);
  const hasilTerbilang = terbilang(total);
  const daftarNoFaktur = invoices.map((i) => i.noFaktur).join(', ');
  const wajibMaterai = total > 5_000_000;

  return (
    <div className="border-2 border-black p-4 text-xs">
      {/* Header Kwitansi */}
      <div className="flex items-start justify-between border-b border-black pb-2 mb-3">
        <div>
          <div className="text-sm font-bold uppercase">{settings.namaPerusahaan}</div>
          <div className="text-base font-bold tracking-widest mt-0.5">KWITANSI</div>
        </div>
        <div className="text-right font-mono">
          <div className="text-xs font-bold">No. : {noKwitansi}</div>
        </div>
      </div>

      {/* Isi Terstruktur */}
      <table className="w-full text-xs mb-4">
        <tbody>
          <tr>
            <td className="py-1 w-36 font-medium align-top">Sudah Terima Dari</td>
            <td className="py-1 w-3 align-top">:</td>
            <td className="py-1 font-bold uppercase">{namaPelanggan}</td>
          </tr>
          <tr>
            <td className="py-1 font-medium align-top">Banyaknya Uang</td>
            <td className="py-1 align-top">:</td>
            <td className="py-1 font-bold italic border border-black px-2">
              # {hasilTerbilang} #
            </td>
          </tr>
          <tr>
            <td className="py-1 font-medium align-top">Untuk Pembayaran</td>
            <td className="py-1 align-top">:</td>
            <td className="py-1">
              Pembayaran Invoice / Faktur No. :{' '}
              <span className="font-mono font-bold">{daftarNoFaktur}</span>
            </td>
          </tr>
        </tbody>
      </table>

      {/* Bawah Kiri (Jumlah) & Bawah Kanan (Kota, Tanggal, Materai, TTD) */}
      <div className="flex items-end justify-between gap-4 pt-2 border-t border-black">
        <div className="border-2 border-black px-3.5 py-2 font-bold text-sm font-mono tabular-nums">
          Jumlah : {formatRupiah(total)}
        </div>

        <div className="text-center min-w-[180px]">
          <div>
            {settings.kotaKwitansi}, {formatTanggalIndo(tanggalCetakYmd)}
          </div>
          <div className="my-2 flex items-center justify-center h-14">
            {wajibMaterai && (
              <div className="border border-dashed border-black px-3 py-2 text-[10px] font-mono">
                Materai Rp 10.000
              </div>
            )}
          </div>
          <div className="font-bold underline">( {settings.penandatanganKwitansi} )</div>
        </div>
      </div>
    </div>
  );
};
