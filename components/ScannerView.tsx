import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { playScanSuccessSound, playAlertSound, unlockScanAudio } from '../utils/sound';
import { formatDateTime } from '../utils/formatters';
import { resolveWholesalePrice } from '../utils/matrix';
import { formatVariantSpec } from '../utils/sku';
import { filterScannerLookupItems, ScannerStockLookupItem } from '../utils/scannerLookup';
import {
  normalizeScannedBarcode,
  shouldAcceptContinuousScan,
  shouldConfirmUnknownCameraCode,
  processHidKeystroke,
  isValidNoSuffixBarcodeBurst,
} from '../utils/scannerInput';
import { classifyCameraError } from '../utils/cameraScanner';
import { CameraBarcodeEngine } from '../utils/cameraBarcodeEngine';
import { isPieceUidFormat } from '../utils/firestoreSync';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import AnimatedContent from './AnimatedContent';
import { ParentCategory, SaleConfirmationItem, RestockConfirmationItem, PaymentMethod, StockUnit } from '../types/inventory';
import {
  getParentCategoryLabel as resolveParentCategoryLabel,
  getSubCategoryLabel as resolveSubCategoryLabel,
} from '../utils/categories';
import {
  formatDualUnitTotals,
  formatStockQuantity,
  formatUnitQuantity,
  getPerUnitSuffix,
  getUnitLabel,
  isGaugeParentCategory,
  MIN_GAUGE_GIRA_STEP,
  resolveStockUnit,
  roundStockQuantity,
} from '../utils/units';
import { SaleConfirmationModal } from './SaleConfirmationModal';
import { RestockConfirmationModal } from './RestockConfirmationModal';
import { ReturnConfirmationModal } from './ReturnConfirmationModal';
import { ExchangeConfirmationModal, ExchangeConfirmPayload } from './ExchangeConfirmationModal';
import { processAndPrintSale } from '../utils/thermalPrint';
import { useAuth } from '../context/AuthContext';
import { 
  QrCode, 
  Camera, 
  CameraOff, 
  ShoppingBag, 
  AlertTriangle, 
  Search,
  ChevronRight,
  Tag,
  Package,
  RotateCcw,
  ArrowLeftRight,
  ShieldAlert,
  X,
  Keyboard,
  Plus,
  Minus,
  Trash2,
  Check,
  ArrowRight,
  Receipt
} from 'lucide-react';

interface ScannerViewProps {
  onGoToTags?: () => void;
  onPrintTag?: (variantId: string) => void;
  onGoToCatalog?: (variantId: string) => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({ 
  onGoToTags,
  onPrintTag,
  onGoToCatalog 
}) => {
  const {
    findByBarcodeCode,
    lookupBarcodeCodeAsync,
    updateVariantStock,
    completePosSale,
    processProductReturn,
    processProductExchange,
    variants,
    products,
    categories,
    stockPieces,
    posCart,
    posCartTotals,
    addToPosCart,
    updatePosCartQty,
    removeFromPosCart,
    clearPosCart,
    isCartCheckoutOpen,
    setIsCartCheckoutOpen,
    saveRetainedReceipt,
    pagination,
    loadMoreStockPieces,
    searchCatalogFirestore,
  } = useInventory();
  const { language, t, formatNumber } = useLanguage();
  const { staffMemberName, isStaff, isOwnerAdmin } = useAuth();

  // Scanner Hardware State (Rear Camera Only — Mobile & iPhone Hardened)
  const [isScanning, setIsScanning] = useState(false);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [continuousScanCount, setContinuousScanCount] = useState(0);
  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);
  const cameraEngineRef = useRef<CameraBarcodeEngine | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraLifecycleLockRef = useRef(false);
  const actionPanelRef = useRef<HTMLDivElement | null>(null);
  const matchedItemCardRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const billToastTimerRef = useRef<number | null>(null);
  const [isActionsHighlighted, setIsActionsHighlighted] = useState(false);
  const [billToast, setBillToast] = useState<{
    id: number;
    tone: 'success' | 'warning';
    title: string;
    message: string;
  } | null>(null);
  const lastCameraDecodeRef = useRef<{ code: string | null; ts: number }>({ code: null, ts: 0 });
  const lastCameraSuccessTsRef = useRef<number>(0);
  const pendingUnknownCameraRef = useRef<{ code: string | null; ts: number }>({ code: null, ts: 0 });
  const lastAlreadyInBillNoticeRef = useRef<{ variantId: string | null; ts: number }>({
    variantId: null,
    ts: 0,
  });
  const [visibleLookupCount, setVisibleLookupCount] = useState<number>(60);
  const scanSeqRef = useRef(0);
  const hidStateRef = useRef<{ buffer: string; lastKeyTimeMs: number; flushTimer: number | null }>({
    buffer: '',
    lastKeyTimeMs: 0,
    flushTimer: null,
  });

  const showBillToast = useCallback((tone: 'success' | 'warning', title: string, message: string) => {
    setBillToast({ id: Date.now(), tone, title, message });
    if (billToastTimerRef.current) {
      window.clearTimeout(billToastTimerRef.current);
    }
    billToastTimerRef.current = window.setTimeout(() => {
      setBillToast(null);
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (billToastTimerRef.current) {
        window.clearTimeout(billToastTimerRef.current);
      }
    };
  }, []);

  // Scanned item & exact piece UID lookup
  const [scannedVariantId, setScannedVariantId] = useState<string | null>(null);
  const [scannedPieceUid, setScannedPieceUid] = useState<string | null>(null);
  const [scanAlert, setScanAlert] = useState<{
    tone: 'error' | 'warning' | 'success';
    title: string;
    message: string;
  } | null>(null);
  const [manualSkuInput, setManualSkuInput] = useState('');
  const debouncedManualLookup = useDebounce(manualSkuInput, SEARCH_DEBOUNCE_MS);
  const [customStockDelta, setCustomStockDelta] = useState<number>(5);

  useEffect(() => {
    const term = debouncedManualLookup.trim();
    if (!term) return;
    const normalized = normalizeScannedBarcode(term);
    if (isPieceUidFormat(normalized)) {
      void lookupBarcodeCodeAsync(normalized).catch(() => {});
    } else {
      void searchCatalogFirestore(term).catch(() => {});
    }
  }, [debouncedManualLookup, lookupBarcodeCodeAsync, searchCatalogFirestore]);

  // Confirmation Popups State for Sale, Restock & Product Return
  const [isSaleModalOpen, setIsSaleModalOpen] = useState(false);
  const [pendingSaleItem, setPendingSaleItem] = useState<SaleConfirmationItem | null>(null);

  const [isRestockModalOpen, setIsRestockModalOpen] = useState(false);
  const [pendingRestockItem, setPendingRestockItem] = useState<RestockConfirmationItem | null>(null);
  const [restockInitialQty, setRestockInitialQty] = useState<number>(5);

  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [pendingReturnItem, setPendingReturnItem] = useState<SaleConfirmationItem | null>(null);

  const [isExchangeModalOpen, setIsExchangeModalOpen] = useState(false);
  const [pendingExchangeItem, setPendingExchangeItem] = useState<SaleConfirmationItem | null>(null);

  // Derive matched item reactively with full 5-tier lineage
  const matchedItem = React.useMemo(() => {
    if (!scannedVariantId) return null;
    const variant = variants.find(v => v.id === scannedVariantId);
    if (!variant) return null;
    const product = products.find(p => p.id === variant.product_id);
    if (!product) return null;
    const category = categories.find(c => c.id === product.category_id);
    return { 
      variant, 
      product, 
      category,
      parentCategory: (product.parent_category || (category?.parent_category || 'MALE')) as ParentCategory,
      categoryName: category ? category.name : 'Panjabi'
    };
  }, [scannedVariantId, variants, products, categories]);

  // Verify the currently scanned piece UID is still IN_STOCK (auto-clear if sold/removed externally)
  const activeScannedPiece = useMemo(() => {
    if (!scannedPieceUid) return null;
    return stockPieces.find(p => p.uid === scannedPieceUid && p.status === 'IN_STOCK') ?? null;
  }, [scannedPieceUid, stockPieces]);

  // Demographic labels localized
  const getParentCategoryLabel = (cat: ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  // Sub-category translation helper
  const getSubCategoryLabel = (name: string) =>
    resolveSubCategoryLabel(name, language);

  // Ref tracking whether any confirmation modal is open (pauses background camera/HID captures cleanly)
  const isAnyModalOpenRef = useRef(false);
  isAnyModalOpenRef.current =
    isSaleModalOpen ||
    isRestockModalOpen ||
    isReturnModalOpen ||
    isExchangeModalOpen ||
    isCartCheckoutOpen;

  // Lookup sets for instant active-bill highlighting in the stock piece chips
  const cartUidSet = useMemo(() => {
    const set = new Set<string>();
    posCart.forEach(line => {
      line.scannedPieceUids.forEach(uid => set.add(uid));
    });
    return set;
  }, [posCart]);

  const cartQtyByVariant = useMemo(() => {
    const map = new Map<string, number>();
    posCart.forEach(line => {
      map.set(line.variantId, line.quantity);
    });
    return map;
  }, [posCart]);

  // Unlock Web Audio on the first pointer/key interaction on the Scanner screen so camera & HID pings always play
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleFirstGesture = () => {
      unlockScanAudio();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { passive: true });
    window.addEventListener('keydown', handleFirstGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, []);

  // Cleanly release camera stream on unmount or when mobile browser/iPhone goes to background
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && cameraEngineRef.current?.isRunning()) {
        stopScanner();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (hidStateRef.current.flushTimer) {
        window.clearTimeout(hidStateRef.current.flushTimer);
      }
      stopScanner();
    };
  }, []);

  // Auto-scroll smoothly to Actions Panel after scanning (especially on mobile where actions sit below camera/lookup)
  const scrollToActionPanel = useCallback(() => {
    if (typeof window === 'undefined') return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const panel = actionPanelRef.current;
        if (!panel) return;
        const rect = panel.getBoundingClientRect();
        const viewportH = window.innerHeight || document.documentElement.clientHeight;
        const isMobileLayout = window.innerWidth < 1024;
        const isActionAreaVisible = rect.top >= 56 && rect.top <= viewportH - 140 && rect.bottom <= viewportH + 40;
        if (isMobileLayout || !isActionAreaVisible) {
          panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });
  }, []);

  // Handle Scan result (Piece UID first, then legacy SKU, with sold/sample guards)
  const handleSuccessfulScan = useCallback(
    (rawText: string, source: 'CAMERA' | 'HID' | 'MANUAL' = 'MANUAL') => {
      const cleanCode = normalizeScannedBarcode(rawText);
      if (!cleanCode) return;

      const lookup = findByBarcodeCode(cleanCode);

      // For continuous camera scanning:
      // 1. Known inventory codes match IMMEDIATELY on frame 1 (0ms) with 1.6s same-code hold cooldown.
      // 2. Unknown camera decodes require 2 identical frames within 1.4s so 1-frame motion-blur misreads
      //    never flash false "No product found" alerts while aiming the phone camera.
      if (source === 'CAMERA') {
        const nowMs = Date.now();
        if (lookup.kind === 'NOT_FOUND') {
          const confirmRes = shouldConfirmUnknownCameraCode({
            code: cleanCode,
            nowMs,
            pendingCode: pendingUnknownCameraRef.current.code,
            pendingTimestampMs: pendingUnknownCameraRef.current.ts,
          });
          pendingUnknownCameraRef.current = {
            code: confirmRes.nextPendingCode,
            ts: confirmRes.nextPendingTimestampMs,
          };
          if (!confirmRes.confirmed) {
            return;
          }
        } else {
          pendingUnknownCameraRef.current = { code: null, ts: 0 };
        }

        if (
          !shouldAcceptContinuousScan({
            code: cleanCode,
            nowMs,
            lastCode: lastCameraDecodeRef.current.code,
            lastTimestampMs: lastCameraDecodeRef.current.ts,
            sameCodeCooldownMs: 1800,
            lastSuccessTimestampMs: lastCameraSuccessTsRef.current,
            postSuccessCooldownMs: 1200,
          })
        ) {
          return;
        }
        lastCameraDecodeRef.current = { code: cleanCode, ts: nowMs };
      }

      setLastScannedCode(cleanCode);
      const scanSeq = ++scanSeqRef.current;

      const addMatchedToActiveBill = (
        variantObj: (typeof variants)[number],
        productObj: (typeof products)[number],
        categoryObj: (typeof categories)[number] | undefined,
        pieceUid?: string
      ) => {
        const parentCat = (productObj.parent_category || categoryObj?.parent_category || 'MALE') as ParentCategory;
        const isGauge = isGaugeParentCategory(parentCat);
        const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
        const initialQty = isGauge && variantObj.stock_quantity > 0 && variantObj.stock_quantity < 1
          ? variantObj.stock_quantity
          : 1;
        const res = addToPosCart(
          {
            variantId: variantObj.id,
            sku: variantObj.sku,
            productName: productObj.name,
            categoryName: categoryObj ? categoryObj.name : 'Panjabi',
            parentCategory: parentCat,
            unit,
            size: variantObj.size,
            color: variantObj.color,
            unitPrice: variantObj.price,
            currentStock: variantObj.stock_quantity,
            scannedPieceUid: isGauge ? undefined : pieceUid,
          },
          initialQty,
          { incrementExisting: true }
        );

        if (res.status === 'ADDED' || res.status === 'INCREMENTED') {
          if (source === 'CAMERA') {
            lastCameraSuccessTsRef.current = Date.now();
          }
          setContinuousScanCount(prev => prev + 1);
          playScanSuccessSound();
          setScanAlert(null);
          lastAlreadyInBillNoticeRef.current = { variantId: null, ts: 0 };
          const qtyText = formatUnitQuantity(res.item?.quantity ?? initialQty, unit, language);
          showBillToast(
            'success',
            language === 'bn' ? 'চলতি বিলে যোগ হয়েছে' : 'Added to Active Bill',
            `${productObj.name}${!isGauge && pieceUid ? ` · ${pieceUid}` : ''} (${qtyText})`
          );
          return true;
        }

        if (res.status === 'ALREADY_IN_CART') {
          setScanAlert(null);
          const nowMs = Date.now();
          const sameNoticeRecently =
            source === 'CAMERA' &&
            lastAlreadyInBillNoticeRef.current.variantId === variantObj.id &&
            nowMs - lastAlreadyInBillNoticeRef.current.ts < 5000;

          if (!sameNoticeRecently) {
            if (source !== 'CAMERA') {
              playAlertSound();
            }
            lastAlreadyInBillNoticeRef.current = { variantId: variantObj.id, ts: nowMs };
            showBillToast(
              'warning',
              language === 'bn' ? 'আগেই চলতি বিলে যোগ আছে' : 'Already in Active Bill',
              language === 'bn'
                ? `${productObj.name} — আরও পিস যোগ করতে বিলের + বাটন চাপুন`
                : `${productObj.name} — use the + button in billing to add more`
            );
          }
          return false;
        }

        if (res.status === 'DUPLICATE_UID') {
          playAlertSound();
          setScanAlert(null);
          showBillToast(
            'warning',
            language === 'bn' ? 'এই পিসটি আগেই বিলে যোগ করা আছে' : 'Piece Already in Active Bill',
            language === 'bn'
              ? `${pieceUid || variantObj.sku} — ডুপ্লিকেট স্ক্যান বাদ দেওয়া হয়েছে`
              : `${pieceUid || variantObj.sku} — duplicate scan skipped`
          );
          return false;
        }

        playAlertSound();
        setScanAlert(null);
        const maxText = formatUnitQuantity(variantObj.stock_quantity, unit, language);
        showBillToast(
          'warning',
          language === 'bn' ? 'স্টক সীমা পূর্ণ হয়েছে' : 'Stock Limit Reached',
          language === 'bn'
            ? `${variantObj.sku} — সর্বোচ্চ ${maxText} বিলে আছে`
            : `${variantObj.sku} — max ${maxText} already in bill`
        );
        return false;
      };

      const applyResolvedLookup = (resolved: ReturnType<typeof findByBarcodeCode>): boolean => {
        if (resolved.kind === 'PIECE_MATCH') {
          setScannedVariantId(resolved.variant.id);
          setScannedPieceUid(resolved.piece.uid);
          return addMatchedToActiveBill(resolved.variant, resolved.product, resolved.category, resolved.piece.uid);
        }

        if (resolved.kind === 'SKU_MATCH') {
          setScannedVariantId(resolved.variant.id);
          setScannedPieceUid(null);
          return addMatchedToActiveBill(resolved.variant, resolved.product, resolved.category);
        }

        if (resolved.kind === 'ALREADY_SOLD') {
          playAlertSound();
          setScannedVariantId(null);
          setScannedPieceUid(null);
          const soldDate = resolved.piece.sold_at ? formatDateTime(resolved.piece.sold_at) : '';
          const billPart = resolved.piece.receipt_number ? ` · Bill #${resolved.piece.receipt_number}` : '';
          setScanAlert({
            tone: 'error',
            title: language === 'bn' ? 'এই পিসটি আগেই বিক্রি হয়ে গেছে!' : 'This Piece Is Already Sold!',
            message:
              language === 'bn'
                ? `UID ${resolved.piece.uid} (${resolved.piece.sku})${billPart}${soldDate ? ` · সময়: ${soldDate}` : ''} — একই পিস পুনরায় বিক্রি করা যাবে না।`
                : `UID ${resolved.piece.uid} (${resolved.piece.sku})${billPart}${soldDate ? ` · Sold: ${soldDate}` : ''} — duplicate sale blocked.`,
          });
          scrollToActionPanel();
          return false;
        }

        if (resolved.kind === 'REMOVED') {
          playAlertSound();
          setScannedVariantId(null);
          setScannedPieceUid(null);
          setScanAlert({
            tone: 'error',
            title: language === 'bn' ? 'পিস ট্যাগটি নিষ্ক্রিয় / মুছে ফেলা হয়েছে' : 'Piece Tag Removed from Stock',
            message:
              language === 'bn'
                ? `UID ${resolved.piece.uid} (${resolved.piece.sku}) বর্তমানে সক্রিয় স্টকে নেই।`
                : `UID ${resolved.piece.uid} (${resolved.piece.sku}) is no longer active in stock.`,
          });
          scrollToActionPanel();
          return false;
        }

        if (resolved.kind === 'SAMPLE') {
          playAlertSound();
          setScannedVariantId(null);
          setScannedPieceUid(null);
          setScanAlert({
            tone: 'warning',
            title: language === 'bn' ? 'এটি নমুনা (SAMPLE) বারকোড!' : 'Sample Barcode Scanned!',
            message:
              language === 'bn'
                ? `কোড ${resolved.code} শুধুমাত্র প্রিন্ট প্রিভিউর জন্য নমুনা ট্যাগ — বিক্রির জন্য আসল পিস ট্যাগ স্ক্যান করুন।`
                : `Code ${resolved.code} is a non-live sample tag. Scan a live per-piece UID tag to record a sale.`,
          });
          scrollToActionPanel();
          return false;
        }

        // NOT_FOUND
        playAlertSound();
        setScannedVariantId(null);
        setScannedPieceUid(null);
        setScanAlert({
          tone: 'error',
          title: language === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি' : 'Barcode Not Found',
          message: t.noVariantFoundNotice(cleanCode),
        });
        scrollToActionPanel();
        return false;
      };

      // 1. Instant local match -> play ping & add to bill immediately (0ms delay), then verify sold/removed in background
      if (lookup.kind === 'PIECE_MATCH' || lookup.kind === 'SKU_MATCH') {
        const added = applyResolvedLookup(lookup);
        if (added) {
          void (async () => {
            const verified = await lookupBarcodeCodeAsync(cleanCode, { verifyOnlinePiece: true });
            if (verified.kind === 'ALREADY_SOLD' || verified.kind === 'REMOVED') {
              applyResolvedLookup(verified);
            }
          })();
        }
        return;
      }

      // 2. Local miss -> run authoritative online/cache Firestore lookup before declaring NOT_FOUND
      if (lookup.kind === 'NOT_FOUND') {
        void (async () => {
          const asyncLookup = await lookupBarcodeCodeAsync(cleanCode, { verifyOnlinePiece: false });
          if (asyncLookup.kind === 'NOT_FOUND' && scanSeqRef.current !== scanSeq) return;
          applyResolvedLookup(asyncLookup);
        })();
        return;
      }

      applyResolvedLookup(lookup);
    },
    [findByBarcodeCode, lookupBarcodeCodeAsync, language, t, scrollToActionPanel, addToPosCart, formatNumber, showBillToast]
  );

  // Keep latest scan handler in a ref for camera callback & global HID listener
  const handleSuccessfulScanRef = useRef(handleSuccessfulScan);
  handleSuccessfulScanRef.current = handleSuccessfulScan;

  // Global Hardware Barcode Scanner (USB / 2.4GHz Wireless / Bluetooth HID Keyboard-Wedge)
  // Works anywhere on the Scanner page even if the operator didn't click into the search box!
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (isAnyModalOpenRef.current) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      if (tagName === 'input' || tagName === 'textarea' || tagName === 'select' || target?.isContentEditable) {
        return;
      }

      const state = hidStateRef.current;
      if (state.flushTimer) {
        window.clearTimeout(state.flushTimer);
        state.flushTimer = null;
      }

      const res = processHidKeystroke({
        key: e.key,
        nowMs: performance.now(),
        buffer: state.buffer,
        lastKeyTimeMs: state.lastKeyTimeMs,
      });

      state.buffer = res.nextBuffer;
      state.lastKeyTimeMs = res.nextLastKeyTimeMs;

      if (res.action === 'SUBMIT' && res.code) {
        e.preventDefault();
        handleSuccessfulScanRef.current(res.code, 'HID');
        return;
      }

      // Fallback for barcode scanners configured WITHOUT an Enter/Tab suffix:
      // if a rapid burst (>=6 valid barcode chars) stops for 150ms, auto-submit it.
      if (res.action === 'BUFFER' && res.isRapidBurst && isValidNoSuffixBarcodeBurst(state.buffer)) {
        const snapshotBuffer = state.buffer;
        state.flushTimer = window.setTimeout(() => {
          if (hidStateRef.current.buffer === snapshotBuffer && !isAnyModalOpenRef.current) {
            const normalized = normalizeScannedBarcode(snapshotBuffer);
            hidStateRef.current.buffer = '';
            hidStateRef.current.lastKeyTimeMs = 0;
            if (normalized) {
              handleSuccessfulScanRef.current(normalized, 'HID');
            }
          }
        }, 150);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, []);

  // Start Full-HD Rear Camera Scanner (Native Hardware BarcodeDetector + ZXing TRY_HARDER dual engine)
  const startScanner = async () => {
    if (cameraLifecycleLockRef.current) return;
    // Synchronously unlock Web Audio on the Start Camera tap so scan beeps always play on iOS & Android
    unlockScanAudio();
    setCameraError(null);

    const hasMediaDevices =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getUserMedia === 'function';
    const isSecure = typeof window === 'undefined' ? true : window.isSecureContext !== false;

    if (!isSecure || !hasMediaDevices) {
      setCameraError(
        language === 'bn'
          ? 'ক্যামেরা স্ক্যানার চালু করতে নিরাপদ HTTPS লিংক প্রয়োজন। নিচের পিস কোড তালিকা বা USB/ব্লুটুথ স্ক্যানার ব্যবহার করুন।'
          : 'A secure HTTPS connection is required for camera scanning. Use quick lookup below or a USB/Bluetooth scanner.'
      );
      return;
    }

    const videoEl = videoRef.current;
    if (!videoEl) {
      setCameraError(
        language === 'bn'
          ? 'স্ক্যানার ভিউপোর্ট প্রস্তুত নয়। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।'
          : 'Scanner container viewport not mounted.'
      );
      return;
    }

    cameraLifecycleLockRef.current = true;
    setIsStartingCamera(true);
    try {
      stopScanner();

      const engine = new CameraBarcodeEngine();
      cameraEngineRef.current = engine;

      await engine.start({
        videoElement: videoEl,
        onDecoded: (decodedText: string) => {
          if (isAnyModalOpenRef.current) return;
          handleSuccessfulScanRef.current(decodedText, 'CAMERA');
        },
        shouldIgnoreFrames: () => isAnyModalOpenRef.current,
      });

      setIsScanning(true);
    } catch (err: unknown) {
      console.error('Failed to start camera scanner:', err);
      cameraEngineRef.current?.stop();
      cameraEngineRef.current = null;
      setIsScanning(false);

      const errKind = classifyCameraError(err, { isSecureContext: isSecure, hasMediaDevices });
      if (errKind === 'PERMISSION_DENIED') {
        setCameraError(
          language === 'bn'
            ? 'ক্যামেরার অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে ক্যামেরা অনুমতি দিয়ে আবার চেষ্টা করুন অথবা নিচের তালিকা ব্যবহার করুন।'
            : 'Camera permission was not granted. Please allow camera access and try again, or use quick lookup below.'
        );
      } else if (errKind === 'INSECURE_CONTEXT') {
        setCameraError(
          language === 'bn'
            ? 'ক্যামেরা চালু করতে নিরাপদ HTTPS সংযোগ প্রয়োজন।'
            : 'A secure HTTPS connection is required to access the camera.'
        );
      } else if (errKind === 'CAMERA_IN_USE') {
        setCameraError(
          language === 'bn'
            ? 'ক্যামেরা অন্য কোনো অ্যাপে চালু আছে। অন্য অ্যাপ বন্ধ করে আবার চেষ্টা করুন।'
            : 'Camera is currently in use by another app. Close the other app and try again.'
        );
      } else if (errKind === 'NO_CAMERA') {
        setCameraError(
          language === 'bn'
            ? 'এই ডিভাইসে সচল ক্যামেরা পাওয়া যায়নি। নিচের তালিকা বা USB/ব্লুটুথ স্ক্যানার ব্যবহার করুন।'
            : 'No usable camera found on this device. Use the quick lookup below or a USB/Bluetooth scanner.'
        );
      } else {
        const errMsg = err instanceof Error ? err.message : String(err);
        setCameraError(
          language === 'bn'
            ? `ক্যামেরা চালু করা যায়নি (${errMsg})। নিচের পিস কোড তালিকা দিয়ে তাৎক্ষণিক স্ক্যান করুন।`
            : `Could not start camera (${errMsg}). You can still scan via USB/Bluetooth or quick lookup below.`
        );
      }
    } finally {
      cameraLifecycleLockRef.current = false;
      setIsStartingCamera(false);
    }
  };

  // Stop Scanner cleanly (synchronous track release — never throws state-transition errors)
  const stopScanner = () => {
    const engine = cameraEngineRef.current;
    cameraEngineRef.current = null;
    if (engine) {
      engine.stop();
    }
    setIsScanning(false);
  };

  // Manual search / test (exact UID/SKU barcode first, otherwise select top name/spec match)
  const handleManualSearch = (e: React.FormEvent) => {
    e.preventDefault();
    unlockScanAudio();
    const trimmed = manualSkuInput.trim();
    if (!trimmed) return;

    const cleanCode = normalizeScannedBarcode(trimmed);
    const directLookup = findByBarcodeCode(cleanCode);
    if (directLookup.kind !== 'NOT_FOUND') {
      handleSuccessfulScan(cleanCode, 'MANUAL');
      return;
    }

    if (filteredStockLookupItems.length > 0) {
      handleQuickStockSelect(filteredStockLookupItems[0].code);
      return;
    }

    handleSuccessfulScan(cleanCode, 'MANUAL');
  };

  // Click on a quick current-stock button: select item and auto-scroll smoothly to Actions
  const handleQuickStockSelect = (code: string) => {
    unlockScanAudio();
    handleSuccessfulScan(code, 'MANUAL');
  };

  // Select a queued bill row to inspect it in the Actions card and scroll smoothly to it
  const handleSelectBillLine = (line: (typeof posCart)[number]) => {
    setScannedVariantId(line.variantId);
    const latestInStockUid = [...line.scannedPieceUids]
      .reverse()
      .find(uid => stockPieces.some(p => p.uid === uid && p.status === 'IN_STOCK'));
    setScannedPieceUid(latestInStockUid ?? null);
    setLastScannedCode(latestInStockUid || line.sku);
    setScanAlert(null);
    setIsActionsHighlighted(true);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setIsActionsHighlighted(false);
    }, 900);
    window.requestAnimationFrame(() => {
      matchedItemCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  // Stock Actions - Opens confirmation modals to prevent accidental clicks and prepare future billing & receipts
  const handleRecordSale = () => {
    if (!matchedItem) return;
    if (matchedItem.variant.stock_quantity <= 0) {
      playAlertSound();
      setScanAlert({
        tone: 'warning',
        title: language === 'bn' ? 'স্টক শেষ' : 'Out of Stock',
        message: t.outOfStockCannotSellNotice,
      });
      return;
    }

    const unit: StockUnit = isGaugeParentCategory(matchedItem.parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingSaleItem({
      variantId: matchedItem.variant.id,
      sku: matchedItem.variant.sku,
      scannedPieceUid: unit === 'GAUGE' ? undefined : activeScannedPiece?.uid,
      productName: matchedItem.product.name,
      categoryName: matchedItem.categoryName,
      parentCategory: matchedItem.parentCategory,
      unit,
      size: matchedItem.variant.size,
      color: matchedItem.variant.color,
      unitPrice: matchedItem.variant.price,
      currentStock: matchedItem.variant.stock_quantity,
    });
    setIsSaleModalOpen(true);
  };

  const handleRestock = (amount: number) => {
    if (!matchedItem) return;
    const unit: StockUnit = isGaugeParentCategory(matchedItem.parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingRestockItem({
      variantId: matchedItem.variant.id,
      sku: matchedItem.variant.sku,
      productName: matchedItem.product.name,
      categoryName: matchedItem.categoryName,
      parentCategory: matchedItem.parentCategory,
      unit,
      size: matchedItem.variant.size,
      color: matchedItem.variant.color,
      currentStock: matchedItem.variant.stock_quantity,
      unitPrice: matchedItem.variant.price,
      wholesalePrice: isOwnerAdmin ? resolveWholesalePrice(matchedItem.variant, matchedItem.product) : undefined,
    });
    setRestockInitialQty(amount);
    setIsRestockModalOpen(true);
  };

  const handleOpenReturnModal = () => {
    if (!matchedItem) return;
    const unit: StockUnit = isGaugeParentCategory(matchedItem.parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingReturnItem({
      variantId: matchedItem.variant.id,
      sku: matchedItem.variant.sku,
      productName: matchedItem.product.name,
      categoryName: matchedItem.categoryName,
      parentCategory: matchedItem.parentCategory,
      unit,
      size: matchedItem.variant.size,
      color: matchedItem.variant.color,
      unitPrice: matchedItem.variant.price,
      currentStock: matchedItem.variant.stock_quantity,
    });
    setIsReturnModalOpen(true);
  };

  const handleConfirmReturnFromModal = ({
    variantId,
    receiptNumber = '',
    returnQuantity,
    refundToCustomer,
    refundAmountBDT,
    isDefected = false,
    optionalNotes = '',
  }: {
    variantId: string;
    receiptNumber?: string;
    returnQuantity: number;
    refundToCustomer: boolean;
    refundAmountBDT: number;
    isDefected?: boolean;
    optionalNotes?: string;
  }) => {
    const res = processProductReturn({
      variantId,
      receiptNumber,
      returnQuantity,
      refundToCustomer,
      refundAmountBDT,
      isDefected,
      optionalNotes,
    });

    if (res.success) {
      playScanSuccessSound();
      setScanAlert(null);
      setIsReturnModalOpen(false);
      setPendingReturnItem(null);
    } else if (res.message) {
      playAlertSound();
      setScanAlert({
        tone: 'error',
        title: language === 'bn' ? 'রিটার্ন ব্যর্থ হয়েছে' : 'Return Failed',
        message: res.message,
      });
    }
  };

  const handleOpenExchangeModal = () => {
    if (!matchedItem) return;
    const unit: StockUnit = isGaugeParentCategory(matchedItem.parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingExchangeItem({
      variantId: matchedItem.variant.id,
      sku: matchedItem.variant.sku,
      productName: matchedItem.product.name,
      categoryName: matchedItem.categoryName,
      parentCategory: matchedItem.parentCategory,
      unit,
      size: matchedItem.variant.size,
      color: matchedItem.variant.color,
      unitPrice: matchedItem.variant.price,
      currentStock: matchedItem.variant.stock_quantity,
    });
    setIsExchangeModalOpen(true);
  };

  const handleConfirmExchangeFromModal = (payload: ExchangeConfirmPayload) => {
    const operatorLabel = isStaff
      ? staffMemberName || (language === 'bn' ? 'স্টাফ' : 'Staff')
      : language === 'bn'
        ? 'অ্যাডমিন'
        : 'Owner';
    const res = processProductExchange({
      ...payload,
      operatorLabel,
    });

    if (res.success) {
      playScanSuccessSound();
      setScanAlert(null);
      setIsExchangeModalOpen(false);
      setPendingExchangeItem(null);
      showBillToast(
        'success',
        language === 'bn' ? 'পণ্য এক্সচেঞ্জ সম্পন্ন' : 'Exchange Completed',
        language === 'bn'
          ? `বিল #${res.exchangeReceiptNumber || ''} · পুরনো পণ্য রিস্টক ও নতুন পণ্য ইস্যু হয়েছে।`
          : `Bill #${res.exchangeReceiptNumber || ''} · Old item restocked & new item issued.`
      );
    } else if (res.message) {
      playAlertSound();
      setScanAlert({
        tone: 'error',
        title: language === 'bn' ? 'এক্সচেঞ্জ ব্যর্থ হয়েছে' : 'Exchange Failed',
        message: res.message,
      });
    }
  };

  const handleConfirmSaleFromModal = ({
    variantId,
    scannedPieceUid: modalPieceUid,
    quantity,
    paymentMethod,
    customerRef,
    grossBDT,
    discountBDT = 0,
    totalBDT,
    paidAmountBDT,
    dueAmountBDT,
    receivedAmountBDT,
    changeAmountBDT = 0,
    receiptNumber,
    specialCustomerId,
  }: {
    variantId: string;
    scannedPieceUid?: string;
    quantity: number;
    paymentMethod: PaymentMethod;
    customerRef: string;
    grossBDT?: number;
    discountBDT?: number;
    totalBDT: number;
    paidAmountBDT: number;
    dueAmountBDT: number;
    receivedAmountBDT?: number;
    changeAmountBDT?: number;
    receiptNumber: string;
    specialCustomerId?: string;
  }) => {
    const targetUid = modalPieceUid || activeScannedPiece?.uid;
    const operatorTextForSale = isStaff
      ? staffMemberName || (language === 'bn' ? 'স্টাফ' : 'Staff')
      : language === 'bn'
      ? 'অ্যাডমিন'
      : 'Owner';
    const res = completePosSale({
      variantId,
      scannedPieceUid: targetUid,
      quantity,
      paymentMethod,
      customerRef,
      grossBDT: grossBDT ?? totalBDT + discountBDT,
      discountBDT,
      totalBDT,
      paidAmountBDT,
      dueAmountBDT,
      receiptNumber,
      specialCustomerId,
      operatorLabel: operatorTextForSale,
      channelLabel: 'POS Scanner',
    });

    if (res.success) {
      if (targetUid) {
        setScannedPieceUid(null);
      }

      playScanSuccessSound();
      setScanAlert(null);

      const matchedIsGauge = matchedItem ? isGaugeParentCategory(matchedItem.parentCategory) : false;
      const matchedUnit: StockUnit = matchedIsGauge ? 'GAUGE' : 'PIECE';
      const unitPriceVal = matchedItem ? matchedItem.variant.price : Math.round((grossBDT ?? totalBDT) / Math.max(0.01, quantity));
      const subTotalVal = grossBDT ?? Math.round(unitPriceVal * quantity);
      const operatorText = isStaff
        ? staffMemberName || (language === 'bn' ? 'স্টাফ' : 'Staff')
        : language === 'bn'
        ? 'অ্যাডমিন'
        : 'Owner';
      const spDisplay = matchedItem
        ? `${matchedItem.product.name} (${operatorText})`
        : operatorText;

      setIsSaleModalOpen(false);
      setPendingSaleItem(null);

      const effectiveReceived = typeof receivedAmountBDT === 'number' ? receivedAmountBDT : paidAmountBDT;
      const effectiveChange = Math.max(0, Math.round(changeAmountBDT || 0));

      // Populate thermal receipt DOM and trigger silent print, then persist exact snapshot
      const populatedReceipt = processAndPrintSale(
        {
          uniqueBillRecordNo: receiptNumber,
          productNameOrSP: spDisplay,
          sku: matchedItem
            ? `${matchedItem.variant.sku}${!matchedIsGauge && targetUid ? ` · ${targetUid}` : ''} (${formatVariantSpec(matchedItem.variant.size, matchedItem.variant.color, '/')})`
            : variantId,
          quantity,
          unitPrice: unitPriceVal,
          items: matchedItem
            ? [
                {
                  productName: matchedItem.product.name,
                  sku: matchedItem.variant.sku,
                  unit: matchedUnit,
                  spec: formatVariantSpec(matchedItem.variant.size, matchedItem.variant.color, '/'),
                  pieceUids: !matchedIsGauge && targetUid ? [targetUid] : undefined,
                  quantity,
                  unitPrice: unitPriceVal,
                  totalLinePrice: subTotalVal,
                },
              ]
            : undefined,
          subTotal: subTotalVal,
          discount: discountBDT,
          amountDue: dueAmountBDT,
          receiveAmount: effectiveReceived,
          cashAmount: paymentMethod === 'CASH' ? effectiveReceived : 0,
          cardAmount: paymentMethod !== 'CASH' ? effectiveReceived : 0,
          change: effectiveChange,
          modeOfPayment:
            paymentMethod === 'CASH'
              ? language === 'bn'
                ? 'ক্যাশ'
                : 'Cash'
              : paymentMethod === 'BKASH'
              ? language === 'bn'
                ? 'বিকাশ / নগদ (MFS)'
                : 'bKash / Nagad (MFS)'
              : language === 'bn'
              ? 'কার্ড / অনলাইন'
              : 'Card / Online',
          grandTotal: totalBDT,
          language,
        },
        { language }
      );
      saveRetainedReceipt(populatedReceipt);
    } else if (res.message) {
      playAlertSound();
      setScanAlert({
        tone: 'error',
        title: language === 'bn' ? 'বিক্রয় ব্যর্থ হয়েছে' : 'Sale Failed',
        message: res.message,
      });
    }
  };

  const handleConfirmRestockFromModal = ({
    variantId,
    amount,
    wholesalePrice,
    batchNotes,
    paidFromDrawer,
  }: {
    variantId: string;
    amount: number;
    wholesalePrice: number;
    consignmentRef: string;
    batchNotes: string;
    paidFromDrawer?: boolean;
  }) => {
    const res = updateVariantStock(variantId, amount, 'RESTOCK', batchNotes, wholesalePrice, undefined, paidFromDrawer);
    if (res.success) {
      playScanSuccessSound();
      setScanAlert(null);
      setIsRestockModalOpen(false);
      setPendingRestockItem(null);
    }
  };

  // All current in-stock pieces with UID + Product Design Name for instant 1-click lookup
  const currentStockLookupItems = useMemo(() => {
    const variantMap = new Map(variants.map(v => [v.id, v]));
    const productMap = new Map(products.map(p => [p.id, p]));
    const coveredVariantIds = new Set<string>();

    const results: ScannerStockLookupItem[] = [];

    for (const piece of stockPieces) {
      if (piece.status !== 'IN_STOCK') continue;
      const v = variantMap.get(piece.variant_id);
      if (!v || v.stock_quantity <= 0) continue;
      const p = productMap.get(v.product_id);
      if (!p) continue;
      coveredVariantIds.add(v.id);
      results.push({
        code: piece.uid,
        sku: v.sku,
        productName: p.name,
        spec: formatVariantSpec(v.size, v.color, ' / '),
        variantId: v.id,
        isPieceUid: true,
      });
    }

    // Fallback for any in-stock variant that doesn't yet have an IN_STOCK piece UID record
    for (const v of variants) {
      if (v.stock_quantity <= 0 || coveredVariantIds.has(v.id)) continue;
      const p = productMap.get(v.product_id);
      if (!p) continue;
      results.push({
        code: v.sku,
        sku: v.sku,
        productName: p.name,
        spec: formatVariantSpec(v.size, v.color, ' / '),
        variantId: v.id,
        isPieceUid: false,
      });
    }

    return results;
  }, [stockPieces, variants, products]);

  // Live-filtered items matching UID, SKU, product design name, or size/color while typing
  const filteredStockLookupItems = useMemo(
    () => filterScannerLookupItems(currentStockLookupItems, manualSkuInput),
    [currentStockLookupItems, manualSkuInput]
  );
  const isLookupSearching = manualSkuInput.trim().length > 0;

  return (
    <div className="space-y-5 sm:space-y-7 animate-fadeIn max-w-6xl mx-auto pb-8 sm:pb-12">
      {/* Editorial Header */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out" trigger="mount">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2 border-b border-[#E8E2D9]">
          <div>
            <span className="text-xs uppercase tracking-widest text-[#8C7A6B] font-medium">
              {t.scannerKicker}
            </span>
            <h1 className="font-serif-luxury text-3xl sm:text-4xl font-bold text-[#1F1914] mt-1">
              {t.scannerTitle}
            </h1>
            <p className="text-sm text-[#8C7A6B] mt-1">
              {t.scannerSubtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap justify-end">
            {!isScanning ? (
              <button
                type="button"
                data-testid="scanner-start-camera-btn"
                disabled={isStartingCamera}
                onClick={() => startScanner()}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] disabled:opacity-60 active:scale-[0.99] rounded-xs transition-colors shadow-xs cursor-pointer"
              >
                <Camera className="w-4 h-4 text-[#E2D4C3]" />
                <span>
                  {isStartingCamera
                    ? language === 'bn'
                      ? 'ক্যামেরা চালু হচ্ছে...'
                      : 'Starting Camera...'
                    : t.startScannerBtn}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopScanner}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-[#FAF8F5] bg-[#DC2626] hover:bg-[#B91C1C] active:scale-[0.99] rounded-xs transition-colors shadow-xs cursor-pointer"
              >
                <CameraOff className="w-4 h-4" />
                <span>{t.stopScannerBtn}</span>
              </button>
            )}
          </div>
        </div>
      </AnimatedContent>

      {/* Main Grid: Viewport + Verification Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Camera Viewport & Simulator */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out" className="lg:col-span-7">
          <div className="space-y-4">
            <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 shadow-xs overflow-hidden">
            <div className="flex items-center justify-between gap-2 flex-wrap text-xs pb-3 border-b border-[#E8E2D9] mb-3">
              <span className="font-semibold uppercase tracking-wider text-[#6B5E52] flex items-center gap-1.5">
                <QrCode className="w-3.5 h-3.5" />
                <span>{t.videoStreamHeader}</span>
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-[11px] font-mono ${isScanning ? 'text-[#15803D] font-bold' : 'text-[#8C7A6B]'}`}>
                  {isScanning
                    ? language === 'bn'
                      ? 'সক্রিয় · ফুল-HD পেছনের ক্যামেরা চালু'
                      : 'Active · Full-HD Rear Camera Ready'
                    : t.cameraStatusStandby}
                </span>
              </div>
            </div>

            {/* Video Viewport Container */}
            <div className="relative bg-[#1A1613] rounded-xs overflow-hidden min-h-[280px] sm:min-h-[320px] flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`w-full max-h-[380px] object-cover block ${isScanning ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              />

              {isScanning && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-[88%] max-w-[360px] h-[48%] border-2 border-white/80 rounded-xs shadow-[0_0_0_9999px_rgba(0,0,0,0.34)] relative flex items-center justify-center">
                    <div className="w-[92%] h-[2px] bg-[#EF4444]/85 shadow-[0_0_8px_rgba(239,68,68,0.9)]" />
                  </div>
                </div>
              )}

              {!isScanning && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#241E1A]/90 text-[#FAF8F5] space-y-3">
                  <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center">
                    <Camera className="w-6 h-6 text-[#E2D4C3]" />
                  </div>
                  <div>
                    <h3 className="font-serif-luxury font-bold text-lg">{t.cameraStreamOffTitle}</h3>
                    <p className="text-xs text-[#D1C6B4] max-w-xs mt-1">
                      {t.cameraStreamOffSub}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="scanner-activate-camera-btn"
                    disabled={isStartingCamera}
                    onClick={() => startScanner()}
                    className="px-4 py-2 bg-[#FAF8F5] text-[#2C241E] text-xs font-semibold rounded-xs hover:bg-[#EFE9DF] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {isStartingCamera
                      ? language === 'bn'
                        ? 'চালু হচ্ছে...'
                        : 'Starting...'
                      : t.activateCameraBtn}
                  </button>
                </div>
              )}
            </div>

            {/* Continuous Hardware & Camera Readiness Strip */}
            <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap text-[11px] text-[#6B5E52] bg-[#FAF8F5] border border-[#E8E2D9] px-3 py-2 rounded-xs">
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5 text-[#8C7A6B] shrink-0" />
                <span>
                  {language === 'bn'
                    ? 'USB / ব্লুটুথ স্ক্যানার ও মোবাইল ক্যামেরা সরাসরি কাজ করে — কাগজে থাকা একের পর এক বারকোড একটানা স্ক্যান করুন'
                    : 'USB / Bluetooth scanners & mobile cameras ready — continuously scan barcodes on any paper back-to-back'}
                </span>
              </span>
              {continuousScanCount > 0 && (
                <span
                  data-testid="continuous-scan-counter"
                  className="font-mono font-semibold text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-2 py-0.5 rounded-2xs shrink-0"
                >
                  {language === 'bn'
                    ? `স্ক্যান: ${formatNumber(continuousScanCount)}`
                    : `Scans: ${formatNumber(continuousScanCount)}`}
                </span>
              )}
            </div>

            {cameraError && (
              <div className="mt-3 p-3 bg-[#FEF2F2] border border-[#FCA5A5] rounded-xs text-xs text-[#991B1B]">
                {cameraError}
              </div>
            )}
          </div>

          {/* Quick Barcode Simulator / Manual Lookup */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs flex flex-col space-y-4">
            <div className="flex items-center justify-between text-xs pb-2 border-b border-[#E8E2D9]">
              <span className="font-semibold uppercase tracking-wider text-[#6B5E52] flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5" />
                <span>{t.instantLookupHeader}</span>
              </span>
            </div>

            <form onSubmit={handleManualSearch} className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={manualSkuInput}
                  onChange={e => setManualSkuInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Tab' && manualSkuInput.trim()) {
                      const candidate = normalizeScannedBarcode(manualSkuInput);
                      if (findByBarcodeCode(candidate).kind !== 'NOT_FOUND') {
                        e.preventDefault();
                        handleSuccessfulScan(candidate, 'HID');
                      }
                    }
                  }}
                  placeholder={
                    language === 'bn'
                      ? 'পিস UID, SKU বা কাপড় ডিজাইনের নাম লিখুন...'
                      : 'Search by Piece UID, SKU, or Product Design Name...'
                  }
                  aria-label={
                    language === 'bn'
                      ? 'পিস UID, SKU বা কাপড় ডিজাইনের নাম'
                      : 'Piece UID, SKU, or Product Design Name'
                  }
                  className="w-full px-3.5 py-2 pr-8 bg-[#FAF8F5] border border-[#DDD3C4] focus:border-[#2C241E] focus:bg-white rounded-xs text-xs text-[#1F1914] outline-none"
                />
                {isLookupSearching && (
                  <button
                    type="button"
                    onClick={() => setManualSkuInput('')}
                    aria-label={language === 'bn' ? 'সন্ধান মুছুন' : 'Clear search'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#8C7A6B] hover:text-[#1F1914] rounded-2xs transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] rounded-xs transition-colors cursor-pointer shrink-0"
              >
                {t.lookupBtn}
              </button>
            </form>

            {/* Internal Scrollable Window for Current Stock (UID + Product Design Name) */}
            <div className="flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#E8E2D9]/80">
                <span className="text-[11px] text-[#8C7A6B] font-medium">
                  {isLookupSearching
                    ? language === 'bn'
                      ? 'সন্ধানের সাথে মিলে যাওয়া স্টক পিস:'
                      : 'Matching stock pieces:'
                    : language === 'bn'
                    ? 'বর্তমান স্টকের সব পিস (UID ও কাপড় ডিজাইনের নাম):'
                    : 'All current stock pieces (UID & Product Design Name):'}
                </span>
                <span className="text-[11px] font-mono font-semibold text-[#43372E] bg-[#F5F1EA] border border-[#E5DDCF] px-2 py-0.5 rounded-2xs shrink-0">
                  {isLookupSearching
                    ? `${formatNumber(filteredStockLookupItems.length)} / ${formatNumber(currentStockLookupItems.length)} ${language === 'bn' ? 'আইটেম' : 'items'}`
                    : `${formatNumber(currentStockLookupItems.length)} ${language === 'bn' ? 'আইটেম' : 'items'}`}
                </span>
              </div>

              {currentStockLookupItems.length === 0 ? (
                <div className="mt-2.5 text-xs text-[#8C7A6B] py-6 text-center border border-dashed border-[#DDD3C4] rounded-xs">
                  {language === 'bn' ? 'বর্তমানে কোনো স্টক পাওয়া যায়নি।' : 'No active stock items found.'}
                </div>
              ) : filteredStockLookupItems.length === 0 ? (
                <div className="mt-2.5 py-6 px-3 text-center border border-dashed border-[#DDD3C4] rounded-xs space-y-2">
                  <div className="text-xs text-[#8C7A6B]">
                    {language === 'bn'
                      ? `"${manualSkuInput.trim()}" এর সাথে মিলে যাওয়া কোনো স্টক পিস পাওয়া যায়নি।`
                      : `No stock pieces match "${manualSkuInput.trim()}".`}
                  </div>
                  <button
                    type="button"
                    onClick={() => setManualSkuInput('')}
                    className="px-2.5 py-1 text-[11px] font-semibold text-[#2C241E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                  >
                    {language === 'bn' ? 'সব স্টক দেখুন' : 'Show all stock'}
                  </button>
                </div>
              ) : (
                <div
                  data-testid="scanner-stock-scroll-window"
                  className="overflow-y-auto max-h-[340px] pr-1 pt-2.5 flex flex-wrap content-start gap-2"
                >
                  {(isLookupSearching
                    ? filteredStockLookupItems
                    : filteredStockLookupItems.slice(0, visibleLookupCount)
                  ).map(item => {
                    const isSelected =
                      (item.isPieceUid && activeScannedPiece?.uid === item.code) ||
                      (!item.isPieceUid && scannedVariantId === item.variantId && !activeScannedPiece);
                    const isInCart = item.isPieceUid
                      ? cartUidSet.has(item.code)
                      : (cartQtyByVariant.get(item.variantId) || 0) > 0;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => handleQuickStockSelect(item.code)}
                        title={`${item.code} · ${item.productName} (${item.spec})`}
                        className={`px-2.5 py-1.5 text-[11px] border rounded-xs transition-colors flex items-center gap-1.5 cursor-pointer text-left ${
                          isInCart
                            ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46]'
                            : isSelected
                            ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E] shadow-2xs'
                            : 'bg-[#FAF8F5] hover:bg-[#EFE9DF] border-[#DDD3C4] text-[#1F1914]'
                        }`}
                      >
                        {isInCart && <Check className="w-3 h-3 text-[#059669] shrink-0" />}
                        <span
                          className={`font-mono font-bold shrink-0 ${
                            isInCart
                              ? 'text-[#065F46]'
                              : isSelected
                              ? 'text-[#A7F3D0]'
                              : 'text-[#065F46]'
                          }`}
                        >
                          {item.code}
                        </span>
                        <span className={isInCart ? 'text-[#6EE7B7]' : isSelected ? 'text-[#8C7A6B]' : 'text-[#C4B7A6]'}>·</span>
                        <span className="font-medium">{item.productName}</span>
                        {item.spec && (
                          <span
                            className={`text-[10px] font-mono ${
                              isInCart
                                ? 'text-[#047857]'
                                : isSelected
                                ? 'text-[#D1C6B4]'
                                : 'text-[#8C7A6B]'
                            }`}
                          >
                            ({item.spec})
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {!isLookupSearching && filteredStockLookupItems.length > visibleLookupCount && (
                    <button
                      type="button"
                      onClick={() => setVisibleLookupCount(prev => prev + 100)}
                      className="w-full py-1.5 mt-1 text-[11px] font-semibold text-[#2C241E] bg-[#F5F1EA] hover:bg-[#EAE2D6] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                    >
                      {language === 'bn'
                        ? `আরও দেখুন (${formatNumber(filteredStockLookupItems.length - visibleLookupCount)}টি বাকি)`
                        : `Show more (${filteredStockLookupItems.length - visibleLookupCount} remaining)`}
                    </button>
                  )}
                </div>
              )}

              {pagination.stockPieces.hasMore && (
                <div className="pt-2.5 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void loadMoreStockPieces()}
                    disabled={pagination.stockPieces.isLoadingMore}
                    className="px-3.5 py-1.5 text-[11px] font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#2C241E] border border-[#DDD3C4] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {pagination.stockPieces.isLoadingMore
                      ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                      : language === 'bn' ? 'আরও স্টক পিস দেখুন' : 'Load More Stock Pieces'}
                  </button>
                </div>
              )}
            </div>
          </div>
          </div>
        </AnimatedContent>

        {/* Right Column: Matched Item & Immediate Actions (Compact, Auto-Scrolled on Mobile) */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out" className="lg:col-span-5">
          <div
            ref={actionPanelRef}
            data-testid="scanner-actions-panel"
            data-last-scanned-code={lastScannedCode || ''}
            data-scan-count={continuousScanCount}
            className="space-y-3 scroll-mt-20"
          >
            {/* Active Multi-Item Bill Cart Card (Shown whenever 1+ items are queued in the customer's bill) */}
            {posCart.length > 0 && (
              <div
                data-testid="scanner-active-bill-card"
                className="bg-[#FFFFFF] border-2 border-[#2C241E] rounded-sm p-3.5 sm:p-4 shadow-sm space-y-3 animate-fadeIn"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E8E2D9]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Receipt className="w-4 h-4 text-[#644A32] shrink-0" />
                    <div className="min-w-0">
                      <h2 className="font-serif-luxury text-base font-bold text-[#1F1914] leading-tight">
                        {language === 'bn' ? 'চলতি ক্রেতার বিল' : 'Active Customer Bill'}
                      </h2>
                      <p className="text-[11px] text-[#6B5E52] font-mono tabular-nums">
                        {language === 'bn'
                          ? `${formatNumber(posCartTotals.lineCount)}টি আইটেম · মোট ${formatDualUnitTotals(posCartTotals.pieceCount, posCartTotals.gaugeCount, language)}`
                          : `${posCartTotals.lineCount} item${posCartTotals.lineCount > 1 ? 's' : ''} · ${formatDualUnitTotals(posCartTotals.pieceCount, posCartTotals.gaugeCount, language)}`}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearPosCart}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'খালি করুন' : 'Clear'}</span>
                  </button>
                </div>

                {/* Queued Bill Line Items */}
                <div className="max-h-60 overflow-y-auto divide-y divide-[#F0EBE1] pr-0.5">
                  {posCart.map(line => {
                    const isInspectingLine = scannedVariantId === line.variantId;
                    const lineIsGauge = line.unit === 'GAUGE' || isGaugeParentCategory(line.parentCategory);
                    const lineUnit: StockUnit = lineIsGauge ? 'GAUGE' : 'PIECE';
                    const lineMinQty = lineIsGauge ? MIN_GAUGE_GIRA_STEP : 1;
                    return (
                      <div
                        key={line.variantId}
                        data-testid={`scanner-bill-line-${line.variantId}`}
                        data-selected={isInspectingLine ? 'true' : 'false'}
                        className={`py-2 first:pt-1 last:pb-1 px-1.5 rounded-xs flex items-center justify-between gap-2 flex-wrap text-xs transition-colors ${
                          isInspectingLine
                            ? 'bg-[#FAF5EB] ring-1 ring-inset ring-[#D4AF37]/60'
                            : 'hover:bg-[#FAF8F5]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectBillLine(line)}
                          aria-label={
                            language === 'bn'
                              ? `${line.productName} অ্যাকশন অংশে দেখুন`
                              : `Inspect ${line.productName} in actions`
                          }
                          className="min-w-0 flex-1 text-left cursor-pointer group focus:outline-none focus-visible:underline"
                        >
                          <div className="flex items-center gap-1 font-semibold text-[#1F1914] group-hover:text-[#644A32] leading-snug">
                            <span className="truncate">{line.productName}</span>
                            <ChevronRight
                              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                                isInspectingLine
                                  ? 'text-[#644A32] translate-x-0.5'
                                  : 'text-[#B8A99B] group-hover:text-[#644A32] group-hover:translate-x-0.5'
                              }`}
                            />
                          </div>
                          <div className="text-[10.5px] font-mono text-[#6B5E52] truncate">
                            {line.sku}
                            {formatVariantSpec(line.size, line.color, '/')
                              ? ` · ${formatVariantSpec(line.size, line.color, '/')}`
                              : ''}
                            {lineIsGauge
                              ? ` · ${getUnitLabel('GAUGE', language)}`
                              : ''}
                            {line.scannedPieceUids.length > 0 && (
                              <span className="text-[#065F46]">
                                {' '}
                                · {line.scannedPieceUids.length} UID{line.scannedPieceUids.length > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {lineIsGauge ? (
                            <GaugeGiraInput
                              size="xs"
                              min={lineMinQty}
                              max={Math.max(lineMinQty, line.currentStock)}
                              value={line.quantity}
                              onChange={val =>
                                updatePosCartQty(
                                  line.variantId,
                                  Math.max(lineMinQty, roundStockQuantity(val, true))
                                )
                              }
                              ariaLabelPrefix={line.productName}
                            />
                          ) : (
                            <div className="inline-flex items-center border border-[#DDD3C4] rounded-2xs bg-[#FAF8F5]">
                              <button
                                type="button"
                                onClick={() =>
                                  updatePosCartQty(
                                    line.variantId,
                                    Math.max(0, roundStockQuantity(line.quantity - 1, false))
                                  )
                                }
                                className="w-7 h-7 flex items-center justify-center text-[#2C241E] hover:bg-[#EFE9DF] cursor-pointer"
                                aria-label={language === 'bn' ? 'পরিমাণ কমান' : 'Decrease qty'}
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-7 text-center font-mono font-bold text-xs text-[#1F1914] tabular-nums">
                                {formatNumber(line.quantity)}
                              </span>
                              <button
                                type="button"
                                disabled={line.quantity >= line.currentStock}
                                onClick={() =>
                                  updatePosCartQty(
                                    line.variantId,
                                    roundStockQuantity(line.quantity + 1, false)
                                  )
                                }
                                className="w-7 h-7 flex items-center justify-center text-[#2C241E] hover:bg-[#EFE9DF] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                                aria-label={language === 'bn' ? 'পরিমাণ বাড়ান' : 'Increase qty'}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          )}

                          <div className="w-16 text-right font-mono font-bold text-xs text-[#1F1914] tabular-nums">
                            ৳{formatNumber(Math.round(line.unitPrice * line.quantity))}
                          </div>

                          <button
                            type="button"
                            onClick={() => removeFromPosCart(line.variantId)}
                            className="p-1 text-[#8C7A6B] hover:text-[#DC2626] rounded-2xs cursor-pointer"
                            aria-label={language === 'bn' ? 'আইটেম সরান' : 'Remove item'}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Combined Bill Total & Primary Checkout Button */}
                <div className="pt-2.5 border-t border-[#E8E2D9] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#6B5E52]">
                      {language === 'bn' ? 'মোট বিল (ছাড়ের আগে):' : 'Bill Subtotal:'}
                    </span>
                    <span className="font-mono font-bold text-base text-[#1F1914] tabular-nums">
                      <BdtPrice amount={posCartTotals.grossBDT} iconClassName="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="scanner-checkout-bill-btn"
                    onClick={() => setIsCartCheckoutOpen(true)}
                    className="w-full min-h-[48px] flex items-center justify-between px-4 py-3 bg-[#1F1914] hover:bg-[#3A2F26] active:scale-[0.99] text-[#FAF8F5] rounded-xs transition-all shadow-xs cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <ShoppingBag className="w-4 h-4 text-[#D4AF37] shrink-0" />
                      <span className="text-xs sm:text-sm font-bold">
                        {language === 'bn'
                          ? `বিল চেকআউট করুন (${formatDualUnitTotals(posCartTotals.pieceCount, posCartTotals.gaugeCount, language)})`
                          : `Checkout Bill (${formatDualUnitTotals(posCartTotals.pieceCount, posCartTotals.gaugeCount, language)})`}
                      </span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#E2D4C3] shrink-0" />
                  </button>
                </div>
              </div>
            )}

            <div
              ref={matchedItemCardRef}
              data-testid="scanner-matched-actions-card"
              className={`bg-[#FFFFFF] border rounded-sm p-3.5 sm:p-4 shadow-xs space-y-3 scroll-mt-20 transition-all duration-300 ${
                isActionsHighlighted
                  ? 'border-[#2C241E] ring-2 ring-[#D4AF37]/50'
                  : 'border-[#E8E2D9]'
              }`}
            >
            {scanAlert && (
              <div
                role="alert"
                className={`p-3 rounded-xs border text-xs flex items-start gap-2 animate-fadeIn ${
                  scanAlert.tone === 'success'
                    ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46]'
                    : scanAlert.tone === 'warning'
                    ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]'
                    : 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                }`}
              >
                {scanAlert.tone === 'success' ? (
                  <Check className="w-4 h-4 shrink-0 mt-0.5 text-[#059669]" />
                ) : scanAlert.tone === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                ) : (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                )}
                <div className="space-y-0.5">
                  <div className="font-bold">{scanAlert.title}</div>
                  <div className="leading-snug opacity-90">{scanAlert.message}</div>
                </div>
              </div>
            )}

            {!matchedItem ? (
              <div className="py-10 text-center space-y-2.5">
                <div className="w-11 h-11 bg-[#FAF8F5] border border-[#DDD3C4] rounded-full flex items-center justify-center mx-auto text-[#8C7A6B]">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="text-xs text-[#8C7A6B] max-w-xs mx-auto">
                  {language === 'bn'
                    ? 'একের পর এক পিসের বারকোড (UID) স্ক্যান করুন বা বাম পাশের কোডে ক্লিক করুন — সবগুলো একটি ক্রেতার বিলে যুক্ত হবে।'
                    : 'Scan piece hangtags back-to-back or click tag codes on the left — every scan adds directly to one customer bill.'}
                </div>
              </div>
            ) : (() => {
              const matchedIsGauge = isGaugeParentCategory(matchedItem.parentCategory);
              const matchedUnit: StockUnit = matchedIsGauge ? 'GAUGE' : 'PIECE';
              const minCustomDelta = matchedIsGauge ? MIN_GAUGE_GIRA_STEP : 1;
              const safeCustomDelta = Math.max(
                minCustomDelta,
                roundStockQuantity(customStockDelta, matchedIsGauge)
              );
              return (
              <div className="space-y-3 animate-fadeIn">
                {/* Compact Garment Breakdown Card */}
                <div className="p-3 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs space-y-2.5">
                  {/* Demographic Category & Sub-Category + Scanned Piece UID */}
                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-[#8C7A6B] pb-1.5 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-[#1F1914]">
                        {getParentCategoryLabel(matchedItem.parentCategory)}
                      </span>
                      <ChevronRight className="w-3 h-3 text-[#B8A99B] shrink-0" />
                      <span className="font-medium text-[#43372E] truncate">
                        {getSubCategoryLabel(matchedItem.categoryName)}
                      </span>
                    </div>
                    {!matchedIsGauge && activeScannedPiece && (
                      <span className="font-mono font-bold text-[10.5px] text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-1.5 py-0.5 rounded-2xs shrink-0">
                        UID: {activeScannedPiece.uid}
                      </span>
                    )}
                  </div>

                  {/* Product Design Name */}
                  <div>
                    <span className="text-[9.5px] uppercase tracking-wider text-[#8C7A6B] font-semibold block leading-none">
                      {t.level3ProductDesign}
                    </span>
                    <h3 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914] leading-snug mt-0.5">
                      {matchedItem.product.name}
                    </h3>
                  </div>

                  {/* SKU, Price, Spec & Stock Matrix */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs pt-2 border-t border-[#E8E2D9]">
                    <div>
                      <span className="text-[#8C7A6B] block text-[10.5px] font-medium leading-none">
                        {t.level5ItemCode}
                      </span>
                      <span className="font-mono font-bold text-xs sm:text-sm text-[#1F1914] bg-[#EFE9DF] px-1.5 py-0.5 rounded-xs inline-block mt-1">
                        {matchedItem.variant.sku}
                      </span>
                    </div>

                    <div>
                      <span className="text-[#8C7A6B] block text-[10.5px] font-medium leading-none">{t.retailPriceLabel}</span>
                      <div className="font-mono font-bold text-sm sm:text-base text-[#1F1914] mt-1 leading-none">
                        <BdtPrice amount={matchedItem.variant.price} iconClassName="w-3 h-3.5" />
                        {matchedIsGauge && (
                          <span className="text-[10.5px] font-normal text-[#8C7A6B] ml-0.5">
                            {getPerUnitSuffix('GAUGE', language)}
                          </span>
                        )}
                      </div>
                      {isOwnerAdmin && (
                        <span className="text-[10px] font-mono text-[#92400E] block mt-0.5">
                          {t.wholesalePriceShort}: ৳{formatNumber(resolveWholesalePrice(matchedItem.variant, matchedItem.product))}{matchedIsGauge ? getPerUnitSuffix('GAUGE', language) : ''}
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="text-[#8C7A6B] block text-[10.5px] font-medium leading-none">
                        {t.level4ProductType}
                      </span>
                      <span className="font-semibold text-[#1F1914] mt-0.5 inline-block">
                        {formatVariantSpec(matchedItem.variant.size, matchedItem.variant.color)}
                      </span>
                    </div>

                    <div>
                      <span className="text-[#8C7A6B] block text-[10.5px] font-medium leading-none">
                        {t.unitsInStock}
                      </span>
                      <span
                        className={`font-mono font-bold text-sm sm:text-base mt-0.5 inline-block leading-none ${
                          matchedItem.variant.stock_quantity <= matchedItem.variant.min_stock_alert
                            ? 'text-[#C2410C]'
                            : 'text-[#15803D]'
                        }`}
                      >
                        {formatUnitQuantity(matchedItem.variant.stock_quantity, matchedUnit, language)}
                      </span>
                    </div>
                  </div>

                  {matchedItem.variant.stock_quantity <= matchedItem.variant.min_stock_alert && (
                    <div className="px-2 py-1.5 bg-[#FEF6F0] border border-[#FDBA74] rounded-xs text-[11px] text-[#C2410C] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {language === 'bn' 
                          ? `স্টকআউট সতর্কতা: ন্যূনতম সীমা ${formatUnitQuantity(matchedItem.variant.min_stock_alert, matchedUnit, language)}।`
                          : `Low Stock Alert: Threshold is ${formatUnitQuantity(matchedItem.variant.min_stock_alert, matchedUnit, language)}.`}
                      </span>
                    </div>
                  )}
                </div>

                {/* Quick Action Buttons — Individual Item Sell & Return */}
                <div className="space-y-2.5">
                  {/* Individual Single-Item Sale Button */}
                  <button
                    type="button"
                    data-testid="scanner-sell-only-this-btn"
                    onClick={handleRecordSale}
                    disabled={matchedItem.variant.stock_quantity <= 0}
                    className="w-full min-h-[54px] flex items-center justify-between px-4 py-3 bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#2C241E] text-[#1F1914] active:scale-[0.99] disabled:opacity-40 disabled:pointer-events-none rounded-xs transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ShoppingBag className="w-4 h-4 text-[#644A32] shrink-0" />
                      <div className="text-left min-w-0">
                        <div className="font-semibold text-xs sm:text-[13px] leading-tight">
                          {language === 'bn' ? 'শুধু এই পণ্য বিক্রি করুন' : 'Sell Only This Item'}
                        </div>
                        <div className="text-[10.5px] text-[#6B5E52] leading-tight mt-0.5 truncate">
                          {!matchedIsGauge && activeScannedPiece
                            ? activeScannedPiece.uid
                            : language === 'bn'
                              ? 'তাৎক্ষণিক একক বিক্রি ও রসিদ'
                              : 'Instant single-item sale & receipt'}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-bold text-[#644A32] shrink-0">
                      -{formatUnitQuantity(1, matchedUnit, language)}
                    </span>
                  </button>

                  {/* Split Product Return (Left) & Product Exchange (Right) Buttons */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-testid="scanner-return-btn"
                      onClick={handleOpenReturnModal}
                      className="min-h-[58px] flex items-center justify-between gap-2 px-3 py-2.5 bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FDBA74] text-[#7C2D12] active:scale-[0.99] rounded-xs transition-all shadow-2xs cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <RotateCcw className="w-4 h-4 text-[#C2410C] shrink-0" />
                        <div className="text-left min-w-0">
                          <div className="font-semibold text-xs sm:text-[13px] leading-tight truncate">
                            {t.productReturnBtn}
                          </div>
                          <div className="text-[10px] text-[#9A3412] leading-tight mt-0.5 truncate">
                            {language === 'bn' ? 'ফেরত ও রিস্টক' : 'Return & restock'}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-bold bg-[#FFEDD5] border border-[#FDBA74] text-[#9A3412] px-1.5 py-0.5 rounded-2xs shrink-0">
                        +{formatNumber(1)}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="scanner-exchange-btn"
                      onClick={handleOpenExchangeModal}
                      className="min-h-[58px] flex items-center justify-between gap-2 px-3 py-2.5 bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#93C5FD] text-[#1E3A8A] active:scale-[0.99] rounded-xs transition-all shadow-2xs cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ArrowLeftRight className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                        <div className="text-left min-w-0">
                          <div className="font-semibold text-xs sm:text-[13px] leading-tight truncate">
                            {t.productExchangeBtn}
                          </div>
                          <div className="text-[10px] text-[#1D4ED8] leading-tight mt-0.5 truncate">
                            {language === 'bn' ? 'সাইজ/রঙ বা অন্য পণ্য' : 'Swap size/design'}
                          </div>
                        </div>
                      </div>
                    </button>
                  </div>

                  {/* Custom Restock input */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {matchedIsGauge ? (
                      <GaugeGiraInput
                        size="sm"
                        min={minCustomDelta}
                        value={safeCustomDelta}
                        onChange={val =>
                          setCustomStockDelta(Math.max(minCustomDelta, roundStockQuantity(val, true)))
                        }
                      />
                    ) : (
                      <NumericInput
                        allowDecimal={false}
                        min={minCustomDelta}
                        value={safeCustomDelta}
                        onValueChange={val =>
                          setCustomStockDelta(Math.max(minCustomDelta, roundStockQuantity(val, false)))
                        }
                        className="w-16 px-2 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-xs font-mono text-center outline-none focus:border-[#2C241E]"
                      />
                    )}
                    <button
                      onClick={() => handleRestock(safeCustomDelta)}
                      className="flex-1 min-w-[140px] py-2 px-2.5 bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] text-[#1F1914] rounded-xs text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {matchedIsGauge
                        ? language === 'bn'
                          ? `রিস্টক (+${formatUnitQuantity(safeCustomDelta, 'GAUGE', language)})`
                          : `Restock (+${formatUnitQuantity(safeCustomDelta, 'GAUGE', language)})`
                        : t.addCustomRestockBtn(safeCustomDelta)}
                    </button>
                  </div>

                  {/* Navigation Shortcuts for Matched Item */}
                  <div className="pt-2 border-t border-[#E8E2D9] grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (onPrintTag) {
                          onPrintTag(matchedItem.variant.id);
                        } else if (onGoToTags) {
                          onGoToTags();
                        }
                      }}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] text-[#43372E] rounded-xs text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Tag className="w-3.5 h-3.5 text-[#8C7A6B]" />
                      <span>{t.btnPrintTag}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onGoToCatalog) {
                          onGoToCatalog(matchedItem.variant.id);
                        }
                      }}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] text-[#43372E] rounded-xs text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Package className="w-3.5 h-3.5 text-[#8C7A6B]" />
                      <span>{t.btnViewInCatalog}</span>
                    </button>
                  </div>
                </div>
              </div>
              );
            })()}
            </div>
          </div>
        </AnimatedContent>
      </div>

      {/* Point of Sale & Billing Receipt Confirmation Modal */}
      <SaleConfirmationModal
        isOpen={isSaleModalOpen}
        onClose={() => {
          setIsSaleModalOpen(false);
          setPendingSaleItem(null);
        }}
        item={pendingSaleItem}
        onConfirmSale={handleConfirmSaleFromModal}
        initialQuantity={1}
      />

      {/* Stockroom Intake & Consignment Restock Confirmation Modal */}
      <RestockConfirmationModal
        isOpen={isRestockModalOpen}
        onClose={() => {
          setIsRestockModalOpen(false);
          setPendingRestockItem(null);
        }}
        item={pendingRestockItem}
        initialAmount={restockInitialQty}
        onConfirmRestock={handleConfirmRestockFromModal}
      />

      {/* Customer Product Return Confirmation Modal (7-Day Real-Time Bill Verification) */}
      <ReturnConfirmationModal
        isOpen={isReturnModalOpen}
        onClose={() => {
          setIsReturnModalOpen(false);
          setPendingReturnItem(null);
        }}
        item={pendingReturnItem}
        onConfirmReturn={handleConfirmReturnFromModal}
      />

      {/* One-Step Bill-Verified Product Exchange Confirmation Modal */}
      <ExchangeConfirmationModal
        isOpen={isExchangeModalOpen}
        onClose={() => {
          setIsExchangeModalOpen(false);
          setPendingExchangeItem(null);
        }}
        item={pendingExchangeItem}
        onConfirmExchange={handleConfirmExchangeFromModal}
      />

      {/* Compact Floating Bill Scan Notification (Bottom-Right, Auto-Dismisses Briefly) */}
      {billToast && (
        <div
          key={billToast.id}
          role="status"
          aria-live="polite"
          data-testid="scanner-bill-toast"
          className={`no-print fixed bottom-36 right-4 lg:bottom-20 lg:right-6 z-50 max-w-[300px] px-3 py-2 rounded-xs border shadow-lg flex items-start gap-2 text-xs pointer-events-none animate-fadeIn ${
            billToast.tone === 'success'
              ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46]'
              : 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]'
          }`}
        >
          {billToast.tone === 'success' ? (
            <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#059669]" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D97706]" />
          )}
          <div className="min-w-0 leading-snug">
            <div className="font-bold text-[11.5px] leading-tight">{billToast.title}</div>
            <div className="text-[10.5px] opacity-90 truncate mt-0.5">{billToast.message}</div>
          </div>
        </div>
      )}
    </div>
  );
};
