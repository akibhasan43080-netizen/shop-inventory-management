import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  X,
  Package,
  Users,
  BookOpen,
  Receipt,
  Wallet,
  AlertTriangle,
  ChevronRight,
  Tag,
  ArrowUpRight,
  ArrowDownRight,
  RefreshCcw,
  Crown,
  Phone,
} from 'lucide-react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { ActiveTab } from './Sidebar';
import { BdtPrice } from './BdtPrice';
import { formatDateTime } from '../utils/formatters';
import { EnrichedAuditLogData } from './AuditLogDetailModal';
import {
  GlobalSearchCategory,
  runGlobalSearch,
} from '../utils/globalSearch';
import { formatVariantSpec } from '../utils/sku';
import {
  formatSignedUnitQuantity,
  formatUnitQuantity,
  getUnitForParentCategory,
  resolveStockUnit,
} from '../utils/units';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  enrichedLogs: EnrichedAuditLogData[];
  setActiveTab: (tab: ActiveTab) => void;
  onViewCatalog?: (variantId: string) => void;
  onPrintTag?: (variantId: string) => void;
  onSelectAuditLog: (item: EnrichedAuditLogData) => void;
  onOpenSpecialCustomer?: (customerId: string) => void;
  onOpenGeneralCustomerSearch?: (query: string) => void;
  onOpenDueRecord?: (dueId: string, searchText: string) => void;
}

type FilterTab = 'all' | GlobalSearchCategory;

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  enrichedLogs,
  setActiveTab,
  onViewCatalog,
  onPrintTag,
  onSelectAuditLog,
  onOpenSpecialCustomer,
  onOpenGeneralCustomerSearch,
  onOpenDueRecord,
}) => {
  const {
    products,
    variants,
    categories,
    dues,
    specialCustomers,
    generalCustomerSales,
    drawerTransactions,
    defectedItems,
    setIsCashDrawerOpen,
    serverStats,
    searchGlobalFirestore,
  } = useInventory();
  const { language, formatNumber } = useLanguage();
  const { isOwnerAdmin } = useAuth();
  const isBn = language === 'bn';

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query, SEARCH_DEBOUNCE_MS);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterTab>('all');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsSearchingRemote(false);
      return;
    }
    const term = debouncedQuery.trim();
    if (!term) {
      setIsSearchingRemote(false);
      return;
    }
    let cancelled = false;
    setIsSearchingRemote(true);
    searchGlobalFirestore(term)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSearchingRemote(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, debouncedQuery, searchGlobalFirestore]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveFilter('all');
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const results = useMemo(() => {
    return runGlobalSearch(query, {
      products,
      variants,
      categories,
      enrichedLogs: isOwnerAdmin ? enrichedLogs : [],
      dues,
      specialCustomers: isOwnerAdmin ? specialCustomers : [],
      generalCustomerSales: isOwnerAdmin ? generalCustomerSales : [],
      drawerTransactions: isOwnerAdmin ? drawerTransactions : [],
      defectedItems: isOwnerAdmin ? defectedItems : [],
      includeCustomers: isOwnerAdmin,
      includeDrawer: isOwnerAdmin,
      includeDefected: isOwnerAdmin,
    });
  }, [
    query,
    products,
    variants,
    categories,
    enrichedLogs,
    dues,
    specialCustomers,
    generalCustomerSales,
    drawerTransactions,
    defectedItems,
    isOwnerAdmin,
  ]);

  // Smart quick search suggestions derived from actual live store records
  const liveSuggestions = useMemo(() => {
    const items: Array<{ label: string; value: string }> = [];
    const firstLowStock = variants.find(v => v.stock_quantity <= v.min_stock_alert);
    if (firstLowStock) {
      items.push({ label: firstLowStock.sku, value: firstLowStock.sku });
    } else if (variants[0]) {
      items.push({ label: variants[0].sku, value: variants[0].sku });
    }
    if (isOwnerAdmin && specialCustomers[0]) {
      items.push({ label: specialCustomers[0].name, value: specialCustomers[0].name });
    }
    if (isOwnerAdmin) {
      const firstReceipt = enrichedLogs.find(l => l.receiptNumber)?.receiptNumber;
      if (firstReceipt) {
        items.push({ label: `#${firstReceipt}`, value: firstReceipt });
      }
    }
    const firstUnpaidDue = dues.find(d => d.due_amount_bdt > 0);
    if (firstUnpaidDue && !items.some(i => i.value === firstUnpaidDue.customer_name)) {
      items.push({ label: firstUnpaidDue.customer_name, value: firstUnpaidDue.customer_name });
    }
    return items.slice(0, 4);
  }, [variants, specialCustomers, enrichedLogs, dues, isOwnerAdmin]);

  if (!isOpen) return null;

  const hasQuery = query.trim().length > 0;
  const maxInAllMode = 5;

  const filterTabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: isBn ? 'সব ফলাফল' : 'All', count: results.totalCount },
    { id: 'products', label: isBn ? 'পণ্য ও স্টক' : 'Products', count: results.products.length },
    ...(isOwnerAdmin
      ? [{ id: 'customers' as FilterTab, label: isBn ? 'কাস্টমার' : 'Customers', count: results.customers.length }]
      : []),
    { id: 'dues', label: isBn ? 'বাকি খাতা' : 'Due Ledger', count: results.dues.length },
    ...(isOwnerAdmin
      ? [
          { id: 'transactions' as FilterTab, label: isBn ? 'লেনদেন ও রশিদ' : 'Transactions', count: results.transactions.length },
          { id: 'drawer' as FilterTab, label: isBn ? 'ক্যাশ ড্রয়ার' : 'Cash Drawer', count: results.drawer.length },
          { id: 'defected' as FilterTab, label: isBn ? 'ত্রুটিযুক্ত' : 'Defected', count: results.defected.length },
        ]
      : []),
  ];

  const showSection = (key: GlobalSearchCategory) =>
    activeFilter === 'all' || activeFilter === key;

  const sliceForView = <T,>(items: T[]) =>
    activeFilter === 'all' ? items.slice(0, maxInAllMode) : items;

  const activeDuesCount = serverStats.dues
    ? Math.max(dues.filter(d => d.due_amount_bdt > 0).length, serverStats.dues.activeCount)
    : dues.filter(d => d.due_amount_bdt > 0).length;
  const totalDuesCount = serverStats.dues ? Math.max(dues.length, serverStats.dues.totalCount) : dues.length;
  const totalProductsCount = serverStats.catalog ? Math.max(products.length, serverStats.catalog.totalProducts) : products.length;
  const totalVariantsCount = serverStats.catalog ? Math.max(variants.length, serverStats.catalog.totalVariants) : variants.length;
  const totalSpecialCount = serverStats.customers ? Math.max(specialCustomers.length, serverStats.customers.specialCount) : specialCustomers.length;
  const totalGeneralCount = serverStats.customers ? Math.max(generalCustomerSales.length, serverStats.customers.generalCount) : generalCustomerSales.length;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center bg-[#1F1914]/55 backdrop-blur-[2px] p-2.5 sm:p-6 sm:pt-12"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isBn ? 'সম্পূর্ণ অ্যাপ সার্চ' : 'Global Store Search'}
        className="w-full max-w-3xl bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm shadow-2xl flex flex-col max-h-[88dvh] overflow-hidden animate-fadeIn"
        onClick={e => e.stopPropagation()}
      >
        {/* 1. Top Search Bar */}
        <div className="flex items-center gap-2.5 px-3.5 sm:px-4 py-3 border-b border-[#E8E2D9] bg-[#FAF8F5] shrink-0">
          <Search className="w-4 h-4 text-[#644A32] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              if (activeFilter !== 'all') setActiveFilter('all');
            }}
            placeholder={
              isOwnerAdmin
                ? isBn
                  ? 'SKU কোড, পোশাকের নাম, কাস্টমার, মোবাইল, রশিদ নম্বর বা ক্যাশ ড্রয়ার খুঁজুন...'
                  : 'Search SKU, garment, customer, phone, receipt #, dues, or cash drawer...'
                : isBn
                  ? 'SKU কোড, পোশাকের নাম, কাস্টমারের নাম বা বাকি খাতা খুঁজুন...'
                  : 'Search SKU, garment, or due ledger...'
            }
            className="flex-1 bg-transparent text-sm text-[#1F1914] placeholder:text-[#8C7A6B] focus:outline-none min-w-0"
          />
          {isSearchingRemote ? (
            <div className="w-3.5 h-3.5 rounded-full border-2 border-[#644A32] border-t-transparent animate-spin shrink-0" />
          ) : null}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveFilter('all');
                inputRef.current?.focus();
              }}
              className="p-2 text-[#8C7A6B] hover:text-[#1F1914] transition-colors cursor-pointer"
              title={isBn ? 'মুছুন' : 'Clear'}
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-[#5C4F43] hover:text-[#1F1914] bg-[#FFFFFF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer shrink-0"
          >
            {isBn ? 'বন্ধ করুন' : 'Close'}
          </button>
        </div>

        {/* 2. Organized Category Filter Strip (visible when searching) */}
        {hasQuery && (
          <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[#EFEAE1] bg-[#FFFFFF] overflow-x-auto shrink-0">
            {filterTabs.map(tab => {
              const isSelected = activeFilter === tab.id;
              if (tab.id !== 'all' && tab.count === 0) return null;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                      : 'bg-[#FAF8F5] text-[#5C4F43] border-[#E8E2D9] hover:border-[#C5B8A5] hover:text-[#1F1914]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isSelected ? 'text-[#E2D4C3]' : 'text-[#8C7A6B]'
                    }`}
                  >
                    {formatNumber(tab.count)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* 3. Scrollable Organized Results Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {!hasQuery ? (
            /* Idle State: Store Directory & Live Instant Shortcuts */
            <div className="space-y-5">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#8C7A6B] mb-2.5">
                  {isBn ? 'দ্রুত নেভিগেশন ও তথ্য পরিসংখ্যান' : 'Store Sections Overview'}
                </div>
                <div className={`grid grid-cols-1 ${isOwnerAdmin ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-2.5`}>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      setActiveTab('inventory');
                    }}
                    className="flex items-center justify-between p-3 bg-[#FAF8F5] hover:bg-[#F3EDE3] border border-[#E8E2D9] rounded-xs text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Package className="w-4 h-4 text-[#644A32] shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-[#1F1914]">
                          {isBn ? 'স্টক ক্যাটালগ ও ভ্যারিয়েন্ট' : 'Stock Catalog & Variants'}
                        </div>
                        <div className="text-[11px] text-[#8C7A6B]">
                          {isBn
                            ? `${formatNumber(totalProductsCount)} ডিজাইন · ${formatNumber(totalVariantsCount)} ভ্যারিয়েন্ট`
                            : `${totalProductsCount} designs · ${totalVariantsCount} variants`}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8C7A6B] shrink-0" />
                  </button>

                  {isOwnerAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        setActiveTab('customers');
                      }}
                      className="flex items-center justify-between p-3 bg-[#FAF8F5] hover:bg-[#F3EDE3] border border-[#E8E2D9] rounded-xs text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Users className="w-4 h-4 text-[#644A32] shrink-0" />
                        <div>
                          <div className="text-xs font-bold text-[#1F1914]">
                            {isBn ? 'কাস্টমার খাতা' : 'Customer Ledger'}
                          </div>
                          <div className="text-[11px] text-[#8C7A6B]">
                            {isBn
                              ? `${formatNumber(totalSpecialCount)} বিশেষ · ${formatNumber(totalGeneralCount)} সাধারণ`
                              : `${totalSpecialCount} special · ${totalGeneralCount} general sales`}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#8C7A6B] shrink-0" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      setActiveTab('dues');
                    }}
                    className="flex items-center justify-between p-3 bg-[#FAF8F5] hover:bg-[#F3EDE3] border border-[#E8E2D9] rounded-xs text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BookOpen className="w-4 h-4 text-[#B45309] shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-[#1F1914]">
                          {isBn ? 'বাকি খাতা ও বকেয়া' : 'Due Ledger'}
                        </div>
                        <div className="text-[11px] text-[#8C7A6B]">
                          {isBn
                            ? `${formatNumber(activeDuesCount)} টি চলমান বাকি · মোট ${formatNumber(totalDuesCount)} রেকর্ড`
                            : `${activeDuesCount} active dues · ${totalDuesCount} total records`}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8C7A6B] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      if (isOwnerAdmin) {
                        setActiveTab('analytics');
                      } else {
                        setIsCashDrawerOpen(true);
                      }
                    }}
                    className="flex items-center justify-between p-3 bg-[#FAF8F5] hover:bg-[#F3EDE3] border border-[#E8E2D9] rounded-xs text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Wallet className="w-4 h-4 text-[#15803D] shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-[#1F1914]">
                          {isOwnerAdmin
                            ? (isBn ? 'ক্যাশ ড্রয়ার ও লেনদেন' : 'Cash Drawer & Audit Logs')
                            : (isBn ? 'ক্যাশ ড্রয়ার এন্ট্রি' : 'Cash Drawer Entry')}
                        </div>
                        <div className="text-[11px] text-[#8C7A6B]">
                          {isOwnerAdmin
                            ? (isBn
                                ? `${formatNumber(enrichedLogs.length)} লেনদেন · ${formatNumber(drawerTransactions.length)} ড্রয়ার এন্ট্রি`
                                : `${enrichedLogs.length} audit logs · ${drawerTransactions.length} drawer entries`)
                            : (isBn ? 'দ্রুত নগদ আয় বা খরচ লিখুন' : 'Quick cash income or expense entry')}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8C7A6B] shrink-0" />
                  </button>
                </div>
              </div>

              {liveSuggestions.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#8C7A6B] mb-2">
                    {isBn ? 'দ্রুত সার্চ নমুনা' : 'Try Searching'}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {liveSuggestions.map(item => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          setQuery(item.value);
                          inputRef.current?.focus();
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-[#2C241E] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer font-mono"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : results.totalCount === 0 ? (
            /* No Results State */
            <div className="py-12 text-center space-y-2">
              <Search className="w-8 h-8 text-[#C5B8A5] mx-auto" />
              <div className="text-sm font-bold text-[#1F1914]">
                {isBn
                  ? `"${query.trim()}" দিয়ে কোনো তথ্য পাওয়া যায়নি`
                  : `No matches found for "${query.trim()}"`}
              </div>
              <p className="text-xs text-[#8C7A6B] max-w-md mx-auto">
                {isOwnerAdmin
                  ? isBn
                    ? 'পোশাকের নাম, ডিজাইন কোড, SKU, সাইজ, রঙ, কাস্টমারের নাম, মোবাইল নম্বর বা রশিদ নম্বর দিয়ে আবার চেষ্টা করুন।'
                    : 'Try searching by product name, SKU, size, color, customer name, phone number, receipt #, or cash drawer note.'
                  : isBn
                    ? 'পোশাকের নাম, ডিজাইন কোড, SKU, সাইজ, রঙ বা বাকি খাতার তথ্য দিয়ে আবার চেষ্টা করুন।'
                    : 'Try searching by product name, SKU, size, color, or due ledger customer.'}
              </p>
            </div>
          ) : (
            /* Organized Grouped Search Results */
            <div className="space-y-5">
              {/* SECTION 1: Products & Stock Variants */}
              {showSection('products') && results.products.length > 0 && (
                <section>
                  <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F1914]">
                      <Package className="w-3.5 h-3.5 text-[#644A32]" />
                      <span>{isBn ? 'পণ্য ও স্টক' : 'Products & Stock'}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#8C7A6B]">
                        ({formatNumber(results.products.length)})
                      </span>
                    </div>
                    {activeFilter === 'all' && results.products.length > maxInAllMode && (
                      <button
                        type="button"
                        onClick={() => setActiveFilter('products')}
                        className="text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] cursor-pointer"
                      >
                        {isBn ? 'সব দেখুন' : 'View all'} →
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-[#F0EBE1] border border-[#E8E2D9] rounded-xs bg-[#FFFFFF]">
                    {sliceForView(results.products).map(item => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F5] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            if (onViewCatalog) onViewCatalog(item.variantId);
                            else setActiveTab('inventory');
                          }}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-[#1F1914] truncate">
                              {item.productName}
                            </span>
                            <span className="font-mono text-[11px] text-[#644A32]">
                              {item.sku}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#8C7A6B] mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span>{formatVariantSpec(item.size, item.color, ' / ')}</span>
                            {item.categoryName && (
                              <>
                                <span>·</span>
                                <span>{item.categoryName}</span>
                              </>
                            )}
                            {isOwnerAdmin && (
                              <>
                                <span>·</span>
                                <span className="tabular-nums">
                                  {isBn ? 'পাইকারি' : 'Wholesale'}: <BdtPrice amount={item.wholesalePrice} />
                                </span>
                              </>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="text-xs font-bold text-[#1F1914] tabular-nums">
                              <BdtPrice amount={item.retailPrice} />
                            </div>
                            <div
                              className={`text-[11px] font-semibold tabular-nums ${
                                item.stockStatus === 'SOLD_OUT'
                                  ? 'text-[#B91C1C]'
                                  : item.stockStatus === 'LOW_STOCK'
                                    ? 'text-[#B45309]'
                                    : 'text-[#15803D]'
                              }`}
                            >
                              {(() => {
                                const itemUnit = getUnitForParentCategory(item.parentCategory);
                                return item.stockStatus === 'SOLD_OUT'
                                  ? isBn ? 'স্টক শেষ (০)' : 'Sold out (0)'
                                  : isBn
                                    ? `মজুত: ${formatUnitQuantity(item.stockQuantity, itemUnit, language)}`
                                    : `${formatUnitQuantity(item.stockQuantity, itemUnit, language)} in stock`;
                              })()}
                            </div>
                          </div>

                          {onPrintTag && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onPrintTag(item.variantId);
                              }}
                              className="p-1.5 text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                              title={isBn ? 'ট্যাগ প্রিন্ট করুন' : 'Print Barcode Tag'}
                            >
                              <Tag className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* SECTION 2: Customers (Special & General - Owner Admin only) */}
              {isOwnerAdmin && showSection('customers') && results.customers.length > 0 && (
                <section>
                  <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F1914]">
                      <Users className="w-3.5 h-3.5 text-[#644A32]" />
                      <span>{isBn ? 'কাস্টমার খাতা' : 'Customers'}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#8C7A6B]">
                        ({formatNumber(results.customers.length)})
                      </span>
                    </div>
                    {activeFilter === 'all' && results.customers.length > maxInAllMode && (
                      <button
                        type="button"
                        onClick={() => setActiveFilter('customers')}
                        className="text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] cursor-pointer"
                      >
                        {isBn ? 'সব দেখুন' : 'View all'} →
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-[#F0EBE1] border border-[#E8E2D9] rounded-xs bg-[#FFFFFF]">
                    {sliceForView(results.customers).map(item => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          if (item.customerType === 'SPECIAL' && item.specialCustomerId && onOpenSpecialCustomer) {
                            onOpenSpecialCustomer(item.specialCustomerId);
                          } else if (onOpenGeneralCustomerSearch) {
                            onOpenGeneralCustomerSearch(item.receiptNumber || item.name);
                          } else {
                            setActiveTab('customers');
                          }
                        }}
                        className="w-full flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F5] text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {item.customerType === 'SPECIAL' && (
                              <Crown className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                            )}
                            <span className="text-xs font-bold text-[#1F1914] truncate">
                              {item.name}
                            </span>
                            <span className="text-[10.5px] font-semibold text-[#8C7A6B] shrink-0">
                              · {item.customerType === 'SPECIAL'
                                ? isBn ? 'বিশেষ কাস্টমার' : 'Special'
                                : isBn ? 'সাধারণ বিক্রয়' : 'General Sale'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#8C7A6B] mt-0.5 flex items-center gap-1.5 flex-wrap">
                            {item.phone && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Phone className="w-3 h-3" />
                                {item.phone}
                              </span>
                            )}
                            {item.receiptNumber && (
                              <>
                                {item.phone && <span>·</span>}
                                <span className="font-mono">#{item.receiptNumber}</span>
                              </>
                            )}
                            {item.addressOrRef && (
                              <>
                                {(item.phone || item.receiptNumber) && <span>·</span>}
                                <span className="truncate">{item.addressOrRef}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right tabular-nums">
                            <div className="text-xs font-bold text-[#15803D]">
                              {isBn ? 'জমা' : 'Paid'}: <BdtPrice amount={item.totalPaidBDT} />
                            </div>
                            {item.totalDueBDT > 0 ? (
                              <div className="text-[11px] font-semibold text-[#B45309]">
                                {isBn ? 'বাকি' : 'Due'}: <BdtPrice amount={item.totalDueBDT} />
                              </div>
                            ) : (
                              <div className="text-[11px] text-[#8C7A6B]">
                                {isBn ? 'বকেয়া নেই' : 'No due'}
                              </div>
                            )}
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#A89A8D]" />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* SECTION 3: Due Ledger */}
              {showSection('dues') && results.dues.length > 0 && (
                <section>
                  <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F1914]">
                      <BookOpen className="w-3.5 h-3.5 text-[#B45309]" />
                      <span>{isBn ? 'বাকি খাতা' : 'Due Ledger'}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#8C7A6B]">
                        ({formatNumber(results.dues.length)})
                      </span>
                    </div>
                    {activeFilter === 'all' && results.dues.length > maxInAllMode && (
                      <button
                        type="button"
                        onClick={() => setActiveFilter('dues')}
                        className="text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] cursor-pointer"
                      >
                        {isBn ? 'সব দেখুন' : 'View all'} →
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-[#F0EBE1] border border-[#E8E2D9] rounded-xs bg-[#FFFFFF]">
                    {sliceForView(results.dues).map(({ id, due }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          onClose();
                          if (onOpenDueRecord) {
                            onOpenDueRecord(due.id, due.receipt_number || due.customer_name);
                          } else {
                            setActiveTab('dues');
                          }
                        }}
                        className="w-full flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F5] text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-[#1F1914] truncate">
                              {due.customer_name}
                            </span>
                            <span className="font-mono text-[11px] text-[#644A32]">
                              #{due.receipt_number}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#8C7A6B] mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">{due.product_name}</span>
                            {due.customer_phone && (
                              <>
                                <span>·</span>
                                <span className="font-mono">{due.customer_phone}</span>
                              </>
                            )}
                            <span>·</span>
                            <span>{formatDateTime(due.created_at)}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right tabular-nums">
                            <div
                              className={`text-xs font-bold ${
                                due.due_amount_bdt > 0 ? 'text-[#B45309]' : 'text-[#15803D]'
                              }`}
                            >
                              {due.due_amount_bdt > 0 ? (
                                <>
                                  {isBn ? 'বাকি' : 'Due'}: <BdtPrice amount={due.due_amount_bdt} />
                                </>
                              ) : (
                                isBn ? 'পরিশোধিত' : 'Settled'
                              )}
                            </div>
                            <div className="text-[11px] text-[#8C7A6B]">
                              {isBn ? 'মোট বিল' : 'Bill'}: <BdtPrice amount={due.total_bill_bdt} />
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#A89A8D]" />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* SECTION 4: Transactions & Audit Logs (Owner Admin Only) */}
              {isOwnerAdmin && showSection('transactions') && results.transactions.length > 0 && (
                <section>
                  <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F1914]">
                      <Receipt className="w-3.5 h-3.5 text-[#644A32]" />
                      <span>{isBn ? 'লেনদেন ও রশিদ ইতিহাস' : 'Transactions & Receipts'}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#8C7A6B]">
                        ({formatNumber(results.transactions.length)})
                      </span>
                    </div>
                    {activeFilter === 'all' && results.transactions.length > maxInAllMode && (
                      <button
                        type="button"
                        onClick={() => setActiveFilter('transactions')}
                        className="text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] cursor-pointer"
                      >
                        {isBn ? 'সব দেখুন' : 'View all'} →
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-[#F0EBE1] border border-[#E8E2D9] rounded-xs bg-[#FFFFFF]">
                    {sliceForView(results.transactions).map(({ id, enriched }) => {
                      const isSale = enriched.log.type === 'SALE' && !enriched.isReturn;
                      const isReturn = enriched.isReturn;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectAuditLog(enriched);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F5] text-left transition-colors cursor-pointer"
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <div className="mt-0.5 shrink-0">
                              {isReturn ? (
                                <RefreshCcw className="w-3.5 h-3.5 text-[#B45309]" />
                              ) : isSale ? (
                                <ArrowUpRight className="w-3.5 h-3.5 text-[#15803D]" />
                              ) : (
                                <ArrowDownRight className="w-3.5 h-3.5 text-[#2C241E]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold text-[#1F1914] truncate">
                                  {enriched.product?.name || enriched.log.product_name || enriched.log.sku}
                                </span>
                                {enriched.receiptNumber && (
                                  <span className="font-mono text-[11px] text-[#644A32]">
                                    #{enriched.receiptNumber}
                                  </span>
                                )}
                                <span className="text-[10.5px] font-semibold text-[#8C7A6B]">
                                  · {isReturn
                                    ? isBn ? 'রিটার্ন' : 'Return'
                                    : isSale
                                      ? isBn ? 'বিক্রয়' : 'Sale'
                                      : isBn ? 'রিস্টক' : 'Restock'}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#8C7A6B] mt-0.5 flex items-center gap-1.5 flex-wrap">
                                <span>{formatDateTime(enriched.log.created_at)}</span>
                                {enriched.customerInfo?.name && (
                                  <>
                                    <span>·</span>
                                    <span>{enriched.customerInfo.name}</span>
                                  </>
                                )}
                                {enriched.paymentMethod && (
                                  <>
                                    <span>·</span>
                                    <span>{enriched.paymentMethod}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right tabular-nums">
                              <div className="text-xs font-bold text-[#1F1914]">
                                <BdtPrice amount={enriched.financials.netSaleTotal} />
                              </div>
                              <div
                                className={`text-[11px] font-semibold ${
                                  enriched.log.change_amount < 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                                }`}
                              >
                                {(() => {
                                  const txUnit = resolveStockUnit({
                                    unit: enriched.log.unit,
                                    parentCategory: enriched.product?.parent_category || enriched.category?.parent_category,
                                  });
                                  return formatSignedUnitQuantity(enriched.log.change_amount, txUnit, language);
                                })()}
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#A89A8D]" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* SECTION 5: Cash Drawer Entries (Owner Admin Only) */}
              {isOwnerAdmin && showSection('drawer') && results.drawer.length > 0 && (
                <section>
                  <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F1914]">
                      <Wallet className="w-3.5 h-3.5 text-[#15803D]" />
                      <span>{isBn ? 'ক্যাশ ড্রয়ার হিসাব' : 'Cash Drawer Ledger'}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#8C7A6B]">
                        ({formatNumber(results.drawer.length)})
                      </span>
                    </div>
                    {activeFilter === 'all' && results.drawer.length > maxInAllMode && (
                      <button
                        type="button"
                        onClick={() => setActiveFilter('drawer')}
                        className="text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] cursor-pointer"
                      >
                        {isBn ? 'সব দেখুন' : 'View all'} →
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-[#F0EBE1] border border-[#E8E2D9] rounded-xs bg-[#FFFFFF]">
                    {sliceForView(results.drawer).map(({ id, transaction }) => {
                      const isIncome = transaction.type === 'INCOME';
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            onClose();
                            if (isOwnerAdmin) setActiveTab('analytics');
                            else setIsCashDrawerOpen(true);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F5] text-left transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-[#1F1914] truncate">
                                {transaction.category || (isBn ? 'সাধারণ' : 'General')}
                              </span>
                              <span
                                className={`text-[10.5px] font-semibold ${
                                  isIncome ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                · {isIncome ? (isBn ? 'আয়' : 'Income') : isBn ? 'ব্যয়' : 'Expense'}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#8C7A6B] mt-0.5 truncate">
                              {formatDateTime(transaction.created_at)}
                              {transaction.notes ? ` · ${transaction.notes}` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <div
                              className={`text-xs font-bold tabular-nums ${
                                isIncome ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {isIncome ? '+' : '-'}
                              <BdtPrice amount={transaction.amount_bdt} />
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#A89A8D]" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* SECTION 6: Defected Items (Owner Admin) */}
              {isOwnerAdmin && showSection('defected') && results.defected.length > 0 && (
                <section>
                  <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-[#E8E2D9]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F1914]">
                      <AlertTriangle className="w-3.5 h-3.5 text-[#B91C1C]" />
                      <span>{isBn ? 'ত্রুটিযুক্ত পণ্য' : 'Defected Items'}</span>
                      <span className="font-mono text-[11px] font-semibold text-[#8C7A6B]">
                        ({formatNumber(results.defected.length)})
                      </span>
                    </div>
                  </div>
                  <div className="divide-y divide-[#F0EBE1] border border-[#E8E2D9] rounded-xs bg-[#FFFFFF]">
                    {sliceForView(results.defected).map(({ id, record }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          onClose();
                          setActiveTab('analytics');
                        }}
                        className="w-full flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F5] text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-[#1F1914] truncate">
                              {record.product_name}
                            </span>
                            <span className="font-mono text-[11px] text-[#644A32]">{record.sku}</span>
                          </div>
                          <div className="text-[11px] text-[#8C7A6B] mt-0.5 truncate">
                            {formatVariantSpec(record.size, record.color, ' / ')}
                            {record.notes ? ` · ${record.notes}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right tabular-nums">
                            <div className="text-xs font-bold text-[#B91C1C]">
                              {formatUnitQuantity(
                                record.quantity,
                                resolveStockUnit({ unit: record.unit, parentCategory: record.parent_category }),
                                language
                              )}
                            </div>
                            <div className="text-[11px] text-[#8C7A6B]">
                              <BdtPrice amount={record.quantity * record.unit_price_bdt} />
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#A89A8D]" />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        {/* 4. Clean Compact Footer */}
        <div className="px-4 py-2 border-t border-[#E8E2D9] bg-[#FAF8F5] flex items-center justify-between text-[11px] text-[#8C7A6B] shrink-0">
          <span>
            {hasQuery
              ? isBn
                ? `মোট ${formatNumber(results.totalCount)} টি ফলাফল পাওয়া গেছে`
                : `${results.totalCount} total results across store`
              : isBn
                ? 'যেকোনো ফলাফলে ক্লিক করে সরাসরি সেই বিভাগে যান'
                : 'Click any match to open its record directly'}
          </span>
          <span className="hidden sm:inline font-mono text-[10.5px]">ESC</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
