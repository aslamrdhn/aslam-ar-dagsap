import React, { useState, useMemo, useEffect, useRef } from 'react';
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
  PrintSequenceMode,
} from '../types';
import {
  formatRupiah,
  formatRupiahKurung,
  formatTanggalIndo,
  formatTanggalKwitansiPendek,
  formatAngkaKwitansiDesimal,
  terbilang,
  terbilangKalimat,
  formatTanggalFina,
  formatRupiahFina,
  formatTimestampFina,
  formatNomorDokumen,
  getInfoHariIni,
  isAntofrozenCustomer,
  DEFAULT_POTONGAN_ANTOFROZEN,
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
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface TandaTerimaGroupPreview {
  id: string;
  noTandaTerima: string;
  namaPelanggan: string;
  invoices: InvoiceRecord[];
  startIndex: number;
  totalNominal: number;
  grandTotalNominal: number;
  potonganKhusus?: number;
  tanggal: string;
  halamanKe: number;
  totalHalaman: number;
  keterangan?: string;
  isFullPageA4: boolean;
}

interface KwitansiGroupPreview {
  id: string;
  noKwitansi: string;
  namaPelanggan: string;
  invoices: InvoiceRecord[];
  totalNominal: number;
  potonganKhusus?: number;
  terbilangText: string;
  untukPembayaran: string;
  wajibMaterai: boolean;
  tanggal: string;
}

type OrderedPrintDocItem =
  | {
      kind: 'TT';
      id: string;
      tt: TandaTerimaGroupPreview;
      lembarKe: number;
      posisiLembar: 'ATAS' | 'BAWAH' | 'UTUH_A4';
      forcePageBreakAfter: boolean;
    }
  | {
      kind: 'KW';
      id: string;
      kw: KwitansiGroupPreview;
      lembarKe: number;
      posisiLembar: 'ATAS' | 'BAWAH';
      forcePageBreakAfter: boolean;
    };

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
  const [kwitansiDesignMode, setKwitansiDesignMode] = useState<'FINA' | 'EXCEL'>(
    'FINA'
  );
  const [showRekeningBcaOnFina, setShowRekeningBcaOnFina] =
    useState<boolean>(false);
  const [finaTimestamp] = useState<string>(() => formatTimestampFina('ASLAM'));
  const [modeOverrides, setModeOverrides] = useState<
    Record<string, AturanKwitansi>
  >({});
  const [ttModeOverrides, setTTModeOverrides] = useState<
    Record<string, AturanKwitansi>
  >({});
  const [keteranganOverrides, setKeteranganOverrides] = useState<
    Record<string, string>
  >({});
  const [customNoKwitansiOverrides, setCustomNoKwitansiOverrides] = useState<
    Record<string, string>
  >({});
  const [reuseOldNumberOverrides, setReuseOldNumberOverrides] = useState<
    Record<string, boolean>
  >({});
  const [potonganOverrides, setPotonganOverrides] = useState<
    Record<string, number>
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

  // State & ref untuk Cetak Satu per Satu (Kwitansi / Tanda Terima individual)
  const docCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const singlePrintTimerRef = useRef<number | null>(null);
  const [printedSingleDocIds, setPrintedSingleDocIds] = useState<
    Record<string, boolean>
  >({});
  const [selectedSingleKwId, setSelectedSingleKwId] = useState<string>('');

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
      const activeTTMode: AturanKwitansi =
        ttModeOverrides[namaPelanggan] || 'Gabung';
      const includeTT = activeTTMode !== 'Tidak Wajib';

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

      const isAntofrozen = isAntofrozenCustomer(namaPelanggan);
      const potonganKhusus =
        potonganOverrides[namaPelanggan] !== undefined
          ? Math.max(0, potonganOverrides[namaPelanggan])
          : isAntofrozen
          ? DEFAULT_POTONGAN_ANTOFROZEN
          : 0;

      return {
        namaPelanggan,
        invoices: invs,
        master,
        activeMode,
        activeTTMode,
        includeTT,
        isAntofrozen,
        potonganKhusus,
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
    ttModeOverrides,
    reuseOldNumberOverrides,
    potonganOverrides,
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
    const prefix = settings.prefixKwitansi.trim() || 'KW';

    // <= 5 faktur: 1/2 halaman (2 dokumen per lembar); > 5 faktur: otomatis 1 lembar utuh kertas A4 (adaptif hingga 96 faktur/lembar)
    const maxRowsHalfSheetTT = 5;
    const maxRowsFullA4TT = 96;

    customerGroups.forEach((cg) => {
      const customKet = keteranganOverrides[cg.namaPelanggan]?.trim();
      const customerGrossTotal = cg.invoices.reduce(
        (s, inv) => s + inv.nominal,
        0
      );
      const potongan = Math.max(0, cg.potonganKhusus || 0);
      const customerGrandTotal = Math.max(0, customerGrossTotal - potongan);

      // 1. Tanda Terima generation (Gabung: otomatis A4 utuh jika > 5 faktur | Pisah: 1 TT per faktur)
      if (cg.activeTTMode === 'Gabung') {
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

        const isFullPageA4 = cg.invoices.length > maxRowsHalfSheetTT;
        const chunkSize = isFullPageA4 ? maxRowsFullA4TT : maxRowsHalfSheetTT;

        const chunks: InvoiceRecord[][] = [];
        for (let i = 0; i < cg.invoices.length; i += chunkSize) {
          chunks.push(cg.invoices.slice(i, i + chunkSize));
        }
        chunks.forEach((chunk, idx) => {
          const isLastChunk = idx === chunks.length - 1;
          const chunkGross = chunk.reduce((s, inv) => s + inv.nominal, 0);
          const chunkPotongan = isLastChunk && potongan > 0 ? potongan : 0;
          ttGroups.push({
            id: `TT-${cg.namaPelanggan}-${idx + 1}`,
            noTandaTerima: noTT,
            namaPelanggan: cg.namaPelanggan,
            invoices: chunk,
            startIndex: idx * chunkSize,
            totalNominal: Math.max(0, chunkGross - chunkPotongan),
            grandTotalNominal: customerGrandTotal,
            potonganKhusus: chunkPotongan > 0 ? chunkPotongan : undefined,
            tanggal: tanggalCetak,
            halamanKe: idx + 1,
            totalHalaman: chunks.length,
            keterangan: customKet,
            isFullPageA4,
          });
        });
      } else if (cg.activeTTMode === 'Pisah') {
        cg.invoices.forEach((inv, invIdx) => {
          const ttLockKey = `TT_P_${inv.id}`;
          const useExistingForThisInvoice =
            cg.reuseOldNumber && Boolean(inv.noTandaTerima);

          let noTT: string;
          if (lockedNumbersMap[ttLockKey]) {
            noTT = lockedNumbersMap[ttLockKey];
          } else if (useExistingForThisInvoice && inv.noTandaTerima) {
            noTT = inv.noTandaTerima;
          } else {
            ttKeysNeeded.push(ttLockKey);
            noTT = formatNomorDokumen(
              'TT/DEE',
              runningTTCounter++,
              tanggalCetak
            );
          }

          const ttPotongan = invIdx === 0 && potongan > 0 ? potongan : 0;
          const netNominal = Math.max(0, inv.nominal - ttPotongan);

          ttGroups.push({
            id: `TT-P-${inv.id}`,
            noTandaTerima: noTT,
            namaPelanggan: cg.namaPelanggan,
            invoices: [inv],
            startIndex: 0,
            totalNominal: netNominal,
            grandTotalNominal: netNominal,
            potonganKhusus: ttPotongan > 0 ? ttPotongan : undefined,
            tanggal: tanggalCetak,
            halamanKe: 1,
            totalHalaman: 1,
            keterangan: customKet,
            isFullPageA4: false,
          });
        });
      }

      // 2. Kwitansi generation based on mode (Gabung / Pisah / Tidak Wajib)
      if (cg.activeMode === 'Gabung') {
        const kwLockKey = `KW_G_${cg.namaPelanggan}`;
        const manualKw = customNoKwitansiOverrides[cg.namaPelanggan]?.trim();
        const existingKw = cg.canReuseGabungKw
          ? cg.invoices[0]?.noKwitansi
          : undefined;

        let noKw: string;
        if (manualKw) {
          noKw = manualKw;
        } else if (lockedNumbersMap[kwLockKey]) {
          noKw = lockedNumbersMap[kwLockKey];
        } else if (cg.reuseOldNumber && existingKw) {
          noKw = existingKw;
        } else {
          kwKeysNeeded.push(kwLockKey);
          noKw = formatNomorDokumen(prefix, runningKwCounter++, tanggalCetak);
        }

        // Sesuai desain Excel user: daftar nomor faktur dipisahkan koma (contoh: 12600059278, 12600059230, ...)
        const defaultKet = cg.invoices.map((i) => i.noFaktur).join(', ');

        kwGroups.push({
          id: `KW-G-${cg.namaPelanggan}`,
          noKwitansi: noKw,
          namaPelanggan: cg.namaPelanggan,
          invoices: cg.invoices,
          totalNominal: customerGrandTotal,
          potonganKhusus: potongan > 0 ? potongan : undefined,
          terbilangText: terbilang(customerGrandTotal),
          untukPembayaran: customKet || defaultKet,
          wajibMaterai: customerGrandTotal > 5_000_000,
          tanggal: tanggalCetak,
        });
      } else if (cg.activeMode === 'Pisah') {
        cg.invoices.forEach((inv, invIdx) => {
          const kwLockKey = `KW_P_${inv.id}`;
          const manualKw = customNoKwitansiOverrides[cg.namaPelanggan]?.trim();
          const useExistingForThisInvoice =
            cg.reuseOldNumber && Boolean(inv.noKwitansi);

          let noKw: string;
          if (manualKw && cg.invoices.length === 1) {
            noKw = manualKw;
          } else if (lockedNumbersMap[kwLockKey]) {
            noKw = lockedNumbersMap[kwLockKey];
          } else if (useExistingForThisInvoice && inv.noKwitansi) {
            noKw = inv.noKwitansi;
          } else {
            kwKeysNeeded.push(kwLockKey);
            noKw = formatNomorDokumen(prefix, runningKwCounter++, tanggalCetak);
          }

          const defaultKet = inv.noFaktur;
          const kwPotongan = invIdx === 0 && potongan > 0 ? potongan : 0;
          const netNominal = Math.max(0, inv.nominal - kwPotongan);

          kwGroups.push({
            id: `KW-P-${inv.id}`,
            noKwitansi: noKw,
            namaPelanggan: cg.namaPelanggan,
            invoices: [inv],
            totalNominal: netNominal,
            potonganKhusus: kwPotongan > 0 ? kwPotongan : undefined,
            terbilangText: terbilang(netNominal),
            untukPembayaran: customKet
              ? `${customKet} (${inv.noFaktur})`
              : defaultKet,
            wajibMaterai: netNominal > 5_000_000,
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
    customNoKwitansiOverrides,
    lockedNumbersMap,
  ]);

  const activePrintSequenceMode: PrintSequenceMode =
    settings.printerKalibrasi.urutanCetakDuaDokumen || 'PASANGKAN_PER_PELANGGAN';

  // Susun antrean dokumen 2-per-lembar (Atas 5.5" & Bawah 5.5") sesuai mode urutan cetak pilihan user
  const { orderedPrintItems, totalPhysicalSheets11In } = useMemo(() => {
    const rawQueue: Array<
      | { kind: 'TT'; tt: TandaTerimaGroupPreview; mustStartNewSheetBefore?: boolean }
      | { kind: 'KW'; kw: KwitansiGroupPreview; mustStartNewSheetBefore?: boolean }
    > = [];

    if (activePrintSequenceMode === 'PASANGKAN_PER_PELANGGAN') {
      customerGroups.forEach((cg) => {
        const custTTs = tandaTerimaGroups.filter(
          (t) => t.namaPelanggan === cg.namaPelanggan
        );
        const custKws = kwitansiGroups.filter(
          (k) => k.namaPelanggan === cg.namaPelanggan
        );
        if (
          cg.activeTTMode === 'Pisah' &&
          cg.activeMode === 'Pisah' &&
          custTTs.length === custKws.length
        ) {
          custTTs.forEach((tt, idx) => {
            rawQueue.push({ kind: 'TT', tt });
            rawQueue.push({ kind: 'KW', kw: custKws[idx] });
          });
        } else {
          custTTs.forEach((tt) => rawQueue.push({ kind: 'TT', tt }));
          custKws.forEach((kw) => rawQueue.push({ kind: 'KW', kw }));
        }
      });
    } else if (activePrintSequenceMode === 'PISAH_LEMBAR_TT_KW') {
      tandaTerimaGroups.forEach((tt) => rawQueue.push({ kind: 'TT', tt }));
      kwitansiGroups.forEach((kw, idx) =>
        rawQueue.push({
          kind: 'KW',
          kw,
          mustStartNewSheetBefore: idx === 0 && tandaTerimaGroups.length > 0,
        })
      );
    } else if (activePrintSequenceMode === 'HANYA_TT') {
      tandaTerimaGroups.forEach((tt) => rawQueue.push({ kind: 'TT', tt }));
    } else if (activePrintSequenceMode === 'HANYA_KW') {
      kwitansiGroups.forEach((kw) => rawQueue.push({ kind: 'KW', kw }));
    } else {
      // 'SEMUA_TT_LALU_KW'
      tandaTerimaGroups.forEach((tt) => rawQueue.push({ kind: 'TT', tt }));
      kwitansiGroups.forEach((kw) => rawQueue.push({ kind: 'KW', kw }));
    }

    const items: OrderedPrintDocItem[] = [];
    let currentLembar = 1;
    let currentSlot: 'ATAS' | 'BAWAH' = 'ATAS';

    rawQueue.forEach((raw) => {
      const isFullSheet = raw.kind === 'TT' && raw.tt.isFullPageA4;
      const needsNewSheet = Boolean(raw.mustStartNewSheetBefore || isFullSheet);

      if (needsNewSheet && items.length > 0) {
        const prev = items[items.length - 1];
        if (!prev.forcePageBreakAfter) {
          prev.forcePageBreakAfter = true;
          currentLembar += 1;
          currentSlot = 'ATAS';
        }
      }

      if (isFullSheet && raw.kind === 'TT') {
        items.push({
          kind: 'TT',
          id: raw.tt.id,
          tt: raw.tt,
          lembarKe: currentLembar,
          posisiLembar: 'UTUH_A4',
          forcePageBreakAfter: true,
        });
        currentLembar += 1;
        currentSlot = 'ATAS';
        return;
      }

      const isBottom = currentSlot === 'BAWAH';
      if (raw.kind === 'TT') {
        items.push({
          kind: 'TT',
          id: raw.tt.id,
          tt: raw.tt,
          lembarKe: currentLembar,
          posisiLembar: currentSlot,
          forcePageBreakAfter: isBottom,
        });
      } else {
        items.push({
          kind: 'KW',
          id: raw.kw.id,
          kw: raw.kw,
          lembarKe: currentLembar,
          posisiLembar: currentSlot,
          forcePageBreakAfter: isBottom,
        });
      }

      if (isBottom) {
        currentLembar += 1;
        currentSlot = 'ATAS';
      } else {
        currentSlot = 'BAWAH';
      }
    });

    if (items.length > 0) {
      items[items.length - 1].forcePageBreakAfter = false;
    }

    const totalSheets =
      items.length === 0 ? 0 : items[items.length - 1].lembarKe;

    return {
      orderedPrintItems: items,
      totalPhysicalSheets11In: totalSheets,
    };
  }, [
    activePrintSequenceMode,
    customerGroups,
    tandaTerimaGroups,
    kwitansiGroups,
  ]);

  const isA4StandardMode = settings.printerKalibrasi.ukuranKertas === 'A4';
  const allActiveSheetsAreFullA4 =
    orderedPrintItems.length > 0 &&
    orderedPrintItems.every(
      (item) => item.kind === 'TT' && item.tt.isFullPageA4
    );
  const shouldUseA4RootPage = isA4StandardMode || allActiveSheetsAreFullA4;

  const physicalPrintSheets = useMemo(() => {
    const sheets: Array<{
      lembarKe: number;
      isFullPageA4: boolean;
      items: OrderedPrintDocItem[];
    }> = [];

    orderedPrintItems.forEach((item) => {
      const isFull = item.kind === 'TT' && item.tt.isFullPageA4;
      const existing = sheets.find((s) => s.lembarKe === item.lembarKe);
      if (existing && !isFull && !existing.isFullPageA4) {
        existing.items.push(item);
      } else {
        sheets.push({
          lembarKe: item.lembarKe,
          isFullPageA4: isFull,
          items: [item],
        });
      }
    });

    return sheets;
  }, [orderedPrintItems]);

  const orderedKwitansiItems = useMemo(
    () =>
      orderedPrintItems.filter(
        (item): item is Extract<OrderedPrintDocItem, { kind: 'KW' }> =>
          item.kind === 'KW'
      ),
    [orderedPrintItems]
  );

  useEffect(() => {
    if (orderedKwitansiItems.length === 0) {
      setSelectedSingleKwId('');
      return;
    }
    if (!orderedKwitansiItems.some((k) => k.id === selectedSingleKwId)) {
      const firstUnprinted = orderedKwitansiItems.find(
        (k) => !printedSingleDocIds[k.id]
      );
      setSelectedSingleKwId(
        firstUnprinted ? firstUnprinted.id : orderedKwitansiItems[0].id
      );
    }
  }, [orderedKwitansiItems, selectedSingleKwId, printedSingleDocIds]);

  const clearSinglePrintClasses = () => {
    if (singlePrintTimerRef.current !== null) {
      window.clearTimeout(singlePrintTimerRef.current);
      singlePrintTimerRef.current = null;
    }
    document.body.classList.remove('is-printing-single-doc');
    Object.values(docCardRefs.current).forEach((el) => {
      el?.classList.remove('print-single-target');
    });
  };

  useEffect(() => {
    return () => {
      clearSinglePrintClasses();
    };
  }, []);

  // Combined ESC/P 80-col preview string (mengikuti urutan cetak aktif)
  const escpPreviewText = useMemo(() => {
    const pages: string[] = [];
    orderedPrintItems.forEach((item) => {
      if (item.kind === 'TT') {
        const tt = item.tt;
        pages.push(
          generateEscpTandaTerima({
            namaPelanggan: tt.namaPelanggan,
            noTandaTerima: tt.noTandaTerima,
            keterangan: tt.keterangan,
            invoices: tt.invoices,
            grandTotalNominal: tt.grandTotalNominal,
            halamanKe: tt.halamanKe,
            totalHalaman: tt.totalHalaman,
            potonganKhusus: tt.potonganKhusus,
            settings,
            includeEscBytes: false,
          })
        );
      } else {
        const kw = item.kw;
        pages.push(
          generateEscpKwitansi({
            namaPelanggan: kw.namaPelanggan,
            noKwitansi: kw.noKwitansi,
            untukPembayaran: kw.untukPembayaran,
            invoices: kw.invoices,
            potonganKhusus: kw.potonganKhusus,
            settings,
            tanggalCetakYmd: kw.tanggal,
            includeEscBytes: false,
          })
        );
      }
    });
    return buildCompleteEscpPayload(
      pages,
      settings.printerKalibrasi.ukuranKertas,
      false,
      settings.printerKalibrasi.modeCondensed80Col
    );
  }, [orderedPrintItems, settings]);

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
      const shouldLockTT = activePrintSequenceMode !== 'HANYA_KW';
      const shouldLockKw = activePrintSequenceMode !== 'HANYA_TT';

      const activeKwKeysToIssue = shouldLockKw ? newKwKeysToIssue : [];
      const activeTTKeysToIssue = shouldLockTT ? newTTKeysToIssue : [];

      const prefix = settings.prefixKwitansi.trim() || 'KW';
      const newLockedMap: Record<string, string> = { ...lockedNumbersMap };
      let finalKwCounter = shouldLockKw
        ? Math.max(settings.counterKwitansi, nextKwCounterAfterPrint)
        : settings.counterKwitansi;
      let finalTTCounter = shouldLockTT
        ? Math.max(settings.counterTT, nextTTCounterAfterPrint)
        : settings.counterTT;

      // Jika butuh nomor baru dan sedang terhubung ke Google Sheets, minta nomor atomik dari LockService server
      if (
        isConnectedToSheets &&
        (activeKwKeysToIssue.length > 0 || activeTTKeysToIssue.length > 0)
      ) {
        const atomicRes = await issueNumbersFromSheets(
          activeKwKeysToIssue.length,
          activeTTKeysToIssue.length
        );
        if (atomicRes.ok) {
          if (
            shouldLockKw &&
            atomicRes.issuedKwSequences &&
            atomicRes.issuedKwSequences.length === activeKwKeysToIssue.length
          ) {
            activeKwKeysToIssue.forEach((key, idx) => {
              newLockedMap[key] = formatNomorDokumen(
                prefix,
                atomicRes.issuedKwSequences![idx],
                tanggalCetak
              );
            });
          }
          if (
            shouldLockTT &&
            atomicRes.issuedTTSequences &&
            atomicRes.issuedTTSequences.length === activeTTKeysToIssue.length
          ) {
            activeTTKeysToIssue.forEach((key, idx) => {
              newLockedMap[key] = formatNomorDokumen(
                'TT/DEE',
                atomicRes.issuedTTSequences![idx],
                tanggalCetak
              );
            });
          }
          if (shouldLockKw && atomicRes.counterKwitansi !== undefined) {
            finalKwCounter = atomicRes.counterKwitansi;
          }
          if (shouldLockTT && atomicRes.counterTT !== undefined) {
            finalTTCounter = atomicRes.counterTT;
          }
        }
      }

      // Kunci nomor dari preview untuk key yang belum terisi dari server
      if (shouldLockKw) {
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
      }

      const getTTLockKey = (tt: TandaTerimaGroupPreview) =>
        tt.id.startsWith('TT-P-')
          ? `TT_P_${tt.id.replace('TT-P-', '')}`
          : `TT_CUST_${tt.namaPelanggan}`;

      if (shouldLockTT) {
        tandaTerimaGroups.forEach((tt) => {
          const k = getTTLockKey(tt);
          if (!newLockedMap[k]) newLockedMap[k] = tt.noTandaTerima;
        });
      }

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
          const lockKey = getTTLockKey(tt);
          return {
            ...tt,
            noTandaTerima: newLockedMap[lockKey] || tt.noTandaTerima,
          };
        }
      );

      setLockedNumbersMap(newLockedMap);

      // Petakan nomor ke masing-masing faktur (Tanpa pernah menulis 'TT-CETAK' ke noKwitansi!)
      const invoiceToKwMap = new Map<string, string>();
      if (shouldLockKw) {
        frozenKwGroups.forEach((kw) => {
          kw.invoices.forEach((inv) => {
            invoiceToKwMap.set(inv.id, kw.noKwitansi);
          });
        });
      }

      const invoiceToTTMap = new Map<string, string>();
      if (shouldLockTT) {
        frozenTTGroups.forEach((tt) => {
          tt.invoices.forEach((inv) => {
            invoiceToTTMap.set(inv.id, tt.noTandaTerima);
          });
        });
      }

      const sheetUpdates: SheetWriteBackUpdate[] = [];
      const updatedSelectedInvoices: InvoiceRecord[] = [];

      selectedInvoices.forEach((inv) => {
        const cg = customerGroups.find(
          (g) => g.namaPelanggan === inv.namaPelanggan
        );
        const isTanpaKwitansi = cg?.activeMode === 'Tidak Wajib';
        const assignedKw =
          !shouldLockKw || isTanpaKwitansi
            ? inv.noKwitansi
            : invoiceToKwMap.get(inv.id) || inv.noKwitansi;
        const assignedTT = !shouldLockTT
          ? inv.noTandaTerima
          : invoiceToTTMap.get(inv.id) || inv.noTandaTerima;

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

  const issueAndLockSingleItem = async (item: OrderedPrintDocItem) => {
    setIsSavingPrint(true);
    try {
      const newLockedMap: Record<string, string> = { ...lockedNumbersMap };
      let finalKwCounter = settings.counterKwitansi;
      let finalTTCounter = settings.counterTT;

      const sheetUpdates: SheetWriteBackUpdate[] = [];
      const updatedInvoices: InvoiceRecord[] = [];

      if (item.kind === 'KW') {
        const kw = item.kw;
        const lockKey = kw.id.startsWith('KW-G-')
          ? `KW_G_${kw.namaPelanggan}`
          : `KW_P_${kw.id.replace('KW-P-', '')}`;
        const needsNewKw =
          newKwKeysToIssue.includes(lockKey) && !lockedNumbersMap[lockKey];

        if (needsNewKw) {
          if (isConnectedToSheets) {
            const atomicRes = await issueNumbersFromSheets(1, 0);
            if (atomicRes.ok && atomicRes.counterKwitansi !== undefined) {
              finalKwCounter = Math.max(
                finalKwCounter,
                atomicRes.counterKwitansi
              );
            } else {
              finalKwCounter = Math.max(
                finalKwCounter,
                settings.counterKwitansi + 1
              );
            }
          } else {
            finalKwCounter = Math.max(
              finalKwCounter,
              settings.counterKwitansi + 1
            );
          }
        }

        newLockedMap[lockKey] = kw.noKwitansi;
        setLockedNumbersMap(newLockedMap);

        kw.invoices.forEach((inv) => {
          const updatedInv: InvoiceRecord = {
            ...inv,
            noKwitansi: kw.noKwitansi,
            tanggalDibawa: inv.tanggalDibawa || tanggalCetak,
          };
          updatedInvoices.push(updatedInv);
          sheetUpdates.push({
            rowIndex: inv.rowIndex,
            sheetName: inv.sheetName,
            noFaktur: inv.noFaktur,
            noKwitansi: kw.noKwitansi,
            noTandaTerima: inv.noTandaTerima,
            nominal: inv.nominal,
            tanggalDibawa: updatedInv.tanggalDibawa,
          });
        });
      } else {
        const tt = item.tt;
        const lockKey = tt.id.startsWith('TT-P-')
          ? `TT_P_${tt.id.replace('TT-P-', '')}`
          : `TT_CUST_${tt.namaPelanggan}`;
        const needsNewTT =
          newTTKeysToIssue.includes(lockKey) && !lockedNumbersMap[lockKey];

        if (needsNewTT) {
          if (isConnectedToSheets) {
            const atomicRes = await issueNumbersFromSheets(0, 1);
            if (atomicRes.ok && atomicRes.counterTT !== undefined) {
              finalTTCounter = Math.max(finalTTCounter, atomicRes.counterTT);
            } else {
              finalTTCounter = Math.max(
                finalTTCounter,
                settings.counterTT + 1
              );
            }
          } else {
            finalTTCounter = Math.max(finalTTCounter, settings.counterTT + 1);
          }
        }

        newLockedMap[lockKey] = tt.noTandaTerima;
        setLockedNumbersMap(newLockedMap);

        tt.invoices.forEach((inv) => {
          const updatedInv: InvoiceRecord = {
            ...inv,
            noTandaTerima: tt.noTandaTerima,
            tanggalDibawa: inv.tanggalDibawa || tanggalCetak,
          };
          updatedInvoices.push(updatedInv);
          sheetUpdates.push({
            rowIndex: inv.rowIndex,
            sheetName: inv.sheetName,
            noFaktur: inv.noFaktur,
            noKwitansi: inv.noKwitansi,
            noTandaTerima: tt.noTandaTerima,
            nominal: inv.nominal,
            tanggalDibawa: updatedInv.tanggalDibawa,
          });
        });
      }

      const nextSettings: AppSettings = {
        ...settings,
        counterKwitansi: finalKwCounter,
        counterTT: finalTTCounter,
      };

      await onCommitPrintNumbersAndWriteBack(
        updatedInvoices,
        nextSettings,
        sheetUpdates
      );
    } finally {
      setIsSavingPrint(false);
    }
  };

  const handlePrintSingleDocument = (item: OrderedPrintDocItem) => {
    const targetEl = docCardRefs.current[item.id];
    if (!targetEl) {
      onNotify('Dokumen belum siap untuk dicetak');
      return;
    }

    clearSinglePrintClasses();
    document.body.classList.add('is-printing-single-doc');
    targetEl.classList.add('print-single-target');

    const cleanup = () => {
      clearSinglePrintClasses();
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    singlePrintTimerRef.current = window.setTimeout(cleanup, 60_000);

    try {
      window.focus();
      window.print();
    } catch (err) {
      console.error('Gagal membuka dialog printer untuk cetak 1 dokumen:', err);
      cleanup();
    }

    setPrintedSingleDocIds((prev) => {
      const next = { ...prev, [item.id]: true };
      if (item.kind === 'KW') {
        const currentIdx = orderedKwitansiItems.findIndex(
          (k) => k.id === item.id
        );
        const nextUnprinted =
          orderedKwitansiItems
            .slice(currentIdx + 1)
            .find((k) => !next[k.id]) ||
          orderedKwitansiItems.find((k) => !next[k.id]);
        if (nextUnprinted) {
          setSelectedSingleKwId(nextUnprinted.id);
        }
      }
      return next;
    });

    void issueAndLockSingleItem(item);
  };

  const handlePrintAndSave = () => {
    if (selectedInvoices.length === 0) {
      onNotify('Pilih minimal 1 faktur untuk dicetak');
      return;
    }
    if (orderedPrintItems.length === 0) {
      onNotify('Tidak ada dokumen aktif pada filter urutan cetak saat ini');
      return;
    }
    // Pastikan mode cetak 1-dokumen dibersihkan sebelum cetak massal seluruh antrean
    clearSinglePrintClasses();
    // Panggil window.print() secara SINKRON langsung di dalam event klik user
    // agar browser (Chrome/Edge) tidak memblokir dialog printer karena hilangnya user gesture setelah await fetch
    try {
      window.focus();
      window.print();
    } catch (err) {
      console.error('Gagal membuka dialog printer:', err);
    }
    // Kunci nomor Kwitansi & Tanda Terima serta simpan ke Google Sheets di latar belakang tanpa memblokir printer
    void issueAndLockNumbers();
  };

  const handleSaveNumbersOnly = async () => {
    if (selectedInvoices.length === 0) {
      onNotify('Pilih minimal 1 faktur terlebih dahulu');
      return;
    }
    await issueAndLockNumbers();
  };

  const handleDownloadPrn = async () => {
    if (selectedInvoices.length === 0 || orderedPrintItems.length === 0) {
      onNotify('Tidak ada dokumen untuk diunduh');
      return;
    }
    // Kunci nomor terlebih dahulu (Perbaikan D3)
    const { frozenTTGroups, frozenKwGroups } = await issueAndLockNumbers();
    const frozenTTById = new Map(frozenTTGroups.map((t) => [t.id, t]));
    const frozenKwById = new Map(frozenKwGroups.map((k) => [k.id, k]));

    const rawPages: string[] = [];
    orderedPrintItems.forEach((item) => {
      if (item.kind === 'TT') {
        const tt = frozenTTById.get(item.id) || item.tt;
        rawPages.push(
          generateEscpTandaTerima({
            namaPelanggan: tt.namaPelanggan,
            noTandaTerima: tt.noTandaTerima,
            keterangan: tt.keterangan,
            invoices: tt.invoices,
            grandTotalNominal: tt.grandTotalNominal,
            halamanKe: tt.halamanKe,
            totalHalaman: tt.totalHalaman,
            potonganKhusus: tt.potonganKhusus,
            settings,
            includeEscBytes: true,
          })
        );
      } else {
        const kw = frozenKwById.get(item.id) || item.kw;
        rawPages.push(
          generateEscpKwitansi({
            namaPelanggan: kw.namaPelanggan,
            noKwitansi: kw.noKwitansi,
            untukPembayaran: kw.untukPembayaran,
            invoices: kw.invoices,
            potonganKhusus: kw.potonganKhusus,
            settings,
            tanggalCetakYmd: kw.tanggal,
            includeEscBytes: true,
          })
        );
      }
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
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    const MAX_PDF_BYTES = 25 * 1024 * 1024;
    const newItems: UploadedPdfAttachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (
        f.type !== 'application/pdf' &&
        !f.name.toLowerCase().endsWith('.pdf')
      ) {
        onNotify(`File ${f.name} bukan PDF`, 'error');
        continue;
      }
      if (f.size === 0 || f.size > MAX_PDF_BYTES) {
        onNotify(
          `Ukuran file ${f.name} harus antara 1 byte hingga 25 MB`,
          'error'
        );
        continue;
      }
      try {
        const buf = await f.arrayBuffer();
        newItems.push({
          id: `PDF-${Date.now()}-${i}`,
          name: f.name,
          size: f.size,
          bytes: new Uint8Array(buf),
        });
      } catch {
        onNotify(`Gagal membaca file PDF ${f.name}`, 'error');
      }
    }
    if (newItems.length > 0) {
      setPdfAttachmentsByCustomer((prev) => ({
        ...prev,
        [activePdfCustomer]: [...(prev[activePdfCustomer] || []), ...newItems],
      }));
      onNotify(
        `${newItems.length} file PDF ditambahkan untuk ${activePdfCustomer}`,
        'success'
      );
    }
    e.target.value = '';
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
          potonganKhusus: cg.potonganKhusus,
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
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    <div className="space-y-5 pb-20 md:pb-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT PANEL: Pengaturan Cetak & Kwitansi per Pelanggan */}
        <div className="xl:col-span-4 space-y-3 no-print">
          <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] overflow-hidden shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
            {/* Dark #1D1D1F Panel Header */}
            <div className="bg-[#1D1D1F] text-[#FFFFFF] px-5 py-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#FFFFFF]">
                  Pengaturan Cetak ({selectedInvoices.length} Faktur)
                </h2>
                <p className="text-[12px] text-[#F5F5F7]/70 mt-0.5">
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
                className="px-3 min-h-[36px] rounded-xl text-xs font-mono border border-[#FFFFFF]/15 bg-[#FFFFFF]/10 focus:bg-[#FFFFFF] focus:text-[#1D1D1F] focus:border-[#0066CC] focus:outline-none text-[#FFFFFF]"
                title="Tanggal Cetak Dokumen"
              />
            </div>

            <div className="p-5">
              {customerGroups.length === 0 ? (
                <div className="py-8 text-center bg-[#F5F5F7] rounded-2xl border border-dashed border-[#1D1D1F]/[0.16] p-5">
                  <p className="text-[13px] font-semibold text-[#1D1D1F] mb-1">
                    Belum ada faktur yang dipilih
                  </p>
                  <p className="text-xs text-[#1D1D1F]/65 mb-4">
                    Centang faktur di tab Data Faktur atau muat contoh faktur di
                    bawah:
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectBatch(
                        invoices
                          .filter((i) => i.status !== 'Selesai / Arsip')
                          .slice(0, 4)
                          .map((i) => i.id)
                      )
                    }
                    className="px-4 py-2 bg-[#1D1D1F] text-[#FFFFFF] rounded-full text-xs font-medium hover:bg-[#1D1D1F]/90 cursor-pointer transition-all"
                  >
                    Muat 4 Faktur Contoh
                  </button>
                </div>
              ) : (
                <div className="space-y-3.5 max-h-[68vh] overflow-y-auto pr-1">
                  {customerGroups.map((cg) => {
                    const grossGroup = cg.invoices.reduce(
                      (s, i) => s + i.nominal,
                      0
                    );
                    const totalGroup = Math.max(
                      0,
                      grossGroup - (cg.potonganKhusus || 0)
                    );
                    const previewKwForCustomer = kwitansiGroups.filter(
                      (k) => k.namaPelanggan === cg.namaPelanggan
                    );

                    return (
                      <div
                        key={cg.namaPelanggan}
                        className="p-4 rounded-2xl border border-[#1D1D1F]/[0.12] bg-[#F5F5F7] space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-semibold text-[#1D1D1F] tracking-[-0.01em]">
                              {cg.namaPelanggan}
                            </div>
                            <div className="text-xs text-[#1D1D1F]/65 font-mono tabular-nums mt-0.5">
                              {cg.invoices.length} Faktur ·{' '}
                              {cg.potonganKhusus > 0 ? 'Net:' : 'Total:'}{' '}
                              <span className="font-semibold text-[#1D1D1F]">
                                {formatRupiah(totalGroup)}
                              </span>
                            </div>
                            {cg.potonganKhusus > 0 && (
                              <div className="text-[11px] font-mono tabular-nums text-[#0066CC] mt-0.5">
                                Subtotal {formatRupiah(grossGroup)} − Potongan{' '}
                                {formatRupiahKurung(cg.potonganKhusus)}
                              </div>
                            )}
                          </div>
                          {totalGroup > 5_000_000 &&
                            cg.activeMode !== 'Tidak Wajib' && (
                              <span className="px-2.5 py-1 rounded-full bg-[#1D1D1F] text-[#FFFFFF] text-[10px] font-semibold tracking-tight shrink-0">
                                Materai 10.000
                              </span>
                            )}
                        </div>

                        {cg.isAntofrozen && (
                          <div className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#0066CC]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#1D1D1F]">
                              Potongan Khusus Antofrozen:
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-[#1D1D1F]/70">
                                Rp (
                              </span>
                              <input
                                type="number"
                                min={0}
                                step={1000}
                                aria-label={`Potongan khusus untuk ${cg.namaPelanggan}`}
                                value={cg.potonganKhusus}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0,
                                    Number(e.target.value) || 0
                                  );
                                  setPotonganOverrides((prev) => ({
                                    ...prev,
                                    [cg.namaPelanggan]: val,
                                  }));
                                }}
                                className="w-24 px-2 py-1 rounded-lg text-right font-mono font-semibold text-[#1D1D1F] bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] focus:outline-none focus:border-[#0066CC]"
                              />
                              <span className="font-mono font-semibold text-[#1D1D1F]/70">
                                )
                              </span>
                              {cg.potonganKhusus !==
                                DEFAULT_POTONGAN_ANTOFROZEN && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPotonganOverrides((prev) => ({
                                      ...prev,
                                      [cg.namaPelanggan]:
                                        DEFAULT_POTONGAN_ANTOFROZEN,
                                    }))
                                  }
                                  className="px-2 py-1 rounded-lg text-[10.5px] font-semibold bg-[#0066CC]/10 text-[#0066CC] hover:bg-[#0066CC]/20 cursor-pointer"
                                >
                                  11.000
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Daftar Faktur dengan Edit Nominal Cepat */}
                        <div className="bg-[#FFFFFF] rounded-xl border border-[#1D1D1F]/[0.1] divide-y divide-[#1D1D1F]/[0.06] overflow-hidden">
                          {cg.invoices.map((inv) => {
                            const isZero = !inv.nominal || inv.nominal === 0;
                            const isEditing = editingNominalId === inv.id;
                            return (
                              <div
                                key={inv.id}
                                className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="font-mono text-[#1D1D1F]/65 truncate">
                                  <span className="font-semibold text-[#1D1D1F]">
                                    {inv.noFaktur}
                                  </span>
                                  {inv.noKwitansi && (
                                    <span className="ml-1.5 text-[11px] text-[#1D1D1F] bg-[#1D1D1F]/[0.08] px-1.5 py-0.5 rounded font-semibold">
                                      {inv.noKwitansi}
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
                                        className="w-24 px-2 py-1 rounded-lg text-xs font-mono border border-[#1D1D1F] bg-[#FFFFFF] text-right focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleSaveInlineNominal(inv.id)
                                        }
                                        aria-label="Simpan nominal"
                                        className="p-1 rounded-lg bg-[#1D1D1F] text-[#FFFFFF] cursor-pointer"
                                      >
                                        <Check className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingNominalId(inv.id);
                                        setEditingNominalValue(
                                          inv.nominal ? String(inv.nominal) : ''
                                        );
                                      }}
                                      className={`inline-flex items-center gap-1 font-mono px-2 py-0.5 rounded-lg tabular-nums cursor-pointer transition-colors ${
                                        isZero
                                          ? 'bg-[#1D1D1F]/[0.08] text-[#1D1D1F] font-semibold'
                                          : 'text-[#1D1D1F] font-semibold hover:bg-[#F5F5F7]'
                                      }`}
                                      title="Klik untuk ubah nominal faktur"
                                    >
                                      {isZero
                                        ? 'Rp 0 (Isi)'
                                        : formatRupiah(inv.nominal)}
                                      <Edit3 className="w-2.5 h-2.5 text-[#1D1D1F]/50" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Opsi Mode Kwitansi (Apple Pro Dark Segmented Control) */}
                        <div>
                          <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1.5">
                            Opsi Cetak Kwitansi
                          </label>
                          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#1D1D1F]/[0.07] border border-[#1D1D1F]/[0.1]">
                            {(
                              [
                                { mode: 'Gabung', label: 'Gabungan (1 Kw)' },
                                { mode: 'Pisah', label: 'Sendiri / Pisah' },
                                { mode: 'Tidak Wajib', label: 'Tanpa Kwitansi' },
                              ] as { mode: AturanKwitansi; label: string }[]
                            ).map(({ mode, label }) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => {
                                  setModeOverrides((prev) => ({
                                    ...prev,
                                    [cg.namaPelanggan]: mode,
                                  }));
                                  setLockedNumbersMap({});
                                  if (
                                    mode !== 'Tidak Wajib' &&
                                    activePrintSequenceMode === 'HANYA_TT'
                                  ) {
                                    updateCalibration({
                                      urutanCetakDuaDokumen:
                                        'PASANGKAN_PER_PELANGGAN',
                                    });
                                  } else if (
                                    mode === 'Tidak Wajib' &&
                                    activePrintSequenceMode === 'HANYA_KW'
                                  ) {
                                    updateCalibration({
                                      urutanCetakDuaDokumen:
                                        'PASANGKAN_PER_PELANGGAN',
                                    });
                                  }
                                }}
                                className={`py-1.5 px-2 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                                  cg.activeMode === mode
                                    ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                                    : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Opsi Cetak Tanda Terima (Apple Pro Dark Segmented Control) */}
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="block text-[11px] font-semibold text-[#1D1D1F]/70">
                              Opsi Cetak Tanda Terima
                            </label>
                            <span
                              className={`text-[11px] font-medium ${
                                cg.activeTTMode === 'Gabung' &&
                                cg.invoices.length > 5
                                  ? 'text-[#0066CC]'
                                  : 'text-[#1D1D1F]/60'
                              }`}
                            >
                              {cg.activeTTMode === 'Tidak Wajib'
                                ? 'Nonaktif'
                                : cg.activeTTMode === 'Pisah'
                                ? `${cg.invoices.length} TT terpisah (1/2 hal)`
                                : cg.invoices.length > 5
                                ? 'Otomatis A4 Utuh (>5 faktur)'
                                : '1/2 Hal (≤5 faktur)'}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#1D1D1F]/[0.07] border border-[#1D1D1F]/[0.1]">
                            {(
                              [
                                { mode: 'Gabung', label: 'Gabungan (1 TT)' },
                                { mode: 'Pisah', label: 'Sendiri / Pisah' },
                                { mode: 'Tidak Wajib', label: 'Tanpa TT' },
                              ] as { mode: AturanKwitansi; label: string }[]
                            ).map(({ mode, label }) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => {
                                  setTTModeOverrides((prev) => ({
                                    ...prev,
                                    [cg.namaPelanggan]: mode,
                                  }));
                                  setLockedNumbersMap({});
                                  if (
                                    mode !== 'Tidak Wajib' &&
                                    activePrintSequenceMode === 'HANYA_KW'
                                  ) {
                                    updateCalibration({
                                      urutanCetakDuaDokumen:
                                        'PASANGKAN_PER_PELANGGAN',
                                    });
                                  } else if (
                                    mode === 'Tidak Wajib' &&
                                    activePrintSequenceMode === 'HANYA_TT'
                                  ) {
                                    updateCalibration({
                                      urutanCetakDuaDokumen:
                                        'PASANGKAN_PER_PELANGGAN',
                                    });
                                  }
                                }}
                                className={`py-1.5 px-2 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                                  cg.activeTTMode === mode
                                    ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                                    : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {!cg.includeTT && cg.activeMode === 'Tidak Wajib' && (
                          <div className="p-2.5 rounded-xl bg-[#1D1D1F]/[0.05] border border-[#1D1D1F]/[0.12] text-[11px] text-[#1D1D1F]/80">
                            Kwitansi &amp; Tanda Terima sama-sama dinonaktifkan
                            untuk pelanggan ini.
                          </div>
                        )}

                        {/* Peringatan D4 jika faktur baru digabung dengan faktur lama */}
                        {cg.hasMixedNewAndOld && (
                          <div className="p-3 rounded-xl bg-[#1D1D1F]/[0.06] border border-[#1D1D1F]/[0.15] text-xs text-[#1D1D1F]">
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
                            <div className="p-3 rounded-xl bg-[#FFFFFF] border border-[#1D1D1F]/[0.1] space-y-2">
                              <div className="text-[11px] font-medium text-[#1D1D1F]/65">
                                Nomor Kwitansi Sudah Ada
                              </div>
                              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.08]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReuseOldNumberOverrides((prev) => ({
                                      ...prev,
                                      [cg.namaPelanggan]: true,
                                    }));
                                    setLockedNumbersMap({});
                                  }}
                                  className={`py-1.5 px-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                                    cg.reuseOldNumber
                                      ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-2xs'
                                      : 'text-[#1D1D1F]/70'
                                  }`}
                                >
                                  Pakai Nomor Lama
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReuseOldNumberOverrides((prev) => ({
                                      ...prev,
                                      [cg.namaPelanggan]: false,
                                    }));
                                    setLockedNumbersMap({});
                                  }}
                                  className={`py-1.5 px-2 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                                    !cg.reuseOldNumber
                                      ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-2xs'
                                      : 'text-[#1D1D1F]/70'
                                  }`}
                                >
                                  Buat Nomor Baru
                                </button>
                              </div>
                            </div>
                          )}

                        {/* Preview & Edit Langsung Nomor Kwitansi (contoh: KW0880) & Terbilang */}
                        {cg.activeMode !== 'Tidak Wajib' &&
                          previewKwForCustomer.length > 0 && (
                            <div className="p-3 rounded-xl bg-[#FFFFFF] border border-[#1D1D1F]/[0.1] space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="text-[#1D1D1F]/65 font-medium shrink-0">
                                  No. Kwitansi:
                                </span>
                                <div className="flex items-center gap-1 flex-1 justify-end">
                                  <input
                                    type="text"
                                    value={
                                      customNoKwitansiOverrides[cg.namaPelanggan] ??
                                      previewKwForCustomer[0].noKwitansi
                                    }
                                    onChange={(e) =>
                                      setCustomNoKwitansiOverrides((prev) => ({
                                        ...prev,
                                        [cg.namaPelanggan]: e.target.value,
                                      }))
                                    }
                                    title="Klik untuk ketik/ubah Nomor Kwitansi secara manual (contoh: KW0880)"
                                    className="w-36 px-2.5 py-1 rounded-lg text-right font-mono font-semibold text-[#1D1D1F] bg-[#F5F5F7] border border-[#1D1D1F]/[0.12] focus:outline-none focus:border-[#1D1D1F] focus:bg-[#FFFFFF]"
                                  />
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const kwText = previewKwForCustomer
                                        .map((k) => k.noKwitansi)
                                        .join(', ');
                                      await copyTextSafe(kwText);
                                      onNotify(`No. Kwitansi disalin: ${kwText}`);
                                    }}
                                    className="p-1.5 rounded-lg bg-[#1D1D1F] hover:bg-[#1D1D1F]/85 text-[#FFFFFF] cursor-pointer"
                                    title="Salin Nomor Kwitansi"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              <div className="text-[11px] text-[#1D1D1F]/65 italic leading-snug">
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
                            placeholder={`Untuk pembayaran: ${cg.invoices
                              .map((i) => i.noFaktur)
                              .join(', ')}`}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-[#FFFFFF] border border-[#1D1D1F]/[0.12] focus:outline-none focus:border-[#1D1D1F]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT PANEL: 3 Tab Output (LX-300+II Browser Print, Raw ESC/P, Gabung PDF) */}
        <div className="xl:col-span-8 space-y-4">
          {/* Output Tab Selector & Primary Actions (Apple Pro Dark/Gray Segmented Control Bar) */}
          <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] p-3.5 flex flex-wrap items-center justify-between gap-3 no-print shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
            <div className="flex flex-wrap items-center gap-1 bg-[#F5F5F7] p-1 rounded-full border border-[#1D1D1F]/[0.1]">
              <button
                type="button"
                onClick={() => setActiveOutputTab('dotmatrix')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                  activeOutputTab === 'dotmatrix'
                    ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                    : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak LX-300+II (9.5&quot; × 11&quot;)</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveOutputTab('escp')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                  activeOutputTab === 'escp'
                    ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                    : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                }`}
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>Raw ESC/P (.prn)</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveOutputTab('pdf')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                  activeOutputTab === 'pdf'
                    ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-xs'
                    : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Gabung PDF</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeOutputTab === 'dotmatrix' && (
                <>
                  {/* Pilihan Mode Urutan Cetak 2-Dokumen per Lembar Continuous Form */}
                  <div className="inline-flex items-center gap-1.5 bg-[#F5F5F7] px-3 py-1.5 rounded-full border border-[#1D1D1F]/[0.12]">
                    <span className="text-[11px] font-semibold text-[#1D1D1F]/70">
                      Urutan 2/Lembar:
                    </span>
                    <select
                      value={activePrintSequenceMode}
                      onChange={(e) =>
                        updateCalibration({
                          urutanCetakDuaDokumen: e.target
                            .value as PrintSequenceMode,
                        })
                      }
                      className="bg-transparent text-[12px] font-semibold text-[#1D1D1F] focus:outline-none cursor-pointer"
                      title="Atur urutan pasangan dokumen Atas (1/2) dan Bawah (2/2) pada kertas Continuous Form 11 inch"
                    >
                      <option value="PASANGKAN_PER_PELANGGAN">
                        Pasangkan per Pelanggan (Atas TT + Bawah Kwitansi)
                      </option>
                      <option value="SEMUA_TT_LALU_KW">
                        Semua TT Dulu, Lalu Semua Kwitansi (Hemat Kertas)
                      </option>
                      <option value="PISAH_LEMBAR_TT_KW">
                        Pisah Kertas TT &amp; Kwitansi (Jangan Campur 1 Lembar)
                      </option>
                      <option value="HANYA_TT">
                        Hanya Cetak Tanda Terima Saja
                      </option>
                      <option value="HANYA_KW">
                        Hanya Cetak Kwitansi Saja
                      </option>
                    </select>
                  </div>

                  {/* Ringkasan Jumlah Dokumen & Total Kertas 11" */}
                  <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold bg-[#1D1D1F]/[0.06] text-[#1D1D1F] border border-[#1D1D1F]/[0.1]">
                    <span>{orderedPrintItems.length} Dokumen</span>
                    <span className="text-[#1D1D1F]/40">·</span>
                    <span className="text-[#0066CC]">
                      {totalPhysicalSheets11In} Lembar 11&quot;
                    </span>
                  </div>

                  <div className="inline-flex items-center bg-[#F5F5F7] p-1 rounded-full border border-[#1D1D1F]/[0.1]">
                    <button
                      type="button"
                      onClick={() => setKwitansiDesignMode('FINA')}
                      className={`px-3 py-1 rounded-full text-[12px] font-medium cursor-pointer transition-all ${
                        kwitansiDesignMode === 'FINA'
                          ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-2xs'
                          : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                      }`}
                      title="Desain Kwitansi FINA AnyWhere (Format Standar PT. Dagsap)"
                    >
                      Desain FINA
                    </button>
                    <button
                      type="button"
                      onClick={() => setKwitansiDesignMode('EXCEL')}
                      className={`px-3 py-1 rounded-full text-[12px] font-medium cursor-pointer transition-all ${
                        kwitansiDesignMode === 'EXCEL'
                          ? 'bg-[#1D1D1F] text-[#FFFFFF] shadow-2xs'
                          : 'text-[#1D1D1F]/70 hover:text-[#1D1D1F]'
                      }`}
                      title="Desain Kwitansi Excel Gabungan (KW0880 + Banner Vertikal)"
                    >
                      Desain Excel (KW0880)
                    </button>
                  </div>

                  {kwitansiDesignMode === 'FINA' && (
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-[#F5F5F7] border border-[#1D1D1F]/[0.12] text-[#1D1D1F] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showRekeningBcaOnFina}
                        onChange={(e) =>
                          setShowRekeningBcaOnFina(e.target.checked)
                        }
                        className="accent-[#0066CC] rounded"
                      />
                      <span>+ Rek. Bank</span>
                    </label>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowCalibrator(!showCalibrator)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all cursor-pointer ${
                      showCalibrator
                        ? 'bg-[#1D1D1F] text-[#FFFFFF] border-[#1D1D1F]'
                        : 'bg-[#F5F5F7] text-[#1D1D1F] border-[#1D1D1F]/[0.12] hover:bg-[#1D1D1F]/[0.08]'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>Kalibrasi</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintAndSave}
                    disabled={
                      selectedInvoices.length === 0 ||
                      orderedPrintItems.length === 0
                    }
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-[13px] font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-40 cursor-pointer transition-all shadow-2xs"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak ke LX-300+II</span>
                  </button>
                </>
              )}

              {activeOutputTab === 'escp' && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyEscp}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#F5F5F7] border border-[#1D1D1F]/[0.12] text-[#1D1D1F] hover:bg-[#1D1D1F]/[0.08] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#1D1D1F]" />
                    <span>Salin 80-Kolom</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNumbersOnly}
                    disabled={selectedInvoices.length === 0 || isSavingPrint}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#1D1D1F] text-[#FFFFFF] hover:bg-[#1D1D1F]/90 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Kunci Nomor Saja</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPrn}
                    disabled={
                      selectedInvoices.length === 0 ||
                      orderedPrintItems.length === 0 ||
                      isSavingPrint
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-40 cursor-pointer transition-all"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Kunci &amp; Unduh .prn</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* macOS Control Center Calibration Drawer */}
          {showCalibrator && activeOutputTab === 'dotmatrix' && (
            <div className="bg-[#1D1D1F] text-[#FFFFFF] p-5 rounded-2xl space-y-4 border border-[#FFFFFF]/10 no-print shadow-[0_12px_32px_rgba(29,29,31,0.16)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-[-0.01em] text-[#FFFFFF]/90">
                  {isA4StandardMode
                    ? 'Kalibrasi Kertas A4 Standar (210 × 297 mm · Optimasi HP LaserJet Pro MFP M125a)'
                    : 'Kalibrasi Posisi & Kertas Continuous Form 9.5" × 11" (2-Ply LX-300+II)'}
                </span>
                <div className="flex flex-wrap items-center gap-1 bg-[#FFFFFF]/10 p-1 rounded-full">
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
                      type="button"
                      onClick={() => {
                        if (p.id === 'A4') {
                          updateCalibration({
                            ukuranKertas: 'A4',
                            tinggiSetengahHalamanMm: Math.min(
                              138,
                              settings.printerKalibrasi
                                .tinggiSetengahHalamanMm ?? 138
                            ),
                          });
                        } else {
                          updateCalibration({ ukuranKertas: p.id });
                        }
                      }}
                      className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all ${
                        settings.printerKalibrasi.ukuranKertas === p.id
                          ? 'bg-[#0066CC] text-[#FFFFFF]'
                          : 'text-[#FFFFFF]/70 hover:text-[#FFFFFF]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {isA4StandardMode && (
                <div className="rounded-xl bg-[#0066CC]/20 border border-[#0066CC]/40 px-3.5 py-2 text-[11.5px] text-[#FFFFFF]/90 leading-snug">
                  <strong className="text-[#FFFFFF]">
                    Mode A4 Standar aktif (HP LaserJet Pro MFP M125a):
                  </strong>{' '}
                  Bagian Atas (1/2) &amp; Bawah (2/2) otomatis dikunci menyatu
                  dalam 1 lembar A4 utuh (210 × 297 mm, margin aman laser 6–8
                  mm) agar tidak pernah terpisah ke halaman berikutnya. Di
                  dialog Print browser pastikan ukuran kertas{' '}
                  <strong className="text-[#FFFFFF]">A4</strong> &amp; Skala{' '}
                  <strong className="text-[#FFFFFF]">100% / Default</strong>.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-5 pt-1">
                <div>
                  <label className="flex justify-between text-xs text-[#FFFFFF]/70 mb-1.5">
                    <span>Geser Atas / Bawah (mm)</span>
                    <span className="font-mono font-semibold text-[#FFFFFF]">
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
                    className="w-full accent-[#0066CC]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-xs text-[#FFFFFF]/70 mb-1.5">
                    <span>Geser Kiri / Kanan (mm)</span>
                    <span className="font-mono font-semibold text-[#FFFFFF]">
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
                    className="w-full accent-[#0066CC]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-xs text-[#FFFFFF]/70 mb-1.5">
                    <span>Tinggi 1/2 Halaman (mm)</span>
                    <span className="font-mono font-semibold text-[#FFFFFF]">
                      {isA4StandardMode
                        ? Math.min(
                            138,
                            settings.printerKalibrasi.tinggiSetengahHalamanMm ??
                              138
                          )
                        : settings.printerKalibrasi.tinggiSetengahHalamanMm ??
                          139}{' '}
                      mm
                    </span>
                  </label>
                  <input
                    type="range"
                    min={120}
                    max={isA4StandardMode ? 138 : 150}
                    value={
                      isA4StandardMode
                        ? Math.min(
                            138,
                            settings.printerKalibrasi.tinggiSetengahHalamanMm ??
                              138
                          )
                        : settings.printerKalibrasi.tinggiSetengahHalamanMm ??
                          139
                    }
                    onChange={(e) =>
                      updateCalibration({
                        tinggiSetengahHalamanMm: Number(e.target.value),
                      })
                    }
                    className="w-full accent-[#0066CC]"
                  />
                </div>
                <div className="flex flex-col justify-center gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-[#FFFFFF] cursor-pointer">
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
                      className="accent-[#0066CC] rounded"
                    />
                    Tampilkan Logo pada Tanda Terima
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-[#FFFFFF] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(
                        settings.printerKalibrasi.tampilkanGarisBantuSobekan
                      )}
                      onChange={(e) =>
                        updateCalibration({
                          tampilkanGarisBantuSobekan: e.target.checked,
                        })
                      }
                      className="accent-[#0066CC] rounded"
                    />
                    Garis Bantu Sobekan Tengah (Tipis)
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* BAR CETAK KWITANSI SATU PER SATU (Hanya tampil saat ada Kwitansi pada tab LX-300+II) */}
          {activeOutputTab === 'dotmatrix' && orderedKwitansiItems.length > 0 && (
            <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print shadow-[0_2px_10px_rgba(29,29,31,0.03)]">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-[#0066CC]/10 text-[#0066CC] flex items-center justify-center shrink-0">
                  <Printer className="w-3.5 h-3.5" />
                </div>
                <div>
                  <div className="text-[12.5px] font-semibold text-[#1D1D1F] leading-tight">
                    Cetak Kwitansi Satu per Satu
                  </div>
                  <div className="text-[11px] text-[#1D1D1F]/60">
                    {
                      orderedKwitansiItems.filter(
                        (k) => printedSingleDocIds[k.id]
                      ).length
                    }{' '}
                    dari {orderedKwitansiItems.length} kwitansi sudah dicetak
                    satuan
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Pilih Kwitansi untuk dicetak satuan"
                  value={selectedSingleKwId}
                  onChange={(e) => setSelectedSingleKwId(e.target.value)}
                  className="max-w-[320px] px-3 py-1.5 rounded-xl text-xs font-medium bg-[#F5F5F7] border border-[#1D1D1F]/[0.14] text-[#1D1D1F] focus:outline-none focus:border-[#0066CC] cursor-pointer"
                >
                  {orderedKwitansiItems.map((kwItem, idx) => {
                    const isDone = Boolean(printedSingleDocIds[kwItem.id]);
                    return (
                      <option key={kwItem.id} value={kwItem.id}>
                        {isDone ? '✓ ' : ''}#{idx + 1} · {kwItem.kw.noKwitansi}{' '}
                        · {kwItem.kw.namaPelanggan} (
                        {formatRupiah(kwItem.kw.totalNominal)})
                      </option>
                    );
                  })}
                </select>

                <button
                  type="button"
                  onClick={() => {
                    const target = orderedKwitansiItems.find(
                      (k) => k.id === selectedSingleKwId
                    );
                    if (target) {
                      handlePrintSingleDocument(target);
                    }
                  }}
                  disabled={!selectedSingleKwId}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold bg-[#1D1D1F] text-[#FFFFFF] hover:bg-[#1D1D1F]/90 disabled:opacity-40 cursor-pointer transition-all"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak 1 Kwitansi Ini</span>
                </button>

                {orderedKwitansiItems.some(
                  (k) => printedSingleDocIds[k.id]
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrintedSingleDocIds({});
                      if (orderedKwitansiItems[0]) {
                        setSelectedSingleKwId(orderedKwitansiItems[0].id);
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-full text-[11px] font-medium bg-[#F5F5F7] border border-[#1D1D1F]/[0.12] text-[#1D1D1F]/70 hover:text-[#1D1D1F] cursor-pointer"
                    title="Reset tanda sudah dicetak"
                  >
                    Reset Tanda
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 1: BROWSER PRINT PREVIEW (Selalu terpasang di DOM agar window.print() sinkron selalu siap) */}
          {shouldUseA4RootPage && (
            <style media="print">{`
              @page {
                size: A4 portrait;
                margin: 0mm;
              }
            `}</style>
          )}
          <div
            style={
              {
                '--half-sheet-h': `${
                  settings.printerKalibrasi.tinggiSetengahHalamanMm ?? 139
                }mm`,
                '--lx-half-sheet-h': `${Math.min(
                  136,
                  settings.printerKalibrasi.tinggiSetengahHalamanMm ?? 134
                )}mm`,
                '--a4-half-sheet-h': `${Math.min(
                  138,
                  settings.printerKalibrasi.tinggiSetengahHalamanMm ?? 138
                )}mm`,
              } as React.CSSProperties
            }
            className={
              activeOutputTab === 'dotmatrix'
                ? `space-y-6 print-canvas-wrapper ${
                    isA4StandardMode ? 'print-a4-mode' : ''
                  }`
                : `hidden print:block print-canvas-wrapper ${
                    isA4StandardMode ? 'print-a4-mode' : ''
                  }`
            }
          >
            {orderedPrintItems.length === 0 && (
              <div className="bg-white rounded-2xl border border-[#1D1D1F]/[0.12] p-8 text-center space-y-3 no-print">
                {activePrintSequenceMode === 'HANYA_TT' &&
                kwitansiGroups.length > 0 ? (
                  <>
                    <div className="text-[13px] font-semibold text-[#1D1D1F]">
                      {kwitansiGroups.length} Kwitansi siap dicetak, tetapi
                      sedang disembunyikan oleh filter Urutan 2/Lembar
                    </div>
                    <p className="text-xs text-[#1D1D1F]/65 max-w-md mx-auto">
                      Filter di atas masih diatur ke{' '}
                      <strong className="text-[#1D1D1F]">
                        Hanya Cetak Tanda Terima Saja
                      </strong>
                      , sedangkan Tanda Terima sedang dinonaktifkan.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        updateCalibration({
                          urutanCetakDuaDokumen: 'PASANGKAN_PER_PELANGGAN',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 cursor-pointer transition-all"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>
                        Tampilkan {kwitansiGroups.length} Kwitansi Sekarang
                      </span>
                    </button>
                  </>
                ) : activePrintSequenceMode === 'HANYA_KW' &&
                  tandaTerimaGroups.length > 0 ? (
                  <>
                    <div className="text-[13px] font-semibold text-[#1D1D1F]">
                      {tandaTerimaGroups.length} Tanda Terima siap dicetak,
                      tetapi sedang disembunyikan oleh filter Urutan 2/Lembar
                    </div>
                    <p className="text-xs text-[#1D1D1F]/65 max-w-md mx-auto">
                      Filter di atas masih diatur ke{' '}
                      <strong className="text-[#1D1D1F]">
                        Hanya Cetak Kwitansi Saja
                      </strong>
                      , sedangkan Kwitansi sedang dinonaktifkan.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        updateCalibration({
                          urutanCetakDuaDokumen: 'PASANGKAN_PER_PELANGGAN',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 cursor-pointer transition-all"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>
                        Tampilkan {tandaTerimaGroups.length} Tanda Terima
                        Sekarang
                      </span>
                    </button>
                  </>
                ) : (
                  <div className="text-xs text-[#1D1D1F]/60">
                    Tidak ada dokumen untuk ditampilkan pada mode urutan cetak
                    saat ini.
                  </div>
                )}
              </div>
            )}

            {(() => {
              const renderDocCard = (
                item: OrderedPrintDocItem,
                nestedInPair = false
              ) => {
              const isFullPageA4Sheet =
                item.kind === 'TT' && item.tt.isFullPageA4;
              const slotClass = !isFullPageA4Sheet
                ? item.posisiLembar === 'ATAS'
                  ? 'print-slot-atas'
                  : 'print-slot-bawah'
                : '';
              const pageBreakClass =
                !nestedInPair && item.forcePageBreakAfter
                  ? 'print-force-page-break'
                  : '';
              const tearGuideClass =
                !isFullPageA4Sheet &&
                ((nestedInPair && isA4StandardMode) ||
                  settings.printerKalibrasi.tampilkanGarisBantuSobekan) &&
                item.posisiLembar === 'ATAS'
                  ? 'print-tear-guide-line'
                  : '';
              const isAlreadyPrintedSingle = Boolean(
                printedSingleDocIds[item.id]
              );
              const cardFrameClass = nestedInPair
                ? 'bg-white text-black'
                : 'bg-white rounded-xl border border-slate-300 shadow-xs text-black';

              const sheetPositionBanner = (
                <div className="no-print flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-dashed border-[#1D1D1F]/15 text-[11px] font-sans">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-semibold tracking-tight ${
                        item.posisiLembar === 'UTUH_A4'
                          ? 'bg-[#0066CC] text-[#FFFFFF]'
                          : item.posisiLembar === 'ATAS'
                          ? 'bg-[#1D1D1F] text-[#FFFFFF]'
                          : 'bg-[#0066CC] text-[#FFFFFF]'
                      }`}
                    >
                      {item.posisiLembar === 'UTUH_A4'
                        ? `LEMBAR #${item.lembarKe} · KERTAS A4 UTUH (${
                            item.kind === 'TT' ? item.tt.invoices.length : 0
                          } Faktur · 1 Lembar)`
                        : `LEMBAR #${item.lembarKe} · BAGIAN ${
                            item.posisiLembar
                          } (${item.posisiLembar === 'ATAS' ? '1/2' : '2/2'})`}
                    </span>
                    <span className="font-semibold text-[#1D1D1F]">
                      {item.kind === 'TT'
                        ? `Tanda Terima (${item.tt.noTandaTerima})`
                        : `Kwitansi (${item.kw.noKwitansi})`}
                    </span>
                    {isAlreadyPrintedSingle && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0066CC]/10 text-[#0066CC] font-semibold text-[10.5px]">
                        <CheckCircle2 className="w-3 h-3" />
                        Sudah Dicetak
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[#1D1D1F]/65 font-medium">
                    <span>
                      {item.kind === 'TT'
                        ? item.tt.namaPelanggan
                        : item.kw.namaPelanggan}
                    </span>
                    {item.posisiLembar === 'ATAS' &&
                      item.forcePageBreakAfter && (
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F5F7] border border-[#1D1D1F]/15 text-[10.5px] font-semibold text-[#1D1D1F]">
                          Bawah Kosong · Ganti Lembar Berikutnya
                        </span>
                      )}
                    <button
                      type="button"
                      onClick={() => handlePrintSingleDocument(item)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                        item.kind === 'KW'
                          ? 'bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 shadow-2xs'
                          : 'bg-[#F5F5F7] text-[#1D1D1F] border border-[#1D1D1F]/15 hover:bg-[#1D1D1F]/[0.08]'
                      }`}
                      title={
                        item.kind === 'KW'
                          ? 'Cetak hanya 1 Kwitansi ini saja (tanpa dokumen lain)'
                          : isFullPageA4Sheet
                          ? 'Cetak hanya 1 lembar Tanda Terima A4 utuh ini saja'
                          : 'Cetak hanya 1 halaman Tanda Terima ini saja'
                      }
                    >
                      <Printer className="w-3 h-3" />
                      <span>
                        {item.kind === 'KW'
                          ? isAlreadyPrintedSingle
                            ? 'Cetak Ulang Kwitansi Ini'
                            : 'Cetak Kwitansi Ini'
                          : isAlreadyPrintedSingle
                          ? 'Cetak Ulang TT Ini'
                          : isFullPageA4Sheet
                          ? 'Cetak TT A4 Ini'
                          : 'Cetak TT Ini'}
                      </span>
                    </button>
                  </div>
                </div>
              );

              if (item.kind === 'TT') {
                const tt = item.tt;
                const rowCount = tt.invoices.length;
                const ttDensity: 'normal' | 'compact' | 'ultra' | 'dual' =
                  !tt.isFullPageA4 || rowCount <= 22
                    ? 'normal'
                    : rowCount <= 36
                    ? 'compact'
                    : rowCount <= 52
                    ? 'ultra'
                    : 'dual';
                const ttDensityClass = tt.isFullPageA4
                  ? `tt-density-${ttDensity}`
                  : '';
                const isCompact = ttDensity === 'compact';
                const isUltraOrDual =
                  ttDensity === 'ultra' || ttDensity === 'dual';
                const dualSplitIndex = Math.ceil(rowCount / 2);
                const leftHalfInvoices =
                  ttDensity === 'dual'
                    ? tt.invoices.slice(0, dualSplitIndex)
                    : tt.invoices;
                const rightHalfInvoices =
                  ttDensity === 'dual'
                    ? tt.invoices.slice(dualSplitIndex)
                    : [];

                return (
                  <div
                    key={tt.id}
                    ref={(el) => {
                      docCardRefs.current[item.id] = el;
                    }}
                    style={{
                      paddingTop: `${Math.max(
                        0,
                        (tt.isFullPageA4
                          ? 6
                          : nestedInPair && isA4StandardMode
                          ? 3
                          : 5) + settings.printerKalibrasi.offsetAtasMm
                      )}mm`,
                      paddingLeft: `${Math.max(
                        0,
                        (tt.isFullPageA4
                          ? 8
                          : nestedInPair && isA4StandardMode
                          ? 2
                          : 7) + settings.printerKalibrasi.offsetKiriMm
                      )}mm`,
                    }}
                    className={`${cardFrameClass} tanda-terima-sheet ${
                      tt.isFullPageA4
                        ? `px-8 py-5 print-sheet-full-a4 ${ttDensityClass}`
                        : `px-7 py-4 print-sheet-half ${slotClass}`
                    } ${pageBreakClass} ${tearGuideClass}`}
                  >
                    {sheetPositionBanner}
                    <div className="bg-white text-black font-normal">
                      {/* HEADER TANDA TERIMA */}
                      <div
                        className={`flex items-start justify-between border-b-[1.5px] border-black ${
                          isUltraOrDual
                            ? 'pb-0.5 mb-1'
                            : isCompact
                            ? 'pb-1 mb-1'
                            : 'pb-1 mb-1.5'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          {settings.printerKalibrasi.tampilkanLogoDotMatrix &&
                            settings.logoBase64 && (
                              <img
                                src={settings.logoBase64}
                                alt="Logo"
                                className={`${
                                  isUltraOrDual
                                    ? 'h-6'
                                    : isCompact
                                    ? 'h-7'
                                    : 'h-9'
                                } w-auto object-contain`}
                              />
                            )}
                          <div>
                            <div
                              className={`${
                                isUltraOrDual
                                  ? 'text-[12.5px]'
                                  : isCompact
                                  ? 'text-[13.5px]'
                                  : 'text-[15px]'
                              } font-normal tracking-wide uppercase leading-snug`}
                            >
                              {settings.namaPerusahaan}
                            </div>
                            <div
                              className={`${
                                isUltraOrDual
                                  ? 'text-[15.5px]'
                                  : isCompact
                                  ? 'text-[17px]'
                                  : 'text-[20px]'
                              } font-normal tracking-wider uppercase leading-tight`}
                            >
                              TANDA TERIMA
                            </div>
                          </div>
                        </div>
                        <div className="text-right font-normal">
                          <div
                            className={`${
                              isUltraOrDual
                                ? 'text-[12.5px]'
                                : isCompact
                                ? 'text-[13.5px]'
                                : 'text-[15px]'
                            } font-normal tracking-wide`}
                          >
                            No. TT : {tt.noTandaTerima}
                          </div>
                          {tt.totalHalaman > 1 && (
                            <div className="text-[12px] font-normal mt-0.5">
                              Hal : {tt.halamanKe} / {tt.totalHalaman}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* INFORMASI PELANGGAN & PENGIRIM */}
                      <div
                        className={`${
                          isUltraOrDual
                            ? 'text-[11.5px] leading-tight space-y-0 mb-1'
                            : isCompact
                            ? 'text-[12.5px] leading-tight space-y-0.5 mb-1.5'
                            : 'text-[14.5px] leading-snug space-y-0.5 mb-2'
                        } font-normal`}
                      >
                        <div className="flex items-baseline">
                          <span
                            className={`inline-block ${
                              isUltraOrDual ? 'w-32' : 'w-42'
                            } shrink-0 font-normal`}
                          >
                            Telah Terima Dari
                          </span>
                          <span className="mr-2 font-normal">:</span>
                          <span className="font-normal">
                            {settings.telahTerimaDari}
                          </span>
                        </div>
                        <div className="flex items-baseline">
                          <span
                            className={`inline-block ${
                              isUltraOrDual ? 'w-32' : 'w-42'
                            } shrink-0 font-normal`}
                          >
                            Untuk Finance
                          </span>
                          <span className="mr-2 font-normal">:</span>
                          <span
                            className={`font-normal uppercase ${
                              isUltraOrDual
                                ? 'text-[12px]'
                                : isCompact
                                ? 'text-[13px]'
                                : 'text-[15px]'
                            }`}
                          >
                            {tt.namaPelanggan}
                          </span>
                        </div>
                        <div className="flex items-baseline">
                          <span
                            className={`inline-block ${
                              isUltraOrDual ? 'w-32' : 'w-42'
                            } shrink-0 font-normal`}
                          >
                            Keterangan
                          </span>
                          <span className="mr-2 font-normal">:</span>
                          <span className="font-normal">
                            {tt.keterangan || '-'}
                          </span>
                        </div>
                      </div>

                      {/* TABEL DAFTAR FAKTUR (Adaptif 1-Kolom atau 2-Kolom agar seluruh faktur menyatu 1 lembar A4 utuh) */}
                      {ttDensity === 'dual' ? (
                        <div className="mb-1.5">
                          <div className="grid grid-cols-2 gap-2 items-start">
                            {[
                              { list: leftHalfInvoices, baseOffset: tt.startIndex },
                              {
                                list: rightHalfInvoices,
                                baseOffset: tt.startIndex + dualSplitIndex,
                              },
                            ].map((col, colIdx) => (
                              <table
                                key={colIdx}
                                className="w-full border-collapse border border-black text-[9.5px] leading-[1.12] font-normal"
                              >
                                <thead>
                                  <tr className="border-b border-black font-normal">
                                    <th className="border-r border-black px-1 py-0.5 text-center w-7 font-normal">
                                      No.
                                    </th>
                                    <th className="border-r border-black px-1 py-0.5 text-center w-[66px] font-normal">
                                      Tgl
                                    </th>
                                    <th className="border-r border-black px-1 py-0.5 text-left font-normal">
                                      No Faktur
                                    </th>
                                    <th className="px-1 py-0.5 text-right w-[78px] font-normal">
                                      Nilai Faktur
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {col.list.map((inv, idx) => (
                                    <tr
                                      key={inv.id}
                                      className="border-b border-black font-normal"
                                    >
                                      <td className="border-r border-black px-1 py-0.5 text-center font-normal">
                                        {col.baseOffset + idx + 1}.
                                      </td>
                                      <td className="border-r border-black px-1 py-0.5 text-center font-normal whitespace-nowrap">
                                        {formatTanggalIndo(inv.tglFaktur)}
                                      </td>
                                      <td className="border-r border-black px-1 py-0.5 font-normal truncate">
                                        {inv.noFaktur}
                                      </td>
                                      <td className="px-1 py-0.5 text-right font-normal tabular-nums whitespace-nowrap">
                                        {formatRupiah(inv.nominal)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ))}
                          </div>
                          {tt.potonganKhusus && tt.potonganKhusus > 0 && (
                            <div className="border-x border-b border-black px-2 py-0.5 flex items-center justify-between text-[10.5px] font-normal">
                              <span>Potongan Khusus :</span>
                              <span className="tabular-nums">
                                {formatRupiahKurung(tt.potonganKhusus)}
                              </span>
                            </div>
                          )}
                          <div className="border-x border-b border-black px-2 py-1 flex items-center justify-between text-[11.5px] font-normal">
                            <span className="uppercase">
                              {tt.totalHalaman > 1
                                ? `TOTAL HALAMAN ${tt.halamanKe}/${tt.totalHalaman} (${tt.invoices.length} Faktur) :`
                                : `TOTAL (${tt.invoices.length} Faktur) :`}
                            </span>
                            <span className="tabular-nums font-semibold">
                              {formatRupiah(tt.totalNominal)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <table
                          className={`w-full border-collapse ${
                            ttDensity === 'ultra'
                              ? 'border border-black text-[10px] leading-[1.15] mb-1.5'
                              : isCompact
                              ? 'border border-black text-[11.5px] leading-[1.2] mb-1.5'
                              : 'border-[1.5px] border-black text-[14.5px] mb-2'
                          } font-normal`}
                        >
                          <thead>
                            <tr
                              className={`${
                                ttDensity === 'normal'
                                  ? 'border-b-[1.5px] text-[14.5px]'
                                  : isCompact
                                  ? 'border-b text-[11.5px]'
                                  : 'border-b text-[10px]'
                              } border-black font-normal`}
                            >
                              <th
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'border-r-[1.5px] px-2 py-1 w-12'
                                    : 'border-r px-1.5 py-0.5 w-10'
                                } border-black text-center font-normal`}
                              >
                                No.
                              </th>
                              <th
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'border-r-[1.5px] px-2.5 py-1 w-34'
                                    : 'border-r px-2 py-0.5 w-28'
                                } border-black text-center font-normal`}
                              >
                                Tgl
                              </th>
                              <th
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'border-r-[1.5px] px-2.5 py-1'
                                    : 'border-r px-2 py-0.5'
                                } border-black text-left font-normal`}
                              >
                                No Faktur
                              </th>
                              <th
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'px-2.5 py-1 w-44'
                                    : 'px-2 py-0.5 w-36'
                                } text-right font-normal`}
                              >
                                Nilai Faktur
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {tt.invoices.map((inv, idx) => (
                              <tr
                                key={inv.id}
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'border-b-[1.5px] text-[15px]'
                                    : isCompact
                                    ? 'border-b text-[11.5px]'
                                    : 'border-b text-[10px]'
                                } border-black font-normal`}
                              >
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'border-r-[1.5px] px-2 py-1'
                                      : 'border-r px-1.5 py-0.5'
                                  } border-black text-center font-normal`}
                                >
                                  {tt.startIndex + idx + 1}.
                                </td>
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'border-r-[1.5px] px-2.5 py-1'
                                      : 'border-r px-2 py-0.5'
                                  } border-black text-center font-normal whitespace-nowrap`}
                                >
                                  {formatTanggalIndo(inv.tglFaktur)}
                                </td>
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'border-r-[1.5px] px-2.5 py-1'
                                      : 'border-r px-2 py-0.5'
                                  } border-black font-normal tracking-wide`}
                                >
                                  {inv.noFaktur}
                                </td>
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'px-2.5 py-1'
                                      : 'px-2 py-0.5'
                                  } text-right font-normal tabular-nums whitespace-nowrap`}
                                >
                                  {formatRupiah(inv.nominal)}
                                </td>
                              </tr>
                            ))}
                            {tt.potonganKhusus && tt.potonganKhusus > 0 && (
                              <tr
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'border-b-[1.5px] text-[15px]'
                                    : isCompact
                                    ? 'border-b text-[11.5px]'
                                    : 'border-b text-[10px]'
                                } border-black font-normal`}
                              >
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'border-r-[1.5px] px-2 py-1'
                                      : 'border-r px-1.5 py-0.5'
                                  } border-black text-center font-normal`}
                                >
                                  &nbsp;
                                </td>
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'border-r-[1.5px] px-2.5 py-1'
                                      : 'border-r px-2 py-0.5'
                                  } border-black text-center font-normal`}
                                >
                                  &nbsp;
                                </td>
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'border-r-[1.5px] px-2.5 py-1'
                                      : 'border-r px-2 py-0.5'
                                  } border-black font-normal`}
                                >
                                  &nbsp;
                                </td>
                                <td
                                  className={`${
                                    ttDensity === 'normal'
                                      ? 'px-2.5 py-1'
                                      : 'px-2 py-0.5'
                                  } text-right font-normal tabular-nums whitespace-nowrap`}
                                >
                                  {formatRupiahKurung(tt.potonganKhusus)}
                                </td>
                              </tr>
                            )}
                            <tr
                              className={`border-t-[1.5px] border-black font-normal ${
                                ttDensity === 'normal'
                                  ? 'text-[15.5px]'
                                  : isCompact
                                  ? 'text-[12.5px]'
                                  : 'text-[11px]'
                              }`}
                            >
                              <td
                                colSpan={3}
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'border-r-[1.5px] px-2.5 py-1'
                                    : 'border-r px-2 py-0.5'
                                } border-black text-right font-normal uppercase`}
                              >
                                {tt.totalHalaman > 1
                                  ? `TOTAL HALAMAN ${tt.halamanKe}/${tt.totalHalaman} :`
                                  : 'TOTAL :'}
                              </td>
                              <td
                                className={`${
                                  ttDensity === 'normal'
                                    ? 'px-2.5 py-1 text-[15.5px]'
                                    : isCompact
                                    ? 'px-2 py-0.5 text-[12.5px]'
                                    : 'px-2 py-0.5 text-[11px]'
                                } text-right font-normal tabular-nums whitespace-nowrap`}
                              >
                                {formatRupiah(tt.totalNominal)}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      )}

                      {/* AREA TANDA TANGAN & CATATAN FOOTER */}
                      <div
                        className={`grid grid-cols-2 gap-10 font-normal ${
                          isUltraOrDual
                            ? 'text-[11.5px] mt-2 mb-1'
                            : isCompact
                            ? 'text-[12.5px] mt-2 mb-1'
                            : 'text-[15px] mt-3 mb-1.5'
                        }`}
                      >
                        <div className="text-center">
                          <div className="font-normal">Menyerahkan,</div>
                          <div
                            className={`${
                              isUltraOrDual
                                ? 'mt-7 text-[11px]'
                                : isCompact
                                ? 'mt-9 text-[12px]'
                                : 'mt-14 text-[14.5px]'
                            } font-normal tracking-wider`}
                          >
                            ( ............................................ )
                          </div>
                        </div>
                        <div className="text-center">
                          <div className="font-normal">Penerima,</div>
                          <div
                            className={`${
                              isUltraOrDual
                                ? 'mt-7 text-[11px]'
                                : isCompact
                                ? 'mt-9 text-[12px]'
                                : 'mt-14 text-[14.5px]'
                            } font-normal tracking-wider`}
                          >
                            ( ............................................ )
                          </div>
                        </div>
                      </div>

                      <div
                        className={`pt-1 border-t-[1.5px] border-black ${
                          isUltraOrDual
                            ? 'text-[10px]'
                            : isCompact
                            ? 'text-[11px]'
                            : 'text-[12.5px]'
                        } flex justify-between`}
                      >
                        <span className="font-normal italic">
                          Note : Tanda terima harap di / E-mail :{' '}
                          {settings.emailFooterTT}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              }

              const kw = item.kw;
              const primaryTglKirim = kw.invoices[0]?.tglFaktur || kw.tanggal;
              const daftarNoFakturText = kw.invoices
                .map((i) => i.noFaktur)
                .join(', ');

              if (kwitansiDesignMode === 'FINA') {
                return (
                  <div
                    key={kw.id}
                    ref={(el) => {
                      docCardRefs.current[item.id] = el;
                    }}
                    style={{
                      paddingTop: `${Math.max(
                        0,
                        (nestedInPair && isA4StandardMode ? 3 : 5) +
                          settings.printerKalibrasi.offsetAtasMm
                      )}mm`,
                      paddingLeft: `${Math.max(
                        0,
                        (nestedInPair && isA4StandardMode ? 2 : 7) +
                          settings.printerKalibrasi.offsetKiriMm
                      )}mm`,
                    }}
                    className={`${cardFrameClass} px-6 py-4 overflow-hidden print-sheet-half ${slotClass} kwitansi-fina-sheet ${pageBreakClass} ${tearGuideClass}`}
                  >
                    {sheetPositionBanner}
                    <div className="bg-white text-black w-full">
                      {/* HEADER ATAS: Proporsional 2 Kolom (Kotak Perusahaan & Judul KWITANSI) */}
                      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-5 items-start">
                        {/* Kotak Kiri */}
                        <div className="min-w-0 border-[1.5px] border-black">
                          <div className="border-b-[1.5px] border-black py-1 px-2.5 text-center text-[14.5px] font-semibold tracking-wide uppercase leading-tight kwitansi-fina-sans">
                            {settings.namaPerusahaan ||
                              'PT. DAGSAP ENDURA EATORE'}
                          </div>
                          <div className="py-1.5 px-2.5 text-[11.5px] leading-[1.35] text-center kwitansi-fina-sans">
                            <div>
                              {settings.alamatBaris1 ||
                                'Jl. Cahaya Raya Kav H-3'}{' '}
                              {settings.alamatBaris2 ||
                                'Kawasan Industri Sentul Bogor'}
                            </div>
                            <div>
                              {settings.teleponFax ||
                                'Tel. 021-87920420, Fax 021-87920409'}
                            </div>
                          </div>
                        </div>

                        {/* Header Kanan: KWITANSI + No. Faktur */}
                        <div className="min-w-0">
                          <div className="text-center text-[22px] font-semibold leading-tight tracking-[0.12em] border-b-[1.5px] border-black pb-1 kwitansi-fina-sans">
                            KWITANSI
                          </div>
                          <div className="pt-1.5 text-center leading-snug kwitansi-fina-sans">
                            <div className="text-[11.5px] text-black/80 mb-0.5">
                              No. Faktur
                            </div>
                            <div className="text-[13px] font-medium break-words">
                              {daftarNoFakturText}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* ISI TENGAH: Tagihan ke, Terbilang, Tgl kirim */}
                      <div className="mt-3.5 space-y-2">
                        {/* Baris 1: Tagihan ke */}
                        <div className="grid grid-cols-[105px_minmax(0,1fr)] items-baseline gap-2">
                          <div className="text-[14px] kwitansi-fina-cursive">
                            Tagihan ke
                          </div>
                          <div className="min-w-0 border-b-[1.5px] border-black pb-0.5 px-1 text-[14.5px] font-medium uppercase leading-snug break-words kwitansi-fina-sans">
                            {kw.namaPelanggan}
                          </div>
                        </div>

                        {/* Baris 2: Terbilang */}
                        <div className="grid grid-cols-[105px_minmax(0,1fr)] items-baseline gap-2">
                          <div className="text-[14px] kwitansi-fina-cursive">
                            Terbilang
                          </div>
                          <div className="min-w-0 border-b-[1.5px] border-black pb-0.5 px-1 text-[13.5px] leading-snug break-words kwitansi-fina-cursive">
                            {terbilangKalimat(kw.totalNominal)}
                          </div>
                        </div>

                        {/* Baris 3: Tgl kirim */}
                        <div className="grid grid-cols-[105px_minmax(0,1fr)] items-baseline gap-2">
                          <div className="text-[14px] kwitansi-fina-cursive">
                            Tgl kirim
                          </div>
                          <div className="min-w-0 border-b-[1.5px] border-black pb-0.5 px-1 text-[14px] leading-snug kwitansi-fina-sans">
                            {formatTanggalFina(primaryTglKirim)}
                          </div>
                        </div>
                      </div>

                      {/* BAGIAN BAWAH: Grid 2 Kolom Sejajar (Kiri: Total Faktur + Rek + Timestamp | Kanan: Tgl + Materai + Finance Accounting) */}
                      <div className="mt-3.5 grid grid-cols-[minmax(0,1.25fr)_195px] gap-6 items-stretch">
                        {/* Kolom Kiri */}
                        <div className="min-w-0 flex flex-col justify-between">
                          <div>
                            <div className="grid grid-cols-[105px_minmax(0,1fr)] items-center gap-2">
                              <div className="text-[14px] kwitansi-fina-cursive">
                                Total Faktur :
                              </div>
                              <div className="border-t-[1.5px] border-b-[1.5px] border-black py-1 px-2 text-[15px] font-semibold tabular-nums whitespace-nowrap kwitansi-fina-sans flex items-baseline justify-between gap-2">
                                <span>{formatRupiahFina(kw.totalNominal)}</span>
                                {kw.potonganKhusus && kw.potonganKhusus > 0 && (
                                  <span className="text-[10px] font-normal">
                                    Pot. {formatRupiahKurung(kw.potonganKhusus)}
                                  </span>
                                )}
                              </div>
                            </div>

                            {showRekeningBcaOnFina &&
                              (settings.rekeningBankKwitansi ?? '').trim() && (
                                <div className="mt-1.5 pl-[113px] text-[10.5px] leading-snug font-semibold kwitansi-fina-sans">
                                  {/^transfer\b/i.test(
                                    settings.rekeningBankKwitansi.trim()
                                  )
                                    ? settings.rekeningBankKwitansi.trim()
                                    : /^bank\b/i.test(
                                          settings.rekeningBankKwitansi.trim()
                                        )
                                      ? `Transfer ${settings.rekeningBankKwitansi.trim()}`
                                      : `Transfer Bank ${settings.rekeningBankKwitansi.trim()}`}
                                </div>
                              )}
                          </div>

                          <div className="pl-[113px] pt-2 text-[11px] tracking-tight kwitansi-fina-sans">
                            {finaTimestamp}
                          </div>
                        </div>

                        {/* Kolom Kanan: Tgl, Ruang Materai & TTD, Finance Accounting */}
                        <div className="flex flex-col justify-between items-center">
                          <div className="w-full border-b-[1.5px] border-black pb-0.5 px-1 flex items-baseline justify-between text-[13.5px] kwitansi-fina-sans">
                            <span>Tgl</span>
                            <span className="font-medium">
                              {formatTanggalFina(primaryTglKirim)}
                            </span>
                          </div>

                          <div className="w-full h-[28mm] flex items-center justify-center my-1">
                            <div className="w-[40mm] h-[25mm] border border-dashed border-slate-300 rounded flex flex-col items-center justify-center text-[9px] text-slate-400 text-center leading-tight select-none no-print">
                              <span className="font-semibold">
                                RUANG MATERAI &amp; TTD
                              </span>
                              <span>(3.6 × 2.7 cm)</span>
                            </div>
                          </div>

                          <div className="w-full border-t-[1.5px] border-black pt-0.5 text-center text-[12.5px] font-medium kwitansi-fina-sans">
                            {settings.penandatanganKwitansi ||
                              'Finance Accounting'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={kw.id}
                  ref={(el) => {
                    docCardRefs.current[item.id] = el;
                  }}
                  style={{
                    paddingTop: `${Math.max(
                      0,
                      (nestedInPair && isA4StandardMode ? 3 : 5) +
                        settings.printerKalibrasi.offsetAtasMm
                    )}mm`,
                    paddingLeft: `${Math.max(
                      0,
                      (nestedInPair && isA4StandardMode ? 2 : 5) +
                        settings.printerKalibrasi.offsetKiriMm
                    )}mm`,
                  }}
                  className={`${cardFrameClass} p-3 overflow-hidden print-sheet-half ${slotClass} kwitansi-excel-sheet ${pageBreakClass} ${tearGuideClass}`}
                >
                  {sheetPositionBanner}
                  {/* Bingkai Utama Kwitansi Excel */}
                  <div className="border-[1.5px] border-black flex bg-white text-black w-full overflow-hidden">
                    {/* Kolom Samping Kiri Vertikal (90 Derajat Bawah ke Atas — cukup lebar agar tidak tumpang tindih) */}
                    <div className="w-[68px] shrink-0 border-r-[1.5px] border-black p-1 flex items-stretch justify-center overflow-hidden">
                      <div className="border-[1.5px] border-black w-full flex items-center justify-center py-2 px-0.5 overflow-hidden">
                        <div className="kwitansi-vertical-banner text-center leading-[1.2] tracking-tight select-none">
                          <div className="text-[11.5px] font-extrabold tracking-wide uppercase whitespace-nowrap">
                            {settings.namaPerusahaan ||
                              'PT. DAGSAP ENDURA EATORE'}
                          </div>
                          <div className="text-[8.5px] font-bold whitespace-nowrap">
                            {settings.alamatBaris1 ||
                              'Jl. Cahaya Raya Kav H-3'}
                          </div>
                          <div className="text-[8.5px] font-bold whitespace-nowrap">
                            {settings.alamatBaris2 ||
                              'Kawasan Industri Sentul Bogor'}
                          </div>
                          <div className="text-[8.5px] font-bold whitespace-nowrap">
                            {settings.teleponFax ||
                              'Tel. 021-87920420, Fax. 021-87920409'}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Area Isi Kwitansi Kanan */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      {/* Bagian Atas: No. Kwitansi, Telah Terima dari, Terbilang, Untuk pembayaran */}
                      <div>
                        {/* Baris 1: No. Kwitansi | KW0880 | Kotak Kanan Atas */}
                        <div className="flex items-stretch">
                          <div className="w-[122px] shrink-0 pl-2.5 py-1 font-bold text-[12.5px] border-b border-dotted border-black flex items-center">
                            No. Kwitansi
                          </div>
                          <div className="flex-1 min-w-0 px-2 py-1 font-bold text-[13.5px] border-b border-dotted border-black flex items-center truncate">
                            {kw.noKwitansi}
                          </div>
                          <div className="w-[190px] shrink-0 border-l-[1.5px] border-b-[1.5px] border-black px-2 py-0.5 flex items-center justify-center text-[11px] font-bold text-center">
                            &nbsp;
                          </div>
                        </div>

                        {/* Baris 2: Telah Terima dari */}
                        <div className="flex items-baseline pt-1.5">
                          <div className="w-[122px] shrink-0 pl-2.5 pb-0.5 font-bold text-[12.5px]">
                            Telah Terima dari
                          </div>
                          <div className="flex-1 min-w-0 px-2 pb-0.5 font-bold text-[13.5px] border-b border-dotted border-black uppercase break-words leading-snug">
                            {kw.namaPelanggan}
                          </div>
                        </div>

                        {/* Baris 3: Terbilang */}
                        <div className="flex items-baseline pt-1.5">
                          <div className="w-[122px] shrink-0 pl-2.5 pb-0.5 font-bold text-[12.5px]">
                            Terbilang
                          </div>
                          <div className="flex-1 min-w-0 px-2 pb-0.5 font-bold italic text-[13px] border-b border-dotted border-black break-words leading-snug">
                            {kw.terbilangText}
                          </div>
                        </div>

                        {/* Baris 4: Untuk pembayaran */}
                        <div className="flex items-baseline pt-1.5">
                          <div className="w-[122px] shrink-0 pl-2.5 pb-0.5 font-bold text-[12.5px]">
                            Untuk pembayaran
                          </div>
                          <div className="flex-1 min-w-0 px-2 pb-0.5 font-bold text-[12px] border-b border-dotted border-black leading-snug break-words">
                            {kw.untukPembayaran}
                          </div>
                        </div>

                        {/* Baris lanjutan titik-titik kosong (rapi tanpa tumpang tindih) */}
                        <div className="flex">
                          <div className="w-[122px] shrink-0" />
                          <div className="flex-1 min-w-0 min-h-[18px] border-b border-dotted border-black" />
                        </div>
                      </div>

                      {/* Bagian Bawah: Grid 2 Kolom Sejajar (Kiri: Total Faktur + Rek BCA | Kanan: Tanggal + Materai + Finance Accounting) */}
                      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_190px] items-stretch">
                        {/* Kolom Kiri: Kotak Total Faktur di atas, Info Rek BCA rapi di bawah */}
                        <div className="min-w-0 flex flex-col justify-between pr-3 pb-1.5">
                          <div className="border-t-[1.5px] border-r-[1.5px] border-b-[1.5px] border-black flex items-center gap-2 py-1.5 px-2.5">
                            <span className="w-[100px] shrink-0 font-bold text-[13px]">
                              Total Faktur
                            </span>
                            <span className="font-bold text-[13px]">Rp</span>
                            <span className="flex-1 text-right font-bold text-[14px] tabular-nums whitespace-nowrap">
                              {formatAngkaKwitansiDesimal(kw.totalNominal)}
                            </span>
                          </div>

                          {(settings.rekeningBankKwitansi ?? '').trim() && (
                            <div className="pl-2.5 pt-2 text-[10.5px] leading-snug font-bold">
                              {/^transfer\b/i.test(
                                settings.rekeningBankKwitansi.trim()
                              )
                                ? settings.rekeningBankKwitansi.trim()
                                : /^bank\b/i.test(
                                      settings.rekeningBankKwitansi.trim()
                                    )
                                  ? `Transfer ${settings.rekeningBankKwitansi.trim()}`
                                  : `Transfer Bank ${settings.rekeningBankKwitansi.trim()}`}
                            </div>
                          )}
                        </div>

                        {/* Kolom Kanan: Tanggal, Ruang Tempel Materai & TTD, Finance Accounting */}
                        <div className="flex flex-col justify-between items-center px-2 pb-1.5">
                          <div className="w-full text-center font-bold text-[12.5px] border-b border-dotted border-black pb-0.5">
                            {settings.kotaKwitansi || 'Jakarta'},{' '}
                            {formatTanggalKwitansiPendek(kw.tanggal)}
                          </div>

                          <div className="w-full h-[27mm] flex items-center justify-center my-1">
                            <div className="w-[40mm] h-[24mm] border border-dashed border-slate-300 rounded flex flex-col items-center justify-center text-[9px] text-slate-400 text-center leading-tight select-none no-print">
                              <span className="font-semibold">
                                RUANG MATERAI &amp; TTD
                              </span>
                              <span>(3.6 × 2.7 cm)</span>
                            </div>
                          </div>

                          <div className="w-full text-center font-bold text-[13px] pt-0.5">
                            {settings.penandatanganKwitansi ||
                              'Finance Accounting'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
              };

              return physicalPrintSheets.map((sheet) => {
                if (sheet.isFullPageA4) {
                  return renderDocCard(sheet.items[0], false);
                }
                return (
                  <div
                    key={`${isA4StandardMode ? 'a4' : 'lx'}-sheet-${sheet.lembarKe}`}
                    className={`bg-white rounded-2xl border border-[#1D1D1F]/20 shadow-xs overflow-hidden ${
                      isA4StandardMode
                        ? 'print-a4-pair-sheet'
                        : 'print-continuous-pair-sheet'
                    }`}
                  >
                    <div className="no-print px-4 py-2 bg-[#F5F5F7] border-b border-[#1D1D1F]/10 flex flex-wrap items-center justify-between gap-2 text-[11px] font-sans">
                      <span className="font-semibold text-[#1D1D1F]">
                        {isA4StandardMode
                          ? `Lembar A4 #${sheet.lembarKe}`
                          : `Lembar 11" #${sheet.lembarKe}`}{' '}
                        · Dikunci Menyatu (
                        {sheet.items.length === 2
                          ? 'Atas 1/2 + Bawah 2/2 dalam 1 Lembar'
                          : '1 Dokumen pada 1/2 Atas'}
                        )
                      </span>
                      <span className="text-[#0066CC] font-semibold">
                        {isA4StandardMode
                          ? 'A4 210 × 297 mm · HP LaserJet Pro MFP M125a'
                          : 'Continuous 9.5" × 11" · Epson LX-300+II'}
                      </span>
                    </div>
                    {sheet.items.map((sheetItem, idx) => (
                      <React.Fragment key={sheetItem.id}>
                        {idx === 1 && (
                          <div className="no-print border-t border-dashed border-[#1D1D1F]/25 bg-[#F5F5F7]/60 py-1 text-center text-[10px] font-medium tracking-wide text-[#1D1D1F]/55 select-none">
                            {isA4StandardMode
                              ? '✂ Garis Potong Tengah A4 (Menyatu dalam 1 Halaman Cetak)'
                              : '✂ Garis Sobekan Tengah 5.5" (Menyatu dalam 1 Lembar 11")'}
                          </div>
                        )}
                        {renderDocCard(sheetItem, true)}
                      </React.Fragment>
                    ))}
                  </div>
                );
              });
            })()}
          </div>

          {/* TAB 2: RAW ESC/P 80-COLUMN MONOSPACE (macOS Terminal Style) */}
          {activeOutputTab === 'escp' && (
            <div className="bg-[#1D1D1F] text-[#F5F5F7] rounded-2xl border border-[#1D1D1F]/[0.08] p-5 font-mono text-xs overflow-x-auto no-print shadow-[0_8px_28px_rgba(29,29,31,0.12)]">
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#FFFFFF]/10 text-xs text-[#FFFFFF]/70">
                <span>
                  Preview Stream Raw ESC/P 80-Kolom (Epson LX-300+II · 300+ CPS)
                </span>
                <span>
                  {tandaTerimaGroups.length} Tanda Terima ·{' '}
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
            <div className="bg-[#FFFFFF] rounded-2xl border border-[#1D1D1F]/[0.14] overflow-hidden no-print shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
              <div className="bg-[#1D1D1F] text-[#FFFFFF] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-[-0.02em] text-[#FFFFFF]">
                    Gabung PDF Tukar Faktur Online (1 File PDF per Pelanggan)
                  </h3>
                  <p className="text-[12px] text-[#F5F5F7]/70 mt-0.5">
                    Lampiran PDF diikat ke masing-masing pelanggan agar tidak
                    tercampur, dan nomor Kwitansi otomatis dikunci saat diunduh.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {customerGroups.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDownloadMergedPdf()}
                      disabled={
                        isGeneratingPdf || selectedInvoices.length === 0
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#FFFFFF]/10 border border-[#FFFFFF]/15 text-[#FFFFFF] hover:bg-[#FFFFFF]/18 disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[#FFFFFF]" />
                      <span>Unduh Semua ({customerGroups.length} PDF)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDownloadMergedPdf(activePdfCustomer)}
                    disabled={
                      isGeneratingPdf ||
                      selectedInvoices.length === 0 ||
                      !activePdfCustomer
                    }
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-full text-[13px] font-medium bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-40 cursor-pointer transition-all"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {isGeneratingPdf
                        ? 'Menggabungkan...'
                        : `Kunci & Unduh PDF (${
                            activePdfCustomer.slice(0, 18) || 'Pelanggan'
                          })`}
                    </span>
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5">
                {/* Pemilih Pelanggan untuk Lampiran PDF */}
                {customerGroups.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-2xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.12]">
                    <span className="text-xs font-semibold text-[#1D1D1F]/70 pl-1">
                      Pelanggan:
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
                          className={`px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                            activePdfCustomer === cg.namaPelanggan
                              ? 'bg-[#1D1D1F] text-[#FFFFFF]'
                              : 'bg-[#FFFFFF] text-[#1D1D1F] border border-[#1D1D1F]/[0.1] hover:bg-[#1D1D1F]/[0.08]'
                          }`}
                        >
                          {cg.namaPelanggan} ({count} Lampiran)
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Dropzone Upload PDF */}
                <label className="flex flex-col items-center justify-center p-7 rounded-2xl border-2 border-dashed border-[#1D1D1F]/[0.2] bg-[#F5F5F7] hover:bg-[#1D1D1F]/[0.06] transition-colors cursor-pointer">
                  <Upload className="w-6 h-6 text-[#1D1D1F] mb-2" />
                  <span className="text-[13px] font-semibold text-[#1D1D1F]">
                    Klik untuk Upload Lampiran PDF Khusus{' '}
                    <span className="underline decoration-[#0066CC]">
                      {activePdfCustomer || 'Pelanggan'}
                    </span>
                  </span>
                  <span className="text-xs text-[#1D1D1F]/65 mt-0.5">
                    SI, Faktur Pajak, PO, DO, BTB · Diproses 100% di browser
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
                  <div className="text-xs font-semibold text-[#1D1D1F]/70">
                    Urutan Halaman PDF untuk {activePdfCustomer}:
                  </div>

                  {tandaTerimaGroups.some(
                    (t) => t.namaPelanggan === activePdfCustomer
                  ) && (
                    <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.1] flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 font-medium text-[#1D1D1F]">
                        <CheckCircle2 className="w-4 h-4 text-[#1D1D1F]" />
                        <span>Halaman 1: Tanda Terima Faktur</span>
                      </div>
                      <span className="text-xs font-mono text-[#1D1D1F]/65">
                        Otomatis
                      </span>
                    </div>
                  )}

                  {kwitansiGroups.some(
                    (k) => k.namaPelanggan === activePdfCustomer
                  ) && (
                    <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#1D1D1F]/[0.1] flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 font-medium text-[#1D1D1F]">
                        <CheckCircle2 className="w-4 h-4 text-[#1D1D1F]" />
                        <span>Halaman Berikutnya: Kwitansi Resmi</span>
                      </div>
                      <span className="text-xs font-mono text-[#1D1D1F]/65">
                        Otomatis
                      </span>
                    </div>
                  )}

                  {currentCustomerAttachments.map((att, idx) => (
                    <div
                      key={att.id}
                      className="p-3 rounded-xl bg-[#FFFFFF] border border-[#1D1D1F]/[0.12] flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <FileText className="w-4 h-4 text-[#1D1D1F]" />
                        <div>
                          <div className="font-semibold text-[#1D1D1F]">
                            {att.name}
                          </div>
                          <div className="text-xs text-[#1D1D1F]/65">
                            Lampiran {activePdfCustomer} ·{' '}
                            {(att.size / 1024).toFixed(1)} KB
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveAttachment(idx, -1)}
                          disabled={idx === 0}
                          aria-label="Geser lampiran naik"
                          className="p-1.5 rounded-lg hover:bg-[#F5F5F7] text-[#1D1D1F] disabled:opacity-30 cursor-pointer"
                          title="Geser Naik"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveAttachment(idx, 1)}
                          disabled={idx === currentCustomerAttachments.length - 1}
                          aria-label="Geser lampiran turun"
                          className="p-1.5 rounded-lg hover:bg-[#F5F5F7] text-[#1D1D1F] disabled:opacity-30 cursor-pointer"
                          title="Geser Turun"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeAttachment(att.id)}
                          aria-label="Hapus lampiran PDF"
                          className="p-1.5 rounded-lg hover:bg-[#1D1D1F]/[0.08] text-[#1D1D1F]/70 cursor-pointer"
                          title="Hapus PDF"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
