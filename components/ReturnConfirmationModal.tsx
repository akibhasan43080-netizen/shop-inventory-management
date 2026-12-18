import React, { useState, useEffect, useId, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  RotateCcw,
  AlertTriangle,
  Minus,
  Plus,
  Wallet,
  ChevronRight,
  FileText,
  Check,
  Receipt,
  CheckCircle2,
  ShieldAlert
} from 'lucide-react';
import { SaleConfirmationItem, ParentCategory, StockUnit } from '../types/inventory';
import { getParentCategoryLabel as resolveParentCategoryLabel } from '../utils/categories';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { toBanglaDigits } from '../i18n/translations';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { formatVariantSpec } from '../utils/sku';
import {
  validateReturnAgainstBill,
  findEligibleReturnBillsForVariant,
  normalizeReceiptInput,
} from '../utils/securityGuards';
import {
  computeReturnRefundBounds,
  normalizeReceiptCode,
} from '../utils/ledger';
import {
  formatUnitQuantity,
  getPerUnitSuffix,
  isGaugeParentCategory,
  MIN_GAUGE_GIRA_STEP,
  roundStockQuantity,
} from '../utils/units';

interface ReturnConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: SaleConfirmationItem | null;
  onConfirmReturn: (params: {
    variantId: string;
    receiptNumber?: string;
    returnQuantity: number;
    refundToCustomer: boolean;
    refundAmountBDT: number;
    isDefected: boolean;
    optionalNotes: string;
  }) => void;
}

export const ReturnConfirmationModal: React.FC<ReturnConfirmationModalProps> = ({
  isOpen,
  onClose,
  item,
  onConfirmReturn,
}) => {
  const { t, language } = useLanguage();
  const { isOwnerAdmin } = useAuth();
  const { logs, dues, lookupSaleLogsByReceiptAsync } = useInventory();
  const titleId = useId();

  const [receiptInput, setReceiptInput] = useState<string>('');
  const [returnQuantity, setReturnQuantity] = useState<number>(1);
  const [isDefected, setIsDefected] = useState<boolean>(false);
  const [refundToCustomer, setRefundToCustomer] = useState<boolean>(true);
  const [optionalNotes, setOptionalNotes] = useState<string>('');

  useEffect(() => {
    if (isOpen && item) {
      setReceiptInput('');
      setReturnQuantity(1);
      setIsDefected(false);
      setRefundToCustomer(true);
      setOptionalNotes('');
    }
  }, [isOpen, item]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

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

  const eligibleBills = useMemo(() => {
    if (!item) return [];
    return findEligibleReturnBillsForVariant(logs, item.variantId, item.sku, item.unitPrice);
  }, [logs, item]);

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

  const linkedDue = useMemo(() => {
    const rec = normalizeReceiptInput(billValidation?.receiptNumber || receiptInput);
    if (!rec) return null;
    return (
      dues.find(
        d =>
          normalizeReceiptCode(d.receipt_number) === rec &&
          ((d.due_amount_bdt || 0) > 0 || (d.paid_amount_bdt || 0) > 0)
      ) || null
    );
  }, [dues, billValidation?.receiptNumber, receiptInput]);

  const isGauge = Boolean(
    item && (item.unit === 'GAUGE' || isGaugeParentCategory(item.parentCategory))
  );
  const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
  const minQty = isGauge ? MIN_GAUGE_GIRA_STEP : 1;

  const maxAllowedQty = billValidation?.remainingReturnableQuantity
    ? roundStockQuantity(billValidation.remainingReturnableQuantity, isGauge)
    : 1;

  const clampedQty = roundStockQuantity(
    Math.min(Math.max(minQty, returnQuantity), Math.max(minQty, maxAllowedQty)),
    isGauge
  );
  // Use actual discounted net unit price paid on original bill when verified
  const unitRefundBDT =
    billValidation?.valid && typeof billValidation.unitPaidBDT === 'number'
      ? billValidation.unitPaidBDT
      : item?.unitPrice || 0;
  const totalReturnValueBDT = Math.max(0, Math.round(unitRefundBDT * clampedQty));

  const matchedSaleExchangeCreditBDT = useMemo(() => {
    if (!item) return 0;
    const rec = normalizeReceiptInput(billValidation?.receiptNumber || receiptInput);
    if (!rec) return 0;
    return logs
      .filter(l => {
        if (l.type !== 'SALE') return false;
        if (normalizeReceiptCode(l.receipt_number) !== rec) return false;
        const matchesItem = l.variant_id === item.variantId || l.sku === item.sku;
        return matchesItem && (l.exchange_credit_bdt || 0) > 0;
      })
      .reduce((sum, l) => sum + Math.max(0, Math.round(l.exchange_credit_bdt || 0)), 0);
  }, [logs, item, billValidation?.receiptNumber, receiptInput]);

  const refundBounds = useMemo(
    () =>
      computeReturnRefundBounds({
        returnedValueBDT: totalReturnValueBDT,
        linkedDue,
        exchangeCreditBDT: matchedSaleExchangeCreditBDT,
      }),
    [totalReturnValueBDT, linkedDue, matchedSaleExchangeCreditBDT]
  );

  // When a linked open-due bill is selected or quantity changes, auto-default cash refund
  // to waive open due first (only check cash refund if recommendedCashRefundBDT > 0)
  useEffect(() => {
    if (!isOpen) return;
    if (refundBounds.hasOpenDue) {
      setRefundToCustomer(refundBounds.recommendedCashRefundBDT > 0);
    } else {
      setRefundToCustomer(true);
    }
  }, [isOpen, linkedDue?.id, refundBounds.hasOpenDue, refundBounds.recommendedCashRefundBDT]);

  if (!isOpen || !item || typeof document === 'undefined') return null;

  const canRefundCash = !refundBounds.hasOpenDue || refundBounds.maxCashRefundBDT > 0;
  const effectiveCashRefundBDT =
    !refundToCustomer || !canRefundCash
      ? 0
      : refundBounds.hasOpenDue
        ? refundBounds.recommendedCashRefundBDT > 0
          ? refundBounds.recommendedCashRefundBDT
          : refundBounds.maxCashRefundBDT
        : totalReturnValueBDT;
  const effectiveDueWaivedBDT = refundBounds.hasOpenDue
    ? Math.min(refundBounds.openDueBDT, Math.max(0, totalReturnValueBDT - effectiveCashRefundBDT))
    : 0;
  const updatedStockAfterReturn = isDefected
    ? item.currentStock
    : roundStockQuantity(item.currentStock + clampedQty, isGauge);

  // ALL operators MUST verify an existent receipt matching the selected product before submitting
  const isBillVerified = Boolean(billValidation?.valid);
  const staffMissingRefundNote =
    !isOwnerAdmin && refundToCustomer && effectiveCashRefundBDT > 0 && optionalNotes.trim().length < 3;
  const isSubmitDisabled = clampedQty <= 0 || !isBillVerified || staffMissingRefundNote;

  const formatNumber = (num: number) =>
    language === 'bn' ? toBanglaDigits(num) : num.toString();

  const getParentCategoryLabel = (cat: ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  const getBillErrorText = () => {
    if (!billValidation || billValidation.valid) return null;
    switch (billValidation.reason) {
      case 'BILL_REQUIRED':
        return isOwnerAdmin
          ? language === 'bn'
            ? 'রিটার্ন নিশ্চিত করতে এই পণ্যের বিক্রয়কৃত রসিদ নম্বর (#REC-XXXXXX) দেওয়া বাধ্যতামূলক।'
            : 'An existing sales receipt (#REC-XXXXXX) matching this product is required.'
          : language === 'bn'
            ? 'স্টাফ রিটার্নের জন্য ৭ দিনের বৈধ রসিদ নম্বর (#REC-XXXXXX) দেওয়া বাধ্যতামূলক।'
            : 'A valid 7-day sales receipt (#REC-XXXXXX) is required to process returns.';
      case 'BILL_NOT_FOUND':
        return t.returnBillNotFound;
      case 'SKU_MISMATCH':
        return typeof t.returnBillSkuMismatch === 'function'
          ? t.returnBillSkuMismatch(item.sku)
          : t.returnBillSkuMismatch;
      case 'BILL_EXPIRED':
        return t.returnBillExpired;
      case 'ALREADY_RETURNED':
        return t.returnBillAlreadyReturned;
      case 'QTY_EXCEEDS_REMAINING':
        return language === 'bn'
          ? `এই রসিদে সর্বোচ্চ ${formatUnitQuantity(billValidation.remainingReturnableQuantity || 0, unit, language)} ফেরত নেওয়া যাবে।`
          : `Only ${formatUnitQuantity(billValidation.remainingReturnableQuantity || 0, unit, language)} remain returnable on this bill.`;
      default:
        return t.returnBillNotFound;
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitDisabled) return;

    onConfirmReturn({
      variantId: item.variantId,
      receiptNumber: billValidation?.receiptNumber || receiptInput.trim().toUpperCase().replace(/^#/, '') || undefined,
      returnQuantity: clampedQty,
      refundToCustomer: refundToCustomer && effectiveCashRefundBDT > 0,
      refundAmountBDT: effectiveCashRefundBDT,
      isDefected,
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
        className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md md:max-w-[800px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2 md:px-5 md:py-3 bg-[#FAF8F5] shrink-0">
          <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
            <div className="w-7 h-7 md:w-8.5 md:h-8.5 rounded-sm bg-[#7C2D12] text-[#FAF8F5] flex items-center justify-center shadow-xs shrink-0">
              <RotateCcw className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#FDBA74]" />
            </div>
            <div className="min-w-0">
              <span className="text-[9.5px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#9A3412] block leading-none">
                {t.returnModalKicker}
              </span>
              <h2
                id={titleId}
                className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight mt-0.5 truncate"
              >
                {t.returnModalTitle}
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
              {/* LEFT COLUMN: Product Summary + 7-Day Verified Bill Check */}
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                {/* Product Summary */}
                <div className="space-y-1 md:space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] md:text-xs text-[#8C7A6B]">
                    <div className="flex items-center gap-1 md:gap-1.5 min-w-0 truncate">
                      <span className="font-semibold text-[#2C241E]">
                        {getParentCategoryLabel(item.parentCategory)}
                      </span>
                      <ChevronRight className="w-3 h-3 md:w-3.5 md:h-3.5 shrink-0 text-[#B8A99B]" />
                      <span className="truncate">{item.categoryName}</span>
                    </div>
                    <span className="font-mono font-semibold text-[#1F1914] bg-[#F5F1EA] border border-[#E5DDCF] px-1.5 py-0.5 md:px-2 md:py-1 rounded-2xs shrink-0">
                      {item.sku}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 md:gap-3 pt-1 md:pt-2.5 border-t border-[#F2EFE9]">
                    <div className="min-w-0">
                      <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight truncate">
                        {item.productName}
                      </h3>
                      <span className="text-[10.5px] md:text-xs text-[#6B5E52] font-medium block mt-0.5 md:mt-1 truncate">
                        {formatVariantSpec(item.size, item.color, ' · ')}
                      </span>
                    </div>
                    <div className="font-mono font-bold text-sm md:text-lg text-[#1F1914] shrink-0">
                      <BdtPrice amount={unitRefundBDT} iconClassName="w-3 h-3.5 md:w-3.5 md:h-4" />
                    </div>
                  </div>
                </div>

                {/* 7-Day Verified Bill Check */}
                <div className="pt-2 md:pt-4 border-t border-[#F2EFE9] space-y-1.5 md:space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5 md:space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="return-receipt-input"
                        className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] flex items-center gap-1.5 min-w-0"
                      >
                        <Receipt className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#9A3412] shrink-0" />
                        <span className="truncate">
                          {language === 'bn' ? 'রসিদ নম্বর (#REC-XXXXXX)' : 'Receipt / Bill # (#REC-XXXXXX)'}
                          <span className="text-[#DC2626] ml-0.5">*</span>
                        </span>
                      </label>
                      {billValidation?.valid && (
                        <span className="inline-flex items-center gap-1 text-[9.5px] md:text-xs font-bold text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] px-1.5 md:px-2 py-0.5 rounded-2xs shrink-0 whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3 md:w-3.5 md:h-3.5" />
                          <span>
                            {billValidation.isExpiredBill
                              ? language === 'bn'
                                ? 'বৈধ (৭+ দিন)'
                                : 'Verified (>7d)'
                              : language === 'bn'
                                ? 'বৈধ (৭ দিন)'
                                : 'Verified (7d)'}
                          </span>
                        </span>
                      )}
                    </div>

                    <input
                      id="return-receipt-input"
                      data-testid="return-receipt-input"
                      type="text"
                      value={receiptInput}
                      onChange={e => setReceiptInput(e.target.value.toUpperCase())}
                      required
                      placeholder={t.returnBillPlaceholder}
                      className={`w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm font-mono font-semibold rounded-xs border focus:outline-none transition-colors ${
                        billValidation?.valid
                          ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#166534]'
                          : receiptInput.trim()
                            ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#991B1B]'
                            : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#1F1914] focus:border-[#2C241E]'
                      }`}
                    />

                    {/* Quick-tap recent 7-day eligible bills (single horizontal row) */}
                    {eligibleBills.length > 0 ? (
                      <div className="flex items-center gap-1 md:gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                        <span className="text-[9.5px] md:text-xs text-[#8C7A6B] font-medium shrink-0">
                          {language === 'bn' ? '৭ দিনের বিল:' : '7d bills:'}
                        </span>
                        {eligibleBills.map(b => {
                          const active = billValidation?.receiptNumber === b.receiptNumber;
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
                              className={`px-1.5 md:px-2.5 py-0.5 md:py-1 text-[10px] md:text-xs font-mono font-semibold rounded-2xs border transition-colors cursor-pointer shrink-0 ${
                                active
                                  ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                                  : 'bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#43372E] border-[#DDD3C4]'
                              }`}
                            >
                              #{b.receiptNumber} ({formatUnitQuantity(b.remainingReturnableQuantity, unit, language)})
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[10px] md:text-xs text-[#9A3412] bg-[#FFF7ED] border border-[#FED7AA] px-2 md:px-3 py-1 md:py-2 rounded-xs leading-snug">
                        {isOwnerAdmin
                          ? language === 'bn'
                            ? 'গত ৭ দিনে এই পণ্যের বিল নেই — পূর্বের বৈধ রসিদ (#REC-XXXXXX) লিখুন।'
                            : 'No 7-day sales found — enter an existing receipt #REC-XXXXXX for this item.'
                          : language === 'bn'
                            ? 'গত ৭ দিনে এই পণ্যের বিল নেই। মালিকের অনুমোদন প্রয়োজন।'
                            : 'No eligible 7-day sales found. Owner approval required.'}
                      </p>
                    )}
                  </div>

                  {/* Validation Feedback */}
                  {billValidation?.valid ? (
                    <div className="text-[10.5px] md:text-xs text-[#166534] bg-[#F0FDF4] border border-[#BBF7D0] px-2 md:px-3.5 py-1 md:py-2.5 rounded-xs flex items-center justify-between gap-2">
                      <span>
                        {language === 'bn'
                          ? `বৈধ বিল · ফেরতযোগ্য: ${formatUnitQuantity(billValidation.remainingReturnableQuantity || 1, unit, language)}`
                          : `Verified · Returnable: ${formatUnitQuantity(billValidation.remainingReturnableQuantity || 1, unit, language)}`}
                      </span>
                      <span className="font-mono font-bold md:text-sm shrink-0">
                        ৳{formatNumber(unitRefundBDT)}{getPerUnitSuffix(unit, language)}
                      </span>
                    </div>
                  ) : (
                    <div className="text-[10px] md:text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] px-2 md:px-3.5 py-1 md:py-2.5 rounded-xs flex items-start gap-1.5 md:gap-2 leading-snug">
                      <ShieldAlert className="w-3.5 h-3.5 md:w-4 md:h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                      <span>{getBillErrorText()}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: Quantity + Defect/Refund Toggles + Reason Notes */}
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                {/* Quantity Stepper */}
                <div className="flex items-center justify-between gap-2 md:gap-3 flex-wrap">
                  <div className="min-w-0">
                    <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block leading-tight">
                      {isGauge
                        ? language === 'bn'
                          ? 'ফেরত পরিমাণ (গজ ও গিরা)'
                          : 'Return Quantity (Gauge & Gira)'
                        : language === 'bn'
                          ? 'ফেরত পরিমাণ'
                          : 'Return Quantity'}
                    </label>
                    {isGauge && (
                      <span className="text-[9.5px] md:text-[10.5px] text-[#8C7A6B] font-medium block mt-0.5">
                        {t.giraConversionHint}
                      </span>
                    )}
                    <span className="text-[10px] md:text-[11px] text-[#6B5E52] font-mono block mt-0.5 md:mt-1">
                      {t.stockImpactLabel}: {formatUnitQuantity(item.currentStock, unit, language)} →{' '}
                      {isDefected ? (
                        <strong className="text-[#DC2626]">
                          {formatUnitQuantity(updatedStockAfterReturn, unit, language)}{' '}
                          ({language === 'bn' ? 'স্টকে যোগ হবে না' : 'Not Restocked'})
                        </strong>
                      ) : (
                        <strong className="text-[#15803D]">
                          {formatUnitQuantity(updatedStockAfterReturn, unit, language)}
                        </strong>
                      )}
                    </span>
                  </div>

                  {isGauge ? (
                    <GaugeGiraInput
                      size="md"
                      min={minQty}
                      max={Math.max(minQty, maxAllowedQty)}
                      value={clampedQty}
                      onChange={val =>
                        setReturnQuantity(
                          Math.min(maxAllowedQty, Math.max(minQty, roundStockQuantity(val, true)))
                        )
                      }
                      data-testid="return-gauge-gira-input"
                    />
                  ) : (
                    <div className="flex items-center gap-1 md:gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setReturnQuantity(q => Math.max(minQty, roundStockQuantity(q - 1, false)))
                        }
                        disabled={clampedQty <= minQty}
                        className="w-8 h-8 md:w-9 md:h-9 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-all cursor-pointer"
                        aria-label="Decrease return quantity"
                      >
                        <Minus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                      </button>

                      <NumericInput
                        allowDecimal={false}
                        min={minQty}
                        max={Math.max(minQty, maxAllowedQty)}
                        value={clampedQty}
                        onValueChange={val =>
                          setReturnQuantity(
                            Math.min(maxAllowedQty, Math.max(minQty, roundStockQuantity(val, false)))
                          )
                        }
                        className="w-14 h-8 md:w-16 md:h-9 text-center font-mono font-bold text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      />

                      <button
                        type="button"
                        onClick={() =>
                          setReturnQuantity(q => Math.min(maxAllowedQty, roundStockQuantity(q + 1, false)))
                        }
                        disabled={clampedQty >= maxAllowedQty}
                        className="w-8 h-8 md:w-9 md:h-9 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-all cursor-pointer"
                        aria-label="Increase return quantity"
                      >
                        <Plus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Defected & Cash Refund Checkboxes */}
                <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] space-y-1.5 md:space-y-2">
                  <label
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 md:px-3 md:py-2.5 rounded-xs border cursor-pointer select-none transition-colors ${
                      isDefected
                        ? 'bg-[#FEF2F2]/70 border-[#FCA5A5]'
                        : 'bg-[#FAF8F5] border-[#DDD3C4] hover:bg-[#EFE9DF]/60'
                    }`}
                  >
                    <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isDefected}
                        onChange={e => setIsDefected(e.target.checked)}
                        className="sr-only"
                      />
                      <div
                        className={`w-4 h-4 md:w-5 md:h-5 rounded-2xs border flex items-center justify-center shrink-0 transition-colors ${
                          isDefected
                            ? 'bg-[#DC2626] border-[#DC2626] text-white'
                            : 'bg-white border-[#B8A99B] text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 md:w-3.5 md:h-3.5 stroke-[3]" />
                      </div>
                      <AlertTriangle
                        className={`w-3.5 h-3.5 md:w-4 md:h-4 shrink-0 ${
                          isDefected ? 'text-[#DC2626]' : 'text-[#8C7A6B]'
                        }`}
                      />
                      <span className="text-[11.5px] md:text-[13px] font-semibold text-[#1F1914] truncate">
                        {language === 'bn'
                          ? 'ত্রুটিযুক্ত হিসেবে চিহ্নিত করুন'
                          : 'Record Item as Defected'}
                      </span>
                    </div>

                    {isDefected && (
                      <span className="font-mono text-[10px] md:text-xs font-bold text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] px-1.5 md:px-2 py-0.5 rounded-2xs shrink-0">
                        {formatUnitQuantity(clampedQty, unit, language)}
                      </span>
                    )}
                  </label>

                  {refundBounds.hasOpenDue && (
                    <div className="px-2.5 py-1.5 md:px-3.5 md:py-2 rounded-xs bg-[#FFFBEB] border border-[#FDE68A] text-[10px] md:text-xs text-[#92400E] flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <span className="font-semibold">
                        {language === 'bn'
                          ? `বকেয়া সমন্বয়: বাকি ৳${formatNumber(refundBounds.openDueBDT)} · জমা ৳${formatNumber(refundBounds.paidSoFarBDT)}`
                          : `Linked Due: ৳${refundBounds.openDueBDT.toLocaleString()} open · ৳${refundBounds.paidSoFarBDT.toLocaleString()} paid`}
                      </span>
                      <span className="font-mono font-bold text-[#78350F]">
                        {language === 'bn'
                          ? `বাকি মওকুফ -৳${formatNumber(effectiveDueWaivedBDT)}`
                          : `Waives -৳${effectiveDueWaivedBDT.toLocaleString()}`}
                      </span>
                    </div>
                  )}

                  <label
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 md:px-4 md:py-3 rounded-xs border select-none transition-colors ${
                      !canRefundCash
                        ? 'bg-[#F5F1EA] border-[#E8E2D9] opacity-65 cursor-not-allowed'
                        : refundToCustomer && effectiveCashRefundBDT > 0
                          ? 'bg-[#FFF7ED] border-[#FDBA74] cursor-pointer'
                          : 'bg-[#FAF8F5] border-[#DDD3C4] hover:bg-[#EFE9DF]/60 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={refundToCustomer && canRefundCash}
                        disabled={!canRefundCash}
                        onChange={e => setRefundToCustomer(e.target.checked)}
                        className="sr-only"
                      />
                      <div
                        className={`w-4 h-4 md:w-5 md:h-5 rounded-2xs border flex items-center justify-center shrink-0 transition-colors ${
                          refundToCustomer && effectiveCashRefundBDT > 0
                            ? 'bg-[#9A3412] border-[#9A3412] text-white'
                            : 'bg-white border-[#B8A99B] text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 md:w-3.5 md:h-3.5 stroke-[3]" />
                      </div>
                      <Wallet className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#9A3412] shrink-0" />
                      <span className="text-[11.5px] md:text-[13px] font-semibold text-[#1F1914] truncate">
                        {!canRefundCash
                          ? language === 'bn'
                            ? 'কোনো নগদ জমা নেই (শুধু বাকি মওকুফ)'
                            : 'No Cash Paid (Due Credit Only)'
                          : t.returnRefundCheckboxLabel}
                      </span>
                    </div>

                    {refundToCustomer && effectiveCashRefundBDT > 0 && (
                      <span className="font-mono text-[11px] md:text-xs font-bold text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] px-1.5 md:px-2 py-0.5 rounded-2xs shrink-0">
                        -৳{formatNumber(effectiveCashRefundBDT)}
                      </span>
                    )}
                  </label>
                </div>

                {/* Reason / Notes Input */}
                <div className="pt-2 md:pt-4 border-t border-[#F2EFE9] space-y-1 md:space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] flex items-center gap-1.5">
                      <FileText className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#8C7A6B]" />
                      <span>
                        {!isOwnerAdmin && refundToCustomer && effectiveCashRefundBDT > 0
                          ? (language === 'bn' ? 'রিটার্ন ও ক্যাশ ফেরতের কারণ *' : 'Return & Refund Reason *')
                          : (language === 'bn' ? 'ঐচ্ছিক নোট' : 'Optional Notes')}
                      </span>
                    </label>
                    {optionalNotes && (
                      <button
                        type="button"
                        onClick={() => setOptionalNotes('')}
                        className="text-[9.5px] md:text-xs text-[#8C7A6B] hover:text-[#1F1914] cursor-pointer"
                      >
                        {language === 'bn' ? 'মুছুন' : 'Clear'}
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    value={optionalNotes}
                    onChange={e => setOptionalNotes(e.target.value)}
                    required={!isOwnerAdmin && refundToCustomer && effectiveCashRefundBDT > 0}
                    placeholder={
                      language === 'bn'
                        ? 'যেমন: সাইজ পরিবর্তন বা ফেরতের কারণ...'
                        : 'e.g. Size exchange or return reason...'
                    }
                    className={`w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border rounded-xs text-[#1F1914] focus:outline-none ${
                      staffMissingRefundNote
                        ? 'border-[#FDBA74] focus:border-[#C2410C]'
                        : 'border-[#DDD3C4] focus:border-[#2C241E]'
                    }`}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="border-t border-[#E8E2D9] bg-[#FFFFFF] px-3.5 py-2 md:px-5 md:py-3 flex items-center justify-between gap-2 md:gap-3 shrink-0">
            <div className="min-w-0">
              <span className="text-[9px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B] block leading-none">
                {effectiveCashRefundBDT > 0
                  ? effectiveDueWaivedBDT > 0
                    ? language === 'bn'
                      ? `ক্যাশ ফেরত · বাকি মওকুফ ৳${formatNumber(effectiveDueWaivedBDT)}`
                      : `Cash Refund · Waives ৳${effectiveDueWaivedBDT.toLocaleString()} Due`
                    : language === 'bn'
                      ? 'ক্যাশ ড্রয়ার হতে ফেরত'
                      : 'Cash Drawer Refund'
                  : effectiveDueWaivedBDT > 0
                    ? language === 'bn'
                      ? isDefected
                        ? 'ত্রুটিযুক্ত + বাকি মওকুফ'
                        : 'বাকি খাতা সমন্বয়'
                      : isDefected
                        ? 'Defected + Due Credit'
                        : 'Due Credit Offset Only'
                    : isDefected
                      ? language === 'bn'
                        ? 'ত্রুটিযুক্ত পণ্য (আলাদা)'
                        : 'Defected Item'
                      : language === 'bn'
                        ? 'শুধুমাত্র স্টক ফেরত'
                        : 'Restock Only'}
              </span>
              <div className="font-mono font-bold text-base md:text-xl text-[#1F1914] leading-none mt-0.5 md:mt-1">
                {effectiveCashRefundBDT > 0 ? (
                  <span className="text-[#DC2626]">
                    -৳{formatNumber(effectiveCashRefundBDT)}
                  </span>
                ) : effectiveDueWaivedBDT > 0 ? (
                  <span className="text-[#B45309]">
                    -৳{formatNumber(effectiveDueWaivedBDT)}{' '}
                    <span className="text-[10px] md:text-xs font-sans font-semibold uppercase">
                      {language === 'bn' ? 'বাকি' : 'Due'}
                    </span>
                  </span>
                ) : (
                  <span className="text-[#6B5E52]">৳0</span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 md:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3 md:px-4 py-2 md:py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
              >
                {t.cancelAction}
              </button>

              <button
                type="submit"
                data-testid="confirm-return-submit-btn"
                disabled={isSubmitDisabled}
                className={`flex items-center justify-center gap-1.5 md:gap-2 px-3.5 md:px-5 py-2 md:py-2 text-xs md:text-[13px] font-bold text-[#FAF8F5] active:scale-[0.99] disabled:opacity-40 disabled:pointer-events-none rounded-xs transition-all shadow-sm cursor-pointer ${
                  isDefected
                    ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                    : 'bg-[#7C2D12] hover:bg-[#9A3412]'
                }`}
              >
                {isDefected ? (
                  <AlertTriangle className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#FECACA]" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#FDBA74]" />
                )}
                <span>
                  {isDefected
                    ? language === 'bn'
                      ? 'ত্রুটিযুক্ত আলাদা করুন'
                      : 'Mark as Defected'
                    : t.returnReceiveBackBtn}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
