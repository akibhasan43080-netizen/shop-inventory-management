import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useBranding } from '../context/BrandingContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { BdtPrice } from './BdtPrice';
import AnimatedContent from './AnimatedContent';
import { toBanglaDigits } from '../i18n/translations';
import { formatDateTime } from '../utils/formatters';
import { ActiveTab } from './Sidebar';
import { TimeframeFilter, InventoryLog, DrawerTransactionType, ParentCategory } from '../types/inventory';
import {
  getParentCategoryLabel as resolveParentCategoryLabel,
  getSubCategoryLabel as resolveSubCategoryLabel,
} from '../utils/categories';
import {
  formatDualUnitTotals,
  formatSignedUnitQuantity,
  formatStockQuantity,
  formatUnitQuantity,
  getPerUnitSuffix,
  getUnitForParentCategory,
  getUnitLabel,
  resolveStockUnit,
} from '../utils/units';
import { 
  TrendingUp, 
  ArrowDownRight, 
  ArrowUpRight, 
  AlertTriangle, 
  Package, 
  Clock, 
  Layers, 
  Search, 
  RefreshCcw,
  CheckCircle2,
  Tag,
  BookOpen,
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Wallet,
  Plus,
  Trash2,
  Receipt,
  User,
  Eye,
  X,
  Download,
  ChevronDown,
  FileText,
  Calendar,
  Loader2,
  ArrowLeftRight
} from 'lucide-react';
import type { AuditLogCursor } from '../services/auditLogsPagination';
import {
  AuditLogDetailModal,
  EnrichedAuditLogData,
  enrichAuditLog,
  matchesThoroughAuditSearch,
} from './AuditLogDetailModal';
import {
  downloadHtmlReport,
  formatReportCurrency,
  formatReportNumber,
} from '../utils/exportHtmlReport';
import { resolveWholesalePrice } from '../utils/matrix';
import { formatDateKey, getTimeframeBounds, isTimestampInTimeframe } from '../utils/analytics';
import {
  computePeriodFinancials,
  formatSummaryReportRemainingIncomeNote,
  isDueCollectionCategory,
  isDueCollectionDrawerTransaction,
} from '../utils/ledger';
import { formatAuditNoteForDisplay, formatDrawerCategoryLabel } from '../utils/auditNotes';
import { banglaToEnglishDigits } from '../utils/banglaInput';
import { SYSTEM_DRAWER_CATEGORIES } from '../data/initialData';
import { computeCashDrawerBalance } from '../utils/cashRegister';
import {
  AUDIT_PAGE_SIZE,
  buildVisiblePageTokens,
  computePageRange,
  PageCursorAnchor,
  sliceAuditPage,
} from '../utils/auditPagination';
import {
  createEmptyFilteredPagerState,
  fetchFilteredInventoryLogsPage,
  fetchInventoryLogsCount,
  fetchInventoryLogsPage,
  FilteredPagerState,
  LogTimeBounds,
  searchInventoryLogsAcrossDb,
  searchInventoryLogsIndexed,
} from '../services/auditLogsPagination';

interface AnalyticsViewProps {
  setActiveTab: (tab: ActiveTab) => void;
  onQuickRestock: (variantId: string) => void;
  onPrintTag?: (variantId: string) => void;
  onViewCatalog?: (variantId: string) => void;
  onFilterCatalog?: (parentCategory: 'ALL' | ParentCategory, subCategoryId?: string) => void;
  onOpenSpecialCustomer?: (customerId: string) => void;
  onOpenDueRecord?: (dueId: string, searchQuery: string) => void;
  focusSection?: 'audit-trail' | null;
  onClearFocusSection?: () => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ 
  setActiveTab, 
  onQuickRestock,
  onPrintTag,
  onViewCatalog,
  onFilterCatalog,
  onOpenSpecialCustomer,
  onOpenDueRecord,
  focusSection,
  onClearFocusSection,
}) => {
  const { 
    analyticsSummary, 
    timeframe, 
    setTimeframe,
    customDateRange,
    setCustomDateRange,
    logs,
    variants,
    products,
    categories,
    dues,
    drawerTransactions,
    drawerCategories,
    addDrawerCategory,
    deleteDrawerCategory,
    specialCustomers,
    generalCustomerSales,
    deleteDrawerTransaction,
    setIsCashDrawerOpen,
    defectedItems,
    isCloudSynced,
    ensureLogsLoadedForRange,
    cashDrawerBalance,
    pagination,
    loadMoreDrawerTransactions,
    searchDrawerFirestore,
  } = useInventory();

  const { hasFirebaseSession, isOwnerAdmin } = useAuth();
  const { language, t, formatNumber } = useLanguage();
  const { branding } = useBranding();

  const auditTrailSectionRef = useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (focusSection !== 'audit-trail') return;
    let timer: number | undefined;
    const raf = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        auditTrailSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        onClearFocusSection?.();
      }, 120);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [focusSection, onClearFocusSection]);

  // Ensure timeframe is always one of the supported options ('today' | 'this_week' | 'this_month' | 'this_year' | 'custom')
  React.useEffect(() => {
    if (
      timeframe !== 'today' &&
      timeframe !== 'this_week' &&
      timeframe !== 'this_month' &&
      timeframe !== 'this_year' &&
      timeframe !== 'custom'
    ) {
      setTimeframe('this_month');
    }
  }, [timeframe, setTimeframe]);

  const getParentCategoryLabel = (cat: string) =>
    resolveParentCategoryLabel(cat, language);

  const getSubCategoryLabel = (name: string) =>
    resolveSubCategoryLabel(name, language);

  // Audit table local search, type filter, scope, page-based DB state & detail modal state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<'ALL' | 'SALE' | 'RESTOCK' | 'RETURN' | 'ADJUSTMENT'>('ALL');
  const [auditScope, setAuditScope] = useState<'PERIOD' | 'ALL_TIME'>('PERIOD');
  const [auditPage, setAuditPage] = useState<number>(1);
  const [pageJumpInput, setPageJumpInput] = useState<string>('');
  const [dbTotalLogsCount, setDbTotalLogsCount] = useState<number | null>(null);
  const [dbPeriodLogsCount, setDbPeriodLogsCount] = useState<number | null>(null);
  const [dbPageRows, setDbPageRows] = useState<EnrichedAuditLogData[] | null>(null);
  const [dbPageLoading, setDbPageLoading] = useState<boolean>(false);
  const [dbPageError, setDbPageError] = useState<string | null>(null);
  const [dbReloadNonce, setDbReloadNonce] = useState<number>(0);
  const [dbFilteredHasNext, setDbFilteredHasNext] = useState<boolean>(false);
  const [dbFilteredKnownTotal, setDbFilteredKnownTotal] = useState<number>(0);
  const [dbSearchState, setDbSearchState] = useState<{
    active: boolean;
    scanning: boolean;
    scanned: number;
    matches: EnrichedAuditLogData[];
  }>({ active: false, scanning: false, scanned: 0, matches: [] });

  const pageAnchorsRef = useRef<Map<number, PageCursorAnchor<AuditLogCursor>>>(new Map());
  const pageRowsCacheRef = useRef<Map<number, InventoryLog[]>>(new Map());
  const filteredPagerRef = useRef<Map<string, FilteredPagerState>>(new Map());

  const [selectedAuditLog, setSelectedAuditLog] = useState<EnrichedAuditLogData | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState<boolean>(false);

  const triggerExportToast = (message: string) => {
    setExportNotice(message);
    setIsExportMenuOpen(false);
  };

  // Shop Cash Drawer History local filter & search state (Two-level account book)
  const [drawerFilterType, setDrawerFilterType] = useState<'ALL' | DrawerTransactionType>('ALL');
  const [drawerCategoryFilter, setDrawerCategoryFilter] = useState<'ALL' | string>('ALL');
  const [isAddingDrawerFilter, setIsAddingDrawerFilter] = useState<boolean>(false);
  const [newDrawerFilterInput, setNewDrawerFilterInput] = useState<string>('');
  const [categoryToDelete, setCategoryToDelete] = useState<string | null>(null);
  const [drawerSearchQuery, setDrawerSearchQuery] = useState('');
  const debouncedDrawerSearch = useDebounce(drawerSearchQuery, SEARCH_DEBOUNCE_MS);
  const [confirmDeleteDrawerId, setConfirmDeleteDrawerId] = useState<string | null>(null);

  useEffect(() => {
    const term = debouncedDrawerSearch.trim();
    if (!term) return;
    void searchDrawerFirestore(term).catch(() => {});
  }, [debouncedDrawerSearch, searchDrawerFirestore]);

  const activeBounds = useMemo(
    () => getTimeframeBounds(timeframe, undefined, customDateRange),
    [timeframe, customDateRange]
  );

  const periodDrawerTransactions = useMemo(() => {
    return drawerTransactions.filter(
      tx =>
        !isDueCollectionDrawerTransaction(tx) &&
        isTimestampInTimeframe(tx.created_at, timeframe, undefined, customDateRange)
    );
  }, [drawerTransactions, timeframe, customDateRange]);

  // Core system drawer categories (always visible, excluding Due Collection) plus any other non-custom categories present in transactions
  const systemDrawerCategories = useMemo(() => {
    const customSet = new Set(drawerCategories.map(c => c.trim().toLowerCase()));
    const seen = new Set<string>();
    const ordered: string[] = [];

    const addUnique = (rawCat: string) => {
      const cat = rawCat.trim();
      if (!cat || isDueCollectionCategory(cat)) return;
      const lower = cat.toLowerCase();
      if (customSet.has(lower) || seen.has(lower)) return;
      seen.add(lower);
      ordered.push(cat);
    };

    SYSTEM_DRAWER_CATEGORIES.forEach(addUnique);

    const extra: string[] = [];
    drawerTransactions.forEach(tx => {
      if (isDueCollectionDrawerTransaction(tx)) return;
      const cat = (tx.category || '').trim();
      if (!cat || isDueCollectionCategory(cat)) return;
      const lower = cat.toLowerCase();
      if (!customSet.has(lower) && !seen.has(lower)) {
        seen.add(lower);
        extra.push(cat);
      }
    });
    extra.sort().forEach(cat => ordered.push(cat));

    return ordered;
  }, [drawerTransactions, drawerCategories]);

  const hasAdjustmentLogs = useMemo(() => logs.some(l => l.type === 'ADJUSTMENT'), [logs]);

  const periodDefectedItems = useMemo(() => {
    return defectedItems.filter(item => isTimestampInTimeframe(item.created_at, timeframe, undefined, customDateRange));
  }, [defectedItems, timeframe, customDateRange]);

  const periodDues = useMemo(() => {
    return dues.filter(d => isTimestampInTimeframe(d.created_at, timeframe, undefined, customDateRange));
  }, [dues, timeframe, customDateRange]);

  const filteredDrawerTransactions = useMemo(() => {
    return periodDrawerTransactions.filter(tx => {
      if (drawerFilterType !== 'ALL' && tx.type !== drawerFilterType) {
        return false;
      }
      if (drawerCategoryFilter !== 'ALL') {
        if (!tx.category || tx.category !== drawerCategoryFilter) {
          return false;
        }
      }
      if (drawerSearchQuery.trim()) {
        const q = banglaToEnglishDigits(drawerSearchQuery).toLowerCase().trim();
        const matchNotes = banglaToEnglishDigits(tx.notes || '').toLowerCase().includes(q);
        const matchCategory =
          tx.category?.toLowerCase().includes(q) ||
          formatDrawerCategoryLabel(tx.category, language).toLowerCase().includes(q);
        const matchBy = tx.recorded_by?.toLowerCase().includes(q);
        const matchAmt = String(tx.amount_bdt).includes(q);
        if (!matchNotes && !matchCategory && !matchBy && !matchAmt) return false;
      }
      return true;
    });
  }, [periodDrawerTransactions, drawerFilterType, drawerCategoryFilter, drawerSearchQuery, language]);

  // Top-level Double-Entry Period Cash Financials (unpolluted by Cash Drawer category filter & never double-counting unpaid dues)
  const periodFinancials = useMemo(() => {
    return computePeriodFinancials({
      analyticsSummary,
      drawerTransactions,
      dues,
      timeframe,
      customRange: customDateRange,
    });
  }, [analyticsSummary, drawerTransactions, dues, timeframe, customDateRange]);

  const summaryCashBalance = useMemo(() => {
    return computeCashDrawerBalance({
      drawerTransactions,
      upToDate: activeBounds.end,
    });
  }, [drawerTransactions, activeBounds.end]);

  const drawerSummary = useMemo(() => {
    let totalIncome = 0;
    let totalExpense = 0;
    // When a specific category filter is chosen, show period totals for that category in the Cash Drawer Ledger section
    const targetTransactions = drawerCategoryFilter === 'ALL'
      ? periodDrawerTransactions
      : periodDrawerTransactions.filter(tx => tx.category === drawerCategoryFilter);

    targetTransactions.forEach(tx => {
      if (tx.type === 'INCOME') {
        totalIncome += tx.amount_bdt || 0;
      } else {
        totalExpense += tx.amount_bdt || 0;
      }
    });

    const cumulativeBalance = computeCashDrawerBalance({
      drawerTransactions,
      upToDate: activeBounds.end,
      categoryFilter: drawerCategoryFilter,
    });

    const useServerCashBalance =
      drawerCategoryFilter === 'ALL' &&
      pagination.drawer.hasMore &&
      timeframe !== 'today' &&
      timeframe !== 'this_week';

    return {
      totalIncome,
      totalExpense,
      cashBalanceBDT: useServerCashBalance ? cashDrawerBalance.cashBalanceBDT : cumulativeBalance.cashBalanceBDT,
      cumulativeIncomeBDT: cumulativeBalance.cumulativeIncomeBDT,
      cumulativeExpenseBDT: cumulativeBalance.cumulativeExpenseBDT,
      pureProfitBDT: periodFinancials.pureProfitBDT,
    };
  }, [periodDrawerTransactions, drawerTransactions, drawerCategoryFilter, activeBounds.end, periodFinancials.pureProfitBDT, pagination.drawer.hasMore, timeframe, cashDrawerBalance.cashBalanceBDT]);

  // Enrich single log helper across all related databases
  const enrichSingleLog = useCallback(
    (log: InventoryLog) =>
      enrichAuditLog(
        log,
        variants,
        products,
        categories,
        dues,
        drawerTransactions,
        specialCustomers,
        generalCustomerSales
      ),
    [variants, products, categories, dues, drawerTransactions, specialCustomers, generalCustomerSales]
  );

  // Enrich all logs currently cached in memory (up to real-time window of 500)
  const enrichedLogs = useMemo(() => {
    return logs.map(enrichSingleLog);
  }, [logs, enrichSingleLog]);

  // Filter in-memory enriched audit logs (used for offline/local fallback & <=500-row datasets)
  const filteredAuditLogs = useMemo(() => {
    const hasActiveSearch = searchQuery.trim().length > 0;

    return enrichedLogs.filter(item => {
      const { log, isReturn } = item;

      // When user is actively searching or selected ALL_TIME scope, search across all history
      if (!hasActiveSearch && auditScope === 'PERIOD') {
        if (!isTimestampInTimeframe(log.created_at, timeframe, undefined, customDateRange)) {
          return false;
        }
      }

      if (selectedTypeFilter === 'RETURN') {
        if (!isReturn) return false;
      } else if (selectedTypeFilter === 'RESTOCK') {
        if (log.type !== 'RESTOCK' || isReturn) return false;
      } else if (selectedTypeFilter !== 'ALL' && log.type !== selectedTypeFilter) {
        return false;
      }

      if (hasActiveSearch && !matchesThoroughAuditSearch(item, searchQuery)) {
        return false;
      }

      return true;
    });
  }, [enrichedLogs, timeframe, customDateRange, auditScope, selectedTypeFilter, searchQuery]);

  const activeIsoBounds = useMemo<LogTimeBounds>(
    () => ({
      startIso: activeBounds.start.toISOString(),
      endIso: activeBounds.end.toISOString(),
    }),
    [activeBounds]
  );

  const hasActiveSearch = searchQuery.trim().length > 0;
  const effectiveAuditScope: 'PERIOD' | 'ALL_TIME' = hasActiveSearch ? 'ALL_TIME' : auditScope;
  const logsHeadSignature = `${logs.length}:${logs[0]?.id || ''}:${logs[logs.length - 1]?.id || ''}`;

  // Clear cursor/page caches when scope, timeframe, or live logs stream changes
  useEffect(() => {
    pageAnchorsRef.current.clear();
    pageRowsCacheRef.current.clear();
    filteredPagerRef.current.clear();
    setDbPageRows(null);
    setDbFilteredHasNext(false);
    setDbFilteredKnownTotal(0);
  }, [effectiveAuditScope, timeframe, customDateRange, logsHeadSignature]);

  // Always reset to Page 1 when filters or search change
  useEffect(() => {
    setAuditPage(1);
    setPageJumpInput('');
  }, [auditScope, selectedTypeFilter, searchQuery, timeframe, customDateRange]);

  // Hydrate historical logs/drawer/dues on-demand when viewing a broader timeframe outside live tail
  const needsRangeHydration =
    pagination.logs.hasMore || pagination.drawer.hasMore || pagination.dues.hasMore;
  useEffect(() => {
    if (!hasFirebaseSession || !isCloudSynced || !needsRangeHydration) return;
    if (activeIsoBounds.startIso) {
      void ensureLogsLoadedForRange(activeIsoBounds.startIso);
    }
  }, [hasFirebaseSession, isCloudSynced, needsRangeHydration, activeIsoBounds.startIso, ensureLogsLoadedForRange]);

  // Fetch true server-side counts across Firestore `inventory_logs` ONLY when collection is paginated
  useEffect(() => {
    if (!hasFirebaseSession || !isCloudSynced) {
      setDbTotalLogsCount(null);
      setDbPeriodLogsCount(null);
      return;
    }

    if (!pagination.logs.hasMore) {
      setDbTotalLogsCount(logs.length);
      setDbPeriodLogsCount(
        logs.filter(l => isTimestampInTimeframe(l.created_at, timeframe, undefined, customDateRange)).length
      );
      return;
    }

    let cancelled = false;
    fetchInventoryLogsCount()
      .then((count) => {
        if (!cancelled) setDbTotalLogsCount(count);
      })
      .catch((err) => {
        console.warn('Could not fetch total inventory_logs count:', err);
      });

    fetchInventoryLogsCount(activeIsoBounds)
      .then((count) => {
        if (!cancelled) setDbPeriodLogsCount(count);
      })
      .catch((err) => {
        console.warn('Could not fetch period inventory_logs count:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [hasFirebaseSession, isCloudSynced, pagination.logs.hasMore, activeIsoBounds, logsHeadSignature, timeframe, customDateRange]);

  const allDatabaseDisplayCount = useMemo(() => {
    if (dbTotalLogsCount !== null) {
      return Math.max(dbTotalLogsCount, enrichedLogs.length);
    }
    return enrichedLogs.length;
  }, [dbTotalLogsCount, enrichedLogs.length]);

  const isPeriodExceedingMemoryWindow =
    effectiveAuditScope === 'PERIOD' &&
    dbPeriodLogsCount !== null &&
    dbPeriodLogsCount > logs.length;

  const isAllDbUsingFirestorePaging =
    hasFirebaseSession &&
    isCloudSynced &&
    effectiveAuditScope === 'ALL_TIME' &&
    !hasActiveSearch &&
    dbTotalLogsCount !== null &&
    dbTotalLogsCount > 0;

  const isPeriodUsingFirestorePaging =
    hasFirebaseSession &&
    isCloudSynced &&
    isPeriodExceedingMemoryWindow &&
    !hasActiveSearch;

  const isUsingFirestorePageLoader = isAllDbUsingFirestorePaging || isPeriodUsingFirestorePaging;

  const isUsingFullDbSearchScan =
    hasFirebaseSession &&
    isCloudSynced &&
    hasActiveSearch &&
    dbTotalLogsCount !== null &&
    dbTotalLogsCount > logs.length;

  // Effect 1: On-demand page-based Firestore loader (loads ONLY the selected 100-row page)
  useEffect(() => {
    if (!isUsingFirestorePageLoader) {
      setDbPageRows(null);
      setDbPageLoading(false);
      setDbPageError(null);
      return;
    }

    const totalScopeCount =
      effectiveAuditScope === 'ALL_TIME'
        ? Math.max(dbTotalLogsCount ?? 0, logs.length)
        : Math.max(dbPeriodLogsCount ?? 0, 0);

    // For filtered subsets where the entire dataset is already in memory (<= 500), filter locally without extra reads
    if (
      selectedTypeFilter !== 'ALL' &&
      effectiveAuditScope === 'ALL_TIME' &&
      totalScopeCount <= logs.length
    ) {
      setDbPageRows(null);
      setDbPageLoading(false);
      setDbPageError(null);
      return;
    }

    let cancelled = false;
    setDbPageError(null);

    if (selectedTypeFilter === 'ALL') {
      const cachedRaw = pageRowsCacheRef.current.get(auditPage);
      if (cachedRaw) {
        setDbPageRows(cachedRaw.map(enrichSingleLog));
        setDbPageLoading(false);
        return;
      }

      setDbPageLoading(true);
      fetchInventoryLogsPage({
        page: auditPage,
        totalCount: totalScopeCount,
        pageSize: AUDIT_PAGE_SIZE,
        anchors: pageAnchorsRef.current,
        bounds: effectiveAuditScope === 'PERIOD' ? activeIsoBounds : undefined,
      })
        .then((res) => {
          if (cancelled) return;
          pageRowsCacheRef.current.set(res.page, res.logs);
          if (res.page !== auditPage) {
            setAuditPage(res.page);
          }
          setDbPageRows(res.logs.map(enrichSingleLog));
          setDbPageLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          console.warn('Firestore audit page load failed:', err);
          setDbPageError(
            language === 'bn'
              ? 'ডাটাবেজ থেকে এই পৃষ্ঠার তথ্য লোড করা যায়নি। স্থানীয় ক্যাশ দেখানো হচ্ছে।'
              : 'Could not load this page from cloud database. Showing cached records.'
          );
          setDbPageRows(null);
          setDbPageLoading(false);
        });
    } else {
      const filterKey = `${effectiveAuditScope}:${selectedTypeFilter}`;
      let pagerState = filteredPagerRef.current.get(filterKey);
      if (!pagerState) {
        pagerState = createEmptyFilteredPagerState();
        filteredPagerRef.current.set(filterKey, pagerState);
      }

      const cachedFilteredPage = pagerState.pages.get(auditPage);
      if (cachedFilteredPage) {
        const totalLoaded =
          Array.from(pagerState.pages.values()).reduce((sum, arr) => sum + arr.length, 0) +
          pagerState.pendingBuffer.length;
        setDbPageRows(cachedFilteredPage.map(enrichSingleLog));
        setDbFilteredHasNext(
          pagerState.pages.has(auditPage + 1) ||
            pagerState.pendingBuffer.length > 0 ||
            !pagerState.exhausted
        );
        setDbFilteredKnownTotal(totalLoaded);
        setDbPageLoading(false);
        return;
      }

      setDbPageLoading(true);
      fetchFilteredInventoryLogsPage({
        page: auditPage,
        typeFilter: selectedTypeFilter,
        state: pagerState,
        pageSize: AUDIT_PAGE_SIZE,
        bounds: effectiveAuditScope === 'PERIOD' ? activeIsoBounds : undefined,
      })
        .then((res) => {
          if (cancelled) return;
          setDbPageRows(res.logs.map(enrichSingleLog));
          setDbFilteredHasNext(res.hasNextPage);
          setDbFilteredKnownTotal(res.knownTotalMatched);
          setDbPageLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          console.warn('Firestore filtered audit page load failed:', err);
          setDbPageError(
            language === 'bn'
              ? 'ফিল্টারকৃত পৃষ্ঠা ডাটাবেজ থেকে লোড করা যায়নি।'
              : 'Could not load filtered page from database.'
          );
          setDbPageRows(null);
          setDbPageLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    isUsingFirestorePageLoader,
    auditPage,
    selectedTypeFilter,
    effectiveAuditScope,
    dbTotalLogsCount,
    dbPeriodLogsCount,
    logs.length,
    activeIsoBounds,
    enrichSingleLog,
    language,
    dbReloadNonce,
  ]);

  // Effect 2: Progressive full-database search only when DB has more records than the 500-log memory window
  useEffect(() => {
    if (!isUsingFullDbSearchScan) {
      setDbSearchState({ active: false, scanning: false, scanned: 0, matches: [] });
      return;
    }

    const controller = new AbortController();
    // Show immediate matches from memory first while scanning older cloud history
    setDbSearchState({
      active: true,
      scanning: true,
      scanned: Math.min(logs.length, dbTotalLogsCount ?? logs.length),
      matches: filteredAuditLogs,
    });

    const timer = window.setTimeout(async () => {
      try {
        const indexedRaw = await searchInventoryLogsIndexed(searchQuery);
        if (controller.signal.aborted) return;
        if (indexedRaw.length > 0) {
          const indexedMatched = indexedRaw
            .map(enrichSingleLog)
            .filter(item => {
              if (selectedTypeFilter === 'RETURN' && !item.isReturn) return false;
              if (selectedTypeFilter === 'RESTOCK' && (item.log.type !== 'RESTOCK' || item.isReturn)) {
                return false;
              }
              if (
                selectedTypeFilter !== 'ALL' &&
                selectedTypeFilter !== 'RETURN' &&
                selectedTypeFilter !== 'RESTOCK' &&
                item.log.type !== selectedTypeFilter
              ) {
                return false;
              }
              return matchesThoroughAuditSearch(item, searchQuery);
            });
          const mergedMap = new Map<string, EnrichedAuditLogData>();
          filteredAuditLogs.forEach(item => mergedMap.set(item.log.id, item));
          indexedMatched.forEach(item => mergedMap.set(item.log.id, item));
          setDbSearchState({
            active: true,
            scanning: false,
            scanned: indexedRaw.length,
            matches: Array.from(mergedMap.values()),
          });
          return;
        }
      } catch {
        // Fall through to bounded batch scan
      }

      if (controller.signal.aborted) return;

      searchInventoryLogsAcrossDb({
        enrichFn: enrichSingleLog,
        matchesFn: (item) => {
          if (selectedTypeFilter === 'RETURN' && !item.isReturn) return false;
          if (selectedTypeFilter === 'RESTOCK' && (item.log.type !== 'RESTOCK' || item.isReturn)) {
            return false;
          }
          if (
            selectedTypeFilter !== 'ALL' &&
            selectedTypeFilter !== 'RETURN' &&
            selectedTypeFilter !== 'RESTOCK' &&
            item.log.type !== selectedTypeFilter
          ) {
            return false;
          }
          return matchesThoroughAuditSearch(item, searchQuery);
        },
        signal: controller.signal,
        onProgress: (matches, scannedDocs, done) => {
          if (controller.signal.aborted) return;
          setDbSearchState({
            active: true,
            scanning: !done,
            scanned: scannedDocs,
            matches,
          });
        },
      }).catch((err) => {
        if (!controller.signal.aborted) {
          console.warn('Full database search interrupted:', err);
          setDbSearchState((prev) => ({ ...prev, scanning: false }));
        }
      });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // Intentionally exclude filteredAuditLogs array ref churn except via searchQuery/selectedTypeFilter/logsHeadSignature
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUsingFullDbSearchScan, searchQuery, selectedTypeFilter, dbTotalLogsCount, logsHeadSignature, enrichSingleLog]);

  // Resolved pagination state for the active mode (100 rows per page)
  const isDbFilteredPagingActive =
    isUsingFirestorePageLoader &&
    selectedTypeFilter !== 'ALL' &&
    (effectiveAuditScope === 'PERIOD' || (dbTotalLogsCount ?? 0) > logs.length) &&
    dbPageRows !== null;

  const isDbDirectPagingActive =
    isUsingFirestorePageLoader &&
    selectedTypeFilter === 'ALL' &&
    dbPageRows !== null;

  const activeAuditTotalCount = useMemo(() => {
    if (isUsingFullDbSearchScan && dbSearchState.active) {
      return dbSearchState.matches.length;
    }
    if (isDbDirectPagingActive) {
      return effectiveAuditScope === 'ALL_TIME'
        ? allDatabaseDisplayCount
        : Math.max(dbPeriodLogsCount ?? 0, 0);
    }
    if (isDbFilteredPagingActive) {
      return dbFilteredKnownTotal;
    }
    return filteredAuditLogs.length;
  }, [
    isUsingFullDbSearchScan,
    dbSearchState.active,
    dbSearchState.matches.length,
    isDbDirectPagingActive,
    effectiveAuditScope,
    allDatabaseDisplayCount,
    dbPeriodLogsCount,
    isDbFilteredPagingActive,
    dbFilteredKnownTotal,
    filteredAuditLogs.length,
  ]);

  const auditPageRange = useMemo(
    () => computePageRange(auditPage, activeAuditTotalCount, AUDIT_PAGE_SIZE),
    [auditPage, activeAuditTotalCount]
  );

  const displayedAuditRows = useMemo(() => {
    if (isUsingFullDbSearchScan && dbSearchState.active) {
      return sliceAuditPage(dbSearchState.matches, auditPage, AUDIT_PAGE_SIZE);
    }
    if (isUsingFirestorePageLoader && dbPageRows !== null) {
      return dbPageRows;
    }
    return sliceAuditPage(filteredAuditLogs, auditPage, AUDIT_PAGE_SIZE);
  }, [
    isUsingFullDbSearchScan,
    dbSearchState.active,
    dbSearchState.matches,
    isUsingFirestorePageLoader,
    dbPageRows,
    filteredAuditLogs,
    auditPage,
  ]);

  const visiblePageTokens = useMemo(
    () => buildVisiblePageTokens(auditPageRange.page, auditPageRange.totalPages),
    [auditPageRange.page, auditPageRange.totalPages]
  );

  const thisWeekRangeLabel = useMemo(() => {
    const { start, end } = getTimeframeBounds('this_week');
    const locale = language === 'bn' ? 'bn-BD' : 'en-GB';
    const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
    const startStr = start.toLocaleDateString(locale, opts);
    const endStr = end.toLocaleDateString(locale, opts);
    return formatDateKey(start) === formatDateKey(end) ? startStr : `${startStr} – ${endStr}`;
  }, [language]);

  const thisMonthLabel = useMemo(() => {
    const { start } = getTimeframeBounds('this_month');
    return start.toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [language]);

  const thisYearLabel = useMemo(() => {
    const { start } = getTimeframeBounds('this_year');
    return language === 'bn' ? toBanglaDigits(start.getFullYear()) : String(start.getFullYear());
  }, [language]);

  const customRangeLabel = useMemo(() => {
    const locale = language === 'bn' ? 'bn-BD' : 'en-GB';
    const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
    const startStr = activeBounds.start.toLocaleDateString(locale, opts);
    const endStr = activeBounds.end.toLocaleDateString(locale, opts);
    return formatDateKey(activeBounds.start) === formatDateKey(activeBounds.end)
      ? startStr
      : `${startStr} – ${endStr}`;
  }, [activeBounds, language]);

  const periodFileSlug = useMemo(() => {
    if (timeframe === 'custom') {
      return `${formatDateKey(activeBounds.start)}-to-${formatDateKey(activeBounds.end)}`;
    }
    return timeframe;
  }, [timeframe, activeBounds]);

  // Smart Offline HTML Report Export Handlers
  const getTimeframeLabel = () => {
    if (timeframe === 'today') return language === 'bn' ? 'আজ' : 'Today';
    if (timeframe === 'this_week') {
      return language === 'bn' ? `এই সপ্তাহ (${thisWeekRangeLabel})` : `This Week (${thisWeekRangeLabel})`;
    }
    if (timeframe === 'this_month') {
      return language === 'bn' ? `এই মাস (${thisMonthLabel})` : `This Month (${thisMonthLabel})`;
    }
    if (timeframe === 'this_year') {
      return language === 'bn' ? `এই বছর (${thisYearLabel})` : `This Year (${thisYearLabel})`;
    }
    if (timeframe === 'custom') return customRangeLabel;
    return language === 'bn' ? `এই মাস (${thisMonthLabel})` : `This Month (${thisMonthLabel})`;
  };

  const handleExportSummaryReport = () => {
    const isBn = language === 'bn';
    const wholesaleRetailDiff = analyticsSummary.totalRetailValuationBDT - analyticsSummary.totalWholesaleValuationBDT;
    let totalPieceUnits = 0;
    let totalGaugeUnits = 0;
    variants.forEach(v => {
      const prod = products.find(p => p.id === v.product_id);
      const q = Math.max(0, v.stock_quantity);
      if (getUnitForParentCategory(prod?.parent_category) === 'GAUGE') {
        totalGaugeUnits += q;
      } else {
        totalPieceUnits += q;
      }
    });
    const dualPhysicalUnitsText = formatDualUnitTotals(totalPieceUnits, totalGaugeUnits, language);

    let defectedPieceUnits = 0;
    let defectedGaugeUnits = 0;
    periodDefectedItems.forEach(i => {
      if (resolveStockUnit({ unit: i.unit, parentCategory: i.parent_category }) === 'GAUGE') {
        defectedGaugeUnits += i.quantity;
      } else {
        defectedPieceUnits += i.quantity;
      }
    });
    const dualDefectedText = formatDualUnitTotals(defectedPieceUnits, defectedGaugeUnits, language);
    const totalDefectedValue = Math.round(periodDefectedItems.reduce((s, i) => s + i.quantity * i.unit_price_bdt, 0));
    const periodText = getTimeframeLabel();

    const drawerIncomeCount = periodDrawerTransactions.filter(tx => tx.type === 'INCOME').length;
    const drawerExpenseCount = periodDrawerTransactions.filter(tx => tx.type === 'EXPENSE').length;

    const dueStats = analyticsSummary.dueAnalytics ?? {
      totalOutstandingDueBDT: 0,
      totalInitialCreditBDT: 0,
      totalCollectedFromDuesBDT: 0,
      activeDueAccountsCount: 0,
      settledDueAccountsCount: 0,
    };

    const totalShopOpenDueBDT = dues.reduce(
      (sum, d) => sum + (d.status !== 'PAID' && d.due_amount_bdt > 0 ? d.due_amount_bdt : 0),
      0
    );

    // Strictly period-scoped audit logs (independent of UI search/scope toggles)
    const periodAuditLogs = enrichedLogs.filter(item =>
      isTimestampInTimeframe(item.log.created_at, timeframe, undefined, customDateRange)
    );
    const discountedSalesCount = periodAuditLogs.filter(
      item => item.log.type === 'SALE' && !item.isReturn && item.financials.discountAmount > 0
    ).length;
    const salesEventsCount = periodAuditLogs.filter(
      item => item.log.type === 'SALE' && !item.isReturn
    ).length;
    const returnEventsCount = periodAuditLogs.filter(item => item.isReturn).length;
    const restockEventsCount = periodAuditLogs.filter(
      item => item.log.type === 'RESTOCK' && !item.isReturn
    ).length;

    let grossPieceUnitsSold = 0;
    let grossGaugeUnitsSold = 0;
    let netPieceStockDelta = 0;
    let netGaugeStockDelta = 0;
    periodAuditLogs.forEach(item => {
      const itemUnit = resolveStockUnit({
        unit: item.unit ?? item.log.unit,
        parentCategory: item.product?.parent_category || item.category?.parent_category,
      });
      const delta = item.log.change_amount || 0;
      if (itemUnit === 'GAUGE') {
        netGaugeStockDelta += delta;
        if (item.log.type === 'SALE' && !item.isReturn) {
          grossGaugeUnitsSold += Math.abs(delta);
        }
      } else {
        netPieceStockDelta += delta;
        if (item.log.type === 'SALE' && !item.isReturn) {
          grossPieceUnitsSold += Math.abs(delta);
        }
      }
    });
    const dualGrossSoldText = formatDualUnitTotals(grossPieceUnitsSold, grossGaugeUnitsSold, language);
    const dualNetSoldText = formatDualUnitTotals(
      analyticsSummary.totalPieceUnitsSold ?? analyticsSummary.totalUnitsSold,
      analyticsSummary.totalGaugeUnitsSold ?? 0,
      language
    );
    const dualReturnedText = formatDualUnitTotals(
      analyticsSummary.totalPieceUnitsReturned ?? analyticsSummary.totalUnitsReturned,
      analyticsSummary.totalGaugeUnitsReturned ?? 0,
      language
    );
    const netDeltaParts: string[] = [];
    if (netPieceStockDelta !== 0 || netGaugeStockDelta === 0) {
      netDeltaParts.push(formatSignedUnitQuantity(netPieceStockDelta, 'PIECE', language));
    }
    if (netGaugeStockDelta !== 0) {
      netDeltaParts.push(formatSignedUnitQuantity(netGaugeStockDelta, 'GAUGE', language));
    }
    const netLogDeltaText = netDeltaParts.join(' + ');
    const totalReturnRefundedBDT = analyticsSummary.totalReturnRefundedBDT ?? 0;

    const kpiRows: (string | number)[][] = [
      [
        isBn ? 'বিক্রয় আয় (ডিসকাউন্ট বাদে)' : 'Sales Revenue (After Discounts)',
        dualGrossSoldText,
        formatReportCurrency(analyticsSummary.totalRevenueBDT, language),
        isBn
          ? `মোট বিক্রয় মূল্য থেকে ডিসকাউন্ট (${formatReportCurrency(analyticsSummary.totalDiscountGivenBDT, language)}) বাদ · দৈনিক গড়: ${formatReportCurrency(analyticsSummary.averageDailySalesBDT, language)}`
          : `Gross sales minus discounts (${formatReportCurrency(analyticsSummary.totalDiscountGivenBDT, language)}) · Daily avg: ${formatReportCurrency(analyticsSummary.averageDailySalesBDT, language)}`,
      ],
      [
        isBn ? 'ক্যাশ ড্রয়ার ব্যালেন্স' : 'Cash Drawer Balance',
        '—',
        formatReportCurrency(summaryCashBalance.cashBalanceBDT, language),
        isBn
          ? `ড্রয়ার আয়: +${formatReportCurrency(periodFinancials.drawerIncomeBDT, language)} · ড্রয়ার ব্যয় (রিফান্ড ও রিস্টকসহ): -${formatReportCurrency(periodFinancials.drawerExpenseBDT, language)}`
          : `Drawer income: +${formatReportCurrency(periodFinancials.drawerIncomeBDT, language)} · Drawer expense (incl. refunds & drawer restocks): -${formatReportCurrency(periodFinancials.drawerExpenseBDT, language)}`,
      ],
      [
        isBn ? 'বাকি হিসাব (নির্বাচিত সময়কালে)' : 'Credit & Dues (Selected Period)',
        isBn
          ? `${formatReportNumber(dueStats.activeDueAccountsCount, language)} বকেয়া · ${formatReportNumber(dueStats.settledDueAccountsCount, language)} পরিশোধিত`
          : `${dueStats.activeDueAccountsCount} open · ${dueStats.settledDueAccountsCount} settled`,
        formatReportCurrency(dueStats.totalOutstandingDueBDT, language),
        (() => {
          const periodNewCreditBDT = Math.max(periodFinancials.saleTimeDueIssuedBDT, dueStats.totalInitialCreditBDT);
          const returnWaivedBDT = dueStats.totalReturnDueWaivedBDT || 0;
          const waivedSegment =
            returnWaivedBDT > 0
              ? isBn
                ? ` · রিটার্নে বাকি মওকুফ: ${formatReportCurrency(returnWaivedBDT, language)}`
                : ` · Waived on return: ${formatReportCurrency(returnWaivedBDT, language)}`
              : '';
          return isBn
            ? `নতুন বাকি প্রদান: ${formatReportCurrency(periodNewCreditBDT, language)} · বকেয়া আদায়: ${formatReportCurrency(dueStats.totalCollectedFromDuesBDT, language)}${waivedSegment} (মোট চলমান বকেয়া: ${formatReportCurrency(totalShopOpenDueBDT, language)})`
            : `New credit: ${formatReportCurrency(periodNewCreditBDT, language)} · Collected: ${formatReportCurrency(dueStats.totalCollectedFromDuesBDT, language)}${waivedSegment} (All-time open due: ${formatReportCurrency(totalShopOpenDueBDT, language)})`;
        })(),
      ],
      [
        isBn ? 'প্রদত্ত ডিসকাউন্ট' : 'Total Discounts Given',
        isBn
          ? `${formatReportNumber(discountedSalesCount, language)} টি বিল`
          : `${formatReportNumber(discountedSalesCount, language)} bills`,
        formatReportCurrency(analyticsSummary.totalDiscountGivenBDT, language),
        isBn
          ? `নির্বাচিত সময়কালে (${periodText}) ক্রেতাদের প্রদত্ত মোট ছাড়`
          : `Total bill discounts granted during ${periodText}`,
      ],
      [
        isBn ? 'পণ্য রিটার্ন (ফেরত)' : 'Customer Returns',
        dualReturnedText,
        formatReportCurrency(totalReturnRefundedBDT, language),
        (() => {
          const waivedAmt = dueStats.totalReturnDueWaivedBDT || 0;
          const waivedNote =
            waivedAmt > 0
              ? isBn
                ? ` · বাকি মওকুফ: ${formatReportCurrency(waivedAmt, language)}`
                : ` · Due waived: ${formatReportCurrency(waivedAmt, language)}`
              : '';
          return isBn
            ? `বাকি মওকুফ বাদে প্রকৃত নগদ রিফান্ড (ড্রয়ার ব্যয়ে অন্তর্ভুক্ত)${waivedNote}`
            : `Actual cash refunded after due waiver (included in Drawer Expense)${waivedNote}`;
        })(),
      ],
      [
        isBn ? 'বিক্রিত স্টকের পাইকারি মূল্যায়ন' : 'Sold Stock Wholesale Valuation',
        dualNetSoldText,
        formatReportCurrency(analyticsSummary.soldWholesaleValuationBDT, language),
        isBn
          ? 'নিট বিক্রিত পণ্যের পাইকারি ক্রয় মূল্য'
          : 'Wholesale cost of net sold items',
      ],
      [
        isBn ? 'খুচরা স্টক মূল্যায়ন (বর্তমান)' : 'Retail Stock Valuation (Current)',
        dualPhysicalUnitsText,
        formatReportCurrency(analyticsSummary.totalRetailValuationBDT, language),
        isBn
          ? `গড় খুচরা দর: ${formatReportCurrency(analyticsSummary.averageRetailPriceBDT, language)}`
          : `Avg retail/unit: ${formatReportCurrency(analyticsSummary.averageRetailPriceBDT, language)}`,
      ],
      [
        isBn ? 'পাইকারি স্টক মূল্যায়ন (বর্তমান)' : 'Wholesale Stock Valuation (Current)',
        dualPhysicalUnitsText,
        formatReportCurrency(analyticsSummary.totalWholesaleValuationBDT, language),
        isBn
          ? `গড় পাইকারি দর: ${formatReportCurrency(analyticsSummary.averageWholesalePriceBDT, language)} · খুচরা-পাইকারি পার্থক্য: ${formatReportCurrency(wholesaleRetailDiff, language)}`
          : `Avg wholesale/unit: ${formatReportCurrency(analyticsSummary.averageWholesalePriceBDT, language)} · Retail spread: ${formatReportCurrency(wholesaleRetailDiff, language)}`,
      ],
      [
        isBn ? 'ত্রুটিযুক্ত পণ্য' : 'Defected Items',
        dualDefectedText,
        formatReportCurrency(totalDefectedValue, language),
        isBn
          ? `${formatReportNumber(periodDefectedItems.length, language)} টি রেকর্ড`
          : `${periodDefectedItems.length} logged records`,
      ],
      [
        isBn ? 'অবশিষ্ট আয় (বাকি, আদায় ও ক্যাশ ড্রয়ার সমন্বয়ের পর)' : 'Remaining Income (After Due, Collection & Cash Drawer Adjustment)',
        '—',
        formatReportCurrency(periodFinancials.pureProfitBDT, language),
        formatSummaryReportRemainingIncomeNote(
          {
            salesRevenueBDT: periodFinancials.salesRevenueBDT,
            periodUnpaidDueBDT: periodFinancials.periodUnpaidDueBDT,
            samePeriodReturnDueWaivedBDT: periodFinancials.samePeriodReturnDueWaivedBDT,
            returnRefundedBDT: totalReturnRefundedBDT,
            drawerIncomeBDT: periodFinancials.drawerIncomeBDT,
            drawerExpenseBDT: periodFinancials.drawerExpenseBDT,
            pureProfitBDT: periodFinancials.pureProfitBDT,
            priorPeriodDueCollectedBDT: periodFinancials.priorPeriodDueCollectedBDT,
            samePeriodDueCollectedBDT: periodFinancials.samePeriodDueCollectedBDT,
            dueCollectedBDT: periodFinancials.dueCollectedBDT,
          },
          language,
          amt => formatReportCurrency(amt, language)
        ),
      ],
    ];

    const summaryKpiTotalIdx = kpiRows.length - 1;

    const auditHistoryRows: (string | number)[][] = periodAuditLogs.map(item => {
      const { log, product, variant, receiptNumber, isReturn, paymentMethod, customerInfo, financials, linkedDue } = item;
      const productTitle = product?.name || log.product_name || log.sku || '—';
      const sizeVal = log.size || variant?.size || '';
      const colorVal = log.color || variant?.color || '';
      const sizeColorText = [sizeVal, colorVal].filter(Boolean).join(' / ');
      const garmentLabel = sizeColorText ? `${productTitle} (${sizeColorText})` : productTitle;

      const typeText = item.isExchange
        ? isReturn
          ? isBn ? 'এক্সচেঞ্জ (ফেরত)' : 'Exchange (In)'
          : isBn ? 'এক্সচেঞ্জ (নতুন)' : 'Exchange (Out)'
        : isReturn
          ? isBn ? 'রিটার্ন' : 'Return'
          : log.type === 'SALE'
            ? isBn ? 'বিক্রয়' : 'Sale'
            : log.type === 'RESTOCK'
              ? isBn ? 'রিস্টক' : 'Restock'
              : isBn ? 'সমন্বয়' : log.type;

      const discountCell =
        log.type === 'SALE' && !isReturn && financials.discountAmount > 0
          ? formatReportCurrency(financials.discountAmount, language)
          : '—';

      const amountCell = isReturn
        ? formatReportCurrency(
            financials.refundAmount && financials.refundAmount > 0
              ? financials.refundAmount
              : financials.grossRetailTotal,
            language
          )
        : log.type === 'SALE'
          ? formatReportCurrency(financials.netSaleTotal, language)
          : log.type === 'RESTOCK'
            ? formatReportCurrency(financials.totalWholesaleCost, language)
            : '—';

      const customerLabel = customerInfo?.name
        ? `${customerInfo.name}${customerInfo.phone ? ` (${customerInfo.phone})` : ''}`
        : customerInfo?.ref || '';

      const openDueAmt = financials.dueAmount ?? 0;
      const waivedDueAmt = financials.returnWaivedDueAmount ?? 0;
      const saleDueAmt = financials.saleTimeDueAmount ?? 0;
      const dueTag =
        log.type === 'SALE' && !isReturn
          ? openDueAmt > 0
            ? isBn
              ? `বাকি: ${formatReportCurrency(openDueAmt, language)}`
              : `Due: ${formatReportCurrency(openDueAmt, language)}`
            : waivedDueAmt > 0
              ? isBn
                ? `রিটার্নে বাকি মওকুফ: ${formatReportCurrency(waivedDueAmt, language)}`
                : `Due waived on return: ${formatReportCurrency(waivedDueAmt, language)}`
              : saleDueAmt > 0
                ? isBn
                  ? `বাকি পরিশোধিত (${formatReportCurrency(saleDueAmt, language)})`
                  : `Due settled (${formatReportCurrency(saleDueAmt, language)})`
                : ''
          : '';

      const refundTag = isReturn
        ? financials.refundAmount && financials.refundAmount > 0
          ? isBn
            ? `রিফান্ড: ${formatReportCurrency(financials.refundAmount, language)}`
            : `Refunded: ${formatReportCurrency(financials.refundAmount, language)}`
          : isBn
            ? 'নগদ ফেরত নেই'
            : 'No cash refund'
        : '';

      const exchangedTag = item.exchangedToReceipt
        ? isBn
          ? `এক্সচেঞ্জকৃত → #${item.exchangedToReceipt}${item.exchangedToProductName ? ` (${item.exchangedToProductName})` : ''}`
          : `Exchanged → #${item.exchangedToReceipt}${item.exchangedToProductName ? ` (${item.exchangedToProductName})` : ''}`
        : '';

      const methodAndCustomer =
        [paymentMethod, customerLabel, dueTag, refundTag, exchangedTag].filter(Boolean).join(' · ') || '—';

      const rowUnit = resolveStockUnit({
        unit: item.unit ?? log.unit,
        parentCategory: product?.parent_category || item.category?.parent_category,
      });
      const rowIsGauge = rowUnit === 'GAUGE';

      return [
        formatDateTime(log.created_at),
        receiptNumber ? `#${receiptNumber}` : '—',
        typeText,
        garmentLabel,
        variant?.sku || log.sku || '—',
        formatSignedUnitQuantity(log.change_amount || 0, rowUnit, language),
        `${formatStockQuantity(log.previous_stock ?? 0, language, rowIsGauge)} → ${formatUnitQuantity(log.new_stock ?? 0, rowUnit, language)}`,
        discountCell,
        amountCell,
        methodAndCustomer,
      ];
    });

    const auditHistoryNotes: (string | null)[] = periodAuditLogs.map(
      item => formatAuditNoteForDisplay(item.log.notes, language) || null
    );
    const auditSummaryIndices: number[] = [];

    if (auditHistoryRows.length > 0) {
      auditSummaryIndices.push(auditHistoryRows.length);
      auditHistoryRows.push([
        isBn ? 'মোট সারমর্ম' : 'Period Summary',
        isBn ? `${formatReportNumber(periodAuditLogs.length, language)} টি লগ` : `${periodAuditLogs.length} events`,
        isBn ? 'সর্বমোট' : 'Total',
        isBn
          ? `${formatReportNumber(salesEventsCount, language)} বিক্রয় · ${formatReportNumber(restockEventsCount, language)} রিস্টক · ${formatReportNumber(returnEventsCount, language)} রিটার্ন`
          : `${salesEventsCount} sales · ${restockEventsCount} restocks · ${returnEventsCount} returns`,
        '',
        netLogDeltaText,
        '',
        formatReportCurrency(analyticsSummary.totalDiscountGivenBDT, language),
        formatReportCurrency(analyticsSummary.netSalesAfterReturnsBDT, language),
        isBn ? 'নিট বিক্রয় (ছাড় ও রিটার্ন সমন্বিত)' : 'Net sales (after discounts & returns)',
      ]);
      auditHistoryNotes.push(null);
    }

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-analytics-summary-${periodFileSlug}`,
      title: isBn ? 'হিসাব নিকাশ ও সারসংক্ষেপ রিপোর্ট' : 'Executive Analytics & Summary Report',
      subtitle: isBn
        ? 'বিক্রয় আয়, ক্যাশ ড্রয়ার ব্যালেন্স, স্টক মূল্যায়ন, ডিসকাউন্ট, বাকি হিসাব ও স্টক পরিবর্তন হিস্ট্রির সম্পূর্ণ অফলাইন বিবরণী।'
        : 'Complete offline statement of sales revenue, cash drawer balance, inventory valuation, discounts, dues, and stock movements.',
      language,
      periodLabel: periodText,
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'বিক্রয় আয়' : 'Sales Revenue',
          value: formatReportCurrency(analyticsSummary.totalRevenueBDT, language),
          sub: isBn
            ? `${dualGrossSoldText} বিক্রি · ডিসকাউন্ট বাদে মোট বিল`
            : `${dualGrossSoldText} sold · Net of discounts`,
          tone: 'dark',
        },
        {
          label: isBn ? 'ড্রয়ার আয়' : 'Drawer Income',
          value: formatReportCurrency(periodFinancials.drawerIncomeBDT, language),
          sub: isBn
            ? `${formatReportNumber(drawerIncomeCount, language)} টি আয় এন্ট্রি`
            : `${drawerIncomeCount} income entries`,
          tone: 'positive',
        },
        {
          label: isBn ? 'ড্রয়ার ব্যয়' : 'Drawer Expense',
          value: formatReportCurrency(periodFinancials.drawerExpenseBDT, language),
          sub: isBn
            ? `${formatReportNumber(drawerExpenseCount, language)} টি ব্যয় এন্ট্রি (রিফান্ড ও রিস্টকসহ)`
            : `${drawerExpenseCount} expense entries (incl. refunds & drawer restocks)`,
          tone: 'danger',
        },
        {
          label: isBn ? 'অবশিষ্ট আয়' : 'Remaining Income',
          value: formatReportCurrency(periodFinancials.pureProfitBDT, language),
          sub:
            periodFinancials.dueCollectedBDT > 0
              ? isBn
                ? `বকেয়া আদায় +${formatReportCurrency(periodFinancials.dueCollectedBDT, language)} যুক্ত`
                : `Incl. +${formatReportCurrency(periodFinancials.dueCollectedBDT, language)} due collected`
              : undefined,
          tone: periodFinancials.pureProfitBDT >= 0 ? 'positive' : 'danger',
        },
      ],
      sections: [
        {
          title: isBn ? 'আর্থিক, স্টক মূল্যায়ন ও বাকি সারসংক্ষেপ' : 'Financial, Stock Valuation & Credit Summary',
          subtitle: isBn
            ? `সময়কাল (${periodText}) অনুযায়ী বিক্রয়, মজুত মূল্যায়ন, ডিসকাউন্ট, বাকি ও অন্যান্য হিসাব।`
            : `Sales, live inventory valuations, discounts, credit dues, and operational summary for ${periodText}.`,
          headers: isBn
            ? ['সূচক / বিবরণ', 'পরিমাণ / সংখ্যা', 'টাকার পরিমাণ (৳)', 'বিস্তারিত / অতিরিক্ত তথ্য']
            : ['Metric / Item', 'Quantity / Count', 'Amount (BDT)', 'Details & Breakdown'],
          rows: kpiRows,
          numericColumns: [1, 2],
          summaryRowIndices: [summaryKpiTotalIdx],
        },
        {
          title: isBn ? 'স্টক পরিবর্তন হিস্ট্রি' : 'Audit Trail & Stock Movement History',
          subtitle: isBn
            ? `নির্বাচিত সময়কালের (${periodText}) সকল বিক্রয়, রিস্টক, রিটার্ন ও সমন্বয়ের বিস্তারিত তালিকা।`
            : `All sales, restocks, returns, and adjustments recorded during ${periodText}.`,
          headers: isBn
            ? [
                'তারিখ ও সময়',
                'রশিদ #',
                'ধরন',
                'পোশাক ও সাইজ/রঙ',
                'SKU কোড',
                'পরিবর্তন',
                'মজুত (পূর্ব → নতুন)',
                'ডিসকাউন্ট',
                'মোট মূল্য',
                'মাধ্যম ও ক্রেতা',
              ]
            : [
                'Date & Time',
                'Receipt #',
                'Type',
                'Garment & Size/Color',
                'SKU',
                'Delta',
                'Stock (Before → After)',
                'Discount',
                'Amount',
                'Method & Customer',
              ],
          rows: auditHistoryRows,
          rowNotes: auditHistoryNotes,
          rowNoteLabel: isBn ? 'নোট' : 'Note',
          monoColumns: [1, 4],
          nowrapColumns: [0, 2],
          numericColumns: [5, 6, 7, 8],
          summaryRowIndices: auditSummaryIndices,
          emptyMessage: isBn
            ? `নির্বাচিত সময়কালে (${periodText}) কোনো স্টক পরিবর্তনের রেকর্ড পাওয়া যায়নি।`
            : `No stock movements recorded during ${periodText}.`,
        },
      ],
    });
    triggerExportToast(
      isBn
        ? `হিসাব নিকাশ ও সারসংক্ষেপ HTML রিপোর্ট (${periodText}) সফলভাবে ডাউনলোড হয়েছে।`
        : `Analytics & Executive Summary HTML report (${periodText}) downloaded.`
    );
  };

  const handleExportDrawerReport = () => {
    const isBn = language === 'bn';
    const headers = isBn
      ? ['তারিখ ও সময়', 'ধরন', 'খাত / ক্যাটাগরি', 'পরিমাণ', 'বিবরণ / নোট', 'এন্ট্রিকারী']
      : ['Date & Time', 'Type', 'Category', 'Amount (BDT)', 'Notes', 'Recorded By'];

    const rows: (string | number)[][] = filteredDrawerTransactions.map(tx => [
      formatDateTime(tx.created_at),
      tx.type === 'INCOME' ? (isBn ? 'আয়' : 'Income') : isBn ? 'ব্যয়' : 'Expense',
      tx.category ? formatDrawerCategoryLabel(tx.category, language) : (isBn ? 'সাধারণ' : 'General'),
      formatReportCurrency(tx.amount_bdt, language),
      formatAuditNoteForDisplay(tx.notes, language) || '—',
      tx.recorded_by || (isBn ? 'মালিক' : 'Owner'),
    ]);

    const activeCategoryLabel =
      drawerCategoryFilter === 'ALL'
        ? (isBn ? 'সব খাত' : 'All Categories')
        : formatDrawerCategoryLabel(drawerCategoryFilter, language);

    const summaryIdx = rows.length;
    rows.push([
      isBn ? 'মোট হিসাব' : 'Summary Total',
      isBn
        ? `আয়: ${formatReportCurrency(drawerSummary.totalIncome, language)}`
        : `Income: ${formatReportCurrency(drawerSummary.totalIncome, language)}`,
      isBn
        ? `ব্যয়: ${formatReportCurrency(drawerSummary.totalExpense, language)}`
        : `Expense: ${formatReportCurrency(drawerSummary.totalExpense, language)}`,
      formatReportCurrency(drawerSummary.cashBalanceBDT, language),
      isBn
        ? `ক্যাশ ড্রয়ার ব্যালেন্স (${activeCategoryLabel})`
        : `Cash Drawer Balance (${activeCategoryLabel})`,
      '',
    ]);

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-cash-drawer-ledger-${periodFileSlug}`,
      title: isBn ? 'ক্যাশ ড্রয়ার হিসাব খাতা' : 'Cash Drawer Account Ledger',
      subtitle: isBn
        ? 'নগদ আয়, দৈনন্দিন ব্যয় ও ক্রমবর্ধমান ক্যাশ ড্রয়ার ব্যালেন্সের সম্পূর্ণ বিবরণী।'
        : 'Complete record of cash inflows, operational expenses, and cumulative cash balance.',
      language,
      periodLabel: drawerCategoryFilter === 'ALL' ? getTimeframeLabel() : `${getTimeframeLabel()} · ${activeCategoryLabel}`,
      orientation: 'portrait',
      summaryCards: [
        {
          label: isBn ? 'মোট আয়' : 'Total Income',
          value: formatReportCurrency(drawerSummary.totalIncome, language),
          tone: 'positive',
        },
        {
          label: isBn ? 'মোট ব্যয়' : 'Total Expense',
          value: formatReportCurrency(drawerSummary.totalExpense, language),
          tone: 'danger',
        },
        {
          label: isBn ? 'ক্যাশ ড্রয়ার ব্যালেন্স' : 'Cash Balance',
          value: formatReportCurrency(drawerSummary.cashBalanceBDT, language),
          sub: isBn
            ? `${formatReportNumber(filteredDrawerTransactions.length, language)} টি এন্ট্রি`
            : `${filteredDrawerTransactions.length} entries`,
          tone: 'dark',
        },
      ],
      headers,
      rows,
      nowrapColumns: [1],
      numericColumns: [3],
      summaryRowIndices: [summaryIdx],
    });
    triggerExportToast(
      isBn
        ? `ক্যাশ ড্রয়ার হিসাব (${toBanglaDigits(filteredDrawerTransactions.length)} টি এন্ট্রি) HTML রিপোর্ট ডাউনলোড হয়েছে।`
        : `Cash Drawer Ledger (${filteredDrawerTransactions.length} entries) HTML report downloaded.`
    );
  };

  const auditExportSourceRows = useMemo(() => {
    if (isUsingFullDbSearchScan && dbSearchState.active) {
      return dbSearchState.matches;
    }
    if (isUsingFirestorePageLoader && dbPageRows !== null) {
      return dbPageRows;
    }
    return filteredAuditLogs;
  }, [
    isUsingFullDbSearchScan,
    dbSearchState.active,
    dbSearchState.matches,
    isUsingFirestorePageLoader,
    dbPageRows,
    filteredAuditLogs,
  ]);

  const handleExportAuditReport = () => {
    const isBn = language === 'bn';
    const exportLogs = auditExportSourceRows;
    const headers = isBn
      ? [
          'তারিখ ও সময়',
          'রশিদ #',
          'ধরন',
          'পোশাকের নাম',
          'SKU কোড',
          'সাইজ ও রঙ',
          'পরিবর্তন',
          'নতুন স্টক',
          'খুচরা দর',
          'পাইকারি দর',
          'ডিসকাউন্ট',
          'মোট বিল',
          'পেমেন্ট',
          'ক্রেতার তথ্য',
        ]
      : [
          'Date & Time',
          'Receipt #',
          'Type',
          'Product',
          'SKU',
          'Size & Color',
          'Qty Change',
          'Stock After',
          'Retail',
          'Wholesale',
          'Discount',
          'Net Total',
          'Payment',
          'Customer',
        ];

    const totalSalesRevenue = exportLogs.reduce(
      (sum, item) => sum + (item.log.type === 'SALE' && !item.isReturn ? item.financials.netSaleTotal : 0),
      0
    );
    const totalDiscounts = exportLogs.reduce((sum, item) => sum + item.financials.discountAmount, 0);
    const totalSalesCount = exportLogs.filter(i => i.log.type === 'SALE' && !i.isReturn).length;
    const totalRestockOrReturnCount = exportLogs.length - totalSalesCount;

    const rows = exportLogs.map(item => {
      const rowUnit = resolveStockUnit({
        unit: item.unit ?? item.log.unit,
        parentCategory: item.product?.parent_category || item.category?.parent_category,
      });
      return [
      formatDateTime(item.log.created_at),
      item.receiptNumber ? `#${item.receiptNumber}` : '—',
      item.isReturn
        ? isBn ? 'রিটার্ন' : 'Return'
        : item.log.type === 'SALE'
          ? isBn ? 'বিক্রয়' : 'Sale'
          : item.log.type === 'RESTOCK'
            ? isBn ? 'রিস্টক' : 'Restock'
            : item.log.type,
      item.product?.name || item.log.product_name || item.log.sku || '—',
      item.variant?.sku || item.log.sku || '—',
      `${item.variant?.size || '—'} / ${item.variant?.color || '—'}`,
      formatSignedUnitQuantity(item.log.change_amount || 0, rowUnit, language),
      formatUnitQuantity(item.log.new_stock ?? 0, rowUnit, language),
      formatReportCurrency(item.financials.unitRetailPrice, language),
      formatReportCurrency(item.financials.unitWholesalePrice, language),
      formatReportCurrency(item.financials.discountAmount, language),
      formatReportCurrency(item.financials.netSaleTotal, language),
      (() => {
        const payBase = item.paymentMethod || '—';
        if (item.log.type !== 'SALE' || item.isReturn) return payBase;
        const openD = item.financials.dueAmount ?? 0;
        const waivedD = item.financials.returnWaivedDueAmount ?? 0;
        const saleD = item.financials.saleTimeDueAmount ?? 0;
        if (openD > 0) return `${payBase} (${isBn ? 'বাকি' : 'Due'}: ${formatReportCurrency(openD, language)})`;
        if (waivedD > 0) return `${payBase} (${isBn ? 'রিটার্নে মওকুফ' : 'Waived'}: ${formatReportCurrency(waivedD, language)})`;
        if (saleD > 0) return `${payBase} (${isBn ? 'বাকি পরিশোধিত' : 'Due settled'})`;
        return payBase;
      })(),
      [
        item.customerInfo?.name
          ? `${item.customerInfo.name}${item.customerInfo.phone ? ` (${item.customerInfo.phone})` : ''}`
          : item.customerInfo?.ref || '',
        item.exchangedToReceipt
          ? isBn
            ? `এক্সচেঞ্জকৃত → #${item.exchangedToReceipt}`
            : `Exchanged → #${item.exchangedToReceipt}`
          : '',
      ]
        .filter(Boolean)
        .join(' · ') || '—',
      ];
    });

    const rowNotes = exportLogs.map(
      item => formatAuditNoteForDisplay(item.log.notes, language) || null
    );

    const isPagedSnapshot = isUsingFirestorePageLoader && dbPageRows !== null && auditPageRange.totalPages > 1;
    const pageSuffixBn = isPagedSnapshot
      ? ` (পৃষ্ঠা ${formatReportNumber(auditPageRange.page, language)}/${formatReportNumber(auditPageRange.totalPages, language)})`
      : '';
    const pageSuffixEn = isPagedSnapshot
      ? ` (Page ${auditPageRange.page}/${auditPageRange.totalPages})`
      : '';

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-audit-trail-${auditScope === 'ALL_TIME' ? 'all-time' : periodFileSlug}${isPagedSnapshot ? `-p${auditPageRange.page}` : ''}`,
      title: isBn ? 'অডিট ট্রেইল ও স্টক লেনদেন রিপোর্ট' : 'Audit Trail & Stock Movements Report',
      subtitle: isBn
        ? 'প্রতিটি বিক্রয়, রিস্টক, রিটার্ন, মূল্য ও ক্রেতার বিবরণের বিস্তারিত ইতিহাস।'
        : 'Detailed movement history covering sales, restocks, returns, pricing, and customer details.',
      language,
      periodLabel:
        auditScope === 'ALL_TIME'
          ? (isBn ? `সর্বমোট ইতিহাস${pageSuffixBn}` : `All-Time History${pageSuffixEn}`)
          : `${getTimeframeLabel()}${isBn ? pageSuffixBn : pageSuffixEn}`,
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'মোট লেনদেন' : 'Matched Events',
          value: formatReportNumber(exportLogs.length, language),
          tone: 'dark',
        },
        {
          label: isBn ? 'নিট বিক্রয় মূল্য' : 'Net Sales Value',
          value: formatReportCurrency(totalSalesRevenue, language),
          sub: isBn
            ? `${formatReportNumber(totalSalesCount, language)} টি বিক্রয়`
            : `${totalSalesCount} sales`,
          tone: 'positive',
        },
        {
          label: isBn ? 'মোট ডিসকাউন্ট' : 'Total Discounts',
          value: formatReportCurrency(totalDiscounts, language),
          tone: 'warning',
        },
        {
          label: isBn ? 'রিস্টক ও রিটার্ন' : 'Restocks & Returns',
          value: formatReportNumber(totalRestockOrReturnCount, language),
          tone: 'neutral',
        },
      ],
      headers,
      rows,
      rowNotes,
      rowNoteLabel: isBn ? 'নোট' : 'Note',
      monoColumns: [1, 4],
      nowrapColumns: [0, 2],
      numericColumns: [6, 7, 8, 9, 10, 11],
    });
    triggerExportToast(
      isBn
        ? `অডিট ট্রেইল (${toBanglaDigits(exportLogs.length)} টি লেনদেন) HTML রিপোর্ট ডাউনলোড হয়েছে।`
        : `Audit Trail (${exportLogs.length} events) HTML report downloaded.`
    );
  };

  const handleExportFullStockReport = () => {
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
        ];

    let totalPieceQty = 0;
    let totalGaugeQty = 0;
    let totalWholesale = 0;
    let totalRetail = 0;

    const rows: (string | number)[][] = variants.map(v => {
      const prod = products.find(p => p.id === v.product_id);
      const cat = categories.find(c => c.id === prod?.category_id);
      const vUnit = getUnitForParentCategory(prod?.parent_category);
      const wholesale = resolveWholesalePrice(v, prod);
      const qty = Math.max(0, v.stock_quantity);
      const lineWholesale = Math.round(qty * wholesale);
      const lineRetail = Math.round(qty * v.price);
      if (vUnit === 'GAUGE') totalGaugeQty += qty;
      else totalPieceQty += qty;
      totalWholesale += lineWholesale;
      totalRetail += lineRetail;

      return [
        prod?.design_code || '—',
        prod?.name || v.sku,
        prod ? getParentCategoryLabel(prod.parent_category) : '—',
        cat ? getSubCategoryLabel(cat.name) : '—',
        v.sku,
        v.size,
        v.color,
        formatUnitQuantity(v.stock_quantity, vUnit, language),
        formatReportCurrency(wholesale, language),
        formatReportCurrency(v.price, language),
        formatReportCurrency(lineWholesale, language),
        formatReportCurrency(lineRetail, language),
      ];
    });

    const dualStockTotal = formatDualUnitTotals(totalPieceQty, totalGaugeQty, language);
    const summaryIdx = rows.length;
    rows.push([
      isBn ? 'সর্বমোট' : 'Total',
      isBn ? `${formatReportNumber(variants.length, language)} টি ভ্যারিয়েন্ট` : `${variants.length} variants`,
      '',
      '',
      '',
      '',
      '',
      dualStockTotal,
      '',
      '',
      formatReportCurrency(totalWholesale, language),
      formatReportCurrency(totalRetail, language),
    ]);

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-stock-catalog`,
      title: isBn ? 'সম্পূর্ণ স্টক ক্যাটালগ ও মূল্যায়ন' : 'Full Stock Catalog & Valuation',
      subtitle: isBn
        ? 'সকল ডিজাইন, সাইজ/রোল, রঙ, মজুত সংখ্যা এবং পাইকারি ও খুচরা মূল্যের পূর্ণাঙ্গ তালিকা।'
        : 'Complete catalog of all variants with live stock counts and dual wholesale/retail valuation.',
      language,
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'মোট ভ্যারিয়েন্ট' : 'Total Variants',
          value: formatReportNumber(variants.length, language),
          tone: 'neutral',
        },
        {
          label: isBn ? 'মোট মজুত স্টক' : 'Physical Stock',
          value: dualStockTotal,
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
      nowrapColumns: [2, 5, 6],
      numericColumns: [7, 8, 9, 10, 11],
      summaryRowIndices: [summaryIdx],
    });
    triggerExportToast(
      isBn
        ? `সম্পূর্ণ স্টক ক্যাটালগ (${toBanglaDigits(variants.length)} টি ভ্যারিয়েন্ট) HTML রিপোর্ট ডাউনলোড হয়েছে।`
        : `Full Stock Catalog (${variants.length} variants) HTML report downloaded.`
    );
  };

  const handleExportDuesReport = () => {
    const isBn = language === 'bn';
    const periodText = getTimeframeLabel();
    const headers = isBn
      ? ['তারিখ', 'রশিদ #', 'ক্রেতার নাম', 'মোবাইল', 'পোশাকের বিবরণ', 'মোট বিল', 'জমা', 'বকেয়া', 'অবস্থা']
      : ['Date', 'Receipt #', 'Customer Name', 'Phone', 'Product', 'Total Bill', 'Paid', 'Due Balance', 'Status'];

    const totalBill = periodDues.reduce((s, d) => s + d.total_bill_bdt, 0);
    const totalPaid = periodDues.reduce((s, d) => s + d.paid_amount_bdt, 0);
    const totalDue = periodDues.reduce((s, d) => s + d.due_amount_bdt, 0);

    const rows: (string | number)[][] = periodDues.map(d => [
      formatDateTime(d.created_at),
      `#${d.receipt_number}`,
      d.customer_name,
      d.customer_phone || '—',
      d.product_name,
      formatReportCurrency(d.total_bill_bdt, language),
      formatReportCurrency(d.paid_amount_bdt, language),
      formatReportCurrency(d.due_amount_bdt, language),
      d.status === 'PAID'
        ? isBn ? 'পরিশোধিত' : 'Settled'
        : d.status === 'PARTIAL'
          ? isBn ? 'আংশিক' : 'Partial'
          : isBn ? 'বকেয়া' : 'Pending',
    ]);

    const summaryIdx = rows.length;
    rows.push([
      isBn ? 'সর্বমোট' : 'Total',
      '',
      isBn ? `${formatReportNumber(periodDues.length, language)} টি রেকর্ড` : `${periodDues.length} records`,
      '',
      '',
      formatReportCurrency(totalBill, language),
      formatReportCurrency(totalPaid, language),
      formatReportCurrency(totalDue, language),
      '',
    ]);

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-due-ledger-${periodFileSlug}`,
      title: isBn ? 'বাকি খাতা ও বকেয়া রিপোর্ট' : 'Credit & Due Ledger Report',
      subtitle: isBn
        ? 'ক্রেতাভিত্তিক মোট বিল, জমাকৃত টাকা এবং বকেয়া ব্যালেন্সের বিস্তারিত হিসাব।'
        : 'Customer credit ledger tracking billed amounts, installment collections, and pending dues.',
      language,
      periodLabel: periodText,
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'মোট বকেয়া' : 'Outstanding Due',
          value: formatReportCurrency(totalDue, language),
          tone: totalDue > 0 ? 'warning' : 'neutral',
        },
        {
          label: isBn ? 'মোট আদায়' : 'Total Collected',
          value: formatReportCurrency(totalPaid, language),
          tone: 'positive',
        },
        {
          label: isBn ? 'মোট বিল' : 'Total Billed',
          value: formatReportCurrency(totalBill, language),
          tone: 'dark',
        },
        {
          label: isBn ? 'মোট রেকর্ড' : 'Total Accounts',
          value: formatReportNumber(periodDues.length, language),
          tone: 'neutral',
        },
      ],
      headers,
      rows,
      monoColumns: [1, 3],
      nowrapColumns: [8],
      numericColumns: [5, 6, 7],
      summaryRowIndices: [summaryIdx],
    });
    triggerExportToast(
      isBn
        ? `বাকি খাতা রিপোর্ট (${toBanglaDigits(periodDues.length)} টি রেকর্ড) HTML ডাউনলোড হয়েছে।`
        : `Due Ledger (${periodDues.length} records) HTML report downloaded.`
    );
  };

  return (
    <div className="space-y-6 sm:space-y-8 animate-fade-in pb-12">
      {/* 1. Header & Controls Bar */}
      <AnimatedContent distance={20} duration={0.6} ease="power2.out" trigger="mount" className="relative z-30">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#E8E2D9] pb-5">
          <div>
            <div className="text-xs uppercase tracking-widest text-[#8C7A6B] font-semibold mb-1">
              <span>{t.analyticsKicker}</span>
            </div>
            <h1 className="font-serif-luxury text-2xl sm:text-3xl font-bold text-[#1F1914] tracking-tight">
              {t.analyticsTitle}
            </h1>
            <p className="text-xs sm:text-sm text-[#8C7A6B] mt-1 max-w-2xl">
              {t.analyticsSub}
            </p>
          </div>

          {/* Window Filters (আজ, এই সপ্তাহ, এই মাস, এই বছর, তারিখ নির্বাচন) */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-2 sm:gap-3">
            {/* Segmented Timeframe Switcher */}
            <div className="inline-flex items-center p-1 bg-[#F5EFE6] border border-[#E8E2D9] rounded-sm text-xs flex-wrap gap-0.5">
              <button
                type="button"
                onClick={() => setTimeframe('today')}
                className={`px-3 py-1 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap ${
                  timeframe === 'today'
                    ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                    : 'text-[#8C7A6B] hover:text-[#1F1914]'
                }`}
              >
                {t.filterToday}
              </button>
              <button
                type="button"
                onClick={() => setTimeframe('this_week')}
                title={thisWeekRangeLabel}
                className={`px-3 py-1 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap ${
                  timeframe === 'this_week'
                    ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                    : 'text-[#8C7A6B] hover:text-[#1F1914]'
                }`}
              >
                {t.filterThisWeek}
              </button>
              <button
                type="button"
                onClick={() => setTimeframe('this_month')}
                title={thisMonthLabel}
                className={`px-3 py-1 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap ${
                  timeframe === 'this_month'
                    ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                    : 'text-[#8C7A6B] hover:text-[#1F1914]'
                }`}
              >
                {t.filterThisMonth}
              </button>
              <button
                type="button"
                onClick={() => setTimeframe('this_year')}
                title={thisYearLabel}
                className={`px-3 py-1 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap ${
                  timeframe === 'this_year'
                    ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                    : 'text-[#8C7A6B] hover:text-[#1F1914]'
                }`}
              >
                {t.filterThisYear}
              </button>
              <button
                type="button"
                onClick={() => setTimeframe('custom')}
                className={`inline-flex items-center gap-1 px-3 py-1 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap ${
                  timeframe === 'custom'
                    ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                    : 'text-[#8C7A6B] hover:text-[#1F1914]'
                }`}
              >
                <Calendar className="w-3 h-3 shrink-0" />
                <span>{t.filterCustom}</span>
              </button>
            </div>

            {/* Smart Export Dropdown Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsExportMenuOpen(prev => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#1F1914] border border-[#DDD3C4] rounded-sm text-xs font-semibold shadow-2xs transition-all cursor-pointer active:scale-95"
              >
                <Download className="w-3.5 h-3.5 text-[#8C7A6B]" />
                <span>{language === 'bn' ? 'রিপোর্ট ডাউনলোড' : 'Export Report'}</span>
                <ChevronDown className={`w-3.5 h-3.5 text-[#8C7A6B] transition-transform ${isExportMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {isExportMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsExportMenuOpen(false)}
                  />
                  <div className="absolute left-0 md:left-auto md:right-0 mt-1.5 w-[min(17.5rem,calc(100vw-2rem))] md:w-64 bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm shadow-xl z-50 py-1.5 text-xs animate-fadeIn">
                    <div className="px-3 py-1.5 border-b border-[#F0EBE1] text-[10px] font-bold uppercase tracking-wider text-[#8C7A6B] flex items-center justify-between">
                      <span>{language === 'bn' ? 'অফলাইন HTML রিপোর্ট' : 'Offline HTML Reports'}</span>
                      <FileText className="w-3.5 h-3.5 text-[#644A32]" />
                    </div>

                    <button
                      type="button"
                      onClick={handleExportSummaryReport}
                      className="w-full px-3 py-2 text-left hover:bg-[#FAF8F5] flex items-center justify-between text-[#1F1914] transition-colors cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">
                          {language === 'bn' ? 'হিসাব নিকাশ ও সারসংক্ষেপ' : 'Executive Summary & KPIs'}
                        </div>
                        <div className="text-[10px] text-[#8C7A6B]">
                          {language === 'bn' ? `আয়, মূল্যায়ন ও ক্যাটাগরি (${getTimeframeLabel()})` : `KPIs, valuation & category (${getTimeframeLabel()})`}
                        </div>
                      </div>
                      <Download className="w-3.5 h-3.5 text-[#8C7A6B] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={handleExportDrawerReport}
                      className="w-full px-3 py-2 text-left hover:bg-[#FAF8F5] flex items-center justify-between text-[#1F1914] transition-colors cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">
                          {language === 'bn' ? 'ক্যাশ ড্রয়ার হিসাব' : 'Cash Drawer Account Book'}
                        </div>
                        <div className="text-[10px] text-[#8C7A6B]">
                          {formatNumber(filteredDrawerTransactions.length)} {language === 'bn' ? 'টি আয়-ব্যয় এন্ট্রি' : 'filtered entries'}
                        </div>
                      </div>
                      <Download className="w-3.5 h-3.5 text-[#8C7A6B] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={handleExportAuditReport}
                      className="w-full px-3 py-2 text-left hover:bg-[#FAF8F5] flex items-center justify-between text-[#1F1914] transition-colors cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">
                          {language === 'bn' ? 'অডিট ট্রেইল ও লেনদেন' : 'Audit Trail & Movements'}
                        </div>
                        <div className="text-[10px] text-[#8C7A6B]">
                          {formatNumber(auditScope === 'ALL_TIME' ? allDatabaseDisplayCount : activeAuditTotalCount)}{' '}
                          {language === 'bn' ? 'টি বিক্রয়, রিস্টক ও রিটার্ন' : 'matched transactions'}
                        </div>
                      </div>
                      <Download className="w-3.5 h-3.5 text-[#8C7A6B] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={handleExportFullStockReport}
                      className="w-full px-3 py-2 text-left hover:bg-[#FAF8F5] flex items-center justify-between text-[#1F1914] transition-colors cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">
                          {language === 'bn' ? 'সম্পূর্ণ স্টক ক্যাটালগ' : 'Full Stock & Valuation'}
                        </div>
                        <div className="text-[10px] text-[#8C7A6B]">
                          {formatNumber(variants.length)} {language === 'bn' ? 'টি ভ্যারিয়েন্ট ও পাইকারি/খুচরা দর' : 'variants with pricing'}
                        </div>
                      </div>
                      <Download className="w-3.5 h-3.5 text-[#8C7A6B] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={handleExportDuesReport}
                      className="w-full px-3 py-2 text-left hover:bg-[#FAF8F5] flex items-center justify-between text-[#1F1914] transition-colors cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">
                          {language === 'bn' ? 'বাকি খাতা ও বকেয়া' : 'Credit & Due Ledger'}
                        </div>
                        <div className="text-[10px] text-[#8C7A6B]">
                          {formatNumber(periodDues.length)} {language === 'bn' ? 'টি বাকি রেকর্ড' : 'due records'}
                        </div>
                      </div>
                      <Download className="w-3.5 h-3.5 text-[#8C7A6B] shrink-0" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Custom Start Date – End Date Picker Bar (pick exact dates without preset suggestions) */}
        {timeframe === 'custom' && (
          <div className="mt-3.5 p-3 sm:p-3.5 bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 sm:gap-4">
              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#8C7A6B] whitespace-nowrap">
                  {language === 'bn' ? 'শুরুর তারিখ' : 'Start Date'}
                </span>
                <input
                  type="date"
                  value={customDateRange.startDate}
                  max={customDateRange.endDate || undefined}
                  onChange={e => {
                    const nextStart = e.target.value;
                    if (!nextStart) return;
                    setCustomDateRange({
                      startDate: nextStart,
                      endDate: customDateRange.endDate && nextStart > customDateRange.endDate
                        ? nextStart
                        : customDateRange.endDate,
                    });
                  }}
                  className="px-2.5 py-1.5 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-xs font-mono text-[#1F1914] focus:outline-none focus:border-[#2C241E] w-full sm:w-auto"
                />
              </label>

              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#8C7A6B] whitespace-nowrap">
                  {language === 'bn' ? 'শেষ তারিখ' : 'End Date'}
                </span>
                <input
                  type="date"
                  value={customDateRange.endDate}
                  min={customDateRange.startDate || undefined}
                  onChange={e => {
                    const nextEnd = e.target.value;
                    if (!nextEnd) return;
                    setCustomDateRange({
                      startDate: customDateRange.startDate && nextEnd < customDateRange.startDate
                        ? nextEnd
                        : customDateRange.startDate,
                      endDate: nextEnd,
                    });
                  }}
                  className="px-2.5 py-1.5 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-xs font-mono text-[#1F1914] focus:outline-none focus:border-[#2C241E] w-full sm:w-auto"
                />
              </label>
            </div>
          </div>
        )}
      </AnimatedContent>

      {/* Floating Notice Toast */}
      {exportNotice && (
        <div className="p-3 bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-sm text-xs flex items-center justify-between shadow-sm animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#059669]" />
            <span className="font-medium">{exportNotice}</span>
          </div>
          <button 
            onClick={() => setExportNotice(null)} 
            className="text-xs text-[#059669] hover:underline"
          >
            {t.dismiss}
          </button>
        </div>
      )}

      {/* 2. Executive KPI Grid (Financials, Dual Retail/Wholesale Valuation & Operational Velocity) */}
      <AnimatedContent 
        distance={25} 
        duration={0.7} 
        ease="power3.out" 
        stagger={0.06} 
        trigger="mount"
        delay={0.08}
        className="space-y-3 sm:space-y-4"
      >
        {/* Top Row: 4 Financial & Inventory Valuation Cards (including 2 new distinct Retail & Wholesale Valuation cards) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Column 1: Stacked Half Cards (Sales Revenue top half + Sold Stock Wholesale Valuation bottom half) */}
          <div className="flex flex-col gap-2 h-full">
            {/* Top Half: Sales Revenue */}
            <div className="flex-1 bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm px-3.5 py-2 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B] truncate">
                  {t.kpi30dRevenue}
                </span>
              </div>
              <div className="text-lg sm:text-xl font-bold text-[#1F1914] font-serif-luxury leading-tight my-0.5">
                <BdtPrice amount={analyticsSummary.totalRevenueBDT} animated={true} />
              </div>
              <div className="text-[10px] text-[#8C7A6B] pt-1 border-t border-[#F0EBE1] flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 min-w-0 truncate">
                  <TrendingUp className="w-3 h-3 text-[#15803D] shrink-0" />
                  <span className="truncate">{t.kpi30dDailyRunRate}:</span>
                </span>
                <span className="font-mono font-semibold text-[#1F1914] shrink-0 whitespace-nowrap">
                  <BdtPrice amount={analyticsSummary.averageDailySalesBDT} />/d
                </span>
              </div>
            </div>

            {/* Bottom Half: Sold Stock Wholesale Valuation (বিক্রিত স্টকের পাইকারি মূল্যায়ন) */}
            <div className="flex-1 bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm px-3.5 py-2 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B] truncate"
                  title={t.kpiSoldWholesaleValuation}
                >
                  {t.kpiSoldWholesaleValuation}
                </span>
              </div>
              <div className="text-lg sm:text-xl font-bold text-[#1F1914] font-serif-luxury leading-tight my-0.5">
                <BdtPrice amount={analyticsSummary.soldWholesaleValuationBDT} animated={true} />
              </div>
              <div className="text-[10px] text-[#8C7A6B] pt-1 border-t border-[#F0EBE1] flex items-center justify-between gap-2">
                <span className="truncate">{t.kpiSoldWholesaleValuationSub}</span>
              </div>
            </div>
          </div>

          {/* Card 2 (NEW): Retail Inventory Valuation */}
          <div className="bg-[#FFFFFF] border border-[#2C241E]/30 rounded-sm p-3.5 shadow-xs flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#2C241E] truncate">
                  {t.kpiRetailValuation}
                </span>
                <span className="text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded-2xs bg-[#2C241E] text-[#FAF8F5] shrink-0 whitespace-nowrap">
                  {t.retailPriceShort}
                </span>
              </div>
              <div className="text-2xl font-bold text-[#1F1914] font-serif-luxury leading-tight">
                <BdtPrice amount={analyticsSummary.totalRetailValuationBDT} animated={true} />
              </div>
              <p className="text-[10.5px] text-[#8C7A6B] leading-snug">
                {t.kpiRetailValuationSub}
              </p>
            </div>
            <div className="text-[10.5px] text-[#5A4D41] mt-2 pt-2 border-t border-[#F0EBE1] flex items-center justify-between gap-2 font-mono">
              <span className="whitespace-nowrap truncate">{t.avgRetailPerPiece}: ৳{formatNumber(analyticsSummary.averageRetailPriceBDT)}</span>
              {(() => {
                const wholesaleRetailDiff = analyticsSummary.totalRetailValuationBDT - analyticsSummary.totalWholesaleValuationBDT;
                return (
                  <span 
                    className="text-[#15803D] font-bold whitespace-nowrap shrink-0"
                    title={language === 'bn' ? `খুচরা (৳${formatNumber(analyticsSummary.totalRetailValuationBDT)}) ও পাইকারি (৳${formatNumber(analyticsSummary.totalWholesaleValuationBDT)}) মূল্যের প্রকৃত পার্থক্য` : `Actual difference: ৳${formatNumber(analyticsSummary.totalRetailValuationBDT)} - ৳${formatNumber(analyticsSummary.totalWholesaleValuationBDT)}`}
                  >
                    {wholesaleRetailDiff >= 0 ? '+' : '-'}৳{formatNumber(Math.abs(wholesaleRetailDiff))} {language === 'bn' ? 'পার্থক্য' : 'diff'}
                  </span>
                );
              })()}
            </div>
          </div>

          {/* Card 3 (NEW): Wholesale Inventory Valuation */}
          <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-sm p-3.5 shadow-xs flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#92400E] truncate">
                  {t.kpiWholesaleValuation}
                </span>
              </div>
              <div className="text-2xl font-bold text-[#B45309] font-serif-luxury leading-tight">
                <BdtPrice amount={analyticsSummary.totalWholesaleValuationBDT} animated={true} />
              </div>
              <p className="text-[10.5px] text-[#92400E] leading-snug">
                {t.kpiWholesaleValuationSub}
              </p>
            </div>
            <div className="text-[10.5px] text-[#78350F] mt-2 pt-2 border-t border-[#FDE68A] flex items-center justify-between gap-2 font-mono">
              <span className="whitespace-nowrap truncate">{t.avgWholesalePerPiece}: ৳{formatNumber(analyticsSummary.averageWholesalePriceBDT)}</span>
            </div>
          </div>

          {/* Card 4: Pure Profit / Net Cash Flow (exact double-entry: POS immediate cash + Due collections + Drawer Income - Drawer Expense) */}
          <div
            className={`rounded-sm p-3.5 shadow-xs flex flex-col justify-between border ${
              periodFinancials.pureProfitBDT >= 0
                ? 'bg-[#F0FDF4]/60 border-[#BBF7D0]'
                : 'bg-[#FEF2F2]/60 border-[#FECACA]'
            }`}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 truncate ${
                    periodFinancials.pureProfitBDT >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.kpiPureProfit}</span>
                </span>
              </div>
              <div
                className={`text-2xl font-bold font-serif-luxury tabular-nums leading-tight ${
                  periodFinancials.pureProfitBDT >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                }`}
              >
                {periodFinancials.pureProfitBDT < 0 ? '-' : ''}
                <BdtPrice amount={Math.abs(periodFinancials.pureProfitBDT)} animated={true} />
              </div>
            </div>
          </div>
        </div>

        {/* Second Row: 5 Operational, Discount, Return Refund & Defect Velocity Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
          {/* Units Sold */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-3.5 shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                {t.kpi30dUnitsSold}
              </div>
              <div className="text-lg sm:text-xl font-bold text-[#1F1914] font-mono-code mt-0.5">
                {formatDualUnitTotals(
                  analyticsSummary.totalPieceUnitsSold ?? analyticsSummary.totalUnitsSold,
                  analyticsSummary.totalGaugeUnitsSold ?? 0,
                  language
                )}
              </div>
            </div>
          </div>

          {/* Total Discount Given */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-3.5 shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B] flex items-center gap-1">
                <Tag className="w-3 h-3 text-[#B45309]" />
                <span>{t.kpiTotalDiscount}</span>
              </div>
              <div className="text-lg sm:text-xl font-bold text-[#B45309] font-serif-luxury mt-0.5">
                <BdtPrice amount={analyticsSummary.totalDiscountGivenBDT} animated={true} />
              </div>
            </div>
          </div>

          {/* Units Restocked */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-3.5 shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B] flex items-center gap-1">
                <ArrowUpRight className="w-3 h-3 text-[#15803D]" />
                <span>{t.kpi30dUnitsRestocked}</span>
              </div>
              <div className="text-lg sm:text-xl font-bold text-[#1F1914] font-mono-code mt-0.5">
                {formatDualUnitTotals(
                  analyticsSummary.totalPieceUnitsRestocked ?? analyticsSummary.totalUnitsRestocked,
                  analyticsSummary.totalGaugeUnitsRestocked ?? 0,
                  language
                )}
              </div>
            </div>
          </div>

          {/* Return Refunds Card (money refunded for returned clothes) */}
          <div className="bg-[#FFF7ED]/70 border border-[#FED7AA] rounded-sm p-3.5 shadow-xs flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#9A3412] flex items-center gap-1">
                <RefreshCcw className="w-3 h-3 text-[#C2410C] shrink-0" />
                <span className="truncate">{language === 'bn' ? 'রিটার্ন রিফান্ড' : 'Return Refunds'}</span>
              </div>
              <div className="text-lg sm:text-xl font-bold text-[#C2410C] font-serif-luxury mt-0.5 tabular-nums">
                <BdtPrice amount={analyticsSummary.totalReturnRefundedBDT ?? 0} animated={true} />
              </div>
            </div>
            <div className="text-[11px] text-[#9A3412] font-mono text-right shrink-0">
              <div className="font-semibold">
                {formatDualUnitTotals(
                  analyticsSummary.totalPieceUnitsReturned ?? analyticsSummary.totalUnitsReturned,
                  analyticsSummary.totalGaugeUnitsReturned ?? 0,
                  language
                )}
              </div>
            </div>
          </div>

          {/* Defected Items Tracking Card (clickable -> Stock Catalog) */}
          {(() => {
            let defectedPieces = 0;
            let defectedGauge = 0;
            periodDefectedItems.forEach(item => {
              if (resolveStockUnit({ unit: item.unit, parentCategory: item.parent_category }) === 'GAUGE') {
                defectedGauge += item.quantity;
              } else {
                defectedPieces += item.quantity;
              }
            });
            return (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActiveTab('inventory')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveTab('inventory');
                  }
                }}
                className="bg-[#FEF2F2]/60 border border-[#FECACA] hover:border-[#F87171] rounded-sm p-3.5 shadow-xs flex items-center justify-between cursor-pointer transition-colors"
                title={language === 'bn' ? 'ক্যাটালগে স্টক ও ত্রুটিযুক্ত পণ্য দেখুন' : 'View inventory & defected records in Stock Catalog'}
              >
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#991B1B] flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 text-[#DC2626]" />
                    <span>{language === 'bn' ? 'ত্রুটিযুক্ত পণ্য' : 'Defected Items'}</span>
                  </div>
                  <div className="text-lg sm:text-xl font-bold text-[#DC2626] font-mono-code mt-0.5">
                    {formatDualUnitTotals(defectedPieces, defectedGauge, language)}
                  </div>
                </div>
                <div className="text-[11px] text-[#991B1B] font-mono text-right flex flex-col justify-center">
                  <div className="text-sm font-bold text-[#DC2626]">
                    ৳{formatNumber(Math.round(periodDefectedItems.reduce((sum, item) => sum + item.quantity * item.unit_price_bdt, 0)))}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </AnimatedContent>

      {/* 2B. Shop Cash Drawer History (Day-to-Day Shop Expenses & Incomes) */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div id="analytics-cash-drawer-section" className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 sm:p-6 shadow-xs">
          {/* Header & Record Trigger */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-[#E8E2D9]">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xs bg-[#2C241E] text-[#D4AF37] flex items-center justify-center shrink-0 shadow-xs">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914]">
                  {t.drawerHistoryTitle}
                </h3>
                <p className="text-xs text-[#8C7A6B]">
                  {t.drawerHistorySub} · {getTimeframeLabel()} ({formatNumber(filteredDrawerTransactions.length)})
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={handleExportDrawerReport}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-all cursor-pointer active:scale-95"
                title={language === 'bn' ? 'ক্যাশ ড্রয়ার হিসাব HTML রিপোর্ট ডাউনলোড করুন' : 'Download Cash Drawer HTML Report'}
              >
                <Download className="w-3.5 h-3.5 text-[#644A32]" />
                <span>HTML</span>
              </button>
              <button
                type="button"
                onClick={() => setIsCashDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] rounded-xs transition-all shadow-xs cursor-pointer active:scale-95"
              >
                <Plus className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{t.drawerOpenPopupBtn}</span>
              </button>
            </div>
          </div>

          {/* Summary Totals Bar (Income, Expense, Cumulative Non-Negative Cash Balance) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
            <div className="p-3.5 bg-[#F0FDF4] border border-[#BBF7D0] rounded-xs flex items-center justify-between">
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#166534]">
                  {t.drawerTotalIncome}
                </div>
                <div className="text-lg sm:text-xl font-bold text-[#15803D] font-serif-luxury mt-0.5 tabular-nums">
                  +<BdtPrice amount={drawerSummary.totalIncome} />
                </div>
              </div>
              <div className="w-8 h-8 rounded-full bg-[#DCFCE7] flex items-center justify-center text-[#15803D]">
                <ArrowDownRight className="w-4 h-4" />
              </div>
            </div>

            <div className="p-3.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xs flex items-center justify-between">
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#991B1B]">
                  {t.drawerTotalExpense}
                </div>
                <div className="text-lg sm:text-xl font-bold text-[#B91C1C] font-serif-luxury mt-0.5 tabular-nums">
                  -<BdtPrice amount={drawerSummary.totalExpense} />
                </div>
              </div>
              <div className="w-8 h-8 rounded-full bg-[#FEE2E2] flex items-center justify-center text-[#B91C1C]">
                <ArrowUpRight className="w-4 h-4" />
              </div>
            </div>

            <div
              data-testid="analytics-cash-balance-card"
              className="p-3.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                  {t.drawerNetFlow}
                </div>
                <div
                  data-testid="analytics-cash-balance-value"
                  className="text-lg sm:text-xl font-bold font-serif-luxury mt-0.5 tabular-nums text-[#1F1914]"
                >
                  <BdtPrice amount={drawerSummary.cashBalanceBDT} />
                </div>
              </div>
              <div className="w-8 h-8 rounded-full bg-[#EFE9DF] flex items-center justify-center text-[#5A4D41] shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
            </div>
          </div>

          {/* Two-Level Account Book Filter & Search Toolbar */}
          <div className="space-y-2.5 mb-4">
            {/* Level 1: Type (All, Expense, Income) & Search */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center p-1 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs text-xs self-start">
                  <button
                    type="button"
                    onClick={() => setDrawerFilterType('ALL')}
                    className={`px-3 py-1 font-semibold rounded-2xs transition-all cursor-pointer ${
                      drawerFilterType === 'ALL'
                        ? 'bg-[#2C241E] text-[#FAF8F5] shadow-2xs'
                        : 'text-[#8C7A6B] hover:text-[#1F1914]'
                    }`}
                  >
                    {t.drawerFilterAll}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerFilterType('EXPENSE')}
                    className={`px-3 py-1 font-semibold rounded-2xs transition-all cursor-pointer ${
                      drawerFilterType === 'EXPENSE'
                        ? 'bg-[#B91C1C] text-[#FAF8F5] shadow-2xs'
                        : 'text-[#8C7A6B] hover:text-[#B91C1C]'
                    }`}
                  >
                    {t.drawerFilterExpense}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerFilterType('INCOME')}
                    className={`px-3 py-1 font-semibold rounded-2xs transition-all cursor-pointer ${
                      drawerFilterType === 'INCOME'
                        ? 'bg-[#15803D] text-[#FAF8F5] shadow-2xs'
                        : 'text-[#8C7A6B] hover:text-[#15803D]'
                    }`}
                  >
                    {t.drawerFilterIncome}
                  </button>
                </div>
              </div>

              <div className="relative min-w-[220px] sm:w-64">
                <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={drawerSearchQuery}
                  onChange={e => setDrawerSearchQuery(e.target.value)}
                  placeholder={t.drawerSearchPlaceholder}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs focus:outline-none focus:border-[#2C241E] text-[#1F1914]"
                />
              </div>
            </div>

            {/* Custom Categories / Account Heads (Staff 1, Staff 2, etc.) */}
            <div className="flex flex-wrap items-center gap-1.5 p-2 bg-[#FAF8F5]/80 border border-[#E8E2D9] rounded-xs">

              {/* All Categories Chip */}
              <button
                type="button"
                onClick={() => setDrawerCategoryFilter('ALL')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-2xs border transition-all cursor-pointer ${
                  drawerCategoryFilter === 'ALL'
                    ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E] shadow-2xs'
                    : 'bg-[#FFFFFF] text-[#5A4D41] border-[#E8E2D9] hover:bg-[#EFE9DF]'
                }`}
              >
                {language === 'bn' ? 'সব খাত' : 'All Categories'}
              </button>

              {/* Dynamic Category Chips */}
              {drawerCategories.filter(cat => !isDueCollectionCategory(cat)).map(cat => {
                const isSelected = drawerCategoryFilter === cat;
                const count = periodDrawerTransactions.filter(tx => tx.category === cat).length;
                return (
                  <div
                    key={cat}
                    className={`inline-flex items-center rounded-2xs border text-[11px] transition-all overflow-hidden ${
                      isSelected
                        ? 'bg-[#FAF3E0] text-[#784B05] border-[#D4AF37] font-semibold shadow-2xs'
                        : 'bg-[#FFFFFF] text-[#5A4D41] border-[#E8E2D9] hover:bg-[#EFE9DF]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDrawerCategoryFilter(isSelected ? 'ALL' : cat)}
                      className="px-2 py-1 cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <span>{formatDrawerCategoryLabel(cat, language)}</span>
                      {count > 0 && (
                        <span
                          className={`text-[9.5px] font-mono px-1 py-0.2 rounded-2xs ${
                            isSelected ? 'bg-[#784B05] text-white' : 'bg-[#EFE9DF] text-[#5A4D41]'
                          }`}
                        >
                          {formatNumber(count)}
                        </span>
                      )}
                    </button>
                    {/* Delete category button with confirmation */}
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        setCategoryToDelete(cat);
                      }}
                      className="px-1.5 py-1 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEE2E2]/60 transition-colors cursor-pointer"
                      title={language === 'bn' ? 'খাতটি মুছুন' : 'Delete Category'}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })}

              {/* System Auto-Synced Categories (Customer Refund, Stock Purchase, etc.) */}
              {systemDrawerCategories.map(cat => {
                const isSelected = drawerCategoryFilter === cat;
                const count = periodDrawerTransactions.filter(tx => tx.category === cat).length;
                return (
                  <button
                    key={`sys-${cat}`}
                    type="button"
                    onClick={() => setDrawerCategoryFilter(isSelected ? 'ALL' : cat)}
                    className={`px-2 py-1 text-[11px] rounded-2xs border transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E] font-semibold shadow-2xs'
                        : 'bg-[#FAF8F5] text-[#43372E] border-[#DDD3C4] hover:bg-[#EFE9DF]'
                    }`}
                  >
                    <span>{formatDrawerCategoryLabel(cat, language)}</span>
                    {count > 0 && (
                      <span
                        className={`text-[9.5px] font-mono px-1 py-0.2 rounded-2xs ${
                          isSelected ? 'bg-[#D4AF37] text-[#1F1914]' : 'bg-[#EFE9DF] text-[#5A4D41]'
                        }`}
                      >
                        {formatNumber(count)}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Add New Filter / Category Button */}
              {isAddingDrawerFilter ? (
                <div className="inline-flex items-center gap-1 bg-[#FFFFFF] border border-[#D4AF37] rounded-2xs p-0.5 shadow-2xs">
                  <input
                    type="text"
                    value={newDrawerFilterInput}
                    onChange={e => setNewDrawerFilterInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = newDrawerFilterInput.trim();
                        if (trimmed) {
                          addDrawerCategory(trimmed);
                          setDrawerCategoryFilter(trimmed);
                          setNewDrawerFilterInput('');
                          setIsAddingDrawerFilter(false);
                        }
                      } else if (e.key === 'Escape') {
                        setIsAddingDrawerFilter(false);
                      }
                    }}
                    placeholder={language === 'bn' ? 'যেমন: Staff 1' : 'e.g. Staff 1'}
                    className="px-2 py-0.5 text-xs bg-[#FAF8F5] text-[#1F1914] border border-[#E8E2D9] rounded-2xs focus:outline-none focus:border-[#2C241E] w-32"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = newDrawerFilterInput.trim();
                      if (trimmed) {
                        addDrawerCategory(trimmed);
                        setDrawerCategoryFilter(trimmed);
                        setNewDrawerFilterInput('');
                        setIsAddingDrawerFilter(false);
                      }
                    }}
                    className="px-2 py-0.5 text-[10px] font-semibold bg-[#2C241E] text-[#FAF8F5] rounded-2xs hover:bg-[#43372E] transition-colors cursor-pointer"
                  >
                    {language === 'bn' ? 'যোগ' : 'Add'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingDrawerFilter(false);
                      setNewDrawerFilterInput('');
                    }}
                    className="p-1 text-[#8C7A6B] hover:text-[#1F1914] rounded-2xs cursor-pointer transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsAddingDrawerFilter(true)}
                  className="px-2 py-1 text-[11px] font-medium border border-dashed border-[#D4AF37] text-[#855D10] bg-[#FFFBEB] hover:bg-[#FEF3C7] rounded-2xs transition-colors inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-[#855D10]" />
                  <span>{language === 'bn' ? '+ নতুন ফিল্টার / খাত' : '+ New Filter / Head'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Transactions Table (scrollable up to 3 data rows, locked sticky header) */}
          <div className="overflow-auto max-h-[234px] border border-[#E8E2D9] rounded-xs">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[#FAF8F5]">
                <tr className="bg-[#FAF8F5] text-[#8C7A6B] uppercase font-semibold text-[10px] tracking-wider">
                  <th className="py-2.5 px-3 bg-[#FAF8F5] shadow-[inset_0_-1px_0_#E8E2D9]">{t.thTimestamp}</th>
                  <th className="py-2.5 px-3 bg-[#FAF8F5] shadow-[inset_0_-1px_0_#E8E2D9]">{t.thStatus}</th>
                  <th className="py-2.5 px-3 bg-[#FAF8F5] shadow-[inset_0_-1px_0_#E8E2D9]">{t.thNotes}</th>
                  <th className="py-2.5 px-3 text-right bg-[#FAF8F5] shadow-[inset_0_-1px_0_#E8E2D9]">{language === 'bn' ? 'পরিমাণ (৳)' : 'Amount (BDT)'}</th>
                  <th className="py-2.5 px-3 text-right bg-[#FAF8F5] shadow-[inset_0_-1px_0_#E8E2D9]">{t.thActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E2D9]/60">
                {filteredDrawerTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-[#8C7A6B]">
                      {t.drawerNoEntries}
                    </td>
                  </tr>
                ) : (
                  filteredDrawerTransactions.map(tx => {
                    const isExpense = tx.type === 'EXPENSE';
                    const isConfirmingDelete = confirmDeleteDrawerId === tx.id;

                    return (
                      <tr key={tx.id} className="hover:bg-[#FAF8F5] transition-colors">
                        <td className="py-2.5 px-3 font-mono-code text-[11px] text-[#8C7A6B] whitespace-nowrap">
                          {formatDateTime(tx.created_at)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex flex-col gap-1 items-start">
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs border ${
                                isExpense
                                  ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                                  : 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                              }`}
                            >
                              {isExpense ? (
                                <>
                                  <ArrowUpRight className="w-3 h-3" />
                                  <span>{t.drawerFilterExpense}</span>
                                </>
                              ) : (
                                <>
                                  <ArrowDownRight className="w-3 h-3" />
                                  <span>{t.drawerFilterIncome}</span>
                                </>
                              )}
                            </span>
                            {tx.category && (
                              <button
                                type="button"
                                onClick={() => setDrawerCategoryFilter(tx.category || 'ALL')}
                                className="inline-flex items-center gap-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-2xs bg-[#FAF3E0] hover:bg-[#F3E5C2] text-[#784B05] border border-[#E9D5A1] transition-colors cursor-pointer"
                                title={
                                  language === 'bn'
                                    ? `ফিল্টার করুন: ${formatDrawerCategoryLabel(tx.category, language)}`
                                    : `Filter by ${tx.category}`
                                }
                              >
                                <Tag className="w-2.5 h-2.5 text-[#D4AF37]" />
                                <span>{formatDrawerCategoryLabel(tx.category, language)}</span>
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[#1F1914] max-w-[260px]">
                          <div className="font-medium truncate">{formatAuditNoteForDisplay(tx.notes, language) || '—'}</div>
                          {tx.recorded_by && (
                            <div className="text-[10px] text-[#8C7A6B] font-mono-code">
                              {tx.recorded_by}
                            </div>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono-code font-bold whitespace-nowrap text-xs sm:text-sm ${
                            isExpense ? 'text-[#B91C1C]' : 'text-[#15803D]'
                          }`}
                        >
                          {isExpense ? '-' : '+'}
                          <BdtPrice amount={tx.amount_bdt} />
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1 justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  deleteDrawerTransaction(tx.id);
                                  setConfirmDeleteDrawerId(null);
                                }}
                                className="px-2 py-1 text-[10px] font-semibold bg-[#DC2626] text-white rounded-xs hover:bg-[#B91C1C] transition-colors cursor-pointer"
                              >
                                {t.drawerConfirmDeleteBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDrawerId(null)}
                                className="px-2 py-1 text-[10px] font-medium bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] rounded-xs hover:bg-[#EFE9DF] transition-colors cursor-pointer"
                              >
                                {language === 'bn' ? 'বাতিল' : 'Cancel'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDrawerId(tx.id)}
                              className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors cursor-pointer"
                              title={t.drawerDeleteConfirmTitle}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {pagination.drawer.hasMore && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                onClick={() => void loadMoreDrawerTransactions()}
                disabled={pagination.drawer.isLoadingMore}
                className="px-4 py-1.5 text-xs font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#2C241E] border border-[#DDD3C4] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {pagination.drawer.isLoadingMore
                  ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                  : language === 'bn' ? 'আরও ক্যাশ ড্রয়ার এন্ট্রি লোড করুন' : 'Load More Cash Drawer Entries'}
              </button>
            </div>
          )}
        </div>
      </AnimatedContent>

      {/* 2C. Credit & Due Receivables Intelligence (বাকি খাতা) */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 mb-4 border-b border-[#E8E2D9]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xs bg-[#FFF7ED] border border-[#FDBA74] flex items-center justify-center text-[#C2410C] shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                  {t.analyticsDueSectionTitle}
                </h3>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('dues')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FAF8F5] hover:bg-[#2C241E] text-[#1F1914] hover:text-[#FAF8F5] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer self-start sm:self-auto"
            >
              <span>{t.openDueTrackerBtn}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="p-3.5 bg-[#FFF7ED] border border-[#FED7AA] rounded-xs">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9A3412]">
                {t.kpiTotalDueReceivable}
              </div>
              <div className="text-xl sm:text-2xl font-bold text-[#C2410C] font-serif-luxury mt-1 tabular-nums">
                <BdtPrice amount={analyticsSummary.dueAnalytics?.totalOutstandingDueBDT ?? 0} />
              </div>
            </div>

            <div className="p-3.5 bg-[#F0FDF4] border border-[#BBF7D0] rounded-xs">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#166534]">
                {t.kpiTotalDueCollected}
              </div>
              <div className="text-xl sm:text-2xl font-bold text-[#15803D] font-serif-luxury mt-1 tabular-nums">
                <BdtPrice amount={analyticsSummary.dueAnalytics?.totalCollectedFromDuesBDT ?? 0} />
              </div>
              <div className="text-[11px] text-[#15803D] font-mono-code mt-1">
                {formatNumber(analyticsSummary.dueAnalytics?.settledDueAccountsCount ?? 0)} {t.dueStatusPaid}
              </div>
            </div>

            <div className="p-3.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                {t.kpiActiveDueAccounts}
              </div>
              <div className="text-xl sm:text-2xl font-bold text-[#1F1914] font-mono-code mt-1 tabular-nums">
                {formatNumber(analyticsSummary.dueAnalytics?.activeDueAccountsCount ?? 0)}
              </div>
            </div>
          </div>
        </div>
      </AnimatedContent>

      {/* 4. Product Velocity Matrix (Fast Movers vs Slow Movers) */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out" stagger={0.06} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Fast-Selling Performers */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E8E2D9]">
            <div>
              <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914] flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#15803D]" />
                {t.topFastMoversTitle}
              </h3>
              <p className="text-xs text-[#8C7A6B] mt-0.5">
                {t.topFastMoversSub}
              </p>
            </div>
          </div>

          {analyticsSummary.topFastMovers.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#8C7A6B]">
              {language === 'bn'
                ? 'নির্ধারিত সময়ে কোনো বিক্রি রেকর্ড হয়নি। স্ক্যানার থেকে বিক্রি করলে এখানে দেখাবে।'
                : 'No sales logged in this timeframe. Perform sales in the Scanner to populate.'}
            </div>
          ) : (
            <div className="divide-y divide-[#E8E2D9]/60 flex-1 overflow-y-auto max-h-[372px] pr-1">
              {analyticsSummary.topFastMovers.map((item, idx) => {
                const itemUnit = resolveStockUnit({ unit: item.unit, parentCategory: item.parentCategory });
                return (
                <div key={item.variantId} className="py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8F5] px-2 rounded-xs transition-colors group">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-5 h-5 rounded-xs bg-[#F5EFE6] text-[#2C241E] text-xs font-mono-code font-bold flex items-center justify-center shrink-0">
                      {formatNumber(idx + 1)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#1F1914] truncate">
                        {item.productName}
                      </div>
                      <div className="text-[11px] text-[#8C7A6B] font-mono-code truncate flex items-center gap-1.5 mt-0.5">
                        <button
                          type="button"
                          onClick={() => onViewCatalog?.(item.variantId)}
                          className="hover:underline hover:text-[#1F1914] text-left cursor-pointer"
                          title={language === 'bn' ? 'স্টক ক্যাটালগে এই ডিজাইনটি দেখুন' : 'View this design in stock catalog'}
                        >
                          {item.sku}
                        </button>
                        <span aria-hidden="true">·</span>
                        <span>{item.color?.trim() ? `${item.color} / ${item.size}` : item.size}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            item.currentStock === 0
                              ? 'text-[#B91C1C] font-semibold'
                              : item.currentStock <= item.minStockAlert
                                ? 'text-[#B45309] font-semibold'
                                : 'text-[#6B5E52]'
                          }
                        >
                          {item.currentStock === 0
                            ? (language === 'bn' ? 'স্টক শেষ' : '0 left')
                            : language === 'bn'
                              ? `${formatUnitQuantity(item.currentStock, itemUnit, 'bn')} বাকি`
                              : `${formatUnitQuantity(item.currentStock, itemUnit, 'en')} left`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
                    <div className="text-right">
                      <div className="text-xs font-bold text-[#15803D] font-mono-code">
                        {formatUnitQuantity(item.unitsSold, itemUnit, language)} {t.logSale}
                      </div>
                      <div className="text-[11px] text-[#8C7A6B] font-mono-code">
                        <BdtPrice amount={item.revenueBDT} />
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onQuickRestock(item.variantId)}
                        className="px-2 py-1 text-[11px] font-medium bg-[#FAF8F5] border border-[#E8E2D9] hover:bg-[#2C241E] hover:text-[#FAF8F5] text-[#1F1914] rounded-xs transition-colors cursor-pointer"
                        title={t.btnRestockModal}
                      >
                        {t.btnRestockModal}
                      </button>
                      {onPrintTag && (
                        <button
                          type="button"
                          onClick={() => onPrintTag(item.variantId)}
                          className="p-1 text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                          title={t.btnPrintTag}
                        >
                          <Tag className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Slow-Moving & Stagnant Stock */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E8E2D9]">
            <div>
              <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#8C7A6B]" />
                {t.slowMoversTitle}
              </h3>
              <p className="text-xs text-[#8C7A6B] mt-0.5">
                {t.slowMoversSub}
              </p>
            </div>
          </div>

          {analyticsSummary.slowMovers.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#15803D]">
              {language === 'bn' ? 'সকল মজুত পোশাকে নিয়মিত বিক্রির গতি রয়েছে।' : 'All stocked items have active sales velocity in this period.'}
            </div>
          ) : (
            <div className="divide-y divide-[#E8E2D9]/60 flex-1 overflow-y-auto max-h-[372px] pr-1">
              {analyticsSummary.slowMovers.map((item) => {
                const itemUnit = resolveStockUnit({ unit: item.unit, parentCategory: item.parentCategory });
                return (
                <div key={item.variantId} className="py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8F5] px-2 rounded-xs transition-colors group">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1F1914] truncate">
                      {item.productName}
                    </div>
                    <div className="text-[11px] text-[#8C7A6B] font-mono-code truncate flex items-center gap-1.5 mt-0.5">
                      <button
                        type="button"
                        onClick={() => onViewCatalog?.(item.variantId)}
                        className="hover:underline hover:text-[#1F1914] text-left cursor-pointer"
                        title={language === 'bn' ? 'স্টক ক্যাটালগে এই ডিজাইনটি দেখুন' : 'View this design in stock catalog'}
                      >
                        {item.sku}
                      </button>
                      <span aria-hidden="true">·</span>
                      <span>{item.color?.trim() ? `${item.color} / ${item.size}` : item.size}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <div className="text-xs font-semibold text-[#1F1914] font-mono-code">
                        {formatUnitQuantity(item.currentStock, itemUnit, language)} {t.inStockLabel}
                      </div>
                      <div className="text-[11px] text-[#8C7A6B] font-mono-code">
                        <BdtPrice amount={Math.round(item.currentStock * item.price)} />{' '}
                        <span>{language === 'bn' ? 'মজুত মূল্য' : 'held'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {onViewCatalog && (
                        <button
                          type="button"
                          onClick={() => onViewCatalog(item.variantId)}
                          className="px-2 py-1 text-[11px] font-medium bg-[#FAF8F5] border border-[#E8E2D9] hover:bg-[#2C241E] hover:text-[#FAF8F5] text-[#1F1914] rounded-xs transition-colors cursor-pointer"
                          title={t.btnViewInCatalog}
                        >
                          {t.catalogShort}
                        </button>
                      )}
                      {onPrintTag && (
                        <button
                          type="button"
                          onClick={() => onPrintTag(item.variantId)}
                          className="p-1 text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                          title={t.btnPrintTag}
                        >
                          <Tag className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </AnimatedContent>

      {/* 5. Stockout Risk & Run-Out Forecast */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div className="grid grid-cols-1 gap-6">
        {/* Stockout Risk & Run-Out Forecast */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E8E2D9]">
            <div>
              <h3 className="font-serif-luxury text-lg font-bold text-[#C2410C] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#C2410C]" />
                {t.criticalStockoutsTitle}
              </h3>
              <p className="text-xs text-[#8C7A6B] mt-0.5">
                {t.criticalStockoutsSub}
              </p>
            </div>
          </div>

          {analyticsSummary.criticalStockouts.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#15803D]">
              All variants are above their minimum stock alert thresholds.
            </div>
          ) : (
            <div className="divide-y divide-[#E8E2D9]/60 flex-1 overflow-y-auto max-h-[390px] pr-1">
              {analyticsSummary.criticalStockouts.map((item) => {
                const itemUnit = resolveStockUnit({ unit: item.unit, parentCategory: item.parentCategory });
                return (
                <div key={item.variantId} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1F1914] truncate">
                      {item.productName}
                    </div>
                    <div className="text-[11px] text-[#8C7A6B] font-mono-code truncate mt-0.5">
                      {item.sku}
                    </div>
                    <div className="text-[10px] text-[#C2410C] font-mono-code font-bold mt-1">
                      {item.currentStock === 0
                        ? t.outOfStockUrgent
                        : language === 'bn'
                          ? `${formatUnitQuantity(item.currentStock, itemUnit, 'bn')} বাকি (সতর্কতা: ${formatNumber(item.minStockAlert)})`
                          : `${formatUnitQuantity(item.currentStock, itemUnit, 'en')} left (Alert: ${item.minStockAlert})`}
                    </div>
                  </div>

                  <button
                    onClick={() => onQuickRestock(item.variantId)}
                    className="px-2.5 py-1 text-xs font-medium bg-[#FAF8F5] border border-[#E8E2D9] hover:bg-[#2C241E] hover:text-[#FAF8F5] text-[#1F1914] rounded-xs transition-colors shrink-0 font-mono-code"
                  >
                    + Restock
                  </button>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      </AnimatedContent>

      {/* 6. Comprehensive Audit Trail Log Viewer (Cross-Database Searchable & Interactive Row Inspector) */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div
          ref={auditTrailSectionRef}
          id="analytics-audit-trail"
          className="scroll-mt-6 bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 sm:p-6 shadow-xs"
        >
          {/* Header & Scope Controls */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#E8E2D9]">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914]">
                  {t.auditLogSectionTitle}
                </h3>
                <span className="text-[11px] font-mono font-semibold text-[#5A4D41] bg-[#FAF8F5] px-2 py-0.5 rounded-2xs border border-[#E8E2D9]">
                  {isDbFilteredPagingActive && dbFilteredHasNext
                    ? `${formatNumber(activeAuditTotalCount)}+`
                    : formatNumber(activeAuditTotalCount)}{' '}
                  {language === 'bn' ? 'টি লেনদেন পাওয়া গেছে' : 'events matched'}
                </span>
              </div>
              <p className="text-xs text-[#8C7A6B] mt-1">
                {language === 'bn'
                  ? 'যেকোনো বিক্রয়, রিস্টক বা রিটার্ন সারিতে ক্লিক করে সম্পূর্ণ বিল, ক্রেতা ও স্টকের বিস্তারিত পপআপ দেখুন।'
                  : 'Click any row to inspect the complete sale, restock, customer, and financial breakdown.'}
              </p>
            </div>

            {/* Scope Switcher & Quick HTML Report Export */}
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto max-w-full min-w-0">
              <button
                type="button"
                onClick={handleExportAuditReport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-all cursor-pointer active:scale-95 shrink-0"
                title={language === 'bn' ? 'অডিট লগ HTML রিপোর্ট ডাউনলোড করুন' : 'Download filtered Audit Trail HTML Report'}
              >
                <Download className="w-3.5 h-3.5 text-[#644A32]" />
                <span>HTML</span>
              </button>
              <div className="flex flex-wrap sm:inline-flex items-center gap-1 sm:gap-0 p-1 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs text-xs w-full sm:w-auto max-w-full min-w-0">
                <button
                  type="button"
                  data-testid="audit-scope-period"
                  onClick={() => setAuditScope('PERIOD')}
                  className={`flex-1 sm:flex-none min-w-0 px-2.5 sm:px-3 py-1 font-semibold rounded-2xs transition-all cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
                    auditScope === 'PERIOD' && !searchQuery.trim()
                      ? 'bg-[#2C241E] text-[#FAF8F5] shadow-2xs'
                      : 'text-[#8C7A6B] hover:text-[#1F1914]'
                  }`}
                >
                  {language === 'bn'
                    ? `নির্বাচিত সময়কাল (${getTimeframeLabel()})`
                    : `Selected Window (${getTimeframeLabel()})`}
                </button>
                <button
                  type="button"
                  data-testid="audit-scope-all-time"
                  onClick={() => setAuditScope('ALL_TIME')}
                  className={`flex-1 sm:flex-none min-w-0 px-2.5 sm:px-3 py-1 font-semibold rounded-2xs transition-all cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
                    auditScope === 'ALL_TIME' || searchQuery.trim().length > 0
                      ? 'bg-[#2C241E] text-[#FAF8F5] shadow-2xs'
                      : 'text-[#8C7A6B] hover:text-[#1F1914]'
                  }`}
                >
                  {language === 'bn'
                    ? `সম্পূর্ণ ডাটাবেজ (${formatNumber(allDatabaseDisplayCount)})`
                    : `All Database (${formatNumber(allDatabaseDisplayCount)})`}
                </button>
              </div>
            </div>
          </div>

          {/* Thorough Cross-Database Search & Movement Type Filter Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 py-4 border-b border-[#F0EBE1]">
            {/* Deep Multi-Database Search Input */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  language === 'bn'
                    ? 'বিল #REC-XXXXXX, ক্রেতার নাম বা মোবাইল, SKU, পোশাকের নাম, সাইজ, রঙ, বিকাশ/নগদ বা নোট দিয়ে খুঁজুন...'
                    : 'Search by Bill #REC-XXXXXX, Customer Name/Phone, SKU, Product, Category, Size, Color, Payment or Notes...'
                }
                className="w-full pl-9 pr-8 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs focus:outline-none focus:border-[#2C241E] focus:bg-[#FFFFFF] text-[#1F1914] transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-1 text-[#8C7A6B] hover:text-[#1F1914] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                  title={language === 'bn' ? 'মুছুন' : 'Clear search'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Segmented Movement Type Filter */}
            <div className="inline-flex items-center p-1 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs text-xs flex-wrap gap-0.5 self-start md:self-auto">
              <button
                type="button"
                onClick={() => setSelectedTypeFilter('ALL')}
                className={`px-2.5 py-1 font-semibold rounded-2xs transition-all cursor-pointer whitespace-nowrap ${
                  selectedTypeFilter === 'ALL'
                    ? 'bg-[#2C241E] text-[#FAF8F5]'
                    : 'text-[#6B5E52] hover:text-[#1F1914]'
                }`}
              >
                {language === 'bn' ? 'সব লেনদেন' : 'All'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedTypeFilter('SALE')}
                className={`px-2.5 py-1 font-semibold rounded-2xs transition-all cursor-pointer whitespace-nowrap ${
                  selectedTypeFilter === 'SALE'
                    ? 'bg-[#B91C1C] text-[#FAF8F5]'
                    : 'text-[#6B5E52] hover:text-[#B91C1C]'
                }`}
              >
                {language === 'bn' ? 'বিক্রয়' : 'Sales'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedTypeFilter('RESTOCK')}
                className={`px-2.5 py-1 font-semibold rounded-2xs transition-all cursor-pointer whitespace-nowrap ${
                  selectedTypeFilter === 'RESTOCK'
                    ? 'bg-[#15803D] text-[#FAF8F5]'
                    : 'text-[#6B5E52] hover:text-[#15803D]'
                }`}
              >
                {language === 'bn' ? 'রিস্টক' : 'Restocks'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedTypeFilter('RETURN')}
                className={`px-2.5 py-1 font-semibold rounded-2xs transition-all cursor-pointer whitespace-nowrap ${
                  selectedTypeFilter === 'RETURN'
                    ? 'bg-[#1D4ED8] text-[#FAF8F5]'
                    : 'text-[#6B5E52] hover:text-[#1D4ED8]'
                }`}
              >
                {language === 'bn' ? 'পণ্য রিটার্ন' : 'Returns'}
              </button>
              {hasAdjustmentLogs && (
                <button
                  type="button"
                  onClick={() => setSelectedTypeFilter('ADJUSTMENT')}
                  className={`px-2.5 py-1 font-semibold rounded-2xs transition-all cursor-pointer whitespace-nowrap ${
                    selectedTypeFilter === 'ADJUSTMENT'
                      ? 'bg-[#6D28D9] text-[#FAF8F5]'
                      : 'text-[#6B5E52] hover:text-[#6D28D9]'
                  }`}
                >
                  {language === 'bn' ? 'সমন্বয়' : 'Adjustments'}
                </button>
              )}
            </div>
          </div>

          {/* Audit Log Interactive Table */}
          <div className="overflow-x-auto mt-2 border border-[#E8E2D9] rounded-xs">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-[#FAF8F5] border-b border-[#E8E2D9] text-[#8C7A6B] uppercase font-semibold text-[10px] tracking-wider">
                  <th className="py-3 px-3.5">
                    {language === 'bn' ? 'সময় ও বিল নম্বর' : 'Date & Bill No'}
                  </th>
                  <th className="py-3 px-3.5">
                    {language === 'bn' ? 'পোশাক ও ক্যাটালগ' : 'Garment & SKU'}
                  </th>
                  <th className="py-3 px-3.5">
                    {language === 'bn' ? 'লেনদেনের ধরন' : 'Type & Method'}
                  </th>
                  <th className="py-3 px-3.5 text-right">
                    {language === 'bn' ? 'স্টক পরিবর্তন' : 'Stock Delta'}
                  </th>
                  <th className="py-3 px-3.5 text-right">
                    {language === 'bn' ? 'আর্থিক হিসাব (৳)' : 'Financial Value'}
                  </th>
                  <th className="py-3 px-3.5">
                    {language === 'bn' ? 'ক্রেতা ও মেমো নোট' : 'Customer & Memo'}
                  </th>
                  <th className="py-3 px-3.5 text-right">
                    {language === 'bn' ? 'বিস্তারিত' : 'Inspect'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E2D9]/70">
                {dbPageLoading ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-[#6B5E52]">
                      <div className="inline-flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-[#2C241E]" />
                        <span>
                          {language === 'bn'
                            ? `ডাটাবেজ থেকে পৃষ্ঠা ${formatNumber(auditPage)} লোড হচ্ছে...`
                            : `Loading page ${auditPage} from database...`}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : displayedAuditRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-xs text-[#8C7A6B]">
                      {dbSearchState.scanning
                        ? language === 'bn'
                          ? `সম্পূর্ণ ডাটাবেজ জুড়ে "${searchQuery}" খোঁজা হচ্ছে (${formatNumber(dbSearchState.scanned)} / ${formatNumber(allDatabaseDisplayCount)})...`
                          : `Searching "${searchQuery}" across database (${dbSearchState.scanned} / ${allDatabaseDisplayCount})...`
                        : searchQuery.trim()
                          ? language === 'bn'
                            ? `"${searchQuery}" এর সাথে মিলে এমন কোনো লেনদেন ডাটাবেজে পাওয়া যায়নি।`
                            : `No audit records matching "${searchQuery}" across any database.`
                          : t.noAuditLogsFound}
                    </td>
                  </tr>
                ) : (
                  displayedAuditRows.map((item) => {
                    const {
                      log,
                      variant,
                      parentCategoryLabelBn,
                      parentCategoryLabelEn,
                      subCategoryLabelBn,
                      subCategoryLabelEn,
                      receiptNumber,
                      isReturn,
                      isExchange,
                      exchangeCreditBDT,
                      exchangedToReceipt,
                      exchangedToSku,
                      exchangedToProductName,
                      isPaidFromDrawer,
                      isRefundedFromDrawer,
                      paymentMethod,
                      customerInfo,
                      financials,
                      linkedDue,
                    } = item;

                    const isSale = log.type === 'SALE';
                    const isRestock = log.type === 'RESTOCK';
                    const size = log.size || variant?.size;
                    const color = log.color || variant?.color;
                    const rowUnit = resolveStockUnit({
                      unit: item.unit ?? log.unit,
                      parentCategory: item.product?.parent_category || item.category?.parent_category,
                    });
                    const rowIsGauge = rowUnit === 'GAUGE';
                    const rowUnitLabel = getUnitLabel(rowUnit, language, true);
                    const rowPerUnitSuffix = getPerUnitSuffix(rowUnit, language);

                    return (
                      <tr
                        key={log.id}
                        onClick={() => setSelectedAuditLog(item)}
                        className="hover:bg-[#FAF8F5] transition-colors cursor-pointer group"
                        title={
                          language === 'bn'
                            ? 'বিস্তারিত দেখতে এই সারিতে ক্লিক করুন'
                            : 'Click row to inspect full transaction details'
                        }
                      >
                        {/* 1. Timestamp & Receipt Bill Number */}
                        <td className="py-3 px-3.5 whitespace-nowrap align-top">
                          <div className="font-mono-code text-[11px] font-medium text-[#1F1914]">
                            {formatDateTime(log.created_at)}
                          </div>
                          {receiptNumber ? (
                            <div className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-2xs bg-[#2C241E] text-[#FAF8F5] text-[10px] font-mono font-bold">
                              <Receipt className="w-2.5 h-2.5 text-[#D4AF37]" />
                              <span>#{receiptNumber}</span>
                            </div>
                          ) : (
                            <div className="text-[10px] font-mono text-[#8C7A6B] mt-0.5">
                              ID: {log.id.slice(0, 10)}
                            </div>
                          )}
                        </td>

                        {/* 2. Product Name, Lineage & SKU */}
                        <td className="py-3 px-3.5 align-top max-w-[230px]">
                          <div className="font-semibold text-[#1F1914] group-hover:text-[#644A32] transition-colors truncate">
                            {log.product_name || item.product?.name || log.sku}
                          </div>
                          <div className="text-[11px] font-mono-code font-bold text-[#43372E] mt-0.5 truncate">
                            {log.sku}
                          </div>
                          <div className="text-[10.5px] text-[#8C7A6B] mt-0.5 flex flex-wrap items-center gap-1">
                            <span>
                              {language === 'bn'
                                ? `${parentCategoryLabelBn} › ${subCategoryLabelBn}`
                                : `${parentCategoryLabelEn} › ${subCategoryLabelEn}`}
                            </span>
                            {(size || color) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[#5A4D41]">
                                  {size || '—'} / {color || '—'}
                                </span>
                              </>
                            )}
                          </div>
                        </td>

                        {/* 3. Transaction Type & Payment Method */}
                        <td className="py-3 px-3.5 whitespace-nowrap align-top">
                          <div className="flex flex-col items-start gap-1">
                            {isExchange && isReturn ? (
                              <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]">
                                <ArrowLeftRight className="w-2.5 h-2.5" />
                                <span>{language === 'bn' ? 'এক্সচেঞ্জ (ফেরত)' : 'EXCHANGE IN'}</span>
                              </span>
                            ) : isExchange && isSale ? (
                              <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]">
                                <ArrowLeftRight className="w-2.5 h-2.5" />
                                <span>{language === 'bn' ? 'এক্সচেঞ্জ (নতুন)' : 'EXCHANGE OUT'}</span>
                              </span>
                            ) : isReturn ? (
                              <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                                <RefreshCcw className="w-2.5 h-2.5" />
                                <span>{language === 'bn' ? 'পণ্য রিটার্ন' : 'RETURN'}</span>
                              </span>
                            ) : isSale ? (
                              <>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
                                  <ArrowDownRight className="w-2.5 h-2.5" />
                                  <span>{language === 'bn' ? 'বিক্রয়' : 'SALE'}</span>
                                </span>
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
                              </>
                            ) : isRestock ? (
                              <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
                                <ArrowUpRight className="w-2.5 h-2.5" />
                                <span>{language === 'bn' ? 'রিস্টক' : 'RESTOCK'}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-xs bg-[#F3F4F6] text-[#4B5563] border border-[#E5E7EB]">
                                <span>{log.type}</span>
                              </span>
                            )}

                            {paymentMethod && (
                              <span className="text-[10px] font-mono text-[#6B5E52]">
                                {language === 'bn' ? 'মাধ্যম:' : 'Via:'} <strong>{paymentMethod}</strong>
                              </span>
                            )}
                            {isPaidFromDrawer && (
                              <span className="text-[9.5px] font-medium text-[#B91C1C]">
                                {language === 'bn' ? 'ক্যাশ ড্রয়ার খরচ' : 'Paid from Drawer'}
                              </span>
                            )}
                            {isRefundedFromDrawer && (
                              <span className="text-[9.5px] font-medium text-[#B91C1C]">
                                {language === 'bn' ? 'ড্রয়ার থেকে রিফান্ড' : 'Drawer Refund'}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 4. Stock Quantity Delta & Before -> After */}
                        <td className="py-3 px-3.5 text-right whitespace-nowrap align-top font-mono-code tabular-nums">
                          <div
                            className={`text-xs font-bold ${
                              isSale
                                ? 'text-[#B91C1C]'
                                : isReturn
                                  ? 'text-[#1D4ED8]'
                                  : isRestock
                                    ? 'text-[#15803D]'
                                    : 'text-[#4B5563]'
                            }`}
                          >
                            {formatSignedUnitQuantity(log.change_amount || 0, rowUnit, language)}
                          </div>
                          <div className="text-[10.5px] text-[#8C7A6B] mt-0.5">
                            {formatStockQuantity(log.previous_stock ?? 0, language, rowIsGauge)} &rarr;{' '}
                            <strong className="text-[#1F1914]">
                              {formatStockQuantity(log.new_stock ?? 0, language, rowIsGauge)}
                            </strong>{' '}
                            {rowUnitLabel}
                          </div>
                        </td>

                        {/* 5. Financial Breakdown */}
                        <td className="py-3 px-3.5 text-right whitespace-nowrap align-top font-mono-code tabular-nums">
                          {isSale ? (
                            <div>
                              <div className="text-xs font-bold text-[#1F1914]">
                                <BdtPrice amount={financials.netSaleTotal} />
                              </div>
                              {isExchange && exchangeCreditBDT > 0 && (
                                <div className="text-[10px] text-[#4338CA] font-semibold">
                                  {language === 'bn' ? 'ক্রেডিট:' : 'Credit:'} -৳
                                  {formatNumber(exchangeCreditBDT)}
                                </div>
                              )}
                              {financials.discountAmount > 0 && (
                                <div className="text-[10px] text-[#B45309] font-semibold">
                                  {language === 'bn' ? 'ছাড়:' : 'Disc:'} -৳
                                  {formatNumber(financials.discountAmount)}
                                </div>
                              )}
                              {(financials.dueAmount ?? 0) > 0 && (
                                <div className="text-[10px] text-[#C2410C] font-semibold">
                                  {language === 'bn' ? 'বাকি:' : 'Due:'} ৳
                                  {formatNumber(financials.dueAmount ?? 0)}
                                </div>
                              )}
                              {(financials.dueAmount ?? 0) === 0 && (financials.returnWaivedDueAmount ?? 0) > 0 && (
                                <div className="text-[10px] text-[#1D4ED8] font-semibold">
                                  {language === 'bn' ? 'রিটার্নে মওকুফ:' : 'Return waived:'} ৳
                                  {formatNumber(financials.returnWaivedDueAmount ?? 0)}
                                </div>
                              )}
                              {(financials.dueAmount ?? 0) === 0 && (financials.returnWaivedDueAmount ?? 0) === 0 && (financials.saleTimeDueAmount ?? 0) > 0 && (
                                <div className="text-[10px] text-[#15803D] font-semibold">
                                  {language === 'bn'
                                    ? `বাকি পরিশোধিত (৳${formatNumber(financials.saleTimeDueAmount ?? 0)})`
                                    : `Due settled (৳${formatNumber(financials.saleTimeDueAmount ?? 0)})`}
                                </div>
                              )}
                            </div>
                          ) : isReturn ? (
                            <div>
                              <div className={`text-xs font-bold ${isExchange ? 'text-[#4338CA]' : 'text-[#1D4ED8]'}`}>
                                <BdtPrice amount={isExchange && exchangeCreditBDT > 0 ? exchangeCreditBDT : financials.grossRetailTotal} />
                              </div>
                              <div className="text-[10px] text-[#8C7A6B]">
                                {financials.refundAmount
                                  ? `${language === 'bn' ? 'রিফান্ড:' : 'Refund:'} -৳${formatNumber(financials.refundAmount)}`
                                  : isExchange
                                    ? language === 'bn'
                                      ? 'এক্সচেঞ্জ ক্রেডিট'
                                      : 'Exchange credit'
                                    : language === 'bn'
                                      ? 'নগদ ফেরত নেই'
                                      : 'No cash refund'}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div className="text-xs font-bold text-[#B45309]">
                                <BdtPrice amount={financials.totalWholesaleCost} />
                              </div>
                              <div className="text-[10px] text-[#8C7A6B]">
                                {language === 'bn' ? 'পাইকারি:' : 'Cost:'} ৳
                                {formatNumber(financials.unitWholesalePrice)}{rowPerUnitSuffix}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* 6. Customer Info & Memo Preview */}
                        <td className="py-3 px-3.5 align-top max-w-[270px]">
                          {customerInfo ? (
                            <div className="mb-1">
                              <div className="inline-flex items-center gap-1 font-semibold text-[#1F1914] text-[11px] truncate max-w-full">
                                <User className="w-3 h-3 text-[#644A32] shrink-0" />
                                <span className="truncate">
                                  {customerInfo.name || customerInfo.ref}
                                </span>
                              </div>
                              {customerInfo.phone && (
                                <span className="text-[10.5px] font-mono text-[#6B5E52] block">
                                  {customerInfo.phone}
                                </span>
                              )}
                            </div>
                          ) : null}
                          <div
                            className={`text-[11px] leading-snug ${
                              isExchange || exchangedToReceipt
                                ? 'text-[#43372E] line-clamp-3'
                                : 'text-[#8C7A6B] line-clamp-2'
                            }`}
                            title={formatAuditNoteForDisplay(log.notes, language) || undefined}
                          >
                            {formatAuditNoteForDisplay(log.notes, language) || '—'}
                          </div>
                        </td>

                        {/* 7. Inspect Action */}
                        <td
                          className="py-3 px-3.5 text-right whitespace-nowrap align-top"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => setSelectedAuditLog(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#FAF8F5] group-hover:bg-[#2C241E] text-[#1F1914] group-hover:text-[#FAF8F5] border border-[#DDD3C4] group-hover:border-[#2C241E] rounded-xs transition-colors cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>{language === 'bn' ? 'বিস্তারিত' : 'Details'}</span>
                            </button>
                            {onPrintTag && (
                              <button
                                type="button"
                                onClick={() => onPrintTag(log.variant_id)}
                                className="p-1.5 text-[#8C7A6B] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EAE4DC] border border-[#DDD5CA] rounded-xs transition-colors cursor-pointer"
                                title={t.btnPrintTag}
                              >
                                <Tag className="w-3 h-3" />
                              </button>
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

          {dbPageError && (
            <div className="mt-3 px-3 py-2 bg-[#FFFBEB] border border-[#FDE68A] rounded-xs text-xs text-[#92400E] flex items-center justify-between gap-2">
              <span>{dbPageError}</span>
              <button
                type="button"
                onClick={() => {
                  pageRowsCacheRef.current.delete(auditPage);
                  setDbPageError(null);
                  setDbReloadNonce(n => n + 1);
                }}
                className="px-2 py-0.5 text-[11px] font-semibold bg-[#FFFFFF] border border-[#FCD34D] rounded-2xs hover:bg-[#FEF3C7] cursor-pointer shrink-0"
              >
                {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
              </button>
            </div>
          )}

          {dbSearchState.scanning && displayedAuditRows.length > 0 && (
            <div className="mt-2.5 px-3 py-1.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs text-[11px] text-[#6B5E52] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2C241E] shrink-0" />
              <span>
                {language === 'bn'
                  ? `সম্পূর্ণ ডাটাবেজ জুড়ে খোঁজা হচ্ছে (${formatNumber(dbSearchState.scanned)} / ${formatNumber(allDatabaseDisplayCount)})...`
                  : `Scanning full database (${dbSearchState.scanned} / ${allDatabaseDisplayCount})...`}
              </span>
            </div>
          )}

          {(activeAuditTotalCount > 0 || displayedAuditRows.length > 0) && (
            <div
              data-testid="audit-pagination-bar"
              className="mt-4 pt-3 border-t border-[#E8E2D9] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              {/* Range & Page Size Summary */}
              <div className="text-[#6B5E52] flex flex-wrap items-center gap-2">
                {isDbFilteredPagingActive ? (
                  <span>
                    {language === 'bn'
                      ? `পৃষ্ঠা ${formatNumber(auditPage)} · দেখানো হচ্ছে ${formatNumber((auditPage - 1) * AUDIT_PAGE_SIZE + 1)}–${formatNumber((auditPage - 1) * AUDIT_PAGE_SIZE + displayedAuditRows.length)} (প্রতি পৃষ্ঠায় ${formatNumber(AUDIT_PAGE_SIZE)} টি)`
                      : `Page ${auditPage} · Showing ${(auditPage - 1) * AUDIT_PAGE_SIZE + 1}–${(auditPage - 1) * AUDIT_PAGE_SIZE + displayedAuditRows.length} (${AUDIT_PAGE_SIZE}/page)`}
                  </span>
                ) : (
                  <span>
                    {language === 'bn'
                      ? `দেখানো হচ্ছে ${formatNumber(auditPageRange.startDisplay)}–${formatNumber(auditPageRange.endDisplay)} / মোট ${formatNumber(activeAuditTotalCount)} টি (প্রতি পৃষ্ঠায় ${formatNumber(AUDIT_PAGE_SIZE)} টি)`
                      : `Showing ${auditPageRange.startDisplay}–${auditPageRange.endDisplay} of ${activeAuditTotalCount} (${AUDIT_PAGE_SIZE}/page)`}
                  </span>
                )}
              </div>

              {/* Page Selector Controls */}
              {isDbFilteredPagingActive ? (
                <div className="flex items-center gap-1.5 self-start sm:self-auto">
                  <button
                    type="button"
                    data-testid="audit-page-prev"
                    disabled={auditPage <= 1 || dbPageLoading}
                    onClick={() => setAuditPage(p => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'পূর্ববর্তী' : 'Prev'}</span>
                  </button>
                  <span className="px-2.5 py-1 font-mono font-bold bg-[#2C241E] text-[#FAF8F5] rounded-xs">
                    {formatNumber(auditPage)}
                  </span>
                  <button
                    type="button"
                    data-testid="audit-page-next"
                    disabled={!dbFilteredHasNext || dbPageLoading}
                    onClick={() => setAuditPage(p => p + 1)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <span>{language === 'bn' ? 'পরবর্তী' : 'Next'}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : auditPageRange.totalPages > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto">
                  <button
                    type="button"
                    data-testid="audit-page-first"
                    disabled={auditPageRange.page <= 1 || dbPageLoading}
                    onClick={() => setAuditPage(1)}
                    className="p-1.5 rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    title={language === 'bn' ? 'প্রথম পৃষ্ঠা' : 'First page'}
                    aria-label={language === 'bn' ? 'প্রথম পৃষ্ঠা' : 'First page'}
                  >
                    <ChevronsLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="audit-page-prev"
                    disabled={auditPageRange.page <= 1 || dbPageLoading}
                    onClick={() => setAuditPage(p => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'পূর্ববর্তী' : 'Prev'}</span>
                  </button>

                  {visiblePageTokens.map((token, idx) =>
                    typeof token === 'number' ? (
                      <button
                        key={`pg-${token}`}
                        type="button"
                        disabled={dbPageLoading}
                        onClick={() => setAuditPage(token)}
                        className={`min-w-[28px] px-2 py-1 rounded-xs font-mono font-semibold border transition-colors cursor-pointer disabled:cursor-wait ${
                          token === auditPageRange.page
                            ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                            : 'bg-[#FFFFFF] text-[#5A4D41] border-[#E8E2D9] hover:bg-[#FAF8F5] hover:border-[#2C241E]'
                        }`}
                      >
                        {formatNumber(token)}
                      </button>
                    ) : (
                      <span key={`${token}-${idx}`} className="px-1 text-[#8C7A6B] select-none">
                        …
                      </span>
                    )
                  )}

                  <button
                    type="button"
                    data-testid="audit-page-next"
                    disabled={auditPageRange.page >= auditPageRange.totalPages || dbPageLoading}
                    onClick={() => setAuditPage(p => Math.min(auditPageRange.totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <span>{language === 'bn' ? 'পরবর্তী' : 'Next'}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="audit-page-last"
                    disabled={auditPageRange.page >= auditPageRange.totalPages || dbPageLoading}
                    onClick={() => setAuditPage(auditPageRange.totalPages)}
                    className="p-1.5 rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    title={language === 'bn' ? 'শেষ পৃষ্ঠা' : 'Last page'}
                    aria-label={language === 'bn' ? 'শেষ পৃষ্ঠা' : 'Last page'}
                  >
                    <ChevronsRight className="w-3.5 h-3.5" />
                  </button>

                  {auditPageRange.totalPages > 5 && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const num = parseInt(banglaToEnglishDigits(pageJumpInput).trim(), 10);
                        if (!Number.isNaN(num)) {
                          const clamped = Math.min(auditPageRange.totalPages, Math.max(1, num));
                          setAuditPage(clamped);
                          setPageJumpInput('');
                        }
                      }}
                      className="inline-flex items-center gap-1 ml-1 pl-2 border-l border-[#E8E2D9]"
                    >
                      <input
                        type="text"
                        inputMode="numeric"
                        value={pageJumpInput}
                        onChange={(e) => setPageJumpInput(e.target.value)}
                        placeholder={language === 'bn' ? 'পৃষ্ঠা' : 'Page'}
                        aria-label={language === 'bn' ? 'পৃষ্ঠা নম্বরে যান' : 'Jump to page'}
                        className="w-14 px-2 py-1 text-xs font-mono bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs focus:outline-none focus:border-[#2C241E] text-[#1F1914]"
                      />
                      <button
                        type="submit"
                        disabled={dbPageLoading}
                        className="px-2 py-1 text-[11px] font-semibold bg-[#EFE9DF] hover:bg-[#E2D7C6] text-[#1F1914] border border-[#DDD3C4] rounded-xs cursor-pointer transition-colors"
                      >
                        {language === 'bn' ? 'যান' : 'Go'}
                      </button>
                    </form>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </AnimatedContent>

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
        onBillVoided={(plan) => {
          const removedSet = new Set(plan.removedLogIds);
          pageAnchorsRef.current.clear();
          pageRowsCacheRef.current.clear();
          filteredPagerRef.current.clear();
          setDbPageRows(prev => (prev ? prev.filter(r => !removedSet.has(r.log.id)) : prev));
          setDbSearchState(prev =>
            prev.active
              ? { ...prev, matches: prev.matches.filter(r => !removedSet.has(r.log.id)) }
              : prev
          );
          setDbReloadNonce(n => n + 1);
          let voidPieceUnits = 0;
          let voidGaugeUnits = 0;
          plan.summary.affectedItems.forEach((it) => {
            if (resolveStockUnit({ unit: it.unit }) === 'GAUGE') voidGaugeUnits += it.quantity;
            else voidPieceUnits += it.quantity;
          });
          const voidDualText = formatDualUnitTotals(voidPieceUnits, voidGaugeUnits, language);
          triggerExportToast(
            language === 'bn'
              ? `বিল #${plan.receiptNumber} বাতিল করা হয়েছে · ${voidDualText} স্টকে ফিরেছে`
              : `Voided #${plan.receiptNumber} · Restored ${voidDualText} to stock`
          );
        }}
        onStockLogUndone={(plan) => {
          const removedSet = new Set(plan.removedLogIds);
          pageAnchorsRef.current.clear();
          pageRowsCacheRef.current.clear();
          filteredPagerRef.current.clear();
          setDbPageRows(prev => (prev ? prev.filter(r => !removedSet.has(r.log.id)) : prev));
          setDbSearchState(prev =>
            prev.active
              ? { ...prev, matches: prev.matches.filter(r => !removedSet.has(r.log.id)) }
              : prev
          );
          setDbReloadNonce(n => n + 1);
          const undoUnit = resolveStockUnit({ unit: plan.summary.unit });
          const undoIsGauge = undoUnit === 'GAUGE';
          triggerExportToast(
            language === 'bn'
              ? `${plan.summary.sku} স্টক পরিবর্তন বাতিল হয়েছে (${formatStockQuantity(plan.summary.previousStock, language, undoIsGauge)} → ${formatUnitQuantity(plan.summary.newStock, undoUnit, language)})`
              : `Undid ${plan.summary.sku} stock change (${formatStockQuantity(plan.summary.previousStock, language, undoIsGauge)} → ${formatUnitQuantity(plan.summary.newStock, undoUnit, language)})`
          );
        }}
        extraLogs={[
          ...(dbPageRows || []).map((r) => r.log),
          ...dbSearchState.matches.map((r) => r.log),
        ]}
      />

      {/* Small Confirmation Popup for Deleting Category / খাত to prevent accidental deletion */}
      {categoryToDelete && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in"
          onClick={() => setCategoryToDelete(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-[#FEF2F2] border border-[#FECACA] flex items-center justify-center shrink-0 text-[#DC2626]">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="font-serif-luxury text-base font-bold text-[#1F1914]">
                  {language === 'bn' ? 'খাত মুছে ফেলার নিশ্চিতকরণ' : 'Delete Category?'}
                </h4>
                <p className="text-xs text-[#6B5E52] mt-1.5 leading-relaxed">
                  {language === 'bn' ? (
                    <>
                      আপনি কি নিশ্চিতভাবে <strong className="text-[#1F1914] font-semibold">"{categoryToDelete}"</strong> খাতটি মুছে ফেলতে চান?
                    </>
                  ) : (
                    <>
                      Are you sure you want to delete the category <strong className="text-[#1F1914] font-semibold">"{categoryToDelete}"</strong>?
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E8E2D9]">
              <button
                type="button"
                onClick={() => setCategoryToDelete(null)}
                className="px-3 py-1.5 text-xs font-semibold text-[#5A4D41] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-2xs transition-colors cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (drawerCategoryFilter === categoryToDelete) {
                    setDrawerCategoryFilter('ALL');
                  }
                  deleteDrawerCategory(categoryToDelete);
                  setCategoryToDelete(null);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-2xs transition-all shadow-xs cursor-pointer inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{language === 'bn' ? 'হ্যাঁ, মুছে ফেলুন' : 'Yes, Delete'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
