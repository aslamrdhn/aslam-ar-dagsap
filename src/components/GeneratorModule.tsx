import React, { useState, useMemo, useEffect } from 'react';
import {
  Printer,
  FileCode,
  FileSpreadsheet,
  Sliders,
  CheckCircle2,
  Download,
  Copy,
  Upload,
  Trash2,
  ArrowUp,
  ArrowDown,
  FileText,
  Sparkles,
  Check,
  RefreshCw,
  Edit3,
} from 'lucide-react';
import {
  InvoiceRecord,
  CustomerMaster,
  AppSettings,
  AturanKwitansi,
} from '../types';
import {
  formatRupiah,
  formatTanggalIndo,
  terbilang,
  formatNomorDokumen,
  getInfoHariIni,
} from '../utils/terbilang';
import {
  generateEscpTandaTerima,
  generateEscpKwitansi,
  buildCompleteEscpPayload,
} from '../utils/escpGenerator';
import type {
  UploadedPdfAttachment,
  BundleOrderItem,
} from '../utils/pdfBundler';
import {
  copyTextSafe,
  parseSheetNumber,
  issueNumbersFromSheets,
  SheetWriteBackUpdate,
} from '../services/sheetsBridge';

interface GeneratorModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  selectedInvoiceIds: string[];
  onSelectBatch: (ids: string[]) => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  isConnectedToSheets: boolean;
  onCommitPrintNumbersAndWriteBack: (
    updatedInvoices: InvoiceRecord[],
    nextSettings: AppSettings,
    sheetUpdates: SheetWriteBackUpdate[]
  ) => Promise<boolean>;
  onUpdateNominalInline: (invoiceId: string, newNominal: number) => Promise<void>;
  onNotify: (msg: string) => void;
}

interface TandaTerimaGroupPreview {
  id: string;
  noTandaTerima: string;
  namaPelanggan: string;
  invoices: InvoiceRecord[];
  totalNominal: number;
  grandTotalNominal: number;
  tanggal: string;
  halamanKe: number;
  totalHalaman: number;
  keterangan?: string;
}

interface KwitansiGroupPreview {
  id: string;
  noKwitansi: string;
  namaPelanggan: string;
  invoices: InvoiceRecord[];
  totalNominal: number;
  terbilangText: string;
  untukPembayaran: string;
  wajibMaterai: boolean;
  tanggal: string;
}

export const GeneratorModule: React.FC<GeneratorModuleProps> = ({
  invoices,
  customers,
  selectedInvoiceIds,
  onSelectBatch,
  settings,
  onUpdateSettings,
  isConnectedToSheets,
  onCommitPrintNumbersAndWriteBack,
  onUpdateNominalInline,
  onNotify,
}) => {
  const [activeOutputTab, setActiveOutputTab] = useState<
    'dotmatrix' | 'escp' | 'pdf'
  >('dotmatrix');
  const [modeOverrides, setModeOverrides] = useState<
    Record<string, AturanKwitansi>
  >({});
  const [includeTTOverrides, setIncludeTTOverrides] = useState<
    Record<string, boolean>
  >({});
  const [keteranganOverrides, setKeteranganOverrides] = useState<
    Record<string, string>
  >({});
  const [reuseOldNumberOverrides, setReuseOldNumberOverrides] = useState<
    Record<string, boolean>
  >({});
  // Peta nomor yang sudah dikunci untuk sesi cetak ini agar D2 tidak pernah bergeser
  const [lockedNumbersMap, setLockedNumbersMap] = useState<
    Record<string, string>
  >({});

  const [tanggalCetak, setTanggalCetak] = useState<string>(
    getInfoHariIni().ymd
  );
  const [showCalibrator, setShowCalibrator] = useState(false);
  const [isSavingPrint, setIsSavingPrint] = useState(false);

  // Inline nominal editing state inside Left Panel
  const [editingNominalId, setEditingNominalId] = useState<string | null>(null);
  const [editingNominalValue, setEditingNominalValue] = useState<string>('');

  // PDF Bundler state: lampiran diikat per pelanggan agar dokumen Pelanggan A tidak pernah bocor ke Pelanggan B
  const [pdfAttachmentsByCustomer, setPdfAttachmentsByCustomer] = useState<
    Record<string, UploadedPdfAttachment[]>
  >({});
  const [activePdfCustomer, setActivePdfCustomer] = useState<string>('');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const selectedInvoices = useMemo(
    () => invoices.filter((inv) => selectedInvoiceIds.includes(inv.id)),
    [invoices, selectedInvoiceIds]
  );

  // Group selected invoices by customer
  const customerGroups = useMemo(() => {
    const map = new Map<string, InvoiceRecord[]>();
    selectedInvoices.forEach((inv) => {
      const list = map.get(inv.namaPelanggan) || [];
      list.push(inv);
      map.set(inv.namaPelanggan, list);
    });
    return Array.from(map.entries()).map(([namaPelanggan, invs]) => {
      const master = customers.find(
        (c) => c.namaPelanggan.toUpperCase() === namaPelanggan.toUpperCase()
      );
      const defaultMode: AturanKwitansi = master?.aturanKwitansi || 'Gabung';
      const activeMode: AturanKwitansi =
        modeOverrides[namaPelanggan] || defaultMode;
      const includeTT =
        includeTTOverrides[namaPelanggan] !== undefined
          ? includeTTOverrides[namaPelanggan]
          : true;

      // Perbaikan D4: Untuk Mode Gabung, hanya boleh "Pakai Nomor Lama" jika SEMUA faktur di grup ini sudah punya noKwitansi yang SAMA
      const existingKwSet = new Set(
        invs.map((i) => i.noKwitansi).filter(Boolean)
      );
      const allHaveKwitansi = invs.every((i) => Boolean(i.noKwitansi));
      const canReuseGabungKw =
        allHaveKwitansi && existingKwSet.size === 1;
      const hasAnyExistingKwitansi = existingKwSet.size > 0;
      const hasMixedNewAndOld =
        activeMode === 'Gabung' && hasAnyExistingKwitansi && !canReuseGabungKw;

      const defaultReuse =
        activeMode === 'Gabung'
          ? canReuseGabungKw
          : hasAnyExistingKwitansi;

      const reuseOldNumber =
        reuseOldNumberOverrides[namaPelanggan] !== undefined
          ? activeMode === 'Gabung' && !canReuseGabungKw
            ? false
            : reuseOldNumberOverrides[namaPelanggan]
          : defaultReuse;

      return {
        namaPelanggan,
        invoices: invs,
        master,
        activeMode,
        includeTT,
        hasAnyExistingKwitansi,
        canReuseGabungKw,
        hasMixedNewAndOld,
        reuseOldNumber,
      };
    });
  }, [
    selectedInvoices,
    customers,
    modeOverrides,
    includeTTOverrides,
    reuseOldNumberOverrides,
  ]);

  useEffect(() => {
    if (
      customerGroups.length > 0 &&
      !customerGroups.some((c) => c.namaPelanggan === activePdfCustomer)
    ) {
      setActivePdfCustomer(customerGroups[0].namaPelanggan);
    }
  }, [customerGroups, activePdfCustomer]);

  // Build Tanda Terima & Kwitansi print groups with preview or locked numbering
  const {
    tandaTerimaGroups,
    kwitansiGroups,
    newKwKeysToIssue,
    newTTKeysToIssue,
    nextKwCounterAfterPrint,
    nextTTCounterAfterPrint,
  } = useMemo(() => {
    const ttGroups: TandaTerimaGroupPreview[] = [];
    const kwGroups: KwitansiGroupPreview[] = [];
    const kwKeysNeeded: string[] = [];
    const ttKeysNeeded: string[] = [];

    let runningKwCounter = settings.counterKwitansi + 1;
    let runningTTCounter = settings.counterTT + 1;
    const prefix = settings.prefixKwitansi || 'KW/DEE';

    // 5.5" Continuous Form: 6 baris agar tidak meluber ke halaman ke-2 saat dicetak browser
    const maxRowsPerTT =
      settings.printerKalibrasi.ukuranKertas === 'PRS_5_5' ? 6 : 14;

    customerGroups.forEach((cg) => {
      const customKet = keteranganOverrides[cg.namaPelanggan]?.trim();
      const customerGrandTotal = cg.invoices.reduce(
        (s, inv) => s + inv.nominal,
        0
      );

      // 1. Tanda Terima pagination
      if (cg.includeTT) {
        const ttLockKey = `TT_CUST_${cg.namaPelanggan}`;
        const allHaveSameTT =
          cg.invoices.every((i) => Boolean(i.noTandaTerima)) &&
          new Set(cg.invoices.map((i) => i.noTandaTerima)).size === 1;
        const existingTT = allHaveSameTT
          ? cg.invoices[0]?.noTandaTerima
          : undefined;

        let noTT: string;
        if (lockedNumbersMap[ttLockKey]) {
          noTT = lockedNumbersMap[ttLockKey];
        } else if (cg.reuseOldNumber && existingTT) {
          noTT = existingTT;
        } else {
          ttKeysNeeded.push(ttLockKey);
          noTT = formatNomorDokumen('TT/DEE', runningTTCounter++, tanggalCetak);
        }

        const chunks: InvoiceRecord[][] = [];
        for (let i = 0; i < cg.invoices.length; i += maxRowsPerTT) {
          chunks.push(cg.invoices.slice(i, i + maxRowsPerTT));
        }
        chunks.forEach((chunk, idx) => {
          ttGroups.push({
            id: `TT-${cg.namaPelanggan}-${idx + 1}`,
            noTandaTerima: noTT,
            namaPelanggan: cg.namaPelanggan,
            invoices: chunk,
            totalNominal: chunk.reduce((s, inv) => s + inv.nominal, 0),
            grandTotalNominal: customerGrandTotal,
            tanggal: tanggalCetak,
            halamanKe: idx + 1,
            totalHalaman: chunks.length,
            keterangan: customKet,
          });
        });
      }

      // 2. Kwitansi generation based on mode (Gabung / Pisah / Tidak Wajib)
      if (cg.activeMode === 'Gabung') {
        const kwLockKey = `KW_G_${cg.namaPelanggan}`;
        const existingKw = cg.canReuseGabungKw
          ? cg.invoices[0]?.noKwitansi
          : undefined;

        let noKw: string;
        if (lockedNumbersMap[kwLockKey]) {
          noKw = lockedNumbersMap[kwLockKey];
        } else if (cg.reuseOldNumber && existingKw) {
          noKw = existingKw;
        } else {
          kwKeysNeeded.push(kwLockKey);
          noKw = formatNomorDokumen(prefix, runningKwCounter++, tanggalCetak);
        }

        const defaultKet = `Pembayaran Faktur No. ${cg.invoices
          .map((i) => i.noFaktur)
          .join(', ')}`;

        kwGroups.push({
          id: `KW-G-${cg.namaPelanggan}`,
          noKwitansi: noKw,
          namaPelanggan: cg.namaPelanggan,
          invoices: cg.invoices,
          totalNominal: customerGrandTotal,
          terbilangText: `# ${terbilang(customerGrandTotal)} #`,
          untukPembayaran: customKet || defaultKet,
          wajibMaterai: customerGrandTotal > 5_000_000,
          tanggal: tanggalCetak,
        });
      } else if (cg.activeMode === 'Pisah') {
        cg.invoices.forEach((inv) => {
          const kwLockKey = `KW_P_${inv.id}`;
          // Perbaikan D4: Pada mode Pisah, hanya pakai nomor lama jika faktur INI memang sudah punya noKwitansi
          const useExistingForThisInvoice =
            cg.reuseOldNumber && Boolean(inv.noKwitansi);

          let noKw: string;
          if (lockedNumbersMap[kwLockKey]) {
            noKw = lockedNumbersMap[kwLockKey];
          } else if (useExistingForThisInvoice && inv.noKwitansi) {
            noKw = inv.noKwitansi;
          } else {
            kwKeysNeeded.push(kwLockKey);
            noKw = formatNomorDokumen(prefix, runningKwCounter++, tanggalCetak);
          }

          const defaultKet = `Pembayaran Faktur No. ${inv.noFaktur} (Tgl ${formatTanggalIndo(
            inv.tglFaktur
          )})`;

          kwGroups.push({
            id: `KW-P-${inv.id}`,
            noKwitansi: noKw,
            namaPelanggan: cg.namaPelanggan,
            invoices: [inv],
            totalNominal: inv.nominal,
            terbilangText: `# ${terbilang(inv.nominal)} #`,
            untukPembayaran: customKet
              ? `${customKet} (Faktur ${inv.noFaktur})`
              : defaultKet,
            wajibMaterai: inv.nominal > 5_000_000,
            tanggal: tanggalCetak,
          });
        });
      }
    });

    return {
      tandaTerimaGroups: ttGroups,
      kwitansiGroups: kwGroups,
      newKwKeysToIssue: kwKeysNeeded,
      newTTKeysToIssue: ttKeysNeeded,
      nextKwCounterAfterPrint: runningKwCounter - 1,
      nextTTCounterAfterPrint: runningTTCounter - 1,
    };
  }, [
    customerGroups,
    settings,
    tanggalCetak,
    keteranganOverrides,
    lockedNumbersMap,
  ]);

  // Combined ESC/P 80-col preview string
  const escpPreviewText = useMemo(() => {
    const pages: string[] = [];
    tandaTerimaGroups.forEach((tt) => {
      pages.push(
        generateEscpTandaTerima({
          namaPelanggan: tt.namaPelanggan,
          noTandaTerima: tt.noTandaTerima,
          keterangan: tt.keterangan,
          invoices: tt.invoices,
          grandTotalNominal: tt.grandTotalNominal,
          halamanKe: tt.halamanKe,
          totalHalaman: tt.totalHalaman,
          settings,
          includeEscBytes: false,
        })
      );
    });
    kwitansiGroups.forEach((kw) => {
      pages.push(
        generateEscpKwitansi({
          namaPelanggan: kw.namaPelanggan,
          noKwitansi: kw.noKwitansi,
          untukPembayaran: kw.untukPembayaran,
          invoices: kw.invoices,
          settings,
          tanggalCetakYmd: kw.tanggal,
          includeEscBytes: false,
        })
      );
    });
    return buildCompleteEscpPayload(
      pages,
      settings.printerKalibrasi.ukuranKertas,
      false,
      settings.printerKalibrasi.modeCondensed80Col
    );
  }, [tandaTerimaGroups, kwitansiGroups, settings]);

  /**
   * Satu fungsi terpusat untuk menerbitkan, membekukan (freeze), dan menyimpan nomor dokumen
   * baik untuk Cetak Browser (LX-300+II), Unduh .prn, maupun Unduh PDF (Perbaikan D2, D3, D4, D5).
   */
  const issueAndLockNumbers = async (): Promise<{
    ok: boolean;
    frozenTTGroups: TandaTerimaGroupPreview[];
    frozenKwGroups: KwitansiGroupPreview[];
  }> => {
    if (selectedInvoices.length === 0) {
      return { ok: false, frozenTTGroups: [], frozenKwGroups: [] };
    }
    setIsSavingPrint(true);

    try {
      const prefix = settings.prefixKwitansi || 'KW/DEE';
      const newLockedMap: Record<string, string> = { ...lockedNumbersMap };
      let finalKwCounter = Math.max(
        settings.counterKwitansi,
        nextKwCounterAfterPrint
      );
      let finalTTCounter = Math.max(settings.counterTT, nextTTCounterAfterPrint);

      // Jika butuh nomor baru dan sedang terhubung ke Google Sheets, minta nomor atomik dari LockService server
      if (
        isConnectedToSheets &&
        (newKwKeysToIssue.length > 0 || newTTKeysToIssue.length > 0)
      ) {
        const atomicRes = await issueNumbersFromSheets(
          newKwKeysToIssue.length,
          newTTKeysToIssue.length
        );
        if (atomicRes.ok) {
          if (
            atomicRes.issuedKwSequences &&
            atomicRes.issuedKwSequences.length === newKwKeysToIssue.length
          ) {
            newKwKeysToIssue.forEach((key, idx) => {
              newLockedMap[key] = formatNomorDokumen(
                prefix,
                atomicRes.issuedKwSequences![idx],
                tanggalCetak
              );
            });
          }
          if (
            atomicRes.issuedTTSequences &&
            atomicRes.issuedTTSequences.length === newTTKeysToIssue.length
          ) {
            newTTKeysToIssue.forEach((key, idx) => {
              newLockedMap[key] = formatNomorDokumen(
                'TT/DEE',
                atomicRes.issuedTTSequences![idx],
                tanggalCetak
              );
            });
          }
          if (atomicRes.counterKwitansi !== undefined) {
            finalKwCounter = atomicRes.counterKwitansi;
          }
          if (atomicRes.counterTT !== undefined) {
            finalTTCounter = atomicRes.counterTT;
          }
        }
      }

      // Kunci nomor dari preview untuk key yang belum terisi dari server
      kwitansiGroups.forEach((kw) => {
        if (kw.id.startsWith('KW-G-')) {
          const k = `KW_G_${kw.namaPelanggan}`;
          if (!newLockedMap[k]) newLockedMap[k] = kw.noKwitansi;
        } else if (kw.id.startsWith('KW-P-')) {
          const invId = kw.id.replace('KW-P-', '');
          const k = `KW_P_${invId}`;
          if (!newLockedMap[k]) newLockedMap[k] = kw.noKwitansi;
        }
      });

      tandaTerimaGroups.forEach((tt) => {
        const k = `TT_CUST_${tt.namaPelanggan}`;
        if (!newLockedMap[k]) newLockedMap[k] = tt.noTandaTerima;
      });

      // Bekukan snapshot grup cetak dengan nomor yang sudah dikunci
      const frozenKwGroups: KwitansiGroupPreview[] = kwitansiGroups.map(
        (kw) => {
          const lockKey = kw.id.startsWith('KW-G-')
            ? `KW_G_${kw.namaPelanggan}`
            : `KW_P_${kw.id.replace('KW-P-', '')}`;
          return {
            ...kw,
            noKwitansi: newLockedMap[lockKey] || kw.noKwitansi,
          };
        }
      );

      const frozenTTGroups: TandaTerimaGroupPreview[] = tandaTerimaGroups.map(
        (tt) => {
          const lockKey = `TT_CUST_${tt.namaPelanggan}`;
          return {
            ...tt,
            noTandaTerima: newLockedMap[lockKey] || tt.noTandaTerima,
          };
        }
      );

      setLockedNumbersMap(newLockedMap);

      // Petakan nomor ke masing-masing faktur (Tanpa pernah menulis 'TT-CETAK' ke noKwitansi!)
      const invoiceToKwMap = new Map<string, string>();
      frozenKwGroups.forEach((kw) => {
        kw.invoices.forEach((inv) => {
          invoiceToKwMap.set(inv.id, kw.noKwitansi);
        });
      });

      const invoiceToTTMap = new Map<string, string>();
      frozenTTGroups.forEach((tt) => {
        tt.invoices.forEach((inv) => {
          invoiceToTTMap.set(inv.id, tt.noTandaTerima);
        });
      });

      const sheetUpdates: SheetWriteBackUpdate[] = [];
      const updatedSelectedInvoices: InvoiceRecord[] = [];

      selectedInvoices.forEach((inv) => {
        const cg = customerGroups.find(
          (g) => g.namaPelanggan === inv.namaPelanggan
        );
        const isTanpaKwitansi = cg?.activeMode === 'Tidak Wajib';
        const assignedKw = isTanpaKwitansi
          ? inv.noKwitansi
          : invoiceToKwMap.get(inv.id) || inv.noKwitansi;
        const assignedTT = invoiceToTTMap.get(inv.id) || inv.noTandaTerima;

        const updatedInv: InvoiceRecord = {
          ...inv,
          noKwitansi: assignedKw,
          noTandaTerima: assignedTT,
          tanggalDibawa: inv.tanggalDibawa || tanggalCetak,
        };
        updatedSelectedInvoices.push(updatedInv);

        sheetUpdates.push({
          rowIndex: inv.rowIndex,
          sheetName: inv.sheetName,
          noFaktur: inv.noFaktur,
          noKwitansi: assignedKw,
          noTandaTerima: assignedTT,
          nominal: inv.nominal,
          tanggalDibawa: updatedInv.tanggalDibawa,
        });
      });

      const nextSettings: AppSettings = {
        ...settings,
        counterKwitansi: finalKwCounter,
        counterTT: finalTTCounter,
      };

      const savedOk = await onCommitPrintNumbersAndWriteBack(
        updatedSelectedInvoices,
        nextSettings,
        sheetUpdates
      );

      return {
        ok: savedOk,
        frozenTTGroups,
        frozenKwGroups,
      };
    } finally {
      setIsSavingPrint(false);
    }
  };

  const handlePrintAndSave = async () => {
    if (selectedInvoices.length === 0) {
      onNotify('Pilih minimal 1 faktur untuk dicetak');
      return;
    }
    const { ok } = await issueAndLockNumbers();
    if (!ok) {
      onNotify(
        'Penyimpanan ke Google Sheets gagal. Periksa koneksi atau gunakan Mode Demo sebelum mencetak.'
      );
      return;
    }
    setTimeout(() => {
      window.print();
    }, 150);
  };

  const handleSaveNumbersOnly = async () => {
    if (selectedInvoices.length === 0) {
      onNotify('Pilih minimal 1 faktur terlebih dahulu');
      return;
    }
    await issueAndLockNumbers();
  };

  const handleDownloadPrn = async () => {
    if (selectedInvoices.length === 0) {
      onNotify('Tidak ada dokumen untuk diunduh');
      return;
    }
    // Kunci nomor terlebih dahulu (Perbaikan D3)
    const { frozenTTGroups, frozenKwGroups } = await issueAndLockNumbers();

    const rawPages: string[] = [];
    frozenTTGroups.forEach((tt) => {
      rawPages.push(
        generateEscpTandaTerima({
          namaPelanggan: tt.namaPelanggan,
          noTandaTerima: tt.noTandaTerima,
          keterangan: tt.keterangan,
          invoices: tt.invoices,
          grandTotalNominal: tt.grandTotalNominal,
          halamanKe: tt.halamanKe,
          totalHalaman: tt.totalHalaman,
          settings,
          includeEscBytes: true,
        })
      );
    });
    frozenKwGroups.forEach((kw) => {
      rawPages.push(
        generateEscpKwitansi({
          namaPelanggan: kw.namaPelanggan,
          noKwitansi: kw.noKwitansi,
          untukPembayaran: kw.untukPembayaran,
          invoices: kw.invoices,
          settings,
          tanggalCetakYmd: kw.tanggal,
          includeEscBytes: true,
        })
      );
    });

    const payload = buildCompleteEscpPayload(
      rawPages,
      settings.printerKalibrasi.ukuranKertas,
      true,
      settings.printerKalibrasi.modeCondensed80Col
    );

    const blob = new Blob([payload], {
      type: 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LX300_DAGSAP_${tanggalCetak}.prn`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(
      'Nomor Kwitansi dikunci & file Raw ESC/P (.prn) berhasil diunduh untuk Epson LX-300+II'
    );
  };

  const handleCopyEscp = async () => {
    const ok = await copyTextSafe(escpPreviewText);
    if (ok) {
      onNotify('Teks 80-kolom LX-300+II disalin ke clipboard');
    } else {
      onNotify('Gagal menyalin teks ke clipboard');
    }
  };

  const currentCustomerAttachments = useMemo(
    () => pdfAttachmentsByCustomer[activePdfCustomer] || [],
    [pdfAttachmentsByCustomer, activePdfCustomer]
  );

  const handleUploadPdfFiles = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activePdfCustomer) return;
    const newItems: UploadedPdfAttachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (
        f.type !== 'application/pdf' &&
        !f.name.toLowerCase().endsWith('.pdf')
      ) {
        onNotify(`File ${f.name} bukan PDF`);
        continue;
      }
      const buf = await f.arrayBuffer();
      newItems.push({
        id: `PDF-${Date.now()}-${i}`,
        name: f.name,
        size: f.size,
        bytes: new Uint8Array(buf),
      });
    }
    setPdfAttachmentsByCustomer((prev) => ({
      ...prev,
      [activePdfCustomer]: [...(prev[activePdfCustomer] || []), ...newItems],
    }));
    e.target.value = '';
    if (newItems.length > 0) {
      onNotify(
        `${newItems.length} file PDF ditambahkan untuk ${activePdfCustomer}`
      );
    }
  };

  const moveAttachment = (index: number, dir: -1 | 1) => {
    if (!activePdfCustomer) return;
    setPdfAttachmentsByCustomer((prev) => {
      const list = [...(prev[activePdfCustomer] || [])];
      const target = index + dir;
      if (target < 0 || target >= list.length) return prev;
      const temp = list[index];
      list[index] = list[target];
      list[target] = temp;
      return { ...prev, [activePdfCustomer]: list };
    });
  };

  const removeAttachment = (attId: string) => {
    if (!activePdfCustomer) return;
    setPdfAttachmentsByCustomer((prev) => ({
      ...prev,
      [activePdfCustomer]: (prev[activePdfCustomer] || []).filter(
        (item) => item.id !== attId
      ),
    }));
  };

  // Unduh PDF Gabungan untuk semua pelanggan terpilih (atau pelanggan aktif) & kunci nomor dokumen (D3 fix)
  const handleDownloadMergedPdf = async (onlyCustomerName?: string) => {
    if (customerGroups.length === 0) {
      onNotify('Pilih minimal 1 faktur terlebih dahulu');
      return;
    }
    setIsGeneratingPdf(true);
    try {
      const { frozenTTGroups, frozenKwGroups } = await issueAndLockNumbers();
      const { generateMergedPdfBundle } = await import('../utils/pdfBundler');

      const targets = onlyCustomerName
        ? customerGroups.filter((c) => c.namaPelanggan === onlyCustomerName)
        : customerGroups;

      for (const cg of targets) {
        const ttForCustomer = frozenTTGroups.find(
          (t) => t.namaPelanggan === cg.namaPelanggan
        );
        const kwForCustomer = frozenKwGroups.filter(
          (k) => k.namaPelanggan === cg.namaPelanggan
        );
        const customerAttachments =
          pdfAttachmentsByCustomer[cg.namaPelanggan] || [];

        const orderItems: BundleOrderItem[] = [
          {
            id: 'ORD-TT',
            type: 'TANDA_TERIMA',
            label: 'Tanda Terima Faktur',
            enabled: cg.includeTT,
          },
          {
            id: 'ORD-KW',
            type: 'KWITANSI',
            label: 'Kwitansi',
            enabled: cg.activeMode !== 'Tidak Wajib',
          },
          ...customerAttachments.map((att) => ({
            id: `ORD-${att.id}`,
            type: 'ATTACHMENT' as const,
            label: att.name,
            enabled: true,
            attachmentId: att.id,
          })),
        ];

        const mergedBytes = await generateMergedPdfBundle({
          namaPelanggan: cg.namaPelanggan,
          noTandaTerima: ttForCustomer?.noTandaTerima || 'TT/DEE/DRAFT',
          keteranganTT: keteranganOverrides[cg.namaPelanggan],
          untukPembayaranKwitansi: keteranganOverrides[cg.namaPelanggan],
          aturanKwitansi: cg.activeMode,
          daftarNoKwitansi: kwForCustomer.map((k) => k.noKwitansi),
          invoices: cg.invoices,
          settings,
          tanggalCetakYmd: tanggalCetak,
          orderItems,
          attachments: customerAttachments,
        });

        const blob = new Blob([mergedBytes as unknown as BlobPart], {
          type: 'application/pdf',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeCustName = cg.namaPelanggan
          .replace(/[^A-Z0-9]/gi, '_')
          .slice(0, 30);
        a.href = url;
        a.download = `BUNDEL_TF_${safeCustName}_${tanggalCetak}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      }

      onNotify(
        `Nomor dikunci & ${targets.length} file PDF Gabungan berhasil diunduh!`
      );
    } catch (err) {
      console.error(err);
      onNotify(
        'Gagal menggabungkan PDF. Pastikan file PDF lampiran tidak terkunci password.'
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const updateCalibration = (
    patch: Partial<AppSettings['printerKalibrasi']>
  ) => {
    onUpdateSettings({
      ...settings,
      printerKalibrasi: {
        ...settings.printerKalibrasi,
        ...patch,
      },
    });
  };

  const handleSaveInlineNominal = async (invoiceId: string) => {
    if (!editingNominalValue.trim()) {
      setEditingNominalId(null);
      return;
    }
    const parsed = parseSheetNumber(editingNominalValue);
    if (parsed <= 0) {
      onNotify('Nominal harus lebih besar dari Rp 0');
      return;
    }
    setEditingNominalId(null);
    await onUpdateNominalInline(invoiceId, parsed);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT PANEL: Pengaturan Cetak & Kwitansi per Pelanggan */}
        <div className="xl:col-span-4 space-y-3 no-print">
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Pengaturan Cetak &amp; Kwitansi ({selectedInvoices.length}{' '}
                  Faktur)
                </h2>
                <p className="text-xs text-slate-500">
                  Pilih opsi Kwitansi, Tanda Terima, atau edit nominal Rp 0
                </p>
              </div>
              <input
                type="date"
                aria-label="Tanggal cetak dokumen"
                value={tanggalCetak}
                onChange={(e) => {
                  setTanggalCetak(e.target.value);
                  setLockedNumbersMap({});
                }}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50"
                title="Tanggal Cetak Dokumen"
              />
            </div>

            {customerGroups.length === 0 ? (
              <div className="py-6 text-center bg-slate-50 rounded-lg border border-dashed border-slate-200 p-4">
                <p className="text-xs font-semibold text-slate-700 mb-1">
                  Belum ada faktur yang dicentang
                </p>
                <p className="text-xs text-slate-500 mb-3">
                  Centang faktur di tab Data Faktur atau klik tombol contoh di
                  bawah:
                </p>
                <button
                  onClick={() =>
                    onSelectBatch(
                      invoices
                        .filter((i) => i.status !== 'Selesai / Arsip')
                        .slice(0, 4)
                        .map((i) => i.id)
                    )
                  }
                  className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  Muat 4 Faktur Contoh
                </button>
              </div>
            ) : (
              <div className="space-y-3 max-h-[68vh] overflow-y-auto pr-1">
                {customerGroups.map((cg) => {
                  const totalGroup = cg.invoices.reduce(
                    (s, i) => s + i.nominal,
                    0
                  );
                  const previewKwForCustomer = kwitansiGroups.filter(
                    (k) => k.namaPelanggan === cg.namaPelanggan
                  );

                  return (
                    <div
                      key={cg.namaPelanggan}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">
                            {cg.namaPelanggan}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            {cg.invoices.length} Faktur • Total:{' '}
                            <span className="font-bold text-slate-800">
                              {formatRupiah(totalGroup)}
                            </span>
                          </div>
                        </div>
                        {totalGroup > 5_000_000 &&
                          cg.activeMode !== 'Tidak Wajib' && (
                            <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold">
                              WAJIB MATERAI Rp 10.000
                            </span>
                          )}
                      </div>

                      {/* Daftar Faktur dengan Edit Nominal Cepat */}
                      <div className="bg-white rounded-lg border border-slate-200/80 divide-y divide-slate-100">
                        {cg.invoices.map((inv) => {
                          const isZero = !inv.nominal || inv.nominal === 0;
                          const isEditing = editingNominalId === inv.id;
                          return (
                            <div
                              key={inv.id}
                              className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="font-mono text-slate-700 truncate">
                                <span className="font-bold text-slate-900">
                                  {inv.noFaktur}
                                </span>
                                {inv.noKwitansi && (
                                  <span className="ml-1.5 text-[11px] text-emerald-700 font-semibold">
                                    ({inv.noKwitansi})
                                  </span>
                                )}
                              </div>
                              <div>
                                {isEditing ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      aria-label={`Ubah nominal faktur ${inv.noFaktur}`}
                                      value={editingNominalValue}
                                      onChange={(e) =>
                                        setEditingNominalValue(e.target.value)
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter')
                                          handleSaveInlineNominal(inv.id);
                                        if (e.key === 'Escape')
                                          setEditingNominalId(null);
                                      }}
                                      autoFocus
                                      placeholder="Nominal..."
                                      className="w-24 px-1.5 py-0.5 text-xs font-mono border border-blue-400 rounded bg-white text-right"
                                    />
                                    <button
                                      onClick={() =>
                                        handleSaveInlineNominal(inv.id)
                                      }
                                      aria-label="Simpan nominal"
                                      className="p-0.5 bg-emerald-600 text-white rounded cursor-pointer"
                                    >
                                      <Check className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => {
                                      setEditingNominalId(inv.id);
                                      setEditingNominalValue(
                                        inv.nominal ? String(inv.nominal) : ''
                                      );
                                    }}
                                    className={`inline-flex items-center gap-1 font-mono px-1.5 py-0.5 rounded cursor-pointer ${
                                      isZero
                                        ? 'bg-amber-100 text-amber-900 border border-amber-300 font-bold'
                                        : 'text-slate-700 hover:bg-slate-100'
                                    }`}
                                    title="Klik untuk ubah nominal faktur"
                                  >
                                    {isZero
                                      ? 'Rp 0 (Isi)'
                                      : formatRupiah(inv.nominal)}
                                    <Edit3 className="w-2.5 h-2.5 opacity-60" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Opsi Mode Kwitansi */}
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                          Opsi Cetak Kwitansi
                        </label>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { mode: 'Gabung', label: 'Gabungan (1 Kw)' },
                              { mode: 'Pisah', label: 'Sendiri / Pisah' },
                              { mode: 'Tidak Wajib', label: 'Tanpa Kwitansi' },
                            ] as { mode: AturanKwitansi; label: string }[]
                          ).map(({ mode, label }) => (
                            <button
                              key={mode}
                              onClick={() => {
                                setModeOverrides((prev) => ({
                                  ...prev,
                                  [cg.namaPelanggan]: mode,
                                }));
                                setLockedNumbersMap({});
                              }}
                              className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                                cg.activeMode === mode
                                  ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Checkbox Ikut Cetak Tanda Terima */}
                      <div className="flex items-center justify-between pt-1">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cg.includeTT}
                            onChange={(e) =>
                              setIncludeTTOverrides((prev) => ({
                                ...prev,
                                [cg.namaPelanggan]: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 rounded border-slate-300 text-blue-600"
                          />
                          Ikut Cetak Tanda Terima
                        </label>
                        <span className="text-[11px] text-slate-400">
                          Maks{' '}
                          {settings.printerKalibrasi.ukuranKertas === 'PRS_5_5'
                            ? 6
                            : 14}{' '}
                          baris/hal
                        </span>
                      </div>

                      {/* Peringatan D4 jika faktur baru digabung dengan faktur lama */}
                      {cg.hasMixedNewAndOld && (
                        <div className="p-2 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950">
                          <strong>Perhatian:</strong> Sebagian faktur belum
                          memiliki No. Kwitansi atau memiliki nomor berbeda.
                          Mode Gabungan otomatis menerbitkan{' '}
                          <strong>Nomor Kwitansi Baru</strong> agar nomor lama
                          tidak ganda.
                        </div>
                      )}

                      {/* Opsi Pakai Nomor Lama vs Buat Nomor Baru jika memenuhi syarat */}
                      {cg.hasAnyExistingKwitansi &&
                        !cg.hasMixedNewAndOld &&
                        cg.activeMode !== 'Tidak Wajib' && (
                          <div className="p-2 rounded-lg bg-blue-50/80 border border-blue-200 space-y-1">
                            <div className="text-[10px] font-bold text-blue-900 uppercase">
                              Nomor Kwitansi Sudah Ada
                            </div>
                            <div className="grid grid-cols-2 gap-1">
                              <button
                                onClick={() => {
                                  setReuseOldNumberOverrides((prev) => ({
                                    ...prev,
                                    [cg.namaPelanggan]: true,
                                  }));
                                  setLockedNumbersMap({});
                                }}
                                className={`py-1 px-2 rounded text-xs font-semibold cursor-pointer border ${
                                  cg.reuseOldNumber
                                    ? 'bg-blue-700 text-white border-blue-700'
                                    : 'bg-white text-blue-800 border-blue-200'
                                }`}
                              >
                                Pakai Nomor Lama
                              </button>
                              <button
                                onClick={() => {
                                  setReuseOldNumberOverrides((prev) => ({
                                    ...prev,
                                    [cg.namaPelanggan]: false,
                                  }));
                                  setLockedNumbersMap({});
                                }}
                                className={`py-1 px-2 rounded text-xs font-semibold cursor-pointer border ${
                                  !cg.reuseOldNumber
                                    ? 'bg-blue-700 text-white border-blue-700'
                                    : 'bg-white text-blue-800 border-blue-200'
                                }`}
                              >
                                Buat Nomor Baru
                              </button>
                            </div>
                          </div>
                        )}

                      {/* Preview Nomor Kwitansi & Terbilang */}
                      {cg.activeMode !== 'Tidak Wajib' &&
                        previewKwForCustomer.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-500 font-medium">
                                No. Kwitansi:
                              </span>
                              <span className="font-mono font-bold text-emerald-700">
                                {previewKwForCustomer
                                  .map((k) => k.noKwitansi)
                                  .join(', ')}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600 italic leading-snug">
                              {previewKwForCustomer[0].terbilangText}
                            </div>
                          </div>
                        )}

                      {/* Input Keterangan Pembayaran Opsional */}
                      <div>
                        <input
                          type="text"
                          aria-label={`Keterangan pembayaran untuk ${cg.namaPelanggan}`}
                          value={keteranganOverrides[cg.namaPelanggan] || ''}
                          onChange={(e) =>
                            setKeteranganOverrides((prev) => ({
                              ...prev,
                              [cg.namaPelanggan]: e.target.value,
                            }))
                          }
                          placeholder={`Keterangan (Opsional): Pembayaran Faktur ${cg.invoices
                            .map((i) => i.noFaktur)
                            .join(', ')}`}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL: 3 Tab Output (LX-300+II Browser Print, Raw ESC/P, Gabung PDF) */}
        <div className="xl:col-span-8 space-y-3">
          {/* Output Tab Selector & Primary Actions */}
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-3 flex flex-wrap items-center justify-between gap-2 no-print">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              <button
                onClick={() => setActiveOutputTab('dotmatrix')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                  activeOutputTab === 'dotmatrix'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Printer className="w-3.5 h-3.5 text-blue-600" />
                1. Cetak Epson LX-300+II
              </button>
              <button
                onClick={() => setActiveOutputTab('escp')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                  activeOutputTab === 'escp'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCode className="w-3.5 h-3.5 text-emerald-600" />
                2. Raw ESC/P (.prn)
              </button>
              <button
                onClick={() => setActiveOutputTab('pdf')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                  activeOutputTab === 'pdf'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600" />
                3. Gabung PDF (TF Online)
              </button>
            </div>

            <div className="flex items-center gap-2">
              {activeOutputTab === 'dotmatrix' && (
                <>
                  <button
                    onClick={() => setShowCalibrator(!showCalibrator)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      showCalibrator
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    Kalibrasi Kertas
                  </button>
                  <button
                    onClick={handlePrintAndSave}
                    disabled={selectedInvoices.length === 0 || isSavingPrint}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 shadow-xs cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    {isSavingPrint
                      ? 'Mengunci Nomor...'
                      : 'Cetak & Kunci Nomor ke Sheets'}
                  </button>
                </>
              )}

              {activeOutputTab === 'escp' && (
                <>
                  <button
                    onClick={handleCopyEscp}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Salin Teks 80-Kolom
                  </button>
                  <button
                    onClick={handleSaveNumbersOnly}
                    disabled={selectedInvoices.length === 0 || isSavingPrint}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 border border-blue-200 text-blue-700 hover:bg-blue-100 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Kunci Nomor Saja
                  </button>
                  <button
                    onClick={handleDownloadPrn}
                    disabled={selectedInvoices.length === 0 || isSavingPrint}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Kunci Nomor &amp; Unduh .prn
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Calibration Drawer */}
          {showCalibrator && activeOutputTab === 'dotmatrix' && (
            <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3 no-print">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Kalibrasi Posisi &amp; Kertas Epson LX-300+II
                </span>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      {
                        id: 'PRS_5_5',
                        label: 'Continuous 1/2 (9.5" × 5.5")',
                      },
                      {
                        id: 'FULL_11',
                        label: 'Continuous Full (9.5" × 11")',
                      },
                      { id: 'A4', label: 'A4 Standar' },
                    ] as {
                      id: AppSettings['printerKalibrasi']['ukuranKertas'];
                      label: string;
                    }[]
                  ).map((p) => (
                    <button
                      key={p.id}
                      onClick={() => updateCalibration({ ukuranKertas: p.id })}
                      className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                        settings.printerKalibrasi.ukuranKertas === p.id
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <div>
                  <label className="flex justify-between text-xs text-slate-300 mb-1">
                    <span>Geser Atas / Bawah (mm)</span>
                    <span className="font-mono font-bold">
                      {settings.printerKalibrasi.offsetAtasMm} mm
                    </span>
                  </label>
                  <input
                    type="range"
                    min={-15}
                    max={25}
                    value={settings.printerKalibrasi.offsetAtasMm}
                    onChange={(e) =>
                      updateCalibration({
                        offsetAtasMm: Number(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-xs text-slate-300 mb-1">
                    <span>Geser Kiri / Kanan (mm)</span>
                    <span className="font-mono font-bold">
                      {settings.printerKalibrasi.offsetKiriMm} mm
                    </span>
                  </label>
                  <input
                    type="range"
                    min={-15}
                    max={25}
                    value={settings.printerKalibrasi.offsetKiriMm}
                    onChange={(e) =>
                      updateCalibration({
                        offsetKiriMm: Number(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
                <div className="flex flex-col justify-center gap-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={
                        settings.printerKalibrasi.tampilkanLogoDotMatrix
                      }
                      onChange={(e) =>
                        updateCalibration({
                          tampilkanLogoDotMatrix: e.target.checked,
                        })
                      }
                      className="rounded"
                    />
                    Tampilkan Logo (Matikan agar jarum LX-300+II cepat)
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: DOT-MATRIX BROWSER PRINT PREVIEW */}
          {activeOutputTab === 'dotmatrix' && (
            <div className="space-y-6 print-canvas-wrapper">
              {/* Render Tanda Terima Sheets */}
              {tandaTerimaGroups.map((tt) => (
                <div
                  key={tt.id}
                  style={{
                    paddingTop: `${Math.max(
                      0,
                      6 + settings.printerKalibrasi.offsetAtasMm
                    )}mm`,
                    paddingLeft: `${Math.max(
                      0,
                      8 + settings.printerKalibrasi.offsetKiriMm
                    )}mm`,
                  }}
                  className="bg-white rounded-xl border border-slate-300 shadow-xs p-5 font-mono text-black print-sheet-half"
                >
                  <div className="flex items-start justify-between border-b-2 border-black pb-1.5 mb-2">
                    <div className="flex items-center gap-3">
                      {settings.printerKalibrasi.tampilkanLogoDotMatrix &&
                        settings.logoBase64 && (
                          <img
                            src={settings.logoBase64}
                            alt="Logo"
                            className="h-9 w-auto object-contain"
                          />
                        )}
                      <div>
                        <div className="text-xs font-bold tracking-wider uppercase">
                          {settings.namaPerusahaan}
                        </div>
                        <div className="text-sm font-bold tracking-widest uppercase">
                          TANDA TERIMA
                        </div>
                      </div>
                    </div>
                    <div className="text-right text-xs">
                      <div className="font-bold">No. TT: {tt.noTandaTerima}</div>
                      {tt.totalHalaman > 1 && (
                        <div>
                          Hal: {tt.halamanKe} / {tt.totalHalaman}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="text-xs space-y-0.5 mb-2">
                    <div>
                      <span className="inline-block w-36">
                        Telah Terima Dari
                      </span>
                      :{' '}
                      <span className="font-bold">
                        {settings.telahTerimaDari}
                      </span>
                    </div>
                    <div>
                      <span className="inline-block w-36">Untuk Finance</span>:{' '}
                      <span className="font-bold">{tt.namaPelanggan}</span>
                    </div>
                    <div>
                      <span className="inline-block w-36">Keterangan</span>:{' '}
                      <span>{tt.keterangan || '-'}</span>
                    </div>
                  </div>

                  <table className="w-full border-collapse border border-black text-xs mb-2">
                    <thead>
                      <tr className="border-b border-black">
                        <th className="border-r border-black px-2 py-0.5 text-center w-10">
                          No.
                        </th>
                        <th className="border-r border-black px-2 py-0.5 text-center w-28">
                          Tgl
                        </th>
                        <th className="border-r border-black px-2 py-0.5 text-left">
                          No Faktur
                        </th>
                        <th className="px-2 py-0.5 text-right w-40">
                          Nilai Faktur
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {tt.invoices.map((inv, idx) => (
                        <tr key={inv.id} className="border-b border-black">
                          <td className="border-r border-black px-2 py-0.5 text-center">
                            {idx + 1}.
                          </td>
                          <td className="border-r border-black px-2 py-0.5 text-center">
                            {formatTanggalIndo(inv.tglFaktur)}
                          </td>
                          <td className="border-r border-black px-2 py-0.5 font-bold">
                            {inv.noFaktur}
                          </td>
                          <td className="px-2 py-0.5 text-right font-bold">
                            {formatRupiah(inv.nominal)}
                          </td>
                        </tr>
                      ))}
                      <tr>
                        <td
                          colSpan={3}
                          className="border-r border-black px-2 py-1 text-right font-bold uppercase"
                        >
                          {tt.totalHalaman > 1
                            ? `TOTAL HALAMAN ${tt.halamanKe}/${tt.totalHalaman} :`
                            : 'TOTAL :'}
                        </td>
                        <td className="px-2 py-1 text-right font-bold">
                          {formatRupiah(tt.totalNominal)}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  <div className="grid grid-cols-2 gap-8 text-xs mt-2">
                    <div className="text-center">
                      <div>Menyerahkan,</div>
                      <div className="mt-7 font-bold">
                        ( ........................................ )
                      </div>
                    </div>
                    <div className="text-center">
                      <div>Penerima,</div>
                      <div className="mt-7 font-bold">
                        ( ........................................ )
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 pt-1 border-t border-black text-[10px] flex justify-between">
                    <span className="font-bold italic">
                      Note : Tanda terima harap di / E-mail :{' '}
                      {settings.emailFooterTT}
                    </span>
                  </div>
                </div>
              ))}

              {/* Render Kwitansi Sheets */}
              {kwitansiGroups.map((kw) => (
                <div
                  key={kw.id}
                  style={{
                    paddingTop: `${Math.max(
                      0,
                      6 + settings.printerKalibrasi.offsetAtasMm
                    )}mm`,
                    paddingLeft: `${Math.max(
                      0,
                      8 + settings.printerKalibrasi.offsetKiriMm
                    )}mm`,
                  }}
                  className="bg-white rounded-xl border border-slate-300 shadow-xs p-5 font-mono text-black print-sheet-half"
                >
                  <div className="flex items-start justify-between border-b-2 border-black pb-1.5 mb-2">
                    <div className="flex items-center gap-3">
                      {settings.printerKalibrasi.tampilkanLogoDotMatrix &&
                        settings.logoBase64 && (
                          <img
                            src={settings.logoBase64}
                            alt="Logo"
                            className="h-9 w-auto object-contain"
                          />
                        )}
                      <div>
                        <div className="text-xs font-bold uppercase">
                          {settings.namaPerusahaan}
                        </div>
                        <div className="text-base font-bold tracking-widest uppercase">
                          K W I T A N S I
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-bold border border-black px-2.5 py-1 inline-block">
                        No. Kwitansi: {kw.noKwitansi}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs mb-3">
                    <div className="grid grid-cols-12 items-baseline">
                      <div className="col-span-3 font-bold">
                        Sudah Terima Dari
                      </div>
                      <div className="col-span-9 font-bold text-sm">
                        : {kw.namaPelanggan}
                      </div>
                    </div>
                    <div className="grid grid-cols-12 items-baseline">
                      <div className="col-span-3 font-bold">Banyaknya Uang</div>
                      <div className="col-span-9 border border-black px-2 py-1 font-bold italic">
                        {kw.terbilangText}
                      </div>
                    </div>
                    <div className="grid grid-cols-12 items-baseline">
                      <div className="col-span-3 font-bold">
                        Untuk Pembayaran
                      </div>
                      <div className="col-span-9">: {kw.untukPembayaran}</div>
                    </div>
                  </div>

                  <div className="flex items-end justify-between mt-4 pt-2 border-t border-black">
                    <div>
                      <div className="border-2 border-black px-3 py-1.5 inline-block">
                        <span className="text-xs font-bold mr-2">JUMLAH :</span>
                        <span className="text-sm font-bold">
                          {formatRupiah(kw.totalNominal)}
                        </span>
                      </div>
                      <div className="text-[10px] mt-1.5">
                        Konfirmasi Pembayaran: {settings.emailFooterTT}
                      </div>
                    </div>

                    <div className="text-center text-xs">
                      <div>
                        {settings.kotaKwitansi}, {formatTanggalIndo(kw.tanggal)}
                      </div>
                      {kw.wajibMaterai ? (
                        <div className="my-1.5 mx-auto w-24 h-9 border border-dashed border-black flex items-center justify-center text-[10px] font-bold">
                          MATERAI Rp 10.000
                        </div>
                      ) : (
                        <div className="my-5" />
                      )}
                      <div className="font-bold">
                        ( {settings.penandatanganKwitansi} )
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* TAB 2: RAW ESC/P 80-COLUMN MONOSPACE */}
          {activeOutputTab === 'escp' && (
            <div className="bg-slate-950 text-emerald-400 rounded-xl border border-slate-800 p-4 font-mono text-xs overflow-x-auto no-print">
              <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-800 text-xs text-slate-400">
                <span>
                  PREVIEW STREAM RAW ESC/P 80-KOLOM (EPSON LX-300+II • 300+ CPS)
                </span>
                <span>
                  {tandaTerimaGroups.length} Tanda Terima •{' '}
                  {kwitansiGroups.length} Kwitansi
                </span>
              </div>
              <pre className="leading-relaxed select-all whitespace-pre">
                {escpPreviewText ||
                  'Pilih minimal 1 faktur untuk melihat stream ESC/P.'}
              </pre>
            </div>
          )}

          {/* TAB 3: GABUNG PDF (PDF-LIB CLIENT-SIDE, PER PELANGGAN) */}
          {activeOutputTab === 'pdf' && (
            <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-5 space-y-4 no-print">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Gabung PDF Tukar Faktur Online (1 File PDF per Pelanggan)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Lampiran PDF diikat ke masing-masing pelanggan agar tidak
                    tercampur, dan nomor Kwitansi otomatis dikunci saat diunduh.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {customerGroups.length > 1 && (
                    <button
                      onClick={() => handleDownloadMergedPdf()}
                      disabled={
                        isGeneratingPdf || selectedInvoices.length === 0
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh Semua ({customerGroups.length} PDF Pelanggan)
                    </button>
                  )}
                  <button
                    onClick={() => handleDownloadMergedPdf(activePdfCustomer)}
                    disabled={
                      isGeneratingPdf ||
                      selectedInvoices.length === 0 ||
                      !activePdfCustomer
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 cursor-pointer shadow-xs"
                  >
                    <Sparkles className="w-4 h-4" />
                    {isGeneratingPdf
                      ? 'Mengunci Nomor & Menggabungkan...'
                      : `Kunci Nomor & Unduh PDF (${
                          activePdfCustomer.slice(0, 18) || 'Pelanggan'
                        })`}
                  </button>
                </div>
              </div>

              {/* Pemilih Pelanggan untuk Lampiran PDF */}
              {customerGroups.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 p-2.5 bg-slate-100 rounded-lg">
                  <span className="text-xs font-bold text-slate-700">
                    Atur Lampiran PDF untuk Pelanggan:
                  </span>
                  {customerGroups.map((cg) => {
                    const count = (
                      pdfAttachmentsByCustomer[cg.namaPelanggan] || []
                    ).length;
                    return (
                      <button
                        key={cg.namaPelanggan}
                        type="button"
                        onClick={() => setActivePdfCustomer(cg.namaPelanggan)}
                        className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                          activePdfCustomer === cg.namaPelanggan
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {cg.namaPelanggan} ({count} Lampiran)
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Dropzone Upload PDF */}
              <label className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-slate-300 rounded-xl bg-slate-50 hover:bg-slate-100/70 transition-colors cursor-pointer">
                <Upload className="w-6 h-6 text-indigo-600 mb-1.5" />
                <span className="text-xs font-bold text-slate-800">
                  Klik untuk Upload Lampiran PDF Khusus{' '}
                  <span className="text-indigo-700">
                    {activePdfCustomer || 'Pelanggan'}
                  </span>
                </span>
                <span className="text-xs text-slate-500 mt-0.5">
                  SI, Faktur Pajak, PO, DO, BTB • Diproses 100% di browser
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  onChange={handleUploadPdfFiles}
                  className="hidden"
                />
              </label>

              {/* Urutan Halaman Bundel */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Urutan Halaman PDF untuk {activePdfCustomer}:
                </div>

                {tandaTerimaGroups.some(
                  (t) => t.namaPelanggan === activePdfCustomer
                ) && (
                  <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-semibold text-blue-950">
                      <CheckCircle2 className="w-4 h-4 text-blue-600" />
                      <span>Halaman 1: Tanda Terima Faktur</span>
                    </div>
                    <span className="text-xs font-mono text-blue-700">
                      Otomatis
                    </span>
                  </div>
                )}

                {kwitansiGroups.some(
                  (k) => k.namaPelanggan === activePdfCustomer
                ) && (
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-semibold text-emerald-950">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Halaman Berikutnya: Kwitansi Resmi</span>
                    </div>
                    <span className="text-xs font-mono text-emerald-700">
                      Otomatis
                    </span>
                  </div>
                )}

                {currentCustomerAttachments.map((att, idx) => (
                  <div
                    key={att.id}
                    className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <FileText className="w-4 h-4 text-indigo-600" />
                      <div>
                        <div className="font-semibold text-slate-800">
                          {att.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          Lampiran {activePdfCustomer} •{' '}
                          {(att.size / 1024).toFixed(1)} KB
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => moveAttachment(idx, -1)}
                        disabled={idx === 0}
                        aria-label="Geser lampiran naik"
                        className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                        title="Geser Naik"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => moveAttachment(idx, 1)}
                        disabled={idx === currentCustomerAttachments.length - 1}
                        aria-label="Geser lampiran turun"
                        className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                        title="Geser Turun"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => removeAttachment(att.id)}
                        aria-label="Hapus lampiran PDF"
                        className="p-1 rounded hover:bg-rose-50 text-rose-600 cursor-pointer"
                        title="Hapus PDF"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
