import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Upload,
  Sparkles,
  FileText,
  Download,
  Copy,
  Check,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Mail,
  ExternalLink,
  RefreshCw,
  Archive,
  Eye,
  X,
  Link2,
  RotateCcw,
  FolderCheck,
} from 'lucide-react';
import type {
  InvoiceRecord,
  CustomerMaster,
  OnlineDocSlot,
  OnlineUploadedDoc,
  SegariMetadata,
  OnlineTfHistoryEntry,
  StatusFaktur,
} from '../types';
import {
  formatRupiah,
  getInfoHariIni,
  tambahHariKalender,
} from '../utils/terbilang';
import {
  copyTextSafe,
  SheetWriteBackUpdate,
} from '../services/sheetsBridge';
import {
  SEGARI_ORDERED_SLOTS,
  SEGARI_SLOT_DEFINITIONS,
  prepareUploadedFile,
  getSlotOutputFilename,
  buildSegariPackage,
  formatSegariEmail,
  validateSegariPreFlight,
  downloadBytes,
  type BuiltSegariPackage,
} from '../utils/segariPackager';
import type { AnalyzeResult } from '../edge/segariAiAnalyzer';

const LS_ONLINE_TF_HISTORY_KEY = 'ar_ops_dee_online_tf_history_v1';
const MAX_HISTORY_ENTRIES = 100;

interface TukarFakturOnlineModuleProps {
  invoices: InvoiceRecord[];
  customers: CustomerMaster[];
  activeSheetTab: string;
  isConnectedToSheets: boolean;
  preselectedInvoiceId?: string | null;
  onClearPreselectedInvoice?: () => void;
  onUpdateInvoicesAndWriteBack: (
    updated: InvoiceRecord[],
    sheetUpdates: SheetWriteBackUpdate[]
  ) => Promise<void> | void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function createInitialMeta(): SegariMetadata {
  return {
    vendorCode: 'DEE',
    category: 'DRY',
    emailTo: 'tukarfaktur-category@segari.id',
    noInvoice: '',
    noGR: '',
    noPO: '',
    noFakturPajak: '',
    tglInvoiceYmd: '',
    nominal: 0,
    topHari: 14,
  };
}

function formatBytesKb(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function isValidHistoryEntry(item: unknown): item is OnlineTfHistoryEntry {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.processedAt === 'string' &&
    typeof r.noInvoice === 'string' &&
    typeof r.nominal === 'number' &&
    typeof r.fileCount === 'number'
  );
}

function formatHistoryTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '-';
  return dt.toLocaleString('id-ID');
}

function loadHistoryFromStorage(): OnlineTfHistoryEntry[] {
  try {
    const raw = localStorage.getItem(LS_ONLINE_TF_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidHistoryEntry).slice(0, MAX_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

export const TukarFakturOnlineModule: React.FC<TukarFakturOnlineModuleProps> = ({
  invoices,
  customers,
  activeSheetTab,
  isConnectedToSheets,
  preselectedInvoiceId,
  onClearPreselectedInvoice,
  onUpdateInvoicesAndWriteBack,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const batchVersionRef = useRef(0);
  const docsRef = useRef<OnlineUploadedDoc[]>([]);

  // AI Vision Status
  const [aiStatusLoaded, setAiStatusLoaded] = useState(false);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiModel, setAiModel] = useState('gemini-3.5-flash-lite');
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);

  // Batch State
  const [docs, setDocs] = useState<OnlineUploadedDoc[]>([]);
  const [meta, setMeta] = useState<SegariMetadata>(createInitialMeta);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);

  // Sinkronkan ref dokumen terbaru agar drop cepat tidak membaca closure lama
  useEffect(() => {
    docsRef.current = docs;
  }, [docs]);

  // Package Output & Lightbox State
  const [builtPackage, setBuiltPackage] = useState<BuiltSegariPackage | null>(
    null
  );
  const [isBuildingPackage, setIsBuildingPackage] = useState(false);
  const [lightboxDoc, setLightboxDoc] = useState<OnlineUploadedDoc | null>(null);

  // Tutup Lightbox dengan tombol Escape
  useEffect(() => {
    if (!lightboxDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxDoc(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxDoc]);

  // Copy feedback
  const [copiedField, setCopiedField] = useState<
    'to' | 'subject' | 'body' | null
  >(null);

  // Sheets sync state
  const [isSyncingSheets, setIsSyncingSheets] = useState(false);

  // Local History
  const [history, setHistory] = useState<OnlineTfHistoryEntry[]>(() =>
    loadHistoryFromStorage()
  );

  // Persist history
  useEffect(() => {
    try {
      localStorage.setItem(
        LS_ONLINE_TF_HISTORY_KEY,
        JSON.stringify(history.slice(0, MAX_HISTORY_ENTRIES))
      );
    } catch {
      // ignore storage quota errors
    }
  }, [history]);

  // Fetch AI Vision status on mount
  useEffect(() => {
    let active = true;
    fetch('/api/segari/ai-status')
      .then((r) => r.json())
      .then((data: { ok?: boolean; aiAvailable?: boolean; model?: string }) => {
        if (!active) return;
        setAiAvailable(Boolean(data?.aiAvailable));
        if (data?.model) setAiModel(data.model);
        setAiStatusLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setAiAvailable(false);
        setAiStatusLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Pre-fill metadata when navigated from Data Faktur quick button
  useEffect(() => {
    if (!preselectedInvoiceId) return;
    const inv = invoices.find((i) => i.id === preselectedInvoiceId);
    if (inv) {
      const matchedCust = customers.find(
        (c) =>
          c.namaPelanggan.toUpperCase().trim() ===
          inv.namaPelanggan.toUpperCase().trim()
      );
      const grMatch = (inv.catatan || '').match(
        /([0-9A-Za-z-]+-GR-[0-9A-Za-z -]+)/i
      );
      setMeta((prev) => ({
        ...prev,
        noInvoice: inv.noFaktur || prev.noInvoice,
        tglInvoiceYmd: inv.tglFaktur || prev.tglInvoiceYmd,
        nominal: inv.nominal > 0 ? Math.round(inv.nominal) : prev.nominal,
        topHari:
          matchedCust?.topHari && matchedCust.topHari > 0
            ? matchedCust.topHari
            : prev.topHari || 14,
        noGR: prev.noGR || (grMatch ? grMatch[1].trim() : ''),
      }));
      setBuiltPackage(null);
      onNotify(
        `Data faktur ${inv.noFaktur} (${inv.namaPelanggan}) dimuat ke Tukar Faktur Online`,
        'info'
      );
    }
    onClearPreselectedInvoice?.();
  }, [
    preselectedInvoiceId,
    invoices,
    customers,
    onClearPreselectedInvoice,
    onNotify,
  ]);

  // Invalidate built package whenever docs or metadata changes
  useEffect(() => {
    setBuiltPackage(null);
  }, [docs, meta]);

  // Auto-link invoice in Google Sheets
  const matchedInvoice = useMemo(() => {
    const targetNo = meta.noInvoice.trim();
    if (!targetNo) return undefined;
    return invoices.find((inv) => inv.noFaktur.trim() === targetNo);
  }, [invoices, meta.noInvoice]);

  const nominalMismatch = useMemo(() => {
    if (!matchedInvoice || !meta.nominal || meta.nominal <= 0) return false;
    return Math.abs(matchedInvoice.nominal - meta.nominal) > 10;
  }, [matchedInvoice, meta.nominal]);

  // Cross-fill field Langkah 3A yang masih kosong otomatis dari Google Sheets saat No. Invoice cocok
  useEffect(() => {
    if (!matchedInvoice) return;
    const matchedCust = customers.find(
      (c) =>
        c.namaPelanggan.toUpperCase().trim() ===
        matchedInvoice.namaPelanggan.toUpperCase().trim()
    );
    const grMatch = (matchedInvoice.catatan || '').match(
      /([0-9A-Za-z-]+-GR-[0-9A-Za-z -]+)/i
    );
    setMeta((prev) => {
      const nextTgl = prev.tglInvoiceYmd || matchedInvoice.tglFaktur || '';
      const nextNominal =
        prev.nominal && prev.nominal > 0
          ? prev.nominal
          : matchedInvoice.nominal > 0
            ? Math.round(matchedInvoice.nominal)
            : 0;
      const nextGr = prev.noGR || (grMatch ? grMatch[1].trim() : '');
      const nextTop =
        prev.topHari && prev.topHari !== 14
          ? prev.topHari
          : matchedCust?.topHari && matchedCust.topHari > 0
            ? matchedCust.topHari
            : prev.topHari || 14;
      if (
        nextTgl === prev.tglInvoiceYmd &&
        nextNominal === prev.nominal &&
        nextGr === prev.noGR &&
        nextTop === prev.topHari
      ) {
        return prev;
      }
      return {
        ...prev,
        tglInvoiceYmd: nextTgl,
        nominal: nextNominal,
        noGR: nextGr,
        topHari: nextTop,
      };
    });
  }, [matchedInvoice, customers]);

  const unassignedDocs = useMemo(
    () => docs.filter((d) => d.slot === 'UNASSIGNED'),
    [docs]
  );

  const docsBySlot = useMemo(() => {
    const map: Record<Exclude<OnlineDocSlot, 'UNASSIGNED'>, OnlineUploadedDoc[]> =
      {
        INVOICE: [],
        GOODS_RECEIPT: [],
        FAKTUR_PAJAK: [],
        OTHERS1: [],
        OTHERS2: [],
      };
    for (const d of docs) {
      if (d.slot !== 'UNASSIGNED') {
        map[d.slot].push(d);
      }
    }
    for (const slot of SEGARI_ORDERED_SLOTS) {
      map[slot].sort((a, b) => a.orderInSlot - b.orderInSlot);
    }
    return map;
  }, [docs]);

  const filledSlotCount = useMemo(
    () =>
      SEGARI_ORDERED_SLOTS.filter((slot) => docsBySlot[slot].length > 0).length,
    [docsBySlot]
  );

  const preFlight = useMemo(
    () => validateSegariPreFlight(docs, meta, history),
    [docs, meta, history]
  );

  const formattedEmail = useMemo(() => formatSegariEmail(meta), [meta]);

  // Trigger AI Vision classification & extraction (race-safe terhadap reset/hapus/tambah file)
  const runAiAnalysis = async (targetDocs: OnlineUploadedDoc[]) => {
    if (targetDocs.length === 0) return;
    const runVersion = batchVersionRef.current;
    setIsAnalyzingAi(true);
    setAiNotice(null);
    setAiWarnings([]);

    const clientAbort = new AbortController();
    const clientTimer = window.setTimeout(() => clientAbort.abort(), 95_000);

    try {
      const resp = await fetch('/api/segari/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: clientAbort.signal,
        body: JSON.stringify({
          files: targetDocs.slice(0, 15).map((d) => ({
            id: d.id,
            name: d.originalName,
            pageCount: d.pageCount,
            imageBase64: d.aiImageBase64,
            mimeType: d.aiImageMimeType,
          })),
        }),
      });

      // Abaikan hasil jika user sudah klik Reset Batch saat AI masih berjalan
      if (batchVersionRef.current !== runVersion) return;

      const rawText = await resp.text();
      let data: AnalyzeResult | null = null;
      try {
        data = JSON.parse(rawText) as AnalyzeResult;
      } catch {
        data = null;
      }

      if (!data) {
        setAiNotice(
          resp.status === 413
            ? 'Ukuran batch thumbnail melebihi batas server (12 MB). Unggah lebih sedikit file atau pilah dokumen secara manual.'
            : `Layanan AI Vision mengembalikan respons tidak terduga (HTTP ${resp.status}). Seluruh file tetap aman dan siap dipetakan manual.`
        );
        return;
      }

      if (!data.ok || !data.classifications) {
        setAiNotice(
          data.error ||
            'AI Vision tidak dapat memproses batch saat ini. Silakan pilah dokumen secara manual.'
        );
        return;
      }

      const classMap = new Map(data.classifications.map((c) => [c.id, c]));
      const mergeWithClassifications = (sourceDocs: OnlineUploadedDoc[]) => {
        const nextDocs = sourceDocs.map((d) => {
          const cls = classMap.get(d.id);
          if (!cls) return d;
          return {
            ...d,
            slot: cls.slot,
            orderInSlot: cls.pageOrder,
            detectedLabel: cls.detectedLabel,
            confidence: cls.confidence,
            aiReason: cls.reason,
          };
        });

        // Normalize orderInSlot cleanly per slot (1..N)
        for (const slot of SEGARI_ORDERED_SLOTS) {
          const group = nextDocs
            .filter((d) => d.slot === slot)
            .sort((a, b) => a.orderInSlot - b.orderInSlot);
          group.forEach((item, idx) => {
            item.orderInSlot = idx + 1;
          });
        }
        return nextDocs;
      };

      const previewMerged = mergeWithClassifications(docsRef.current);
      const mergedCount = previewMerged.length;
      const slotsFilled = new Set(
        previewMerged.filter((d) => d.slot !== 'UNASSIGNED').map((d) => d.slot)
      ).size;

      setDocs((prevDocs) => {
        const nextDocs = mergeWithClassifications(prevDocs);
        docsRef.current = nextDocs;
        return nextDocs;
      });

      if (data.metadata) {
        const aiMeta = data.metadata;
        setMeta((prev) => {
          const nextInvNo = aiMeta.noInvoice?.trim() || prev.noInvoice;
          const sheetInv = nextInvNo
            ? invoices.find((i) => i.noFaktur.trim() === nextInvNo)
            : undefined;
          const sheetCust = sheetInv
            ? customers.find(
                (c) =>
                  c.namaPelanggan.toUpperCase().trim() ===
                  sheetInv.namaPelanggan.toUpperCase().trim()
              )
            : undefined;
          const sheetGrMatch = (sheetInv?.catatan || '').match(
            /([0-9A-Za-z-]+-GR-[0-9A-Za-z -]+)/i
          );
          return {
            ...prev,
            noInvoice: nextInvNo,
            noGR:
              aiMeta.noGR?.trim() ||
              prev.noGR ||
              (sheetGrMatch ? sheetGrMatch[1].trim() : ''),
            noPO: aiMeta.noPO?.trim() || prev.noPO,
            noFakturPajak: aiMeta.noFakturPajak?.trim() || prev.noFakturPajak,
            tglInvoiceYmd:
              aiMeta.tglInvoiceYmd?.trim() ||
              prev.tglInvoiceYmd ||
              sheetInv?.tglFaktur ||
              '',
            nominal:
              aiMeta.nominal && aiMeta.nominal > 0
                ? aiMeta.nominal
                : prev.nominal > 0
                  ? prev.nominal
                  : sheetInv?.nominal && sheetInv.nominal > 0
                    ? Math.round(sheetInv.nominal)
                    : 0,
            topHari:
              aiMeta.topHari && aiMeta.topHari > 0
                ? aiMeta.topHari
                : sheetCust?.topHari && sheetCust.topHari > 0
                  ? sheetCust.topHari
                  : prev.topHari || 14,
          };
        });
      }

      if (data.warnings && data.warnings.length > 0) {
        setAiWarnings(data.warnings);
      }

      const invLabel = data.metadata?.noInvoice || meta.noInvoice || '-';
      onNotify(
        `AI selesai memilah ${mergedCount || targetDocs.length} file ke ${slotsFilled}/5 slot (Invoice ${invLabel})`,
        'success'
      );
    } catch {
      if (batchVersionRef.current !== runVersion) return;
      setAiNotice(
        'Koneksi ke layanan AI Vision terganggu. Seluruh file tetap tersimpan dan siap dipetakan secara manual.'
      );
    } finally {
      window.clearTimeout(clientTimer);
      if (batchVersionRef.current === runVersion) {
        setIsAnalyzingAi(false);
      }
    }
  };

  // Handle multi-file selection or drop
  const handleFilesAdded = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const dropVersion = batchVersionRef.current;
    setLoadingMessage(
      `Membaca & merender preview ${incoming.length} file...`
    );
    setAiNotice(null);

    const prepared: OnlineUploadedDoc[] = [];
    const failedMessages: string[] = [];

    const results = await Promise.allSettled(
      incoming.map((f) => prepareUploadedFile(f))
    );
    results.forEach((res) => {
      if (res.status === 'fulfilled') {
        prepared.push(res.value);
      } else {
        failedMessages.push(
          res.reason instanceof Error ? res.reason.message : String(res.reason)
        );
      }
    });

    setLoadingMessage(null);

    if (batchVersionRef.current !== dropVersion) return;

    if (failedMessages.length > 0) {
      onNotify(failedMessages[0], 'error');
    }

    if (prepared.length === 0) return;

    const mergedDocs = [...docsRef.current, ...prepared];
    docsRef.current = mergedDocs;
    setDocs(mergedDocs);

    if (aiAvailable) {
      await runAiAnalysis(mergedDocs);
    } else {
      onNotify(
        `${prepared.length} file berhasil dimuat. Petakan ke 5 slot di bawah ini.`,
        'info'
      );
    }
  };

  // Manual slot movement & ordering
  const handleChangeDocSlot = (docId: string, nextSlot: OnlineDocSlot) => {
    setDocs((prev) => {
      const targetSlotDocs = prev.filter(
        (d) => d.slot === nextSlot && d.id !== docId
      );
      const nextOrder =
        nextSlot === 'UNASSIGNED' ? 0 : targetSlotDocs.length + 1;
      return prev.map((d) =>
        d.id === docId ? { ...d, slot: nextSlot, orderInSlot: nextOrder } : d
      );
    });
  };

  const handleMoveDocInSlot = (
    slot: Exclude<OnlineDocSlot, 'UNASSIGNED'>,
    docId: string,
    direction: -1 | 1
  ) => {
    setDocs((prev) => {
      const inSlot = prev
        .filter((d) => d.slot === slot)
        .sort((a, b) => a.orderInSlot - b.orderInSlot);
      const idx = inSlot.findIndex((d) => d.id === docId);
      const targetIdx = idx + direction;
      if (idx === -1 || targetIdx < 0 || targetIdx >= inSlot.length) {
        return prev;
      }
      const swapped = [...inSlot];
      const temp = swapped[idx];
      swapped[idx] = swapped[targetIdx];
      swapped[targetIdx] = temp;

      const orderMap = new Map<string, number>();
      swapped.forEach((item, i) => orderMap.set(item.id, i + 1));

      return prev.map((d) =>
        orderMap.has(d.id) ? { ...d, orderInSlot: orderMap.get(d.id)! } : d
      );
    });
  };

  const handleRemoveDoc = (docId: string) => {
    setDocs((prev) => prev.filter((d) => d.id !== docId));
    if (lightboxDoc?.id === docId) setLightboxDoc(null);
  };

  const handleResetBatch = () => {
    batchVersionRef.current += 1;
    docsRef.current = [];
    setDocs([]);
    setMeta(createInitialMeta());
    setBuiltPackage(null);
    setIsAnalyzingAi(false);
    setAiNotice(null);
    setAiWarnings([]);
    setLightboxDoc(null);
    onNotify('Batch Tukar Faktur Online dibersihkan', 'info');
  };

  // Upsert local history entry
  const recordHistoryEntry = (
    pkg: BuiltSegariPackage,
    statusSync: OnlineTfHistoryEntry['statusSync'] = 'BELUM_SYNC'
  ) => {
    const newEntry: OnlineTfHistoryEntry = {
      id: `OTF-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      processedAt: new Date().toISOString(),
      customerName: 'PT Sayur Untuk Semua (Segari)',
      noInvoice: meta.noInvoice.trim(),
      noGR: meta.noGR.trim(),
      tglInvoiceYmd: meta.tglInvoiceYmd,
      nominal: Math.round(Number(meta.nominal) || 0),
      fileCount: pkg.files.length,
      includedSlots: pkg.files.map((f) => f.slot),
      statusSync,
    };
    setHistory((prev) => [newEntry, ...prev].slice(0, MAX_HISTORY_ENTRIES));
  };

  // Build package (ZIP or individual PDFs)
  const handleBuildPackage = async (downloadZipImmediately: boolean) => {
    if (!preFlight.canBuild) {
      onNotify(
        preFlight.errors[0] || 'Lengkapi data wajib sebelum membangun paket.',
        'error'
      );
      return;
    }

    setIsBuildingPackage(true);
    try {
      const pkg = await buildSegariPackage(docs, meta);
      setBuiltPackage(pkg);
      recordHistoryEntry(pkg, 'BELUM_SYNC');

      if (downloadZipImmediately) {
        downloadBytes(pkg.zipBytes, pkg.zipFilename, 'application/zip');
        onNotify(
          `Paket ZIP "${pkg.zipFilename}" (${pkg.files.length} PDF scan asli) berhasil diunduh!`,
          'success'
        );
      } else {
        onNotify(
          `${pkg.files.length} file PDF scan asli siap diunduh satu per satu.`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify(msg, 'error');
    } finally {
      setIsBuildingPackage(false);
    }
  };

  // Sequential download of all individual PDFs (250ms spacing)
  const handleDownloadAllIndividualPdfs = () => {
    if (!builtPackage || builtPackage.files.length === 0) return;
    builtPackage.files.forEach((file, idx) => {
      setTimeout(() => {
        downloadBytes(file.bytes, file.filename, 'application/pdf');
      }, idx * 250);
    });
    onNotify(
      `Mengunduh ${builtPackage.files.length} file PDF satuan secara berurutan...`,
      'info'
    );
  };

  // Copy email fields
  const handleCopyEmailField = async (
    field: 'to' | 'subject' | 'body',
    value: string,
    label: string
  ) => {
    const ok = await copyTextSafe(value);
    if (ok) {
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((cur) => (cur === field ? null : cur));
      }, 2000);
      onNotify(`${label} disalin ke clipboard`, 'success');
    } else {
      onNotify(`Gagal menyalin ${label}`, 'error');
    }
  };

  // Sync status to Google Sheets
  const handleSyncToSheets = async (
    targetStatus: Extract<StatusFaktur, 'Proses Online' | 'Berhasil TF'>
  ) => {
    if (!matchedInvoice) {
      onNotify(
        'Faktur belum ditemukan di tab Google Sheets aktif. Pastikan No. Invoice sesuai.',
        'error'
      );
      return;
    }

    setIsSyncingSheets(true);
    try {
      const todayYmd = getInfoHariIni().ymd;
      const topHari =
        Number.isFinite(Number(meta.topHari)) && Number(meta.topHari) > 0
          ? Math.round(Number(meta.topHari))
          : 14;
      const baseDate = meta.tglInvoiceYmd || matchedInvoice.tglFaktur || todayYmd;
      const tanggalBerhasilTF =
        targetStatus === 'Berhasil TF'
          ? todayYmd
          : matchedInvoice.tanggalBerhasilTF;
      const tanggalJatuhTempo =
        targetStatus === 'Berhasil TF'
          ? tambahHariKalender(baseDate, topHari)
          : matchedInvoice.tanggalJatuhTempo;

      const catatanBaru = `GR: ${meta.noGR.trim() || '-'} | TF Online Segari`;

      const hasInvoice = docsBySlot.INVOICE.length > 0;
      const hasFP = docsBySlot.FAKTUR_PAJAK.length > 0;
      const hasGR = docsBySlot.GOODS_RECEIPT.length > 0;
      const hasPO = docsBySlot.OTHERS2.length > 0;

      const updatedRecord: InvoiceRecord = {
        ...matchedInvoice,
        status: targetStatus,
        tipeKegiatan: 'Tukar Faktur Online',
        tanggalBerhasilTF,
        tanggalJatuhTempo,
        catatan: catatanBaru,
        onlineChecklist: {
          pdfInvoice: hasInvoice,
          fakturPajak: hasFP,
          btbPo: hasGR && hasPO,
        },
        timeline: [
          ...matchedInvoice.timeline,
          {
            timestamp: new Date().toISOString(),
            aksi: `Tukar Faktur Online Segari → ${targetStatus}`,
            catatan: catatanBaru,
          },
        ],
      };

      const sheetUpdate: SheetWriteBackUpdate = {
        rowIndex: matchedInvoice.rowIndex,
        sheetName: matchedInvoice.sheetName || activeSheetTab,
        noFaktur: matchedInvoice.noFaktur,
        status: targetStatus,
        hasil: targetStatus,
        tipeKegiatan: 'Tukar Faktur Online',
        tanggalBerhasilTF,
        tanggalJatuhTempo,
        catatan: catatanBaru,
      };

      await onUpdateInvoicesAndWriteBack([updatedRecord], [sheetUpdate]);

      const syncBadge: OnlineTfHistoryEntry['statusSync'] =
        targetStatus === 'Berhasil TF' ? 'BERHASIL_TF' : 'PROSES_ONLINE';

      setHistory((prev) => {
        const cleanNoInv = meta.noInvoice.trim();
        const existsIdx = prev.findIndex((h) => h.noInvoice === cleanNoInv);
        if (existsIdx >= 0) {
          return prev.map((item, idx) =>
            idx === existsIdx ? { ...item, statusSync: syncBadge } : item
          );
        }
        const entry: OnlineTfHistoryEntry = {
          id: `OTF-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          processedAt: new Date().toISOString(),
          customerName: 'PT Sayur Untuk Semua (Segari)',
          noInvoice: cleanNoInv,
          noGR: meta.noGR.trim(),
          tglInvoiceYmd: meta.tglInvoiceYmd || matchedInvoice.tglFaktur,
          nominal: Math.round(Number(meta.nominal) || matchedInvoice.nominal),
          fileCount: filledSlotCount,
          includedSlots: SEGARI_ORDERED_SLOTS.filter(
            (s) => docsBySlot[s].length > 0
          ),
          statusSync: syncBadge,
        };
        return [entry, ...prev].slice(0, MAX_HISTORY_ENTRIES);
      });

      onNotify(
        `Faktur ${matchedInvoice.noFaktur} diperbarui menjadi "${targetStatus}"${
          isConnectedToSheets ? ' & disinkronkan ke Google Sheets' : ' (Mode Lokal)'
        }`,
        'success'
      );
    } finally {
      setIsSyncingSheets(false);
    }
  };

  return (
    <div className="space-y-6 pb-20 md:pb-6">
      {/* 1. TOP HEADER STRIP */}
      <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] px-6 py-5 flex flex-wrap items-center justify-between gap-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-[-0.025em] text-[#1D1D1F]">
              Tukar Faktur Online
            </h1>
            {aiStatusLoaded &&
              (aiAvailable ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#0066CC]/10 text-[#0066CC] border border-[#0066CC]/20">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    AI Auto-Sort Aktif ·{' '}
                    {aiModel === 'gemini-3.5-flash-lite'
                      ? 'Gemini 3.5 Flash Lite'
                      : aiModel === 'gemini-4-hydrogen'
                        ? 'Gemini 4 Flash'
                        : aiModel}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-[#F5F5F7] text-[#1D1D1F]/70 border border-black/[0.08]">
                  <FolderCheck className="w-3.5 h-3.5" />
                  <span>Mode Manual · GEMINI_API_KEY belum dipasang</span>
                </span>
              ))}
          </div>
          <p className="text-[13px] text-[#1D1D1F]/65">
            PT Sayur Untuk Semua (Segari · Category DRY) — Penamaan, penggabungan
            PDF scan asli, arsip ZIP &amp; format email otomatis lolos{' '}
            <span className="font-mono text-[12px] text-[#1D1D1F]">
              n8n@segari.id
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {docs.length > 0 && aiAvailable && (
            <button
              type="button"
              onClick={() => runAiAnalysis(docs)}
              disabled={isAnalyzingAi}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-50 cursor-pointer transition-all"
            >
              <Sparkles
                className={`w-3.5 h-3.5 ${isAnalyzingAi ? 'animate-spin' : ''}`}
              />
              <span>
                {isAnalyzingAi
                  ? `Menganalisis (${aiModel})...`
                  : 'Analisis Ulang dengan AI'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={handleResetBatch}
            disabled={docs.length === 0 && !meta.noInvoice && !meta.noGR}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#F5F5F7] text-[#1D1D1F] border border-black/[0.08] hover:bg-[#1D1D1F]/[0.08] disabled:opacity-40 cursor-pointer transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Batch Baru / Reset</span>
          </button>
        </div>
      </div>

      {/* 2. LANGKAH 1 — MULTI-FILE SMART DROPZONE */}
      <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] p-6 space-y-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0066CC]">
              Langkah 1
            </div>
            <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              Unggah File Scan Dokumen (PDF &amp; Foto JPG/PNG/WebP)
            </h2>
          </div>
          <div className="text-xs text-[#1D1D1F]/60">
            {docs.length} file dimuat · {filledSlotCount}/5 slot terisi
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              void handleFilesAdded(e.dataTransfer.files);
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`rounded-2xl border-2 border-dashed p-7 text-center transition-all cursor-pointer ${
            isDragging
              ? 'border-[#0066CC] bg-[#0066CC]/[0.04]'
              : 'border-[#1D1D1F]/15 bg-[#F5F5F7]/70 hover:bg-[#F5F5F7] hover:border-[#1D1D1F]/30'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,image/jpeg,image/png,image/webp"
            multiple
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void handleFilesAdded(e.target.files);
                e.target.value = '';
              }
            }}
            className="hidden"
          />

          <div className="w-11 h-11 rounded-2xl bg-[#1D1D1F] text-[#FFFFFF] flex items-center justify-center mx-auto mb-3">
            {loadingMessage || isAnalyzingAi ? (
              <RefreshCw className="w-5 h-5 animate-spin" />
            ) : (
              <Upload className="w-5 h-5" />
            )}
          </div>

          {loadingMessage ? (
            <div className="text-[13px] font-semibold text-[#1D1D1F]">
              {loadingMessage}
            </div>
          ) : isAnalyzingAi ? (
            <div className="space-y-1">
              <div className="text-[13px] font-semibold text-[#0066CC]">
                AI Vision sedang mengenali dokumen, urutan halaman &amp; mengekstrak
                metadata...
              </div>
              <div className="text-xs text-[#1D1D1F]/60">
                Memeriksa Invoice/SJ, Goods Receipt, Faktur Pajak, Kwitansi, dan
                Purchase Order
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="text-[14px] font-semibold text-[#1D1D1F]">
                Tarik &amp; lepas seluruh file scan di sini, atau klik untuk memilih
                banyak file sekaligus
              </div>
              <p className="text-xs text-[#1D1D1F]/60 max-w-2xl mx-auto">
                Mendukung PDF scan tanpa text-layer, GR / Faktur Pajak / PO yang
                terpecah 2 file, serta foto PO WhatsApp (JPG/PNG/WebP). Seluruh
                halaman biner asli dipertahankan 100% utuh beserta tanda tangan
                basah &amp; stempel.
              </p>
            </div>
          )}
        </div>

        {aiNotice && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 rounded-2xl bg-[#F5F5F7] border border-[#1D1D1F]/12 text-xs text-[#1D1D1F]">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-[#0066CC] shrink-0 mt-0.5" />
              <span>{aiNotice}</span>
            </div>
            {aiAvailable && docs.length > 0 && (
              <button
                type="button"
                onClick={() => runAiAnalysis(docs)}
                disabled={isAnalyzingAi}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Sparkles className="w-3 h-3" />
                <span>Coba Analisis AI Lagi</span>
              </button>
            )}
          </div>
        )}

        {aiWarnings.length > 0 && (
          <div className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              <span>Catatan Audit AI Vision:</span>
            </div>
            <ul className="list-disc pl-5 space-y-0.5">
              {aiWarnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 3. LANGKAH 2 — PAPAN 5 SLOT WAJIB SEGARI + AREA BELUM DIPETAKAN */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0066CC]">
              Langkah 2
            </div>
            <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              Papan 5 Slot Dokumen Wajib Segari (Klik Thumbnail untuk Zoom)
            </h2>
          </div>
          <div className="text-xs text-[#1D1D1F]/60">
            Gunakan tombol ↑ / ↓ jika dokumen 2 halaman terpecah menjadi 2 file
          </div>
        </div>

        {/* Area File Belum Dipetakan (UNASSIGNED) */}
        {unassignedDocs.length > 0 && (
          <div className="bg-amber-50 rounded-3xl border border-amber-200 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-[13px] font-semibold">
                  Belum Dipetakan ({unassignedDocs.length} File) — Pilih Slot
                  Tujuan di Bawah
                </span>
              </div>
              <span className="text-[11px] text-amber-800">
                File di sini tidak akan masuk paket ZIP sebelum dipetakan
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {unassignedDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="bg-[#FFFFFF] rounded-2xl border border-amber-200/80 p-3 flex items-start gap-3"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxDoc(doc)}
                    className="w-16 h-20 rounded-xl overflow-hidden border border-black/[0.08] bg-[#F5F5F7] shrink-0 relative group cursor-pointer"
                    title="Klik untuk memperbesar pratinjau"
                  >
                    <img
                      src={doc.thumbnailDataUrl}
                      alt={doc.originalName}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute inset-0 bg-[#1D1D1F]/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Eye className="w-4 h-4 text-[#FFFFFF]" />
                    </span>
                  </button>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#1D1D1F] truncate">
                          {doc.originalName}
                        </div>
                        <div className="text-[11px] text-[#1D1D1F]/60">
                          {doc.pageCount} hal · {formatBytesKb(doc.size)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveDoc(doc.id)}
                        className="p-1 rounded-lg text-[#1D1D1F]/50 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Hapus file"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {doc.aiReason && (
                      <div className="text-[10.5px] text-amber-800 leading-snug">
                        {doc.aiReason}
                      </div>
                    )}

                    <select
                      aria-label={`Petakan ${doc.originalName} ke slot`}
                      value={doc.slot}
                      onChange={(e) =>
                        handleChangeDocSlot(
                          doc.id,
                          e.target.value as OnlineDocSlot
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[#F5F5F7] border border-black/[0.12] text-[#1D1D1F] focus:outline-none focus:border-[#0066CC] cursor-pointer"
                    >
                      <option value="UNASSIGNED">-- Pilih Slot Tujuan --</option>
                      {SEGARI_SLOT_DEFINITIONS.map((def) => (
                        <option key={def.slot} value={def.slot}>
                          {def.index}. {def.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Grid 5 Slot Wajib */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
          {SEGARI_SLOT_DEFINITIONS.map((def) => {
            const slotDocs = docsBySlot[def.slot];
            const totalPages = slotDocs.reduce(
              (sum, d) => sum + d.pageCount,
              0
            );
            const outputFilename = getSlotOutputFilename(def.slot, meta);

            return (
              <div
                key={def.slot}
                className={`bg-[#FFFFFF] rounded-3xl border p-4 flex flex-col justify-between gap-3 shadow-[0_2px_12px_rgba(29,29,31,0.03)] ${
                  slotDocs.length > 0
                    ? 'border-black/[0.08]'
                    : 'border-dashed border-black/[0.14]'
                }`}
              >
                <div className="space-y-3">
                  {/* Header Slot */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#1D1D1F] text-[#FFFFFF] text-[10px] font-bold">
                        {def.index}
                      </span>
                      {slotDocs.length > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0066CC]/10 text-[#0066CC] text-[10.5px] font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Siap · {totalPages} hal</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10.5px] font-semibold">
                          Kosong
                        </span>
                      )}
                    </div>

                    <div className="text-[13px] font-semibold text-[#1D1D1F] leading-snug">
                      {def.label}
                    </div>
                    <div
                      className="text-[11px] font-mono text-[#0066CC] bg-[#F5F5F7] px-2.5 py-1 rounded-lg break-all border border-black/[0.05]"
                      title="Nama file PDF output"
                    >
                      {outputFilename}
                    </div>
                  </div>

                  {/* Daftar File dalam Slot */}
                  {slotDocs.length === 0 ? (
                    <div className="py-5 px-3 rounded-2xl bg-[#F5F5F7]/70 text-center text-[11px] text-[#1D1D1F]/55 leading-relaxed">
                      {def.description}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {slotDocs.map((doc, idx) => (
                        <div
                          key={doc.id}
                          className="p-2.5 rounded-2xl bg-[#F5F5F7] border border-black/[0.06] space-y-2"
                        >
                          <div className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() => setLightboxDoc(doc)}
                              className="w-12 h-16 rounded-lg overflow-hidden border border-black/[0.1] bg-[#FFFFFF] shrink-0 relative group cursor-pointer"
                              title="Klik untuk memperbesar pratinjau scan"
                            >
                              <img
                                src={doc.thumbnailDataUrl}
                                alt={doc.originalName}
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute inset-0 bg-[#1D1D1F]/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                <Eye className="w-3.5 h-3.5 text-[#FFFFFF]" />
                              </span>
                            </button>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1 flex-wrap mb-0.5">
                                {slotDocs.length > 1 && (
                                  <span className="px-1.5 py-0.2 rounded bg-[#1D1D1F] text-[#FFFFFF] text-[10px] font-semibold">
                                    Hal {idx + 1}
                                  </span>
                                )}
                                <span className="text-[10.5px] text-[#1D1D1F]/60">
                                  {doc.pageCount} hal ·{' '}
                                  {formatBytesKb(doc.size)}
                                </span>
                              </div>
                              <div
                                className="text-[11.5px] font-medium text-[#1D1D1F] truncate"
                                title={doc.originalName}
                              >
                                {doc.originalName}
                              </div>
                              {doc.detectedLabel && (
                                <div className="text-[10px] text-[#0066CC] truncate mt-0.5">
                                  {doc.detectedLabel}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Kontrol Urutan, Pindah Slot & Hapus */}
                          <div className="flex items-center justify-between gap-1 pt-1 border-t border-black/[0.06]">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleMoveDocInSlot(def.slot, doc.id, -1)
                                }
                                disabled={idx === 0}
                                className="p-1 rounded-lg bg-[#FFFFFF] border border-black/[0.08] text-[#1D1D1F] hover:bg-[#1D1D1F] hover:text-[#FFFFFF] disabled:opacity-30 cursor-pointer"
                                title="Naikkan urutan halaman"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleMoveDocInSlot(def.slot, doc.id, 1)
                                }
                                disabled={idx === slotDocs.length - 1}
                                className="p-1 rounded-lg bg-[#FFFFFF] border border-black/[0.08] text-[#1D1D1F] hover:bg-[#1D1D1F] hover:text-[#FFFFFF] disabled:opacity-30 cursor-pointer"
                                title="Turunkan urutan halaman"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>

                            <select
                              aria-label={`Pindah slot untuk ${doc.originalName}`}
                              value={doc.slot}
                              onChange={(e) =>
                                handleChangeDocSlot(
                                  doc.id,
                                  e.target.value as OnlineDocSlot
                                )
                              }
                              className="flex-1 min-w-0 px-1.5 py-1 rounded-lg text-[10.5px] bg-[#FFFFFF] border border-black/[0.1] text-[#1D1D1F] focus:outline-none cursor-pointer"
                            >
                              {SEGARI_SLOT_DEFINITIONS.map((opt) => (
                                <option key={opt.slot} value={opt.slot}>
                                  {opt.index}. {opt.shortLabel}
                                </option>
                              ))}
                              <option value="UNASSIGNED">
                                Belum Dipetakan
                              </option>
                            </select>

                            <button
                              type="button"
                              onClick={() => handleRemoveDoc(doc.id)}
                              className="p-1 rounded-lg text-[#1D1D1F]/50 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              title="Hapus file"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. LANGKAH 3 — 2 KOLOM BAWAH (KIRI: METADATA & SHEETS | KANAN: OUTPUT & EMAIL) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* KOLOM KIRI: Metadata Editable + Auto-Link Google Sheets */}
        <div className="xl:col-span-5 space-y-5">
          {/* Form Metadata Editable */}
          <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] p-6 space-y-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0066CC]">
                Langkah 3A
              </div>
              <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                Metadata Transaksi &amp; Format Email Segari
              </h2>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1">
                    No. Invoice (Faktur) *
                  </label>
                  <input
                    type="text"
                    value={meta.noInvoice}
                    onChange={(e) =>
                      setMeta((prev) => ({
                        ...prev,
                        noInvoice: e.target.value,
                      }))
                    }
                    placeholder="Contoh: 12600053831"
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1">
                    Tanggal Invoice *
                  </label>
                  <input
                    type="date"
                    value={meta.tglInvoiceYmd}
                    onChange={(e) =>
                      setMeta((prev) => ({
                        ...prev,
                        tglInvoiceYmd: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1">
                  No. Goods Receipt (GR) Lengkap *
                </label>
                <input
                  type="text"
                  value={meta.noGR}
                  onChange={(e) =>
                    setMeta((prev) => ({ ...prev, noGR: e.target.value }))
                  }
                  placeholder="Contoh: 231026-GR-655881-SUS-DC-Daan Mogot-PO"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-[#1D1D1F]/70">
                      Nilai Invoice (Rp Bulat) *
                    </label>
                    <span className="text-[11px] font-mono font-semibold text-[#0066CC]">
                      Rp{formatRupiah(meta.nominal, false)}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={meta.nominal || ''}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setMeta((prev) => ({
                        ...prev,
                        nominal: Number.isFinite(val) && val >= 0 ? val : 0,
                      }));
                    }}
                    placeholder="Contoh: 8887600"
                    className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1">
                      TOP (Hari)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={meta.topHari}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setMeta((prev) => ({
                          ...prev,
                          topHari: Number.isFinite(val) && val > 0 ? val : 14,
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1">
                      Category
                    </label>
                    <input
                      type="text"
                      value={meta.category}
                      onChange={(e) =>
                        setMeta((prev) => ({
                          ...prev,
                          category: e.target.value,
                        }))
                      }
                      placeholder="DRY"
                      className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#1D1D1F]/70 mb-1">
                  Tujuan Email Segari
                </label>
                <input
                  type="email"
                  value={meta.emailTo}
                  onChange={(e) =>
                    setMeta((prev) => ({ ...prev, emailTo: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.1] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-black/[0.06]">
                <div>
                  <label className="block text-[11px] font-medium text-[#1D1D1F]/60 mb-1">
                    No. PO (Referensi)
                  </label>
                  <input
                    type="text"
                    value={meta.noPO}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, noPO: e.target.value }))
                    }
                    placeholder="Opsional"
                    className="w-full px-3 py-1.5 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.08] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#1D1D1F]/60 mb-1">
                    No. Faktur Pajak (Referensi)
                  </label>
                  <input
                    type="text"
                    value={meta.noFakturPajak}
                    onChange={(e) =>
                      setMeta((prev) => ({
                        ...prev,
                        noFakturPajak: e.target.value,
                      }))
                    }
                    placeholder="Opsional"
                    className="w-full px-3 py-1.5 rounded-xl text-xs font-mono bg-[#F5F5F7] border border-black/[0.08] focus:bg-[#FFFFFF] focus:border-[#0066CC] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Kartu Auto-Link Google Sheets */}
          <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] p-6 space-y-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#0066CC]" />
                <h3 className="text-[14px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  Auto-Link Google Sheets ({activeSheetTab})
                </h3>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${
                  matchedInvoice
                    ? 'bg-[#0066CC]/10 text-[#0066CC]'
                    : 'bg-[#F5F5F7] text-[#1D1D1F]/60'
                }`}
              >
                {matchedInvoice ? 'Faktur Terhubung' : 'Belum Cocok'}
              </span>
            </div>

            {matchedInvoice ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-[#F5F5F7] border border-black/[0.06] space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1D1D1F]">
                      {matchedInvoice.namaPelanggan}
                    </span>
                    <span className="font-mono text-[11px] text-[#1D1D1F]/65">
                      Tab: {matchedInvoice.sheetName || activeSheetTab}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#1D1D1F]/70">
                    <span>
                      Status saat ini:{' '}
                      <strong className="text-[#1D1D1F]">
                        {matchedInvoice.status}
                      </strong>
                    </span>
                    <span className="font-mono font-semibold text-[#1D1D1F]">
                      Sheets: {formatRupiah(matchedInvoice.nominal)}
                    </span>
                  </div>
                </div>

                {nominalMismatch && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong>Selisih Nominal Terdeteksi:</strong> Nominal di
                      Google Sheets ({formatRupiah(matchedInvoice.nominal)})
                      berbeda dengan Nilai Invoice di form (Rp
                      {formatRupiah(meta.nominal, false)}). Pastikan angka
                      Kwitansi bulat sudah benar.
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isSyncingSheets}
                    onClick={() => handleSyncToSheets('Proses Online')}
                    className="px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-[#1D1D1F] text-[#FFFFFF] hover:bg-[#1D1D1F]/90 disabled:opacity-50 cursor-pointer transition-all"
                  >
                    Update Sheets → Proses Online
                  </button>
                  <button
                    type="button"
                    disabled={isSyncingSheets}
                    onClick={() => handleSyncToSheets('Berhasil TF')}
                    className="px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-50 cursor-pointer transition-all"
                  >
                    Update Sheets → Berhasil TF
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#1D1D1F]/60 leading-relaxed">
                Isi <strong>No. Invoice</strong> di atas (atau klik tombol{' '}
                <strong>TF Online</strong> pada baris faktur di tab Data Faktur)
                untuk menautkan status dan mencatat nomor GR ke Google Sheets
                secara otomatis.
              </p>
            )}
          </div>
        </div>

        {/* KOLOM KANAN: Pre-Flight Validator + Build/Unduh Paket + Email Gmail */}
        <div className="xl:col-span-7 space-y-5">
          {/* Pre-Flight Validator Box */}
          {(preFlight.errors.length > 0 || preFlight.warnings.length > 0) && (
            <div className="space-y-2.5">
              {preFlight.errors.length > 0 && (
                <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-950 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5 text-red-700">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Perlu Dilengkapi Sebelum Build Paket:</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {preFlight.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {preFlight.warnings.length > 0 && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5 text-amber-800">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Peringatan Pre-Flight ({preFlight.warnings.length}) — Paket
                      tetap dapat dibuat:
                    </span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {preFlight.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Panel Build & Unduh Paket (Scan Asli) */}
          <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] p-6 space-y-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0066CC]">
                  Langkah 3B
                </div>
                <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  Bangun &amp; Unduh Paket PDF Scan Asli (ZIP / Satuan)
                </h2>
              </div>
              <span className="text-xs font-mono text-[#1D1D1F]/65">
                {filledSlotCount}/5 slot aktif
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!preFlight.canBuild || isBuildingPackage}
                onClick={() => handleBuildPackage(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-[13px] font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 disabled:opacity-40 cursor-pointer transition-all shadow-2xs"
              >
                <Archive className="w-4 h-4" />
                <span>
                  {isBuildingPackage
                    ? 'Menggabungkan Scan Asli...'
                    : 'Buat & Unduh Paket ZIP (Scan Asli)'}
                </span>
              </button>

              <button
                type="button"
                disabled={!preFlight.canBuild || isBuildingPackage}
                onClick={() => handleBuildPackage(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-semibold bg-[#1D1D1F] text-[#FFFFFF] hover:bg-[#1D1D1F]/90 disabled:opacity-40 cursor-pointer transition-all"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Siapkan 5 PDF Satuan (Tanpa ZIP)</span>
              </button>
            </div>

            {/* Hasil Built Package — Daftar Unduh Satuan & ZIP */}
            {builtPackage && (
              <div className="pt-3 border-t border-black/[0.06] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#1D1D1F] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#0066CC]" />
                    <span>
                      Paket Siap ({builtPackage.files.length} file PDF ·{' '}
                      {formatBytesKb(builtPackage.zipBytes.byteLength)} ZIP)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadBytes(
                          builtPackage.zipBytes,
                          builtPackage.zipFilename,
                          'application/zip'
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#F5F5F7] border border-black/[0.1] text-[#1D1D1F] hover:bg-[#1D1D1F]/[0.08] cursor-pointer"
                    >
                      <Archive className="w-3 h-3" />
                      <span>Unduh Ulang ZIP</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadAllIndividualPdfs}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#0066CC]/10 text-[#0066CC] hover:bg-[#0066CC]/15 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Unduh Semua PDF Satuan</span>
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] overflow-hidden bg-[#F5F5F7]/60">
                  {builtPackage.files.map((f) => (
                    <div
                      key={f.slot}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-[#FFFFFF]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold text-[#1D1D1F] truncate">
                          {f.filename}
                        </div>
                        <div className="text-[11px] text-[#1D1D1F]/60">
                          {f.pageCount} halaman asli ·{' '}
                          {formatBytesKb(f.bytes.byteLength)}
                          {f.sourceCount > 1
                            ? ` (gabungan ${f.sourceCount} file)`
                            : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          downloadBytes(f.bytes, f.filename, 'application/pdf')
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#1D1D1F] text-[#FFFFFF] hover:bg-[#1D1D1F]/90 shrink-0 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Unduh PDF</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Panel Email Siap Kirim (Format n8n@segari.id) */}
          <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] p-6 space-y-4 shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#0066CC]" />
                <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                  Email Siap Kirim (Format Resmi n8n@segari.id)
                </h2>
              </div>

              <a
                href={formattedEmail.gmailComposeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0066CC] text-[#FFFFFF] hover:bg-[#0066CC]/90 transition-all shadow-2xs"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Buka Draft di Gmail Web</span>
              </a>
            </div>

            <div className="space-y-3">
              {/* Field: To */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#1D1D1F]/65">
                  <span>TO (Penerima)</span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyEmailField(
                        'to',
                        formattedEmail.to,
                        'Alamat Email Tujuan'
                      )
                    }
                    className="inline-flex items-center gap-1 text-[#0066CC] hover:underline cursor-pointer"
                  >
                    {copiedField === 'to' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Salin To</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="px-3.5 py-2 rounded-xl bg-[#F5F5F7] border border-black/[0.08] font-mono text-xs text-[#1D1D1F] select-all">
                  {formattedEmail.to}
                </div>
              </div>

              {/* Field: Subject */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#1D1D1F]/65">
                  <span>SUBJECT (Exact Template Category)</span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyEmailField(
                        'subject',
                        formattedEmail.subject,
                        'Subject Email'
                      )
                    }
                    className="inline-flex items-center gap-1 text-[#0066CC] hover:underline cursor-pointer"
                  >
                    {copiedField === 'subject' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Salin Subject</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="px-3.5 py-2 rounded-xl bg-[#F5F5F7] border border-black/[0.08] font-mono text-xs text-[#1D1D1F] break-all select-all">
                  {formattedEmail.subject}
                </div>
              </div>

              {/* Field: Body */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#1D1D1F]/65">
                  <span>BODY EMAIL</span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyEmailField(
                        'body',
                        formattedEmail.body,
                        'Body Email'
                      )
                    }
                    className="inline-flex items-center gap-1 text-[#0066CC] hover:underline cursor-pointer"
                  >
                    {copiedField === 'body' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Salin Body</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 rounded-2xl bg-[#F5F5F7] border border-black/[0.08] font-mono text-[11.5px] leading-relaxed text-[#1D1D1F] whitespace-pre-wrap select-all max-h-[260px] overflow-y-auto">
                  {formattedEmail.body}
                </pre>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 5. BAGIAN BAWAH — RIWAYAT BATCH TUKAR FAKTUR ONLINE */}
      <div className="bg-[#FFFFFF] rounded-3xl border border-black/[0.06] overflow-hidden shadow-[0_2px_14px_rgba(29,29,31,0.03)]">
        <div className="px-6 py-4 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              Riwayat Batch Tukar Faktur Online ({history.length})
            </h2>
            <p className="text-[11.5px] text-[#1D1D1F]/60">
              Dipakai otomatis untuk mencegah pengiriman ganda (duplikasi
              Invoice / GR)
            </p>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setHistory([]);
                onNotify('Riwayat Tukar Faktur Online dibersihkan', 'info');
              }}
              className="px-3 py-1.5 rounded-full text-[11px] font-medium bg-[#F5F5F7] border border-black/[0.08] text-[#1D1D1F]/70 hover:text-red-600 cursor-pointer"
            >
              Bersihkan Riwayat
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#1D1D1F]/55">
            Belum ada riwayat paket Tukar Faktur Online yang dibuat.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-semibold text-[#1D1D1F]/70">
                  <th className="py-3 px-4">Waktu</th>
                  <th className="py-3 px-4">No. Invoice</th>
                  <th className="py-3 px-4">No. GR</th>
                  <th className="py-3 px-4 text-right">Nominal</th>
                  <th className="py-3 px-4 text-center">Jumlah PDF</th>
                  <th className="py-3 px-4">Status Sync</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {history.map((entry) => (
                  <tr
                    key={entry.id}
                    className="hover:bg-[#F5F5F7]/60 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono text-[11px] text-[#1D1D1F]/70 whitespace-nowrap">
                      {formatHistoryTimestamp(entry.processedAt)}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-[#1D1D1F] whitespace-nowrap">
                      {entry.noInvoice || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#1D1D1F]/80 max-w-[260px] truncate">
                      {entry.noGR || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-right tabular-nums whitespace-nowrap">
                      Rp{formatRupiah(entry.nominal, false)}
                    </td>
                    <td className="py-3 px-4 text-center font-mono">
                      {entry.fileCount} PDF
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${
                          entry.statusSync === 'BERHASIL_TF'
                            ? 'bg-[#0066CC] text-[#FFFFFF]'
                            : entry.statusSync === 'PROSES_ONLINE'
                            ? 'bg-[#1D1D1F] text-[#FFFFFF]'
                            : 'bg-[#F5F5F7] text-[#1D1D1F]/70 border border-black/[0.08]'
                        }`}
                      >
                        {entry.statusSync === 'BERHASIL_TF'
                          ? 'Berhasil TF'
                          : entry.statusSync === 'PROSES_ONLINE'
                          ? 'Proses Online'
                          : 'Belum Sync'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setHistory((prev) =>
                            prev.filter((item) => item.id !== entry.id)
                          )
                        }
                        className="p-1.5 rounded-lg text-[#1D1D1F]/50 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Hapus baris riwayat"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL LIGHTBOX PREVIEW THUMBNAIL */}
      {lightboxDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1D1D1F]/70 backdrop-blur-sm p-4"
          onClick={() => setLightboxDoc(null)}
        >
          <div
            className="bg-[#FFFFFF] rounded-3xl border border-black/[0.1] max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.3)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-black/[0.08] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1D1D1F] truncate">
                  {lightboxDoc.originalName}
                </div>
                <div className="text-[11px] text-[#1D1D1F]/65 flex flex-wrap items-center gap-2">
                  <span>{lightboxDoc.pageCount} halaman</span>
                  <span>·</span>
                  <span>{formatBytesKb(lightboxDoc.size)}</span>
                  {lightboxDoc.detectedLabel && (
                    <>
                      <span>·</span>
                      <span className="text-[#0066CC] font-semibold">
                        AI: {lightboxDoc.detectedLabel}
                        {typeof lightboxDoc.confidence === 'number'
                          ? ` (${Math.round(lightboxDoc.confidence * 100)}%)`
                          : ''}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxDoc(null)}
                className="p-2 rounded-full bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#1D1D1F]/[0.1] cursor-pointer"
                aria-label="Tutup pratinjau"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-[#F5F5F7] p-4 flex items-center justify-center">
              <img
                src={lightboxDoc.thumbnailDataUrl}
                alt={lightboxDoc.originalName}
                className="max-w-full max-h-[68vh] object-contain rounded-xl shadow-sm bg-[#FFFFFF]"
              />
            </div>

            {lightboxDoc.aiReason && (
              <div className="px-5 py-3 border-t border-black/[0.08] bg-[#FFFFFF] text-xs text-[#1D1D1F]/75">
                <strong>Catatan AI:</strong> {lightboxDoc.aiReason}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
