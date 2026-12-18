import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Wallet,
  X,
  ArrowDownLeft,
  ArrowUpRight,
  Delete,
  CheckCircle2,
  FileText,
  RotateCcw,
  Tag,
  Plus,
  Check,
  AlertCircle,
  Download,
} from 'lucide-react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { DrawerTransactionType } from '../types/inventory';
import { SYSTEM_DRAWER_CATEGORIES } from '../data/initialData';
import { formatDrawerCategoryLabel } from '../utils/auditNotes';
import { banglaToEnglishDigits, sanitizeDigitsOnly } from '../utils/banglaInput';
import { validateCashDrawerEntry } from '../utils/securityGuards';
import { isDueCollectionCategory } from '../utils/ledger';
import { exportStaffDrawerExpensesReport } from '../utils/staffDrawerReport';

export const CashDrawerModal: React.FC = () => {
  const {
    isCashDrawerOpen,
    setIsCashDrawerOpen,
    addDrawerTransaction,
    drawerTransactions,
    cashDrawerBalance,
    drawerCategories,
    addDrawerCategory,
    logs,
    variants,
    products,
    dues,
  } = useInventory();
  const { t, language, formatNumber } = useLanguage();
  const { role, isOwnerAdmin, isStaff } = useAuth();

  const [txType, setTxType] = useState<DrawerTransactionType>('EXPENSE');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [isCreatingCategory, setIsCreatingCategory] = useState<boolean>(false);
  const [newCategoryInput, setNewCategoryInput] = useState<string>('');
  const [amountStr, setAmountStr] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [reportDownloaded, setReportDownloaded] = useState<boolean>(false);

  const amountInputRef = useRef<HTMLInputElement>(null);
  const notesInputRef = useRef<HTMLInputElement>(null);

  const formatBdtDigits = (val: number) => formatNumber(Math.round(val).toLocaleString('en-US'));

  useEffect(() => {
    if (!isCashDrawerOpen) {
      setValidationError(null);
      setSuccessMessage(null);
      setReportDownloaded(false);
    }
  }, [isCashDrawerOpen]);

  // Global keyboard support for number pad when any text input is NOT focused
  useEffect(() => {
    if (!isCashDrawerOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (
        activeEl === notesInputRef.current ||
        activeEl === amountInputRef.current ||
        (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA'))
      ) {
        if (e.key === 'Escape') {
          setIsCashDrawerOpen(false);
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        setIsCashDrawerOpen(false);
        return;
      }

      const normalizedKey = banglaToEnglishDigits(e.key);
      if (normalizedKey >= '0' && normalizedKey <= '9') {
        e.preventDefault();
        appendDigit(normalizedKey);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Enter') {
        const numericVal = parseInt(amountStr || '0', 10);
        if (numericVal > 0) {
          e.preventDefault();
          handleSubmit();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCashDrawerOpen, amountStr, txType, notes, selectedCategory, role, isOwnerAdmin]);

  // Always include core system categories alongside custom account heads (deduplicated case-insensitively, excluding Due Collection)
  const selectableCategories = useMemo(() => {
    const seen = new Set<string>();
    const merged: string[] = [];
    const addUnique = (cat: string) => {
      const trimmed = cat.trim();
      if (!trimmed || isDueCollectionCategory(trimmed)) return;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(trimmed);
    };

    SYSTEM_DRAWER_CATEGORIES.forEach(addUnique);
    drawerCategories.forEach(addUnique);
    return merged;
  }, [drawerCategories]);

  if (!isCashDrawerOpen) return null;

  const appendDigit = (digits: string) => {
    setValidationError(null);
    setAmountStr(prev => {
      const next = (prev + digits).replace(/^0+/, '');
      if (next.length > 8) return prev;
      return next;
    });
  };

  const handleBackspace = () => {
    setValidationError(null);
    setAmountStr(prev => prev.slice(0, -1));
  };

  const handleClear = () => {
    setValidationError(null);
    setAmountStr('');
  };

  const handleAmountInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setValidationError(null);
    const cleaned = sanitizeDigitsOnly(e.target.value).replace(/^0+/, '');
    if (cleaned.length <= 8) {
      setAmountStr(cleaned);
    }
  };

  const numericAmount = parseInt(amountStr || '0', 10) || 0;

  const drawerValidation = validateCashDrawerEntry({
    type: txType,
    amountBDT: numericAmount,
    notes,
    category: selectedCategory,
    isOwnerAdmin,
  });

  const getValidationMessage = (errorCode?: string): string | null => {
    switch (errorCode) {
      case 'CATEGORY_REQUIRED':
        return language === 'bn'
          ? 'স্টাফ এন্ট্রির জন্য একটি হিসাবের খাত নির্বাচন করুন।'
          : 'Please select a Category / Account Head.';
      case 'DUE_COLLECTION_NOT_ALLOWED':
        return language === 'bn'
          ? 'ক্যাশ ড্রয়ারে বাকি আদায় করা যাবে না — শুধুমাত্র বাকি খাতা বা কাস্টমার খাতা থেকে বকেয়া আদায় করুন (সরাসরি অবশিষ্ট আয়ে যুক্ত হবে)।'
          : 'Due collection is disabled in Cash Drawer. Collect dues from Due Tracker or Customer Ledger (added directly to Remaining Income).';
      default:
        return null;
    }
  };

  const handleAddNewCategory = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isOwnerAdmin) return;
    const trimmed = newCategoryInput.trim();
    if (!trimmed) return;
    if (isDueCollectionCategory(trimmed)) {
      setValidationError(getValidationMessage('DUE_COLLECTION_NOT_ALLOWED'));
      return;
    }
    const matchedSystem = SYSTEM_DRAWER_CATEGORIES.find(
      cat =>
        cat.toLowerCase() === trimmed.toLowerCase() ||
        formatDrawerCategoryLabel(cat, 'bn') === trimmed
    );
    if (matchedSystem) {
      setSelectedCategory(matchedSystem);
    } else {
      addDrawerCategory(trimmed);
      setSelectedCategory(trimmed);
    }
    setNewCategoryInput('');
    setIsCreatingCategory(false);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (numericAmount <= 0) return;

    if (!drawerValidation.valid) {
      setValidationError(getValidationMessage(drawerValidation.errorCode));
      return;
    }

    const recordedByLabel = isOwnerAdmin ? 'Store Owner (Admin)' : 'Boutique Staff';
    addDrawerTransaction(
      txType,
      numericAmount,
      notes,
      recordedByLabel,
      selectedCategory.trim() || undefined
    );

    setValidationError(null);
    setSuccessMessage(t.drawerSavedToast);
    setTimeout(() => {
      setSuccessMessage(null);
      setAmountStr('');
      setNotes('');
      setSelectedCategory('');
      setIsCreatingCategory(false);
      setNewCategoryInput('');
      setIsCashDrawerOpen(false);
    }, 650);
  };

  const isSubmitDisabled = numericAmount <= 0 || !drawerValidation.valid;

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm"
      onClick={() => setIsCashDrawerOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label={t.cashDrawerModalTitle}
    >
      <div
        className="w-full max-w-md max-h-[96dvh] bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="px-3.5 py-2 md:px-4 md:py-2.5 border-b border-zinc-800/80 bg-zinc-950/60 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`w-7 h-7 md:w-8 md:h-8 rounded-lg flex items-center justify-center border transition-colors shrink-0 ${
                  txType === 'EXPENSE'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                }`}
              >
                <Wallet className="w-3.5 h-3.5 md:w-4 md:h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-zinc-100 tracking-tight leading-tight truncate">
                  {t.cashDrawerModalTitle}
                </h3>
                <p className="hidden sm:block text-[10.5px] text-zinc-400 leading-tight mt-0.5 truncate">
                  {t.cashDrawerModalSub}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isStaff && !isOwnerAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    exportStaffDrawerExpensesReport({
                      logs,
                      variants,
                      products,
                      drawerTransactions,
                      dues,
                      language,
                    });
                    setReportDownloaded(true);
                    setTimeout(() => setReportDownloaded(false), 2500);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 rounded-lg transition-colors cursor-pointer"
                  title={
                    language === 'bn'
                      ? 'স্টাফ অ্যাকাউন্টের ক্যাশ ড্রয়ার ব্যয়ের বিস্তারিত রিপোর্ট ডাউনলোড করুন'
                      : 'Download detailed Staff Cash Drawer Expenses Report'
                  }
                >
                  <Download className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                  <span>
                    {reportDownloaded
                      ? language === 'bn'
                        ? 'ডাউনলোড হয়েছে'
                        : 'Downloaded'
                      : language === 'bn'
                        ? 'স্টাফ ব্যয় রিপোর্ট'
                        : 'Staff Report'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsCashDrawerOpen(false)}
                className="w-8 h-8 flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer shrink-0"
                aria-label="Close Cash Drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Live Cash Balance Strip */}
          <div className="mt-2 pt-1.5 border-t border-zinc-800/70 flex items-center justify-between gap-2 text-[10.5px]">
            <span className="text-zinc-400 font-medium">{t.drawerNetFlow}</span>
            <span
              data-testid="drawer-modal-cash-balance"
              className="font-mono font-bold text-emerald-300 tabular-nums"
            >
              ৳{formatBdtDigits(cashDrawerBalance.cashBalanceBDT)}
            </span>
          </div>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="p-2.5 md:p-3.5 flex flex-col gap-2 min-h-0 flex-1 overflow-y-auto"
        >
          {/* 1. Income / Expense Toggle */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-950 border border-zinc-800 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => {
                setTxType('INCOME');
                setValidationError(null);
              }}
              className={`flex items-center justify-center gap-1.5 h-8 md:h-9 px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                txType === 'INCOME'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>{t.drawerIncomeTab}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTxType('EXPENSE');
                setValidationError(null);
              }}
              className={`flex items-center justify-center gap-1.5 h-8 md:h-9 px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                txType === 'EXPENSE'
                  ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{t.drawerExpenseTab}</span>
            </button>
          </div>

          {/* 2. Horizontally Scrollable Category Strip */}
          <div className="space-y-1 px-2.5 py-2 rounded-xl bg-zinc-950/80 border border-zinc-800 shrink-0">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-semibold tracking-wider text-zinc-300 uppercase flex items-center gap-1">
                <Tag className="w-3 h-3 text-amber-400" />
                <span>
                  {language === 'bn' ? 'হিসাবের খাত / ক্যাটাগরি' : 'Category / Account Head'}
                  {!isOwnerAdmin && <span className="text-rose-400 ml-1">*</span>}
                </span>
              </label>
              {selectedCategory && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('')}
                  className="text-[10px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'মুছুন' : 'Clear'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar whitespace-nowrap">
              {isOwnerAdmin &&
                (isCreatingCategory ? (
                  <div className="inline-flex items-center gap-1 bg-zinc-900 border border-amber-500/50 rounded-lg p-0.5 shrink-0">
                    <input
                      type="text"
                      value={newCategoryInput}
                      onChange={e => setNewCategoryInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddNewCategory();
                        } else if (e.key === 'Escape') {
                          setIsCreatingCategory(false);
                        }
                      }}
                      placeholder={language === 'bn' ? 'যেমন: Staff 1' : 'e.g. Staff 1'}
                      className="px-2 py-0.5 text-xs bg-zinc-950 text-zinc-100 rounded focus:outline-none w-24 placeholder-zinc-500"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => handleAddNewCategory()}
                      className="p-1 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/20 rounded cursor-pointer transition-colors"
                      title={language === 'bn' ? 'যোগ করুন' : 'Add'}
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingCategory(false);
                        setNewCategoryInput('');
                      }}
                      className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 rounded cursor-pointer transition-colors"
                      title={language === 'bn' ? 'বাতিল' : 'Cancel'}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsCreatingCategory(true)}
                    className="px-2 py-1 rounded-lg text-[10.5px] font-medium border border-dashed border-zinc-700 hover:border-amber-400 text-zinc-400 hover:text-amber-300 hover:bg-amber-400/10 transition-colors inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{language === 'bn' ? 'নতুন খাত' : 'New Head'}</span>
                  </button>
                ))}

              {selectableCategories.map(cat => {
                const isSelected = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(isSelected ? '' : cat);
                      setValidationError(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-all cursor-pointer inline-flex items-center gap-1 shrink-0 whitespace-nowrap ${
                      isSelected
                        ? 'bg-amber-500/20 text-amber-200 border-amber-500/60 shadow-sm'
                        : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 text-amber-400 shrink-0" />}
                    <span>{formatDrawerCategoryLabel(cat, language)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Amount Display Screen */}
          <div
            className={`rounded-xl px-3 py-2 border transition-colors shrink-0 ${
              txType === 'EXPENSE'
                ? 'bg-zinc-950/90 border-rose-500/30 focus-within:border-rose-500/60'
                : 'bg-zinc-950/90 border-emerald-500/30 focus-within:border-emerald-500/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="drawer-amount-input"
                className="text-[10px] font-medium uppercase tracking-wider text-zinc-400"
              >
                {t.drawerAmountLabel}
              </label>
              {amountStr && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>{language === 'bn' ? 'মুছুন' : 'Clear'}</span>
                </button>
              )}
            </div>

            <div className="flex items-baseline gap-1.5 flex-nowrap mt-0.5">
              <span
                className={`text-xl md:text-2xl font-bold font-mono select-none shrink-0 whitespace-nowrap ${
                  txType === 'EXPENSE' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {txType === 'EXPENSE' ? '-৳' : '+৳'}
              </span>
              <input
                ref={amountInputRef}
                id="drawer-amount-input"
                type="text"
                inputMode="numeric"
                value={amountStr}
                onChange={handleAmountInputChange}
                placeholder="0"
                className="flex-1 min-w-0 bg-transparent text-xl md:text-2xl font-bold font-mono text-zinc-100 placeholder-zinc-700 focus:outline-none tabular-nums"
              />
              {numericAmount > 0 && language === 'bn' && (
                <span className="text-[10.5px] font-mono text-zinc-400 shrink-0 whitespace-nowrap">
                  (৳{formatBdtDigits(numericAmount)})
                </span>
              )}
            </div>
          </div>

          {/* 4. Notes Input */}
          <div className="relative shrink-0">
            <FileText className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={notesInputRef}
              type="text"
              value={notes}
              onChange={e => {
                setNotes(e.target.value);
                setValidationError(null);
              }}
              placeholder={`${t.drawerNotesLabel}: ${t.drawerNotesPlaceholder}`}
              aria-label={t.drawerNotesLabel}
              className="w-full pl-8 pr-3 py-2 bg-zinc-950/90 border border-zinc-800 rounded-xl text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-amber-500/50"
            />
          </div>

          {/* Validation Helper Banner */}
          {(validationError || (!isOwnerAdmin && numericAmount > 0 && !drawerValidation.valid)) && (
            <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-200 text-[10.5px] leading-snug shrink-0">
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
              <span>{validationError || getValidationMessage(drawerValidation.errorCode)}</span>
            </div>
          )}

          {/* 5. Compact On-Screen Number Pad */}
          <div className="grid grid-cols-3 gap-1.5 select-none shrink-0">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(digit => (
              <button
                key={digit}
                type="button"
                onClick={() => appendDigit(digit)}
                className="h-9 md:h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800/90 active:bg-zinc-800 border border-zinc-800/90 text-zinc-100 font-mono text-sm md:text-base font-semibold transition-all cursor-pointer active:scale-[0.98] flex items-center justify-center shadow-sm"
              >
                {language === 'bn' ? formatNumber(Number(digit)) : digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => appendDigit('00')}
              className="h-9 md:h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800/90 active:bg-zinc-800 border border-zinc-800/90 text-zinc-300 font-mono text-xs md:text-sm font-semibold transition-all cursor-pointer active:scale-[0.98] flex items-center justify-center shadow-sm"
            >
              {language === 'bn' ? '০০' : '00'}
            </button>
            <button
              type="button"
              onClick={() => appendDigit('0')}
              className="h-9 md:h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800/90 active:bg-zinc-800 border border-zinc-800/90 text-zinc-100 font-mono text-sm md:text-base font-semibold transition-all cursor-pointer active:scale-[0.98] flex items-center justify-center shadow-sm"
            >
              {language === 'bn' ? '০' : '0'}
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              className="h-9 md:h-10 rounded-lg bg-zinc-950 hover:bg-rose-950/40 active:bg-rose-900/30 border border-zinc-800/90 hover:border-rose-500/30 text-zinc-300 hover:text-rose-300 transition-all cursor-pointer active:scale-[0.98] flex items-center justify-center shadow-sm"
              aria-label="Backspace"
            >
              <Delete className="w-4 h-4" />
            </button>
          </div>

          {/* 6. Submit Action Button */}
          {successMessage ? (
            <div className="w-full h-10 md:h-11 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>{successMessage}</span>
            </div>
          ) : (
            <button
              type="submit"
              disabled={isSubmitDisabled}
              className={`w-full h-10 md:h-11 px-4 rounded-xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shrink-0 ${
                txType === 'EXPENSE'
                  ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-950/50'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/50'
              }`}
            >
              {txType === 'EXPENSE' ? (
                <>
                  <ArrowUpRight className="w-4 h-4" />
                  <span>
                    {t.drawerSaveExpenseBtn}
                    {numericAmount > 0 ? ` (৳${formatBdtDigits(numericAmount)})` : ''}
                  </span>
                </>
              ) : (
                <>
                  <ArrowDownLeft className="w-4 h-4" />
                  <span>
                    {t.drawerSaveIncomeBtn}
                    {numericAmount > 0 ? ` (৳${formatBdtDigits(numericAmount)})` : ''}
                  </span>
                </>
              )}
            </button>
          )}
        </form>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
