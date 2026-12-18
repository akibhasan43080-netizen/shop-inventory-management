import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useBranding } from '../context/BrandingContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { toBanglaDigits } from '../i18n/translations';
import { formatDateTime } from '../utils/formatters';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { banglaToEnglishDigits, sanitizeDigitsOnly } from '../utils/banglaInput';
import {
  resolvePaymentSplit,
  applyPaidNowInput,
  applyDueInput,
} from '../utils/paymentSplit';
import AnimatedContent from './AnimatedContent';
import { DueRecord, PaymentMethod, StockUnit } from '../types/inventory';
import {
  formatDualUnitTotals,
  formatStockQuantity,
  formatUnitQuantity,
  getUnitForParentCategory,
  getUnitLabel,
  MIN_GAUGE_GIRA_STEP,
  resolveStockUnit,
  roundStockQuantity,
} from '../utils/units';
import {
  BookOpen,
  Search,
  Plus,
  Banknote,
  Smartphone,
  CreditCard,
  CheckCircle2,
  Clock,
  Phone,
  User,
  Receipt,
  X,
  Trash2,
  History,
  ChevronDown,
  ChevronUp,
  Wallet,
  Crown,
  Download,
  MessageSquare,
  Edit3,
  Check
} from 'lucide-react';
import { SmsSenderModal } from './SmsSenderModal';
import {
  downloadHtmlReport,
  formatReportCurrency,
  formatReportNumber,
} from '../utils/exportHtmlReport';
import {
  isReturnCreditPaymentEntry,
  normalizePhoneDigits,
  normalizeReceiptCode,
} from '../utils/ledger';
import { formatAuditNoteForDisplay } from '../utils/auditNotes';

interface DueTrackerViewProps {
  onViewCatalog?: (variantId: string) => void;
  onOpenSpecialCustomer?: (customerId: string) => void;
  initialDueId?: string | null;
  initialSearchQuery?: string;
  onClearInitialFocus?: () => void;
}

export const DueTrackerView: React.FC<DueTrackerViewProps> = ({
  onViewCatalog,
  onOpenSpecialCustomer,
  initialDueId,
  initialSearchQuery,
  onClearInitialFocus,
}) => {
  const { dues, dueMetrics, variants, products, specialCustomers, createDueEntry, recordDuePayment, updateDueCustomerInfo, deleteDueRecord, pagination, serverStats, loadMoreDues, searchDuesFirestore } = useInventory();
  const { language, t, formatNumber } = useLanguage();
  const { branding } = useBranding();
  const { isOwnerAdmin } = useAuth();

  // Filter & Search State (450ms debounced indexed search)
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery ?? '');
  const debouncedSearchQuery = useDebounce(searchQuery, SEARCH_DEBOUNCE_MS);
  const [isSearchingDues, setIsSearchingDues] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNPAID' | 'PAID'>('ALL');
  const [expandedDueId, setExpandedDueId] = useState<string | null>(initialDueId ?? null);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  useEffect(() => {
    const term = debouncedSearchQuery.trim();
    if (!term) {
      setIsSearchingDues(false);
      return;
    }
    let cancelled = false;
    setIsSearchingDues(true);
    searchDuesFirestore(term)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSearchingDues(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSearchQuery, searchDuesFirestore]);

  const totalDueRecordsCount = useMemo(() => {
    if (pagination.dues.hasMore && serverStats.dues) {
      return Math.max(dues.length, serverStats.dues.totalCount);
    }
    return dues.length;
  }, [dues.length, pagination.dues.hasMore, serverStats.dues]);

  useEffect(() => {
    if (initialDueId || initialSearchQuery) {
      setStatusFilter('ALL');
      if (initialSearchQuery) setSearchQuery(initialSearchQuery);
      if (initialDueId) setExpandedDueId(initialDueId);
      onClearInitialFocus?.();
    }
  }, [initialDueId, initialSearchQuery, onClearInitialFocus]);

  // Collect Payment Modal State
  const [collectingDue, setCollectingDue] = useState<DueRecord | null>(null);
  const [collectAmountInput, setCollectAmountInput] = useState<string>('');
  const [collectMethod, setCollectMethod] = useState<PaymentMethod>('CASH');
  const [collectNote, setCollectNote] = useState<string>('');

  // Add New Due Entry Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [newItemSummary, setNewItemSummary] = useState('');
  const [newQuantity, setNewQuantity] = useState<number>(1);
  const [newTotalBill, setNewTotalBill] = useState<string>('');
  const [newDueAmount, setNewDueAmount] = useState<string>('');
  const [newPaidInputOverride, setNewPaidInputOverride] = useState<string | null>(null);
  const [newPaymentMethod, setNewPaymentMethod] = useState<PaymentMethod>('CASH');
  const [newNotes, setNewNotes] = useState('');
  const [addDueError, setAddDueError] = useState<string | null>(null);

  const selectedDueVariant = variants.find(v => v.id === selectedVariantId);
  const selectedDueProduct = selectedDueVariant ? products.find(p => p.id === selectedDueVariant.product_id) : undefined;
  const selectedDueUnit = resolveStockUnit({ parentCategory: selectedDueProduct?.parent_category });
  const selectedDueIsGauge = selectedDueUnit === 'GAUGE';

  const getDueRecordUnit = (record: { unit?: StockUnit; variant_id?: string }): StockUnit => {
    const matchedVar = record.variant_id ? variants.find(v => v.id === record.variant_id) : undefined;
    const matchedProd = matchedVar ? products.find(p => p.id === matchedVar.product_id) : undefined;
    return resolveStockUnit({ unit: record.unit, parentCategory: matchedProd?.parent_category });
  };

  const findLinkedSpecialCustomer = (record: DueRecord) => {
    const recPhone = normalizePhoneDigits(record.customer_phone);
    const recName = record.customer_name.trim().toLowerCase();
    const recCode = normalizeReceiptCode(record.receipt_number);
    return specialCustomers.find(sc => {
      const scPhone = normalizePhoneDigits(sc.phone);
      const scName = sc.name.trim().toLowerCase();
      return (
        (scPhone.length >= 10 && recPhone === scPhone) ||
        (scName.length > 0 && recName === scName) ||
        (recCode.length > 0 && (sc.transactions || []).some(tx => normalizeReceiptCode(tx.receipt_number) === recCode))
      );
    });
  };

  // Saved Special Customers suggestions for Customer Name field
  const suggestedSpecialCustomers = useMemo(() => {
    const q = newCustomerName.trim().toLowerCase();
    if (!q) return specialCustomers;
    const exactMatch = specialCustomers.some(sc => sc.name.trim().toLowerCase() === q);
    if (exactMatch) return specialCustomers;
    const matches = specialCustomers.filter(
      sc =>
        sc.name.toLowerCase().includes(q) ||
        (sc.phone && sc.phone.toLowerCase().includes(q))
    );
    return matches.length > 0 ? matches : specialCustomers;
  }, [specialCustomers, newCustomerName]);

  // Delete Confirmation Modal State
  const [deletingDue, setDeletingDue] = useState<DueRecord | null>(null);

  // Owner-only Edit Customer Name / Phone Modal State
  const [editingDue, setEditingDue] = useState<DueRecord | null>(null);
  const [editDueName, setEditDueName] = useState('');
  const [editDuePhone, setEditDuePhone] = useState('');
  const [editDueError, setEditDueError] = useState<string | null>(null);

  // Send SMS Modal State
  const [isSmsModalOpen, setIsSmsModalOpen] = useState(false);
  const [smsInitialDueId, setSmsInitialDueId] = useState<string | null>(null);

  const openSmsModal = (dueId?: string | null) => {
    setSmsInitialDueId(dueId ?? null);
    setIsSmsModalOpen(true);
  };

  const showToast = (msg: string) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast(null), 3500);
  };

  const openEditDueModal = (record: DueRecord) => {
    if (!isOwnerAdmin) return;
    setEditingDue(record);
    setEditDueName(record.customer_name || '');
    setEditDuePhone(record.customer_phone || '');
    setEditDueError(null);
  };

  const handleSaveDueEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerAdmin || !editingDue) return;
    if (!editDueName.trim()) {
      setEditDueError(
        language === 'bn'
          ? 'ক্রেতার নাম লিখুন।'
          : 'Please enter the customer name.'
      );
      return;
    }

    const ok = updateDueCustomerInfo(editingDue.id, {
      customer_name: editDueName,
      customer_phone: editDuePhone,
    });
    if (!ok) {
      setEditDueError(
        language === 'bn'
          ? 'শুধুমাত্র মালিক এই তথ্য সম্পাদনা করতে পারবেন।'
          : 'Only the store owner can edit customer details.'
      );
      return;
    }

    setEditingDue(null);
    setEditDueError(null);
    showToast(
      language === 'bn'
        ? 'ক্রেতার নাম ও মোবাইল নম্বর আপডেট হয়েছে।'
        : 'Customer name and phone number updated.'
    );
  };

  // Filtered Due Records
  const filteredDues = useMemo(() => {
    return dues.filter(record => {
      if (statusFilter === 'UNPAID' && (record.status === 'PAID' || record.due_amount_bdt <= 0)) {
        return false;
      }
      if (statusFilter === 'PAID' && record.status !== 'PAID' && record.due_amount_bdt > 0) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = banglaToEnglishDigits(searchQuery).toLowerCase().trim();
        const matchName = banglaToEnglishDigits(record.customer_name).toLowerCase().includes(q);
        const matchPhone = banglaToEnglishDigits(record.customer_phone || '').toLowerCase().includes(q);
        const matchReceipt = banglaToEnglishDigits(record.receipt_number).toLowerCase().includes(q);
        const matchProduct = banglaToEnglishDigits(record.product_name).toLowerCase().includes(q);
        const matchSku = banglaToEnglishDigits(record.sku || '').toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchReceipt && !matchProduct && !matchSku) {
          return false;
        }
      }

      return true;
    });
  }, [dues, statusFilter, searchQuery]);

  // Open Collect Payment Modal
  const handleOpenCollectModal = (record: DueRecord) => {
    setCollectingDue(record);
    setCollectAmountInput(String(record.due_amount_bdt));
    setCollectMethod('CASH');
    setCollectNote('');
  };

  // Submit Payment Collection
  const handleConfirmCollection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectingDue) return;
    const amt = Math.min(
      Math.max(1, Math.round(Number(collectAmountInput) || 0)),
      collectingDue.due_amount_bdt
    );
    if (amt <= 0) return;

    const updated = recordDuePayment(collectingDue.id, amt, collectMethod, collectNote);
    if (updated) {
      showToast(
        language === 'bn'
          ? `${collectingDue.customer_name}-এর কাছ থেকে ৳${toBanglaDigits(amt.toLocaleString())} জমা হয়েছে। অবশিষ্ট বাকি: ৳${toBanglaDigits(updated.due_amount_bdt.toLocaleString())}`
          : `Collected ৳${amt.toLocaleString()} from ${collectingDue.customer_name}. Remaining due: ৳${updated.due_amount_bdt.toLocaleString()}`
      );
      setCollectingDue(null);
    }
  };

  // Handle Variant Selection in Add New Due Modal
  const handleVariantSelect = (varId: string) => {
    setSelectedVariantId(varId);
    setAddDueError(null);
    if (!varId) return;
    const v = variants.find(item => item.id === varId);
    if (v) {
      const p = products.find(prod => prod.id === v.product_id);
      const vUnit = getUnitForParentCategory(p?.parent_category);
      const vIsGauge = vUnit === 'GAUGE';
      const title = p ? `${p.name} (${v.size} · ${v.color})` : v.sku;
      setNewItemSummary(title);
      const cleanCurrQty = roundStockQuantity(Math.max(vIsGauge ? 0.01 : 1, newQuantity), vIsGauge);
      const safeQty =
        v.stock_quantity > 0
          ? roundStockQuantity(Math.min(cleanCurrQty, v.stock_quantity), vIsGauge)
          : cleanCurrQty;
      setNewQuantity(safeQty);
      const bill = Math.round(v.price * safeQty);
      setNewTotalBill(String(bill));
      setNewDueAmount(String(bill));
      setNewPaidInputOverride(null);
    }
  };

  // Submit New Manual Due Entry (Unified stock deduction + audit log + customer ledger + cash drawer sync)
  const handleCreateDueEntry = (e: React.FormEvent) => {
    e.preventDefault();
    setAddDueError(null);
    const dueVal = Math.max(0, Math.round(Number(newDueAmount) || 0));
    const totalVal = Math.max(dueVal, Math.round(Number(newTotalBill) || dueVal));
    if (!newCustomerName.trim() || totalVal <= 0 || dueVal <= 0) return;

    const matchedVar = variants.find(v => v.id === selectedVariantId);
    const matchedProd = matchedVar ? products.find(p => p.id === matchedVar.product_id) : undefined;
    const matchedUnit = getUnitForParentCategory(matchedProd?.parent_category);
    const matchedIsGauge = matchedUnit === 'GAUGE';
    const cleanQty = roundStockQuantity(Math.max(matchedIsGauge ? 0.01 : 1, newQuantity), matchedIsGauge);
    if (matchedVar && cleanQty > matchedVar.stock_quantity + 0.0001) {
      setAddDueError(
        language === 'bn'
          ? `স্টক পর্যাপ্ত নয়: ${matchedVar.sku}-এ মাত্র ${formatUnitQuantity(matchedVar.stock_quantity, matchedUnit, 'bn')} মজুত আছে।`
          : `Insufficient stock: only ${formatUnitQuantity(matchedVar.stock_quantity, matchedUnit, 'en')} available for ${matchedVar.sku}.`
      );
      return;
    }

    const res = createDueEntry({
      customer_name: newCustomerName.trim(),
      customer_phone: newCustomerPhone.trim(),
      variant_id: matchedVar?.id,
      sku: matchedVar?.sku,
      product_name: newItemSummary.trim() || 'Boutique Purchase',
      quantity: cleanQty,
      unit: matchedVar ? matchedUnit : undefined,
      total_bill_bdt: totalVal,
      paid_amount_bdt: Math.max(0, totalVal - dueVal),
      due_amount_bdt: dueVal,
      payment_method: newPaymentMethod,
      notes: newNotes.trim(),
    });

    if (!res.success || !res.due) {
      setAddDueError(res.message);
      return;
    }

    const created = res.due;
    showToast(
      language === 'bn'
        ? `বাকি খাতায় ${created.customer_name}-এর নামে ৳${toBanglaDigits(created.due_amount_bdt.toLocaleString())} যুক্ত হয়েছে${matchedVar ? ' (স্টক সমন্বিত)' : ''}।`
        : `Added ৳${created.due_amount_bdt.toLocaleString()} due entry for ${created.customer_name}${matchedVar ? ' (stock deducted)' : ''}.`
    );

    setIsAddModalOpen(false);
    setNewCustomerName('');
    setNewCustomerPhone('');
    setSelectedVariantId('');
    setNewItemSummary('');
    setNewQuantity(1);
    setNewTotalBill('');
    setNewDueAmount('');
    setNewPaidInputOverride(null);
    setNewNotes('');
    setAddDueError(null);
  };

  const handleExportDueReport = () => {
    const isBn = language === 'bn';
    const headers = isBn
      ? ['তারিখ', 'রশিদ #', 'ক্রেতার নাম', 'মোবাইল', 'পোশাকের বিবরণ', 'মোট বিল', 'জমা', 'বকেয়া', 'অবস্থা', 'নোট']
      : ['Date', 'Receipt #', 'Customer Name', 'Phone', 'Product', 'Total Bill', 'Paid', 'Due Balance', 'Status', 'Notes'];

    const totalBill = filteredDues.reduce((s, d) => s + d.total_bill_bdt, 0);
    const totalPaid = filteredDues.reduce((s, d) => s + d.paid_amount_bdt, 0);
    const totalDue = filteredDues.reduce((s, d) => s + d.due_amount_bdt, 0);

    const rows: (string | number)[][] = filteredDues.map(d => [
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
      formatAuditNoteForDisplay(d.notes, language) || '—',
    ]);

    const summaryIdx = rows.length;
    rows.push([
      isBn ? 'সর্বমোট' : 'Total',
      '',
      isBn ? `${formatReportNumber(filteredDues.length, language)} টি রেকর্ড` : `${filteredDues.length} records`,
      '',
      '',
      formatReportCurrency(totalBill, language),
      formatReportCurrency(totalPaid, language),
      formatReportCurrency(totalDue, language),
      '',
      '',
    ]);

    const scopeLabel =
      statusFilter === 'ALL'
        ? isBn ? 'সকল হিসাব' : 'All Records'
        : statusFilter === 'UNPAID'
          ? isBn ? 'শুধু বকেয়া' : 'Unpaid Only'
          : isBn ? 'পরিশোধিত' : 'Settled Only';

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-due-ledger`,
      title: isBn ? 'বাকি খাতা রিপোর্ট' : 'Credit & Due Ledger Report',
      subtitle: isBn
        ? 'ক্রেতাভিত্তিক বাকি, কিস্তি আদায় ও বর্তমান বকেয়া ব্যালেন্সের অফলাইন বিবরণী।'
        : 'Offline ledger of customer bills, installment payments, and remaining credit balances.',
      language,
      periodLabel: scopeLabel,
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'বর্তমান বকেয়া' : 'Outstanding Due',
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
          label: isBn ? 'তালিকাভুক্ত রেকর্ড' : 'Records Shown',
          value: formatReportNumber(filteredDues.length, language),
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
    showToast(
      isBn
        ? `বাকি খাতা রিপোর্ট (${toBanglaDigits(filteredDues.length)} টি রেকর্ড) HTML ডাউনলোড হয়েছে।`
        : `Exported ${filteredDues.length} due records to offline HTML report.`
    );
  };

  return (
    <div className="space-y-5 sm:space-y-7 animate-fadeIn pb-8 sm:pb-12">
      {/* 1. Editorial Header */}
      <AnimatedContent distance={20} duration={0.6} ease="power2.out" trigger="mount">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3.5 pb-3 border-b border-[#E8E2D9]">
          <div>
            <span className="text-[11px] uppercase tracking-widest text-[#8C7A6B] font-medium">
              {t.dueKicker}
            </span>
            <h1 className="font-serif-luxury text-2xl sm:text-4xl font-bold text-[#1F1914] mt-0.5 leading-tight">
              {t.dueTitle}
            </h1>
            <p className="text-xs sm:text-sm text-[#8C7A6B] mt-1 max-w-2xl">
              {t.dueSub}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {isOwnerAdmin && (
              <button
                type="button"
                onClick={handleExportDueReport}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm transition-colors shadow-2xs cursor-pointer"
                title={language === 'bn' ? 'বাকি খাতা HTML রিপোর্ট ডাউনলোড করুন' : 'Download Due Ledger HTML Report'}
              >
                <Download className="w-3.5 h-3.5 text-[#644A32]" />
                <span>HTML</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSmsModal(null)}
              data-testid="due-send-sms-btn"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm transition-colors shadow-2xs cursor-pointer"
              title={language === 'bn' ? 'বাকি খাতার ক্রেতাদের এসএমএস পাঠান' : 'Send SMS to Due Tracker Customers'}
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#644A32]" />
              <span>{language === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm transition-colors shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#E2D4C3]" />
              <span>{t.addNewDueEntryBtn}</span>
            </button>
          </div>
        </div>
      </AnimatedContent>

      {/* Feedback Toast */}
      {feedbackToast && (
        <div className="p-3 bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-sm text-xs flex items-center justify-between shadow-xs animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
            <span className="font-medium">{feedbackToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackToast(null)}
            className="text-xs text-[#059669] hover:underline cursor-pointer"
          >
            {t.dismiss}
          </button>
        </div>
      )}

      {/* 2. 3-Card KPI Strip */}
      <AnimatedContent
        distance={25}
        duration={0.7}
        ease="power3.out"
        stagger={0.07}
        trigger="mount"
        delay={0.05}
        className="grid grid-cols-1 sm:grid-cols-3 gap-4"
      >
        {/* KPI 1: Total Outstanding Due */}
        <div className="bg-[#FFFFFF] border border-[#FDBA74] p-4 rounded-sm shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs font-medium mb-1">
              <span className="font-semibold uppercase tracking-wider text-[11px] text-[#C2410C]">
                {t.kpiTotalDueReceivable}
              </span>
              <BookOpen className="w-4 h-4 text-[#C2410C]" />
            </div>
            <div className="font-serif-luxury text-2xl sm:text-3xl font-bold text-[#C2410C]">
              <BdtPrice amount={dueMetrics.totalOutstandingBDT} animated={true} />
            </div>
          </div>
          <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] text-[11px] text-[#8C7A6B] flex items-center justify-between">
            <span>{language === 'bn' ? 'মোট প্রদত্ত বাকি:' : 'Initial Credit:'}</span>
            <span className="font-mono font-semibold text-[#1F1914]">
              <BdtPrice amount={dueMetrics.totalCreditExtendedBDT} />
            </span>
          </div>
        </div>

        {/* KPI 2: Collected from Dues */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] p-4 rounded-sm shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs font-medium mb-1">
              <span className="font-semibold uppercase tracking-wider text-[11px] text-[#15803D]">
                {t.kpiTotalDueCollected}
              </span>
              <Wallet className="w-4 h-4 text-[#15803D]" />
            </div>
            <div className="font-serif-luxury text-2xl sm:text-3xl font-bold text-[#15803D]">
              <BdtPrice amount={dueMetrics.totalCollectedDuesBDT} animated={true} />
            </div>
          </div>
          <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] text-[11px] text-[#8C7A6B] flex items-center justify-between">
            <span>{language === 'bn' ? 'পরিশোধিত খাতা:' : 'Settled Accounts:'}</span>
            <span className="font-mono font-semibold text-[#15803D]">
              {formatNumber(dueMetrics.settledAccountsCount)}
            </span>
          </div>
        </div>

        {/* KPI 3: Active Due Customers */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] p-4 rounded-sm shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs font-medium mb-1">
              <span className="font-semibold uppercase tracking-wider text-[11px] text-[#2C241E]">
                {t.kpiActiveDueAccounts}
              </span>
              <User className="w-4 h-4 text-[#8C7A6B]" />
            </div>
            <div className="font-serif-luxury text-2xl sm:text-3xl font-bold text-[#1F1914] font-mono-code">
              {formatNumber(dueMetrics.activeAccountsCount)}
            </div>
          </div>
          <div className="mt-2.5 pt-2 border-t border-[#F0EBE1] text-[11px] text-[#8C7A6B] flex items-center justify-between">
            <span>{language === 'bn' ? 'মোট এন্ট্রি:' : 'Total Ledger Records:'}</span>
            <span className="font-mono font-semibold text-[#1F1914]">
              {formatNumber(totalDueRecordsCount)}
            </span>
          </div>
        </div>
      </AnimatedContent>

      {/* 3. Filter & Search Toolbar + Ledger Table */}
      <AnimatedContent distance={12} duration={0.35} ease="power2.out" trigger="mount">
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-[#F0EBE1]">
            {/* Segmented Filter Controls */}
            <div className="w-full md:w-auto grid grid-cols-3 md:inline-flex items-center p-1 bg-[#F5EFE6] border border-[#E8E2D9] rounded-sm text-[11px] sm:text-xs gap-1">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`px-2 sm:px-3 py-2 sm:py-1.5 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap text-center ${
                  statusFilter === 'ALL'
                    ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                    : 'text-[#6B5E52] hover:text-[#1F1914]'
                }`}
              >
                <span className="sm:hidden">{language === 'bn' ? 'সব' : 'All'}</span>
                <span className="hidden sm:inline">{t.dueFilterAll}</span> ({formatNumber(totalDueRecordsCount)})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('UNPAID')}
                className={`px-2 sm:px-3 py-2 sm:py-1.5 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap text-center ${
                  statusFilter === 'UNPAID'
                    ? 'bg-[#C2410C] text-[#FAF8F5] shadow-xs'
                    : 'text-[#C2410C] hover:text-[#9A3412]'
                }`}
              >
                <span className="sm:hidden">{language === 'bn' ? 'বাকি' : 'Unpaid'}</span>
                <span className="hidden sm:inline">{t.dueFilterUnpaid}</span> ({formatNumber(dueMetrics.activeAccountsCount)})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('PAID')}
                className={`px-2 sm:px-3 py-2 sm:py-1.5 font-medium rounded-xs transition-all cursor-pointer whitespace-nowrap text-center ${
                  statusFilter === 'PAID'
                    ? 'bg-[#15803D] text-[#FAF8F5] shadow-xs'
                    : 'text-[#15803D] hover:text-[#166534]'
                }`}
              >
                <span className="sm:hidden">{language === 'bn' ? 'পরিশোধ' : 'Paid'}</span>
                <span className="hidden sm:inline">{t.dueFilterSettled}</span> ({formatNumber(dueMetrics.settledAccountsCount)})
              </button>
            </div>

            {/* Search Input */}
            <div className="relative w-full md:w-80">
              <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={t.dueSearchPlaceholder}
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
              />
              {isSearchingDues ? (
                <div className="w-3.5 h-3.5 rounded-full border-2 border-[#8C7A6B] border-t-transparent animate-spin absolute right-7 top-1/2 -translate-y-1/2" />
              ) : null}
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C7A6B] hover:text-[#1F1914]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Mobile Card List (< md) — Effortless Thumb Action Without Horizontal Scroll */}
          <div className="md:hidden space-y-3">
            {filteredDues.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#8C7A6B] bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs">
                {t.noDueRecordsMatch}
              </div>
            ) : (
              filteredDues.map(record => {
                const isPaid = record.status === 'PAID' || record.due_amount_bdt <= 0;
                const isExpanded = expandedDueId === record.id;
                const linkedSpecial = findLinkedSpecialCustomer(record);
                return (
                  <div
                    key={`mob-due-${record.id}`}
                    className={`rounded-sm border p-3.5 space-y-3 ${
                      isPaid ? 'bg-[#FAF8F5]/60 border-[#E8E2D9]' : 'bg-[#FFFFFF] border-[#E8E2D9]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-sm text-[#1F1914] truncate">
                            {record.customer_name}
                          </span>
                          {linkedSpecial && onOpenSpecialCustomer && (
                            <button
                              type="button"
                              onClick={() => onOpenSpecialCustomer(linkedSpecial.id)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-2xs text-[9.5px] font-bold bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A] hover:bg-[#FDE68A] shrink-0 cursor-pointer"
                              title={language === 'bn' ? 'বিশেষ কাস্টমার খাতা দেখুন' : 'Open Special Customer profile'}
                            >
                              <Crown className="w-2.5 h-2.5 text-[#D97706]" />
                              <span>{language === 'bn' ? 'বিশেষ' : 'VIP'}</span>
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8C7A6B] font-mono flex items-center gap-1.5 mt-0.5">
                          {record.customer_phone ? (
                            <>
                              <Phone className="w-3 h-3 shrink-0" />
                              <span>{record.customer_phone}</span>
                            </>
                          ) : (
                            <span>{formatDateTime(record.created_at)}</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`font-mono font-bold text-base tabular-nums ${isPaid ? 'text-[#15803D]' : 'text-[#C2410C]'}`}>
                          {isPaid ? t.dueStatusPaid : <BdtPrice amount={record.due_amount_bdt} />}
                        </div>
                        <div className="text-[10.5px] font-mono text-[#8C7A6B] mt-0.5">
                          {record.receipt_number}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-[#43372E] bg-[#FAF8F5] border border-[#EFE9DF] rounded-xs px-2.5 py-2 space-y-1">
                      <div className="font-medium truncate">
                        {record.product_name}{' '}
                        <span className="font-mono text-[#8C7A6B]">
                          ({record.items && record.items.length > 1
                            ? (() => {
                                let pQty = 0;
                                let gQty = 0;
                                record.items.forEach(li => {
                                  if (resolveStockUnit({ unit: li.unit }) === 'GAUGE') gQty += li.quantity;
                                  else pQty += li.quantity;
                                });
                                return formatDualUnitTotals(pQty, gQty, language);
                              })()
                            : formatUnitQuantity(record.quantity, getDueRecordUnit(record), language)})
                        </span>
                      </div>
                      {record.items && record.items.length > 1 && (
                        <div className="text-[10.5px] text-[#6B5E52] leading-snug">
                          {record.items
                            .map(li => {
                              const liUnit = resolveStockUnit({ unit: li.unit });
                              return `${li.product_name} (${formatUnitQuantity(li.quantity, liUnit, language)})`;
                            })
                            .join(' · ')}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#6B5E52]">
                        <span>{language === 'bn' ? 'মোট বিল:' : 'Bill:'} ৳{formatNumber(record.total_bill_bdt)}</span>
                        <span className="text-[#15803D]">{language === 'bn' ? 'জমা:' : 'Paid:'} ৳{formatNumber(record.paid_amount_bdt)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {!isPaid && (
                        <button
                          type="button"
                          onClick={() => handleOpenCollectModal(record)}
                          className="flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] active:scale-[0.99] rounded-xs transition-all cursor-pointer"
                        >
                          {t.collectDueBtn}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedDueId(isExpanded ? null : record.id)}
                        className={`${isPaid ? 'flex-1' : ''} min-h-[44px] px-3 py-2 text-xs font-medium text-[#43372E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs flex items-center justify-center gap-1.5 cursor-pointer`}
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>{language === 'bn' ? 'ইতিহাস' : 'History'}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => openSmsModal(record.id)}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#644A32] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs cursor-pointer"
                        aria-label={language === 'bn' ? `${record.customer_name}-কে এসএমএস পাঠান` : `Send SMS to ${record.customer_name}`}
                        title={language === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                      {isOwnerAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditDueModal(record)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#644A32] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs cursor-pointer"
                            aria-label={language === 'bn' ? `${record.customer_name}-এর নাম ও মোবাইল সম্পাদনা করুন` : `Edit name and phone for ${record.customer_name}`}
                            title={language === 'bn' ? 'নাম / মোবাইল সম্পাদনা' : 'Edit Name / Phone'}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingDue(record)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] border border-[#E8E2D9] rounded-xs cursor-pointer"
                            aria-label={language === 'bn' ? 'বাকি হিসাব মুছুন' : 'Delete Due Record'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="pt-2.5 border-t border-[#EFE9DF] space-y-2 text-[11px]">
                        <div className="text-[#6B5E52] font-semibold">
                          {t.paymentHistoryTitle} · {formatDateTime(record.created_at)}
                        </div>
                        {(!record.payments || record.payments.length === 0) ? (
                          <div className="text-[#8C7A6B]">
                            {language === 'bn'
                              ? 'এখনো কোনো পরবর্তী কিস্তি জমা হয়নি।'
                              : 'No subsequent installments recorded yet.'}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {record.payments.map(pay => {
                              const isReturnCredit = isReturnCreditPaymentEntry(pay);
                              return (
                                <div
                                  key={pay.id}
                                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-xs border ${
                                    isReturnCredit
                                      ? 'bg-[#FFFBEB] border-[#FDE68A]'
                                      : 'bg-[#FAF8F5] border-[#E8E2D9]'
                                  }`}
                                >
                                  <span className="text-[#6B5E52]">
                                    {formatDateTime(pay.paid_at)} ·{' '}
                                    {isReturnCredit
                                      ? language === 'bn'
                                        ? 'রিটার্ন ক্রেডিট'
                                        : 'Return Credit'
                                      : pay.payment_method}
                                  </span>
                                  <span
                                    className={`font-mono font-bold ${
                                      isReturnCredit ? 'text-[#B45309]' : 'text-[#15803D]'
                                    }`}
                                  >
                                    {isReturnCredit ? '-' : '+'}৳{formatNumber(pay.amount)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Ledger Table (>= md) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF8F5] text-[10.5px] uppercase tracking-wider text-[#8C7A6B] border-b border-[#E8E2D9]">
                  <th className="py-3 px-3 font-semibold">{language === 'bn' ? 'ক্রেতা ও মোবাইল' : 'Customer & Phone'}</th>
                  <th className="py-3 px-3 font-semibold">{language === 'bn' ? 'পোশাক ও রসিদ' : 'Garment & Receipt'}</th>
                  <th className="py-3 px-3 font-semibold text-right">{language === 'bn' ? 'মোট বিল' : 'Total Bill'}</th>
                  <th className="py-3 px-3 font-semibold text-right">{language === 'bn' ? 'জমা' : 'Paid'}</th>
                  <th className="py-3 px-3 font-semibold text-right">{language === 'bn' ? 'বর্তমান বাকি' : 'Balance Due'}</th>
                  <th className="py-3 px-3 font-semibold text-center">{language === 'bn' ? 'অবস্থা' : 'Status'}</th>
                  <th className="py-3 px-3 font-semibold text-right">{t.thActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EBE1]">
                {filteredDues.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[#8C7A6B]">
                      {t.noDueRecordsMatch}
                    </td>
                  </tr>
                ) : (
                  filteredDues.map(record => {
                    const isPaid = record.status === 'PAID' || record.due_amount_bdt <= 0;
                    const isExpanded = expandedDueId === record.id;
                    const linkedSpecial = findLinkedSpecialCustomer(record);

                    return (
                      <React.Fragment key={record.id}>
                        <tr className="hover:bg-[#FAF8F5]/90 transition-colors">
                          {/* Customer & Phone */}
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-[#1F1914] text-sm">
                                {record.customer_name}
                              </span>
                              {linkedSpecial && onOpenSpecialCustomer && (
                                <button
                                  type="button"
                                  onClick={() => onOpenSpecialCustomer(linkedSpecial.id)}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-2xs text-[9.5px] font-bold bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A] hover:bg-[#FDE68A] transition-colors shrink-0 cursor-pointer"
                                  title={language === 'bn' ? 'বিশেষ কাস্টমার খাতা দেখুন' : 'Open Special Customer ledger'}
                                >
                                  <Crown className="w-2.5 h-2.5 text-[#D97706]" />
                                  <span>{language === 'bn' ? 'বিশেষ' : 'VIP'}</span>
                                </button>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8C7A6B] font-mono flex items-center gap-1.5 mt-0.5">
                              {record.customer_phone ? (
                                <>
                                  <Phone className="w-3 h-3 text-[#8C7A6B]" />
                                  <span>{record.customer_phone}</span>
                                </>
                              ) : (
                                <span>{formatDateTime(record.created_at)}</span>
                              )}
                            </div>
                          </td>

                          {/* Garment & Receipt */}
                          <td className="py-3 px-3">
                            <div className="font-medium text-[#1F1914]">
                              {record.product_name}{' '}
                              <span className="text-[#8C7A6B] font-mono text-[11px]">
                                ({record.items && record.items.length > 1
                                  ? (() => {
                                      let pQty = 0;
                                      let gQty = 0;
                                      record.items.forEach(li => {
                                        if (resolveStockUnit({ unit: li.unit }) === 'GAUGE') gQty += li.quantity;
                                        else pQty += li.quantity;
                                      });
                                      return formatDualUnitTotals(pQty, gQty, language);
                                    })()
                                  : formatUnitQuantity(record.quantity, getDueRecordUnit(record), language)})
                              </span>
                            </div>
                            {record.items && record.items.length > 1 && (
                              <div className="text-[10.5px] text-[#6B5E52] max-w-[260px] leading-snug mt-0.5">
                                {record.items
                                  .map(li => {
                                    const liUnit = resolveStockUnit({ unit: li.unit });
                                    return `${li.product_name} (${formatUnitQuantity(li.quantity, liUnit, language)})`;
                                  })
                                  .join(' · ')}
                              </div>
                            )}
                            <div className="text-[11px] text-[#8C7A6B] font-mono flex items-center gap-1.5 mt-0.5">
                              <span>{record.receipt_number}</span>
                              {record.sku && (
                                <>
                                  <span>·</span>
                                  {record.variant_id && onViewCatalog ? (
                                    <button
                                      type="button"
                                      onClick={() => onViewCatalog(record.variant_id!)}
                                      className="text-[#43372E] font-semibold hover:underline cursor-pointer"
                                    >
                                      {record.sku}
                                    </button>
                                  ) : (
                                    <span>{record.sku}</span>
                                  )}
                                </>
                              )}
                            </div>
                            {record.notes && (
                              <div className="text-[10.5px] text-[#8C7A6B] truncate max-w-[230px] mt-0.5">
                                {formatAuditNoteForDisplay(record.notes, language)}
                              </div>
                            )}
                          </td>

                          {/* Total Bill */}
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#1F1914]">
                            <BdtPrice amount={record.total_bill_bdt} />
                          </td>

                          {/* Paid Amount */}
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#15803D] font-medium">
                            <BdtPrice amount={record.paid_amount_bdt} />
                          </td>

                          {/* Balance Due */}
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-bold">
                            <span className={isPaid ? 'text-[#8C7A6B]' : 'text-[#C2410C] text-sm'}>
                              <BdtPrice amount={record.due_amount_bdt} />
                            </span>
                          </td>

                          {/* Status */}
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{t.dueStatusPaid}</span>
                              </span>
                            ) : record.status === 'PARTIAL' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309]">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{t.dueStatusPartial}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C2410C]">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{t.dueStatusPending}</span>
                              </span>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {!isPaid && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenCollectModal(record)}
                                  className="px-2.5 py-1 text-xs font-semibold bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] rounded-xs transition-colors cursor-pointer shadow-2xs"
                                >
                                  {t.collectDueBtn}
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setExpandedDueId(isExpanded ? null : record.id)}
                                className="p-1.5 text-[#6B5E52] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer flex items-center gap-0.5 text-[11px]"
                                title={t.paymentHistoryTitle}
                              >
                                <History className="w-3.5 h-3.5" />
                                {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                              </button>

                              <button
                                type="button"
                                onClick={() => openSmsModal(record.id)}
                                className="p-1.5 text-[#644A32] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                                aria-label={language === 'bn' ? `${record.customer_name}-কে এসএমএস পাঠান` : `Send SMS to ${record.customer_name}`}
                                title={language === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>

                              {isOwnerAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditDueModal(record)}
                                    className="p-1.5 text-[#644A32] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                                    aria-label={language === 'bn' ? `${record.customer_name}-এর নাম ও মোবাইল সম্পাদনা করুন` : `Edit name and phone for ${record.customer_name}`}
                                    title={language === 'bn' ? 'নাম / মোবাইল সম্পাদনা' : 'Edit Name / Phone'}
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeletingDue(record)}
                                    className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors cursor-pointer"
                                    title={language === 'bn' ? 'বাকি হিসাব মুছুন' : 'Delete Due Record'}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>

                        {/* Expandable Installment History Row */}
                        {isExpanded && (
                          <tr className="bg-[#FAF8F5]">
                            <td colSpan={7} className="px-4 py-3 border-t border-[#EFE9DF]">
                              <div className="space-y-2">
                                <div className="flex items-center justify-between text-[11px] text-[#6B5E52] font-semibold">
                                  <span>{t.paymentHistoryTitle} · {record.receipt_number}</span>
                                  <span className="font-mono">
                                    {language === 'bn' ? 'এন্ট্রি তারিখ:' : 'Created:'} {formatDateTime(record.created_at)}
                                  </span>
                                </div>

                                {(!record.payments || record.payments.length === 0) ? (
                                  <div className="text-xs text-[#8C7A6B] py-1">
                                    {language === 'bn'
                                      ? 'এখনো কোনো পরবর্তী কিস্তি জমা হয়নি। প্রাথমিক নগদ জমা: '
                                      : 'No subsequent installments recorded yet. Initial payment at sale: '}
                                    <strong className="font-mono text-[#1F1914]">
                                      ৳{(record.total_bill_bdt - record.initial_due_bdt).toLocaleString()}
                                    </strong>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                    {record.payments.map((pay, idx) => {
                                      const isReturnCredit = isReturnCreditPaymentEntry(pay);
                                      return (
                                        <div
                                          key={pay.id}
                                          className={`p-2 border rounded-xs flex items-center justify-between text-xs ${
                                            isReturnCredit
                                              ? 'bg-[#FFFBEB] border-[#FDE68A]'
                                              : 'bg-white border-[#E8E2D9]'
                                          }`}
                                        >
                                          <div>
                                            {isReturnCredit ? (
                                              <div className="font-mono font-bold text-[#B45309]">
                                                -৳{pay.amount.toLocaleString()} ({language === 'bn' ? 'রিটার্ন ক্রেডিট' : 'Return Credit'})
                                              </div>
                                            ) : (
                                              <div className="font-mono font-bold text-[#15803D]">
                                                +৳{pay.amount.toLocaleString()} ({pay.payment_method === 'CASH' ? t.paymentCash : pay.payment_method === 'BKASH' ? t.paymentMfs : t.paymentCard})
                                              </div>
                                            )}
                                            <div className="text-[10.5px] text-[#8C7A6B]">
                                              {formatAuditNoteForDisplay(pay.notes, language) ||
                                                (language === 'bn' ? `কিস্তি #${toBanglaDigits(idx + 1)}` : `Installment #${idx + 1}`)}
                                            </div>
                                          </div>
                                          <div className="text-[10px] font-mono text-[#8C7A6B] text-right">
                                            {formatDateTime(pay.paid_at)}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {pagination.dues.hasMore && (
            <div className="pt-2 border-t border-[#F0EBE1] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
              <span className="text-[#6B5E52] tabular-nums">
                {language === 'bn'
                  ? `লোড হয়েছে ${formatNumber(dues.length)} টি বাকি হিসাব (মোট ${formatNumber(totalDueRecordsCount)} টি)`
                  : `Showing ${dues.length} loaded records of ${totalDueRecordsCount} total`}
              </span>
              <button
                type="button"
                onClick={() => void loadMoreDues()}
                disabled={pagination.dues.isLoadingMore}
                className="w-full sm:w-auto px-4 py-2 min-h-[40px] sm:min-h-[34px] text-xs font-semibold bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {pagination.dues.isLoadingMore
                  ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                  : language === 'bn' ? 'আরও বাকি হিসাব দেখুন' : 'Load More Due Records'}
              </button>
            </div>
          )}
        </div>
      </AnimatedContent>

      {/* MODAL 1: COLLECT DUE PAYMENT (বকেয়া টাকা আদায়) */}
      {collectingDue && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-fadeIn no-print"
          onClick={e => {
            if (e.target === e.currentTarget) setCollectingDue(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md md:max-w-[800px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2 md:px-5 md:py-3 shrink-0 bg-white">
              <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
                <div className="w-7 h-7 md:w-8.5 md:h-8.5 rounded-sm bg-[#2C241E] text-[#FAF8F5] flex items-center justify-center shrink-0">
                  <Wallet className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#E2D4C3]" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight truncate">
                    {t.collectModalTitle}
                  </h3>
                  <span className="text-[10px] md:text-xs text-[#8C7A6B] font-mono block truncate">
                    {collectingDue.customer_name} · #{collectingDue.receipt_number}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCollectingDue(null)}
                className="p-1.5 text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs cursor-pointer shrink-0"
                aria-label={t.cancelAction}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCollection} className="flex flex-col min-h-0 flex-1">
              <div className="p-2.5 md:p-4 overflow-y-auto flex-1">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
                  {/* LEFT COLUMN: Customer, Item & Balance Breakdown */}
                  <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                    <div className="space-y-1.5 md:space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] md:text-xs text-[#8C7A6B]">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#1F1914] truncate">
                          <User className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#644A32] shrink-0" />
                          <span className="truncate">{collectingDue.customer_name}</span>
                        </span>
                        <span className="font-mono font-bold text-[#1F1914] bg-[#EFE9DF] px-1.5 py-0.5 rounded-2xs shrink-0">
                          #{collectingDue.receipt_number}
                        </span>
                      </div>

                      <div className="pt-1.5 md:pt-2.5 border-t border-[#F2EFE9] flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-serif-luxury text-sm md:text-base font-bold text-[#1F1914] block truncate leading-tight">
                            {collectingDue.product_name}
                          </span>
                          <span className="text-[10px] md:text-xs text-[#6B5E52] font-mono block mt-0.5">
                            {collectingDue.sku ? `${collectingDue.sku} · ` : ''}
                            {formatUnitQuantity(collectingDue.quantity || 1, getDueRecordUnit(collectingDue), language)}
                            {collectingDue.customer_phone ? ` · ${collectingDue.customer_phone}` : ''}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Financial Summary Breakdown */}
                    <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] space-y-1.5 md:space-y-2 text-xs">
                      <div className="flex items-center justify-between text-[11px] md:text-xs">
                        <span className="text-[#6B5E52]">{language === 'bn' ? 'মোট বিল:' : 'Total Bill:'}</span>
                        <span className="font-mono font-semibold text-[#1F1914]">
                          ৳{formatNumber(collectingDue.total_bill_bdt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] md:text-xs">
                        <span className="text-[#6B5E52]">{language === 'bn' ? 'ইতিমধ্যে পরিশোধিত:' : 'Paid So Far:'}</span>
                        <span className="font-mono font-semibold text-[#15803D]">
                          ৳{formatNumber(collectingDue.paid_amount_bdt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xs bg-[#FFF7ED] border border-[#FDBA74]">
                        <span className="text-[11px] md:text-xs font-semibold text-[#9A3412]">
                          {language === 'bn' ? 'বর্তমান বকেয়া:' : 'Current Balance Due:'}
                        </span>
                        <strong className="font-mono text-sm md:text-base text-[#C2410C]">
                          ৳{formatNumber(collectingDue.due_amount_bdt)}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* RIGHT COLUMN: Collection Amount, Payment Method & Notes */}
                  <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                    <div>
                      <div className="flex items-center justify-between mb-1 md:mb-1.5">
                        <label className="text-[11px] md:text-xs font-semibold text-[#2C241E]">
                          {t.collectAmountLabel}
                        </label>
                        <button
                          type="button"
                          onClick={() => setCollectAmountInput(String(collectingDue.due_amount_bdt))}
                          className="px-2 py-0.5 text-[10px] md:text-[11px] font-semibold bg-[#F0FDF4] hover:bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] rounded-2xs cursor-pointer transition-colors"
                        >
                          {t.fullSettleBtn}
                        </button>
                      </div>

                      <input
                        type="text"
                        inputMode="numeric"
                        value={collectAmountInput}
                        onChange={e => setCollectAmountInput(sanitizeDigitsOnly(e.target.value))}
                        required
                        className="w-full px-2.5 md:px-3 py-1.5 md:py-2 text-xs md:text-sm font-mono font-bold bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      />

                      {(() => {
                        const remainingAfter = Math.max(
                          0,
                          collectingDue.due_amount_bdt - (Number(collectAmountInput) || 0)
                        );
                        return (
                          <div
                            className={`mt-2 md:mt-3 px-2.5 py-1.5 md:px-4 md:py-3 rounded-xs border flex items-center justify-between text-[10.5px] md:text-xs ${
                              remainingAfter > 0
                                ? 'bg-[#FFF7ED] border-[#FDBA74]'
                                : 'bg-[#FAF8F5] border-[#EFE9DF]'
                            }`}
                          >
                            <span className={remainingAfter > 0 ? 'text-[#9A3412] font-medium' : 'text-[#6B5E52]'}>
                              {language === 'bn' ? 'জমার পর বাকি থাকবে:' : 'Remaining due after payment:'}
                            </span>
                            <strong
                              className={`font-mono md:text-sm ${
                                remainingAfter > 0 ? 'text-[#C2410C]' : 'text-[#15803D]'
                              }`}
                            >
                              ৳{formatNumber(remainingAfter)}
                            </strong>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="pt-2 md:pt-3 border-t border-[#F2EFE9]">
                      <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                        {t.paymentMethodLabel}
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 md:gap-2">
                        {(['CASH', 'BKASH', 'CARD'] as PaymentMethod[]).map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setCollectMethod(m)}
                            className={`min-h-[40px] md:min-h-[38px] py-1.5 md:py-2 px-1.5 md:px-2.5 rounded-xs border text-[10.5px] md:text-xs font-semibold leading-tight text-center flex items-center justify-center whitespace-normal break-words transition-all cursor-pointer ${
                              collectMethod === m
                                ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                                : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#43372E] hover:bg-[#EFE9DF]'
                            }`}
                          >
                            {m === 'CASH' ? t.paymentCash : m === 'BKASH' ? t.paymentMfs : t.paymentCard}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2 md:pt-3 border-t border-[#F2EFE9]">
                      <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                        {t.thNotes}
                      </label>
                      <input
                        type="text"
                        value={collectNote}
                        onChange={e => setCollectNote(e.target.value)}
                        placeholder={language === 'bn' ? 'যেমন: ২য় কিস্তি নগদ জমা' : 'e.g. Second installment received'}
                        className="w-full px-2.5 md:px-3 py-1.5 md:py-2 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-[#E8E2D9] bg-white px-3.5 py-2 md:px-5 md:py-3 flex items-center justify-between gap-2 md:gap-3 shrink-0">
                <div className="min-w-0">
                  <span className="text-[9px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B] block leading-none">
                    {language === 'bn' ? 'অবশিষ্ট আয়ে জমা' : 'Adding to Remaining Income'}
                  </span>
                  <div className="font-mono font-bold text-base md:text-xl text-[#15803D] leading-none mt-0.5 md:mt-1">
                    +৳{formatNumber(Math.min(collectingDue.due_amount_bdt, Math.max(0, Math.round(Number(collectAmountInput) || 0))))}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5 md:gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCollectingDue(null)}
                    className="px-3 md:px-4 py-1.5 md:py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                  >
                    {t.cancelAction}
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 md:px-5 py-1.5 md:py-2 text-xs md:text-[13px] font-bold text-[#FAF8F5] bg-[#15803D] hover:bg-[#166534] rounded-xs shadow-xs cursor-pointer"
                  >
                    {t.confirmCollectionBtn}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 2: ADD NEW MANUAL DUE ENTRY (নতুন বাকি হিসাব) */}
      {isAddModalOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-fadeIn"
          onClick={e => {
            if (e.target === e.currentTarget) setIsAddModalOpen(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md md:max-w-[800px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-visible">
            <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2 md:px-5 md:py-3 shrink-0 bg-white rounded-t-sm">
              <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
                <div className="w-7 h-7 md:w-8.5 md:h-8.5 rounded-sm bg-[#2C241E] text-[#FAF8F5] flex items-center justify-center shrink-0">
                  <BookOpen className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#E2D4C3]" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight truncate">
                    {t.newDueModalTitle}
                  </h3>
                  <span className="hidden sm:block text-[10px] md:text-[11px] text-[#8C7A6B] mt-0.5 truncate">
                    {t.newDueModalSub}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs cursor-pointer shrink-0"
                aria-label={t.cancelAction}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateDueEntry} className="flex flex-col min-h-0 flex-1">
              <div className="p-2.5 md:p-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
                  {/* LEFT COLUMN: Customer Info + Catalog Selection + Item Summary & Qty */}
                  <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                    {/* Customer Name (with Special Customer dropdown) + Phone */}
                    <div className="grid grid-cols-2 gap-2 md:gap-3.5">
                      <div className="relative min-w-0">
                        <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] flex items-center justify-between mb-1 md:mb-1.5">
                          <span className="truncate">{t.customerNameLabel}</span>
                          {specialCustomers.length > 0 && (
                            <span className="text-[9px] md:text-[11px] font-normal text-[#92400E] inline-flex items-center gap-0.5 shrink-0">
                              <Crown className="w-2.5 h-2.5 md:w-3 md:h-3 text-[#D97706]" />
                              <span>{language === 'bn' ? 'বিশেষ' : 'Saved'}</span>
                            </span>
                          )}
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            required
                            value={newCustomerName}
                            onFocus={() => setIsCustomerDropdownOpen(true)}
                            onBlur={() => {
                              window.setTimeout(() => setIsCustomerDropdownOpen(false), 180);
                            }}
                            onChange={e => {
                              const val = e.target.value;
                              setNewCustomerName(val);
                              setIsCustomerDropdownOpen(true);
                              const matched = specialCustomers.find(
                                sc => sc.name.trim().toLowerCase() === val.trim().toLowerCase()
                              );
                              if (matched && matched.phone) {
                                setNewCustomerPhone(matched.phone);
                              }
                            }}
                            placeholder={t.customerNamePlaceholder}
                            autoComplete="off"
                            className="w-full pl-2.5 md:pl-3.5 pr-6 md:pr-8 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                          />
                          {specialCustomers.length > 0 && (
                            <button
                              type="button"
                              tabIndex={-1}
                              onMouseDown={e => {
                                e.preventDefault();
                                setIsCustomerDropdownOpen(prev => !prev);
                              }}
                              className="absolute right-1 md:right-1.5 top-1/2 -translate-y-1/2 p-1 text-[#8C7A6B] hover:text-[#1F1914] cursor-pointer"
                              title={
                                language === 'bn'
                                  ? 'সংরক্ষিত বিশেষ কাস্টমার তালিকা দেখুন'
                                  : 'Show saved Special Customers'
                              }
                            >
                              <ChevronDown
                                className={`w-3.5 h-3.5 md:w-4 md:h-4 transition-transform ${
                                  isCustomerDropdownOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                          )}

                          {isCustomerDropdownOpen && suggestedSpecialCustomers.length > 0 && (
                            <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-[#DDD3C4] rounded-xs shadow-lg max-h-48 overflow-y-auto divide-y divide-[#F0EBE1]">
                              {suggestedSpecialCustomers.map(sc => (
                                <button
                                  key={sc.id}
                                  type="button"
                                  onMouseDown={e => {
                                    e.preventDefault();
                                    setNewCustomerName(sc.name);
                                    if (sc.phone) {
                                      setNewCustomerPhone(sc.phone);
                                    }
                                    setIsCustomerDropdownOpen(false);
                                  }}
                                  className="w-full px-2.5 py-1.5 md:px-3 md:py-2 text-left hover:bg-[#FAF8F5] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <div className="min-w-0">
                                    <div className="text-xs md:text-sm font-semibold text-[#1F1914] truncate">
                                      {sc.name}
                                    </div>
                                    {sc.phone && (
                                      <div className="text-[10px] md:text-xs font-mono text-[#6B5E52] truncate">
                                        {sc.phone}
                                      </div>
                                    )}
                                  </div>
                                  <span className="text-[9px] md:text-[10px] font-semibold px-1.5 py-0.5 rounded-2xs bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A] shrink-0">
                                    {language === 'bn' ? 'বিশেষ' : 'VIP'}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block mb-1 md:mb-1.5 truncate">
                          {t.customerPhoneLabel}
                        </label>
                        <input
                          type="text"
                          value={newCustomerPhone}
                          onChange={e => setNewCustomerPhone(e.target.value)}
                          placeholder={t.customerPhonePlaceholder}
                          className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                        />
                      </div>
                    </div>

                    {/* Optional Catalog Select */}
                    <div className="pt-2 md:pt-4 border-t border-[#F2EFE9]">
                      <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                        {language === 'bn' ? 'ক্যাটালগ থেকে পোশাক বাছাই (ঐচ্ছিক)' : 'Select Catalog Item (Optional)'}
                      </label>
                      <select
                        value={selectedVariantId}
                        onChange={e => handleVariantSelect(e.target.value)}
                        className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      >
                        <option value="">{language === 'bn' ? '-- কাস্টম বিবরণ লিখুন --' : '-- Or type custom item below --'}</option>
                        {variants.map(v => {
                          const p = products.find(prod => prod.id === v.product_id);
                          const vUnit = getUnitForParentCategory(p?.parent_category);
                          return (
                            <option key={v.id} value={v.id} disabled={v.stock_quantity <= 0}>
                              {v.sku} · {p?.name || ''} ({v.size}/{v.color}) - ৳{v.price} [{formatUnitQuantity(v.stock_quantity, vUnit, language)} {language === 'bn' ? 'মজুত' : 'in stock'}]
                            </option>
                          );
                        })}
                      </select>
                      {addDueError && (
                        <div className="mt-1.5 px-2.5 py-1.5 rounded-xs bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11px] font-medium">
                          {addDueError}
                        </div>
                      )}
                    </div>

                    {/* Item Summary & Quantity */}
                    <div
                      className={`pt-2 md:pt-4 border-t border-[#F2EFE9] ${
                        selectedDueIsGauge ? 'space-y-2 md:space-y-3' : 'grid grid-cols-3 gap-2 md:gap-3'
                      }`}
                    >
                      <div className={selectedDueIsGauge ? 'min-w-0' : 'col-span-2 min-w-0'}>
                        <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                          {t.itemSummaryLabel}
                        </label>
                        <input
                          type="text"
                          required
                          value={newItemSummary}
                          onChange={e => setNewItemSummary(e.target.value)}
                          placeholder={t.itemSummaryPlaceholder}
                          className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                          {selectedDueIsGauge
                            ? language === 'bn'
                              ? 'পরিমাণ (গজ ও গিরা)'
                              : 'Qty (Gauge & Gira)'
                            : selectedVariantId
                              ? getUnitLabel(selectedDueUnit, language, true)
                              : t.pieces}
                        </label>
                        {selectedDueIsGauge ? (
                          <GaugeGiraInput
                            size="sm"
                            min={MIN_GAUGE_GIRA_STEP}
                            max={
                              selectedDueVariant && selectedDueVariant.stock_quantity > 0
                                ? selectedDueVariant.stock_quantity
                                : 99999
                            }
                            value={newQuantity}
                            onChange={val => {
                              const nextQty = roundStockQuantity(
                                Math.max(MIN_GAUGE_GIRA_STEP, val),
                                true
                              );
                              setNewQuantity(nextQty);
                              if (selectedVariantId) {
                                const v = variants.find(item => item.id === selectedVariantId);
                                if (v) {
                                  const nextBill = Math.round(v.price * nextQty);
                                  const prevBill = Number(newTotalBill) || 0;
                                  const prevDue = Number(newDueAmount) || 0;
                                  setNewTotalBill(String(nextBill));
                                  setNewPaidInputOverride(null);
                                  if (!newDueAmount || prevDue === prevBill) {
                                    setNewDueAmount(String(nextBill));
                                  }
                                }
                              }
                            }}
                          />
                        ) : (
                          <NumericInput
                            allowDecimal={false}
                            min={1}
                            value={newQuantity}
                            onValueChange={val => {
                              const nextQty = roundStockQuantity(Math.max(1, val), false);
                              setNewQuantity(nextQty);
                              if (selectedVariantId) {
                                const v = variants.find(item => item.id === selectedVariantId);
                                if (v) {
                                  const nextBill = Math.round(v.price * nextQty);
                                  const prevBill = Number(newTotalBill) || 0;
                                  const prevDue = Number(newDueAmount) || 0;
                                  setNewTotalBill(String(nextBill));
                                  setNewPaidInputOverride(null);
                                  if (!newDueAmount || prevDue === prevBill) {
                                    setNewDueAmount(String(nextBill));
                                  }
                                }
                              }
                            }}
                            className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* RIGHT COLUMN: Total Bill & Due + Paid Now & Remaining Due + Payment Method + Notes */}
                  <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                    {/* Total Bill & Due + Paid Now & Remaining Due */}
                    {(() => {
                      const billVal = Math.max(0, Math.round(Number(newTotalBill) || 0));
                      const { dueAmountBDT, paidAmountBDT, paidDisplayValue } = resolvePaymentSplit(billVal, {
                        dueInput: newDueAmount,
                        paidInputOverride: newPaidInputOverride,
                      });
                      return (
                        <div className="space-y-1.5 md:space-y-3">
                          <div className="grid grid-cols-2 gap-2 md:gap-3.5 items-end">
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1 mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px]">
                                <label
                                  htmlFor="new-due-total-bill-input"
                                  className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] whitespace-nowrap truncate"
                                >
                                  {t.totalBillInputLabel}
                                </label>
                              </div>
                              <div className="relative">
                                <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#8C7A6B]">
                                  ৳
                                </span>
                                <input
                                  id="new-due-total-bill-input"
                                  type="text"
                                  inputMode="numeric"
                                  required
                                  value={newTotalBill}
                                  onChange={e => {
                                    setNewPaidInputOverride(null);
                                    setNewTotalBill(sanitizeDigitsOnly(e.target.value));
                                  }}
                                  placeholder={language === 'bn' ? 'যেমন: ৫০০০' : 'e.g. 5000'}
                                  className="w-full pl-6 md:pl-8 pr-2 md:pr-3 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                                />
                              </div>
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1 mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px]">
                                <label
                                  htmlFor="new-due-amount-input"
                                  className="text-[11px] md:text-[13px] font-semibold text-[#C2410C] whitespace-nowrap truncate"
                                >
                                  {language === 'bn' ? 'বাকি (৳) *' : 'Due (৳) *'}
                                </label>
                                {billVal > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setNewPaidInputOverride(null);
                                      setNewDueAmount(String(billVal));
                                    }}
                                    className="px-1.5 md:px-2 py-0.5 md:py-1 text-[9px] md:text-[11px] font-semibold leading-none rounded-2xs bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#C2410C] border border-[#FDBA74] whitespace-nowrap transition-colors shrink-0 cursor-pointer"
                                  >
                                    {t.fullDueBtn}
                                  </button>
                                )}
                              </div>
                              <div className="relative">
                                <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#8C7A6B]">
                                  ৳
                                </span>
                                <input
                                  id="new-due-amount-input"
                                  type="text"
                                  inputMode="numeric"
                                  required
                                  value={newDueAmount}
                                  onChange={e => {
                                    const raw = sanitizeDigitsOnly(e.target.value);
                                    if (billVal > 0) {
                                      const nextSplit = applyDueInput(billVal, raw);
                                      setNewDueAmount(nextSplit.dueInput);
                                      setNewPaidInputOverride(nextSplit.paidInputOverride);
                                    } else {
                                      setNewPaidInputOverride(null);
                                      setNewDueAmount(raw);
                                    }
                                  }}
                                  placeholder={language === 'bn' ? 'যেমন: ২০০০' : 'e.g. 2000'}
                                  className={`w-full pl-6 md:pl-8 pr-2 md:pr-3 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold rounded-xs border focus:outline-none transition-colors ${
                                    dueAmountBDT > 0 || newDueAmount.trim() !== ''
                                      ? 'bg-[#FFF7ED] border-[#F97316] text-[#C2410C]'
                                      : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#1F1914] focus:border-[#2C241E]'
                                  }`}
                                />
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 md:gap-3.5 items-end">
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1 mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px]">
                                <label
                                  htmlFor="new-due-paid-now-input"
                                  className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] whitespace-nowrap truncate"
                                >
                                  {t.paidNowLabel}
                                </label>
                              </div>
                              <div className="relative">
                                <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#8C7A6B]">
                                  ৳
                                </span>
                                <input
                                  id="new-due-paid-now-input"
                                  type="text"
                                  inputMode="numeric"
                                  value={paidDisplayValue}
                                  onChange={e => {
                                    const nextSplit = applyPaidNowInput(billVal, e.target.value);
                                    setNewDueAmount(nextSplit.dueInput);
                                    setNewPaidInputOverride(nextSplit.paidInputOverride);
                                  }}
                                  onBlur={() => setNewPaidInputOverride(null)}
                                  placeholder="0"
                                  className={`w-full pl-6 md:pl-8 pr-2 md:pr-3 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold rounded-xs border focus:outline-none transition-colors tabular-nums ${
                                    paidAmountBDT > 0
                                      ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#15803D] focus:border-[#15803D]'
                                      : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#6B5E52] focus:border-[#2C241E]'
                                  }`}
                                />
                              </div>
                            </div>

                            <div className="min-w-0">
                              <span className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px] leading-tight truncate">
                                {t.remainingDueLabel}
                              </span>
                              <div
                                className={`w-full px-2.5 md:px-3 py-1.5 md:py-2.5 rounded-xs border font-mono font-bold text-xs md:text-base tabular-nums transition-colors ${
                                  dueAmountBDT > 0
                                    ? 'bg-[#FFF7ED] border-[#FDBA74] text-[#C2410C]'
                                    : 'bg-[#FAF8F5] border-[#EFE9DF] text-[#6B5E52]'
                                }`}
                              >
                                ৳{dueAmountBDT.toLocaleString()}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Payment Method */}
                    <div className="pt-2 md:pt-4 border-t border-[#F2EFE9]">
                      <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block mb-1 md:mb-2">
                        {t.paymentMethodLabel}
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 md:gap-2.5">
                        {(['CASH', 'BKASH', 'CARD'] as PaymentMethod[]).map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setNewPaymentMethod(m)}
                            className={`min-w-0 py-1.5 md:py-3 px-1.5 md:px-3 rounded-xs border text-[10.5px] md:text-[13px] font-semibold text-center leading-tight whitespace-normal break-words flex items-center justify-center transition-all cursor-pointer ${
                              newPaymentMethod === m
                                ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                                : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#43372E] hover:bg-[#EFE9DF]'
                            }`}
                          >
                            {m === 'CASH' ? t.paymentCash : m === 'BKASH' ? t.paymentMfs : t.paymentCard}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Optional Notes */}
                    <div className="pt-2 md:pt-4 border-t border-[#F2EFE9]">
                      <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                        {t.thNotes}
                      </label>
                      <input
                        type="text"
                        value={newNotes}
                        onChange={e => setNewNotes(e.target.value)}
                        placeholder={language === 'bn' ? 'যেমন: আগামী শুক্রবার পরিশোধ করবেন' : 'e.g. Promised settlement next week'}
                        className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-[#E8E2D9] bg-white px-3.5 py-2 md:px-5 md:py-3 flex items-center justify-end gap-2 md:gap-2.5 shrink-0 rounded-b-sm">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-3 md:px-4 py-1.5 md:py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                >
                  {t.cancelAction}
                </button>
                <button
                  type="submit"
                  className="px-4 md:px-5 py-1.5 md:py-2 text-xs md:text-[13px] font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer"
                >
                  {t.saveDueEntryBtn}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* 6. Simple Delete Confirmation Modal to prevent accidental deletion */}
      {deletingDue && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn no-print">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 sm:p-6 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#FEF2F2] border border-[#FCA5A5] flex items-center justify-center text-[#DC2626] shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-serif-luxury font-bold text-base sm:text-lg text-[#1F1914] truncate">
                  {t.deleteDueModalTitle}
                </h3>
                <p className="text-[11px] text-[#8C7A6B] font-mono mt-0.5 truncate">
                  {deletingDue.receipt_number} · {deletingDue.customer_name}
                </p>
              </div>
            </div>

            <div className="bg-[#FAF8F5] border border-[#F0EBE1] rounded-xs p-3 space-y-1.5 text-xs">
              <div className="flex justify-between items-center text-[#5A4D41]">
                <span>{language === 'bn' ? 'ক্রেতার নাম:' : 'Customer:'}</span>
                <span className="font-semibold text-[#1F1914]">{deletingDue.customer_name}</span>
              </div>
              <div className="flex justify-between items-center text-[#5A4D41]">
                <span>{language === 'bn' ? 'পোশাক / বিবরণ:' : 'Item:'}</span>
                <span className="font-medium text-[#1F1914] truncate max-w-[170px]">{deletingDue.product_name}</span>
              </div>
              <div className="flex justify-between items-center text-[#5A4D41]">
                <span>{language === 'bn' ? 'অবশিষ্ট বকেয়া:' : 'Remaining Due:'}</span>
                <span className="font-mono font-bold text-[#C2410C]">৳{formatNumber(deletingDue.due_amount_bdt)}</span>
              </div>
            </div>

            <p className="text-xs text-[#5A4D41] leading-relaxed">
              {t.deleteDueModalSub(deletingDue.customer_name, deletingDue.due_amount_bdt)}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F0EBE1]">
              <button
                type="button"
                onClick={() => setDeletingDue(null)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] transition-colors cursor-pointer"
              >
                {t.cancelDeleteDueBtn}
              </button>
              <button
                type="button"
                onClick={() => {
                  const customer = deletingDue.customer_name;
                  deleteDueRecord(deletingDue.id);
                  setDeletingDue(null);
                  showToast(t.dueRecordDeletedToast(customer));
                }}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-xs bg-[#DC2626] hover:bg-[#B91C1C] text-[#FAF8F5] transition-colors shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.confirmDeleteDueBtn}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 7. Owner-only Simple Edit Name / Phone Modal */}
      {isOwnerAdmin && editingDue && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-due-customer-modal-title"
        >
          <div className="bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm max-w-sm w-full shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EFEAE1] flex items-center justify-between bg-[#FAF8F5]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xs bg-[#2C241E] text-[#E2D4C3] flex items-center justify-center shrink-0">
                  <Edit3 className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="edit-due-customer-modal-title"
                    className="font-serif-luxury text-base font-bold text-[#1F1914] truncate"
                  >
                    {language === 'bn' ? 'ক্রেতার তথ্য সম্পাদনা' : 'Edit Customer Info'}
                  </h3>
                  <p className="text-[11px] font-mono text-[#8C7A6B] truncate">
                    {editingDue.receipt_number}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingDue(null);
                  setEditDueError(null);
                }}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDueEdit} className="p-4 space-y-3.5">
              {editDueError && (
                <div className="text-[11.5px] text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-xs px-3 py-2">
                  {editDueError}
                </div>
              )}

              <div>
                <label
                  htmlFor="edit-due-customer-name"
                  className="text-xs font-semibold text-[#2C241E] block mb-1"
                >
                  {language === 'bn' ? 'ক্রেতার নাম' : 'Customer Name'}
                </label>
                <input
                  id="edit-due-customer-name"
                  type="text"
                  autoFocus
                  value={editDueName}
                  onChange={e => {
                    setEditDueName(e.target.value);
                    if (editDueError) setEditDueError(null);
                  }}
                  placeholder={language === 'bn' ? 'যেমন: রফিকুল ইসলাম' : 'e.g. Rafiqul Islam'}
                  className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-due-customer-phone"
                  className="text-xs font-semibold text-[#2C241E] block mb-1"
                >
                  {language === 'bn' ? 'মোবাইল নম্বর' : 'Phone Number'}
                </label>
                <input
                  id="edit-due-customer-phone"
                  type="tel"
                  value={editDuePhone}
                  onChange={e => {
                    setEditDuePhone(e.target.value);
                    if (editDueError) setEditDueError(null);
                  }}
                  placeholder={language === 'bn' ? 'যেমন: 017XX-XXXXXX' : 'e.g. 017XX-XXXXXX'}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
              </div>

              <div className="pt-2 border-t border-[#EFEAE1] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingDue(null);
                    setEditDueError(null);
                  }}
                  className="px-3.5 py-1.5 text-xs font-semibold text-[#5C4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer transition-colors"
                >
                  {t.cancelAction}
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'সংরক্ষণ করুন' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      <SmsSenderModal
        isOpen={isSmsModalOpen}
        onClose={() => setIsSmsModalOpen(false)}
        source="dues"
        initialSelectedKey={smsInitialDueId}
        onPhonesRetained={count =>
          showToast(
            language === 'bn'
              ? `${toBanglaDigits(count)} জন ক্রেতার মোবাইল নম্বর বাকি খাতায় সংরক্ষণ করা হয়েছে।`
              : `Saved ${count} new customer mobile number${count > 1 ? 's' : ''} in Due Tracker.`
          )
        }
      />
    </div>
  );
};
