/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { InventoryProvider, useInventory } from './context/InventoryContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Sidebar, ActiveTab } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { MatrixCreator } from './components/MatrixCreator';
import { ScannerView } from './components/ScannerView';
import { BarcodeTagSheet } from './components/BarcodeTagSheet';
import { InventoryCatalog } from './components/InventoryCatalog';
import { AnalyticsView } from './components/AnalyticsView';
import { DueTrackerView } from './components/DueTrackerView';
import { CustomerLedgerView } from './components/CustomerLedgerView';
import { LoginScreen } from './components/LoginScreen';
import { ThermalReceipt } from './components/ThermalReceipt';
import { ActiveBillBar } from './components/ActiveBillBar';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ParentCategory } from './types/inventory';
import { canAccessTab, AppTab } from './utils/securityGuards';
import { AlertTriangle, Loader2, WifiOff, X } from 'lucide-react';

const VALID_TABS: ActiveTab[] = ['dashboard', 'analytics', 'matrix', 'inventory', 'customers', 'dues', 'scanner', 'tags'];

function getTabFromHash(hash: string): ActiveTab {
  const clean = hash.replace(/^#\/?/, '').trim().toLowerCase();
  return (VALID_TABS.includes(clean as ActiveTab) ? clean : 'dashboard') as ActiveTab;
}

function AuthenticatedApp() {
  const { isOwnerAdmin, isStaff } = useAuth();
  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => {
    if (typeof window !== 'undefined' && window.location.hash) {
      return getTabFromHash(window.location.hash);
    }
    return 'dashboard';
  });
  const [selectedVariantForRestock, setSelectedVariantForRestock] = useState<string | null>(null);
  const [autoOpenRestockModal, setAutoOpenRestockModal] = useState<boolean>(false);
  const [selectedVariantForTags, setSelectedVariantForTags] = useState<string | null>(null);
  const [catalogFilters, setCatalogFilters] = useState<{
    parentCategory: 'ALL' | ParentCategory;
    subCategoryId: string;
  }>({ parentCategory: 'ALL', subCategoryId: 'ALL' });
  const [customerFocus, setCustomerFocus] = useState<{
    customerId: string | null;
    generalSearch: string;
  }>({ customerId: null, generalSearch: '' });
  const [dueFocus, setDueFocus] = useState<{
    dueId: string | null;
    searchQuery: string;
  }>({ dueId: null, searchQuery: '' });
  const [analyticsFocusSection, setAnalyticsFocusSection] = useState<'audit-trail' | null>(null);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('arshod_sidebar_collapsed_v1') === 'true';
    } catch {
      return false;
    }
  });

  // Centralized tab navigation with RBAC and history support
  const navigateToTab = React.useCallback((
    tab: ActiveTab,
    options?: {
      replace?: boolean;
      variantId?: string | null;
      filters?: { parentCategory: 'ALL' | ParentCategory; subCategoryId: string };
      target?: 'inventory' | 'tags';
    }
  ) => {
    // Enforce strict RBAC: Floor staff cannot navigate to Owner-only tabs (analytics, customers)
    const resolvedTab: ActiveTab =
      !canAccessTab(tab as AppTab, isOwnerAdmin) ? 'dashboard' : tab;

    const { replace = false, variantId, filters, target } = options || {};

    if (filters) {
      setCatalogFilters(filters);
    }

    if (variantId !== undefined) {
      if (resolvedTab === 'inventory' || target === 'inventory') setSelectedVariantForRestock(variantId);
      if (resolvedTab === 'tags' || target === 'tags') setSelectedVariantForTags(variantId);
    } else {
      if (resolvedTab !== 'inventory') {
        setSelectedVariantForRestock(null);
        setAutoOpenRestockModal(false);
      }
      if (resolvedTab !== 'tags') setSelectedVariantForTags(null);
    }

    const newHash = `#${resolvedTab}`;
    const stateObj = {
      tab: resolvedTab,
      variantId: variantId ?? null,
      filters: filters ?? null,
    };

    if (replace || window.location.hash === newHash) {
      window.history.replaceState(stateObj, '', newHash);
    } else {
      window.history.pushState(stateObj, '', newHash);
    }

    setActiveTabState(resolvedTab);
  }, [isOwnerAdmin]);

  // Floor staff cannot access Analytics or Customer Ledger; redirect cleanly to Dashboard
  useEffect(() => {
    if (isStaff && !canAccessTab(activeTab as AppTab, false)) {
      navigateToTab('dashboard', { replace: true });
    }
  }, [isStaff, activeTab, navigateToTab]);

  const isStaffRef = useRef(isStaff);
  isStaffRef.current = isStaff;

  // Listen for browser popstate and hashchange events once on mount (never rewrites history mid-session)
  useEffect(() => {
    const rawInitial = getTabFromHash(window.location.hash);
    const initialTab: ActiveTab =
      !canAccessTab(rawInitial as AppTab, !isStaffRef.current) ? 'dashboard' : rawInitial;
    const initialHash = `#${initialTab}`;

    // If starting on a subtab, insert dashboard entry as root history baseline
    if (initialTab !== 'dashboard') {
      window.history.replaceState({ tab: 'dashboard', variantId: null }, '', '#dashboard');
      window.history.pushState({ tab: initialTab, variantId: null }, '', initialHash);
    } else if (!window.history.state || !window.history.state.tab) {
      window.history.replaceState({ tab: 'dashboard', variantId: null }, '', '#dashboard');
    }

    const handlePopState = (event: Event) => {
      const popEvent = event as PopStateEvent;
      const stateTab = popEvent.state?.tab;
      const hashTab = getTabFromHash(window.location.hash);
      const requestedTab: ActiveTab = (stateTab && VALID_TABS.includes(stateTab)) ? stateTab : hashTab;
      const targetTab: ActiveTab =
        !canAccessTab(requestedTab as AppTab, !isStaffRef.current)
          ? 'dashboard'
          : requestedTab;

      if (targetTab !== requestedTab) {
        window.history.replaceState({ tab: 'dashboard', variantId: null }, '', '#dashboard');
      }

      setActiveTabState(targetTab);

      if (popEvent.state?.variantId !== undefined) {
        if (targetTab === 'inventory') setSelectedVariantForRestock(popEvent.state.variantId);
        if (targetTab === 'tags') setSelectedVariantForTags(popEvent.state.variantId);
      } else {
        if (targetTab !== 'inventory') setSelectedVariantForRestock(null);
        if (targetTab !== 'tags') setSelectedVariantForTags(null);
      }

      if (popEvent.state?.filters) {
        setCatalogFilters(popEvent.state.filters);
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('arshod_sidebar_collapsed_v1', String(isCollapsed));
    } catch (err) {
      console.warn('Could not save sidebar preference:', err);
    }
  }, [isCollapsed]);

  // Ensure page refreshes and initial loads start at the top
  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, []);

  // When switching pages: reset scroll position to top of that page
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [activeTab]);

  const { metrics, isCloudSynced, cloudSyncError, dismissCloudSyncError } = useInventory();
  const { t, language } = useLanguage();

  const handleQuickRestock = (variantId: string) => {
    setAutoOpenRestockModal(true);
    navigateToTab('inventory', {
      variantId,
      target: 'inventory',
      filters: { parentCategory: 'ALL', subCategoryId: 'ALL' },
    });
  };

  const handlePrintVariantTag = (variantId: string) => {
    navigateToTab('tags', { variantId, target: 'tags' });
  };

  const handleViewInCatalog = (variantId: string) => {
    setAutoOpenRestockModal(false);
    navigateToTab('inventory', {
      variantId,
      target: 'inventory',
      filters: { parentCategory: 'ALL', subCategoryId: 'ALL' },
    });
  };

  const handleFilterCatalog = (parentCategory: 'ALL' | ParentCategory, subCategoryId: string = 'ALL') => {
    setAutoOpenRestockModal(false);
    navigateToTab('inventory', {
      filters: { parentCategory, subCategoryId },
      variantId: null,
    });
  };

  const handleOpenSpecialCustomer = (customerId: string) => {
    if (!isOwnerAdmin) return;
    setCustomerFocus({ customerId, generalSearch: '' });
    navigateToTab('customers');
  };

  const handleOpenGeneralCustomerSearch = (searchQuery: string) => {
    if (!isOwnerAdmin) return;
    setCustomerFocus({ customerId: null, generalSearch: searchQuery });
    navigateToTab('customers');
  };

  const handleOpenDueRecord = (dueId: string, searchQuery: string) => {
    setDueFocus({ dueId, searchQuery });
    navigateToTab('dues');
  };

  const clearCustomerFocus = React.useCallback(() => {
    setCustomerFocus({ customerId: null, generalSearch: '' });
  }, []);

  const clearDueFocus = React.useCallback(() => {
    setDueFocus({ dueId: null, searchQuery: '' });
  }, []);

  const handleOpenAuditTrail = React.useCallback(() => {
    setAnalyticsFocusSection('audit-trail');
    navigateToTab('analytics');
  }, [navigateToTab]);

  const clearAnalyticsFocus = React.useCallback(() => {
    setAnalyticsFocusSection(null);
  }, []);

  // Authenticated View: Full App Layout with Sidebar, Navigation & Hidden Thermal Receipt
  return (
    <>
      <ThermalReceipt />
      <ActiveBillBar activeTab={activeTab} />
      <div className="app-screen-shell min-h-screen bg-[#FAF8F5] text-[#2C241E]">
        {/* Left-Sided Collapsible Boutique Sidebar (Desktop & Mobile) */}
        <Sidebar
          activeTab={activeTab}
          setActiveTab={tab => navigateToTab(tab)}
          lowStockCount={metrics.lowStockCount}
          totalPhysicalUnits={metrics.totalPhysicalUnits}
          isCollapsed={isCollapsed}
          setIsCollapsed={setIsCollapsed}
        />

        {/* Main Content Area - dynamically offsets based on sidebar state on desktop */}
        <div 
          className={`min-h-screen flex flex-col transition-all duration-300 ease-in-out print:pl-0 ${
            isCollapsed ? 'lg:pl-[72px]' : 'lg:pl-64'
          }`}
        >
        {/* Main Workspace Canvas */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 lg:pb-8">
          {!isCloudSynced && (
            <div
              role="status"
              className="no-print mb-4 px-3.5 py-2.5 rounded-sm bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] flex items-center gap-2.5 text-xs shadow-2xs"
            >
              <WifiOff className="w-4 h-4 text-[#D97706] shrink-0" />
              <span className="leading-snug">
                {language === 'bn'
                  ? 'অফলাইন মোড — আপনার সব পরিবর্তন ইন্টারনেট ফিরলে স্বয়ংক্রিয়ভাবে ব্যাকআপ হবে।'
                  : 'Offline mode — your changes will automatically back up when your connection returns.'}
              </span>
            </div>
          )}

          {cloudSyncError && (
            <div
              role="alert"
              className="no-print mb-4 px-3.5 py-2.5 rounded-sm bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] flex items-center justify-between gap-2.5 text-xs shadow-2xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
                <span className="leading-snug">{cloudSyncError}</span>
              </div>
              <button
                type="button"
                onClick={dismissCloudSyncError}
                className="p-1 text-[#991B1B]/70 hover:text-[#991B1B] shrink-0"
                aria-label="Dismiss cloud sync warning"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              setActiveTab={tab => navigateToTab(tab)}
              onQuickRestock={handleQuickRestock}
              onPrintTag={handlePrintVariantTag}
              onViewCatalog={handleViewInCatalog}
              onFilterCatalog={handleFilterCatalog}
              onOpenSpecialCustomer={isOwnerAdmin ? handleOpenSpecialCustomer : undefined}
              onOpenGeneralCustomerSearch={isOwnerAdmin ? handleOpenGeneralCustomerSearch : undefined}
              onOpenDueRecord={handleOpenDueRecord}
              onOpenAuditTrail={isOwnerAdmin ? handleOpenAuditTrail : undefined}
            />
          )}

          {activeTab === 'analytics' && isOwnerAdmin && (
            <AnalyticsView
              setActiveTab={tab => navigateToTab(tab)}
              onQuickRestock={handleQuickRestock}
              onPrintTag={handlePrintVariantTag}
              onViewCatalog={handleViewInCatalog}
              onFilterCatalog={handleFilterCatalog}
              onOpenSpecialCustomer={handleOpenSpecialCustomer}
              onOpenDueRecord={handleOpenDueRecord}
              focusSection={analyticsFocusSection}
              onClearFocusSection={clearAnalyticsFocus}
            />
          )}

          {activeTab === 'matrix' && (
            <MatrixCreator
              setActiveTab={tab => navigateToTab(tab)}
              onProductCreated={() => {
                // Product created
              }}
            />
          )}

          {activeTab === 'inventory' && (
            <InventoryCatalog
              setActiveTab={tab => navigateToTab(tab)}
              preselectedVariantId={selectedVariantForRestock}
              autoOpenRestock={autoOpenRestockModal}
              onPrintTag={handlePrintVariantTag}
              initialCategory={catalogFilters.parentCategory}
              initialSubCategoryId={catalogFilters.subCategoryId}
              onClearInitialFilters={() => setCatalogFilters({ parentCategory: 'ALL', subCategoryId: 'ALL' })}
            />
          )}

          {activeTab === 'scanner' && (
            <ScannerView
              onGoToTags={() => navigateToTab('tags')}
              onPrintTag={handlePrintVariantTag}
              onGoToCatalog={handleViewInCatalog}
            />
          )}

          {activeTab === 'tags' && (
            <BarcodeTagSheet
              preselectedVariantId={selectedVariantForTags}
              onClearPreselection={() => setSelectedVariantForTags(null)}
            />
          )}

          {activeTab === 'customers' && isOwnerAdmin && (
            <CustomerLedgerView
              onViewCatalog={handleViewInCatalog}
              onOpenDueRecord={handleOpenDueRecord}
              initialSelectedCustomerId={customerFocus.customerId}
              initialGeneralSearch={customerFocus.generalSearch}
              onClearInitialFocus={clearCustomerFocus}
            />
          )}

          {activeTab === 'dues' && (
            <DueTrackerView
              onViewCatalog={handleViewInCatalog}
              onOpenSpecialCustomer={isOwnerAdmin ? handleOpenSpecialCustomer : undefined}
              initialDueId={dueFocus.dueId}
              initialSearchQuery={dueFocus.searchQuery}
              onClearInitialFocus={clearDueFocus}
            />
          )}
        </main>

        {/* Quiet Boutique Editorial Footer */}
        <footer className="no-print border-t border-[#E8E2D9] py-5 pb-24 lg:pb-5 px-4 sm:px-8 mt-auto bg-[#F5EFE6]">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#8C7A6B]">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-6 rounded-2xs bg-white border border-[#E8E2D9] flex items-center justify-center overflow-hidden shrink-0">
                <img
                  src="/assets/aistudio/image_fa12c5a7.png"
                  alt={t.brandName}
                  className="w-full h-full object-cover object-center"
                />
              </div>
              <span className="font-serif-luxury font-bold text-[#1F1914] tracking-wider uppercase">
                {t.brandName}
              </span>
              <span>·</span>
              <span>{t.brandTagline}</span>
            </div>
            <div>
              <span>{t.brandLocation}</span>
            </div>
          </div>
        </footer>
      </div>
      </div>
    </>
  );
}

function MainApp() {
  const { role, loading: authLoading } = useAuth();
  const { t, language } = useLanguage();

  // 1. Brief initial auth check ONLY when browser has a likely returning session hint
  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1F1914] flex flex-col items-center justify-center p-6">
        <div className="w-32 h-14 rounded-sm bg-white border border-[#E8E2D9] flex items-center justify-center mb-3 shadow-xs overflow-hidden">
          <img
            src="/assets/aistudio/image_fa12c5a7.png"
            alt={t.brandName}
            className="w-full h-full object-cover object-center"
          />
        </div>
        <div className="flex items-center gap-2 text-xs font-medium text-[#8C7A6B]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2C241E]" />
          <span>{language === 'bn' ? 'অ্যাপ চালু হচ্ছে...' : 'Opening store...'}</span>
        </div>
      </div>
    );
  }

  // 2. Auth Gate: If not authenticated (neither Admin nor Staff), render LoginScreen without mounting store caches
  if (!role) {
    return <LoginScreen />;
  }

  // 3. Authenticated View: Mount InventoryProvider only after auth resolves
  return (
    <InventoryProvider>
      <AuthenticatedApp />
    </InventoryProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <AuthProvider>
          <MainApp />
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
