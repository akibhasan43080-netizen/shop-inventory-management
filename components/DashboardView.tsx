import React, { useMemo, useState, useEffect } from 'react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { formatDateTime } from '../utils/formatters';
import { calculateAnalytics, getTimeframeBounds, isTimestampInTimeframe } from '../utils/analytics';
import {
  computePeriodFinancials,
  formatCompactRemainingIncomeSubtext,
  isDueCollectionDrawerTransaction,
} from '../utils/ledger';
import { exportStaffDrawerExpensesReport } from '../utils/staffDrawerReport';
import { formatAuditNoteForDisplay } from '../utils/auditNotes';
import { BdtPrice } from './BdtPrice';
import AnimatedContent from './AnimatedContent';
import { toBanglaDigits } from '../i18n/translations';
import { ActiveTab } from './Sidebar';
import { ParentCategory } from '../types/inventory';
import { getParentCategoryLabel as resolveParentCategoryLabel, getSubCategoryLabel } from '../utils/categories';
import {
  formatDualUnitTotals,
  formatSignedUnitQuantity,
  formatUnitQuantity,
  getUnitForParentCategory,
  getUnitLabel,
  resolveStockUnit,
  roundStockQuantity,
} from '../utils/units';
import { useAuth } from '../context/AuthContext';
import { 
  Package, 
  Layers, 
  AlertTriangle, 
  TrendingUp, 
  ArrowUpRight, 
  ArrowDownRight, 
  Plus, 
  QrCode, 
  ChevronRight, 
  Sparkles, 
  CheckCircle2,
  Tag,
  BookOpen,
  Wallet,
  Search,
  Receipt,
  User,
  History,
  X,
  Download,
  ArrowLeftRight
} from 'lucide-react';
import {
  AuditLogDetailModal,
  EnrichedAuditLogData,
  enrichAuditLog,
  matchesThoroughAuditSearch,
} from './AuditLogDetailModal';
import { GlobalSearchModal } from './GlobalSearchModal';

interface DashboardViewProps {
  setActiveTab: (tab: ActiveTab) => void;
  onQuickRestock: (variantId: string) => void;
  onPrintTag?: (variantId: string) => void;
  onViewCatalog?: (variantId: string) => void;
  onFilterCatalog?: (parentCategory: 'ALL' | ParentCategory, subCategoryId?: string) => void;
  onOpenSpecialCustomer?: (customerId: string) => void;
  onOpenGeneralCustomerSearch?: (searchQuery: string) => void;
  onOpenDueRecord?: (dueId: string, searchQuery: string) => void;
  onOpenAuditTrail?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ 
  setActiveTab, 
  onQuickRestock,
  onPrintTag,
  onViewCatalog,
  onFilterCatalog,
  onOpenSpecialCustomer,
  onOpenGeneralCustomerSearch,
  onOpenDueRecord,
  onOpenAuditTrail,
}) => {
  const {
    metrics,
    products,
    variants,
    categories,
    logs,
    dues,
    dueMetrics,
    drawerTransactions,
    cashDrawerBalance,
    specialCustomers,
    generalCustomerSales,
    setIsCashDrawerOpen,
    pagination,
    loadMoreLogs,
    searchLogsFirestore,
    ensureLogsLoadedForRange,
    isCloudSynced,
  } = useInventory();
  const { language, t, formatNumber } = useLanguage();
  const { isOwnerAdmin, isStaff, hasFirebaseSession } = useAuth();

  const [auditSearchQuery, setAuditSearchQuery] = useState('');
  const debouncedAuditSearch = useDebounce(auditSearchQuery, SEARCH_DEBOUNCE_MS);
  const [selectedAuditLog, setSelectedAuditLog] = useState<EnrichedAuditLogData | null>(null);
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [staffReportToast, setStaffReportToast] = useState<string | null>(null);

  useEffect(() => {
    const term = debouncedAuditSearch.trim();
    if (!term || isStaff) return;
    void searchLogsFirestore(term).catch(() => {});
  }, [debouncedAuditSearch, isStaff, searchLogsFirestore]);

  const needsTodayRangeHydration =
    pagination.logs.hasMore || pagination.drawer.hasMore || pagination.dues.hasMore;
  useEffect(() => {
    if (!hasFirebaseSession || !isCloudSynced || !needsTodayRangeHydration) return;
    const todayStartIso = getTimeframeBounds('today').start.toISOString();
    void ensureLogsLoadedForRange(todayStartIso);
  }, [hasFirebaseSession, isCloudSynced, needsTodayRangeHydration, ensureLogsLoadedForRange]);

  const handleDownloadStaffDrawerExpenseReport = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const result = exportStaffDrawerExpensesReport({
      logs,
      variants,
      products,
      drawerTransactions,
      dues,
      language,
    });
    const msg =
      language === 'bn'
        ? `স্টাফ রিপোর্ট (বিক্রয় আয়: ৳${formatNumber(result.salesRevenueBDT ?? 0)} · ড্রয়ার ব্যয়: ৳${formatNumber(result.totalAmountBDT)} · অবশিষ্ট আয়: ৳${formatNumber(result.remainingIncomeBDT ?? 0)}) ডাউনলোড হয়েছে।`
        : `Staff Report (Sales: ৳${(result.salesRevenueBDT ?? 0).toLocaleString()} · Expense: ৳${result.totalAmountBDT.toLocaleString()} · Remaining: ৳${(result.remainingIncomeBDT ?? 0).toLocaleString()}) downloaded.`;
    setStaffReportToast(msg);
    setTimeout(() => {
      setStaffReportToast(prev => (prev === msg ? null : prev));
    }, 3600);
  };

  // Keyboard shortcut Ctrl+K / Cmd+K to launch Global Search
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsGlobalSearchOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const enrichedDashboardLogs = useMemo(() => {
    return logs.map(log =>
      enrichAuditLog(
        log,
        variants,
        products,
        categories,
        dues,
        drawerTransactions,
        specialCustomers,
        generalCustomerSales
      )
    );
  }, [logs, variants, products, categories, dues, drawerTransactions, specialCustomers, generalCustomerSales]);

  const filteredDashboardLogs = useMemo(() => {
    if (!auditSearchQuery.trim()) return enrichedDashboardLogs;
    return enrichedDashboardLogs.filter(item =>
      matchesThoroughAuditSearch(item, auditSearchQuery)
    );
  }, [enrichedDashboardLogs, auditSearchQuery]);

  // Floor staff & daily financials: Daily Sales Revenue + Exact Local-Day Net Cash Flow (unpaid dues excluded until collected)
  const todayFinancials = useMemo(() => {
    const todaySummary = calculateAnalytics(
      logs,
      variants,
      products,
      categories,
      'today',
      dues,
      undefined,
      undefined,
      drawerTransactions,
      specialCustomers
    );
    const fin = computePeriodFinancials({
      analyticsSummary: todaySummary,
      drawerTransactions,
      dues,
      timeframe: 'today',
    });

    const drawerExpenseCount = (drawerTransactions || []).filter(
      tx =>
        tx.type === 'EXPENSE' &&
        !isDueCollectionDrawerTransaction(tx) &&
        isTimestampInTimeframe(tx.created_at, 'today')
    ).length;

    return {
      salesRevenueBDT: todaySummary.totalRevenueBDT,
      salesUnits: todaySummary.grossUnitsSold,
      salesPieceUnits: todaySummary.totalPieceUnitsSold ?? todaySummary.grossUnitsSold,
      salesGaugeUnits: todaySummary.totalGaugeUnitsSold ?? 0,
      saleTimeDueIssuedBDT: fin.saleTimeDueIssuedBDT,
      samePeriodDueCollectedBDT: fin.samePeriodDueCollectedBDT,
      samePeriodReturnDueWaivedBDT: fin.samePeriodReturnDueWaivedBDT,
      periodUnpaidDueBDT: fin.periodUnpaidDueBDT,
      extraDrawerIncomeBDT: fin.extraDrawerIncomeBDT,
      drawerIncome: fin.drawerIncomeBDT,
      drawerExpense: fin.drawerExpenseBDT,
      drawerExpenseBDT: fin.drawerExpenseBDT,
      drawerExpenseCount,
      netDrawerFlow: fin.netDrawerFlowBDT,
      pureProfitBDT: fin.pureProfitBDT,
    };
  }, [logs, variants, products, categories, dues, drawerTransactions]);

  const getParentCategoryLabel = (cat: ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  const getSubCategoryName = (name: string) =>
    getSubCategoryLabel(name, language);

  // Find all low-stock variants with 5-tier lineage
  const lowStockItems = useMemo(() => {
    return variants
      .filter(v => v.stock_quantity <= v.min_stock_alert)
      .map(v => {
        const prod = products.find(p => p.id === v.product_id);
        const cat = categories.find(c => c.id === prod?.category_id);
        return {
          ...v,
          productName: prod ? prod.name : 'Unknown Product',
          categoryName: cat ? cat.name : 'General',
          parentCategory: (prod?.parent_category || cat?.parent_category || 'MALE') as ParentCategory,
        };
      })
      .sort((a, b) => a.stock_quantity - b.stock_quantity);
  }, [variants, products, categories]);

  // Demographic & Sub-Category distribution
  const subCategoryStats = useMemo(() => {
    return categories.map(cat => {
      const catUnit = getUnitForParentCategory(cat.parent_category);
      const catProducts = products.filter(p => p.category_id === cat.id);
      const prodIds = new Set(catProducts.map(p => p.id));
      const catVariants = variants.filter(v => prodIds.has(v.product_id));
      const totalUnits = roundStockQuantity(
        catVariants.reduce((sum, v) => sum + v.stock_quantity, 0),
        catUnit === 'GAUGE'
      );
      const totalValue = catVariants.reduce((sum, v) => sum + v.stock_quantity * v.price, 0);
      return {
        ...cat,
        unit: catUnit,
        styleCount: catProducts.length,
        totalUnits,
        totalValue,
      };
    });
  }, [categories, products, variants]);

  // Demographic summary stats with percentage (by retail valuation so pcs and gauge never mix), units, styles, and value
  const demographicStats = useMemo(() => {
    const list: Array<{ 
      category: ParentCategory; 
      label: string; 
      styles: number; 
      units: number; 
      value: number;
      pct: number;
      dotColor: string;
    }> = [
      { category: 'MALE', label: t.maleUnitsLabel, styles: 0, units: 0, value: 0, pct: 0, dotColor: '#2C241E' },
      { category: 'FEMALE', label: t.femaleUnitsLabel, styles: 0, units: 0, value: 0, pct: 0, dotColor: '#8C7A6B' },
      { category: 'BOYS', label: t.boysUnitsLabel, styles: 0, units: 0, value: 0, pct: 0, dotColor: '#5A6D7E' },
      { category: 'GIRLS', label: t.girlsUnitsLabel, styles: 0, units: 0, value: 0, pct: 0, dotColor: '#B67B6E' },
      { category: 'KIDS', label: t.kidsUnitsLabel, styles: 0, units: 0, value: 0, pct: 0, dotColor: '#C5B8A5' },
      { category: 'FABRIC', label: resolveParentCategoryLabel('FABRIC', language), styles: 0, units: 0, value: 0, pct: 0, dotColor: '#644A32' },
    ];

    products.forEach(p => {
      const parent = p.parent_category || 'MALE';
      const target = list.find(item => item.category === parent);
      if (target) target.styles++;
    });

    variants.forEach(v => {
      const p = products.find(prod => prod.id === v.product_id);
      const parent = p?.parent_category || 'MALE';
      const target = list.find(item => item.category === parent);
      if (target) {
        target.units = roundStockQuantity(target.units + v.stock_quantity, parent === 'FABRIC');
        target.value += v.stock_quantity * v.price;
      }
    });

    const totalVal = list.reduce((sum, item) => sum + item.value, 0);
    if (totalVal <= 0) {
      list.forEach(item => {
        item.pct = 0;
      });
      return list;
    }

    let cumulative = 0;
    list.forEach((item, index) => {
      if (index === list.length - 1) {
        item.pct = Math.max(0, 100 - cumulative);
      } else {
        item.pct = Math.round((item.value / totalVal) * 100);
        cumulative += item.pct;
      }
    });

    return list;
  }, [products, variants, t, language]);

  // 4-Level Real-time Hierarchy Stats
  const hierarchyStats = useMemo(() => {
    const parentCategories = new Set<string>();
    categories.forEach(c => {
      if (c.parent_category) parentCategories.add(c.parent_category);
    });
    // Demographic & Product Categories (Male, Female, Boys, Girls, Kids, Fabric)
    const categoriesCount = Math.max(parentCategories.size, 6);
    const subCategoriesCount = categories.length;
    const productDesignsCount = products.length;
    const productTypesCount = variants.length;

    return {
      categoriesCount,
      subCategoriesCount,
      productDesignsCount,
      productTypesCount,
    };
  }, [categories, products, variants]);

  return (
    <div className="space-y-5 sm:space-y-7 animate-fadeIn pb-8 sm:pb-12">
      {/* Editorial Header */}
      <AnimatedContent distance={20} duration={0.6} ease="power2.out" trigger="mount">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3.5 pb-3 border-b border-[#E8E2D9]">
          <div>
            <span className="text-[11px] uppercase tracking-widest text-[#8C7A6B] font-medium">
              {t.dashboardKicker}
            </span>
            <h1 className="font-serif-luxury text-2xl sm:text-4xl font-bold text-[#1F1914] mt-0.5 leading-tight">
              {t.dashboardTitle}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setIsGlobalSearchOpen(true)}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] rounded-sm transition-colors border border-[#DDD3C4] shadow-2xs min-h-[44px] sm:min-h-[38px] cursor-pointer"
              title={language === 'bn' ? 'সম্পূর্ণ অ্যাপে সার্চ করুন (Ctrl+K)' : 'Global Search across entire store (Ctrl+K)'}
            >
              <Search className="w-3.5 h-3.5 text-[#644A32]" />
              <span>{language === 'bn' ? 'সার্চ' : 'Search'}</span>
            </button>
            <button
              onClick={() => setActiveTab('matrix')}
              className={`flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-medium rounded-sm transition-colors min-h-[44px] sm:min-h-[38px] cursor-pointer ${
                isStaff
                  ? 'text-[#2C241E] bg-[#EFE9DF] hover:bg-[#E5DDCF] border border-[#DDD3C4]'
                  : 'text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] shadow-xs'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.newProductMatrixBtn}</span>
            </button>
            <button
              onClick={() => setActiveTab('scanner')}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold rounded-sm transition-colors min-h-[44px] sm:min-h-[38px] cursor-pointer ${
                isStaff
                  ? 'text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] shadow-xs'
                  : 'text-[#2C241E] bg-[#EFE9DF] hover:bg-[#E5DDCF] border border-[#DDD3C4]'
              }`}
            >
              <QrCode className="w-4 h-4" />
              <span>{t.openScannerBtn}</span>
            </button>
            {isOwnerAdmin && onOpenAuditTrail && (
              <button
                type="button"
                onClick={onOpenAuditTrail}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] rounded-sm transition-colors border border-[#DDD3C4] shadow-2xs min-h-[44px] sm:min-h-[38px] cursor-pointer"
                title={language === 'bn' ? 'হিসাব নিকাশে স্টক পরিবর্তন হিস্ট্রি দেখুন' : 'Open Audit Trail Log in Analytics'}
              >
                <History className="w-3.5 h-3.5 text-[#644A32]" />
                <span>{t.auditLogSectionTitle}</span>
              </button>
            )}
          </div>
        </div>
      </AnimatedContent>

      {/* Floor Staff Counter Quick-Actions Bar (Optimized for fast mobile & counter sales) */}
      {isStaff && (
        <AnimatedContent distance={16} duration={0.5} ease="power2.out" trigger="mount">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('scanner')}
              className="flex items-center gap-2.5 p-3 min-h-[52px] bg-[#2C241E] hover:bg-[#43372E] active:scale-[0.99] text-[#FAF8F5] rounded-sm border border-[#2C241E] transition-all cursor-pointer text-left shadow-xs"
            >
              <QrCode className="w-4 h-4 text-[#E2D4C3] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{t.navScanner}</div>
                <div className="text-[10.5px] text-[#C5B8A5] truncate">
                  {language === 'bn' ? 'বিক্রয় ও রিটার্ন' : 'Sell & Return'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              className="flex items-center gap-2.5 p-3 min-h-[52px] bg-[#FFFFFF] hover:bg-[#FAF8F5] active:scale-[0.99] text-[#1F1914] rounded-sm border border-[#DDD3C4] transition-all cursor-pointer text-left shadow-2xs"
            >
              <Package className="w-4 h-4 text-[#644A32] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{t.navInventory}</div>
                <div className="text-[10.5px] text-[#8C7A6B] truncate">
                  {formatDualUnitTotals(
                    metrics.totalPieceUnits ?? metrics.totalPhysicalUnits,
                    metrics.totalGaugeUnits ?? 0,
                    language
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('dues')}
              className="flex items-center gap-2.5 p-3 min-h-[52px] bg-[#FFFFFF] hover:bg-[#FAF8F5] active:scale-[0.99] text-[#1F1914] rounded-sm border border-[#DDD3C4] transition-all cursor-pointer text-left shadow-2xs"
            >
              <BookOpen className="w-4 h-4 text-[#C2410C] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">
                  {language === 'bn' ? 'বাকি খাতা' : 'Due Tracker'}
                </div>
                <div className="text-[10.5px] text-[#8C7A6B] truncate">
                  {formatNumber(dueMetrics.activeAccountsCount)} {language === 'bn' ? 'চলমান' : 'active'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setIsCashDrawerOpen(true)}
              className="flex items-center gap-2.5 p-3 min-h-[52px] bg-[#FAF8F5] hover:bg-[#EFE9DF] active:scale-[0.99] text-[#1F1914] rounded-sm border border-[#DDD3C4] transition-all cursor-pointer text-left shadow-2xs"
            >
              <Wallet className="w-4 h-4 text-[#15803D] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{t.cashDrawerBtn}</div>
                <div className="text-[10.5px] text-[#8C7A6B] font-mono truncate">
                  {language === 'bn'
                    ? `ব্যালেন্স: ৳${formatNumber(Math.round(cashDrawerBalance.cashBalanceBDT).toLocaleString('en-US'))}`
                    : `Balance: ৳${formatNumber(Math.round(cashDrawerBalance.cashBalanceBDT).toLocaleString('en-US'))}`}
                </div>
              </div>
            </button>
          </div>
        </AnimatedContent>
      )}

      {/* 4 Summary Cards */}
      <AnimatedContent 
        distance={25} 
        duration={0.7} 
        ease="power3.out" 
        stagger={0.08} 
        trigger="mount"
        delay={0.08}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        {/* 4-Level Real-Time Hierarchy Card */}
        <div 
          onClick={() => setActiveTab('inventory')}
          className="bg-[#FFFFFF] border border-[#E8E2D9] hover:border-[#C5B8A5] p-4 rounded-sm shadow-xs transition-all flex flex-col justify-between cursor-pointer group"
          title={t.viewHierarchyDetails}
        >
          <div>
            {/* Header: Title + Live Realtime Indicator */}
            <div className="flex items-center justify-between text-xs font-medium mb-2.5">
              <div className="flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-[#8C7A6B] group-hover:text-[#2C241E] transition-colors" />
                <span className="font-semibold uppercase tracking-wider text-[11px] text-[#2C241E]">
                  {t.catalogStructureCardTitle}
                </span>
              </div>
            </div>

            {/* 4 Hierarchy Levels: Simple, intuitive flow for beginners */}
            <div className="space-y-1">
              {/* Level 1: Category */}
              <div className="flex items-center justify-between text-xs py-1 px-2 rounded-xs bg-[#FAF8F5] border border-[#F0EBE1] group-hover:bg-[#F5EFEB] transition-colors">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-4 h-4 rounded-full bg-[#2C241E] text-[#FAF8F5] text-[10px] font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <div className="truncate">
                    <span className="font-medium text-[#1F1914] text-[11.5px]">{t.lvl1Title}</span>
                  </div>
                </div>
                <span className="font-mono font-bold text-xs text-[#1F1914] bg-[#FFFFFF] px-1.5 py-0.5 rounded border border-[#E8E2D9] shrink-0 ml-1">
                  {formatNumber(hierarchyStats.categoriesCount)}
                </span>
              </div>

              {/* Connector */}
              <div className="flex justify-start pl-3.5 -my-0.5 text-[#C5B8A5]">
                <span className="text-[9px] leading-none">↓</span>
              </div>

              {/* Level 2: Sub-Category */}
              <div className="flex items-center justify-between text-xs py-1 px-2 rounded-xs bg-[#FAF8F5] border border-[#F0EBE1] group-hover:bg-[#F5EFEB] transition-colors">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-4 h-4 rounded-full bg-[#43372E] text-[#FAF8F5] text-[10px] font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div className="truncate">
                    <span className="font-medium text-[#1F1914] text-[11.5px]">{t.lvl2Title}</span>
                  </div>
                </div>
                <span className="font-mono font-bold text-xs text-[#1F1914] bg-[#FFFFFF] px-1.5 py-0.5 rounded border border-[#E8E2D9] shrink-0 ml-1">
                  {formatNumber(hierarchyStats.subCategoriesCount)}
                </span>
              </div>

              {/* Connector */}
              <div className="flex justify-start pl-3.5 -my-0.5 text-[#C5B8A5]">
                <span className="text-[9px] leading-none">↓</span>
              </div>

              {/* Level 3: Product Design */}
              <div className="flex items-center justify-between text-xs py-1 px-2 rounded-xs bg-[#FAF8F5] border border-[#F0EBE1] group-hover:bg-[#F5EFEB] transition-colors">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-4 h-4 rounded-full bg-[#6B5E52] text-[#FAF8F5] text-[10px] font-bold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <div className="truncate">
                    <span className="font-medium text-[#1F1914] text-[11.5px]">{t.lvl3Title}</span>
                  </div>
                </div>
                <span className="font-mono font-bold text-xs text-[#1F1914] bg-[#FFFFFF] px-1.5 py-0.5 rounded border border-[#E8E2D9] shrink-0 ml-1">
                  {formatNumber(hierarchyStats.productDesignsCount)}
                </span>
              </div>

              {/* Connector */}
              <div className="flex justify-start pl-3.5 -my-0.5 text-[#C5B8A5]">
                <span className="text-[9px] leading-none">↓</span>
              </div>

              {/* Level 4: Product Type */}
              <div className="flex items-center justify-between text-xs py-1 px-2 rounded-xs bg-[#FAF8F5] border border-[#F0EBE1] group-hover:bg-[#F5EFEB] transition-colors">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-4 h-4 rounded-full bg-[#8C7A6B] text-[#FAF8F5] text-[10px] font-bold flex items-center justify-center shrink-0">
                    4
                  </span>
                  <div className="truncate">
                    <span className="font-medium text-[#1F1914] text-[11.5px]">{t.lvl4Title}</span>
                  </div>
                </div>
                <span className="font-mono font-bold text-xs text-[#1F1914] bg-[#FFFFFF] px-1.5 py-0.5 rounded border border-[#E8E2D9] shrink-0 ml-1">
                  {formatNumber(hierarchyStats.productTypesCount)}
                </span>
              </div>
            </div>
          </div>

          {/* Beginner-friendly concrete example footer */}
          <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] flex items-center justify-between text-[10.5px]">
            <span className="text-[#6B5E52] truncate font-medium" title={t.newbieHierarchyExample}>
              {t.newbieHierarchyExample}
            </span>
            <span className="text-[#8C7A6B] shrink-0 ml-1 group-hover:text-[#2C241E] group-hover:translate-x-0.5 transition-all">
              →
            </span>
          </div>
        </div>

        {/* Total Physical Units */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] p-4 rounded-sm shadow-xs hover:border-[#C5B8A5] transition-all flex flex-col justify-between">
          <div className="flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                <div className="flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-[#8C7A6B]" />
                  <span className="font-semibold uppercase tracking-wider text-[11px] text-[#2C241E]">
                    {t.physicalUnitsInStock}
                  </span>
                </div>
              </div>
              <div className="font-serif-luxury text-xl sm:text-2xl font-bold text-[#1F1914] leading-tight">
                {formatDualUnitTotals(
                  metrics.totalPieceUnits ?? metrics.totalPhysicalUnits,
                  metrics.totalGaugeUnits ?? 0,
                  language
                )}
              </div>
            </div>

            {/* Proportional Segmented Bar & Demographic Allocation Breakdown */}
            <div className="mt-3">
              <div 
                className="h-1.5 w-full bg-[#EFE9DF] rounded-full overflow-hidden flex" 
                title={demographicStats.map(s => `${s.label}: ${s.pct}%`).join(' | ')}
              >
                {demographicStats.map(s => (
                  <div 
                    key={s.category} 
                    style={{ width: `${s.pct}%`, backgroundColor: s.dotColor }} 
                    className="h-full transition-all" 
                  />
                ))}
              </div>

              <div className="mt-2.5 space-y-1.5">
                {demographicStats.map(stat => (
                  <button
                    key={stat.category}
                    type="button"
                    onClick={() => {
                      if (onFilterCatalog) {
                        onFilterCatalog(stat.category, 'ALL');
                      } else {
                        setActiveTab('inventory');
                      }
                    }}
                    className="w-full text-left bg-[#FAF8F5] border border-[#F0EBE1] hover:border-[#2C241E] hover:bg-white hover:shadow-xs px-2.5 py-1.5 rounded-xs flex items-center justify-between transition-all cursor-pointer group/stat active:scale-[0.99] text-xs"
                    title={language === 'bn' ? `${stat.label} ক্যাটালগে দেখুন` : `View ${stat.label} in Stock Catalog`}
                  >
                    {/* Left: Dot + Demographic Name */}
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: stat.dotColor }}
                      />
                      <span className="text-xs font-semibold text-[#1F1914] truncate">
                        {stat.label}
                      </span>
                    </div>

                    {/* Right: Quantity in unit + Chevron */}
                    <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                      <span className="font-bold text-[#1F1914] tabular-nums">
                        {formatUnitQuantity(stat.units, getUnitForParentCategory(stat.category), language)}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#B8A99B] group-hover/stat:text-[#2C241E] group-hover/stat:translate-x-0.5 transition-all" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Low-Stock Alerts */}
        <div 
          onClick={() => setActiveTab('inventory')}
          className={`border p-4 rounded-sm shadow-xs transition-all flex flex-col justify-between cursor-pointer group ${
            metrics.lowStockCount > 0
              ? 'bg-[#FFFFFF] border-[#FDBA74] hover:border-[#FB923C]'
              : 'bg-[#FFFFFF] border-[#E8E2D9] hover:border-[#C5B8A5]'
          }`}
          title={t.viewInCatalog}
        >
          <div>
            <div className="flex items-center justify-between text-xs font-medium mb-1.5">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className={`w-4 h-4 ${metrics.lowStockCount > 0 ? 'text-[#C2410C]' : 'text-[#8C7A6B]'}`} />
                <span className={`font-semibold uppercase tracking-wider text-[11px] ${metrics.lowStockCount > 0 ? 'text-[#C2410C]' : 'text-[#2C241E]'}`}>
                  {t.lowStockAlerts}
                </span>
              </div>
            </div>

            <div className="flex items-baseline gap-2">
              <div className={`font-serif-luxury text-2xl sm:text-3xl font-bold leading-tight ${metrics.lowStockCount > 0 ? 'text-[#C2410C]' : 'text-[#1F1914]'}`}>
                {formatNumber(metrics.lowStockCount)}
              </div>
              <span className="text-xs text-[#8C7A6B] font-medium truncate">
                {metrics.lowStockCount > 0 ? t.urgentActionTitle : t.healthyStockMsg}
              </span>
            </div>

            {/* Urgent Items Preview or Healthy Stock Indicator */}
            <div className="mt-2">
              {metrics.lowStockCount > 0 ? (
                <div className="space-y-1">
                  {lowStockItems.slice(0, 2).map((item) => (
                    <div 
                      key={item.id} 
                      className="flex items-center justify-between text-[11px] py-1 px-1.5 rounded-xs bg-[#FFF7ED] border border-[#FFEDD5]"
                    >
                      <div className="truncate mr-1 min-w-0">
                        <span className="font-mono font-semibold text-[#9A3412] text-[10px] truncate block" title={item.sku}>
                          {item.sku}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[9.5px] font-bold text-[#C2410C] bg-[#FFEDD5] px-1.5 py-0.5 rounded font-mono">
                          {formatUnitQuantity(item.stock_quantity, getUnitForParentCategory(item.parentCategory), language)}{' '}
                          {language === 'bn' ? 'বাকি' : 'left'}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickRestock(item.id);
                          }}
                          className="text-[9.5px] font-semibold text-[#9A3412] hover:text-[#7C2D12] bg-[#FFFFFF] hover:bg-[#FED7AA] px-1.5 py-0.5 rounded border border-[#FDBA74] transition-colors cursor-pointer"
                        >
                          {t.restockBtn}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 py-2.5 px-2 rounded-xs bg-[#F0FDF4] border border-[#DCFCE7] text-[11px] text-[#15803D]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                  <span className="font-medium truncate">{t.healthyStockMsg}</span>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] flex items-center justify-between text-[10.5px]">
            <span className={`font-medium truncate ${metrics.outOfStockCount > 0 ? 'text-[#C2410C]' : 'text-[#6B5E52]'}`}>
              {t.completelySoldOut(metrics.outOfStockCount)}
            </span>
            <span className="text-[#8C7A6B] shrink-0 ml-1 group-hover:text-[#2C241E] group-hover:translate-x-0.5 transition-all">
              →
            </span>
          </div>
        </div>

        {/* Inventory Valuation (Admin -> Analytics) OR Daily Sales Revenue & Daily Cash Drawer Pure Profit (Floor Staff -> Cash Drawer) */}
        {!isStaff ? (
          <div
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab('analytics')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setActiveTab('analytics');
              }
            }}
            className="bg-[#FFFFFF] border border-[#E8E2D9] p-4 rounded-sm shadow-xs hover:border-[#2C241E] transition-all flex flex-col justify-between cursor-pointer group"
            title={language === 'bn' ? 'হিসাব নিকাশ ও আর্থিক বিবরণী দেখুন' : 'Open Analytics & Financial Intelligence'}
          >
            <div className="flex-1 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium mb-2.5">
                <div className="flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-[#8C7A6B] group-hover:text-[#2C241E] transition-colors" />
                  <span className="font-semibold uppercase tracking-wider text-[11px] text-[#2C241E]">
                    {t.inventoryValuation}
                  </span>
                </div>
                <span className="text-[11px] text-[#8C7A6B] group-hover:text-[#2C241E] group-hover:translate-x-0.5 transition-all">
                  →
                </span>
              </div>

              {/* Dual Valuation Stack: Retail Valuation & Wholesale Valuation fitted smartly */}
              <div className="flex-1 flex flex-col justify-center space-y-2.5">
                {/* Retail Valuation Row */}
                <div className="p-3 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-2xs bg-[#2C241E] text-[#FAF8F5]">
                      {t.retailPriceShort}
                    </span>
                  </div>
                  <div className="font-serif-luxury text-base xl:text-lg font-bold text-[#1F1914] leading-tight text-right shrink-0 tabular-nums">
                    <BdtPrice amount={metrics.totalValuationBDT} iconClassName="w-3.5 h-4 text-[#1F1914]" animated={true} />
                  </div>
                </div>

                {/* Wholesale Valuation Row */}
                <div className="p-3 rounded-xs bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-2xs bg-[#B45309] text-[#FAF8F5]">
                      {t.wholesalePriceShort}
                    </span>
                  </div>
                  <div className="font-serif-luxury text-base xl:text-lg font-bold text-[#B45309] leading-tight text-right shrink-0 tabular-nums">
                    <BdtPrice amount={metrics.totalWholesaleValuationBDT} iconClassName="w-3.5 h-4 text-[#B45309]" animated={true} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            onClick={() => setIsCashDrawerOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsCashDrawerOpen(true);
              }
            }}
            className="bg-[#FFFFFF] border border-[#BBF7D0] p-4 rounded-sm shadow-xs hover:border-[#15803D] transition-all flex flex-col justify-between cursor-pointer"
          >
            <div>
              <div className="flex items-center justify-between text-xs font-medium mb-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Wallet className="w-4 h-4 text-[#15803D] shrink-0" />
                  <span className="font-semibold uppercase tracking-wider text-[11px] text-[#166534] truncate">
                    {language === 'bn' ? 'দৈনিক হিসাব' : 'Daily Sales & Cash'}
                  </span>
                </div>
                <span className="text-[10px] font-mono font-bold text-[#15803D] bg-[#F0FDF4] px-1.5 py-0.5 rounded border border-[#BBF7D0] shrink-0">
                  {language === 'bn' ? 'আজকের হিসাব' : 'Today · Live'}
                </span>
              </div>

              {/* Triple Card Stack: Daily Sales Revenue, Remaining Income, & Dedicated Drawer Expense Card */}
              <div className="space-y-1.5">
                {/* 1. Daily Sales Revenue Card */}
                <div className="p-2 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-2xs bg-[#2C241E] text-[#FAF8F5]">
                      {language === 'bn' ? 'দৈনিক বিক্রয় আয়' : 'Daily Sales Revenue'}
                    </span>
                    <div className="text-[10px] text-[#6B5E52] font-mono mt-0.5 truncate">
                      {language === 'bn'
                        ? `আজ বিক্রি: ${formatDualUnitTotals(todayFinancials.salesPieceUnits, todayFinancials.salesGaugeUnits, language)}`
                        : `Sold today: ${formatDualUnitTotals(todayFinancials.salesPieceUnits, todayFinancials.salesGaugeUnits, language)}`}
                    </div>
                  </div>
                  <div className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914] leading-tight text-right shrink-0 tabular-nums">
                    <BdtPrice amount={todayFinancials.salesRevenueBDT} iconClassName="w-3.5 h-4 text-[#1F1914]" animated={true} />
                  </div>
                </div>

                {/* 2. Daily Remaining Income Card */}
                <div
                  className={`p-2 rounded-xs border flex items-center justify-between gap-2 ${
                    todayFinancials.pureProfitBDT >= 0
                      ? 'bg-[#F0FDF4] border-[#BBF7D0]'
                      : 'bg-[#FEF2F2] border-[#FECACA]'
                  }`}
                >
                  <div className="min-w-0">
                    <span
                      className={`inline-block text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-2xs text-[#FAF8F5] ${
                        todayFinancials.pureProfitBDT >= 0 ? 'bg-[#15803D]' : 'bg-[#DC2626]'
                      }`}
                    >
                      {language === 'bn' ? 'অবশিষ্ট আয়' : 'Remaining Income'}
                    </span>
                    <div
                      className={`text-[10px] font-mono mt-0.5 truncate ${
                        todayFinancials.pureProfitBDT >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'
                      }`}
                    >
                      {formatCompactRemainingIncomeSubtext(todayFinancials, language, amt => `৳${formatNumber(amt)}`)}
                    </div>
                  </div>
                  <div
                    className={`font-serif-luxury text-lg sm:text-xl font-bold leading-tight text-right shrink-0 tabular-nums ${
                      todayFinancials.pureProfitBDT >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'
                    }`}
                  >
                    <BdtPrice
                      amount={todayFinancials.pureProfitBDT}
                      iconClassName={`w-3.5 h-4 ${todayFinancials.pureProfitBDT >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'}`}
                      animated={true}
                    />
                  </div>
                </div>

                {/* 3. Dedicated Daily Drawer Expense Card */}
                <div className="p-2 rounded-xs border bg-[#FEF2F2] border-[#FECACA] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-2xs bg-[#B91C1C] text-[#FAF8F5]">
                      {language === 'bn' ? 'ড্রয়ার ব্যয়' : 'Drawer Expense'}
                    </span>
                    <div className="text-[10px] font-mono mt-0.5 truncate text-[#991B1B]">
                      {todayFinancials.drawerExpenseCount > 0
                        ? language === 'bn'
                          ? `আজ ব্যয় এন্ট্রি: ${formatNumber(todayFinancials.drawerExpenseCount)} টি`
                          : `Today: ${formatNumber(todayFinancials.drawerExpenseCount)} expense${todayFinancials.drawerExpenseCount === 1 ? '' : 's'}`
                        : language === 'bn'
                          ? 'আজ কোনো ড্রয়ার ব্যয় নেই'
                          : 'No drawer expenses today'}
                    </div>
                  </div>
                  <div className="font-serif-luxury text-lg sm:text-xl font-bold leading-tight text-right shrink-0 tabular-nums text-[#B91C1C]">
                    -
                    <BdtPrice
                      amount={todayFinancials.drawerExpenseBDT}
                      iconClassName="w-3.5 h-4 text-[#B91C1C]"
                      animated={true}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Footer: Cash Balance / Staff Expense Report + Quick Drawer Trigger */}
            <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] flex items-center justify-between gap-2 text-[10.5px]">
              {isStaff && !isOwnerAdmin ? (
                <button
                  type="button"
                  onClick={handleDownloadStaffDrawerExpenseReport}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-xs bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA] font-semibold transition-colors cursor-pointer shrink-0"
                  title={
                    language === 'bn'
                      ? 'স্টাফ অ্যাকাউন্টের ক্যাশ ড্রয়ার ব্যয়ের বিস্তারিত রিপোর্ট ডাউনলোড করুন'
                      : 'Download detailed Staff Cash Drawer Expenses Report'
                  }
                >
                  <Download className="w-3 h-3 text-[#B91C1C] shrink-0" />
                  <span>{language === 'bn' ? 'স্টাফ ব্যয় রিপোর্ট' : 'Staff Expense Report'}</span>
                </button>
              ) : (
                <span className="text-[#6B5E52] truncate font-medium">
                  {language === 'bn'
                    ? `ড্রয়ার ব্যালেন্স: ৳${formatNumber(Math.round(cashDrawerBalance.cashBalanceBDT).toLocaleString('en-US'))}`
                    : `Cash Balance: ৳${formatNumber(Math.round(cashDrawerBalance.cashBalanceBDT).toLocaleString('en-US'))}`}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsCashDrawerOpen(true);
                }}
                className="font-mono font-bold text-[#15803D] hover:underline shrink-0 cursor-pointer ml-auto"
              >
                {language === 'bn' ? '+ এন্ট্রি' : '+ Drawer'}
              </button>
            </div>
          </div>
        )}
      </AnimatedContent>

      {staffReportToast && (
        <div className="fixed bottom-4 right-4 z-[9990] flex items-center gap-2 px-4 py-2.5 rounded-sm bg-[#1F1914] text-[#FAF8F5] border border-[#43372E] shadow-lg text-xs font-medium animate-fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{staffReportToast}</span>
        </div>
      )}

      {/* Due Tracker / বাকি খাতা Overview Banner */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out" delay={0.04}>
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 sm:p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[#E8E2D9]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xs bg-[#FFF7ED] border border-[#FDBA74] flex items-center justify-center text-[#C2410C] shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914] leading-tight">
                  {t.dashboardDueCardTitle}
                </h2>
                <p className="text-xs text-[#8C7A6B]">
                  {t.dashboardDueCardSub}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('dues')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs transition-colors shadow-2xs cursor-pointer shrink-0"
            >
              <span>{t.openDueTrackerBtn}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
            <div className="p-3 bg-[#FFF7ED] border border-[#FED7AA] rounded-xs">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9A3412]">
                {t.kpiTotalDueReceivable}
              </div>
              <div className="font-serif-luxury text-xl sm:text-2xl font-bold text-[#C2410C] mt-0.5 tabular-nums">
                <BdtPrice amount={dueMetrics.totalOutstandingBDT} />
              </div>
              <div className="text-[10.5px] text-[#9A3412] mt-0.5 font-mono">
                {formatNumber(dueMetrics.activeAccountsCount)} {t.kpiActiveDueAccounts}
              </div>
            </div>

            <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] rounded-xs">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#166534]">
                {t.kpiTotalDueCollected}
              </div>
              <div className="font-serif-luxury text-xl sm:text-2xl font-bold text-[#15803D] mt-0.5 tabular-nums">
                <BdtPrice amount={dueMetrics.totalCollectedDuesBDT} />
              </div>
              <div className="text-[10.5px] text-[#15803D] mt-0.5 font-mono">
                {formatNumber(dueMetrics.settledAccountsCount)} {t.dueStatusPaid}
              </div>
            </div>

            <div className="p-3 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs flex flex-col justify-between">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                {t.dueStatusPending}
              </div>
              {dues.filter(d => d.status !== 'PAID' && d.due_amount_bdt > 0).length === 0 ? (
                <div className="text-[11px] text-[#15803D] font-medium mt-1">
                  {t.noDueRecordsMatch}
                </div>
              ) : (
                <div className="space-y-1 mt-1">
                  {dues
                    .filter(d => d.status !== 'PAID' && d.due_amount_bdt > 0)
                    .slice(0, 2)
                    .map(d => (
                      <div
                        key={d.id}
                        onClick={() => onOpenDueRecord ? onOpenDueRecord(d.id, d.receipt_number) : setActiveTab('dues')}
                        className="flex items-center justify-between text-[11px] bg-[#FFFFFF] px-2 py-1 rounded-2xs border border-[#E8E2D9] hover:border-[#C2410C] cursor-pointer transition-colors"
                      >
                        <span className="font-medium text-[#1F1914] truncate max-w-[110px]">
                          {d.customer_name}
                        </span>
                        <span className="font-mono font-bold text-[#C2410C] shrink-0">
                          ৳{formatNumber(d.due_amount_bdt)}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </AnimatedContent>

      {/* Main Grid: Restock Queue + Sub-Category Distribution + Audit Trail (Admin only) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Restock Queue & Sub-Category Grid */}
        <div className={`${isStaff ? 'lg:col-span-12' : 'lg:col-span-7'} space-y-6`}>
          {/* Low Stock Alerts */}
          {lowStockItems.length > 0 && (
            <AnimatedContent distance={20} duration={0.65} ease="power2.out" delay={0.05}>
              <div className="bg-[#FFFFFF] border border-[#FDBA74] rounded-sm p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#F0EBE1]">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#C2410C]" />
                    <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                      {t.restockAlertsTitle}
                    </h3>
                  </div>
                  <button
                    onClick={() => setActiveTab('inventory')}
                    className="text-xs text-[#C2410C] hover:underline font-medium"
                  >
                    {t.viewInCatalog}
                  </button>
                </div>

                <div className="divide-y divide-[#F0EBE1] max-h-[300px] overflow-y-auto pr-1">
                  {lowStockItems.map(item => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-[#FAF8F5]/80 px-2 rounded-xs transition-colors">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#8C7A6B]">
                        <span className="font-semibold text-[#43372E]">{getParentCategoryLabel(item.parentCategory)}</span>
                        <span>›</span>
                        <span>{getSubCategoryName(item.categoryName)}</span>
                      </div>
                      <div className="font-semibold text-sm text-[#1F1914] mt-0.5">
                        <button
                          type="button"
                          onClick={() => onViewCatalog ? onViewCatalog(item.id) : setActiveTab('inventory')}
                          className="hover:underline hover:text-[#8C7A6B] text-left cursor-pointer"
                        >
                          {item.productName}
                        </button>
                      </div>
                      <div className="text-[11px] font-mono text-[#5A4D41] mt-0.5 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onViewCatalog ? onViewCatalog(item.id) : setActiveTab('inventory')}
                          className="font-bold hover:underline cursor-pointer"
                        >
                          {item.sku}
                        </button>
                        <span>·</span>
                        <span>{item.size} / {item.color}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`font-mono font-bold text-xs ${item.stock_quantity === 0 ? 'text-[#DC2626]' : 'text-[#C2410C]'}`}>
                        {formatUnitQuantity(item.stock_quantity, getUnitForParentCategory(item.parentCategory), language)}{' '}
                        {language === 'bn' ? 'বাকি' : 'left'}
                      </span>
                      {onPrintTag && (
                        <button
                          type="button"
                          onClick={() => onPrintTag(item.id)}
                          className="p-1.5 text-[#8C7A6B] hover:text-[#1F1914] bg-[#FFFFFF] hover:bg-[#EAE4DC] border border-[#DDD5CA] rounded-xs transition-all active:scale-95 cursor-pointer shadow-2xs"
                          title="Print Barcode Tag"
                        >
                          <Tag className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => onQuickRestock(item.id)}
                        className="px-2.5 py-1.5 text-xs font-medium bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] rounded-xs transition-all active:scale-95 cursor-pointer shadow-2xs"
                      >
                        {t.restockBtn}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </AnimatedContent>
        )}

        {/* Sub-Category Distribution */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out" delay={0.08}>
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E8E2D9]">
              <div>
                <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                  {t.collectionDistribution}
                </h3>
                <p className="text-xs text-[#8C7A6B] mt-0.5">
                  {language === 'bn' 
                    ? 'ক্যাটালগে সংশ্লিষ্ট পোশাকগুলো দেখতে যেকোনো কার্ডে ক্লিক করুন'
                    : 'Click any card to filter catalog by category & sub-category'}
                </p>
              </div>
              <span className="text-xs font-mono text-[#8C7A6B] bg-[#FAF8F5] px-2 py-1 rounded border border-[#E8E2D9]">
                {formatDualUnitTotals(
                  metrics.totalPieceUnits ?? metrics.totalPhysicalUnits,
                  metrics.totalGaugeUnits ?? 0,
                  language
                )}
              </span>
            </div>

            <div className={`grid grid-cols-1 sm:grid-cols-2 ${isStaff ? 'lg:grid-cols-3' : ''} gap-4`}>
              {subCategoryStats.map(cat => {
                const unitDenominator = cat.unit === 'GAUGE'
                  ? (metrics.totalGaugeUnits ?? 0)
                  : (metrics.totalPieceUnits ?? metrics.totalPhysicalUnits);
                const percentage = unitDenominator > 0
                  ? Math.round((cat.totalUnits / unitDenominator) * 100)
                  : 0;

                const parentLabel = getParentCategoryLabel(cat.parent_category as ParentCategory);
                const subCatLabel = getSubCategoryName(cat.name);

                return (
                  <div 
                    key={cat.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (onFilterCatalog) {
                        onFilterCatalog(cat.parent_category as ParentCategory, cat.id);
                      } else {
                        setActiveTab('inventory');
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (onFilterCatalog) {
                          onFilterCatalog(cat.parent_category as ParentCategory, cat.id);
                        } else {
                          setActiveTab('inventory');
                        }
                      }
                    }}
                    className="p-3.5 bg-[#FAF8F5] border border-[#E8E2D9] hover:border-[#2C241E] hover:bg-[#FFFFFF] hover:shadow-md rounded-sm transition-all duration-200 cursor-pointer group active:scale-[0.99] select-none flex flex-col justify-between"
                    title={language === 'bn' ? `${parentLabel} › ${subCatLabel} ক্যাটালগে দেখুন` : `Filter catalog to ${parentLabel} › ${cat.name}`}
                  >
                    <div>
                      {/* Top Header: Category demographic badge + style count + arrow */}
                      <div className="flex items-center justify-between text-xs text-[#8C7A6B] mb-1.5">
                        <span className="font-semibold text-[#5A4D41] px-1.5 py-0.5 rounded-2xs bg-[#EFE9DF] group-hover:bg-[#E5DDCF] text-[10px] tracking-wider uppercase font-mono transition-colors">
                          {parentLabel}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-[#8C7A6B] group-hover:text-[#43372E] transition-colors">
                            {t.stylesCount(cat.styleCount)}
                          </span>
                          <span className="text-[#8C7A6B] text-xs group-hover:text-[#2C241E] group-hover:translate-x-1 transition-all duration-200">
                            &rarr;
                          </span>
                        </div>
                      </div>

                      {/* Sub-Category Title */}
                      <div className="font-semibold text-sm text-[#1F1914] group-hover:text-[#644A32] transition-colors flex items-center justify-between">
                        <span>{subCatLabel}</span>
                      </div>

                      {/* Physical Units & Valuation (Valuation hidden for Staff) */}
                      <div className="mt-2.5 flex items-baseline justify-between">
                        <span className="font-mono text-base font-bold text-[#1F1914]">
                          {formatUnitQuantity(cat.totalUnits, cat.unit, language)}
                        </span>
                        {!isStaff && (
                          <BdtPrice amount={cat.totalValue} className="text-xs text-[#8C7A6B]" iconClassName="w-2.5 h-3" />
                        )}
                      </div>

                      {/* Progress Bar */}
                      <div className="w-full bg-[#E5DDCF] h-1.5 rounded-full mt-2.5 overflow-hidden">
                        <div
                          className="bg-[#2C241E] group-hover:bg-[#644A32] h-full transition-all duration-500"
                          style={{ width: `${percentage}%` }}
                        />
                      </div>
                    </div>

                    {/* Card Footer: Clear action hint */}
                    <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] flex items-center justify-between text-[10px] text-[#8C7A6B] group-hover:text-[#2C241E] transition-colors">
                      <span className="font-medium flex items-center gap-1">
                        <span>{language === 'bn' ? 'ক্যাটালগে দেখুন' : 'View in Catalog'}</span>
                        <span className="group-hover:translate-x-0.5 transition-transform">&rarr;</span>
                      </span>
                      <span className="font-mono font-semibold">
                        {percentage}% {getUnitLabel(cat.unit, language, true)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </AnimatedContent>
        </div>

        {/* Right Col: Recent Inventory Movements Audit Trail (Hidden for Staff) */}
        {!isStaff && (
          <AnimatedContent distance={20} duration={0.65} ease="power2.out" delay={0.1} className="lg:col-span-5">
            <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs flex flex-col h-full">
              <div className="flex items-center justify-between mb-3 pb-3 border-b border-[#E8E2D9]">
                <div>
                  <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                    {t.auditTrailTitle}
                  </h3>
                  <p className="text-xs text-[#8C7A6B]">
                    {language === 'bn'
                      ? 'যেকোনো লেনদেনে ক্লিক করে বিস্তারিত তথ্য দেখুন'
                      : 'Click any movement row to inspect complete details'}
                  </p>
                </div>
                {isOwnerAdmin && (
                  <div className="flex items-center shrink-0">
                    <button
                      onClick={() => setActiveTab('analytics')}
                      className="text-[11px] font-medium text-[#2C241E] hover:text-[#8C7A6B] flex items-center gap-1 bg-[#FAF8F5] border border-[#E8E2D9] px-2.5 py-1 rounded-xs transition-colors cursor-pointer"
                    >
                      <span>{t.view30dAnalyticsBtn}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Thorough Cross-Database Search Input */}
              <div className="relative mb-3">
                <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditSearchQuery}
                  onChange={(e) => setAuditSearchQuery(e.target.value)}
                  placeholder={
                    language === 'bn'
                      ? 'বিল #REC-..., ক্রেতা, মোবাইল, SKU বা পোশাক দিয়ে খুঁজুন...'
                      : 'Search Bill #REC-..., customer, phone, SKU or item...'
                  }
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs focus:outline-none focus:border-[#2C241E] focus:bg-[#FFFFFF] text-[#1F1914]"
                />
                {auditSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setAuditSearchQuery('')}
                    className="p-1 text-[#8C7A6B] hover:text-[#1F1914] absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="space-y-2.5 flex-1 overflow-y-auto max-h-[480px] pr-1">
                {filteredDashboardLogs.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#8C7A6B]">
                    {auditSearchQuery.trim()
                      ? language === 'bn'
                        ? `"${auditSearchQuery}" এর সাথে মিলে এমন কোনো লেনদেন পাওয়া যায়নি।`
                        : `No audit logs matching "${auditSearchQuery}".`
                      : t.noLogsYet}
                  </div>
                ) : (
                  filteredDashboardLogs.slice(0, 15).map(item => {
                    const {
                      log,
                      receiptNumber,
                      isReturn,
                      isExchange,
                      exchangeCreditBDT,
                      exchangedToReceipt,
                      exchangedToProductName,
                      exchangedToSku,
                      customerInfo,
                      financials,
                    } = item;
                    const isPositive = log.change_amount > 0;
                    const typeLabel = isExchange
                      ? isReturn
                        ? language === 'bn'
                          ? 'এক্সচেঞ্জ (ফেরত)'
                          : 'EXCHANGE IN'
                        : language === 'bn'
                          ? 'এক্সচেঞ্জ (নতুন)'
                          : 'EXCHANGE OUT'
                      : isReturn
                        ? language === 'bn'
                          ? 'রিটার্ন'
                          : 'RETURN'
                        : log.type === 'SALE'
                          ? t.logSale
                          : log.type === 'RESTOCK'
                            ? t.logRestock
                            : t.logAdjustment;

                    return (
                      <div
                        key={log.id}
                        onClick={() => setSelectedAuditLog(item)}
                        className="p-3 bg-[#FAF8F5] hover:bg-[#FFFFFF] border border-[#EFEAE2] hover:border-[#2C241E] rounded-xs flex items-start justify-between gap-3 text-xs transition-all cursor-pointer group"
                        title={
                          language === 'bn'
                            ? 'বিস্তারিত দেখতে ক্লিক করুন'
                            : 'Click to inspect full transaction details'
                        }
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold text-[10.5px] px-1.5 py-0.5 rounded-xs font-mono ${
                                isExchange
                                  ? 'bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]'
                                  : isReturn
                                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]'
                                    : log.type === 'SALE'
                                      ? 'bg-[#C2410C]/10 text-[#C2410C]'
                                      : log.type === 'RESTOCK'
                                        ? 'bg-[#15803D]/10 text-[#15803D]'
                                        : 'bg-[#644A32]/10 text-[#644A32]'
                              }`}
                            >
                              {isExchange && <ArrowLeftRight className="w-2.5 h-2.5" />}
                              <span>{typeLabel}</span>
                            </span>
                            {receiptNumber && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-2xs bg-[#2C241E] text-[#FAF8F5]">
                                <Receipt className="w-2.5 h-2.5 text-[#D4AF37]" />
                                <span>#{receiptNumber}</span>
                              </span>
                            )}
                            {exchangedToReceipt && (
                              <span
                                className="inline-flex items-center gap-1 text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded-2xs bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]"
                                title={
                                  [exchangedToProductName, exchangedToSku].filter(Boolean).join(' · ') ||
                                  undefined
                                }
                              >
                                <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                                <span>
                                  {language === 'bn'
                                    ? `এক্সচেঞ্জ → #${exchangedToReceipt}`
                                    : `Exchanged → #${exchangedToReceipt}`}
                                </span>
                              </span>
                            )}
                            <span className="font-semibold text-[#1F1914] group-hover:text-[#644A32] truncate max-w-[150px]">
                              {log.product_name || log.sku}
                            </span>
                          </div>

                          <div className="text-[11px] font-mono text-[#5A4D41] flex flex-wrap items-center gap-1.5">
                            <span className="font-bold">{log.sku}</span>
                            {customerInfo && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5 font-sans text-[#1F1914]">
                                  <User className="w-2.5 h-2.5 text-[#8C7A6B]" />
                                  <span className="truncate max-w-[120px]">
                                    {customerInfo.name || customerInfo.phone || customerInfo.ref}
                                  </span>
                                </span>
                              </>
                            )}
                          </div>

                          {(isExchange || exchangedToReceipt) && log.notes && (
                            <div
                              className="text-[10.5px] text-[#5A4D41] leading-snug line-clamp-2"
                              title={formatAuditNoteForDisplay(log.notes, language)}
                            >
                              {formatAuditNoteForDisplay(log.notes, language)}
                            </div>
                          )}

                          <div className="text-[10px] text-[#A89A8D]">
                            {formatDateTime(log.created_at)}
                          </div>
                        </div>

                        <div className="text-right flex flex-col items-end gap-1 shrink-0">
                          {(() => {
                            const rowUnit = resolveStockUnit({
                              unit: log.unit,
                              parentCategory: item.product?.parent_category || item.category?.parent_category,
                            });
                            return (
                              <>
                                <span
                                  className={`font-mono font-bold text-xs tabular-nums ${
                                    isPositive ? 'text-[#15803D]' : 'text-[#C2410C]'
                                  }`}
                                >
                                  {formatSignedUnitQuantity(log.change_amount, rowUnit, language)}
                                </span>
                                <div className="text-[11px] font-mono font-bold text-[#1F1914] tabular-nums">
                                  {log.type === 'SALE' ? (
                                    <BdtPrice amount={financials.netSaleTotal} />
                                  ) : (
                                    <span className="text-[10px] font-normal text-[#8C7A6B]">
                                      {t.leftInStock}: {formatUnitQuantity(log.new_stock, rowUnit, language)}
                                    </span>
                                  )}
                                </div>
                              </>
                            );
                          })()}
                          {log.type === 'SALE' && isExchange && exchangeCreditBDT > 0 && (
                            <span className="text-[9.5px] font-mono font-semibold text-[#4338CA]">
                              {language === 'bn'
                                ? `ক্রেডিট -৳${formatNumber(exchangeCreditBDT)}`
                                : `Credit -৳${formatNumber(exchangeCreditBDT)}`}
                            </span>
                          )}
                          {log.type === 'SALE' && (financials.dueAmount ?? 0) > 0 && (
                            <span className="text-[9.5px] font-mono font-semibold text-[#C2410C]">
                              {language === 'bn' ? `বাকি ৳${formatNumber(financials.dueAmount ?? 0)}` : `Due ৳${formatNumber(financials.dueAmount ?? 0)}`}
                            </span>
                          )}
                          {log.type === 'SALE' && (financials.dueAmount ?? 0) === 0 && (financials.returnWaivedDueAmount ?? 0) > 0 && (
                            <span className="text-[9.5px] font-mono font-semibold text-[#1D4ED8]">
                              {language === 'bn' ? 'রিটার্নে মওকুফ' : 'Waived on return'}
                            </span>
                          )}
                          {log.type === 'SALE' && (financials.dueAmount ?? 0) === 0 && (financials.returnWaivedDueAmount ?? 0) === 0 && (financials.saleTimeDueAmount ?? 0) > 0 && (
                            <span className="text-[9.5px] font-mono font-semibold text-[#15803D]">
                              {language === 'bn' ? 'বাকি পরিশোধিত' : 'Due settled'}
                            </span>
                          )}
                          <span className="text-[10px] text-[#8C7A6B] group-hover:text-[#1F1914] font-medium">
                            {language === 'bn' ? 'বিস্তারিত →' : 'Inspect →'}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}

                {pagination.logs.hasMore && (
                  <div className="pt-1 flex justify-center">
                    <button
                      type="button"
                      onClick={() => void loadMoreLogs()}
                      disabled={pagination.logs.isLoadingMore}
                      className="w-full py-2 text-xs font-semibold text-[#2C241E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {pagination.logs.isLoadingMore
                        ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                        : language === 'bn' ? 'আরও লেনদেন লোড করুন' : 'Load More Logs'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </AnimatedContent>
        )}
      </div>

      {/* Audit Log Detailed Inspector Modal */}
      <AuditLogDetailModal
        data={selectedAuditLog}
        onClose={() => setSelectedAuditLog(null)}
        onViewCatalog={onViewCatalog}
        onPrintTag={onPrintTag}
        onQuickRestock={onQuickRestock}
        onNavigateTab={(tab) => setActiveTab(tab)}
        onOpenSpecialCustomer={onOpenSpecialCustomer}
        onOpenDueRecord={onOpenDueRecord}
      />

      {/* Cross-App Global Search Modal */}
      <GlobalSearchModal
        isOpen={isGlobalSearchOpen}
        onClose={() => setIsGlobalSearchOpen(false)}
        enrichedLogs={enrichedDashboardLogs}
        setActiveTab={setActiveTab}
        onViewCatalog={onViewCatalog}
        onPrintTag={onPrintTag}
        onSelectAuditLog={item => setSelectedAuditLog(item)}
        onOpenSpecialCustomer={onOpenSpecialCustomer}
        onOpenGeneralCustomerSearch={onOpenGeneralCustomerSearch}
        onOpenDueRecord={onOpenDueRecord}
      />
    </div>
  );
};
