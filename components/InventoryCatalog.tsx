import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { toBanglaDigits } from '../i18n/translations';
import { formatBDT, formatDateTime } from '../utils/formatters';
import { resolveWholesalePrice } from '../utils/matrix';
import { formatVariantSpec } from '../utils/sku';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { banglaToEnglishDigits } from '../utils/banglaInput';
import AnimatedContent from './AnimatedContent';
import { Variant, Product, Category, ParentCategory, SaleConfirmationItem, RestockConfirmationItem, PaymentMethod, StockUnit } from '../types/inventory';
import {
  PARENT_CATEGORY_ORDER,
  getParentCategoryLabel as resolveParentCategoryLabel,
  getSubCategoryLabel as resolveSubCategoryLabel,
} from '../utils/categories';
import {
  formatDualUnitTotals,
  formatStockQuantity,
  formatUnitQuantity,
  getPerUnitSuffix,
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
import { ActiveTab } from './Sidebar';
import { useAuth } from '../context/AuthContext';
import { 
  Search, 
  Filter, 
  Plus, 
  Minus, 
  AlertTriangle, 
  Trash2, 
  Edit3, 
  Check, 
  X,
  PackageCheck,
  PackageX,
  Tag,
  Copy,
  ChevronRight,
  Layers,
  Sparkles,
  Info,
  RotateCcw,
  ArrowLeftRight,
  Download,
  ShoppingBag
} from 'lucide-react';
import { playScanSuccessSound, playAlertSound } from '../utils/sound';
import {
  downloadHtmlReport,
  formatReportCurrency,
  formatReportNumber,
  formatReportStockQty,
} from '../utils/exportHtmlReport';

interface InventoryCatalogProps {
  setActiveTab: (tab: ActiveTab) => void;
  preselectedVariantId?: string | null;
  autoOpenRestock?: boolean;
  onPrintTag?: (variantId: string) => void;
  initialCategory?: 'ALL' | ParentCategory;
  initialSubCategoryId?: string;
  onClearInitialFilters?: () => void;
}

export const InventoryCatalog: React.FC<InventoryCatalogProps> = ({ 
  setActiveTab, 
  preselectedVariantId,
  autoOpenRestock = false,
  onPrintTag,
  initialCategory,
  initialSubCategoryId,
  onClearInitialFilters,
}) => {
  const { products, variants, categories, updateVariantStock, completePosSale, processProductReturn, processProductExchange, updateVariant, updateProduct, deleteVariant, defectedItems, deleteDefectedItem, posCart, addToPosCart, saveRetainedReceipt, pagination, serverStats, loadMoreVariants, loadMoreDefectedItems, searchCatalogFirestore } = useInventory();
  const { language, t, formatNumber } = useLanguage();
  const { branding } = useBranding();
  const { isOwnerAdmin, isStaff, staffMemberName } = useAuth();

  const cartQtyByVariant = useMemo(() => {
    const map = new Map<string, number>();
    posCart.forEach(line => map.set(line.variantId, line.quantity));
    return map;
  }, [posCart]);
  const [confirmDeleteDefectId, setConfirmDeleteDefectId] = useState<string | null>(null);
  const [descriptionModalData, setDescriptionModalData] = useState<{
    product: Product;
    variant: Variant;
    categoryName: string;
    parentCategory: ParentCategory;
    draftDescription: string;
  } | null>(null);

  // Search & Filter State (450ms debounced indexed Firestore search)
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, SEARCH_DEBOUNCE_MS);
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [selectedParentCategory, setSelectedParentCategory] = useState<'ALL' | ParentCategory>(initialCategory || 'ALL');
  const [selectedSubCategoryId, setSelectedSubCategoryId] = useState<string>(initialSubCategoryId || 'ALL');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'OUT' | 'HEALTHY'>('ALL');
  const [copiedSku, setCopiedSku] = useState<string | null>(null);

  useEffect(() => {
    const term = debouncedSearchQuery.trim();
    if (!term) {
      setIsSearchingCatalog(false);
      return;
    }
    let cancelled = false;
    setIsSearchingCatalog(true);
    searchCatalogFirestore(term)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSearchingCatalog(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSearchQuery, searchCatalogFirestore]);

  // Focused Item Tracking (Smooth Redirection & Slide-down Highlight)
  const [focusedVariantId, setFocusedVariantId] = useState<string | null>(preselectedVariantId || null);

  // Confirmation Popups for Sale & Restock Actions
  const [isSaleModalOpen, setIsSaleModalOpen] = useState(false);
  const [pendingSaleItem, setPendingSaleItem] = useState<SaleConfirmationItem | null>(null);

  const [isRestockModalOpen, setIsRestockModalOpen] = useState(false);
  const [pendingRestockItem, setPendingRestockItem] = useState<RestockConfirmationItem | null>(null);
  const [initialRestockQty, setInitialRestockQty] = useState<number>(5);

  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [pendingReturnItem, setPendingReturnItem] = useState<SaleConfirmationItem | null>(null);

  const [isExchangeModalOpen, setIsExchangeModalOpen] = useState(false);
  const [pendingExchangeItem, setPendingExchangeItem] = useState<SaleConfirmationItem | null>(null);

  // Bespoke In-App Delete Confirmation Modal (Replaces blocked window.confirm)
  const [variantToDelete, setVariantToDelete] = useState<{
    variant: Variant;
    product: Product;
  } | null>(null);

  // Floating Action Feedback Toast Alert
  const [actionAlertToast, setActionAlertToast] = useState<{
    message: string;
    type?: 'success' | 'delete' | 'info';
  } | null>(null);

  const showActionToast = (message: string, type: 'success' | 'delete' | 'info' = 'success') => {
    setActionAlertToast({ message, type });
  };

  // Auto-dismiss action feedback toast
  useEffect(() => {
    if (actionAlertToast) {
      const timer = setTimeout(() => {
        setActionAlertToast(null);
      }, 3500);
      return () => clearTimeout(timer);
    }
  }, [actionAlertToast]);

  // Inline editing state (Owner Admin only)
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [editProductName, setEditProductName] = useState<string>('');
  const [editPrice, setEditPrice] = useState<number>(0);
  const [editWholesalePrice, setEditWholesalePrice] = useState<number>(0);
  const [editMinAlert, setEditMinAlert] = useState<number>(3);
  const [editStockQty, setEditStockQty] = useState<number>(0);
  const [pendingEditConfirm, setPendingEditConfirm] = useState<{
    variant: Variant;
    product: Product;
    unit: StockUnit;
    prevProductName: string;
    nextProductName: string;
    siblingVariantCount: number;
    hasDuplicateProductName: boolean;
    prevPrice: number;
    nextPrice: number;
    prevWholesalePrice: number;
    nextWholesalePrice: number;
    prevMinAlert: number;
    nextMinAlert: number;
    prevStockQty: number;
    nextStockQty: number;
  } | null>(null);

  useEffect(() => {
    if (!pendingEditConfirm) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingEditConfirm(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingEditConfirm]);

  // Redirection handler: slide down smoothly and highlight the relevant row
  useEffect(() => {
    if (preselectedVariantId) {
      setFocusedVariantId(preselectedVariantId);
      const v = variants.find(item => item.id === preselectedVariantId);
      if (v) {
        const prod = products.find(p => p.id === v.product_id);
        const cat = categories.find(c => c.id === prod?.category_id);
        const parentCat = (prod?.parent_category || (cat?.parent_category || 'MALE')) as ParentCategory;
        // Ensure filters do not hide the focused item
        if (prod) {
          if (selectedParentCategory !== 'ALL' && prod.parent_category !== selectedParentCategory) {
            setSelectedParentCategory('ALL');
          }
          if (selectedSubCategoryId !== 'ALL' && prod.category_id !== selectedSubCategoryId) {
            setSelectedSubCategoryId('ALL');
          }
          if (autoOpenRestock) {
            // Open Restock confirmation popup with sensible default for instant replenishment
            handleOpenRestockModal(
              v,
              prod,
              cat ? cat.name : 'General',
              parentCat,
              isGaugeParentCategory(parentCat) ? 10 : 5
            );
          }
        }
        if (stockFilter !== 'ALL') {
          setStockFilter('ALL');
        }
      }

      // Wait for table DOM render, then slide down smoothly to the row
      let attempts = 0;
      let scrollTimer: NodeJS.Timeout;

      const attemptScroll = () => {
        const rowEl = document.getElementById(`variant-row-${preselectedVariantId}`);
        if (rowEl) {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (attempts < 4) {
          attempts++;
          scrollTimer = setTimeout(attemptScroll, 120);
        }
      };

      scrollTimer = setTimeout(attemptScroll, 160);
      return () => clearTimeout(scrollTimer);
    }
  }, [preselectedVariantId, autoOpenRestock, variants, products]);

  // Sync category & subcategory filters when navigated from external cards
  useEffect(() => {
    if (initialCategory) {
      setSelectedParentCategory(initialCategory);
    }
    if (initialSubCategoryId) {
      setSelectedSubCategoryId(initialSubCategoryId);
    }
  }, [initialCategory, initialSubCategoryId]);

  // Available sub-categories based on selected demographic
  const availableSubCategories = useMemo(() => {
    if (selectedParentCategory === 'ALL') {
      return categories;
    }
    return categories.filter(c => c.parent_category === selectedParentCategory);
  }, [categories, selectedParentCategory]);

  // Handle parent category selection and reset sub-category if not in list
  const handleSelectParentCategory = (cat: 'ALL' | ParentCategory) => {
    setSelectedParentCategory(cat);
    setSelectedSubCategoryId('ALL');
    if (onClearInitialFilters) onClearInitialFilters();
  };

  // Demographic labels localized
  const getParentCategoryLabel = (cat: 'ALL' | ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  // Sub-category translation helper
  const getSubCategoryLabel = (name: string) =>
    resolveSubCategoryLabel(name, language);

  // Check if any filter is currently applied
  const hasActiveFilters = searchQuery.trim() !== '' || 
    selectedParentCategory !== 'ALL' || 
    selectedSubCategoryId !== 'ALL' || 
    stockFilter !== 'ALL' || 
    focusedVariantId !== null;

  const handleResetAllFilters = () => {
    setSearchQuery('');
    setSelectedParentCategory('ALL');
    setSelectedSubCategoryId('ALL');
    setStockFilter('ALL');
    setFocusedVariantId(null);
    if (onClearInitialFilters) onClearInitialFilters();
  };

  const handleExportCatalogReport = () => {
    const isBn = language === 'bn';
    const headers = isBn
      ? [
          'ডিজাইন কোড',
          'পোশাকের নাম',
          'বিভাগ',
          'সাব-ক্যাটাগরি',
          'SKU কোড',
          'সাইজ',
          'রঙ',
          'মজুত',
          'পাইকারি দর',
          'খুচরা দর',
          'মোট পাইকারি',
          'মোট খুচরা',
          'বিবরণ',
        ]
      : [
          'Design Code',
          'Product Name',
          'Demographic',
          'Sub-Category',
          'SKU',
          'Size',
          'Color',
          'Stock Qty',
          'Wholesale',
          'Retail',
          'Total Wholesale',
          'Total Retail',
          'Description',
        ];

    let totalPieceQty = 0;
    let totalGaugeQty = 0;
    let totalWholesale = 0;
    let totalRetail = 0;

    const rows: (string | number)[][] = filteredRows.map(row => {
      const isGauge = isGaugeParentCategory(row.parentCategory);
      const wholesale = resolveWholesalePrice(row.variant, row.product);
      const qty = Math.max(0, roundStockQuantity(row.variant.stock_quantity, isGauge));
      const lineWholesale = Math.round(qty * wholesale);
      const lineRetail = Math.round(qty * row.variant.price);
      if (isGauge) {
        totalGaugeQty = roundStockQuantity(totalGaugeQty + qty, true);
      } else {
        totalPieceQty += qty;
      }
      totalWholesale += lineWholesale;
      totalRetail += lineRetail;

      return [
        row.product.design_code || '—',
        row.product.name,
        getParentCategoryLabel(row.parentCategory),
        getSubCategoryLabel(row.categoryName),
        row.variant.sku,
        row.variant.size,
        row.variant.color,
        formatReportStockQty(qty, isGauge, language, true),
        formatReportCurrency(wholesale, language),
        formatReportCurrency(row.variant.price, language),
        formatReportCurrency(lineWholesale, language),
        formatReportCurrency(lineRetail, language),
        row.product.description || '—',
      ];
    });

    const totalUnitsLabel = formatDualUnitTotals(totalPieceQty, totalGaugeQty, language);
    const summaryIdx = rows.length;
    rows.push([
      isBn ? 'সর্বমোট' : 'Total',
      isBn ? `${formatReportNumber(filteredRows.length, language)} টি ভ্যারিয়েন্ট` : `${filteredRows.length} variants`,
      '',
      '',
      '',
      '',
      '',
      totalUnitsLabel,
      '',
      '',
      formatReportCurrency(totalWholesale, language),
      formatReportCurrency(totalRetail, language),
      '',
    ]);

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-stock-catalog`,
      title: isBn ? 'স্টক ক্যাটালগ রিপোর্ট' : 'Boutique Stock Catalog Report',
      subtitle: isBn
        ? 'বর্তমান ফিল্টার অনুযায়ী মজুত পোশাকের ভ্যারিয়েন্ট, সাইজ, রঙ ও মূল্যায়ন তালিকা।'
        : 'Filtered physical stock catalog with garment specifications and wholesale/retail valuations.',
      language,
      periodLabel: hasActiveFilters
        ? isBn ? 'ফিল্টারকৃত তালিকা' : 'Filtered View'
        : isBn ? 'সম্পূর্ণ ক্যাটালগ' : 'Complete Catalog',
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'মোট ভ্যারিয়েন্ট' : 'Variants Listed',
          value: formatReportNumber(filteredRows.length, language),
          tone: 'neutral',
        },
        {
          label: isBn ? 'মোট মজুত স্টক' : 'Physical Stock',
          value: totalUnitsLabel,
          tone: 'neutral',
        },
        {
          label: isBn ? 'খুচরা মূল্যায়ন' : 'Retail Valuation',
          value: formatReportCurrency(totalRetail, language),
          tone: 'dark',
        },
        {
          label: isBn ? 'পাইকারি মূল্যায়ন' : 'Wholesale Valuation',
          value: formatReportCurrency(totalWholesale, language),
          tone: 'positive',
        },
      ],
      headers,
      rows,
      monoColumns: [0, 4],
      numericColumns: [7, 8, 9, 10, 11],
      summaryRowIndices: [summaryIdx],
    });
    showActionToast(
      isBn
        ? `স্টক ক্যাটালগ (${toBanglaDigits(filteredRows.length)} টি ভ্যারিয়েন্ট) HTML রিপোর্ট ডাউনলোড হয়েছে।`
        : `Exported ${filteredRows.length} catalog variants to offline HTML report.`,
      'success'
    );
  };

  // Filtered variants with 5-tier lineage
  const filteredRows = useMemo(() => {
    return variants
      .map(v => {
        const product = products.find(p => p.id === v.product_id);
        const category = categories.find(c => c.id === product?.category_id);
        const fallbackProd: Product = {
          id: 'unknown',
          name: 'Unknown Design',
          design_code: 'DSN',
          parent_category: 'MALE',
          category_id: '',
          base_price: 0,
          description: '',
          created_at: ''
        };
        return {
          variant: v,
          product: product || fallbackProd,
          categoryName: category ? category.name : 'General',
          parentCategory: (product?.parent_category || (category?.parent_category || 'MALE')) as ParentCategory,
        };
      })
      .filter(({ variant, product, categoryName, parentCategory }) => {
        // Focused variant from redirection is always preserved and shown
        if (focusedVariantId && variant.id === focusedVariantId) {
          return true;
        }

        // Search query (Item Code, Design Name, Color, Size, Sub-category)
        if (searchQuery.trim()) {
          const q = banglaToEnglishDigits(searchQuery).toLowerCase().trim();
          const matchSku = variant.sku.toLowerCase().includes(q);
          const matchName = banglaToEnglishDigits(product.name).toLowerCase().includes(q);
          const matchColor = banglaToEnglishDigits(variant.color).toLowerCase().includes(q);
          const matchSize = banglaToEnglishDigits(variant.size).toLowerCase().includes(q);
          const matchCat = banglaToEnglishDigits(categoryName).toLowerCase().includes(q);
          if (!matchSku && !matchName && !matchColor && !matchSize && !matchCat) {
            return false;
          }
        }

        // Level 1: Category (Demographic) filter
        if (selectedParentCategory !== 'ALL' && parentCategory !== selectedParentCategory) {
          return false;
        }

        // Level 2: Sub-Category filter
        if (selectedSubCategoryId !== 'ALL' && product.category_id !== selectedSubCategoryId) {
          return false;
        }

        // Stock status
        if (stockFilter === 'LOW') {
          return variant.stock_quantity > 0 && variant.stock_quantity <= variant.min_stock_alert;
        }
        if (stockFilter === 'OUT') {
          return variant.stock_quantity === 0;
        }
        if (stockFilter === 'HEALTHY') {
          return variant.stock_quantity > variant.min_stock_alert;
        }

        return true;
      });
  }, [variants, products, categories, searchQuery, selectedParentCategory, selectedSubCategoryId, stockFilter, focusedVariantId]);

  // Counts per parent category for tabs (keeping PIECE and GAUGE separate)
  const parentCategoryCounts = useMemo(() => {
    const counts: Record<
      'ALL' | ParentCategory,
      { styles: number; units: number; pieceUnits: number; gaugeUnits: number }
    > = {
      ALL: { styles: products.length, units: 0, pieceUnits: 0, gaugeUnits: 0 },
      MALE: { styles: 0, units: 0, pieceUnits: 0, gaugeUnits: 0 },
      FEMALE: { styles: 0, units: 0, pieceUnits: 0, gaugeUnits: 0 },
      BOYS: { styles: 0, units: 0, pieceUnits: 0, gaugeUnits: 0 },
      GIRLS: { styles: 0, units: 0, pieceUnits: 0, gaugeUnits: 0 },
      KIDS: { styles: 0, units: 0, pieceUnits: 0, gaugeUnits: 0 },
      FABRIC: { styles: 0, units: 0, pieceUnits: 0, gaugeUnits: 0 },
    };

    products.forEach(p => {
      const parent = p.parent_category || 'MALE';
      if (counts[parent]) counts[parent].styles++;
    });

    variants.forEach(v => {
      const p = products.find(prod => prod.id === v.product_id);
      const parent = (p?.parent_category || 'MALE') as ParentCategory;
      const isGauge = isGaugeParentCategory(parent);
      const qty = Math.max(0, roundStockQuantity(v.stock_quantity, isGauge));
      if (isGauge) {
        counts.ALL.gaugeUnits = roundStockQuantity(counts.ALL.gaugeUnits + qty, true);
      } else {
        counts.ALL.pieceUnits += qty;
      }
      if (counts[parent]) {
        counts[parent].units = roundStockQuantity(counts[parent].units + qty, isGauge);
        if (isGauge) counts[parent].gaugeUnits = counts[parent].units;
        else counts[parent].pieceUnits = counts[parent].units;
      }
    });

    return counts;
  }, [products, variants]);

  // Add variant directly to shared Multi-Item Active Bill
  const handleAddVariantToBill = (
    variant: Variant,
    product: Product,
    categoryName: string,
    parentCategory: ParentCategory
  ) => {
    if (variant.stock_quantity <= 0) return;
    const isGauge = isGaugeParentCategory(parentCategory);
    const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const initialQty = isGauge && variant.stock_quantity < 1 ? variant.stock_quantity : 1;
    const res = addToPosCart({
      variantId: variant.id,
      sku: variant.sku,
      productName: product.name,
      categoryName,
      parentCategory,
      unit,
      size: variant.size,
      color: variant.color,
      unitPrice: variant.price,
      currentStock: variant.stock_quantity,
    }, initialQty);
    if (res.status === 'ADDED' || res.status === 'INCREMENTED') {
      playScanSuccessSound();
      const billQtyText = formatUnitQuantity(res.item?.quantity ?? initialQty, unit, language);
      showActionToast(
        language === 'bn'
          ? `চলতি বিলে যোগ হয়েছে: ${product.name} (${formatVariantSpec(variant.size, variant.color, '/')}) — বিলে ${billQtyText}।`
          : `Added to active bill: ${product.name} (${formatVariantSpec(variant.size, variant.color, '/')}) — ${billQtyText} in bill.`,
        'success'
      );
    } else {
      playAlertSound();
      const stockText = formatUnitQuantity(variant.stock_quantity, unit, language);
      showActionToast(
        language === 'bn'
          ? `${variant.sku}-এর সর্বোচ্চ মজুত (${stockText}) ইতিমধ্যেই বিলে আছে।`
          : `All available stock (${stockText}) for ${variant.sku} is already in the active bill.`,
        'delete'
      );
    }
  };

  // Open Sale Confirmation Modal (prepares future billing receipt)
  const handleOpenSaleModal = (
    variant: Variant,
    product: Product,
    categoryName: string,
    parentCategory: ParentCategory
  ) => {
    if (variant.stock_quantity <= 0) return;
    const unit: StockUnit = isGaugeParentCategory(parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingSaleItem({
      variantId: variant.id,
      sku: variant.sku,
      productName: product.name,
      categoryName,
      parentCategory,
      unit,
      size: variant.size,
      color: variant.color,
      unitPrice: variant.price,
      currentStock: variant.stock_quantity,
    });
    setIsSaleModalOpen(true);
  };

  // Open Restock Confirmation Modal (prepares stockroom intake lot records)
  const handleOpenRestockModal = (
    variant: Variant,
    product: Product,
    categoryName: string,
    parentCategory: ParentCategory,
    defaultAmount?: number
  ) => {
    const unit: StockUnit = isGaugeParentCategory(parentCategory) ? 'GAUGE' : 'PIECE';
    const resolvedDefault = typeof defaultAmount === 'number' ? defaultAmount : unit === 'GAUGE' ? 10 : 5;
    setPendingRestockItem({
      variantId: variant.id,
      sku: variant.sku,
      productName: product.name,
      categoryName,
      parentCategory,
      unit,
      size: variant.size,
      color: variant.color,
      currentStock: variant.stock_quantity,
      unitPrice: variant.price,
      wholesalePrice: isOwnerAdmin ? resolveWholesalePrice(variant, product) : undefined,
    });
    setInitialRestockQty(resolvedDefault);
    setIsRestockModalOpen(true);
  };

  // Open Product Return Modal directly from Catalog
  const handleOpenReturnModal = (
    variant: Variant,
    product: Product,
    categoryName: string,
    parentCategory: ParentCategory
  ) => {
    const unit: StockUnit = isGaugeParentCategory(parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingReturnItem({
      variantId: variant.id,
      sku: variant.sku,
      productName: product.name,
      categoryName,
      parentCategory,
      unit,
      size: variant.size,
      color: variant.color,
      unitPrice: variant.price,
      currentStock: variant.stock_quantity,
    });
    setIsReturnModalOpen(true);
  };

  // Open One-Step Product Exchange Modal directly from Catalog
  const handleOpenExchangeModal = (
    variant: Variant,
    product: Product,
    categoryName: string,
    parentCategory: ParentCategory
  ) => {
    const unit: StockUnit = isGaugeParentCategory(parentCategory) ? 'GAUGE' : 'PIECE';
    setPendingExchangeItem({
      variantId: variant.id,
      sku: variant.sku,
      productName: product.name,
      categoryName,
      parentCategory,
      unit,
      size: variant.size,
      color: variant.color,
      unitPrice: variant.price,
      currentStock: variant.stock_quantity,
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
      setIsExchangeModalOpen(false);
      setPendingExchangeItem(null);
      showActionToast(
        language === 'bn'
          ? `পণ্য এক্সচেঞ্জ সম্পন্ন — বিল #${res.exchangeReceiptNumber || ''} · পুরনো পণ্য রিস্টক ও নতুন পণ্য ইস্যু হয়েছে।`
          : `Exchange Completed — Bill #${res.exchangeReceiptNumber || ''} · Old item restocked & new item issued.`,
        'success'
      );
    } else if (res.message) {
      playAlertSound();
      showActionToast(res.message, 'delete');
    }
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
      const target = variants.find(v => v.id === variantId);
      const prod = products.find(p => p.id === target?.product_id);
      const unit = resolveStockUnit({ parentCategory: prod?.parent_category });
      const qtyText = formatUnitQuantity(returnQuantity, unit, language);
      const dueAdjText =
        res.dueCreditAppliedBDT && res.dueCreditAppliedBDT > 0
          ? language === 'bn'
            ? ` · বাকি সমন্বয়: -৳${toBanglaDigits(res.dueCreditAppliedBDT.toLocaleString())}`
            : ` · Due adjusted: -৳${res.dueCreditAppliedBDT.toLocaleString()}`
          : '';
      showActionToast(
        isDefected
          ? language === 'bn'
            ? `ত্রুটিযুক্ত রিটার্ন নথিভুক্ত (${target?.sku || ''}, ${qtyText} — ত্রুটিযুক্ত তালিকায় আলাদা রাখা হয়েছে)${dueAdjText}`
            : `Defected return recorded (${target?.sku || ''}, ${qtyText} kept out of sellable stock)${dueAdjText}`
          : language === 'bn'
            ? `রিটার্ন সম্পন্ন (${target?.sku || ''}, +${qtyText} স্টকে যোগ হয়েছে)${dueAdjText}`
            : `Return processed (${target?.sku || ''}, +${qtyText} restored to stock)${dueAdjText}`,
        'success'
      );
      setIsReturnModalOpen(false);
      setPendingReturnItem(null);
    } else if (res.message) {
      showActionToast(res.message, 'delete');
    }
  };

  // Confirm Sale & Record Receipt from Modal via Unified completePosSale
  const handleConfirmSaleFromModal = ({
    variantId,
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
    const target = variants.find(v => v.id === variantId);
    const prod = products.find(p => p.id === target?.product_id);
    const paymentLabel = paymentMethod === 'CASH' ? 'ক্যাশ (Cash)' : paymentMethod === 'BKASH' ? 'বিকাশ / নগদ (MFS)' : 'অনলাইন (online)';

    const operatorTextForSale = isStaff
      ? staffMemberName || (language === 'bn' ? 'স্টাফ' : 'Staff')
      : language === 'bn'
      ? 'অ্যাডমিন'
      : 'Owner';

    const res = completePosSale({
      variantId,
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
      channelLabel: 'Catalog POS',
    });

    if (res.success) {
      const unit = resolveStockUnit({ parentCategory: prod?.parent_category });
      const qtyText = formatUnitQuantity(quantity, unit, language);
      const remText = formatUnitQuantity(res.log?.new_stock ?? 0, unit, language);
      const discountToast = discountBDT > 0
        ? (language === 'bn' ? ` (ছাড়: ৳${toBanglaDigits(discountBDT.toLocaleString())})` : ` (Discount: ৳${discountBDT.toLocaleString()})`)
        : '';

      showActionToast(
        language === 'bn'
          ? `বিল #${receiptNumber} সফল (-${qtyText}, ${paymentLabel})${discountToast}${dueAmountBDT > 0 ? ` · বাকি খাতায় যুক্ত: ৳${toBanglaDigits(dueAmountBDT.toLocaleString())}` : ''}: ${target?.sku || ''}-এর অবশিষ্ট স্টক ${remText}।`
          : `Sale #${receiptNumber} recorded (-${qtyText} via ${paymentLabel})${discountToast}${dueAmountBDT > 0 ? ` · Added ৳${dueAmountBDT.toLocaleString()} to Due Tracker` : ''}: Remaining stock for ${target?.sku || ''} is ${remText}.`,
        'success'
      );

      const unitPriceVal = target ? target.price : Math.round((grossBDT ?? totalBDT) / Math.max(0.01, quantity));
      const subTotalVal = grossBDT ?? Math.round(unitPriceVal * quantity);
      const operatorText = isStaff
        ? staffMemberName || (language === 'bn' ? 'স্টাফ' : 'Staff')
        : language === 'bn'
        ? 'অ্যাডমিন'
        : 'Owner';
      const spDisplay = prod ? `${prod.name} (${operatorText})` : operatorText;

      setIsSaleModalOpen(false);
      setPendingSaleItem(null);

      const effectiveReceived = typeof receivedAmountBDT === 'number' ? receivedAmountBDT : paidAmountBDT;
      const effectiveChange = Math.max(0, Math.round(changeAmountBDT || 0));

      // Populate thermal receipt DOM and trigger silent print, then persist exact snapshot
      const populatedReceipt = processAndPrintSale(
        {
          uniqueBillRecordNo: receiptNumber,
          productNameOrSP: spDisplay,
          sku: target ? `${target.sku} (${formatVariantSpec(target.size, target.color, '/')})` : variantId,
          quantity,
          unitPrice: unitPriceVal,
          items: target
            ? [
                {
                  productName: prod?.name || target.sku,
                  sku: target.sku,
                  unit,
                  spec: formatVariantSpec(target.size, target.color, '/'),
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
      showActionToast(res.message, 'delete');
    }
  };

  // Confirm Restock Intake from Modal
  const handleConfirmRestockFromModal = ({
    variantId,
    amount,
    wholesalePrice,
    consignmentRef,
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
    const target = variants.find(v => v.id === variantId);
    const prod = products.find(p => p.id === target?.product_id);
    const unit = resolveStockUnit({ parentCategory: prod?.parent_category });
    const res = updateVariantStock(variantId, amount, 'RESTOCK', batchNotes, wholesalePrice, undefined, paidFromDrawer);
    if (res.success) {
      const perUnit = getPerUnitSuffix(unit, language);
      const wholesaleCostTotal = Math.round(amount * wholesalePrice);
      const addedText = formatUnitQuantity(amount, unit, language);
      const totalStockText = formatUnitQuantity(res.log?.new_stock ?? 0, unit, language);
      const wholesaleSegment = isOwnerAdmin && wholesalePrice > 0
        ? (language === 'bn'
            ? ` · পাইকারি: ৳${toBanglaDigits(wholesalePrice.toLocaleString())}${perUnit}`
            : ` · Wholesale: ৳${wholesalePrice.toLocaleString()}${perUnit}`)
        : '';
      const drawerSuffix = isOwnerAdmin && paidFromDrawer
        ? (language === 'bn'
            ? ` · ক্যাশ ড্রয়ার থেকে পরিশোধ: -৳${toBanglaDigits(wholesaleCostTotal.toLocaleString())}`
            : ` · Paid from Cash Drawer: -৳${wholesaleCostTotal.toLocaleString()}`)
        : '';
      showActionToast(
        language === 'bn'
          ? `স্টক ইনটেক সম্পন্ন (+${addedText}${wholesaleSegment}${consignmentRef ? ` · চালান: ${consignmentRef}` : ''}${drawerSuffix}): ${target?.sku || ''}-এর মোট স্টক এখন ${totalStockText}।`
          : `Restock recorded (+${addedText}${wholesaleSegment}${consignmentRef ? ` · Lot: ${consignmentRef}` : ''}${drawerSuffix}): Total stock for ${target?.sku || ''} is now ${totalStockText}.`,
        'success'
      );
      setIsRestockModalOpen(false);
      setPendingRestockItem(null);
    }
  };

  // Confirm permanent deletion of variant
  const handleConfirmDelete = () => {
    if (!variantToDelete) return;
    const { variant } = variantToDelete;
    deleteVariant(variant.id);
    if (focusedVariantId === variant.id) {
      setFocusedVariantId(null);
    }
    showActionToast(t.actionItemDeleted(variant.sku), 'delete');
    setVariantToDelete(null);
  };

  // Copy SKU helper
  const handleCopySku = (sku: string) => {
    navigator.clipboard?.writeText(sku);
    setCopiedSku(sku);
    showActionToast(
      language === 'bn' ? `আইটেম কোড ${sku} কপি করা হয়েছে` : `Copied Item Code ${sku} to clipboard`,
      'info'
    );
    setTimeout(() => setCopiedSku(null), 1800);
  };

  // Open simple confirmation popup before saving Owner inline edits
  const saveInlineEdit = (variantId: string) => {
    if (!isOwnerAdmin) return;
    const target = variants.find(v => v.id === variantId);
    if (!target) {
      setEditingVariantId(null);
      return;
    }
    const targetProd = products.find(p => p.id === target.product_id);
    if (!targetProd) {
      setEditingVariantId(null);
      return;
    }

    const cleanProductName = editProductName.trim().replace(/\s+/g, ' ').slice(0, 160);
    if (!cleanProductName) {
      showActionToast(
        language === 'bn' ? 'পোশাকের নাম খালি রাখা যাবে না।' : 'Product name cannot be empty.',
        'delete'
      );
      return;
    }

    const isGauge = isGaugeParentCategory(targetProd.parent_category);
    const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const minAlertFloor = isGauge ? MIN_GAUGE_GIRA_STEP : 1;

    const prevWholesale = resolveWholesalePrice(target, targetProd);
    const nextPrice = Math.max(0, Math.round(Number(editPrice) || 0));
    const nextWholesale = Math.max(0, Math.round(Number(editWholesalePrice) || 0));
    const nextMinAlert = Math.max(
      minAlertFloor,
      roundStockQuantity(Number(editMinAlert) || minAlertFloor, isGauge)
    );
    const nextStockQty = Math.max(0, roundStockQuantity(Number(editStockQty) || 0, isGauge));
    const siblingVariantCount = variants.filter(v => v.product_id === targetProd.id).length;
    const hasDuplicateProductName =
      cleanProductName !== targetProd.name &&
      products.some(
        p =>
          p.id !== targetProd.id &&
          p.category_id === targetProd.category_id &&
          p.parent_category === targetProd.parent_category &&
          p.name.trim().replace(/\s+/g, ' ').toLowerCase() === cleanProductName.toLowerCase()
      );

    const hasChanges =
      cleanProductName !== targetProd.name ||
      nextPrice !== target.price ||
      nextWholesale !== prevWholesale ||
      nextMinAlert !== target.min_stock_alert ||
      nextStockQty !== target.stock_quantity;

    if (!hasChanges) {
      setEditingVariantId(null);
      showActionToast(
        language === 'bn' ? 'কোনো পরিবর্তন করা হয়নি।' : 'No changes to save.',
        'info'
      );
      return;
    }

    setPendingEditConfirm({
      variant: target,
      product: targetProd,
      unit,
      prevProductName: targetProd.name,
      nextProductName: cleanProductName,
      siblingVariantCount,
      hasDuplicateProductName,
      prevPrice: target.price,
      nextPrice,
      prevWholesalePrice: prevWholesale,
      nextWholesalePrice: nextWholesale,
      prevMinAlert: target.min_stock_alert,
      nextMinAlert,
      prevStockQty: target.stock_quantity,
      nextStockQty,
    });
  };

  // Execute confirmed Owner inline edit (records manual ADJUSTMENT in stock history if stock changed)
  const handleConfirmSaveEdit = () => {
    if (!isOwnerAdmin || !pendingEditConfirm) return;
    const {
      variant: target,
      product: targetProd,
      unit,
      prevProductName,
      nextProductName,
      prevPrice,
      prevWholesalePrice,
      prevMinAlert,
      prevStockQty,
      nextPrice,
      nextWholesalePrice,
      nextMinAlert,
      nextStockQty,
    } = pendingEditConfirm;

    const didRenameProduct = nextProductName !== prevProductName;
    const didChangeVariant =
      nextPrice !== prevPrice ||
      nextWholesalePrice !== prevWholesalePrice ||
      nextMinAlert !== prevMinAlert ||
      nextStockQty !== prevStockQty;

    if (didRenameProduct) {
      updateProduct(targetProd.id, { name: nextProductName });
    }

    if (didChangeVariant) {
      const updates: Partial<Variant> = {
        price: nextPrice,
        wholesale_price: nextWholesalePrice,
        min_stock_alert: nextMinAlert,
      };
      if (nextStockQty !== prevStockQty) {
        updates.stock_quantity = nextStockQty;
      }
      updateVariant(target.id, updates);
    }

    setPendingEditConfirm(null);
    setEditingVariantId(null);

    const prevQtyStr = formatStockQuantity(prevStockQty, language, unit === 'GAUGE');
    const nextQtyStr = formatUnitQuantity(nextStockQty, unit, language);

    if (didRenameProduct && nextStockQty !== prevStockQty) {
      showActionToast(
        language === 'bn'
          ? `নাম "${nextProductName}" ও স্টক (${prevQtyStr} → ${nextQtyStr}) সংরক্ষিত হয়েছে।`
          : `Renamed to "${nextProductName}" & logged stock (${prevQtyStr} → ${nextQtyStr}) as manual adjustment.`,
        'info'
      );
    } else if (didRenameProduct) {
      showActionToast(
        language === 'bn'
          ? `পোশাকের নাম "${prevProductName}" → "${nextProductName}" আপডেট হয়েছে (SKU ও বারকোড অপরিবর্তিত)।`
          : `Product renamed "${prevProductName}" → "${nextProductName}" (SKUs & barcodes preserved).`,
        'info'
      );
    } else if (nextStockQty !== prevStockQty) {
      showActionToast(
        language === 'bn'
          ? `আইটেম ${target.sku} আপডেট হয়েছে · স্টক (${prevQtyStr} → ${nextQtyStr}) ম্যানুয়াল সমন্বয় হিসেবে সংরক্ষিত।`
          : `Updated SKU ${target.sku} · Stock (${prevQtyStr} → ${nextQtyStr}) logged as manual adjustment.`,
        'info'
      );
    } else {
      showActionToast(
        language === 'bn'
          ? `আইটেম ${target.sku}-এর মূল্য ও সতর্কবার্তা সংরক্ষিত হয়েছে।`
          : `Updated price and alert threshold for SKU ${target.sku}.`,
        'info'
      );
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6 animate-fadeIn pb-8 sm:pb-12 relative">
      {/* Editorial Header */}
      <AnimatedContent distance={20} duration={0.6} ease="power2.out" trigger="mount">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3.5 pb-3 border-b border-[#E8E2D9]">
          <div>
            <span className="text-[11px] uppercase tracking-widest text-[#8C7A6B] font-medium">
              {t.catalogKicker}
            </span>
            <h1 className="font-serif-luxury text-2xl sm:text-4xl font-bold text-[#1F1914] mt-0.5 leading-tight">
              {t.catalogTitle}
            </h1>
            <p className="text-xs sm:text-sm text-[#6B5E52] mt-1 max-w-2xl">
              {t.catalogSubtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() => setActiveTab('matrix')}
              className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm transition-colors shadow-xs min-h-[44px] sm:min-h-[38px] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.addNewStyleBtn}</span>
            </button>
          </div>
        </div>
      </AnimatedContent>

      {/* MULTI-LEVEL TAB BAR & FILTER SYSTEM (CSS Selector: div#root > div > div > main > div > div:nth-of-type(2)) */}
      <AnimatedContent distance={12} duration={0.4} ease="power2.out" trigger="mount">
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-3.5 sm:p-5 space-y-3 shadow-xs">
          {/* 1. Search Bar on Top */}
          <div className="relative">
            <Search className="w-4 h-4 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full pl-9 pr-8 py-2.5 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] placeholder-[#A89A8D] focus:outline-none focus:border-[#2C241E] focus:ring-1 focus:ring-[#2C241E] transition-all"
            />
            {isSearchingCatalog ? (
              <div className="w-3.5 h-3.5 rounded-full border-2 border-[#8C7A6B] border-t-transparent animate-spin absolute right-8 top-1/2 -translate-y-1/2" />
            ) : null}
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8C7A6B] hover:text-[#1F1914] cursor-pointer"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* 2. Demographic Category Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 py-0.5">
            {(['ALL', ...PARENT_CATEGORY_ORDER] as const).map(catKey => {
              const active = selectedParentCategory === catKey;
              const count = parentCategoryCounts[catKey];
              const badgeText =
                catKey === 'ALL'
                  ? formatDualUnitTotals(count.pieceUnits, count.gaugeUnits, language)
                  : formatUnitQuantity(
                      count.units,
                      catKey === 'FABRIC' ? 'GAUGE' : 'PIECE',
                      language
                    );
              return (
                <button
                  key={catKey}
                  onClick={() => handleSelectParentCategory(catKey)}
                  className={`px-3 py-1.5 rounded-sm text-xs font-medium whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs font-semibold'
                      : 'bg-[#F5F1EA] text-[#6B5E52] hover:bg-[#EBE4D8] hover:text-[#1F1914]'
                  }`}
                >
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF37]" />}
                  <span>{getParentCategoryLabel(catKey)}</span>
                  <span className={`text-[11px] px-1.5 py-0.5 rounded-xs font-mono tabular-nums ${
                    active ? 'bg-white/20 text-[#FAF8F5]' : 'bg-[#DDD3C4]/60 text-[#43372E]'
                  }`}>
                    {badgeText}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 3. Sub-Category Chips (Horizontally Scrollable like Category Bar) */}
          <div className="flex items-center gap-2 overflow-x-auto py-0.5 no-scrollbar">
            <button
              onClick={() => {
                setSelectedSubCategoryId('ALL');
                if (onClearInitialFilters) onClearInitialFilters();
              }}
              className={`px-3 py-1.5 text-xs rounded-sm transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                selectedSubCategoryId === 'ALL'
                  ? 'bg-[#5C4533] text-white font-semibold shadow-2xs'
                  : 'bg-[#F5F2EC] text-[#5A4D41] hover:bg-[#EBE5DB] hover:text-[#1F1914]'
              }`}
            >
              {t.allSubCategories}
            </button>
            {availableSubCategories.map(subCat => {
              const active = selectedSubCategoryId === subCat.id;
              return (
                <button
                  key={subCat.id}
                  onClick={() => setSelectedSubCategoryId(subCat.id)}
                  className={`px-3 py-1.5 text-xs rounded-sm transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#5C4533] text-white font-semibold shadow-2xs ring-1 ring-[#3D2C1E]'
                      : 'bg-[#F5F2EC] text-[#5A4D41] hover:bg-[#EBE5DB] hover:text-[#1F1914]'
                  }`}
                >
                  {getSubCategoryLabel(subCat.name)}
                </button>
              );
            })}
          </div>

          {/* 4. Stock Status Filters & Results Count Footer */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-2.5 border-t border-[#F0EBE1]">
            {/* Stock Filter Pills (All 4 fit on mobile screen) */}
            <div className="grid grid-cols-4 md:flex md:items-center gap-1.5 md:order-2">
              <button
                onClick={() => setStockFilter('ALL')}
                className={`px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-sm transition-all whitespace-nowrap text-center cursor-pointer font-medium ${
                  stockFilter === 'ALL'
                    ? 'bg-[#2C241E] text-white shadow-xs'
                    : 'text-[#6B5E52] bg-[#FAF8F5] hover:bg-[#F2EFE9] border border-[#E8E2D9]'
                }`}
              >
                {t.statusAll}
              </button>
              <button
                onClick={() => setStockFilter('LOW')}
                className={`px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-sm transition-all whitespace-nowrap text-center cursor-pointer font-medium ${
                  stockFilter === 'LOW'
                    ? 'bg-[#C2410C] text-white shadow-xs'
                    : 'text-[#C2410C] bg-[#FFF8F5] hover:bg-[#FFEEDB] border border-[#FCD5B5]'
                }`}
              >
                <span>{t.statusLowStock}</span>
              </button>
              <button
                onClick={() => setStockFilter('OUT')}
                className={`px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-sm transition-all whitespace-nowrap text-center cursor-pointer font-medium ${
                  stockFilter === 'OUT'
                    ? 'bg-[#DC2626] text-white shadow-xs'
                    : 'text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA]'
                }`}
              >
                <span>{t.statusSoldOut}</span>
              </button>
              <button
                onClick={() => setStockFilter('HEALTHY')}
                className={`px-1.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-sm transition-all whitespace-nowrap text-center cursor-pointer font-medium ${
                  stockFilter === 'HEALTHY'
                    ? 'bg-[#15803D] text-white shadow-xs'
                    : 'text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0]'
                }`}
              >
                <span>{t.statusInStock}</span>
              </button>
            </div>

            {/* Results Count + Reset + Owner HTML Export */}
            <div className="text-xs text-[#8C7A6B] flex items-center justify-between md:justify-start gap-2 flex-wrap md:order-1">
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-[#FAF8F5] rounded-xs border border-[#EFE9DF]">
                <span className="font-semibold text-[#43372E] tabular-nums">
                  {t.showingVariantsCount(
                    filteredRows.length,
                    pagination.variants.hasMore && serverStats.catalog
                      ? Math.max(variants.length, serverStats.catalog.totalVariants)
                      : variants.length
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetAllFilters}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-[#FAF4ED] hover:bg-[#F2E8DC] text-[#8C4A1E] text-[11px] font-semibold transition-colors border border-[#EBD6C1] cursor-pointer"
                    title={t.resetAllFilters}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t.resetAllFilters}</span>
                  </button>
                )}
                {isOwnerAdmin && (
                  <button
                    type="button"
                    onClick={handleExportCatalogReport}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xs bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] text-[11px] font-semibold transition-colors border border-[#DDD3C4] cursor-pointer"
                    title={language === 'bn' ? 'স্টক তালিকা HTML রিপোর্ট ডাউনলোড করুন' : 'Download Stock Catalog HTML Report'}
                  >
                    <Download className="w-3 h-3 text-[#644A32]" />
                    <span>HTML</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </AnimatedContent>

      {/* Focused Item Banner if redirected from Dashboard or Analytics */}
      {focusedVariantId && (
        <AnimatedContent distance={15} duration={0.5} ease="power2.out">
          <div className="bg-[#FFFBEB] border-l-4 border-l-[#B45309] border-y border-r border-[#FDE68A] p-3.5 rounded-sm flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] shadow-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-[#D97706] shrink-0" />
              <span className="font-semibold">{t.viewingFocusedItem(focusedVariantId)}</span>
              <span className="hidden sm:inline text-[#B45309]">·</span>
              <span className="hidden sm:inline text-[#78350F]">{language === 'bn' ? 'টেবিলের সংশ্লিষ্ট সারিতে স্বয়ংক্রিয় স্ক্রোল সম্পন্ন হয়েছে।' : 'Row is highlighted below in the stockroom catalog.'}</span>
            </div>
            <button
              onClick={() => setFocusedVariantId(null)}
              className="inline-flex items-center gap-1 font-semibold text-[#B45309] hover:text-[#78350F] px-2.5 py-1.5 bg-white rounded-xs border border-[#FDE68A] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>{t.clearFocusedItem}</span>
            </button>
          </div>
        </AnimatedContent>
      )}

      {/* INVENTORY CATALOG - MOBILE CARD LIST (Phones) + DESKTOP 5-TIER TABLE */}
      <AnimatedContent distance={12} duration={0.35} ease="power2.out" trigger="mount">
        {/* Mobile Card View (< md) — Zero Horizontal Scroll, 44px+ Thumb Targets */}
        <div className="md:hidden space-y-3">
          {filteredRows.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm py-10 px-4 text-center text-[#8C7A6B] shadow-2xs">
              <div className="max-w-xs mx-auto space-y-2">
                <PackageX className="w-8 h-8 text-[#B8A99B] mx-auto stroke-[1.5]" />
                <p className="text-xs font-medium text-[#43372E]">{t.noCatalogMatches}</p>
                <button
                  onClick={handleResetAllFilters}
                  className="text-xs text-[#2C241E] underline hover:text-[#644A32] cursor-pointer"
                >
                  {t.resetAllFilters}
                </button>
              </div>
            </div>
          ) : (
            filteredRows.map(({ variant, product, categoryName, parentCategory }) => {
              const isEditing = isOwnerAdmin && editingVariantId === variant.id;
              const isGauge = isGaugeParentCategory(parentCategory);
              const rowUnit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
              const isLow = variant.stock_quantity > 0 && variant.stock_quantity <= variant.min_stock_alert;
              const isOut = variant.stock_quantity === 0;
              const isFocused = focusedVariantId === variant.id;
              return (
                <div
                  key={`mob-${variant.id}`}
                  className={`bg-[#FFFFFF] border rounded-sm p-3.5 shadow-2xs space-y-3 transition-all ${
                    isFocused
                      ? 'border-[#B45309] ring-2 ring-[#B45309]/40 bg-[#FFFBEB]'
                      : 'border-[#E8E2D9]'
                  }`}
                >
                  {/* Top Row: Lineage + Price */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-[11px] text-[#8C7A6B]">
                        <span className="font-medium text-[#5A4D41]">{getParentCategoryLabel(parentCategory)}</span>
                        <span>›</span>
                        <span className="truncate">{getSubCategoryLabel(categoryName)}</span>
                      </div>
                      <h3 className="font-semibold text-[#1F1914] text-sm leading-snug mt-0.5 break-words">
                        {product.name}
                      </h3>
                      <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
                        <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-xs bg-[#F5F1EA] border border-[#E5DDCF] text-[#2C241E]">
                          {variant.sku}
                        </span>
                        <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#2C241E]">
                          {variant.size}
                        </span>
                        {variant.color.trim() && (
                          <span className="text-[11px] text-[#5A4D41] font-medium">
                            · {variant.color}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-base text-[#1F1914] tabular-nums">
                        <BdtPrice amount={variant.price} />
                        {isGauge && (
                          <span className="text-[10.5px] font-normal text-[#8C7A6B] ml-0.5">
                            {getPerUnitSuffix('GAUGE', language)}
                          </span>
                        )}
                      </div>
                      <div
                        className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-xs text-[11px] font-mono font-bold tabular-nums ${
                          isOut
                            ? 'bg-[#DC2626]/10 text-[#DC2626]'
                            : isLow
                              ? 'bg-[#C2410C]/10 text-[#C2410C]'
                              : 'bg-[#15803D]/10 text-[#15803D]'
                        }`}
                      >
                        {formatUnitQuantity(variant.stock_quantity, rowUnit, language)}
                      </div>
                    </div>
                  </div>

                  {/* Inline Edit Form on Mobile for Owner Admin */}
                  {isEditing ? (
                    <div className="pt-2.5 border-t border-[#F0EBE1] space-y-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold text-[#5A4D41] mb-1">
                          {language === 'bn' ? 'পোশাক/কাপড়ের নাম (Product Name)' : 'Product Name'}
                        </label>
                        <input
                          type="text"
                          maxLength={160}
                          value={editProductName}
                          onChange={e => setEditProductName(e.target.value)}
                          data-testid={`edit-mob-product-name-${variant.id}`}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#2C241E] rounded-xs font-semibold text-[#1F1914] focus:outline-none"
                        />
                        {variants.filter(v => v.product_id === product.id).length > 1 && (
                          <p className="text-[10px] text-[#8C7A6B] mt-0.5">
                            {language === 'bn'
                              ? `এই ডিজাইনের সব ${formatNumber(variants.filter(v => v.product_id === product.id).length)}টি ভ্যারিয়েন্টে নাম আপডেট হবে`
                              : `Applies to all ${variants.filter(v => v.product_id === product.id).length} variants of this design`}
                          </p>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-[#5A4D41] mb-1">
                            {t.retailPriceShort}{isGauge ? ` (${getPerUnitSuffix('GAUGE', language)})` : ''}
                          </label>
                          <NumericInput
                            allowDecimal
                            min={0}
                            value={editPrice}
                            onValueChange={val => setEditPrice(val)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#2C241E] rounded-xs font-mono focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-[#78350F] mb-1">
                            {t.wholesalePriceShort}{isGauge ? ` (${getPerUnitSuffix('GAUGE', language)})` : ''}
                          </label>
                          <NumericInput
                            allowDecimal
                            min={0}
                            value={editWholesalePrice}
                            onValueChange={val => setEditWholesalePrice(val)}
                            className="w-full px-2.5 py-1.5 text-xs bg-[#FEF3C7] border border-[#F59E0B] rounded-xs font-mono font-bold text-[#78350F] focus:outline-none"
                          />
                        </div>
                        <div className={isGauge ? 'col-span-2' : ''}>
                          <label className="block text-[10px] font-semibold text-[#1F1914] mb-1">
                            {isGauge
                              ? language === 'bn'
                                ? 'গজ ও গিরা (স্টক)'
                                : 'Stock (Gauge & Gira)'
                              : language === 'bn'
                                ? 'পিস সংখ্যা (স্টক)'
                                : 'Stock Pieces'}
                          </label>
                          {isGauge ? (
                            <GaugeGiraInput
                              size="sm"
                              min={0}
                              value={editStockQty}
                              onChange={val => setEditStockQty(Math.max(0, roundStockQuantity(val, true)))}
                            />
                          ) : (
                            <NumericInput
                              allowDecimal={false}
                              min={0}
                              value={editStockQty}
                              onValueChange={val => setEditStockQty(Math.max(0, roundStockQuantity(val, false)))}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#2C241E] rounded-xs font-mono font-bold text-[#1F1914] focus:outline-none"
                            />
                          )}
                        </div>
                        <div className={isGauge ? 'col-span-2' : ''}>
                          <label className="block text-[10px] font-medium text-[#8C7A6B] mb-1">
                            {language === 'bn' ? 'কম স্টক অ্যালার্ট' : 'Low Stock Alert'}
                          </label>
                          {isGauge ? (
                            <GaugeGiraInput
                              size="sm"
                              min={MIN_GAUGE_GIRA_STEP}
                              value={editMinAlert}
                              onChange={val =>
                                setEditMinAlert(Math.max(MIN_GAUGE_GIRA_STEP, roundStockQuantity(val, true)))
                              }
                            />
                          ) : (
                            <NumericInput
                              allowDecimal={false}
                              min={1}
                              value={editMinAlert}
                              onValueChange={val =>
                                setEditMinAlert(Math.max(1, roundStockQuantity(val, false)))
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs font-mono text-[#5A4D41] focus:outline-none focus:border-[#2C241E]"
                            />
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingVariantId(null)}
                          className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-[#5A4D41] bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs cursor-pointer"
                        >
                          {t.cancelAction}
                        </button>
                        <button
                          type="button"
                          onClick={() => saveInlineEdit(variant.id)}
                          className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{language === 'bn' ? 'সংরক্ষণ করুন' : 'Save'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                  /* Action Rows (44px+ Thumb Targets — Zero Truncation on 390px Phones) */
                  <div className="space-y-1.5 pt-2.5 border-t border-[#F0EBE1]">
                    {/* Row 1: Primary POS Actions (+ Add to Bill & Quick Sell) */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        data-testid={`catalog-mob-add-bill-${variant.id}`}
                        onClick={() => handleAddVariantToBill(variant, product, categoryName, parentCategory)}
                        disabled={isOut}
                        className={`min-h-[44px] px-2.5 py-2 active:scale-[0.99] disabled:opacity-35 disabled:cursor-not-allowed text-xs font-semibold rounded-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                          (cartQtyByVariant.get(variant.id) || 0) > 0
                            ? 'bg-[#065F46] hover:bg-[#047857] text-white'
                            : 'bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5]'
                        }`}
                      >
                        <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {(cartQtyByVariant.get(variant.id) || 0) > 0
                            ? language === 'bn'
                              ? `+ বিল (${formatNumber(cartQtyByVariant.get(variant.id) || 0)})`
                              : `+ Bill (${cartQtyByVariant.get(variant.id) || 0})`
                            : language === 'bn'
                              ? '+ বিলে যোগ'
                              : '+ Add to Bill'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenSaleModal(variant, product, categoryName, parentCategory)}
                        disabled={isOut}
                        className="min-h-[44px] px-2.5 py-2 bg-[#FAF8F5] hover:bg-[#EFE9DF] active:scale-[0.99] border border-[#DDD3C4] disabled:opacity-35 disabled:cursor-not-allowed text-[#1F1914] text-xs font-semibold rounded-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5 shrink-0" />
                        <span>{language === 'bn' ? 'একক বিক্রয়' : 'Quick Sell'}</span>
                      </button>
                    </div>

                    {/* Row 2: Stock & Utility Actions (Restock, Details, Edit, Return, Exchange, Print Tag) */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenRestockModal(variant, product, categoryName, parentCategory, 1)}
                        className="flex-1 min-h-[44px] px-2.5 py-2 bg-[#F0FDF4] hover:bg-[#DCFCE7] active:scale-[0.99] border border-[#BBF7D0] text-[#15803D] text-xs font-semibold rounded-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        title={language === 'bn' ? 'স্টক যোগ করুন (রিস্টক)' : 'Restock garment units'}
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>{language === 'bn' ? 'রিস্টক' : 'Restock'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const latestProd = products.find(p => p.id === product.id) || product;
                          setDescriptionModalData({
                            product: latestProd,
                            variant,
                            categoryName,
                            parentCategory,
                            draftDescription: latestProd.description || '',
                          });
                        }}
                        className="min-h-[44px] px-3 py-2 bg-[#EFE9DF] hover:bg-[#E5DDCF] text-[#2C241E] text-xs font-medium rounded-xs transition-colors cursor-pointer shrink-0"
                      >
                        {language === 'bn' ? 'বিবরণ' : 'Details'}
                      </button>

                      {isOwnerAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingVariantId(variant.id);
                            setEditProductName(product.name);
                            setEditPrice(variant.price);
                            setEditWholesalePrice(resolveWholesalePrice(variant, product));
                            setEditMinAlert(variant.min_stock_alert);
                            setEditStockQty(variant.stock_quantity);
                          }}
                          className="min-w-[44px] min-h-[44px] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] text-[#43372E] rounded-xs flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          title={t.editPriceThreshold}
                          aria-label={t.editPriceThreshold}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenReturnModal(variant, product, categoryName, parentCategory)}
                        className="min-w-[44px] min-h-[44px] bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FDBA74] text-[#C2410C] rounded-xs flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        title={t.productReturnBtn}
                        aria-label={t.productReturnBtn}
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenExchangeModal(variant, product, categoryName, parentCategory)}
                        className="min-w-[44px] min-h-[44px] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#93C5FD] text-[#1D4ED8] rounded-xs flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        title={t.productExchangeBtn}
                        aria-label={t.productExchangeBtn}
                      >
                        <ArrowLeftRight className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (onPrintTag) {
                            onPrintTag(variant.id);
                          } else {
                            setActiveTab('tags');
                          }
                        }}
                        className="min-w-[44px] min-h-[44px] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] text-[#43372E] rounded-xs flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        title={t.printTagForItem}
                        aria-label={t.printTagForItem}
                      >
                        <Tag className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  )}
                </div>
              );
            })
          )}

          {pagination.variants.hasMore && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => void loadMoreVariants()}
                disabled={pagination.variants.isLoadingMore}
                className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-[#2C241E] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm shadow-2xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {pagination.variants.isLoadingMore
                  ? language === 'bn' ? 'আরও লোড হচ্ছে...' : 'Loading more items...'
                  : language === 'bn' ? 'আরও আইটেম লোড করুন' : 'Load More Items'}
              </button>
            </div>
          )}
        </div>

        {/* Desktop Table View (>= md) */}
        <div className="hidden md:block bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FAF8F5] text-[11px] uppercase tracking-wider text-[#8C7A6B] border-b border-[#E8E2D9]">
                <th className="py-3 px-4 font-semibold">{t.thSkuBarcode}</th>
                <th className="py-3 px-4 font-semibold">{t.thProductStyle}</th>
                <th className="py-3 px-4 font-semibold">{t.thSizeColor}</th>
                <th className="py-3 px-4 font-semibold text-right">{t.thPrice}</th>
                <th className="py-3 px-4 font-semibold text-center">{t.thStatus}</th>
                <th className="py-3 px-4 font-semibold text-right">{t.thActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EBE1] text-xs">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[#8C7A6B]">
                    <div className="max-w-xs mx-auto space-y-2">
                      <PackageX className="w-8 h-8 text-[#B8A99B] mx-auto stroke-[1.5]" />
                      <p className="font-medium text-[#43372E]">{t.noCatalogMatches}</p>
                      <button
                        onClick={handleResetAllFilters}
                        className="text-xs text-[#2C241E] underline hover:text-[#644A32] cursor-pointer"
                      >
                        {t.resetAllFilters}
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map(({ variant, product, categoryName, parentCategory }, rowIndex) => {
                  const isEditing = isOwnerAdmin && editingVariantId === variant.id;
                  const isGauge = isGaugeParentCategory(parentCategory);
                  const rowUnit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
                  const isLow = variant.stock_quantity > 0 && variant.stock_quantity <= variant.min_stock_alert;
                  const isOut = variant.stock_quantity === 0;
                  const isFocused = focusedVariantId === variant.id;
                  const itemWholesalePrice = resolveWholesalePrice(variant, product);

                  return (
                    <tr 
                      id={`variant-row-${variant.id}`}
                      key={variant.id}
                      className={`transition-all duration-300 ${
                        isFocused 
                          ? 'bg-[#FFFBEB] ring-2 ring-[#B45309] shadow-sm relative z-10' 
                          : 'hover:bg-[#FAF8F5]/80'
                      }`}
                    >
                      {/* Column 1: Level 5 Item Code (SKU) */}
                      <td className="py-2.5 px-4 align-middle font-mono font-medium text-[#1F1914] tabular-nums whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {isFocused && (
                            <span className="w-2 h-2 rounded-full bg-[#D97706] shrink-0" title="Selected" />
                          )}
                          <span className={`px-2 py-0.5 rounded-xs border text-xs font-semibold ${
                            isFocused 
                              ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]' 
                              : 'bg-[#F5F1EA] border-[#E5DDCF] text-[#2C241E]'
                          }`}>
                            {variant.sku}
                          </span>
                          <button
                            onClick={() => handleCopySku(variant.sku)}
                            title="Copy Item Code"
                            className="text-[#A89A8D] hover:text-[#2C241E] transition-colors p-1 cursor-pointer"
                          >
                            {copiedSku === variant.sku ? (
                              <Check className="w-3.5 h-3.5 text-[#15803D]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>

                      {/* Column 2: 5-Tier Lineage & Product Design (Level 1 > Level 2 > Level 3) */}
                      <td className="py-2.5 px-4 align-middle">
                        <div className="space-y-0.5">
                          {/* Breadcrumb Lineage: Category > Sub-Category */}
                          <div className="flex items-center gap-1 text-[11px] text-[#8C7A6B]">
                            <span className="font-medium text-[#5A4D41]">
                              {getParentCategoryLabel(parentCategory)}
                            </span>
                            <span className="text-[#B8A99B]">›</span>
                            <span>{getSubCategoryLabel(categoryName)}</span>
                            {product.design_code && (
                              <span className="ml-1 text-[10px] font-mono bg-[#EFE9DF] text-[#6B5E52] px-1 py-0.5 rounded-2xs">
                                {product.design_code}
                              </span>
                            )}
                          </div>
                          {/* Level 3: Product Design Name (editable inline for Owner, or Hover Wholesale Price) */}
                          {isEditing ? (
                            <div className="space-y-1 max-w-[230px]">
                              <input
                                type="text"
                                maxLength={160}
                                value={editProductName}
                                onChange={e => setEditProductName(e.target.value)}
                                data-testid={`edit-product-name-${variant.id}`}
                                className="w-full px-2 py-1 text-xs font-semibold bg-white border border-[#2C241E] rounded-2xs text-[#1F1914] focus:outline-none"
                                aria-label={language === 'bn' ? 'পোশাকের নাম' : 'Product Name'}
                              />
                              {variants.filter(v => v.product_id === product.id).length > 1 && (
                                <p className="text-[10px] leading-tight text-[#8C7A6B]">
                                  {language === 'bn'
                                    ? `সব ${formatNumber(variants.filter(v => v.product_id === product.id).length)}টি ভ্যারিয়েন্টে বদলাবে`
                                    : `Updates all ${variants.filter(v => v.product_id === product.id).length} variants`}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="group/design relative inline-flex items-center">
                              <span className="font-semibold text-[#1F1914] text-sm border-b border-dotted border-transparent group-hover/design:border-[#B45309] transition-colors cursor-default">
                                {product.name}
                              </span>
                              {!isStaff && (
                                <div
                                  className={`pointer-events-none opacity-0 group-hover/design:opacity-100 transition-all duration-150 absolute left-0 ${
                                    rowIndex === 0 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                                  } z-30 whitespace-nowrap bg-[#1F1914] text-[#FAF8F5] px-2.5 py-1.5 rounded-xs shadow-lg border border-[#43372E] flex items-center gap-2 text-xs`}
                                >
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#FDE68A]">
                                    {language === 'bn' ? 'পাইকারি মূল্য:' : 'Wholesale Price:'}
                                  </span>
                                  <span className="font-mono font-bold text-xs text-[#FEF3C7] tabular-nums">
                                    ৳{formatNumber(itemWholesalePrice)}{isGauge ? getPerUnitSuffix('GAUGE', language) : ''}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Column 3: Level 4 Product Type (Size/Gauge & Optional Color) */}
                      <td className="py-2.5 px-4 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-1.5 text-xs text-[#2C241E]">
                          <span className="font-semibold px-1.5 py-0.5 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs font-mono">
                            {variant.size}
                          </span>
                          {variant.color.trim() && (
                            <>
                              <span className="text-[#B8A99B]">·</span>
                              <span className="text-[#5A4D41] font-medium">
                                {variant.color}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      {/* Column 4: Retail Price */}
                      <td className="py-2.5 px-4 align-middle text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex flex-col items-end gap-1">
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] font-semibold text-[#5A4D41]">
                                {t.retailPriceShort}{isGauge ? getPerUnitSuffix('GAUGE', language) : ''}:
                              </span>
                              <NumericInput
                                allowDecimal
                                min={0}
                                value={editPrice}
                                onValueChange={val => setEditPrice(val)}
                                className="w-20 px-2 py-0.5 text-right text-xs bg-white border border-[#2C241E] rounded-2xs font-mono focus:outline-none"
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] font-bold text-[#78350F]">
                                {t.wholesalePriceShort}{isGauge ? getPerUnitSuffix('GAUGE', language) : ''}:
                              </span>
                              <NumericInput
                                allowDecimal
                                min={0}
                                value={editWholesalePrice}
                                onValueChange={val => setEditWholesalePrice(val)}
                                className="w-24 px-2 py-0.5 text-right text-xs bg-[#FEF3C7] border border-[#F59E0B] rounded-2xs font-mono font-bold text-[#78350F] focus:outline-none"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="inline-flex items-baseline justify-end">
                            <span className="font-semibold text-[#1F1914] text-sm font-mono tabular-nums">
                              <BdtPrice amount={variant.price} />
                            </span>
                            {isGauge && (
                              <span className="text-[10.5px] font-normal text-[#8C7A6B] ml-0.5">
                                {getPerUnitSuffix('GAUGE', language)}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Column 5: Units in Stock (editable as manual adjustment when Owner is editing) */}
                      <td className="py-2.5 px-4 align-middle text-center whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex flex-col items-center gap-1">
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] font-semibold text-[#5A4D41]">
                                {isGauge
                                  ? language === 'bn'
                                    ? 'স্টক:'
                                    : 'Stock:'
                                  : language === 'bn'
                                    ? 'পিস:'
                                    : 'Pcs:'}
                              </span>
                              {isGauge ? (
                                <GaugeGiraInput
                                  size="xs"
                                  min={0}
                                  value={editStockQty}
                                  onChange={val => setEditStockQty(Math.max(0, roundStockQuantity(val, true)))}
                                  data-testid={`edit-stock-qty-${variant.id}`}
                                />
                              ) : (
                                <NumericInput
                                  allowDecimal={false}
                                  min={0}
                                  value={editStockQty}
                                  onValueChange={val => setEditStockQty(Math.max(0, roundStockQuantity(val, false)))}
                                  data-testid={`edit-stock-qty-${variant.id}`}
                                  className="w-16 px-2 py-0.5 text-center text-xs bg-white border border-[#2C241E] rounded-2xs font-mono font-bold text-[#1F1914] focus:outline-none"
                                />
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] font-medium text-[#8C7A6B]">
                                {language === 'bn' ? 'অ্যালার্ট:' : 'Alert:'}
                              </span>
                              {isGauge ? (
                                <GaugeGiraInput
                                  size="xs"
                                  min={MIN_GAUGE_GIRA_STEP}
                                  value={editMinAlert}
                                  onChange={val =>
                                    setEditMinAlert(Math.max(MIN_GAUGE_GIRA_STEP, roundStockQuantity(val, true)))
                                  }
                                  data-testid={`edit-min-alert-${variant.id}`}
                                />
                              ) : (
                                <NumericInput
                                  allowDecimal={false}
                                  min={1}
                                  value={editMinAlert}
                                  onValueChange={val =>
                                    setEditMinAlert(Math.max(1, roundStockQuantity(val, false)))
                                  }
                                  data-testid={`edit-min-alert-${variant.id}`}
                                  className="w-14 px-1.5 py-0.5 text-center text-[11px] bg-[#FAF8F5] border border-[#DDD3C4] rounded-2xs font-mono text-[#5A4D41] focus:outline-none focus:border-[#2C241E]"
                                />
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <div className="flex items-center gap-1.5">
                              {/* Decrement / Sale */}
                              <button
                                onClick={() => handleOpenSaleModal(variant, product, categoryName, parentCategory)}
                                disabled={variant.stock_quantity <= 0}
                                className="w-7 h-7 sm:w-6 sm:h-6 rounded-xs bg-[#F2EFE9] text-[#2C241E] hover:bg-[#E5DDCF] active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-all cursor-pointer touch-manipulation"
                                title={isGauge ? 'Point of Sale (Sell Gauge)' : 'Point of Sale sale (-1 pc)'}
                              >
                                <Minus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                              </button>

                              <span className={`min-w-[54px] text-center font-bold font-mono text-sm tabular-nums px-1.5 py-0.5 rounded-xs ${
                                isOut 
                                  ? 'bg-[#DC2626]/10 text-[#DC2626]' 
                                  : isLow 
                                    ? 'bg-[#C2410C]/10 text-[#C2410C]' 
                                    : 'text-[#1F1914]'
                              }`}>
                                {formatUnitQuantity(variant.stock_quantity, rowUnit, language)}
                              </span>

                              {/* Increment / Restock */}
                              <button
                                onClick={() =>
                                  handleOpenRestockModal(variant, product, categoryName, parentCategory, isGauge ? 10 : 1)
                                }
                                className="w-7 h-7 sm:w-6 sm:h-6 rounded-xs bg-[#F2EFE9] text-[#2C241E] hover:bg-[#E5DDCF] active:scale-95 flex items-center justify-center transition-all cursor-pointer touch-manipulation"
                                title={isGauge ? 'Add fabric gauge stock' : 'Add stock unit (+1 pc)'}
                              >
                                <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                              </button>
                            </div>

                            {/* Status Badge */}
                            {isOut ? (
                              <span className="text-[10px] text-[#DC2626] font-semibold flex items-center gap-0.5">
                                {t.statusSoldOut}
                              </span>
                            ) : isLow ? (
                              <span className="text-[10px] text-[#C2410C] font-semibold flex items-center gap-0.5">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                <span>{t.statusLowStock} ({t.unitsThreshold}: {formatUnitQuantity(variant.min_stock_alert, rowUnit, language)})</span>
                              </span>
                            ) : (
                              <span className="text-[10px] text-[#15803D] font-medium flex items-center gap-0.5">
                                {t.statusInStock}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Column 6: Actions */}
                      <td className="py-2.5 px-4 align-middle text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                data-testid={`save-inline-edit-${variant.id}`}
                                onClick={() => saveInlineEdit(variant.id)}
                                className="p-1.5 text-[#15803D] hover:bg-[#15803D]/10 rounded-xs transition-colors cursor-pointer"
                                title="Save"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                data-testid={`cancel-inline-edit-${variant.id}`}
                                onClick={() => setEditingVariantId(null)}
                                className="p-1.5 text-[#8C7A6B] hover:bg-[#F2EFE9] rounded-xs transition-colors cursor-pointer"
                                title="Cancel"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <>
                              {/* + Bill (Add to shared Multi-Item Customer Bill) */}
                              <button
                                type="button"
                                data-testid={`catalog-add-bill-${variant.id}`}
                                onClick={() => handleAddVariantToBill(variant, product, categoryName, parentCategory)}
                                disabled={isOut}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-xs transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
                                  (cartQtyByVariant.get(variant.id) || 0) > 0
                                    ? 'bg-[#065F46] hover:bg-[#047857] text-white'
                                    : 'bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5]'
                                }`}
                                title={language === 'bn' ? 'চলতি ক্রেতার বিলে যোগ করুন' : 'Add to active multi-item bill'}
                              >
                                <ShoppingBag className="w-3 h-3 shrink-0" />
                                <span>
                                  {(cartQtyByVariant.get(variant.id) || 0) > 0
                                    ? language === 'bn'
                                      ? `+ বিল (${formatNumber(cartQtyByVariant.get(variant.id) || 0)})`
                                      : `+ Bill (${cartQtyByVariant.get(variant.id) || 0})`
                                    : language === 'bn'
                                      ? '+ বিল'
                                      : '+ Bill'}
                                </span>
                              </button>

                              {/* বিবরণ (Craftsmanship & Fabric Description) modal trigger */}
                              <button
                                type="button"
                                onClick={() => {
                                  const latestProd = products.find(p => p.id === product.id) || product;
                                  setDescriptionModalData({
                                    product: latestProd,
                                    variant,
                                    categoryName,
                                    parentCategory,
                                    draftDescription: latestProd.description || '',
                                  });
                                }}
                                className="px-2.5 py-1 text-[11px] font-medium bg-[#EFE9DF] hover:bg-[#E5DDCF] text-[#2C241E] rounded-xs transition-colors cursor-pointer"
                                title={language === 'bn' ? 'কাজের বিবরণ ও ফেব্রিকের বৈশিষ্ট্য দেখুন ও সম্পাদনা করুন' : 'View & edit craftsmanship and fabric notes'}
                              >
                                {language === 'bn' ? 'বিবরণ' : 'Details'}
                              </button>

                              {/* Edit Price, Pieces & Alert - Restricted to Owner Admin */}
                              {isOwnerAdmin && (
                                <button
                                  type="button"
                                  data-testid={`edit-variant-btn-${variant.id}`}
                                  onClick={() => {
                                    setEditingVariantId(variant.id);
                                    setEditProductName(product.name);
                                    setEditPrice(variant.price);
                                    setEditWholesalePrice(resolveWholesalePrice(variant, product));
                                    setEditMinAlert(variant.min_stock_alert);
                                    setEditStockQty(variant.stock_quantity);
                                  }}
                                  className="p-1.5 text-[#8C7A6B] hover:text-[#2C241E] hover:bg-[#F2EFE9] rounded-xs transition-colors cursor-pointer"
                                  title={t.editPriceThreshold}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Product Return Action */}
                              <button
                                type="button"
                                onClick={() => handleOpenReturnModal(variant, product, categoryName, parentCategory)}
                                className="p-1.5 text-[#C2410C] hover:bg-[#FFF7ED] rounded-xs transition-colors cursor-pointer"
                                title={t.productReturnBtn}
                                aria-label={t.productReturnBtn}
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>

                              {/* Product Exchange Action */}
                              <button
                                type="button"
                                onClick={() => handleOpenExchangeModal(variant, product, categoryName, parentCategory)}
                                className="p-1.5 text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-xs transition-colors cursor-pointer"
                                title={t.productExchangeBtn}
                                aria-label={t.productExchangeBtn}
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                              </button>

                              {/* Print Tag Shortcut */}
                              <button
                                onClick={() => {
                                  if (onPrintTag) {
                                    onPrintTag(variant.id);
                                  } else {
                                    setActiveTab('tags');
                                  }
                                }}
                                className="p-1.5 text-[#8C7A6B] hover:text-[#2C241E] hover:bg-[#F2EFE9] rounded-xs transition-colors cursor-pointer"
                                title={t.printTagForItem}
                              >
                                <Tag className="w-3.5 h-3.5" />
                              </button>

                              {/* Delete Variant - Restricted to Owner Admin */}
                              {isOwnerAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setVariantToDelete({ variant, product })}
                                  className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#DC2626]/10 rounded-xs transition-colors cursor-pointer"
                                  title={t.deleteVariantTip}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {pagination.variants.hasMore && (
          <div className="px-4 py-3 bg-[#FAF8F5] border-t border-[#E8E2D9] flex items-center justify-between gap-3 text-xs">
            <span className="text-[#6B5E52] tabular-nums">
              {language === 'bn'
                ? `লোড হয়েছে ${formatNumber(variants.length)} টি ভ্যারিয়েন্ট${serverStats.catalog ? ` (মোট ${formatNumber(serverStats.catalog.totalVariants)} টি)` : ''}`
                : `Loaded ${variants.length} variants${serverStats.catalog ? ` of ${serverStats.catalog.totalVariants} total` : ''}`}
            </span>
            <button
              type="button"
              onClick={() => void loadMoreVariants()}
              disabled={pagination.variants.isLoadingMore}
              className="px-4 py-1.5 text-xs font-semibold bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              {pagination.variants.isLoadingMore
                ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                : language === 'bn' ? 'আরও আইটেম লোড করুন' : 'Load More Items'}
            </button>
          </div>
        )}
      </div>
      </AnimatedContent>

      {/* DEFECTED ITEMS TRACKING CARD UNDER STOCK CATALOGUE (Owner Admin Only) */}
      {isOwnerAdmin && (
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div className="bg-[#FFFFFF] border border-[#FECACA] rounded-sm overflow-hidden shadow-xs">
          {/* Card Header */}
          <div className="px-4 sm:px-5 py-4 bg-[#FEF2F2]/70 border-b border-[#FECACA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xs bg-[#DC2626] text-white flex items-center justify-center shrink-0 shadow-2xs">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#7F1D1D]">
                    {language === 'bn' ? 'ত্রুটিযুক্ত পণ্যের তালিকা' : 'Defected Items Directory'}
                  </h2>
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#FEE2E2] text-[#991B1B] border border-[#FCA5A5]">
                    {(() => {
                      let dPiece = 0;
                      let dGauge = 0;
                      defectedItems.forEach(item => {
                        const u = resolveStockUnit({ unit: item.unit, parentCategory: item.parent_category });
                        if (u === 'GAUGE') dGauge = roundStockQuantity(dGauge + item.quantity, true);
                        else dPiece += item.quantity;
                      });
                      if (pagination.defected.hasMore && serverStats.defected) {
                        const serverTotal = serverStats.defected.totalQuantity || 0;
                        if (serverTotal > dPiece + dGauge) {
                          dPiece = Math.max(dPiece, Math.round(serverTotal - dGauge));
                        }
                      }
                      return formatDualUnitTotals(dPiece, dGauge, language);
                    })()}
                  </span>
                </div>
                <p className="text-xs text-[#991B1B]/80 mt-0.5">
                  {language === 'bn'
                    ? 'শনাক্তকৃত সকল ত্রুটিযুক্ত পোশাক ও কাপড়ের বিস্তারিত তালিকা ও বিবরণ'
                    : 'Detailed ledger of all recorded defected garments & fabric rolls'}
                </p>
              </div>
            </div>

            {/* Summary Badges */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="px-3 py-1.5 bg-white border border-[#FECACA] rounded-xs text-xs flex items-center gap-2">
                <span className="text-[#7F1D1D] font-medium">
                  {language === 'bn' ? 'মোট ত্রুটিযুক্ত পরিমাণ:' : 'Total Defected:'}
                </span>
                <span className="font-mono font-bold text-[#DC2626]">
                  {(() => {
                    let dPiece = 0;
                    let dGauge = 0;
                    defectedItems.forEach(item => {
                      const u = resolveStockUnit({ unit: item.unit, parentCategory: item.parent_category });
                      if (u === 'GAUGE') dGauge = roundStockQuantity(dGauge + item.quantity, true);
                      else dPiece += item.quantity;
                    });
                    if (pagination.defected.hasMore && serverStats.defected) {
                      const serverTotal = serverStats.defected.totalQuantity || 0;
                      if (serverTotal > dPiece + dGauge) {
                        dPiece = Math.max(dPiece, Math.round(serverTotal - dGauge));
                      }
                    }
                    return formatDualUnitTotals(dPiece, dGauge, language);
                  })()}
                </span>
              </div>
              <div className="px-3 py-1.5 bg-white border border-[#FECACA] rounded-xs text-xs flex items-center gap-2">
                <span className="text-[#7F1D1D] font-medium">
                  {language === 'bn' ? 'মোট মূল্যমান:' : 'Total Defect Value:'}
                </span>
                <span className="font-mono font-bold text-[#991B1B]">
                  ৳
                  {formatNumber(
                    Math.round(
                      defectedItems.reduce((sum, item) => sum + item.quantity * item.unit_price_bdt, 0)
                    )
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Defected Items Table */}
          {defectedItems.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <PackageCheck className="w-8 h-8 text-[#15803D] mx-auto stroke-[1.5]" />
              <p className="text-xs font-semibold text-[#1F1914]">
                {language === 'bn'
                  ? 'বর্তমানে কোনো ত্রুটিযুক্ত পণ্য তালিকাভুক্ত নেই।'
                  : 'No defected items currently recorded.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF8F5] border-b border-[#E8E2D9] text-[10.5px] uppercase tracking-wider text-[#8C7A6B]">
                    <th className="py-2.5 px-4 font-semibold">
                      {language === 'bn' ? 'তারিখ ও সময়' : 'Date & Time'}
                    </th>
                    <th className="py-2.5 px-4 font-semibold">
                      {t.thSkuBarcode}
                    </th>
                    <th className="py-2.5 px-4 font-semibold">
                      {language === 'bn' ? 'পোশাক ও ক্যাটাগরি' : 'Garment & Lineage'}
                    </th>
                    <th className="py-2.5 px-4 font-semibold">
                      {language === 'bn' ? 'সাইজ ও রঙ' : 'Size & Color'}
                    </th>
                    <th className="py-2.5 px-4 font-semibold">
                      {language === 'bn' ? 'ত্রুটির বিবরণ' : 'Defect Details'}
                    </th>
                    <th className="py-2.5 px-4 font-semibold text-center">
                      {language === 'bn' ? 'পরিমাণ' : 'Quantity'}
                    </th>
                    <th className="py-2.5 px-4 font-semibold text-right">
                      {language === 'bn' ? 'একক মূল্য' : 'Unit Price'}
                    </th>
                    {isOwnerAdmin && (
                      <th className="py-2.5 px-4 font-semibold text-right">
                        {t.thActions}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EBE1]">
                  {defectedItems.map(defect => {
                    const defectUnit = resolveStockUnit({
                      unit: defect.unit,
                      parentCategory: defect.parent_category,
                    });
                    return (
                    <tr key={defect.id} className="hover:bg-[#FEF2F2]/30 transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-[#6B5E52] whitespace-nowrap">
                        {formatDateTime(defect.created_at)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded-2xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#2C241E]">
                          {defect.sku}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#1F1914]">{defect.product_name}</div>
                        <div className="text-[10.5px] text-[#8C7A6B]">
                          {getParentCategoryLabel(defect.parent_category)} › {getSubCategoryLabel(defect.category_name)}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#43372E] bg-[#FAF8F5] px-2 py-0.5 rounded-2xs border border-[#E8E2D9]">
                          <span>{formatVariantSpec(defect.size, defect.color)}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 max-w-[260px]">
                        <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-2xs bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] mb-1">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          <span>{language === 'bn' ? 'ত্রুটিযুক্ত' : 'Defect'}</span>
                        </div>
                        {defect.notes && (
                          <div className="text-[11px] text-[#5A4D41] leading-snug">
                            {defect.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span className="font-mono font-bold text-xs text-[#DC2626] bg-[#FEF2F2] px-2 py-0.5 rounded-2xs border border-[#FECACA]">
                          {formatUnitQuantity(defect.quantity, defectUnit, language)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-[#1F1914] whitespace-nowrap">
                        <BdtPrice amount={defect.unit_price_bdt} />
                      </td>
                      {isOwnerAdmin && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {confirmDeleteDefectId === defect.id ? (
                            <div className="inline-flex items-center gap-1 justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  deleteDefectedItem(defect.id);
                                  setConfirmDeleteDefectId(null);
                                  showActionToast(
                                    language === 'bn'
                                      ? `ত্রুটিযুক্ত পণ্যের রেকর্ড (${defect.sku}) মুছে ফেলা হয়েছে।`
                                      : `Removed defect record (${defect.sku}).`,
                                    'delete'
                                  );
                                }}
                                className="px-2 py-1 text-[10px] font-semibold bg-[#DC2626] text-white rounded-2xs hover:bg-[#B91C1C] cursor-pointer"
                              >
                                {language === 'bn' ? 'নিশ্চিত' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDefectId(null)}
                                className="px-2 py-1 text-[10px] font-medium bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] rounded-2xs cursor-pointer"
                              >
                                {language === 'bn' ? 'বাতিল' : 'Cancel'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDefectId(defect.id)}
                              className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors cursor-pointer"
                              title={language === 'bn' ? 'ত্রুটিযুক্ত রেকর্ড মুছুন' : 'Remove Defect Record'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {pagination.defected.hasMore && (
            <div className="px-4 py-3 bg-[#FEF2F2]/50 border-t border-[#FECACA] flex justify-center">
              <button
                type="button"
                onClick={() => void loadMoreDefectedItems()}
                disabled={pagination.defected.isLoadingMore}
                className="px-4 py-1.5 text-xs font-semibold bg-white hover:bg-[#FEF2F2] text-[#7F1D1D] border border-[#FCA5A5] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {pagination.defected.isLoadingMore
                  ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                  : language === 'bn' ? 'আরও ত্রুটিযুক্ত রেকর্ড দেখুন' : 'Load More Defected Items'}
              </button>
            </div>
          )}
        </div>
      </AnimatedContent>
      )}

      {/* MODAL 1: POINT OF SALE & BILLING RECEIPT CONFIRMATION MODAL */}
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

      {/* MODAL 2: IN-APP PERMANENT DELETION CONFIRMATION */}
      {variantToDelete && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-[#FAF8F5] border border-[#FECACA] rounded-sm max-w-md w-full p-4 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-[#FEE2E2] pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-sm bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center border border-[#FECACA]">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                    {t.deleteModalTitle}
                  </h3>
                  <div className="flex items-center gap-2 mt-0.5 text-xs text-[#5A4D41]">
                    <span className="font-mono bg-[#EFE9DF] px-1.5 py-0.5 rounded-2xs font-semibold text-[#2C241E]">
                      {variantToDelete.variant.sku}
                    </span>
                    <span>·</span>
                    <span>{formatVariantSpec(variantToDelete.variant.size, variantToDelete.variant.color, ' / ')}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVariantToDelete(null)}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#5A4D41] leading-relaxed">
              {t.deleteModalSub(variantToDelete.variant.sku, variantToDelete.product.name)}
            </p>

            <div className="p-3 bg-[#FEF2F2] rounded-xs border border-[#FECACA] flex items-center gap-2 text-xs text-[#991B1B]">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#DC2626]" />
              <span>{language === 'bn' ? 'সতর্কতা: একবার মুছে ফেললে এই আইটেমের সকল রেকর্ড চিরতরে মুছে যাবে।' : 'Warning: This cannot be undone and deletes this variant from the inventory catalog.'}</span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E2D9]">
              <button
                type="button"
                onClick={() => setVariantToDelete(null)}
                className="px-4 py-2.5 min-h-[44px] text-xs font-medium text-[#5A4D41] hover:bg-[#EFE9DF] rounded-sm transition-colors cursor-pointer"
              >
                {t.cancelAction}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2.5 min-h-[44px] text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] active:scale-[0.99] rounded-sm transition-colors shadow-xs cursor-pointer"
              >
                {t.deleteConfirmBtn}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 3: STOCKROOM INTAKE & CONSIGNMENT RESTOCK CONFIRMATION MODAL */}
      <RestockConfirmationModal
        isOpen={isRestockModalOpen}
        onClose={() => {
          setIsRestockModalOpen(false);
          setPendingRestockItem(null);
        }}
        item={pendingRestockItem}
        initialAmount={initialRestockQty}
        onConfirmRestock={handleConfirmRestockFromModal}
      />

      {/* MODAL 3B: PRODUCT RETURN CONFIRMATION MODAL */}
      <ReturnConfirmationModal
        isOpen={isReturnModalOpen}
        onClose={() => {
          setIsReturnModalOpen(false);
          setPendingReturnItem(null);
        }}
        item={pendingReturnItem}
        onConfirmReturn={handleConfirmReturnFromModal}
      />

      {/* MODAL 3C: ONE-STEP PRODUCT EXCHANGE CONFIRMATION MODAL */}
      <ExchangeConfirmationModal
        isOpen={isExchangeModalOpen}
        onClose={() => {
          setIsExchangeModalOpen(false);
          setPendingExchangeItem(null);
        }}
        item={pendingExchangeItem}
        onConfirmExchange={handleConfirmExchangeFromModal}
      />

      {/* MODAL 4: CRAFTSMANSHIP & FABRIC DESCRIPTION (বিবরণ) POPUP (READ-ONLY FOR STAFF, EDITABLE FOR OWNER ADMIN) */}
      {descriptionModalData && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn no-print"
          onClick={() => setDescriptionModalData(null)}
        >
          <div
            className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-[#E8E2D9] pb-3">
              <div>
                <span className="text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B]">
                  {getParentCategoryLabel(descriptionModalData.parentCategory)} › {getSubCategoryLabel(descriptionModalData.categoryName)}
                </span>
                <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914] mt-0.5">
                  {descriptionModalData.product.name}
                </h3>
                <div className="flex items-center gap-2 mt-1 text-xs text-[#6B5E52]">
                  <span className="font-mono bg-[#EFE9DF] px-1.5 py-0.5 rounded-2xs font-semibold text-[#2C241E]">
                    {descriptionModalData.variant.sku}
                  </span>
                  <span>·</span>
                  <span>{formatVariantSpec(descriptionModalData.variant.size, descriptionModalData.variant.color, ' / ')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDescriptionModalData(null)}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1.5 cursor-pointer"
                title={t.cancelBtn}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isOwnerAdmin ? (
              <form
                onSubmit={e => {
                  e.preventDefault();
                  const cleanDesc = descriptionModalData.draftDescription.trim();
                  updateProduct(descriptionModalData.product.id, { description: cleanDesc });
                  showActionToast(
                    language === 'bn'
                      ? `"${descriptionModalData.product.name}"-এর কাজের বিবরণ ও ফেব্রিকের বৈশিষ্ট্য সংরক্ষিত হয়েছে।`
                      : `Updated description for "${descriptionModalData.product.name}".`,
                    'info'
                  );
                  setDescriptionModalData(null);
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#43372E]">
                    {t.descLabel}
                  </label>
                  <textarea
                    rows={4}
                    value={descriptionModalData.draftDescription}
                    onChange={e =>
                      setDescriptionModalData(prev =>
                        prev ? { ...prev, draftDescription: e.target.value } : null
                      )
                    }
                    placeholder={t.descPlaceholder}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#DDD3C4] rounded-sm text-[#1F1914] placeholder-[#A89A8D] focus:outline-none focus:border-[#2C241E] leading-relaxed"
                    autoFocus
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E2D9]">
                  <button
                    type="button"
                    onClick={() => setDescriptionModalData(null)}
                    className="px-3.5 py-2 min-h-[40px] text-xs font-medium text-[#5A4D41] hover:bg-[#EFE9DF] rounded-sm transition-colors cursor-pointer"
                  >
                    {t.cancelBtn}
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm transition-colors shadow-xs cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'সংরক্ষণ করুন' : 'Save Description'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-[#43372E]">{t.descLabel}</div>
                  <div className="w-full px-3.5 py-3 text-xs bg-white border border-[#E8E2D9] rounded-sm text-[#2C241E] leading-relaxed whitespace-pre-wrap min-h-[84px]">
                    {descriptionModalData.draftDescription.trim() ||
                      (language === 'bn'
                        ? 'এই পোশাকটির কোনো অতিরিক্ত বিবরণ যুক্ত করা হয়নি।'
                        : 'No additional craftsmanship or fabric notes recorded for this garment.')}
                  </div>
                </div>
                <div className="flex justify-end pt-2 border-t border-[#E8E2D9]">
                  <button
                    type="button"
                    onClick={() => setDescriptionModalData(null)}
                    className="px-4 py-2 min-h-[42px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm transition-colors cursor-pointer"
                  >
                    {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 5: OWNER-ONLY EDIT VARIANT CONFIRMATION POPUP */}
      {isOwnerAdmin && pendingEditConfirm && typeof document !== 'undefined' && createPortal(
        <div
          data-testid="edit-variant-confirm-modal"
          className="fixed inset-0 z-[10000] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn no-print"
          onClick={() => setPendingEditConfirm(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md w-full p-5 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-[#E8E2D9] pb-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-sm bg-[#2C241E] text-[#D4AF37] flex items-center justify-center shrink-0">
                  <Edit3 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                    {language === 'bn' ? 'পরিবর্তন সংরক্ষণ নিশ্চিত করুন' : 'Confirm Product Changes'}
                  </h3>
                  <div className="flex items-center gap-1.5 mt-0.5 text-xs text-[#5A4D41]">
                    <span className="font-semibold text-[#1F1914]">{pendingEditConfirm.product.name}</span>
                    <span>·</span>
                    <span className="font-mono bg-[#EFE9DF] px-1.5 py-0.5 rounded-2xs font-semibold text-[#2C241E]">
                      {pendingEditConfirm.variant.sku}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingEditConfirm(null)}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              {pendingEditConfirm.nextProductName !== pendingEditConfirm.prevProductName && (
                <div className="p-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xs space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-[#1E40AF] shrink-0">
                      {language === 'bn' ? 'পোশাকের নাম' : 'Product Name'}
                    </span>
                    <span className="font-semibold text-[#1F1914] text-right break-words">
                      <span className="line-through text-[#6B5E52] font-normal">
                        {pendingEditConfirm.prevProductName}
                      </span>{' '}
                      → {pendingEditConfirm.nextProductName}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#1E3A8A] leading-snug">
                    {pendingEditConfirm.siblingVariantCount > 1
                      ? language === 'bn'
                        ? `এই ডিজাইনের ${formatNumber(pendingEditConfirm.siblingVariantCount)}টি সাইজ/রঙ ভ্যারিয়েন্ট, প্রিন্টযোগ্য ট্যাগ ও চলতি POS বিলে নতুন নাম দেখাবে। SKU, পিস বারকোড (U-XXXXXX) এবং পুরনো বিক্রয়/বাকি রসিদ অপরিবর্তিত থাকবে।`
                        : `Updates all ${pendingEditConfirm.siblingVariantCount} size/color variants, new barcode tags, and active POS cart. SKUs, Piece UIDs (U-XXXXXX), and past receipts/dues stay untouched.`
                      : language === 'bn'
                        ? 'লাইভ ক্যাটালগ, প্রিন্টযোগ্য ট্যাগ ও চলতি POS বিলে নতুন নাম দেখাবে। SKU, পিস বারকোড (U-XXXXXX) এবং পুরনো রসিদ অপরিবর্তিত থাকবে।'
                        : 'Updates live catalog, new barcode tags, and active POS cart. SKUs, Piece UIDs (U-XXXXXX), and past receipts/dues stay untouched.'}
                  </p>
                  {pendingEditConfirm.hasDuplicateProductName && (
                    <p className="text-[11px] text-[#B45309] font-medium">
                      {language === 'bn'
                        ? 'সতর্কতা: একই সাব-ক্যাটাগরিতে এই নামে আরেকটি পোশাক রয়েছে (SKU আলাদা থাকবে)।'
                        : 'Note: Another product in this sub-category already uses this name (SKUs remain separate).'}
                    </p>
                  )}
                </div>
              )}

              {pendingEditConfirm.nextStockQty !== pendingEditConfirm.prevStockQty && (
                <div className="p-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#92400E]">
                      {pendingEditConfirm.unit === 'GAUGE'
                        ? language === 'bn'
                          ? 'স্টক পরিমাণ (গজ)'
                          : 'Stock Quantity (Gauge)'
                        : language === 'bn'
                          ? 'স্টক পরিমাণ (পিস)'
                          : 'Stock Pieces'}
                    </span>
                    <span className="font-mono font-bold text-[#1F1914] tabular-nums">
                      {formatUnitQuantity(pendingEditConfirm.prevStockQty, pendingEditConfirm.unit, language)} →{' '}
                      {formatUnitQuantity(pendingEditConfirm.nextStockQty, pendingEditConfirm.unit, language)}{' '}
                      <span
                        className={
                          pendingEditConfirm.nextStockQty > pendingEditConfirm.prevStockQty
                            ? 'text-[#15803D]'
                            : 'text-[#DC2626]'
                        }
                      >
                        ({pendingEditConfirm.nextStockQty > pendingEditConfirm.prevStockQty ? '+' : '-'}
                        {formatUnitQuantity(
                          Math.abs(pendingEditConfirm.nextStockQty - pendingEditConfirm.prevStockQty),
                          pendingEditConfirm.unit,
                          language
                        )}
                        )
                      </span>
                    </span>
                  </div>
                  <p className="text-[11px] text-[#92400E]">
                    {language === 'bn'
                      ? 'এটি স্টক ইতিহাসে ম্যানুয়াল সমন্বয় (Manual Adjustment) হিসেবে যুক্ত হবে।'
                      : 'This change will be logged as a Manual Adjustment in Stock History.'}
                  </p>
                </div>
              )}

              {pendingEditConfirm.nextPrice !== pendingEditConfirm.prevPrice && (
                <div className="p-2.5 bg-white border border-[#E8E2D9] rounded-xs flex items-center justify-between">
                  <span className="font-medium text-[#5A4D41]">{t.retailPriceShort}</span>
                  <span className="font-mono font-bold text-[#1F1914] tabular-nums">
                    ৳{formatNumber(pendingEditConfirm.prevPrice)} → ৳{formatNumber(pendingEditConfirm.nextPrice)}
                    {pendingEditConfirm.unit === 'GAUGE' ? getPerUnitSuffix('GAUGE', language) : ''}
                  </span>
                </div>
              )}

              {pendingEditConfirm.nextWholesalePrice !== pendingEditConfirm.prevWholesalePrice && (
                <div className="p-2.5 bg-white border border-[#E8E2D9] rounded-xs flex items-center justify-between">
                  <span className="font-medium text-[#78350F]">{t.wholesalePriceShort}</span>
                  <span className="font-mono font-bold text-[#78350F] tabular-nums">
                    ৳{formatNumber(pendingEditConfirm.prevWholesalePrice)} → ৳{formatNumber(pendingEditConfirm.nextWholesalePrice)}
                    {pendingEditConfirm.unit === 'GAUGE' ? getPerUnitSuffix('GAUGE', language) : ''}
                  </span>
                </div>
              )}

              {pendingEditConfirm.nextMinAlert !== pendingEditConfirm.prevMinAlert && (
                <div className="p-2.5 bg-white border border-[#E8E2D9] rounded-xs flex items-center justify-between">
                  <span className="font-medium text-[#5A4D41]">
                    {language === 'bn' ? 'কম স্টক অ্যালার্ট সীমা' : 'Low Stock Alert Threshold'}
                  </span>
                  <span className="font-mono font-bold text-[#1F1914] tabular-nums">
                    {formatUnitQuantity(pendingEditConfirm.prevMinAlert, pendingEditConfirm.unit, language)} →{' '}
                    {formatUnitQuantity(pendingEditConfirm.nextMinAlert, pendingEditConfirm.unit, language)}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E2D9]">
              <button
                type="button"
                data-testid="edit-variant-cancel-btn"
                onClick={() => setPendingEditConfirm(null)}
                className="px-4 py-2 min-h-[40px] text-xs font-medium text-[#5A4D41] hover:bg-[#EFE9DF] rounded-sm transition-colors cursor-pointer"
              >
                {language === 'bn' ? 'ফিরে যান' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="edit-variant-confirm-btn"
                onClick={handleConfirmSaveEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-[#FAF8F5] bg-[#15803D] hover:bg-[#166534] rounded-sm transition-colors shadow-xs cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{language === 'bn' ? 'হ্যাঁ, সংরক্ষণ করুন' : 'Confirm & Save'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* FLOATING ACTION NOTIFICATION TOAST (Confirms action feedback and prevents uncertainty) */}
      {actionAlertToast && (
        <div className="fixed bottom-6 right-6 z-50 animate-slideUp flex items-center gap-3 px-4 py-3 bg-[#1F1914] text-[#FAF8F5] rounded-md shadow-2xl border border-[#43372E] max-w-md">
          <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${
            actionAlertToast.type === 'delete' ? 'bg-[#EF4444]' : actionAlertToast.type === 'info' ? 'bg-[#3B82F6]' : 'bg-[#10B981]'
          }`} />
          <p className="text-xs font-medium leading-relaxed flex-1">
            {actionAlertToast.message}
          </p>
          <button 
            onClick={() => setActionAlertToast(null)}
            className="text-[#A89A8D] hover:text-[#FAF8F5] p-1 transition-colors cursor-pointer"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
