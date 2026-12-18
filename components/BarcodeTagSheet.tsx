import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';
import AnimatedContent from './AnimatedContent';
import { Variant, Product, ParentCategory } from '../types/inventory';
import {
  PARENT_CATEGORY_ORDER,
  getParentCategoryLabel,
  getSubCategoryLabel as resolveSubCategoryLabel,
} from '../utils/categories';
import { downloadTagSheetHtml, TagPrinterOutputMode } from '../utils/exportTagSheetHtml';
import { SAMPLE_BARCODE_VALUE, SAMPLE_SHORT_BARCODE } from '../utils/pieceUid';
import { computeVariantShortBarcode, formatVariantSpec } from '../utils/sku';
import { shouldStackTagNameAndSpec } from '../utils/tagLayout';
import { getCachedCode128SvgMarkup } from '../utils/barcodeSvgCache';
import {
  getPerUnitSuffix,
  isGaugeParentCategory,
} from '../utils/units';
import { 
  Printer, 
  Download,
  CheckCircle2,
  Tag, 
  AlertTriangle
} from 'lucide-react';

interface TagItem {
  variant: Variant;
  product: Product;
  categoryName: string;
  parentCategory: ParentCategory;
}

interface PrintableTagCard {
  key: string;
  item: TagItem;
  barcodeValue: string;
  displayCode: string;
  pieceUid?: string;
  isSample: boolean;
}

interface BarcodeTagSheetProps {
  preselectedVariantId?: string | null;
  onClearPreselection?: () => void;
}

export const BarcodeTagSheet: React.FC<BarcodeTagSheetProps> = ({ 
  preselectedVariantId, 
  onClearPreselection 
}) => {
  const { products, variants, categories, stockPieces, loadActivePiecesForVariant } = useInventory();
  const { language, t, formatNumber } = useLanguage();
  const { branding } = useBranding();

  // Filter & Configuration State
  const [selectedParentCategory, setSelectedParentCategory] = useState<'ALL' | ParentCategory>('ALL');
  const [selectedSubCategoryId, setSelectedSubCategoryId] = useState<string>('ALL');
  const [selectedProductId, setSelectedProductId] = useState<string>('ALL');
  const [printMode, setPrintMode] = useState<'SINGLE' | 'IN_STOCK_COPIES'>('IN_STOCK_COPIES');
  const [tagFormat, setTagFormat] = useState<'HANGTAG' | 'COMPACT_STICKER'>('COMPACT_STICKER');
  const [printerOutputMode, setPrinterOutputMode] = useState<TagPrinterOutputMode>(() => {
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('store_pos_tag_printer_mode_v1');
      if (saved === 'LABEL_ROLL' || saved === 'SHEET_A4') return saved;
    }
    return 'SHEET_A4';
  });
  const [selectedCardKeys, setSelectedCardKeys] = useState<Set<string>>(new Set());
  const [visibleCardCount, setVisibleCardCount] = useState<number>(48);
  const [isPrintingAll, setIsPrintingAll] = useState<boolean>(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [trimmedLogoDataUrl, setTrimmedLogoDataUrl] = useState<string | null>(null);
  const printableSheetRef = useRef<HTMLDivElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const seenCardKeysRef = useRef<Set<string>>(new Set());
  const prevFilterScopeRef = useRef<string>('');
  const loadedPieceVariantIdsRef = useRef<Set<string>>(new Set());

  // Pre-trim white padding around the brand logo once and cache as an inline PNG data URL
  // so Luxury Hangtags render crisp, unclipped branding on screen, print, AND offline downloaded HTML.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const rawLogoUrl = branding.logoUrl.trim();
    if (!rawLogoUrl) {
      setTrimmedLogoDataUrl(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled || !img.naturalWidth || !img.naturalHeight) return;
      try {
        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = img.naturalWidth;
        srcCanvas.height = img.naturalHeight;
        const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
        if (!srcCtx) return;
        srcCtx.drawImage(img, 0, 0);
        const { data, width, height } = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);

        let minX = width;
        let minY = height;
        let maxX = 0;
        let maxY = 0;
        let foundInk = false;

        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const a = data[idx + 3];
            if (a > 24 && (r < 242 || g < 242 || b < 242)) {
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
              foundInk = true;
            }
          }
        }

        if (!foundInk || maxX <= minX || maxY <= minY) return;
        const pad = 10;
        const cropX = Math.max(0, minX - pad);
        const cropY = Math.max(0, minY - pad);
        const cropW = Math.min(width - cropX, maxX - minX + 1 + pad * 2);
        const cropH = Math.min(height - cropY, maxY - minY + 1 + pad * 2);

        const targetMaxW = 360;
        const scale = cropW > targetMaxW ? targetMaxW / cropW : 1;
        const outCanvas = document.createElement('canvas');
        outCanvas.width = Math.max(1, Math.round(cropW * scale));
        outCanvas.height = Math.max(1, Math.round(cropH * scale));
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) return;
        outCtx.fillStyle = '#FFFFFF';
        outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
        outCtx.drawImage(srcCanvas, cropX, cropY, cropW, cropH, 0, 0, outCanvas.width, outCanvas.height);
        const dataUrl = outCanvas.toDataURL('image/png');
        if (!cancelled && dataUrl.startsWith('data:image/png')) {
          setTrimmedLogoDataUrl(dataUrl);
        }
      } catch {
        // Keep standard image URL fallback cleanly
      }
    };
    img.src = rawLogoUrl;
    return () => {
      cancelled = true;
    };
  }, [branding.logoUrl]);

  // Available sub-categories based on selected demographic
  const availableSubCategories = useMemo(() => {
    if (selectedParentCategory === 'ALL') return categories;
    return categories.filter(c => c.parent_category === selectedParentCategory);
  }, [categories, selectedParentCategory]);

  // Sub-category translation helper
  const getSubCategoryLabel = (name: string) =>
    resolveSubCategoryLabel(name, language);

  // Generate flattened list of eligible items using O(1) Map lookups
  const eligibleItems: TagItem[] = useMemo(() => {
    const productMap = new Map(products.map(p => [p.id, p]));
    const categoryMap = new Map(categories.map(c => [c.id, c]));
    return variants
      .map(v => {
        const product = productMap.get(v.product_id);
        if (!product) return null;
        const category = categoryMap.get(product.category_id);
        return {
          variant: v,
          product,
          categoryName: category ? category.name : 'Boutique Collection',
          parentCategory: (product.parent_category || (category?.parent_category || 'MALE')) as ParentCategory,
        };
      })
      .filter((item): item is TagItem => item !== null)
      .filter(item => {
        if (selectedParentCategory !== 'ALL' && item.parentCategory !== selectedParentCategory) {
          return false;
        }
        if (selectedSubCategoryId !== 'ALL' && item.product.category_id !== selectedSubCategoryId) {
          return false;
        }
        if (selectedProductId !== 'ALL' && item.product.id !== selectedProductId) {
          return false;
        }
        return true;
      });
  }, [variants, products, categories, selectedParentCategory, selectedSubCategoryId, selectedProductId]);

  // Respect focused variant preselection while keeping per-piece checkboxes independent
  const visibleItems: TagItem[] = useMemo(() => {
    if (preselectedVariantId && eligibleItems.some(item => item.variant.id === preselectedVariantId)) {
      return eligibleItems.filter(item => item.variant.id === preselectedVariantId);
    }
    return eligibleItems;
  }, [eligibleItems, preselectedVariantId]);

  // Group live IN_STOCK StockPiece UIDs by variant_id (newest first) so sold pieces vanish immediately from tags
  const activePiecesByVariant = useMemo(() => {
    const map = new Map<string, string[]>();
    const activeOnly = stockPieces
      .filter(p => p && p.status === 'IN_STOCK' && p.uid)
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    for (const p of activeOnly) {
      const list = map.get(p.variant_id) || [];
      list.push(p.uid);
      map.set(p.variant_id, list);
    }
    return map;
  }, [stockPieces]);

  // Compile all tag cards shown in viewport (enlarged 8-digit Code-128C barcode + live per-piece UID)
  const eligibleCards: PrintableTagCard[] = useMemo(() => {
    if (printMode === 'SINGLE') {
      // 1 sample tag per product variant: clearly marked SAMPLE tag with compact 00000000 barcode
      return visibleItems.map(item => ({
        key: `sample-${item.variant.id}`,
        item,
        barcodeValue: SAMPLE_SHORT_BARCODE,
        displayCode: SAMPLE_BARCODE_VALUE,
        isSample: true,
      }));
    }

    // Physical stock mode: matching copies per in-stock garment (linked 1-to-1 to active IN_STOCK UIDs
    // while keeping the enlarged 8-digit Code-128C barcode for effortless phone & scanner readability).
    const cards: PrintableTagCard[] = [];
    visibleItems.forEach(item => {
      const shortBarcode = computeVariantShortBarcode(item.variant.sku);
      if (isGaugeParentCategory(item.parentCategory)) {
        if (item.variant.stock_quantity > 0) {
          cards.push({
            key: `roll-${item.variant.id}`,
            item,
            barcodeValue: shortBarcode,
            displayCode: item.variant.sku,
            isSample: false,
          });
        }
        return;
      }
      const copies = Math.min(200, Math.max(0, Math.round(Number(item.variant.stock_quantity) || 0)));
      const activeUids = activePiecesByVariant.get(item.variant.id) || [];
      for (let idx = 0; idx < copies; idx++) {
        const pieceUid = activeUids[idx];
        cards.push({
          key: `tag-${item.variant.id}-${idx + 1}`,
          item,
          barcodeValue: shortBarcode,
          displayCode: item.variant.sku,
          pieceUid,
          isSample: false,
        });
      }
    });

    return cards;
  }, [visibleItems, printMode, activePiecesByVariant]);

  // Select all cards by default on load or filter/mode changes, and auto-select newly loaded pieces without wiping manual unchecks
  useEffect(() => {
    const scopeKey = `${preselectedVariantId ?? ''}|${selectedParentCategory}|${selectedSubCategoryId}|${selectedProductId}|${printMode}`;
    const currentKeys = eligibleCards.map(c => c.key);

    if (prevFilterScopeRef.current !== scopeKey) {
      prevFilterScopeRef.current = scopeKey;
      seenCardKeysRef.current = new Set(currentKeys);
      setSelectedCardKeys(new Set(currentKeys));
      setVisibleCardCount(48);
      return;
    }

    const currentKeySet = new Set(currentKeys);
    setSelectedCardKeys(prev => {
      const next = new Set<string>();
      for (const k of prev) {
        if (currentKeySet.has(k)) next.add(k);
      }
      for (const k of currentKeys) {
        if (!seenCardKeysRef.current.has(k)) {
          next.add(k);
        }
      }
      return next;
    });
    seenCardKeysRef.current = currentKeySet;
  }, [eligibleCards, preselectedVariantId, selectedParentCategory, selectedSubCategoryId, selectedProductId, printMode]);

  // Toggle selection on a single respective tag card (stable callback for React.memo)
  const toggleSelectCard = useCallback((cardKey: string) => {
    setSelectedCardKeys(prev => {
      const next = new Set(prev);
      if (next.has(cardKey)) {
        next.delete(cardKey);
      } else {
        next.add(cardKey);
      }
      return next;
    });
  }, []);

  const selectAll = () => {
    setSelectedCardKeys(new Set(eligibleCards.map(c => c.key)));
  };

  const deselectAll = () => {
    setSelectedCardKeys(new Set());
  };

  const selectOnePiece = () => {
    if (eligibleCards.length === 0) {
      setSelectedCardKeys(new Set());
      return;
    }
    setSelectedCardKeys(new Set([eligibleCards[0].key]));
  };

  const tagsToPrint: PrintableTagCard[] = useMemo(
    () => eligibleCards.filter(card => selectedCardKeys.has(card.key)),
    [eligibleCards, selectedCardKeys]
  );

  const displayedCards: PrintableTagCard[] = useMemo(() => {
    if (isPrintingAll) return tagsToPrint;
    return eligibleCards.slice(0, visibleCardCount);
  }, [isPrintingAll, tagsToPrint, eligibleCards, visibleCardCount]);

  // On-demand, quota-safe hydration of active IN_STOCK UIDs for currently displayed variants (max 1 fetch per variant)
  useEffect(() => {
    if (printMode !== 'IN_STOCK_COPIES') return;
    const missingVariantIds: string[] = [];
    const seenInBatch = new Set<string>();
    for (const card of displayedCards) {
      if (card.isSample || isGaugeParentCategory(card.item.parentCategory)) continue;
      const vid = card.item.variant.id;
      if (seenInBatch.has(vid) || loadedPieceVariantIdsRef.current.has(vid)) continue;
      const needed = Math.min(200, Math.max(0, Math.round(Number(card.item.variant.stock_quantity) || 0)));
      const have = (activePiecesByVariant.get(vid) || []).length;
      if (have < needed) {
        seenInBatch.add(vid);
        missingVariantIds.push(vid);
      }
    }
    if (missingVariantIds.length === 0) return;

    const batch = missingVariantIds.slice(0, 24);
    batch.forEach(vid => loadedPieceVariantIdsRef.current.add(vid));
    void Promise.allSettled(batch.map(vid => loadActivePiecesForVariant(vid)));
  }, [displayedCards, printMode, activePiecesByVariant, loadActivePiecesForVariant]);

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setActionNotice(null);
      noticeTimerRef.current = null;
    }, 5000);
  };

  // Clean up any print state or timers on unmount
  useEffect(() => {
    return () => {
      document.body.classList.remove('printing-tag-sheet');
      delete document.body.dataset.tagFormat;
      delete document.body.dataset.printerMode;
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const escapeTagHtml = (raw: string): string =>
    String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  // Fast standalone HTML builder for ALL selected tags (even 900+ tags) using cached SVG markup
  const buildAllSelectedCardsHtml = (): string => {
    if (tagsToPrint.length === 0) return '';
    return tagsToPrint
      .map(card => {
        const { item, barcodeValue, displayCode, isSample } = card;
        const isGauge = isGaugeParentCategory(item.parentCategory);
        const isRollTag = !isSample && isGauge;
        const specPrefix = isGauge ? (language === 'bn' ? 'রোল' : 'Roll') : t.thSize;
        const specLabel = formatVariantSpec(item.variant.size, item.variant.color);
        const hangtagSpecText = item.variant.color.trim()
          ? `${specPrefix}: ${item.variant.size} · ${item.variant.color}`
          : `${specPrefix}: ${item.variant.size}`;
        const isStacked = shouldStackTagNameAndSpec(
          item.product.name,
          tagFormat === 'COMPACT_STICKER' ? specLabel : hangtagSpecText,
          tagFormat
        );
        const svgMarkup = getCachedCode128SvgMarkup({
          code: barcodeValue,
          format: tagFormat,
          isStacked,
          isSample,
          isRollTag,
        });
        const priceLabel = `${language === 'bn' ? 'মূল্য:' : 'Price:'} ${formatNumber(item.variant.price)}${isGauge ? getPerUnitSuffix('GAUGE', language) : ''}`;
        const cleanSku = (item.variant.sku || '').trim();
        const isLongSku = cleanSku.length > 21;

        if (tagFormat === 'COMPACT_STICKER') {
          const sampleBanner = isSample
            ? `<div class="tag-sample-banner">${escapeTagHtml(language === 'bn' ? 'SAMPLE · নমুনা (বিক্রির নয়)' : 'SAMPLE · NOT FOR SALE')}</div>`
            : '';
          const verticalUidHtml = !isSample && !isRollTag && card.pieceUid
            ? `<span class="tag-vertical-uid">${escapeTagHtml(card.pieceUid)}</span>`
            : '';
          const nameSpecHtml = !isStacked
            ? `<div class="tag-name-spec"><span class="tag-name">${escapeTagHtml(item.product.name)}</span>${
                specLabel
                  ? `<span class="tag-spec-sep">·</span><span class="tag-meta">${escapeTagHtml(specLabel)}</span>`
                  : ''
              }</div>`
            : `<div class="tag-name-spec-stacked"><div class="tag-name">${escapeTagHtml(item.product.name)}</div>${
                specLabel ? `<div class="tag-meta">${escapeTagHtml(specLabel)}</div>` : ''
              }</div>`;
          return `<div class="tag-card-print${isStacked ? ' tag-stacked' : ''}${isRollTag ? ' tag-roll-tag' : ''}${isSample ? ' tag-card-sample' : ''}">${verticalUidHtml}${sampleBanner}<div style="width:100%;text-align:center;display:flex;flex-direction:column;align-items:center;min-width:0;flex-shrink:0"><div class="tag-brand">${escapeTagHtml(branding.storeName)}</div>${nameSpecHtml}</div><div class="tag-barcode-wrap">${svgMarkup}<div class="tag-uid-sku"><div class="tag-sku-line${isLongSku ? ' tag-sku-long' : ''}">${escapeTagHtml(displayCode)}</div></div></div><div class="tag-price">${escapeTagHtml(priceLabel)}</div></div>`;
        }

        const sampleBanner = isSample
          ? `<div class="tag-sample-banner">${escapeTagHtml(language === 'bn' ? 'SAMPLE TAG · নমুনা (বিক্রির জন্য নয়)' : 'SAMPLE TAG · NOT FOR SALE')}</div>`
          : '';
        const resolvedHangtagLogo = trimmedLogoDataUrl || branding.logoUrl.trim();
        const hangtagHeaderHtml = resolvedHangtagLogo
          ? `<div class="tag-logo-wrap"><img class="tag-logo-img" src="${escapeTagHtml(resolvedHangtagLogo)}" alt="${escapeTagHtml(branding.storeName)}" /></div>`
          : `<div class="tag-brand">${escapeTagHtml(branding.storeName)}</div>`;
        const hangtagUidHtml = !isSample && !isRollTag && card.pieceUid
          ? `<div class="tag-hangtag-uid">UID: ${escapeTagHtml(card.pieceUid)}</div>`
          : '';
        const nameSpecHtml = !isStacked
          ? `<div class="tag-name-spec"><span class="tag-name">${escapeTagHtml(item.product.name)}</span><span class="tag-spec-sep">·</span><span class="tag-meta">${escapeTagHtml(hangtagSpecText)}</span></div>`
          : `<div class="tag-name-spec-stacked"><h4 class="tag-name">${escapeTagHtml(item.product.name)}</h4><div class="tag-meta">${escapeTagHtml(hangtagSpecText)}</div></div>`;
        return `<div class="tag-card-print${isStacked ? ' tag-stacked' : ''}${isSample ? ' tag-card-sample' : ''}">${sampleBanner}${hangtagHeaderHtml}${nameSpecHtml}<div class="tag-price"><span class="tag-price-label">${escapeTagHtml(language === 'bn' ? 'মূল্য' : 'Price')}</span><div class="tag-price-amount">${escapeTagHtml(formatNumber(item.variant.price))}${escapeTagHtml(isGauge ? getPerUnitSuffix('GAUGE', language) : '')}</div></div><div class="tag-barcode-wrap">${svgMarkup}<div class="tag-uid-line">${escapeTagHtml(displayCode)}</div>${hangtagUidHtml}</div></div>`;
      })
      .join('');
  };

  const handleDownloadHtml = (isFallback = false) => {
    if (tagsToPrint.length === 0) return;
    const cardsHtml = buildAllSelectedCardsHtml();
    if (!cardsHtml) return;

    downloadTagSheetHtml({
      cardsHtml,
      tagCount: tagsToPrint.length,
      tagFormat,
      printerOutputMode,
      language,
      brandName: branding.storeName,
    });

    if (isFallback) {
      showNotice(
        language === 'bn'
          ? 'প্রিভিউ উইন্ডোতে সরাসরি প্রিন্ট ব্লক থাকায় প্রিন্টযোগ্য HTML ফাইল ডাউনলোড হয়েছে। ফাইলটি খুলে প্রিন্ট বা PDF সেভ করুন।'
          : 'Browser print is restricted in this preview, so a printable offline HTML tag sheet was downloaded. Open it to print or save as PDF.'
      );
    } else {
      showNotice(
        language === 'bn'
          ? `${formatNumber(tagsToPrint.length)}টি ট্যাগের অফলাইন HTML শিট ডাউনলোড হয়েছে।`
          : `Downloaded printable offline HTML sheet (${tagsToPrint.length} tags).`
      );
    }
  };

  const executeBrowserPrintNow = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    // Ensure thermal receipt print class is not active and mark body for clean tag-sheet or label-roll printing
    document.body.classList.remove('printing-thermal-receipt');
    document.body.classList.add('printing-tag-sheet');
    document.body.dataset.tagFormat = tagFormat;
    document.body.dataset.printerMode = printerOutputMode;

    let beforePrintFired = false;
    const cleanup = () => {
      document.body.classList.remove('printing-tag-sheet');
      delete document.body.dataset.tagFormat;
      delete document.body.dataset.printerMode;
      setIsPrintingAll(false);
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', cleanup);
    };
    const onBeforePrint = () => {
      beforePrintFired = true;
    };

    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', cleanup);

    const startTime = performance.now();
    try {
      window.print();
    } catch {
      cleanup();
      handleDownloadHtml(true);
      return;
    }
    const elapsedMs = performance.now() - startTime;

    // In sandboxed iframe previews where allow-modals is disabled, Chrome silently ignores window.print()
    // synchronously without firing beforeprint. Fall back seamlessly to downloading the printable HTML sheet.
    if (!beforePrintFired && elapsedMs < 120) {
      cleanup();
      handleDownloadHtml(true);
      return;
    }

    // Fallback cleanup in case a browser does not fire afterprint
    window.setTimeout(cleanup, 1500);
  };

  useEffect(() => {
    if (!isPrintingAll) return;
    const raf1 = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        executeBrowserPrintNow();
      });
    });
    return () => window.cancelAnimationFrame(raf1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPrintingAll]);

  const handlePrint = () => {
    if (tagsToPrint.length === 0 || typeof window === 'undefined' || typeof document === 'undefined') return;
    const renderedKeySet = new Set(displayedCards.map(c => c.key));
    const needsExpandForPrint = tagsToPrint.some(c => !renderedKeySet.has(c.key));
    if (needsExpandForPrint) {
      setIsPrintingAll(true);
      return;
    }
    executeBrowserPrintNow();
  };

  return (
    <div className="space-y-8 animate-fadeIn max-w-7xl mx-auto pb-12 print:max-w-none print:m-0 print:p-0 print:space-y-0">
      {/* Controls Header - Hidden during print */}
      <div className="no-print space-y-6">
        <AnimatedContent distance={20} duration={0.65} ease="power2.out" trigger="mount">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2 border-b border-[#E8E2D9]">
            <div>
              <span className="text-xs uppercase tracking-widest text-[#8C7A6B] font-medium">
                {t.tagsKicker}
              </span>
              <h1 className="font-serif-luxury text-3xl sm:text-4xl font-bold text-[#1F1914] mt-1">
                {t.tagsTitle}
              </h1>
              <p className="text-sm text-[#8C7A6B] mt-1">
                {language === 'bn'
                  ? 'স্টিকার ও হ্যাংট্যাগে বড় ও স্পষ্ট বারকোড — মোবাইল ক্যামেরা ও বারকোড স্ক্যানারে দ্রুত স্ক্যান করার জন্য অপ্টিমাইজড।'
                  : 'Enlarged high-contrast SKU barcodes optimized for instant scanning with phone cameras and handheld scanners.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => handleDownloadHtml(false)}
                disabled={tagsToPrint.length === 0}
                className="flex items-center justify-center gap-2 px-4 py-3 sm:py-2.5 text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#F5EFE6] border border-[#DDD3C4] active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none rounded-xs transition-all shadow-2xs min-h-[44px] sm:min-h-0 cursor-pointer"
                title={language === 'bn' ? 'অফলাইন প্রিন্টযোগ্য HTML শিট ডাউনলোড করুন' : 'Download offline printable HTML tag sheet'}
              >
                <Download className="w-4 h-4 text-[#6B5E52]" />
                <span>{language === 'bn' ? 'HTML ডাউনলোড' : 'Download HTML'}</span>
              </button>

              <button
                type="button"
                onClick={handlePrint}
                disabled={tagsToPrint.length === 0}
                className="flex items-center justify-center gap-2 px-5 py-3 sm:py-2.5 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none rounded-xs transition-all shadow-xs min-h-[44px] sm:min-h-0 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#E2D4C3]" />
                <span>{t.printSheetBtn(tagsToPrint.length)}</span>
              </button>
            </div>
          </div>

          {actionNotice && (
            <div
              role="status"
              className="mt-4 p-3 bg-[#ECFDF5] border border-[#A7F3D0] rounded-sm text-xs text-[#065F46] flex items-center gap-2 animate-fade-in"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#059669]" />
              <span>{actionNotice}</span>
            </div>
          )}

          {/* Focused Preselection Banner */}
          {preselectedVariantId && (() => {
            const preItem = eligibleItems.find(i => i.variant.id === preselectedVariantId);
            if (!preItem) return null;
            return (
              <div className="p-3 bg-[#F5EFE6] border border-[#DDD3C4] rounded-sm text-xs flex items-center justify-between animate-fade-in shadow-2xs mt-4">
                <div className="flex items-center gap-2 text-[#2C241E]">
                  <Tag className="w-4 h-4 text-[#8C7A6B]" />
                  <span>
                    {t.focusedTagPreview(
                      preItem.variant.sku,
                      preItem.product.name,
                      preItem.variant.color || (language === 'bn' ? 'সাধারণ' : 'Standard'),
                      preItem.variant.size
                    )}
                  </span>
                </div>
                {onClearPreselection && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearPreselection();
                      selectAll();
                    }}
                    className="text-[#8C7A6B] hover:text-[#1F1914] underline text-xs font-medium cursor-pointer"
                  >
                    {t.clearFocusShowAll}
                  </button>
                )}
              </div>
            );
          })()}
        </AnimatedContent>

        {/* Filter & Options Card */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 sm:p-5 shadow-xs space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 items-end text-xs">
            {/* Demographic Filter */}
            <div>
              <label className="block font-semibold uppercase text-[#6B5E52] mb-1">
                {t.filterCategoryLabel}
              </label>
              <select
                value={selectedParentCategory}
                onChange={e => {
                  setSelectedParentCategory(e.target.value as 'ALL' | ParentCategory);
                  setSelectedSubCategoryId('ALL');
                  setSelectedProductId('ALL');
                }}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] outline-none"
              >
                <option value="ALL">{t.catAll}</option>
                {PARENT_CATEGORY_ORDER.map(catKey => (
                  <option key={catKey} value={catKey}>
                    {getParentCategoryLabel(catKey, language)}
                  </option>
                ))}
              </select>
            </div>

            {/* Sub-Category Filter */}
            <div>
              <label className="block font-semibold uppercase text-[#6B5E52] mb-1">
                {t.subCategoryLabel}
              </label>
              <select
                value={selectedSubCategoryId}
                onChange={e => {
                  setSelectedSubCategoryId(e.target.value);
                  setSelectedProductId('ALL');
                }}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] outline-none"
              >
                <option value="ALL">{t.allSubCategories}</option>
                {availableSubCategories.map(c => (
                  <option key={c.id} value={c.id}>
                    {getSubCategoryLabel(c.name)}
                  </option>
                ))}
              </select>
            </div>

            {/* Product Design Filter */}
            <div>
              <label className="block font-semibold uppercase text-[#6B5E52] mb-1">
                {t.filterProductLabel}
              </label>
              <select
                value={selectedProductId}
                onChange={e => setSelectedProductId(e.target.value)}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] outline-none"
              >
                <option value="ALL">{t.allProductsOpt}</option>
                {products
                  .filter(p => {
                    if (selectedParentCategory !== 'ALL' && p.parent_category !== selectedParentCategory) return false;
                    if (selectedSubCategoryId !== 'ALL' && p.category_id !== selectedSubCategoryId) return false;
                    return true;
                  })
                  .map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>

            {/* Print Copies Mode */}
            <div>
              <label className="block font-semibold uppercase text-[#6B5E52] mb-1">
                {t.tagCopiesLabel}
              </label>
              <select
                aria-label={t.tagCopiesLabel}
                value={printMode}
                onChange={e => setPrintMode(e.target.value as 'SINGLE' | 'IN_STOCK_COPIES')}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] outline-none"
              >
                <option value="IN_STOCK_COPIES">{t.inStockCopiesOpt}</option>
                <option value="SINGLE">{t.singleCopyOpt}</option>
              </select>
            </div>

            {/* Tag Format */}
            <div>
              <label className="block font-semibold uppercase text-[#6B5E52] mb-1">
                {t.labelFormatLabel}
              </label>
              <select
                aria-label={t.labelFormatLabel}
                value={tagFormat}
                onChange={e => setTagFormat(e.target.value as 'HANGTAG' | 'COMPACT_STICKER')}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] outline-none"
              >
                <option value="HANGTAG">{t.hangtagOpt}</option>
                <option value="COMPACT_STICKER">{t.stickerOpt}</option>
              </select>
            </div>

            {/* Printer Hardware Output Mode */}
            <div>
              <label className="block font-semibold uppercase text-[#6B5E52] mb-1">
                {language === 'bn' ? 'প্রিন্টার ধরন' : 'Printer Type'}
              </label>
              <select
                aria-label={language === 'bn' ? 'প্রিন্টার ধরন' : 'Printer Type'}
                value={printerOutputMode}
                onChange={e => {
                  const next = e.target.value as TagPrinterOutputMode;
                  setPrinterOutputMode(next);
                  if (typeof localStorage !== 'undefined') {
                    localStorage.setItem('store_pos_tag_printer_mode_v1', next);
                  }
                }}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] outline-none"
              >
                <option value="SHEET_A4">
                  {language === 'bn' ? 'A4 / সাধারণ প্রিন্টার' : 'A4 / Standard Printer'}
                </option>
                <option value="LABEL_ROLL">
                  {language === 'bn' ? 'থার্মাল লেবেল রোল (১/পেজ)' : 'Thermal Label Roll (1/label)'}
                </option>
              </select>
            </div>
          </div>

          {/* Mode-Specific Convenience Strip */}
          {(() => {
            const hasFabricRollTags = eligibleCards.some(c => isGaugeParentCategory(c.item.parentCategory));
            const selectedCountText = hasFabricRollTags
              ? language === 'bn'
                ? `${formatNumber(tagsToPrint.length)}টি ট্যাগ নির্বাচিত`
                : `${formatNumber(tagsToPrint.length)} ${tagsToPrint.length === 1 ? 'tag' : 'tags'} selected`
              : language === 'bn'
                ? `${formatNumber(tagsToPrint.length)}টি পিস নির্বাচিত`
                : `${formatNumber(tagsToPrint.length)} ${tagsToPrint.length === 1 ? 'piece' : 'pieces'} selected`;
            const selectOneLabel = hasFabricRollTags
              ? language === 'bn'
                ? '১টি ট্যাগ নির্বাচন'
                : 'Select one tag'
              : language === 'bn'
                ? '১টি পিস নির্বাচন'
                : 'Select one piece';

            return printMode === 'IN_STOCK_COPIES' ? (
              <div className="pt-3 border-t border-[#E8E2D9] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 flex-wrap text-[#8C7A6B]">
                  <span>{t.variantsAvailable(eligibleItems.length)}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#1F1914]">{selectedCountText}</span>
                  <span>·</span>
                  <button type="button" onClick={selectAll} className="hover:text-[#1F1914] underline cursor-pointer">
                    {t.selectAll}
                  </button>
                  <span>·</span>
                  <button type="button" onClick={deselectAll} className="hover:text-[#1F1914] underline cursor-pointer">
                    {t.deselectAll}
                  </button>
                  <span>·</span>
                  <button type="button" onClick={selectOnePiece} className="hover:text-[#1F1914] underline cursor-pointer">
                    {selectOneLabel}
                  </button>
                </div>
              </div>
            ) : (
              <div className="pt-3 border-t border-[#E8E2D9] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-[#FFFBEB] border border-[#F59E0B] text-[#92400E] rounded-xs font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#B45309]" />
                  <span>
                    {language === 'bn'
                      ? 'নমুনা (SAMPLE) মোড চালু: প্রতিটি ট্যাগে ডামি কোড SAMPLE-000000 দেখাবে — এটি বিক্রির জন্য নয়।'
                      : 'Sample Preview Mode: Tags display dummy code SAMPLE-000000 and cannot be scanned for live checkout.'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 flex-wrap text-[#8C7A6B]">
                  <span>{t.variantsAvailable(eligibleItems.length)}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#1F1914]">{selectedCountText}</span>
                  <span>·</span>
                  <button type="button" onClick={selectAll} className="hover:text-[#1F1914] underline cursor-pointer">
                    {t.selectAll}
                  </button>
                  <span>·</span>
                  <button type="button" onClick={deselectAll} className="hover:text-[#1F1914] underline cursor-pointer">
                    {t.deselectAll}
                  </button>
                  <span>·</span>
                  <button type="button" onClick={selectOnePiece} className="hover:text-[#1F1914] underline cursor-pointer">
                    {selectOneLabel}
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
        </AnimatedContent>
      </div>

      {/* Printable Sheet Viewport */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div>
          {eligibleCards.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#8C7A6B] bg-white border border-[#E8E2D9] rounded-sm px-4">
              {t.noTagsSelectedPrompt}
            </div>
          ) : (
            <div
              ref={printableSheetRef}
              data-testid="barcode-tag-grid"
              className={`grid gap-3.5 print:gap-2.5 ${
                tagFormat === 'HANGTAG'
                  ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 print:grid-cols-3'
                  : 'grid-cols-[repeat(auto-fill,minmax(204px,1fr))] justify-items-center sm:justify-items-start print:grid-cols-4'
              }`}
            >
              {displayedCards.map(card => (
                <BarcodeTagItem
                  key={card.key}
                  card={card}
                  format={tagFormat}
                  isSelected={selectedCardKeys.has(card.key)}
                  onToggleSelect={toggleSelectCard}
                  logoSrc={trimmedLogoDataUrl || branding.logoUrl.trim() || null}
                  brandName={branding.storeName}
                  t={t}
                  language={language}
                  formatNumber={formatNumber}
                />
              ))}
            </div>
          )}

          {!isPrintingAll && eligibleCards.length > visibleCardCount && (
            <div className="no-print mt-5 flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm">
              <span className="text-xs text-[#6B5E52]">
                {language === 'bn'
                  ? `মোট ${formatNumber(eligibleCards.length)}টির মধ্যে ${formatNumber(visibleCardCount)}টি ট্যাগ দেখানো হচ্ছে (প্রিন্ট বা ডাউনলোডে নির্বাচিত সব ${formatNumber(tagsToPrint.length)}টি ট্যাগই থাকবে)`
                  : `Showing ${visibleCardCount} of ${eligibleCards.length} tags (Print & Download include all ${tagsToPrint.length} selected tags)`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setVisibleCardCount(prev => Math.min(eligibleCards.length, prev + 48))}
                  className="px-3.5 py-2 text-xs font-semibold text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'আরও ৪৮টি দেখুন' : 'Show 48 More'}
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCardCount(eligibleCards.length)}
                  className="px-3.5 py-2 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs transition-colors cursor-pointer"
                >
                  {language === 'bn'
                    ? `সব দেখুন (${formatNumber(eligibleCards.length)})`
                    : `Show All (${eligibleCards.length})`}
                </button>
              </div>
            </div>
          )}
        </div>
      </AnimatedContent>
    </div>
  );
};

interface BarcodeTagItemProps {
  card: PrintableTagCard;
  format: 'HANGTAG' | 'COMPACT_STICKER';
  isSelected: boolean;
  onToggleSelect: (cardKey: string) => void;
  logoSrc: string | null;
  brandName: string;
  t: any;
  language: 'en' | 'bn';
  formatNumber: (val: number | string) => string;
}

const BarcodeTagItem: React.FC<BarcodeTagItemProps> = React.memo(({
  card,
  format,
  isSelected,
  onToggleSelect,
  logoSrc,
  brandName,
  t,
  language,
  formatNumber,
}) => {
  const { item, barcodeValue, displayCode, pieceUid, isSample } = card;
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoSrc]);
  const barcodeHostRef = useRef<HTMLDivElement | null>(null);
  const isGauge = isGaugeParentCategory(item.parentCategory);
  const isRollTag = !isSample && isGauge;
  const specPrefix = isGauge ? (language === 'bn' ? 'রোল' : 'Roll') : t.thSize;
  const specLabel = formatVariantSpec(item.variant.size, item.variant.color);
  const hangtagSpecText = item.variant.color.trim()
    ? `${specPrefix}: ${item.variant.size} · ${item.variant.color}`
    : `${specPrefix}: ${item.variant.size}`;

  const isStacked = shouldStackTagNameAndSpec(
    item.product.name,
    format === 'COMPACT_STICKER' ? specLabel : hangtagSpecText,
    format
  );

  useLayoutEffect(() => {
    const host = barcodeHostRef.current;
    if (!host || !barcodeValue) return;
    const svgMarkup = getCachedCode128SvgMarkup({
      code: barcodeValue,
      format,
      isStacked,
      isSample,
      isRollTag,
    });
    if (svgMarkup) {
      host.innerHTML = svgMarkup;
    }
  }, [barcodeValue, format, isSample, isStacked, isRollTag]);

  if (format === 'COMPACT_STICKER') {
    const cleanSku = (item.variant.sku || '').trim();
    const isLongSku = cleanSku.length > 21;
    return (
      <div
        data-testid={isSample ? 'sample-tag-card' : 'piece-tag-card'}
        data-layout-mode={isStacked ? 'stacked' : 'single-row'}
        className={`relative w-full max-w-[216px] h-[144px] px-2 py-1.5 rounded-xs flex flex-col justify-between gap-0.5 tag-card-print border-0 shadow-none overflow-hidden transition-opacity ${
          isStacked ? 'tag-stacked' : ''
        } ${isRollTag ? 'tag-roll-tag' : ''} ${isSample ? 'bg-[#FFFBEB] tag-card-sample' : 'bg-white'} ${
          !isSelected ? 'no-print opacity-45 outline-1 outline-dashed outline-[#C5B8A5]' : ''
        }`}
      >
        <div className="no-print absolute top-1.5 right-1.5 flex items-center z-10">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(card.key)}
            aria-label={`Select ${pieceUid || barcodeValue} (${item.variant.sku})`}
            className="rounded-xs text-[#2C241E] cursor-pointer"
          />
        </div>

        {!isSample && !isRollTag && pieceUid && (
          <span
            data-testid="sticker-vertical-uid"
            className="tag-vertical-uid pointer-events-none select-none absolute right-[2px] top-[57%] -translate-y-1/2 rotate-180 [writing-mode:vertical-rl] font-mono font-extrabold text-[10.5px] leading-none tracking-[0.04em] text-[#1F1914] print:text-black whitespace-nowrap z-[2]"
          >
            {pieceUid}
          </span>
        )}

        {isSample && (
          <div className="tag-sample-banner bg-[#92400E] text-white text-[8px] font-extrabold uppercase tracking-widest py-0.5 px-5 print:px-1 rounded-2xs text-center leading-none shrink-0 truncate">
            {language === 'bn' ? 'SAMPLE · নমুনা (বিক্রির নয়)' : 'SAMPLE · NOT FOR SALE'}
          </div>
        )}

        <div className={`w-full text-center flex flex-col items-center min-w-0 shrink-0 ${isSample || isStacked ? 'gap-0.5' : 'gap-0.5'}`}>
          <div
            className={`tag-brand font-serif-luxury font-extrabold text-[#000000] uppercase truncate w-full max-w-full box-border px-5 print:px-1 leading-tight ${
              language === 'bn' ? 'text-[10.5px] !tracking-normal' : 'text-[9.5px] !tracking-[0.02em]'
            }`}
          >
            {brandName}
          </div>

          {!isStacked ? (
            <div className="tag-name-spec w-full max-w-full box-border flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden px-1 leading-tight">
              <span className="tag-name text-[12px] font-bold text-[#000000] leading-tight truncate min-w-0">
                {item.product.name}
              </span>
              {specLabel && (
                <>
                  <span className="tag-spec-sep text-[11px] font-bold text-[#6B5E52] print:text-black leading-tight shrink-0">
                    ·
                  </span>
                  <span className="tag-meta text-[11px] font-bold text-[#1F1914] print:text-black font-mono leading-tight truncate shrink-0 max-w-[65%]">
                    {specLabel}
                  </span>
                </>
              )}
            </div>
          ) : (
            <div className="tag-name-spec-stacked w-full max-w-full box-border flex flex-col items-center px-1 leading-tight">
              <div className="tag-name text-[11px] font-bold text-[#000000] truncate max-w-full leading-tight">
                {item.product.name}
              </div>
              {specLabel && (
                <div className="tag-meta text-[10px] font-bold text-[#1F1914] print:text-black font-mono truncate max-w-full leading-tight">
                  {specLabel}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="tag-barcode-wrap w-full flex flex-col items-center justify-center min-w-0 overflow-hidden shrink-0 gap-0.5">
          <div ref={barcodeHostRef} className="w-full flex items-center justify-center overflow-hidden shrink-0" />
          <div className="tag-uid-sku w-full flex flex-col items-center justify-center max-w-full min-w-0 shrink-0">
            <div
              className={`tag-sku-line font-mono font-extrabold leading-none text-center max-w-full truncate ${
                isLongSku ? 'tag-sku-long tracking-normal' : 'tracking-[0.02em]'
              } ${
                isSample
                  ? 'text-[11px] text-[#78350F]'
                  : isStacked
                    ? (isLongSku ? 'text-[10px]' : 'text-[11.5px]') + ' text-[#000000]'
                    : (isLongSku ? 'text-[10.5px]' : 'text-[12px]') + ' text-[#000000]'
              }`}
            >
              {displayCode}
            </div>
          </div>
        </div>

        <div className={`tag-price text-center font-extrabold leading-tight text-[#000000] shrink-0 ${isGauge ? 'text-[15.5px]' : isStacked && isSample ? 'text-[16px]' : 'text-[17.5px]'}`}>
          <span className={language === 'bn' ? 'font-bangla-num' : 'font-mono'}>
            {language === 'bn' ? 'মূল্য:' : 'Price:'} {formatNumber(item.variant.price)}{isGauge ? getPerUnitSuffix('GAUGE', language) : ''}
          </span>
        </div>
      </div>
    );
  }

  // Luxury Hangtag Design (logo header, product/spec, price, single Piece UID barcode)
  return (
    <div
      data-testid={isSample ? 'sample-tag-card' : 'piece-tag-card'}
      data-layout-mode={isStacked ? 'stacked' : 'single-row'}
      className={`relative p-3 rounded-xs flex flex-col justify-between gap-1.5 tag-card-print border-0 shadow-none min-h-[248px] overflow-hidden transition-opacity ${
        isStacked ? 'tag-stacked' : ''
      } ${isSample ? 'bg-[#FFFBEB] tag-card-sample' : 'bg-[#FFFFFF]'} ${
        !isSelected ? 'no-print opacity-45 outline-1 outline-dashed outline-[#C5B8A5]' : ''
      }`}
    >
      {/* Checkbox for selective printing (hidden in print) */}
      <div className="no-print absolute top-2 right-2 flex items-center z-10">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleSelect(card.key)}
          aria-label={`Select ${barcodeValue} (${item.variant.sku})`}
          className="rounded-xs text-[#2C241E] focus:ring-0 cursor-pointer"
        />
      </div>

      {/* Boutique Hole Punch Guide */}
      <div className="flex justify-center">
        <div className="w-2.5 h-2.5 rounded-full bg-[#EFE9DF] print:bg-black/20" />
      </div>

      {isSample && (
        <div className="tag-sample-banner bg-[#92400E] text-white text-[9.5px] font-extrabold uppercase tracking-widest py-1 px-5 print:px-2 rounded-2xs text-center truncate">
          {language === 'bn' ? 'SAMPLE TAG · নমুনা (বিক্রির জন্য নয়)' : 'SAMPLE TAG · NOT FOR SALE'}
        </div>
      )}

      {/* Brand Logo Header */}
      <div className="tag-logo-wrap text-center pb-1.5 mb-0.5">
        {logoSrc && !logoFailed ? (
          <div className="w-36 h-11 mx-auto flex items-center justify-center overflow-hidden">
            <img
              src={logoSrc}
              alt={brandName}
              onError={() => setLogoFailed(true)}
              className="tag-logo-img max-w-full max-h-full w-auto h-auto object-contain"
            />
          </div>
        ) : (
          <div className="tag-brand font-serif-luxury font-extrabold text-sm uppercase tracking-wider text-[#000000]">
            {brandName}
          </div>
        )}
      </div>

      {/* Product Design & Size/Color Spec (1 row if fits, 2 rows if long) */}
      {!isStacked ? (
        <div className="tag-name-spec flex items-center justify-center gap-1.5 whitespace-nowrap overflow-hidden px-1.5">
          <span className="tag-name font-serif-luxury font-bold text-[15.5px] text-[#000000] leading-snug truncate min-w-0">
            {item.product.name}
          </span>
          <span className="tag-spec-sep font-bold text-[#6B5E52] print:text-black shrink-0">·</span>
          <span className="tag-meta font-mono font-bold text-[12.5px] text-[#1F1914] print:text-black leading-snug truncate shrink-0 max-w-[55%]">
            {hangtagSpecText}
          </span>
        </div>
      ) : (
        <div className="tag-name-spec-stacked text-center space-y-1 px-1">
          <h4 className="tag-name font-serif-luxury font-bold text-[15px] text-[#000000] line-clamp-2 leading-snug">
            {item.product.name}
          </h4>

          <div className="tag-meta inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-[#FAF8F5] print:bg-transparent rounded-xs text-[12px] font-bold text-[#000000] max-w-full truncate">
            <span className="font-bold font-mono">{specPrefix}: {item.variant.size}</span>
            {item.variant.color.trim() && (
              <>
                <span>·</span>
                <span className="truncate">{item.variant.color}</span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Retail Price (without BDT symbol) */}
      <div className="tag-price text-center py-1 px-2 bg-[#FAF8F5] print:bg-transparent rounded-xs flex flex-col items-center justify-center gap-0.5">
        <span className="tag-price-label text-[11px] font-bold uppercase tracking-wider text-[#1F1914] print:text-black block leading-tight">
          {language === 'bn' ? 'মূল্য' : 'Price'}
        </span>
        <div className={`tag-price-amount font-extrabold leading-tight text-[#000000] ${isGauge ? 'text-[20px]' : 'text-[24px]'} ${language === 'bn' ? 'font-bangla-num' : 'font-mono'}`}>
          {formatNumber(item.variant.price)}{isGauge ? getPerUnitSuffix('GAUGE', language) : ''}
        </div>
      </div>

      {/* Enlarged High-Scannability Code-128C Barcode + SKU & Piece UID */}
      <div className="tag-barcode-wrap pt-0.5 flex flex-col items-center justify-center overflow-hidden gap-1">
        <div ref={barcodeHostRef} className="w-full flex items-center justify-center overflow-hidden" />
        <div
          className={`tag-uid-line font-mono font-extrabold leading-tight text-center max-w-full truncate ${
            isSample
              ? 'text-[12.5px] tracking-[0.03em] text-[#78350F]'
              : 'text-[13.5px] tracking-[0.04em] text-[#000000]'
          }`}
        >
          {displayCode}
        </div>
        {!isSample && !isRollTag && pieceUid && (
          <div className="tag-hangtag-uid font-mono font-bold text-[10px] tracking-[0.05em] text-[#43372E] print:text-black leading-none">
            UID: {pieceUid}
          </div>
        )}
      </div>
    </div>
  );
});
