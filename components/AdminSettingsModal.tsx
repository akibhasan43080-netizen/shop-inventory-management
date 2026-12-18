import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { formatDateTime } from '../utils/formatters';
import { isHiddenAdminEmail } from '../utils/securityGuards';
import { sanitizeDigitsOnly } from '../utils/banglaInput';
import {
  KeyRound,
  FileSpreadsheet,
  ShieldCheck,
  X,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  ExternalLink,
  RefreshCw,
  Clock,
  ToggleLeft,
  ToggleRight,
  LogOut,
} from 'lucide-react';

export type AdminSettingsTab = 'pin' | 'sheets' | 'account';

interface AdminSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: AdminSettingsTab;
}

export const AdminSettingsModal: React.FC<AdminSettingsModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'pin',
}) => {
  const { staffPin, updateStaffPin, signOut } = useAuth();
  const {
    googleSheetsStatus,
    connectGoogleSheets,
    disconnectGoogleSheets,
    syncGoogleSheetsNow,
    setAutoSyncGoogleSheets,
  } = useInventory();
  const { t, language } = useLanguage();

  // Staff PIN State
  const [newPin, setNewPin] = useState('');
  const [showCurrentPin, setShowCurrentPin] = useState(false);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  // Google Sheets State
  const [sheetsConnecting, setSheetsConnecting] = useState(false);
  const [sheetsSyncing, setSheetsSyncing] = useState(false);
  const [sheetsFeedback, setSheetsFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Footer Sign Out State
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const sheetsSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPinError(null);
      setPinSuccess(null);
      setSheetsFeedback(null);
      setShowSignOutConfirm(false);
      if (initialTab === 'sheets') {
        window.setTimeout(() => {
          sheetsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 50);
      }
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // PIN Handlers
  const handleUpdatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinSuccess(null);

    const clean = newPin.trim();
    if (!/^\d{4}$/.test(clean)) {
      setPinError(t.pinMustBe4Digits);
      return;
    }

    setPinLoading(true);
    const result = await updateStaffPin(clean);
    setPinLoading(false);

    if (result.success) {
      setPinSuccess(t.pinUpdatedSuccess);
      setNewPin('');
    } else {
      setPinError(result.error || 'Failed to update PIN.');
    }
  };

  // Google Sheets Handlers
  const handleConnectSheets = async () => {
    setSheetsConnecting(true);
    setSheetsFeedback(null);
    try {
      const res = await connectGoogleSheets();
      if (res.success) {
        setSheetsFeedback({
          type: 'success',
          message: language === 'bn'
            ? 'গুগল শিটস কানেক্ট ও লাইভ সিঙ্ক সম্পন্ন হয়েছে! এখন থেকে প্রতিটি পরিবর্তন স্বয়ংক্রিয়ভাবে আপডেট হবে।'
            : 'Google Sheets connected & synced! All future updates will sync live automatically.'
        });
      } else {
        setSheetsFeedback({ type: 'error', message: res.error || t.sheetsSyncFailed });
      }
    } catch (err: any) {
      setSheetsFeedback({ type: 'error', message: err?.message || t.sheetsSyncFailed });
    } finally {
      setSheetsConnecting(false);
    }
  };

  const handleSyncSheets = async () => {
    setSheetsSyncing(true);
    setSheetsFeedback(null);
    try {
      const res = await syncGoogleSheetsNow();
      if (res.success) {
        setSheetsFeedback({ type: 'success', message: t.sheetsSyncSuccess });
      } else {
        setSheetsFeedback({ type: 'error', message: res.error || t.sheetsSyncFailed });
      }
    } catch (err: any) {
      setSheetsFeedback({ type: 'error', message: err?.message || t.sheetsSyncFailed });
    } finally {
      setSheetsSyncing(false);
    }
  };

  const visibleSheetsEmail =
    googleSheetsStatus.userEmail && !isHiddenAdminEmail(googleSheetsStatus.userEmail)
      ? googleSheetsStatus.userEmail
      : null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn select-none"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-[#1F1914] my-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8E2D9] px-4 sm:px-5 py-3 bg-[#FFFFFF] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-sm bg-[#2C241E] text-[#D4AF37] flex items-center justify-center shadow-xs shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase tracking-wider font-bold text-[#8C7A6B]">
                  {t.brandName}
                </span>
                <span className="text-[9px] font-mono px-1.5 py-0.2 bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A] rounded-2xs font-semibold">
                  {t.roleAdmin}
                </span>
              </div>
              <h2 className="font-serif-luxury text-lg font-bold text-[#1F1914] leading-tight">
                {t.adminSettingsModalTitle}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-[#8C7A6B] hover:text-[#1F1914] p-1.5 rounded-xs transition-colors cursor-pointer flex items-center justify-center"
            aria-label={t.dismiss}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Single Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* SECTION 1: STAFF PIN & SECURITY */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#B45309]" />
              <div>
                <h3 className="font-serif-luxury text-sm font-bold text-[#1F1914] leading-tight">
                  {t.staffSettingsTitle}
                </h3>
                <p className="text-[11px] text-[#6B5E52]">
                  {t.staffSettingsSub}
                </p>
              </div>
            </div>

            {pinError && (
              <div className="p-2.5 bg-[#FEF2F2] border border-[#FCA5A5] text-[#991B1B] text-xs rounded-xs flex items-center gap-2 animate-fadeIn">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{pinError}</span>
              </div>
            )}

            {pinSuccess && (
              <div className="p-2.5 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs rounded-xs flex items-center gap-2 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{pinSuccess}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Current Staff PIN Display Card */}
              <div className="bg-[#FFFFFF] border border-[#E8E2D9] p-3.5 rounded-xs flex flex-col justify-between gap-2 shadow-2xs">
                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8C7A6B] block">
                    {t.currentPinLabel}
                  </span>
                  <span className="font-mono font-bold text-2xl text-[#1F1914] tracking-widest mt-0.5 block">
                    {showCurrentPin ? staffPin : '••••'}
                  </span>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCurrentPin(!showCurrentPin)}
                    className="w-full py-1.5 px-2.5 text-[#6B5E52] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer text-xs flex items-center justify-center gap-1.5"
                    title={showCurrentPin ? 'Hide PIN' : 'Reveal PIN'}
                  >
                    {showCurrentPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showCurrentPin ? 'Hide' : 'Show'}</span>
                  </button>
                </div>
              </div>

              {/* Change PIN Form */}
              <form onSubmit={handleUpdatePin} className="bg-[#FFFFFF] border border-[#E8E2D9] p-3.5 rounded-xs shadow-2xs flex flex-col justify-between gap-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#43372E] mb-1.5">
                    {t.newPinLabel}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      value={newPin}
                      onChange={(e) => setNewPin(sanitizeDigitsOnly(e.target.value, 4))}
                      placeholder={language === 'bn' ? '৪ সংখ্যা (যেমন: ৫৬৭৮)' : '4 digits (e.g. 5678)'}
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-xs font-mono tracking-wider text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      required
                    />
                    <button
                      type="submit"
                      disabled={pinLoading || newPin.length !== 4}
                      className="shrink-0 px-3.5 py-2 bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] rounded-xs text-xs font-semibold uppercase tracking-wider transition-all shadow-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {t.updatePinBtn}
                    </button>
                  </div>
                </div>
                <p className="text-[10.5px] text-[#8C7A6B]">
                  Shop floor devices use this PIN on the login screen to unlock counter operations.
                </p>
              </form>
            </div>
          </section>

          <hr className="border-[#E8E2D9]" />

          {/* SECTION 2: GOOGLE SHEETS MASTER SYNC */}
          <section ref={sheetsSectionRef} className="space-y-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[#15803D]" />
              <div className="flex items-center gap-2">
                <h3 className="font-serif-luxury text-sm font-bold text-[#1F1914] leading-tight">
                  {t.adminTabSheets}
                </h3>
                {googleSheetsStatus.isConnected && (
                  <span className="w-2 h-2 rounded-full bg-[#16A34A] animate-pulse" />
                )}
              </div>
            </div>

            {sheetsFeedback && (
              <div className={`p-2.5 rounded-xs border text-xs flex items-center justify-between animate-fadeIn ${
                sheetsFeedback.type === 'success'
                  ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
              }`}>
                <div className="flex items-center gap-2">
                  {sheetsFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span className="font-medium">{sheetsFeedback.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSheetsFeedback(null)}
                  className="text-xs hover:underline ml-2 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-xs p-3.5 shadow-2xs space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#8C7A6B] block">
                    Google Workspace Connection
                  </span>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className={`w-2.5 h-2.5 rounded-full ${googleSheetsStatus.isConnected ? 'bg-[#15803D] animate-pulse' : 'bg-[#9CA3AF]'}`} />
                    <span className="font-semibold text-sm text-[#1F1914]">
                      {googleSheetsStatus.isConnected ? (
                        <span className="text-[#15803D] flex items-center gap-1 font-bold">
                          Connected to Google Sheets
                        </span>
                      ) : (
                        'Not Connected'
                      )}
                    </span>
                  </div>
                  {visibleSheetsEmail && (
                    <p className="text-[11px] text-[#6B5E52] mt-0.5 font-mono">
                      {visibleSheetsEmail}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {googleSheetsStatus.isConnected && !googleSheetsStatus.hasActiveToken && (
                    <button
                      type="button"
                      onClick={handleConnectSheets}
                      disabled={sheetsConnecting}
                      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-[#1F1F1F] bg-white hover:bg-[#F8F9FA] border border-[#747775] rounded-xs shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      </svg>
                      <span>{sheetsConnecting ? 'Connecting...' : (language === 'bn' ? 'Google দিয়ে লাইভ সিঙ্ক চালু করুন' : 'Sign in with Google · Resume')}</span>
                    </button>
                  )}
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
                      onClick={handleConnectSheets}
                      disabled={sheetsConnecting}
                      className="inline-flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-[#1F1F1F] bg-white hover:bg-[#F8F9FA] border border-[#747775] active:scale-98 rounded-xs shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                    >
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      </svg>
                      <span>{sheetsConnecting ? 'Connecting...' : (language === 'bn' ? 'Google দিয়ে শিটস সংযুক্ত করুন' : 'Sign in with Google · Connect Sheets')}</span>
                    </button>
                  )}
                </div>
              </div>

              {googleSheetsStatus.isConnected && (
                <div className="pt-2.5 border-t border-[#F2EFE9] grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <div className="md:col-span-7 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs p-2.5">
                    <div className="min-w-0">
                      <span className="text-[9.5px] uppercase font-bold text-[#8C7A6B] block">
                        Single Master Spreadsheet
                      </span>
                      <span className="text-xs font-bold text-[#1F1914] truncate block">
                        Arshod Cloth Store — Master Store Database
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
                        onClick={googleSheetsStatus.hasActiveToken ? handleSyncSheets : handleConnectSheets}
                        disabled={sheetsSyncing || sheetsConnecting || googleSheetsStatus.isSyncing}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-white bg-[#2C241E] hover:bg-[#43372E] active:scale-98 rounded-xs transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${sheetsSyncing || googleSheetsStatus.isSyncing ? 'animate-spin' : ''}`} />
                        <span>{sheetsSyncing || googleSheetsStatus.isSyncing ? t.syncingSheets : t.syncNow}</span>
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
          </section>
        </div>

        {/* Footer */}
        <div className="border-t border-[#E8E2D9] bg-[#FFFFFF] px-4 sm:px-5 py-2.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            {!showSignOutConfirm ? (
              <button
                type="button"
                onClick={() => setShowSignOutConfirm(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#DC2626] bg-white hover:bg-[#FEF2F2] border border-[#FCA5A5] rounded-xs transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t.authSignOutBtn}</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSignOutConfirm(false)}
                  className="px-2.5 py-1.5 text-xs text-[#6B5E52] bg-white border border-[#DDD3C4] rounded-xs hover:bg-[#FAF8F5] cursor-pointer"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    onClose();
                    await signOut();
                  }}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-xs shadow-xs cursor-pointer"
                >
                  {language === 'bn' ? 'নিশ্চিত সাইন আউট' : 'Confirm Sign Out'}
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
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
