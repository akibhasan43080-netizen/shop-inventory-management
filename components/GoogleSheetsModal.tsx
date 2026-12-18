import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';
import { isHiddenAdminEmail } from '../utils/securityGuards';
import { 
  FileSpreadsheet, 
  X, 
  ExternalLink, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  Layers, 
  Clock, 
  Lock, 
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Database,
  ArrowRight
} from 'lucide-react';
import { formatDateTime } from '../utils/formatters';

interface GoogleSheetsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GoogleSheetsModal: React.FC<GoogleSheetsModalProps> = ({ isOpen, onClose }) => {
  const { 
    googleSheetsStatus, 
    connectGoogleSheets, 
    disconnectGoogleSheets, 
    syncGoogleSheetsNow, 
    setAutoSyncGoogleSheets,
    variants,
    logs,
    dues
  } = useInventory();
  const { t, language } = useLanguage();
  const { branding } = useBranding();

  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  if (!isOpen) return null;

  const handleConnect = async () => {
    setConnecting(true);
    setFeedback(null);
    try {
      const res = await connectGoogleSheets();
      if (res.success) {
        setFeedback({
          type: 'success',
          message: language === 'bn'
            ? 'গুগল শিটস কানেক্ট ও লাইভ সিঙ্ক সম্পন্ন হয়েছে!'
            : 'Google Sheets connected & live synced!'
        });
      } else {
        setFeedback({ type: 'error', message: res.error || t.sheetsSyncFailed });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || t.sheetsSyncFailed });
    } finally {
      setConnecting(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await syncGoogleSheetsNow();
      if (res.success) {
        setFeedback({ type: 'success', message: t.sheetsSyncSuccess });
      } else {
        setFeedback({ type: 'error', message: res.error || t.sheetsSyncFailed });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || t.sheetsSyncFailed });
    } finally {
      setSyncing(false);
    }
  };

  const modalContent = (
    <div 
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-2xl w-full max-h-[95vh] flex flex-col shadow-2xl overflow-hidden text-[#1F1914]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8E2D9] px-4 py-2.5 bg-white shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-sm bg-[#107C41] text-white flex items-center justify-center shadow-xs shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-[#8C7A6B] block">
                Google Workspace Integration
              </span>
              <h2 className="font-serif-luxury text-base sm:text-lg font-bold text-[#1F1914] leading-tight">
                {t.sheetsIntegrationTitle}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-[#8C7A6B] hover:text-[#1F1914] p-1.5 rounded-xs transition-colors cursor-pointer"
            aria-label={t.dismiss}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto md:overflow-visible p-4 space-y-3">
          {/* Feedback Banner */}
          {feedback && (
            <div className={`p-2.5 rounded-xs border text-xs flex items-center justify-between animate-fadeIn ${
              feedback.type === 'success' 
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]' 
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
            }`}>
              <div className="flex items-center gap-2">
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="font-medium">{feedback.message}</span>
              </div>
              <button 
                type="button" 
                onClick={() => setFeedback(null)}
                className="text-xs hover:underline ml-2 cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* Connection Card */}
          <div className="bg-white border border-[#E8E2D9] rounded-xs p-3.5 shadow-2xs space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider text-[#8C7A6B] block">
                  Connection Status
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${googleSheetsStatus.isConnected ? 'bg-[#15803D] animate-pulse' : 'bg-[#9CA3AF]'}`} />
                  <span className="font-semibold text-sm text-[#1F1914]">
                    {googleSheetsStatus.isConnected ? (
                      <span className="text-[#15803D] flex items-center gap-1">
                        Connected to Google Sheets
                      </span>
                    ) : (
                      'Not Connected'
                    )}
                  </span>
                </div>
                {googleSheetsStatus.userEmail && !isHiddenAdminEmail(googleSheetsStatus.userEmail) && (
                  <p className="text-[11px] text-[#6B5E52] mt-0.5 font-mono">
                    {googleSheetsStatus.userEmail}
                  </p>
                )}
              </div>

              <div>
                {googleSheetsStatus.isConnected ? (
                  <button
                    type="button"
                    onClick={disconnectGoogleSheets}
                    className="px-3 py-1.5 text-xs font-semibold text-[#8C7A6B] hover:text-[#DC2626] border border-[#DDD3C4] hover:border-[#FCA5A5] rounded-xs transition-colors cursor-pointer"
                  >
                    {t.disconnectGoogleSheets}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleConnect}
                    disabled={connecting}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-[#107C41] hover:bg-[#0E6837] active:scale-98 rounded-xs shadow-xs transition-all cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{connecting ? 'Connecting...' : t.connectGoogleSheets}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Master Spreadsheet Details when Connected */}
            {googleSheetsStatus.isConnected && (
              <div className="pt-2.5 border-t border-[#F2EFE9] grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="md:col-span-7 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs p-2.5">
                  <div className="min-w-0">
                    <span className="text-[9.5px] uppercase font-bold text-[#8C7A6B] block">
                      Single Master Spreadsheet
                    </span>
                    <span className="text-xs font-bold text-[#1F1914] truncate block">
                      {branding.storeName} — Master Store Database
                    </span>
                    <div className="text-[10px] text-[#6B5E52] flex items-center gap-1.5 mt-0.5 font-mono">
                      <Clock className="w-3 h-3 text-[#8C7A6B]" />
                      <span>
                        {t.lastSynced} {googleSheetsStatus.lastSyncedAt ? formatDateTime(googleSheetsStatus.lastSyncedAt) : t.neverSynced}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {googleSheetsStatus.spreadsheetUrl && (
                      <a
                        href={googleSheetsStatus.spreadsheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-[#107C41] bg-white border border-[#107C41]/30 hover:border-[#107C41] rounded-xs transition-colors shadow-2xs"
                      >
                        <span>{t.openGoogleSheet}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={googleSheetsStatus.hasActiveToken ? handleSync : handleConnect}
                      disabled={syncing || connecting || googleSheetsStatus.isSyncing}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-white bg-[#2C241E] hover:bg-[#43372E] active:scale-98 rounded-xs transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncing || googleSheetsStatus.isSyncing ? 'animate-spin' : ''}`} />
                      <span>{syncing || googleSheetsStatus.isSyncing ? t.syncingSheets : t.syncNow}</span>
                    </button>
                  </div>
                </div>

                {/* Auto-Sync Toggle */}
                <div className="md:col-span-5 flex items-center justify-between p-2.5 rounded-xs border border-[#E8E2D9] bg-white">
                  <div className="pr-2">
                    <span className="text-xs font-bold text-[#1F1914] block">
                      {t.autoSyncLabel}
                    </span>
                    <p className="text-[10.5px] text-[#6B5E52] leading-snug">
                      {t.autoSyncSub}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoSyncGoogleSheets(!googleSheetsStatus.autoSyncEnabled)}
                    className="p-0.5 text-[#2C241E] hover:text-[#15803D] transition-colors cursor-pointer shrink-0"
                    title={googleSheetsStatus.autoSyncEnabled ? 'Disable auto-sync' : 'Enable auto-sync'}
                  >
                    {googleSheetsStatus.autoSyncEnabled ? (
                      <ToggleRight className="w-7 h-7 text-[#15803D]" />
                    ) : (
                      <ToggleLeft className="w-7 h-7 text-[#9CA3AF]" />
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 4 Multi-Tab Architecture Explanation Card */}
          <div className="bg-white border border-[#E8E2D9] rounded-xs p-3.5 shadow-2xs space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-serif-luxury text-sm font-bold text-[#1F1914]">
                1 Master File · 4 Dedicated Multi-Tabs
              </h3>
              <span className="text-[10.5px] text-[#6B5E52]">
                {t.multiTabNotice}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="p-2 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] space-y-0.5">
                <div className="font-bold text-[#1F1914] text-[11.5px]">📊 Overview & Summary</div>
                <p className="text-[10.5px] text-[#6B5E52] leading-tight">
                  Executive valuation (Retail vs Wholesale), projected gross margin, net revenue, discounts, daily run rate, and low-stock count.
                </p>
              </div>

              <div className="p-2 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] space-y-0.5">
                <div className="font-bold text-[#1F1914] text-[11.5px]">📦 Inventory Catalog</div>
                <p className="text-[10.5px] text-[#6B5E52] leading-tight">
                  Complete SKU matrix ({variants.length} variations), demographic tags, stock quantities, retail price, wholesale cost, and stock status.
                </p>
              </div>

              <div className="p-2 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] space-y-0.5">
                <div className="font-bold text-[#1F1914] text-[11.5px]">📜 Audit Trail & Logs</div>
                <p className="text-[10.5px] text-[#6B5E52] leading-tight">
                  Chronological records ({logs.length} transactions) of sales, restock intakes, inventory adjustments, unit deltas, discounts, and staff notes.
                </p>
              </div>

              <div className="p-2 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] space-y-0.5">
                <div className="font-bold text-[#1F1914] text-[11.5px]">📒 Due Tracker (বাকি খাতা)</div>
                <p className="text-[10.5px] text-[#6B5E52] leading-tight">
                  Customer credit ledger ({dues.length} accounts) with customer names, phones, item styles, bills, partial payments, and outstanding dues.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-[#E8E2D9] bg-white px-4 py-2.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] text-[#8C7A6B]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
            <span>Official Google Sheets API · Private to your account</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-[#2C241E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
          >
            {t.dismiss}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
