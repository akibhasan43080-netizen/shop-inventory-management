import React, { useState, useEffect, useId, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowLeftRight,
  Receipt,
  CheckCircle2,
  ShieldAlert,
  Minus,
  Plus,
  Search,
  ChevronRight,
  AlertTriangle,
  Wallet,
  User,
  FileText,
  Check,
  PackageCheck,
} from 'lucide-react';
import {
  SaleConfirmationItem,
  ParentCategory,
  PaymentMethod,
  Variant,
  Product,
  StockUnit,
} from '../types/inventory';
import { getParentCategoryLabel as resolveParentCategoryLabel } from '../utils/categories';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { formatVariantSpec } from '../utils/sku';
import { sanitizeDigitsOnly } from '../utils/banglaInput';
import {
  validateReturnAgainstBill,
  findEligibleReturnBillsForVariant,
  normalizeReceiptInput,
} from '../utils/securityGuards';
import { normalizeReceiptCode } from '../utils/ledger';
import { calculateExchangeFinancials } from '../utils/exchange';
import {
  formatUnitQuantity,
  getPerUnitSuffix,
  isGaugeParentCategory,
  MIN_GAUGE_GIRA_STEP,
  roundStockQuantity,
} from '../utils/units';

export interface ExchangeConfirmPayload {
  returnedVariantId: string;
  receiptNumber: string;
  returnQuantity: number;
  replacementVariantId: string;
  replacementQuantity: number;
  discountBDT: number;
  dueAmountBDT: number;
  paymentMethod: PaymentMethod;
  customerRef: string;
  specialCustomerId?: string;
  refundSurplusFromDrawer: boolean;
  optionalNotes: string;
}

interface ExchangeConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: SaleConfirmationItem | null;
  onConfirmExchange: (payload: ExchangeConfirmPayload) => void;
}

interface ReplacementOption {
  variant: Variant;
  product: Product;
  categoryName: string;
  isSameDesign: boolean;
  searchable: string;
}

export const ExchangeConfirmationModal: React.FC<ExchangeConfirmationModalProps> = ({
  isOpen,
  onClose,
  item,
  onConfirmExchange,
}) => {
  const { t, language, formatNumber } = useLanguage();
  const { isOwnerAdmin } = useAuth();
  const {
    logs,
    dues,
    variants,
    products,
    categories,
    specialCustomers,
    generalCustomerSales,
    lookupSaleLogsByReceiptAsync,
  } = useInventory();
  const titleId = useId();

  const [receiptInput, setReceiptInput] = useState<string>('');
  const [returnQuantity, setReturnQuantity] = useState<number>(1);
  const [selectedReplacementId, setSelectedReplacementId] = useState<string>('');
  const [replacementQuantity, setReplacementQuantity] = useState<number>(1);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [discountInput, setDiscountInput] = useState<string>('');
  const [dueInput, setDueInput] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [customerRef, setCustomerRef] = useState<string>('');
  const [selectedSpecialCustomerId, setSelectedSpecialCustomerId] = useState<string | undefined>(
    undefined
  );
  const [refundSurplusFromDrawer, setRefundSurplusFromDrawer] = useState<boolean>(true);
  const [optionalNotes, setOptionalNotes] = useState<string>('');
  const lastPrefilledBillRef = useRef<string | null>(null);

  // Reset form cleanly when opened
  useEffect(() => {
    if (isOpen && item) {
      lastPrefilledBillRef.current = null;
      setReceiptInput('');
      setReturnQuantity(1);
      setSelectedReplacementId('');
      setReplacementQuantity(1);
      setSearchQuery('');
      setDiscountInput('');
      setDueInput('');
      setPaymentMethod('CASH');
      setCustomerRef('');
      setSelectedSpecialCustomerId(undefined);
      setRefundSurplusFromDrawer(true);
      setOptionalNotes('');
    }
  }, [isOpen, item]);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // On-demand receipt lookup if receipt is older than live tail
  useEffect(() => {
    if (!isOpen) return;
    const cleanRec = normalizeReceiptInput(receiptInput);
    if (cleanRec.length < 6) return;
    const alreadyInMemory = logs.some(
      l => l.type === 'SALE' && normalizeReceiptCode(l.receipt_number) === cleanRec
    );
    if (alreadyInMemory) return;
    const timer = window.setTimeout(() => {
      void lookupSaleLogsByReceiptAsync(cleanRec);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isOpen, receiptInput, logs, lookupSaleLogsByReceiptAsync]);

  const returnedLiveVariant = useMemo(
    () => (item ? variants.find(v => v.id === item.variantId) : undefined),
    [variants, item]
  );

  // Recent 7-day eligible bills for the returned item
  const eligibleBills = useMemo(() => {
    if (!item) return [];
    return findEligibleReturnBillsForVariant(logs, item.variantId, item.sku, item.unitPrice);
  }, [logs, item]);

  // Validate entered receipt against sold item
  const billValidation = useMemo(() => {
    if (!item) return null;
    if (!receiptInput.trim()) {
      return { valid: false as const, reason: 'BILL_REQUIRED' as const };
    }
    return validateReturnAgainstBill({
      logs,
      variantId: item.variantId,
      sku: item.sku,
      receiptInput,
      requestedQuantity: returnQuantity,
      fallbackUnitPrice: item.unitPrice,
      allowExpired: isOwnerAdmin,
    });
  }, [logs, item, receiptInput, returnQuantity, isOwnerAdmin]);

  useEffect(() => {
    const remaining = billValidation?.remainingReturnableQuantity;
    if (remaining && remaining > 0 && returnQuantity > remaining) {
      setReturnQuantity(remaining);
    }
  }, [billValidation?.remainingReturnableQuantity, returnQuantity]);

  const isBillVerified = Boolean(billValidation?.valid);

  const normalizedVerifiedBill = useMemo(
    () => normalizeReceiptInput(billValidation?.receiptNumber || receiptInput),
    [billValidation?.receiptNumber, receiptInput]
  );

  // Auto-prefill customer info once per newly verified receipt
  useEffect(() => {
    if (!isBillVerified || !normalizedVerifiedBill) {
      lastPrefilledBillRef.current = null;
      return;
    }
    if (lastPrefilledBillRef.current === normalizedVerifiedBill) return;
    lastPrefilledBillRef.current = normalizedVerifiedBill;
    if (customerRef.trim()) return;

    const matchedDue = dues.find(
      d => normalizeReceiptCode(d.receipt_number) === normalizedVerifiedBill
    );
    if (matchedDue) {
      const ref = matchedDue.customer_phone
        ? `${matchedDue.customer_phone} · ${matchedDue.customer_name}`
        : matchedDue.customer_name;
      setCustomerRef(ref);
      return;
    }

    for (const sc of specialCustomers) {
      if (sc.transactions.some(tx => normalizeReceiptCode(tx.receipt_number) === normalizedVerifiedBill)) {
        setSelectedSpecialCustomerId(sc.id);
        setCustomerRef(sc.phone ? `${sc.phone} · ${sc.name}` : sc.name);
        return;
      }
    }

    const matchedGeneral = generalCustomerSales.find(
      g => normalizeReceiptCode(g.receipt_number) === normalizedVerifiedBill
    );
    if (matchedGeneral?.customer_ref) {
      setCustomerRef(matchedGeneral.customer_ref);
      return;
    }

    const matchedSaleLog = logs.find(
      l =>
        l.type === 'SALE' &&
        normalizeReceiptCode(l.receipt_number) === normalizedVerifiedBill &&
        l.customer_ref
    );
    if (matchedSaleLog?.customer_ref) {
      setCustomerRef(matchedSaleLog.customer_ref);
    }
  }, [
    isBillVerified,
    normalizedVerifiedBill,
    dues,
    specialCustomers,
    generalCustomerSales,
    logs,
    customerRef,
  ]);

  const linkedDue = useMemo(() => {
    if (!normalizedVerifiedBill) return null;
    return (
      dues.find(
        d =>
          normalizeReceiptCode(d.receipt_number) === normalizedVerifiedBill &&
          ((d.due_amount_bdt || 0) > 0 || (d.paid_amount_bdt || 0) > 0)
      ) || null
    );
  }, [dues, normalizedVerifiedBill]);

  const priorExchangeCreditBDT = useMemo(() => {
    if (!item || !normalizedVerifiedBill) return 0;
    return logs
      .filter(l => {
        if (l.type !== 'SALE') return false;
        if (normalizeReceiptCode(l.receipt_number) !== normalizedVerifiedBill) return false;
        const matchesItem = l.variant_id === item.variantId || l.sku === item.sku;
        return matchesItem && (l.exchange_credit_bdt || 0) > 0;
      })
      .reduce((sum, l) => sum + Math.max(0, Math.round(l.exchange_credit_bdt || 0)), 0);
  }, [logs, item, normalizedVerifiedBill]);

  // Build list of ALL existing in-stock variants (excluding the exact returned variant itself)
  const inStockOptions = useMemo<ReplacementOption[]>(() => {
    if (!item) return [];
    const prodMap = new Map(products.map(p => [p.id, p]));
    const catMap = new Map(categories.map(c => [c.id, c]));
    const returnedProductId = returnedLiveVariant?.product_id;

    const list: ReplacementOption[] = [];
    for (const v of variants) {
      if (v.id === item.variantId) continue;
      if ((v.stock_quantity || 0) <= 0) continue;
      const prod = prodMap.get(v.product_id);
      if (!prod) continue;
      const cat = catMap.get(prod.category_id);
      const categoryName = cat?.name || 'General';
      const isSameDesign = Boolean(returnedProductId && prod.id === returnedProductId);
      const searchable = [
        prod.name,
        prod.design_code,
        v.sku,
        v.size,
        v.color,
        categoryName,
        String(v.price),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      list.push({
        variant: v,
        product: prod,
        categoryName,
        isSameDesign,
        searchable,
      });
    }

    // Same-design variants first, then alphabetical by product name & size
    list.sort((a, b) => {
      if (a.isSameDesign !== b.isSameDesign) return a.isSameDesign ? -1 : 1;
      const nameCmp = a.product.name.localeCompare(b.product.name);
      if (nameCmp !== 0) return nameCmp;
      return a.variant.size.localeCompare(b.variant.size);
    });
    return list;
  }, [variants, products, categories, item, returnedLiveVariant]);

  const sameDesignOptions = useMemo(
    () => inStockOptions.filter(o => o.isSameDesign),
    [inStockOptions]
  );

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      // Show other designs (and same design if not already shown above) up to 24 compact rows
      return inStockOptions.slice(0, 30);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return inStockOptions
      .filter(opt => tokens.every(tok => opt.searchable.includes(tok)))
      .slice(0, 30);
  }, [inStockOptions, searchQuery]);

  const selectedReplacement = useMemo(
    () => inStockOptions.find(o => o.variant.id === selectedReplacementId) || null,
    [inStockOptions, selectedReplacementId]
  );

  if (!isOpen || !item) return null;

  const retIsGauge = item.unit === 'GAUGE' || isGaugeParentCategory(item.parentCategory);
  const retUnit: StockUnit = retIsGauge ? 'GAUGE' : 'PIECE';
  const retMinQty = retIsGauge ? MIN_GAUGE_GIRA_STEP : 1;

  const repIsGauge = selectedReplacement
    ? isGaugeParentCategory(selectedReplacement.product.parent_category)
    : false;
  const repUnit: StockUnit = repIsGauge ? 'GAUGE' : 'PIECE';
  const repMinQty = repIsGauge ? MIN_GAUGE_GIRA_STEP : 1;

  const maxReturnQty = billValidation?.remainingReturnableQuantity
    ? roundStockQuantity(billValidation.remainingReturnableQuantity, retIsGauge)
    : 1;
  const clampedReturnQty = roundStockQuantity(
    Math.min(Math.max(retMinQty, returnQuantity), Math.max(retMinQty, maxReturnQty)),
    retIsGauge
  );
  const unitCreditBDT = billValidation?.unitPaidBDT ?? item.unitPrice;
  const liveCurrentStock = returnedLiveVariant?.stock_quantity ?? item.currentStock;
  const stockAfterRestock = roundStockQuantity(liveCurrentStock + clampedReturnQty, retIsGauge);

  const maxReplacementQty = selectedReplacement
    ? Math.max(repMinQty, roundStockQuantity(selectedReplacement.variant.stock_quantity, repIsGauge))
    : 1;
  const clampedReplacementQty = roundStockQuantity(
    Math.min(Math.max(repMinQty, replacementQuantity), maxReplacementQty),
    repIsGauge
  );

  const parsedDiscountBDT = Math.max(0, parseInt(discountInput || '0', 10) || 0);
  const parsedDueBDT = Math.max(0, parseInt(dueInput || '0', 10) || 0);

  const financials = calculateExchangeFinancials({
    returnedUnitCreditBDT: unitCreditBDT,
    returnQuantity: clampedReturnQty,
    returnedUnit: retUnit,
    replacementUnitPriceBDT: selectedReplacement ? selectedReplacement.variant.price : 0,
    replacementQuantity: clampedReplacementQty,
    replacementUnit: repUnit,
    discountInputBDT: parsedDiscountBDT,
    dueInputBDT: parsedDueBDT,
    refundSurplusFromDrawer,
    isOwnerAdmin,
    linkedDue,
    priorExchangeCreditBDT,
  });

  const dueRequiresCustomer = financials.safeDueBDT > 0 && customerRef.trim().length === 0;
  const canConfirm =
    isBillVerified &&
    Boolean(selectedReplacement) &&
    !dueRequiresCustomer;

  const getParentCategoryLabel = (cat: ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  const getBillErrorText = () => {
    switch (billValidation?.reason) {
      case 'BILL_NOT_FOUND':
        return t.returnBillNotFound;
      case 'SKU_MISMATCH':
        return language === 'bn'
          ? 'এই বিল নম্বরে স্ক্যান করা পণ্যটির বিক্রয় রেকর্ড নেই।'
          : 'This bill does not contain a sale for this garment SKU.';
      case 'BILL_EXPIRED':
        return isOwnerAdmin
          ? language === 'bn'
            ? `৭ দিনের বেশি পুরনো বিল (${formatNumber(billValidation.daysSinceSale || 0)} দিন) — মালিক অনুমোদনে এক্সচেঞ্জ করা যাবে।`
            : `Bill is ${billValidation.daysSinceSale || 0} days old — Owner override enabled.`
          : t.returnBillExpired;
      case 'ALREADY_RETURNED':
        return t.returnBillAlreadyReturned;
      case 'QTY_EXCEEDS_REMAINING':
        return language === 'bn'
          ? `এই বিলে সর্বোচ্চ ${formatUnitQuantity(billValidation.remainingReturnableQuantity || 0, retUnit, language)} এক্সচেঞ্জযোগ্য।`
          : `Only ${formatUnitQuantity(billValidation.remainingReturnableQuantity || 0, retUnit, language)} remaining on this bill.`;
      default:
        return language === 'bn'
          ? 'এক্সচেঞ্জ যাচাই করতে বিক্রয়ের রসিদ নম্বর (#REC-XXXXXX) লিখুন বা নিচের বিল থেকে নির্বাচন করুন।'
          : 'Enter the original receipt #REC-XXXXXX or tap a recent 7-day bill below.';
    }
  };

  const handleSelectReplacement = (opt: ReplacementOption) => {
    const optIsGauge = isGaugeParentCategory(opt.product.parent_category);
    const optMin = optIsGauge ? MIN_GAUGE_GIRA_STEP : 1;
    const optMax = Math.max(optMin, roundStockQuantity(opt.variant.stock_quantity, optIsGauge));
    setSelectedReplacementId(opt.variant.id);
    setReplacementQuantity(
      Math.max(optMin, Math.min(roundStockQuantity(clampedReturnQty, optIsGauge), optMax))
    );
    setDiscountInput('');
    setDueInput('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm || !selectedReplacement) return;
    onConfirmExchange({
      returnedVariantId: item.variantId,
      receiptNumber: normalizedVerifiedBill,
      returnQuantity: clampedReturnQty,
      replacementVariantId: selectedReplacement.variant.id,
      replacementQuantity: clampedReplacementQty,
      discountBDT: financials.safeDiscountBDT,
      dueAmountBDT: financials.safeDueBDT,
      paymentMethod,
      customerRef: customerRef.trim(),
      specialCustomerId: selectedSpecialCustomerId,
      refundSurplusFromDrawer,
      optionalNotes: optionalNotes.trim(),
    });
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-fadeIn no-print"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-lg md:max-w-[920px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2.5 md:px-5 md:py-3 bg-[#FAF8F5] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-sm bg-[#1E3A8A] text-[#FAF8F5] flex items-center justify-center shadow-xs shrink-0">
              <ArrowLeftRight className="w-4 h-4 text-[#BFDBFE]" />
            </div>
            <div className="min-w-0">
              <span className="text-[9.5px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#1D4ED8] block leading-none">
                {t.exchangeModalKicker}
              </span>
              <h2
                id={titleId}
                className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight mt-0.5 truncate"
              >
                {t.exchangeModalTitle}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] p-1.5 rounded-xs transition-colors cursor-pointer flex items-center justify-center shrink-0"
            aria-label={t.dismiss}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <div className="p-2.5 md:p-4 overflow-y-auto flex-1">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
              {/* LEFT COLUMN (5 cols): Returned Sold Garment + #REC-XXXXXX Verification */}
              <div className="md:col-span-5 bg-white border border-[#E8E2D9] rounded-xs p-3 md:p-3.5 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#9A3412]">
                    {language === 'bn' ? '১. ফেরত আসা বিক্রিত পণ্য (রিস্টক)' : '1. Returned Sold Item (Restock)'}
                  </span>
                  <span className="font-mono text-[10.5px] font-bold bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0] px-1.5 py-0.5 rounded-2xs">
                    +{formatUnitQuantity(clampedReturnQty, retUnit, language)}
                  </span>
                </div>

                {/* Returned Garment Summary */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#8C7A6B]">
                    <div className="flex items-center gap-1 min-w-0 truncate">
                      <span className="font-semibold text-[#2C241E]">
                        {getParentCategoryLabel(item.parentCategory)}
                      </span>
                      <ChevronRight className="w-3 h-3 shrink-0 text-[#B8A99B]" />
                      <span className="truncate">{item.categoryName}</span>
                    </div>
                    <span className="font-mono font-semibold text-[#1F1914] bg-[#F5F1EA] border border-[#E5DDCF] px-1.5 py-0.5 rounded-2xs shrink-0">
                      {item.sku}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#F2EFE9]">
                    <div className="min-w-0">
                      <h3 className="font-serif-luxury text-sm md:text-base font-bold text-[#1F1914] leading-tight truncate">
                        {item.productName}
                      </h3>
                      <span className="text-[11px] text-[#6B5E52] font-medium block mt-0.5 truncate">
                        {formatVariantSpec(item.size, item.color, ' · ')}
                      </span>
                    </div>
                    <div className="font-mono font-bold text-sm md:text-base text-[#1F1914] shrink-0">
                      <BdtPrice amount={unitCreditBDT} iconClassName="w-3 h-3.5" />
                    </div>
                  </div>
                </div>

                {/* Bill Verification (#REC-XXXXXX) */}
                <div className="pt-2.5 border-t border-[#F2EFE9] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="exchange-receipt-input"
                      className="text-xs font-semibold text-[#2C241E] flex items-center gap-1.5 min-w-0"
                    >
                      <Receipt className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                      <span className="truncate">
                        {language === 'bn' ? 'রসিদ নম্বর (#REC-XXXXXX)' : 'Receipt # (#REC-XXXXXX)'}
                        <span className="text-[#DC2626] ml-0.5">*</span>
                      </span>
                    </label>
                    {isBillVerified && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] px-1.5 py-0.5 rounded-2xs shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>
                          {billValidation?.isExpiredBill
                            ? language === 'bn'
                              ? 'যাচাইকৃত (৭+ দিন)'
                              : 'Verified (>7d)'
                            : language === 'bn'
                              ? 'যাচাইকৃত'
                              : 'Verified'}
                        </span>
                      </span>
                    )}
                  </div>

                  <input
                    id="exchange-receipt-input"
                    data-testid="exchange-receipt-input"
                    type="text"
                    value={receiptInput}
                    onChange={e => setReceiptInput(e.target.value.toUpperCase())}
                    required
                    placeholder={t.returnBillPlaceholder}
                    className={`w-full px-3 py-2 text-xs md:text-sm font-mono font-semibold rounded-xs border focus:outline-none transition-colors ${
                      isBillVerified
                        ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#166534]'
                        : receiptInput.trim()
                          ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                          : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#1F1914] focus:border-[#1E3A8A]'
                    }`}
                  />

                  {/* Quick-tap recent 7-day eligible bills */}
                  {eligibleBills.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                      <span className="text-[10px] text-[#8C7A6B] font-medium shrink-0">
                        {language === 'bn' ? '৭ দিনের বিল:' : '7d bills:'}
                      </span>
                      {eligibleBills.map(b => {
                        const active = normalizedVerifiedBill === b.receiptNumber;
                        return (
                          <button
                            key={b.receiptNumber}
                            type="button"
                            onClick={() => {
                              setReceiptInput(b.receiptNumber);
                              if (returnQuantity > b.remainingReturnableQuantity) {
                                setReturnQuantity(b.remainingReturnableQuantity);
                              }
                            }}
                            className={`px-2 py-1 text-[10.5px] font-mono font-semibold rounded-2xs border transition-colors cursor-pointer shrink-0 ${
                              active
                                ? 'bg-[#1E3A8A] text-[#FAF8F5] border-[#1E3A8A]'
                                : 'bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#43372E] border-[#DDD3C4]'
                            }`}
                          >
                            #{b.receiptNumber} ({formatUnitQuantity(b.remainingReturnableQuantity, retUnit, language)})
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Validation Notice */}
                  {isBillVerified ? (
                    <div className="text-[11px] text-[#166534] bg-[#F0FDF4] border border-[#BBF7D0] px-2.5 py-2 rounded-xs flex items-center justify-between gap-2">
                      <span>
                        {language === 'bn'
                          ? `বৈধ বিক্রয় · এক্সচেঞ্জযোগ্য: ${formatUnitQuantity(billValidation?.remainingReturnableQuantity || clampedReturnQty, retUnit, language)}`
                          : `Verified · Eligible: ${formatUnitQuantity(billValidation?.remainingReturnableQuantity || clampedReturnQty, retUnit, language)}`}
                      </span>
                      <span className="font-mono font-bold shrink-0">
                        ৳{formatNumber(unitCreditBDT)}{getPerUnitSuffix(retUnit, language)}
                      </span>
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] px-2.5 py-2 rounded-xs flex items-start gap-1.5 leading-snug">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#DC2626]" />
                      <span>{getBillErrorText()}</span>
                    </div>
                  )}
                </div>

                {/* Return Quantity + Restock Preview */}
                <div className="pt-2.5 border-t border-[#F2EFE9] flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-[#2C241E] block leading-tight">
                      {retIsGauge
                        ? language === 'bn'
                          ? 'ফেরত পরিমাণ (গজ ও গিরা)'
                          : 'Return Qty (Gauge & Gira)'
                        : language === 'bn'
                          ? 'ফেরত পরিমাণ'
                          : 'Return Qty'}
                    </span>
                    <span className="text-[10.5px] text-[#6B5E52] font-mono block mt-0.5">
                      {language === 'bn' ? 'স্টক রিস্টক:' : 'Restock:'}{' '}
                      {formatUnitQuantity(liveCurrentStock, retUnit, language)} →{' '}
                      <strong className="text-[#15803D]">
                        {formatUnitQuantity(stockAfterRestock, retUnit, language)}
                      </strong>
                    </span>
                  </div>

                  {retIsGauge ? (
                    <GaugeGiraInput
                      size="sm"
                      min={retMinQty}
                      max={Math.max(retMinQty, maxReturnQty)}
                      value={clampedReturnQty}
                      onChange={val =>
                        setReturnQuantity(
                          Math.min(maxReturnQty, Math.max(retMinQty, roundStockQuantity(val, true)))
                        )
                      }
                      data-testid="exchange-return-gauge-gira-input"
                    />
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setReturnQuantity(q =>
                            Math.max(retMinQty, roundStockQuantity(q - 1, false))
                          )
                        }
                        disabled={clampedReturnQty <= retMinQty}
                        className="w-8 h-8 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        aria-label="Decrease return quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <NumericInput
                        allowDecimal={false}
                        min={retMinQty}
                        max={Math.max(retMinQty, maxReturnQty)}
                        value={clampedReturnQty}
                        onValueChange={val =>
                          setReturnQuantity(
                            Math.min(maxReturnQty, Math.max(retMinQty, roundStockQuantity(val, false)))
                          )
                        }
                        className="w-14 h-8 text-center font-mono font-bold text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#1E3A8A]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setReturnQuantity(q => Math.min(maxReturnQty, roundStockQuantity(q + 1, false)))
                        }
                        disabled={clampedReturnQty >= maxReturnQty}
                        className="w-8 h-8 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        aria-label="Increase return quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN (7 cols): Replacement In-Stock Picker + Simple Discount & Due */}
              <div className="md:col-span-7 bg-white border border-[#E8E2D9] rounded-xs p-3 md:p-3.5 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#1E3A8A]">
                    {language === 'bn'
                      ? '২. নতুন পণ্য নির্বাচন (বিদ্যমান স্টক থেকে)'
                      : '2. Select Replacement (Existing Stock)'}
                  </span>
                  <span className="text-[10.5px] font-mono text-[#6B5E52]">
                    {language === 'bn'
                      ? `${formatNumber(inStockOptions.length)} টি স্টকে আছে`
                      : `${inStockOptions.length} in stock`}
                  </span>
                </div>

                {/* Selected Replacement Card OR Picker */}
                {selectedReplacement ? (
                  <div className="bg-[#EFF6FF] border border-[#93C5FD] rounded-xs p-2.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <PackageCheck className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                          <span className="font-serif-luxury font-bold text-sm text-[#1F1914] truncate">
                            {selectedReplacement.product.name}
                          </span>
                          <span className="text-[10px] font-mono bg-white border border-[#BFDBFE] text-[#1E3A8A] px-1.5 py-0.5 rounded-2xs">
                            {selectedReplacement.variant.sku}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#1E3A8A] mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">
                            {formatVariantSpec(
                              selectedReplacement.variant.size,
                              selectedReplacement.variant.color,
                              ' · '
                            )}
                          </span>
                          <span>·</span>
                          <span className="font-mono">
                            ৳{formatNumber(selectedReplacement.variant.price)}{getPerUnitSuffix(repUnit, language)}
                          </span>
                          <span>·</span>
                          <span className="font-mono">
                            {language === 'bn' ? 'স্টক:' : 'Stock:'}{' '}
                            {formatUnitQuantity(selectedReplacement.variant.stock_quantity, repUnit, language)} →{' '}
                            <strong>
                              {formatUnitQuantity(
                                Math.max(
                                  0,
                                  roundStockQuantity(
                                    selectedReplacement.variant.stock_quantity - clampedReplacementQty,
                                    repIsGauge
                                  )
                                ),
                                repUnit,
                                language
                              )}
                            </strong>
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedReplacementId('')}
                        className="px-2 py-1 text-[10.5px] font-semibold bg-white hover:bg-[#DBEAFE] text-[#1E3A8A] border border-[#93C5FD] rounded-2xs cursor-pointer shrink-0"
                      >
                        {language === 'bn' ? 'পরিবর্তন' : 'Change'}
                      </button>
                    </div>

                    {/* Replacement Quantity Stepper */}
                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-[#BFDBFE]/70">
                      <span className="text-[11px] font-semibold text-[#1E3A8A]">
                        {repIsGauge
                          ? language === 'bn'
                            ? 'নতুন পণ্যের পরিমাণ (গজ ও গিরা)'
                            : 'Replacement Qty (Gauge & Gira)'
                          : language === 'bn'
                            ? 'নতুন পণ্যের পরিমাণ'
                            : 'Replacement Quantity'}
                      </span>
                      {repIsGauge ? (
                        <GaugeGiraInput
                          size="sm"
                          theme="blue"
                          min={repMinQty}
                          max={maxReplacementQty}
                          value={clampedReplacementQty}
                          onChange={val =>
                            setReplacementQuantity(
                              Math.min(maxReplacementQty, Math.max(repMinQty, roundStockQuantity(val, true)))
                            )
                          }
                          data-testid="exchange-replacement-gauge-gira-input"
                        />
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setReplacementQuantity(q =>
                                Math.max(repMinQty, roundStockQuantity(q - 1, false))
                              )
                            }
                            disabled={clampedReplacementQty <= repMinQty}
                            className="w-7 h-7 rounded-xs bg-white border border-[#93C5FD] text-[#1E3A8A] hover:bg-[#DBEAFE] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                            aria-label="Decrease replacement quantity"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <NumericInput
                            allowDecimal={false}
                            min={repMinQty}
                            max={maxReplacementQty}
                            value={clampedReplacementQty}
                            onValueChange={val =>
                              setReplacementQuantity(
                                Math.min(maxReplacementQty, Math.max(repMinQty, roundStockQuantity(val, false)))
                              )
                            }
                            className="w-14 h-7 text-center font-mono font-bold text-xs bg-white border border-[#93C5FD] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#1E3A8A]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setReplacementQuantity(q =>
                                Math.min(maxReplacementQty, roundStockQuantity(q + 1, false))
                              )
                            }
                            disabled={clampedReplacementQty >= maxReplacementQty}
                            className="w-7 h-7 rounded-xs bg-white border border-[#93C5FD] text-[#1E3A8A] hover:bg-[#DBEAFE] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                            aria-label="Increase replacement quantity"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {/* Quick-Pick: Same Product Design (Different Size / Color) */}
                    {sameDesignOptions.length > 0 && (
                      <div className="space-y-1.5">
                        <span className="text-[10.5px] font-semibold text-[#644A32] block">
                          {language === 'bn'
                            ? 'একই ডিজাইনের অন্য সাইজ/রঙ (দ্রুত নির্বাচন):'
                            : 'Same Design — Other Size / Color (Quick Pick):'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {sameDesignOptions.slice(0, 8).map(opt => {
                            const optUnit: StockUnit = isGaugeParentCategory(opt.product.parent_category)
                              ? 'GAUGE'
                              : 'PIECE';
                            return (
                              <button
                                key={opt.variant.id}
                                type="button"
                                onClick={() => handleSelectReplacement(opt)}
                                className="px-2.5 py-1.5 text-[11px] bg-[#FAF8F5] hover:bg-[#EFF6FF] border border-[#DDD3C4] hover:border-[#93C5FD] text-[#1F1914] rounded-xs transition-colors cursor-pointer flex items-center gap-1.5"
                              >
                                <span className="font-bold">
                                  {formatVariantSpec(opt.variant.size, opt.variant.color, ' · ')}
                                </span>
                                <span className="font-mono text-[10px] text-[#15803D]">
                                  ({formatUnitQuantity(opt.variant.stock_quantity, optUnit, language)})
                                </span>
                                <span className="font-mono text-[10px] text-[#6B5E52]">
                                  ৳{formatNumber(opt.variant.price)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Search Any Existing In-Stock Product Design */}
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          data-testid="exchange-replacement-search"
                          value={searchQuery}
                          onChange={e => setSearchQuery(e.target.value)}
                          placeholder={
                            language === 'bn'
                              ? 'অন্য যেকোনো ডিজাইন, SKU, সাইজ বা রঙ দিয়ে খুঁজুন...'
                              : 'Search any in-stock design, SKU, size, or color...'
                          }
                          className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] focus:border-[#1E3A8A] rounded-xs text-[#1F1914] focus:outline-none"
                        />
                      </div>

                      <div className="border border-[#E8E2D9] rounded-xs max-h-[155px] overflow-y-auto divide-y divide-[#F2EFE9]">
                        {filteredOptions.length === 0 ? (
                          <div className="py-5 text-center text-xs text-[#8C7A6B]">
                            {language === 'bn'
                              ? 'স্টকে এমন কোনো পণ্য পাওয়া যায়নি।'
                              : 'No matching in-stock garment found.'}
                          </div>
                        ) : (
                          filteredOptions.map(opt => {
                            const optUnit: StockUnit = isGaugeParentCategory(opt.product.parent_category)
                              ? 'GAUGE'
                              : 'PIECE';
                            return (
                              <button
                                key={opt.variant.id}
                                type="button"
                                data-testid={`exchange-option-${opt.variant.sku}`}
                                onClick={() => handleSelectReplacement(opt)}
                                className="w-full px-2.5 py-2 text-left hover:bg-[#EFF6FF] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-[#1F1914] truncate flex items-center gap-1.5">
                                    <span className="truncate">{opt.product.name}</span>
                                    {opt.isSameDesign && (
                                      <span className="text-[9.5px] font-semibold px-1 py-0.2 bg-[#FEF3C7] text-[#92400E] rounded-2xs shrink-0">
                                        {language === 'bn' ? 'একই ডিজাইন' : 'Same Design'}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10.5px] text-[#6B5E52] font-mono truncate">
                                    {formatVariantSpec(opt.variant.size, opt.variant.color, ' · ')} ·{' '}
                                    {opt.variant.sku}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-xs font-mono font-bold text-[#1F1914]">
                                    ৳{formatNumber(opt.variant.price)}{optUnit === 'GAUGE' ? getPerUnitSuffix('GAUGE', language) : ''}
                                  </div>
                                  <div className="text-[10px] font-mono text-[#15803D]">
                                    {formatUnitQuantity(opt.variant.stock_quantity, optUnit, language)}
                                  </div>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Simple Discount & Due Inputs */}
                <div className="pt-2.5 border-t border-[#F2EFE9] space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    {/* Discount Input */}
                    <div>
                      <label
                        htmlFor="exchange-discount-input"
                        className="text-[11px] font-semibold text-[#2C241E] block mb-1"
                      >
                        {language === 'bn' ? 'ডিসকাউন্ট / ছাড় (৳)' : 'Discount (৳)'}
                      </label>
                      <input
                        id="exchange-discount-input"
                        data-testid="exchange-discount-input"
                        type="text"
                        inputMode="numeric"
                        value={discountInput}
                        disabled={!selectedReplacement}
                        onChange={e => {
                          const raw = sanitizeDigitsOnly(e.target.value, 6);
                          if (!raw) {
                            setDiscountInput('');
                            return;
                          }
                          const num = Math.min(
                            financials.replacementGrossBDT,
                            Math.max(0, parseInt(raw, 10) || 0)
                          );
                          setDiscountInput(String(num));
                        }}
                        placeholder="0"
                        className="w-full px-2.5 py-1.5 text-xs font-mono font-bold rounded-xs border focus:outline-none disabled:opacity-45 bg-[#FAF8F5] border-[#DDD3C4] focus:border-[#1E3A8A] text-[#1F1914]"
                      />
                    </div>

                    {/* Due Input */}
                    <div>
                      <label
                        htmlFor="exchange-due-input"
                        className="text-[11px] font-semibold text-[#2C241E] block mb-1"
                      >
                        {language === 'bn' ? 'বাকি (৳)' : 'Due (৳)'}
                      </label>
                      <input
                        id="exchange-due-input"
                        data-testid="exchange-due-input"
                        type="text"
                        inputMode="numeric"
                        value={financials.outcome === 'UPGRADE' ? dueInput : ''}
                        disabled={!selectedReplacement || financials.outcome !== 'UPGRADE'}
                        onChange={e => {
                          const raw = sanitizeDigitsOnly(e.target.value, 6);
                          if (!raw) {
                            setDueInput('');
                            return;
                          }
                          const num = Math.min(
                            financials.payableDifferenceBDT,
                            Math.max(0, parseInt(raw, 10) || 0)
                          );
                          setDueInput(String(num));
                        }}
                        placeholder={
                          financials.outcome === 'UPGRADE'
                            ? `0 – ${financials.payableDifferenceBDT}`
                            : '0'
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-[#FAF8F5] border border-[#DDD3C4] focus:border-[#1E3A8A] rounded-xs text-[#1F1914] focus:outline-none disabled:opacity-45"
                      />
                      {selectedReplacement && financials.outcome === 'UPGRADE' && (
                        <span className="text-[10px] font-mono text-[#15803D] block mt-0.5">
                          {language === 'bn'
                            ? `এখন জমা: ৳${formatNumber(financials.paidNowBDT)}`
                            : `Paid now: ৳${formatNumber(financials.paidNowBDT)}`}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Upgrade Payment Method + Customer Ref (required if Due > 0) */}
                  {selectedReplacement && financials.outcome === 'UPGRADE' && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        {(['CASH', 'BKASH', 'CARD'] as PaymentMethod[]).map(method => {
                          const active = paymentMethod === method;
                          const label =
                            method === 'CASH'
                              ? language === 'bn'
                                ? 'নগদ'
                                : 'Cash'
                              : method === 'BKASH'
                                ? language === 'bn'
                                  ? 'বিকাশ/নগদ'
                                  : 'bKash/MFS'
                                : language === 'bn'
                                  ? 'কার্ড/অনলাইন'
                                  : 'Card/Online';
                          return (
                            <button
                              key={method}
                              type="button"
                              onClick={() => setPaymentMethod(method)}
                              className={`flex-1 py-1.5 px-2 text-[11px] font-semibold rounded-xs border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                                  : 'bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#43372E] border-[#DDD3C4]'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>

                      <div>
                        <label
                          htmlFor="exchange-customer-input"
                          className="text-[11px] font-semibold text-[#2C241E] flex items-center gap-1 mb-1"
                        >
                          <User className="w-3 h-3 text-[#644A32]" />
                          <span>
                            {language === 'bn'
                              ? 'ক্রেতার নাম ও মোবাইল'
                              : 'Customer Name & Phone'}
                            {financials.safeDueBDT > 0 ? (
                              <span className="text-[#DC2626] ml-0.5">*</span>
                            ) : (
                              <span className="text-[#8C7A6B] font-normal ml-1">
                                ({language === 'bn' ? 'ঐচ্ছিক' : 'Optional'})
                              </span>
                            )}
                          </span>
                        </label>
                        <input
                          id="exchange-customer-input"
                          data-testid="exchange-customer-input"
                          type="text"
                          value={customerRef}
                          required={financials.safeDueBDT > 0}
                          onChange={e => {
                            setCustomerRef(e.target.value);
                            setSelectedSpecialCustomerId(undefined);
                          }}
                          placeholder={
                            language === 'bn'
                              ? 'যেমন: 017XXXXXXXX · রহিম'
                              : 'e.g. 017XXXXXXXX · Rahim'
                          }
                          className={`w-full px-2.5 py-1.5 text-xs rounded-xs border focus:outline-none ${
                            dueRequiresCustomer
                              ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                              : 'bg-[#FAF8F5] border-[#DDD3C4] focus:border-[#1E3A8A] text-[#1F1914]'
                          }`}
                        />
                      </div>
                    </div>
                  )}

                  {/* Downgrade Surplus Refund Option */}
                  {selectedReplacement && financials.outcome === 'DOWNGRADE' && (
                    <div className="p-2.5 bg-[#FFF7ED] border border-[#FED7AA] rounded-xs space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#9A3412]">
                        <span className="flex items-center gap-1.5">
                          <Wallet className="w-3.5 h-3.5" />
                          <span>
                            {language === 'bn'
                              ? 'নতুন পণ্য কম দামের — উদ্বৃত্ত ক্রেডিট'
                              : 'Lower-priced item — Surplus Credit'}
                          </span>
                        </span>
                        <span className="font-mono font-bold">
                          ৳{formatNumber(financials.surplusCreditBDT)}
                        </span>
                      </div>

                      {financials.surplusDueWaivedBDT > 0 && (
                        <p className="text-[11px] text-[#1D4ED8] font-medium">
                          {language === 'bn'
                            ? `মূল বিলের বাকি থেকে স্বয়ংক্রিয়ভাবে ৳${formatNumber(financials.surplusDueWaivedBDT)} মওকুফ হবে।`
                            : `৳${formatNumber(financials.surplusDueWaivedBDT)} will offset open due on original bill.`}
                        </p>
                      )}

                      {financials.maxSafeCashRefundBDT > 0 && (
                        <label className="flex items-center gap-2 text-[11px] text-[#7C2D12] cursor-pointer select-none pt-0.5">
                          <input
                            type="checkbox"
                            checked={refundSurplusFromDrawer}
                            onChange={e => setRefundSurplusFromDrawer(e.target.checked)}
                            className="rounded-2xs accent-[#1E3A8A]"
                          />
                          <span>
                            {language === 'bn'
                              ? `ক্যাশ ড্রয়ার থেকে ৳${formatNumber(financials.actualCashRefundBDT || financials.maxSafeCashRefundBDT)} নগদ ফেরত দিন`
                              : `Refund ৳${formatNumber(financials.actualCashRefundBDT || financials.maxSafeCashRefundBDT)} cash from drawer`}
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Optional Note */}
                  <div>
                    <label
                      htmlFor="exchange-notes-input"
                      className="text-[11px] font-semibold text-[#6B5E52] flex items-center gap-1 mb-1"
                    >
                      <FileText className="w-3 h-3" />
                      <span>{language === 'bn' ? 'এক্সচেঞ্জ নোট (ঐচ্ছিক)' : 'Exchange Note (Optional)'}</span>
                    </label>
                    <input
                      id="exchange-notes-input"
                      type="text"
                      value={optionalNotes}
                      onChange={e => setOptionalNotes(e.target.value)}
                      placeholder={
                        language === 'bn'
                          ? 'যেমন: সাইজ ফিট না হওয়ায় বড় সাইজ নিয়েছেন'
                          : 'e.g. Swapped for larger size fit'
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-[#FAF8F5] border border-[#DDD3C4] focus:border-[#1E3A8A] rounded-xs text-[#1F1914] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Footer Financial Summary & Action Bar */}
          <div className="border-t border-[#E8E2D9] bg-[#FFFFFF] px-3.5 py-2.5 md:px-5 md:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <div>
                <span className="text-[10.5px] text-[#8C7A6B] mr-1">
                  {language === 'bn' ? 'ফেরত ক্রেডিট:' : 'Credit:'}
                </span>
                <strong className="font-mono text-[#15803D]">
                  ৳{formatNumber(financials.returnedCreditBDT)}
                </strong>
              </div>

              {selectedReplacement && (
                <>
                  <span className="text-[#DDD3C4]">|</span>
                  <div>
                    <span className="text-[10.5px] text-[#8C7A6B] mr-1">
                      {language === 'bn' ? 'নতুন মূল্য:' : 'New Net:'}
                    </span>
                    <strong className="font-mono text-[#1F1914]">
                      ৳{formatNumber(financials.replacementNetBDT)}
                    </strong>
                  </div>
                  <span className="text-[#DDD3C4]">|</span>
                  <div
                    className={`px-2 py-0.5 rounded-2xs font-mono font-bold text-[11px] border ${
                      financials.outcome === 'UPGRADE'
                        ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1E3A8A]'
                        : financials.outcome === 'EVEN'
                          ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                          : 'bg-[#FFF7ED] border-[#FDBA74] text-[#9A3412]'
                    }`}
                  >
                    {financials.outcome === 'UPGRADE'
                      ? language === 'bn'
                        ? `অতিরিক্ত: +৳${formatNumber(financials.payableDifferenceBDT)} (জমা ৳${formatNumber(financials.paidNowBDT)}${financials.safeDueBDT > 0 ? ` · বাকি ৳${formatNumber(financials.safeDueBDT)}` : ''})`
                        : `Pay Diff: +৳${formatNumber(financials.payableDifferenceBDT)} (Paid ৳${formatNumber(financials.paidNowBDT)}${financials.safeDueBDT > 0 ? ` · Due ৳${formatNumber(financials.safeDueBDT)}` : ''})`
                      : financials.outcome === 'EVEN'
                        ? language === 'bn'
                          ? 'সমান বিনিময় (৳০)'
                          : 'Even Swap (৳0)'
                        : language === 'bn'
                          ? `উদ্বৃত্ত: -৳${formatNumber(financials.surplusCreditBDT)}`
                          : `Surplus: -৳${formatNumber(financials.surplusCreditBDT)}`}
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-semibold text-[#5A4D41] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                data-testid="confirm-exchange-submit-btn"
                disabled={!canConfirm}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#1E3A8A] hover:bg-[#1E40AF] text-[#FAF8F5] rounded-xs shadow-xs transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{language === 'bn' ? 'এক্সচেঞ্জ নিশ্চিত করুন' : 'Confirm Exchange'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
