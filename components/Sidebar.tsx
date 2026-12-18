import React, { useState, useEffect } from 'react';
import { 
  LayoutDashboard, 
  Package, 
  Grid3X3, 
  Printer, 
  Languages, 
  Menu, 
  X, 
  PanelLeftClose, 
  PanelLeftOpen, 
  AlertTriangle, 
  CheckCircle2,
  ScanLine,
  ShieldCheck,
  LogOut,
  LogIn,
  TrendingUp,
  KeyRound,
  Users,
  BookOpen,
  FileSpreadsheet,
  Settings,
  Wallet,
  ReceiptText
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { AdminSettingsModal, AdminSettingsTab } from './AdminSettingsModal';
import { CashDrawerModal } from './CashDrawerModal';
import { PWAInstallButton } from './PWAInstallButton';
import { openReceiptPreviewModal } from '../utils/thermalPrint';

export type ActiveTab = 'dashboard' | 'analytics' | 'inventory' | 'customers' | 'dues' | 'matrix' | 'scanner' | 'tags';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  lowStockCount: number;
  totalPhysicalUnits?: number;
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean | ((prev: boolean) => boolean)) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  lowStockCount,
  totalPhysicalUnits = 0,
  isCollapsed,
  setIsCollapsed,
}) => {
  const { language, toggleLanguage, t, formatNumber } = useLanguage();
  const { displayAccountLabel, signOut, isOwnerAdmin, isStaff, staffMemberName } = useAuth();
  const { dueMetrics, specialCustomers, googleSheetsStatus, isCashDrawerOpen, setIsCashDrawerOpen } = useInventory();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const [showAdminSettingsModal, setShowAdminSettingsModal] = useState(false);
  const [adminSettingsInitialTab, setAdminSettingsInitialTab] = useState<AdminSettingsTab>('pin');

  const isSheetsPaused = Boolean(
    isOwnerAdmin && googleSheetsStatus.isConnected && !googleSheetsStatus.hasActiveToken && !googleSheetsStatus.isSyncing
  );

  // Close mobile drawer on resize to desktop
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setIsMobileOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Prevent background scroll when mobile drawer is open
  useEffect(() => {
    if (isMobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileOpen]);

  const handleTabClick = (tab: ActiveTab) => {
    setActiveTab(tab);
    setIsMobileOpen(false);
    window.scrollTo({ top: 0, left: 0, behavior: tab === activeTab ? 'smooth' : 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };

  const navItems = [
    {
      group: t.navSectionMain,
      items: [
        {
          id: 'dashboard' as ActiveTab,
          label: t.navDashboard,
          icon: LayoutDashboard,
          badge: null,
        },
        // Analytics is strictly for Owner Admin, hidden from floor staff
        ...(!isStaff ? [{
          id: 'analytics' as ActiveTab,
          label: t.navAnalytics,
          icon: TrendingUp,
          badge: null,
        }] : []),
        {
          id: 'inventory' as ActiveTab,
          label: t.navInventory,
          icon: Package,
          badge: lowStockCount > 0 ? (
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-xs bg-[#FFEDD5] text-[#C2410C] border border-[#FDBA74]">
              {formatNumber(lowStockCount)}
            </span>
          ) : null,
          hasAlertDot: lowStockCount > 0,
        },
        ...(!isStaff ? [{
          id: 'customers' as ActiveTab,
          label: t.navCustomers,
          icon: Users,
          badge: specialCustomers.length > 0 ? (
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-xs bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A]">
              {formatNumber(specialCustomers.length)}
            </span>
          ) : null,
          hasAlertDot: false,
        }] : []),
        {
          id: 'dues' as ActiveTab,
          label: t.navDues,
          icon: BookOpen,
          badge: dueMetrics.activeAccountsCount > 0 ? (
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-xs bg-[#FFF7ED] text-[#C2410C] border border-[#FDBA74]">
              {formatNumber(dueMetrics.activeAccountsCount)}
            </span>
          ) : null,
          hasAlertDot: dueMetrics.activeAccountsCount > 0,
        },
        {
          id: 'matrix' as ActiveTab,
          label: t.navMatrix,
          icon: Grid3X3,
          badge: null,
        },
      ],
    },
    {
      group: t.navSectionOps,
      items: [
        {
          id: 'scanner' as ActiveTab,
          label: t.navScanner,
          icon: ScanLine,
          badge: null,
        },
        {
          id: 'tags' as ActiveTab,
          label: t.navTags,
          icon: Printer,
          badge: null,
        },
      ],
    },
  ];

  const memoPreviewLabel = language === 'bn' ? 'মেমো প্রিভিউ' : 'Memo Preview';

  const quickPopupActions = [
    {
      id: 'cash-drawer',
      label: t.cashDrawerBtn,
      icon: Wallet,
      isOpen: isCashDrawerOpen,
      onClick: () => {
        setIsCashDrawerOpen(true);
        setIsMobileOpen(false);
      },
    },
    {
      id: 'memo-preview',
      label: memoPreviewLabel,
      icon: ReceiptText,
      isOpen: false,
      onClick: () => {
        openReceiptPreviewModal();
        setIsMobileOpen(false);
      },
    },
  ];

  const renderNavContent = (isMobileView: boolean) => {
    const collapsed = !isMobileView && isCollapsed;

    return (
      <div className="flex flex-col h-full justify-between select-none">
        {/* Top Segment: Brand + Toggle + Primary Action + Nav Groups */}
        <div className="flex flex-col min-h-0 flex-1">
          {/* Brand Header */}
          <div className={`flex items-center ${collapsed ? 'justify-center p-3' : 'justify-between p-4'} border-b border-[#E8E2D9] h-16 transition-all`}>
            {/* Logo + Brand title */}
            <button
              onClick={() => handleTabClick('dashboard')}
              className="flex items-center gap-2.5 text-left group focus:outline-none min-w-0"
              title={t.brandName}
            >
              <div className={`${collapsed ? 'w-11 h-8' : 'w-14 h-9'} rounded-xs bg-white border border-[#E8E2D9] flex items-center justify-center shrink-0 shadow-2xs overflow-hidden group-hover:border-[#C5B8A5] transition-colors`}>
                <img
                  src="/assets/aistudio/image_fa12c5a7.png"
                  alt={t.brandName}
                  className="w-full h-full object-cover object-center"
                />
              </div>
              {!collapsed && (
                <div className="flex flex-col min-w-0 truncate">
                  <span className="font-serif-luxury text-sm font-bold tracking-wide text-[#1F1914] truncate group-hover:text-[#644A32] transition-colors leading-tight">
                    {t.brandName}
                  </span>
                  <span className="text-[9.5px] uppercase tracking-widest text-[#8C7A6B] font-medium truncate">
                    {t.sidebarTagline}
                  </span>
                </div>
              )}
            </button>

            {/* Collapse / Close Button */}
            {isMobileView ? (
              <button
                type="button"
                onClick={() => setIsMobileOpen(false)}
                className="p-1.5 rounded-xs text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#FAF8F5] transition-colors"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            ) : (
              !collapsed && (
                <button
                  type="button"
                  onClick={() => setIsCollapsed(true)}
                  className="p-1.5 rounded-xs text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#FAF8F5] transition-colors"
                  title={t.collapseSidebar}
                  aria-label={t.collapseSidebar}
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              )
            )}
          </div>

          {/* Navigation Links List */}
          <nav className="p-2 space-y-4 overflow-y-auto flex-1">
            {navItems.map((group, groupIdx) => (
              <div key={groupIdx} className="space-y-1">
                {!collapsed && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-bold tracking-widest text-[#8C7A6B] uppercase font-mono">
                    {group.group}
                  </div>
                )}
                {collapsed && groupIdx > 0 && (
                  <div className="my-2 border-t border-[#F0EBE1]" />
                )}
                {group.items.map(item => {
                  const isActive = activeTab === item.id;
                  const Icon = item.icon;

                  if (collapsed) {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleTabClick(item.id)}
                        className={`w-10 h-10 mx-auto rounded-xs flex items-center justify-center relative transition-all ${
                          isActive
                            ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                            : 'text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#FAF8F5]'
                        }`}
                        title={item.label}
                        aria-label={item.label}
                      >
                        <Icon className="w-4 h-4" />
                        {item.hasAlertDot && !isActive && (
                          <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#C2410C] ring-2 ring-[#FFFFFF]" />
                        )}
                      </button>
                    );
                  }

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleTabClick(item.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-xs font-medium transition-all text-left ${
                        isActive
                          ? 'bg-[#FAF8F5] text-[#1F1914] font-semibold border-l-[3px] border-[#2C241E] shadow-2xs'
                          : 'text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#FAF8F5]/80'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#2C241E]' : 'text-[#8C7A6B]'}`} />
                        <span className="truncate">{item.label}</span>
                      </div>
                      {item.badge}
                    </button>
                  );
                })}
                {groupIdx === navItems.length - 1 && quickPopupActions.map(action => {
                  const ActionIcon = action.icon;
                  if (collapsed) {
                    return (
                      <button
                        key={action.id}
                        type="button"
                        onClick={action.onClick}
                        data-testid={`sidebar-action-${action.id}`}
                        className={`w-10 h-10 mx-auto rounded-xs flex items-center justify-center relative transition-all cursor-pointer ${
                          action.isOpen
                            ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                            : 'text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#FAF8F5]'
                        }`}
                        title={action.label}
                        aria-label={action.label}
                      >
                        <ActionIcon className="w-4 h-4" />
                      </button>
                    );
                  }

                  return (
                    <button
                      key={action.id}
                      type="button"
                      onClick={action.onClick}
                      data-testid={`sidebar-action-${action.id}`}
                      className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-xs font-medium transition-all text-left cursor-pointer ${
                        action.isOpen
                          ? 'bg-[#FAF8F5] text-[#1F1914] font-semibold shadow-2xs'
                          : 'text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#FAF8F5]/80'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ActionIcon className={`w-4 h-4 shrink-0 ${action.isOpen ? 'text-[#2C241E]' : 'text-[#8C7A6B]'}`} />
                        <span className="truncate">{action.label}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Segment: Google Sheets Quick Resume + Language Switcher + Owner Auth + Expand Trigger */}
        <div className="border-t border-[#E8E2D9] p-2.5 sm:p-3 space-y-2 bg-[#FAF8F5]/70">
          {/* Google Sheets Live Database Sync (Owner only when connected) */}
          {isOwnerAdmin && googleSheetsStatus.isConnected && (
            !collapsed ? (
              <div className="px-1 py-0.5">
                {isSheetsPaused ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAdminSettingsInitialTab('sheets');
                      setShowAdminSettingsModal(true);
                      setIsMobileOpen(false);
                    }}
                    className="w-full flex items-center justify-between text-[10px] px-1.5 py-1 rounded-2xs bg-[#FFFBEB] border border-[#FDE68A] hover:bg-[#FEF3C7] text-[#B45309] transition-colors cursor-pointer"
                    title={language === 'bn' ? 'লাইভ গুগল শিটস সিঙ্ক পুনরায় চালু করুন' : 'Resume live Google Sheets sync'}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                      <span className="font-semibold truncate">
                        {language === 'bn' ? 'শিটস পজড — চালু করুন' : 'Sheets Paused — Resume'}
                      </span>
                    </div>
                    <span className="w-1.5 h-1.5 rounded-full bg-[#D97706] shrink-0" />
                  </button>
                ) : (
                  <div className="flex items-center justify-between text-[10px] text-[#8C7A6B]">
                    <div className="flex items-center gap-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
                      <span className="font-semibold text-[#15803D]">
                        {googleSheetsStatus.isSyncing 
                          ? (language === 'bn' ? 'শিটস সিঙ্ক হচ্ছে...' : 'Syncing Sheets...') 
                          : (language === 'bn' ? 'গুগল শিটস সিঙ্কড' : 'Sheets Synced')}
                      </span>
                    </div>
                    <span className={`w-1.5 h-1.5 rounded-full ${googleSheetsStatus.isSyncing ? 'bg-[#D97706]' : 'bg-[#16A34A]'}`} />
                  </div>
                )}
              </div>
            ) : (
              <div
                className="flex flex-col items-center gap-1.5"
                title={
                  isSheetsPaused
                    ? (language === 'bn' ? 'গুগল শিটস পজড — চালু করুন' : 'Google Sheets Paused')
                    : (language === 'bn' ? 'গুগল শিটস সিঙ্কড' : 'Sheets Synced')
                }
              >
                <span className={`w-2 h-2 rounded-full ${googleSheetsStatus.isSyncing || isSheetsPaused ? 'bg-[#D97706]' : 'bg-[#15803D]'}`} />
              </div>
            )
          )}

          {/* PWA Install Action (auto-hides when installed or unavailable) */}
          <PWAInstallButton compact={collapsed} />

          {/* Swift Language Switcher */}
          {collapsed ? (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={toggleLanguage}
                className="w-10 h-10 rounded-xs flex flex-col items-center justify-center border border-[#DDD3C4] bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#1F1914] transition-all shadow-xs"
                title={t.toggleLanguageTooltip}
                aria-label={t.toggleLanguageTooltip}
              >
                <Languages className="w-3.5 h-3.5 text-[#644A32] mb-0.5" />
                <span className="text-[9px] font-bold font-mono leading-none">
                  {language === 'en' ? 'বাং' : 'EN'}
                </span>
              </button>
            </div>
          ) : (
            <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-xs p-1.5 flex items-center justify-between gap-2 shadow-2xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <Languages className="w-3.5 h-3.5 text-[#644A32] shrink-0" />
                <span className="text-[11px] font-medium text-[#6B5E52] truncate">
                  {language === 'en' ? 'English' : 'বাংলা'}
                </span>
              </div>
              <button
                type="button"
                onClick={toggleLanguage}
                className="px-2 py-0.5 text-[10.5px] font-semibold rounded-xs border border-[#DDD3C4] bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] transition-colors shrink-0"
                title={t.toggleLanguageTooltip}
              >
                {language === 'en' ? 'বাং এ যান' : 'Switch EN'}
              </button>
            </div>
          )}

          {/* Dual-Tier Role & Account Widget */}
          {collapsed ? (
            <div className="flex flex-col items-center gap-2" title={isOwnerAdmin ? `${t.roleAdmin}: ${displayAccountLabel}` : `${t.roleStaff}: ${staffMemberName}`}>
              <button
                type="button"
                onClick={() => {
                  if (isOwnerAdmin) {
                    setAdminSettingsInitialTab('pin');
                    setShowAdminSettingsModal(true);
                  } else {
                    setShowSignOutModal(true);
                  }
                }}
                className={`w-10 h-10 rounded-xs flex items-center justify-center transition-all cursor-pointer ${
                  isOwnerAdmin 
                    ? 'text-[#B45309] border border-[#FDE68A] bg-[#FEF3C7] hover:bg-[#FDE68A]' 
                    : 'text-[#15803D] border border-[#DCFCE7] bg-[#F0FDF4] hover:bg-[#DCFCE7]'
                }`}
                title={isOwnerAdmin ? t.adminSettingsBtn : t.roleStaff}
              >
                {isOwnerAdmin ? <Settings className="w-4 h-4" /> : <Users className="w-4 h-4" />}
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {isOwnerAdmin ? (
                /* Turn the admin div into an interactive popup settings tab */
                <div 
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setAdminSettingsInitialTab('pin');
                    setShowAdminSettingsModal(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setAdminSettingsInitialTab('pin');
                      setShowAdminSettingsModal(true);
                    }
                  }}
                  className="border border-[#E8E2D9] hover:border-[#2C241E] bg-[#FFFFFF] hover:bg-[#FAF8F5] rounded-xs p-2.5 shadow-2xs transition-all cursor-pointer group select-none"
                  title="Open Admin Settings (Staff PIN, Google Sheets, Account)"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-sm bg-[#2C241E] text-[#D4AF37] flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition-transform">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 truncate">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold text-[#1F1914] leading-tight truncate">
                            {t.adminSettingsBtn}
                          </span>
                          <span className="text-[9px] font-mono px-1 py-0.2 bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A] rounded-2xs font-semibold">
                            {language === 'bn' ? 'মালিক' : 'Owner'}
                          </span>
                        </div>
                        <span className="text-[9.5px] text-[#8C7A6B] font-mono truncate block mt-0.5" title={displayAccountLabel}>
                          {displayAccountLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <div className="p-1 rounded-xs text-[#8C7A6B] group-hover:text-[#2C241E] group-hover:bg-[#EFE9DF] transition-colors" title="Settings">
                        <Settings className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  </div>

                  {/* Micro Quick Status Indicators */}
                  <div className="mt-2 pt-1.5 border-t border-[#F0EBE1] flex items-center justify-between text-[9.5px] text-[#8C7A6B]">
                    <span className="flex items-center gap-1">
                      <KeyRound className="w-3 h-3 text-[#B45309]" />
                      <span>PIN: ••••</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <FileSpreadsheet
                        className={`w-3 h-3 ${
                          !googleSheetsStatus.isConnected
                            ? 'text-[#8C7A6B]'
                            : isSheetsPaused
                            ? 'text-[#D97706]'
                            : 'text-[#15803D]'
                        }`}
                      />
                      <span className={isSheetsPaused ? 'text-[#B45309] font-semibold' : ''}>
                        {!googleSheetsStatus.isConnected
                          ? 'Sheets Off'
                          : isSheetsPaused
                          ? (language === 'bn' ? 'শিটস পজড' : 'Sheets Paused')
                          : 'Sheets Live'}
                      </span>
                      {googleSheetsStatus.isConnected && (
                        <span className={`w-1.5 h-1.5 rounded-full ${isSheetsPaused ? 'bg-[#D97706]' : 'bg-[#15803D]'}`} />
                      )}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="border border-[#BBF7D0] bg-[#F0FDF4] rounded-xs p-2 shadow-2xs">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div className="w-6 h-6 rounded-full bg-[#15803D] text-[#FAF8F5] flex items-center justify-center shrink-0">
                        <Users className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 truncate">
                        <span className="text-[10px] font-bold block leading-tight text-[#166534]">
                          {t.roleStaff}
                        </span>
                        <span className="text-[9px] text-[#8C7A6B] font-mono truncate block" title={staffMemberName}>
                          {staffMemberName}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSignOutModal(true)}
                      title="Lock Counter"
                      className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors shrink-0 flex items-center gap-1 text-[10px] font-semibold cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}


          {/* Expand Button for Collapsed Mode on Desktop */}
          {collapsed && (
            <div className="flex justify-center pt-1 border-t border-[#F0EBE1]">
              <button
                type="button"
                onClick={() => setIsCollapsed(false)}
                className="w-10 h-8 rounded-xs flex items-center justify-center text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#FFFFFF] border border-transparent hover:border-[#DDD3C4] transition-colors"
                title={t.expandSidebar}
                aria-label={t.expandSidebar}
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* 1. Mobile Top Navigation Bar (< 1024px) — Compact 56px, >=44px touch targets, zero owner info leak */}
      <header className="lg:hidden sticky top-0 z-30 h-14 bg-[#FAF8F5]/95 backdrop-blur-md border-b border-[#E8E2D9] px-3 flex items-center justify-between gap-2 no-print">
        {/* Left: Hamburger menu toggle + Brand Logo */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setIsMobileOpen(true)}
            className="w-11 h-11 -ml-1 rounded-xs text-[#2C241E] hover:bg-[#EFE9DF] active:bg-[#E5DDCF] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => handleTabClick('dashboard')}
            className="flex items-center gap-2 text-left focus:outline-none min-w-0 cursor-pointer"
          >
            <div className="w-10 h-7 rounded-xs bg-white border border-[#E8E2D9] flex items-center justify-center shadow-2xs overflow-hidden shrink-0">
              <img
                src="/assets/aistudio/image_fa12c5a7.png"
                alt={t.brandName}
                className="w-full h-full object-cover object-center"
              />
            </div>
            <div className="min-w-0">
              <span className="font-serif-luxury text-sm font-bold tracking-tight text-[#1F1914] truncate block leading-tight">
                {t.brandName}
              </span>
              <span className={`text-[10px] font-semibold block leading-none mt-0.5 ${isOwnerAdmin ? 'text-[#92400E]' : 'text-[#15803D]'}`}>
                {isOwnerAdmin ? t.roleAdmin : t.roleStaff}
              </span>
            </div>
          </button>
        </div>

        {/* Right: PWA Install + Language Switcher + Quick Cash Drawer / Lock */}
        <div className="flex items-center gap-1.5 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={toggleLanguage}
            className="h-11 px-2.5 flex items-center gap-1 text-xs font-semibold rounded-xs border border-[#DDD3C4] bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#1F1914] shadow-2xs transition-colors cursor-pointer"
            title={t.toggleLanguageTooltip}
            aria-label={t.toggleLanguageTooltip}
          >
            <Languages className="w-3.5 h-3.5 text-[#644A32]" />
            <span className="text-[11px] font-mono">
              {language === 'en' ? 'বাং' : 'EN'}
            </span>
          </button>

          {isOwnerAdmin ? (
            <button
              type="button"
              onClick={() => {
                setAdminSettingsInitialTab(isSheetsPaused ? 'sheets' : 'pin');
                setShowAdminSettingsModal(true);
              }}
              className="relative w-11 h-11 rounded-xs border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A] flex items-center justify-center shadow-2xs transition-colors cursor-pointer"
              title={isSheetsPaused ? (language === 'bn' ? 'শিটস পজড — সেটিংস খুলুন' : 'Sheets Paused — Open Settings') : t.adminSettingsBtn}
              aria-label={t.adminSettingsBtn}
            >
              <Settings className="w-4 h-4" />
              {isSheetsPaused && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#D97706] ring-2 ring-[#FEF3C7]"
                  aria-hidden="true"
                />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowSignOutModal(true)}
              className="w-11 h-11 rounded-xs border border-[#DDD3C4] bg-[#FFFFFF] text-[#5A4D41] hover:text-[#DC2626] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] flex items-center justify-center shadow-2xs transition-colors cursor-pointer"
              title={language === 'bn' ? 'কাউন্টার লক করুন' : 'Lock Counter'}
              aria-label={language === 'bn' ? 'কাউন্টার লক করুন' : 'Lock Counter'}
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* 2. Mobile Drawer Backdrop Overlay */}
      {isMobileOpen && (
        <div 
          onClick={() => setIsMobileOpen(false)}
          className="lg:hidden fixed inset-0 bg-black/40 backdrop-blur-xs z-40 transition-opacity animate-fadeIn no-print"
          aria-hidden="true"
        />
      )}

      {/* 3. Mobile Slide-Over Drawer (< 1024px) */}
      <aside 
        className={`lg:hidden fixed inset-y-0 left-0 z-50 w-72 bg-[#FFFFFF] shadow-2xl transition-transform duration-300 ease-in-out transform no-print ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Mobile Navigation"
      >
        {renderNavContent(true)}
      </aside>

      {/* 4. Desktop Left-Sided Collapsible Sidebar (>= 1024px) */}
      <aside 
        className={`hidden lg:flex fixed top-0 bottom-0 left-0 z-30 bg-[#FFFFFF] border-r border-[#E8E2D9] flex-col justify-between transition-all duration-300 ease-in-out no-print ${
          isCollapsed ? 'w-[72px]' : 'w-64'
        }`}
        aria-label="Desktop Navigation"
      >
        {renderNavContent(false)}
      </aside>

      {/* 5. Mobile Bottom Navigation Bar (< 1024px) — Clean flat 5-slot thumb bar (<= 64px height) */}
      <nav 
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#FFFFFF]/98 backdrop-blur-md border-t border-[#E8E2D9] px-1.5 pt-1 flex items-center justify-around shadow-[0_-4px_16px_rgba(31,25,20,0.06)] no-print select-none"
        style={{ paddingBottom: 'max(0.35rem, env(safe-area-inset-bottom, 0px))' }}
        aria-label="Mobile Bottom Navigation"
      >
        {/* 1. Dashboard */}
        <button
          type="button"
          onClick={() => handleTabClick('dashboard')}
          className={`flex flex-col items-center justify-center flex-1 min-h-[48px] py-1 rounded-xs transition-colors cursor-pointer ${
            activeTab === 'dashboard'
              ? 'text-[#1F1914] font-bold'
              : 'text-[#8C7A6B] hover:text-[#2C241E]'
          }`}
        >
          <LayoutDashboard className={`w-5 h-5 ${activeTab === 'dashboard' ? 'text-[#2C241E] stroke-[2.2]' : ''}`} />
          <span className="text-[10.5px] mt-1 tracking-tight whitespace-nowrap">
            {language === 'bn' ? 'হোম' : 'Home'}
          </span>
        </button>

        {/* 2. Stock Catalog */}
        <button
          type="button"
          onClick={() => handleTabClick('inventory')}
          className={`flex flex-col items-center justify-center flex-1 min-h-[48px] py-1 rounded-xs transition-colors relative cursor-pointer ${
            activeTab === 'inventory'
              ? 'text-[#1F1914] font-bold'
              : 'text-[#8C7A6B] hover:text-[#2C241E]'
          }`}
        >
          <div className="relative">
            <Package className={`w-5 h-5 ${activeTab === 'inventory' ? 'text-[#2C241E] stroke-[2.2]' : ''}`} />
            {lowStockCount > 0 && (
              <span className="absolute -top-1 -right-2.5 min-w-[15px] h-[15px] px-1 bg-[#C2410C] text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                {formatNumber(lowStockCount)}
              </span>
            )}
          </div>
          <span className="text-[10.5px] mt-1 tracking-tight whitespace-nowrap">
            {language === 'bn' ? 'স্টক' : 'Stock'}
          </span>
        </button>

        {/* 3. Center Primary Action: Scan */}
        <button
          type="button"
          onClick={() => handleTabClick('scanner')}
          className={`flex flex-col items-center justify-center flex-1 min-h-[48px] py-1 rounded-xs transition-colors active:scale-95 cursor-pointer`}
          title={t.navScanAction}
        >
          <div className={`w-11 h-7 rounded-sm flex items-center justify-center transition-colors ${
            activeTab === 'scanner'
              ? 'bg-[#1F1914] text-[#FAF8F5] ring-1 ring-[#D4AF37]'
              : 'bg-[#2C241E] text-[#FAF8F5]'
          }`}>
            <ScanLine className="w-4 h-4 text-[#FAF8F5]" />
          </div>
          <span className={`text-[10.5px] mt-1 tracking-tight whitespace-nowrap ${
            activeTab === 'scanner' ? 'text-[#1F1914] font-bold' : 'text-[#5A4D41] font-medium'
          }`}>
            {language === 'bn' ? 'স্ক্যান' : 'Scan'}
          </span>
        </button>

        {/* 4. Analytics (Owner) OR Due Ledger (Floor Staff — highest counter frequency) */}
        {!isStaff ? (
          <button
            type="button"
            onClick={() => handleTabClick('analytics')}
            className={`flex flex-col items-center justify-center flex-1 min-h-[48px] py-1 rounded-xs transition-colors cursor-pointer ${
              activeTab === 'analytics'
                ? 'text-[#1F1914] font-bold'
                : 'text-[#8C7A6B] hover:text-[#2C241E]'
            }`}
          >
            <TrendingUp className={`w-5 h-5 ${activeTab === 'analytics' ? 'text-[#2C241E] stroke-[2.2]' : ''}`} />
            <span className="text-[10.5px] mt-1 tracking-tight whitespace-nowrap">
              {language === 'bn' ? 'রিপোর্ট' : 'Stats'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handleTabClick('dues')}
            className={`flex flex-col items-center justify-center flex-1 min-h-[48px] py-1 rounded-xs transition-colors cursor-pointer ${
              activeTab === 'dues'
                ? 'text-[#1F1914] font-bold'
                : 'text-[#8C7A6B] hover:text-[#2C241E]'
            }`}
          >
            <div className="relative">
              <BookOpen className={`w-5 h-5 ${activeTab === 'dues' ? 'text-[#2C241E] stroke-[2.2]' : ''}`} />
              {dueMetrics.activeAccountsCount > 0 && (
                <span className="absolute -top-1 -right-2.5 min-w-[15px] h-[15px] px-1 bg-[#B45309] text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                  {formatNumber(dueMetrics.activeAccountsCount)}
                </span>
              )}
            </div>
            <span className="text-[10.5px] mt-1 tracking-tight whitespace-nowrap">
              {language === 'bn' ? 'বাকি' : 'Dues'}
            </span>
          </button>
        )}

        {/* 5. Shop Cash Drawer Popup Trigger */}
        <button
          type="button"
          onClick={() => setIsCashDrawerOpen(true)}
          className={`flex flex-col items-center justify-center flex-1 min-h-[48px] py-1 rounded-xs transition-colors cursor-pointer ${
            isCashDrawerOpen
              ? 'text-[#1F1914] font-bold'
              : 'text-[#8C7A6B] hover:text-[#2C241E]'
          }`}
          title={t.cashDrawerBtn}
        >
          <Wallet className={`w-5 h-5 ${isCashDrawerOpen ? 'text-[#2C241E] stroke-[2.2]' : ''}`} />
          <span className="text-[10.5px] mt-1 tracking-tight whitespace-nowrap">
            {language === 'bn' ? 'ড্রয়ার' : 'Drawer'}
          </span>
        </button>
      </nav>

      {/* 6. Sign Out / Lock Counter Confirmation Modal (zero owner email leak to staff) */}
      {showSignOutModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn no-print">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 sm:p-6 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-[#FEF2F2] border border-[#FCA5A5] flex items-center justify-center text-[#DC2626] shrink-0">
                <LogOut className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="font-serif-luxury font-bold text-base text-[#1F1914]">
                  {isOwnerAdmin
                    ? (language === 'bn' ? 'সাইন আউট নিশ্চিত করুন' : 'Confirm Sign Out')
                    : (language === 'bn' ? 'কাউন্টার লক করবেন?' : 'Lock Counter Session?')}
                </h3>
                <p className="text-[11px] text-[#8C7A6B] font-mono mt-0.5 truncate max-w-[220px]">
                  {isOwnerAdmin ? displayAccountLabel : staffMemberName}
                </p>
              </div>
            </div>

            <p className="text-xs text-[#5A4D41] leading-relaxed">
              {isOwnerAdmin
                ? (language === 'bn' 
                    ? 'আপনি কি এই ডিভাইস থেকে সাইন আউট করতে চান? অন্যান্য ডিভাইসের সেশন অক্ষুণ্ণ থাকবে।'
                    : 'Are you sure you want to sign out on this device? Other active sessions will remain logged in.')
                : (language === 'bn'
                    ? 'এই ডিভাইসটি লক করে পিন স্ক্রিনে ফিরে যেতে চান? পুনরায় প্রবেশের জন্য ৪-ডিজিট স্টাফ পিন প্রয়োজন হবে।'
                    : 'Lock this counter device and return to the PIN screen? Your 4-digit Staff PIN will be required to unlock.')}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F0EBE1]">
              <button
                type="button"
                onClick={() => setShowSignOutModal(false)}
                className="px-3.5 py-2.5 min-h-[44px] sm:min-h-0 sm:py-1.5 text-xs font-medium rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] transition-colors cursor-pointer"
              >
                {language === 'bn' ? 'থাকুন' : 'Keep Session'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowSignOutModal(false);
                  setIsMobileOpen(false);
                  await signOut();
                }}
                className="px-4 py-2.5 min-h-[44px] sm:min-h-0 sm:py-1.5 text-xs font-semibold rounded-xs bg-[#DC2626] hover:bg-[#B91C1C] text-[#FAF8F5] transition-colors shadow-xs cursor-pointer"
              >
                {isOwnerAdmin
                  ? (language === 'bn' ? 'সাইন আউট' : 'Sign Out')
                  : (language === 'bn' ? 'লক করুন' : 'Lock Counter')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. Unified Admin Settings Popup Modal (Staff PIN + Sheets + Account) */}
      <AdminSettingsModal
        isOpen={showAdminSettingsModal}
        onClose={() => setShowAdminSettingsModal(false)}
        initialTab={adminSettingsInitialTab}
      />

      {/* 10. Shop Cash Drawer Modal (Expense / Income Recording) */}
      <CashDrawerModal />
    </>
  );
};
