import React, { useState, useEffect, useId, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ShoppingBag,
  ChevronRight,
  AlertTriangle,
  Receipt,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  SaleConfirmationItem,
  PosCartItem,
  PaymentMethod,
  ParentCategory,
} from '../types/inventory';
import { getParentCategoryLabel as resolveParentCategoryLabel } from '../utils/categories';
import { useLanguage } from '../context/LanguageContext';
import { useInventory } from '../context/InventoryContext';
import { useAuth } from '../context/AuthContext';
import { toBanglaDigits } from '../i18n/translations';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { formatVariantSpec } from '../utils/sku';
import { sanitizeDigitsOnly, computeSaleChange } from '../utils/banglaInput';
import {
  resolvePaymentSplit,
  applyPaidNowInput,
  applyDueInput,
  clampSplitForNetPayable,
} from '../utils/paymentSplit';
import {
  getMaxAllowedDiscountBDT,
  validateStaffSale,
} from '../utils/securityGuards';
import { formatCartQuantitySummary } from '../utils/posCart';
import {
  formatStockQuantity,
  formatUnitQuantity,
  getPerUnitSuffix,
  isGaugeParentCategory,
  MIN_GAUGE_GIRA_STEP,
  roundStockQuantity,
} from '../utils/units';
import { StockUnit } from '../types/inventory';

export interface MultiItemConfirmPayload {
  items: PosCartItem[];
  paymentMethod: PaymentMethod;
  customerRef: string;
  grossBDT: number;
  discountBDT: number;
  totalBDT: number;
  paidAmountBDT: number;
  dueAmountBDT: number;
  receivedAmountBDT: number;
  changeAmountBDT: number;
  receiptNumber: string;
  specialCustomerId?: string;
}

interface SaleConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Single-item fast checkout mode */
  item?: SaleConfirmationItem | null;
  /** Multi-item unified bill checkout mode */
  items?: PosCartItem[];
  onUpdateItemQty?: (variantId: string, nextQty: number) => void;
  onRemoveItem?: (variantId: string) => void;
  onConfirmSale?: (params: {
    variantId: string;
    scannedPieceUid?: string;
    quantity: number;
    paymentMethod: PaymentMethod;
    customerRef: string;
    grossBDT: number;
    discountBDT: number;
    totalBDT: number;
    paidAmountBDT: number;
    dueAmountBDT: number;
    receivedAmountBDT: number;
    changeAmountBDT: number;
    receiptNumber: string;
    specialCustomerId?: string;
  }) => void;
  onConfirmMultiItemSale?: (params: MultiItemConfirmPayload) => void;
  initialQuantity?: number;
}

export const SaleConfirmationModal: React.FC<SaleConfirmationModalProps> = ({
  isOpen,
  onClose,
  item = null,
  items,
  onUpdateItemQty,
  onRemoveItem,
  onConfirmSale,
  onConfirmMultiItemSale,
  initialQuantity = 1,
}) => {
  const { t, language } = useLanguage();
  const { specialCustomers } = useInventory();
  const { isOwnerAdmin } = useAuth();
  const titleId = useId();

  const isMultiMode = Array.isArray(items) && items.length > 0;

  const [singleQuantity, setSingleQuantity] = useState<number>(initialQuantity);
  const [discountInput, setDiscountInput] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [customerRef, setCustomerRef] = useState<string>('');
  const [selectedSpecialCustomerId, setSelectedSpecialCustomerId] = useState<string | undefined>(undefined);
  const [dueInput, setDueInput] = useState<string>('');
  const [paidInputOverride, setPaidInputOverride] = useState<string | null>(null);
  const [cashReceivedInput, setCashReceivedInput] = useState<string>('');
  const [generatedReceiptNo, setGeneratedReceiptNo] = useState<string>('');

  // Reset modal billing inputs cleanly whenever opened
  useEffect(() => {
    if (isOpen) {
      if (item && !isMultiMode) {
        const isGauge = item.unit === 'GAUGE' || isGaugeParentCategory(item.parentCategory);
        const minQ = isGauge ? MIN_GAUGE_GIRA_STEP : 1;
        const maxStock = Math.max(minQ, roundStockQuantity(item.currentStock, isGauge));
        setSingleQuantity(
          Math.min(Math.max(minQ, roundStockQuantity(initialQuantity, isGauge)), maxStock)
        );
      }
      setDiscountInput('');
      setPaymentMethod('CASH');
      setCustomerRef('');
      setSelectedSpecialCustomerId(undefined);
      setDueInput('');
      setPaidInputOverride(null);
      setCashReceivedInput('');
      const seed = Math.floor(100000 + Math.random() * 900000);
      setGeneratedReceiptNo(`REC-${seed}`);
    }
  }, [isOpen, item?.variantId, item?.parentCategory, item?.unit, item?.currentStock, isMultiMode, initialQuantity]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const activeLines: PosCartItem[] = useMemo(() => {
    if (isMultiMode && items) return items;
    if (item) {
      return [
        {
          ...item,
          quantity: singleQuantity,
          scannedPieceUids: item.scannedPieceUid ? [item.scannedPieceUid] : [],
        },
      ];
    }
    return [];
  }, [isMultiMode, items, item, singleQuantity]);

  if (!isOpen || activeLines.length === 0 || typeof document === 'undefined') return null;

  const isLineGauge = (line: Pick<PosCartItem, 'unit' | 'parentCategory'>): boolean =>
    line.unit === 'GAUGE' || isGaugeParentCategory(line.parentCategory);

  const totalPieces = activeLines.reduce((sum, line) => sum + Math.max(0, line.quantity), 0);
  const cartQtySummary = formatCartQuantitySummary(activeLines, language);
  const grossAmount = activeLines.reduce(
    (sum, line) => sum + Math.max(0, Math.round(line.unitPrice * line.quantity)),
    0
  );
  const hasStockError = activeLines.some(line => {
    const isG = isLineGauge(line);
    const cur = roundStockQuantity(line.currentStock, isG);
    const qty = roundStockQuantity(line.quantity, isG);
    return cur <= 0 || qty <= 0 || qty > cur + 0.0001;
  });

  const maxAllowedDiscount = getMaxAllowedDiscountBDT(grossAmount, isOwnerAdmin);
  const rawDiscount = Math.max(0, Math.round(Number(discountInput) || 0));
  const discountBDT = Math.min(rawDiscount, maxAllowedDiscount);
  const netPayable = Math.max(0, grossAmount - discountBDT);

  const { dueAmountBDT, paidAmountBDT, paidDisplayValue } = resolvePaymentSplit(netPayable, {
    dueInput,
    paidInputOverride,
  });

  const { receivedAmountBDT, changeAmountBDT, shortfallBDT } = computeSaleChange(
    paidAmountBDT,
    cashReceivedInput
  );
  const hasShortfall = cashReceivedInput.trim() !== '' && paidAmountBDT > 0 && shortfallBDT > 0;

  const saleValidation = validateStaffSale({
    isOwnerAdmin,
    grossAmountBDT: grossAmount,
    discountBDT: rawDiscount,
    dueAmountBDT,
    customerRef,
  });
  const isMissingCustomerForDue = dueAmountBDT > 0 && customerRef.trim().length === 0;

  const clampFinancialsForNextGross = (nextGross: number) => {
    const nextMaxDisc = getMaxAllowedDiscountBDT(nextGross, isOwnerAdmin);
    const nextDisc = Math.min(discountBDT, nextMaxDisc);
    if (discountInput !== '' && nextDisc !== discountBDT) {
      setDiscountInput(String(nextDisc));
    }
    const nextNet = Math.max(0, nextGross - nextDisc);
    const nextSplit = clampSplitForNetPayable(nextNet, { dueInput, paidInputOverride });
    setDueInput(nextSplit.dueInput);
    setPaidInputOverride(nextSplit.paidInputOverride);
  };

  const handleSingleQuantityChange = (newQty: number) => {
    if (!item) return;
    const isG = isLineGauge(item);
    const minQ = isG ? MIN_GAUGE_GIRA_STEP : 1;
    const rounded = roundStockQuantity(newQty, isG);
    if (rounded < minQ) return;
    const maxAvailable = Math.max(0, roundStockQuantity(item.currentStock, isG));
    const clampedQty = rounded > maxAvailable ? maxAvailable : rounded;
    setSingleQuantity(clampedQty);
    clampFinancialsForNextGross(Math.round(item.unitPrice * clampedQty));
  };

  const handleLineQuantityChange = (line: PosCartItem, nextQty: number) => {
    if (!isMultiMode) {
      handleSingleQuantityChange(nextQty);
      return;
    }
    const isG = isLineGauge(line);
    const minQ = isG ? MIN_GAUGE_GIRA_STEP : 1;
    const rounded = roundStockQuantity(nextQty, isG);
    if (rounded < minQ) return;
    const maxCap = Math.max(minQ, roundStockQuantity(line.currentStock, isG));
    const clamped = Math.min(Math.max(minQ, rounded), maxCap);
    onUpdateItemQty?.(line.variantId, clamped);
    const nextGross = activeLines.reduce(
      (sum, l) => sum + Math.round(l.unitPrice * (l.variantId === line.variantId ? clamped : l.quantity)),
      0
    );
    clampFinancialsForNextGross(nextGross);
  };

  const handleLineRemove = (variantId: string) => {
    if (!isMultiMode || !onRemoveItem) return;
    const remaining = activeLines.filter(l => l.variantId !== variantId);
    onRemoveItem(variantId);
    if (remaining.length === 0) {
      onClose();
      return;
    }
    const nextGross = remaining.reduce((sum, l) => sum + Math.round(l.unitPrice * l.quantity), 0);
    clampFinancialsForNextGross(nextGross);
  };

  const handleDiscountChange = (val: string) => {
    const clean = sanitizeDigitsOnly(val);
    if (clean === '') {
      setDiscountInput('');
      const nextSplit = clampSplitForNetPayable(grossAmount, { dueInput, paidInputOverride });
      setDueInput(nextSplit.dueInput);
      setPaidInputOverride(nextSplit.paidInputOverride);
      return;
    }
    const parsed = Math.max(0, Math.round(Number(clean) || 0));
    const clamped = Math.min(parsed, maxAllowedDiscount);
    setDiscountInput(String(clamped));
    const nextNet = Math.max(0, grossAmount - clamped);
    const nextSplit = clampSplitForNetPayable(nextNet, { dueInput, paidInputOverride });
    setDueInput(nextSplit.dueInput);
    setPaidInputOverride(nextSplit.paidInputOverride);
  };

  const handleDueChange = (val: string) => {
    const nextSplit = applyDueInput(netPayable, val);
    setDueInput(nextSplit.dueInput);
    setPaidInputOverride(nextSplit.paidInputOverride);
  };

  const handlePaidNowChange = (val: string) => {
    const nextSplit = applyPaidNowInput(netPayable, val);
    setDueInput(nextSplit.dueInput);
    setPaidInputOverride(nextSplit.paidInputOverride);
  };

  const handlePaidNowBlur = () => {
    setPaidInputOverride(null);
  };

  const handleCashReceivedChange = (val: string) => {
    const clean = sanitizeDigitsOnly(val, 7);
    setCashReceivedInput(clean);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasStockError || totalPieces <= 0 || isMissingCustomerForDue || !saleValidation.valid || hasShortfall) {
      return;
    }

    if (isMultiMode && onConfirmMultiItemSale) {
      onConfirmMultiItemSale({
        items: activeLines,
        paymentMethod,
        customerRef: customerRef.trim(),
        grossBDT: grossAmount,
        discountBDT,
        totalBDT: netPayable,
        paidAmountBDT,
        dueAmountBDT,
        receivedAmountBDT,
        changeAmountBDT,
        receiptNumber: generatedReceiptNo,
        specialCustomerId: selectedSpecialCustomerId,
      });
      return;
    }

    const first = activeLines[0];
    if (onConfirmSale && first) {
      onConfirmSale({
        variantId: first.variantId,
        scannedPieceUid: first.scannedPieceUid,
        quantity: first.quantity,
        paymentMethod,
        customerRef: customerRef.trim(),
        grossBDT: grossAmount,
        discountBDT,
        totalBDT: netPayable,
        paidAmountBDT,
        dueAmountBDT,
        receivedAmountBDT,
        changeAmountBDT,
        receiptNumber: generatedReceiptNo,
        specialCustomerId: selectedSpecialCustomerId,
      });
    }
  };

  const getParentCategoryLabel = (cat: ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  const formatNumber = (num: number) =>
    language === 'bn' ? toBanglaDigits(num) : num.toString();

  const singleItem = !isMultiMode ? activeLines[0] : null;
  const singleIsGauge = singleItem ? isLineGauge(singleItem) : false;
  const singleUnit: StockUnit = singleIsGauge ? 'GAUGE' : 'PIECE';
  const singleMinQty = singleIsGauge ? MIN_GAUGE_GIRA_STEP : 1;
  const singleRemainingStock = singleItem
    ? Math.max(0, roundStockQuantity(singleItem.currentStock - singleItem.quantity, singleIsGauge))
    : 0;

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
        className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md md:max-w-[860px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2 md:px-5 md:py-3 bg-[#FAF8F5] shrink-0">
          <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
            <div className="w-7 h-7 md:w-8.5 md:h-8.5 rounded-sm bg-[#2C241E] text-[#FAF8F5] flex items-center justify-center shadow-xs shrink-0">
              <ShoppingBag className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#E2D4C3]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                <span className="text-[9.5px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B] leading-none">
                  {t.confirmSaleModalKicker}
                </span>
                <span className="inline-flex items-center gap-1 text-[9.5px] md:text-[11px] font-mono font-bold text-[#1F1914] bg-[#EFE9DF] px-1.5 py-0.5 rounded-2xs">
                  <Receipt className="w-2.5 h-2.5 md:w-3 md:h-3 text-[#644A32]" />
                  {generatedReceiptNo}
                </span>
                {isMultiMode && (
                  <span className="text-[10px] md:text-xs font-mono font-semibold text-[#5A4D41]">
                    {language === 'bn'
                      ? `${formatNumber(activeLines.length)}টি আইটেম · ${cartQtySummary}`
                      : `${activeLines.length} item${activeLines.length > 1 ? 's' : ''} · ${cartQtySummary}`}
                  </span>
                )}
              </div>
              <h2
                id={titleId}
                className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight mt-0.5 truncate"
              >
                {isMultiMode
                  ? language === 'bn'
                    ? 'একত্রে বিল চেকআউট ও মেমো নিশ্চিতকরণ'
                    : 'Unified Bill Checkout & Sales Memo'
                  : t.confirmSaleModalTitle}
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

        {/* Form: min-h-0 flex-1 guarantees footer submit button is NEVER clipped */}
        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <div className="p-2 md:p-4 overflow-y-auto flex-1">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
              {/* LEFT COLUMN: Items List (Multi-Item or Single-Item) + Payment Method */}
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[300px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                {isMultiMode ? (
                  <div className="flex flex-col min-h-0 flex-1 space-y-2">
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#F2EFE9]">
                      <span className="text-[11px] md:text-xs font-semibold text-[#2C241E]">
                        {language === 'bn' ? 'বিলের পণ্য তালিকা' : 'Items in This Bill'}
                      </span>
                      <span className="text-[11px] md:text-xs font-mono font-bold text-[#1F1914] tabular-nums">
                        {language === 'bn'
                          ? `মোট ${cartQtySummary} · ৳${toBanglaDigits(grossAmount.toLocaleString())}`
                          : `${cartQtySummary} · ৳${grossAmount.toLocaleString()}`}
                      </span>
                    </div>

                    <div
                      data-testid="checkout-bill-items-list"
                      className="overflow-y-auto max-h-[250px] md:max-h-[280px] divide-y divide-[#F2EFE9] pr-0.5"
                    >
                      {activeLines.map((line, index) => {
                        const lineIsGauge = isLineGauge(line);
                        const lineUnit: StockUnit = lineIsGauge ? 'GAUGE' : 'PIECE';
                        const lineMinQty = lineIsGauge ? MIN_GAUGE_GIRA_STEP : 1;
                        const lineTotal = Math.round(line.unitPrice * line.quantity);
                        const remaining = Math.max(
                          0,
                          roundStockQuantity(line.currentStock - line.quantity, lineIsGauge)
                        );
                        return (
                          <div key={line.variantId} className="py-2 first:pt-0.5 last:pb-0.5 space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-[10px] font-mono font-bold text-[#8C7A6B] shrink-0">
                                    {formatNumber(index + 1)}.
                                  </span>
                                  <span className="font-serif-luxury text-xs md:text-sm font-bold text-[#1F1914] truncate">
                                    {line.productName}
                                  </span>
                                </div>
                                <div className="text-[10px] md:text-[11px] text-[#6B5E52] font-mono flex items-center gap-1.5 flex-wrap mt-0.5">
                                  <span>{line.sku}</span>
                                  <span>·</span>
                                  <span className="font-sans">{formatVariantSpec(line.size, line.color)}</span>
                                  {line.scannedPieceUids.length > 0 && (
                                    <span className="text-[#065F46] font-semibold">
                                      · {line.scannedPieceUids.slice(0, 2).join(', ')}
                                      {line.scannedPieceUids.length > 2 ? ` +${line.scannedPieceUids.length - 2}` : ''}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <div className="font-mono font-bold text-xs md:text-sm text-[#1F1914] tabular-nums">
                                  <BdtPrice amount={lineTotal} iconClassName="w-2.5 h-3" />
                                </div>
                                <div className="text-[10px] font-mono text-[#8C7A6B] tabular-nums">
                                  ৳{formatNumber(line.unitPrice)}{lineIsGauge ? getPerUnitSuffix(lineUnit, language) : ''} × {formatUnitQuantity(line.quantity, lineUnit, language)}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[10px] font-mono text-[#6B5E52]">
                                {language === 'bn' ? 'স্টক:' : 'Stock:'}{' '}
                                {formatUnitQuantity(line.currentStock, lineUnit, language)} →{' '}
                                <strong className={remaining === 0 ? 'text-[#DC2626]' : 'text-[#15803D]'}>
                                  {formatUnitQuantity(remaining, lineUnit, language)}
                                </strong>
                              </span>

                              <div className="flex items-center gap-1">
                                {lineIsGauge ? (
                                  <GaugeGiraInput
                                    size="xs"
                                    min={lineMinQty}
                                    max={Math.max(lineMinQty, line.currentStock)}
                                    value={line.quantity}
                                    onChange={val => handleLineQuantityChange(line, val)}
                                    ariaLabelPrefix={line.productName}
                                  />
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleLineQuantityChange(line, line.quantity - 1)}
                                      disabled={line.quantity <= lineMinQty}
                                      aria-label={`Decrease quantity for ${line.productName}`}
                                      className="w-7 h-7 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="min-w-[28px] text-center font-mono font-bold text-xs text-[#1F1914] tabular-nums">
                                      {formatNumber(line.quantity)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleLineQuantityChange(line, line.quantity + 1)}
                                      disabled={line.quantity >= line.currentStock}
                                      aria-label={`Increase quantity for ${line.productName}`}
                                      className="w-7 h-7 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] disabled:opacity-30 flex items-center justify-center cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </>
                                )}
                                {onRemoveItem && (
                                  <button
                                    type="button"
                                    onClick={() => handleLineRemove(line.variantId)}
                                    aria-label={`Remove ${line.productName} from bill`}
                                    className="ml-1 w-7 h-7 rounded-xs bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : singleItem ? (
                  <>
                    {/* Single-Item Summary */}
                    <div className="space-y-1 md:space-y-2.5">
                      <div className="flex items-center gap-1 md:gap-1.5 text-[10px] md:text-xs text-[#8C7A6B]">
                        <span className="font-semibold text-[#1F1914]">
                          {getParentCategoryLabel(singleItem.parentCategory)}
                        </span>
                        <ChevronRight className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#B8A99B] shrink-0" />
                        <span className="font-medium text-[#43372E] truncate">
                          {singleItem.categoryName}
                        </span>
                        <span className="ml-auto font-mono text-[10px] md:text-xs font-bold text-[#1F1914] bg-[#EFE9DF] px-1.5 py-0.5 md:px-2 md:py-1 rounded-2xs shrink-0">
                          {singleItem.sku}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 md:gap-3 pt-1 md:pt-2.5 border-t border-[#F2EFE9]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                            <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] truncate leading-tight">
                              {singleItem.productName}
                            </h3>
                            {singleItem.scannedPieceUid && (
                              <span className="font-mono text-[9.5px] md:text-[11px] font-bold text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-1 md:px-1.5 py-0.5 rounded-2xs shrink-0">
                                {singleItem.scannedPieceUid}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] md:text-xs text-[#6B5E52] flex items-center gap-1.5 md:gap-2 mt-0.5 md:mt-1">
                            <span className="truncate">{formatVariantSpec(singleItem.size, singleItem.color)}</span>
                            <span className="text-[#DDD3C4]">·</span>
                            <span className="shrink-0">
                              {language === 'bn' ? 'স্টক:' : 'Stock:'}{' '}
                              <strong className="font-mono text-[#1F1914]">
                                {formatUnitQuantity(singleItem.currentStock, singleUnit, language)}
                              </strong>
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="text-[9px] md:text-[10.5px] uppercase font-semibold text-[#8C7A6B] block leading-none">
                            {t.unitPriceLabel}
                          </span>
                          <div className="font-mono font-bold text-sm md:text-lg text-[#1F1914] mt-0.5 md:mt-1">
                            <BdtPrice amount={singleItem.unitPrice} iconClassName="w-3 h-3.5 md:w-3.5 md:h-4" />
                            {singleIsGauge && (
                              <span className="text-[10px] md:text-xs font-normal text-[#8C7A6B] ml-0.5">
                                {getPerUnitSuffix(singleUnit, language)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Quantity Stepper */}
                    <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] space-y-2">
                      <div className="flex items-center justify-between gap-2 md:gap-3 flex-wrap">
                        <div className="min-w-0">
                          <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block leading-tight">
                            {singleIsGauge
                              ? language === 'bn'
                                ? 'বিক্রয় পরিমাণ (গজ ও গিরা)'
                                : 'Sale Quantity (Gauge & Gira)'
                              : t.saleQuantityLabel}
                          </label>
                          {singleIsGauge && (
                            <span className="text-[9.5px] md:text-[10.5px] text-[#8C7A6B] font-medium block mt-0.5">
                              {t.giraConversionHint}
                            </span>
                          )}
                          <span className="text-[10px] md:text-[11px] text-[#6B5E52] font-mono inline-flex items-center gap-1 mt-0.5 md:mt-1">
                            <span>
                              {t.stockImpactLabel}: {formatUnitQuantity(singleItem.currentStock, singleUnit, language)} →{' '}
                              <strong className={singleRemainingStock === 0 ? 'text-[#DC2626]' : 'text-[#15803D]'}>
                                {formatUnitQuantity(singleRemainingStock, singleUnit, language)}
                              </strong>
                            </span>
                            {singleRemainingStock === 0 && (
                              <AlertTriangle className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#DC2626] inline" />
                            )}
                          </span>
                        </div>

                        {singleIsGauge ? (
                          <GaugeGiraInput
                            size="md"
                            min={singleMinQty}
                            max={Math.max(singleMinQty, singleItem.currentStock)}
                            value={singleQuantity}
                            onChange={val => handleSingleQuantityChange(val)}
                            data-testid="sale-gauge-gira-input"
                          />
                        ) : (
                          <div className="flex items-center gap-1 md:gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSingleQuantityChange(singleQuantity - 1)}
                              disabled={singleQuantity <= singleMinQty}
                              className="w-8 h-8 md:w-9 md:h-9 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] active:scale-95 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-all cursor-pointer"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                            </button>

                            <NumericInput
                              allowDecimal={false}
                              min={singleMinQty}
                              max={Math.max(singleMinQty, singleItem.currentStock)}
                              value={singleQuantity}
                              onValueChange={val => handleSingleQuantityChange(val)}
                              className="w-14 h-8 md:w-16 md:h-9 text-center font-mono font-bold text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                            />

                            <button
                              type="button"
                              onClick={() => handleSingleQuantityChange(singleQuantity + 1)}
                              disabled={singleQuantity >= Math.max(0, singleItem.currentStock)}
                              className="w-8 h-8 md:w-9 md:h-9 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] active:scale-95 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-all cursor-pointer"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      {singleIsGauge && (
                        <div className="flex items-center gap-1 flex-wrap">
                          {[0.25, 0.5, 1, 2.5, 5, 10]
                            .filter(preset => preset <= singleItem.currentStock + 0.0001)
                            .map(preset => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => handleSingleQuantityChange(preset)}
                                className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-2xs border transition-colors cursor-pointer ${
                                  Math.abs(singleQuantity - preset) < 0.001
                                    ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                                    : 'bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#43372E] border-[#DDD3C4]'
                                }`}
                              >
                                {formatUnitQuantity(preset, 'GAUGE', language)}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : null}

                {/* Payment Method Selector */}
                <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] space-y-1.5 md:space-y-2 shrink-0">
                  <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block">
                    {t.paymentMethodLabel}
                  </label>

                  <div className="grid grid-cols-3 gap-1.5 md:gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('CASH')}
                      className={`min-w-0 py-1.5 md:py-2 px-1.5 md:px-2.5 rounded-xs border text-[10.5px] md:text-xs font-semibold text-center leading-tight whitespace-normal break-words flex items-center justify-center transition-all cursor-pointer ${
                        paymentMethod === 'CASH'
                          ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E] shadow-2xs'
                          : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#43372E] hover:bg-[#EFE9DF]'
                      }`}
                    >
                      {t.paymentCash}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaymentMethod('BKASH')}
                      className={`min-w-0 py-1.5 md:py-2 px-1.5 md:px-2.5 rounded-xs border text-[10.5px] md:text-xs font-semibold text-center leading-tight whitespace-normal break-words flex items-center justify-center transition-all cursor-pointer ${
                        paymentMethod === 'BKASH'
                          ? 'bg-[#E11463] text-white border-[#E11463] shadow-2xs'
                          : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#43372E] hover:bg-[#EFE9DF]'
                      }`}
                    >
                      {t.paymentMfs}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaymentMethod('CARD')}
                      className={`min-w-0 py-1.5 md:py-2 px-1.5 md:px-2.5 rounded-xs border text-[10.5px] md:text-xs font-semibold text-center leading-tight whitespace-normal break-words flex items-center justify-center transition-all cursor-pointer ${
                        paymentMethod === 'CARD'
                          ? 'bg-[#1E3A8A] text-white border-[#1E3A8A] shadow-2xs'
                          : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#43372E] hover:bg-[#EFE9DF]'
                      }`}
                    >
                      {t.paymentCard}
                    </button>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Discount & Due + Payment Split + Cash/Change + Customer */}
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[300px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                {/* Discount & Due Inputs */}
                <div className="space-y-1 md:space-y-2">
                  <div className="grid grid-cols-2 gap-2 md:gap-3.5 items-end">
                    {/* Discount Input */}
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px]">
                        <label
                          htmlFor="sale-discount-input"
                          className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] whitespace-nowrap truncate"
                        >
                          {t.discountLabel}
                        </label>
                        {discountBDT > 0 && (
                          <button
                            type="button"
                            onClick={() => setDiscountInput('')}
                            className="text-[9.5px] md:text-xs font-medium text-[#6B5E52] hover:text-[#1F1914] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {language === 'bn' ? 'মুছুন' : 'Clear'}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#8C7A6B]">
                          ৳
                        </span>
                        <input
                          id="sale-discount-input"
                          type="text"
                          inputMode="numeric"
                          value={discountInput}
                          onChange={e => handleDiscountChange(e.target.value)}
                          placeholder="0"
                          className={`w-full pl-6 md:pl-8 pr-2 md:pr-3 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold rounded-xs border focus:outline-none transition-colors ${
                            discountBDT > 0
                              ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#B45309]'
                              : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#1F1914] focus:border-[#2C241E]'
                          }`}
                        />
                      </div>
                    </div>

                    {/* Due Amount Input */}
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px]">
                        <label
                          htmlFor="sale-due-input"
                          className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] whitespace-nowrap truncate"
                        >
                          {language === 'bn' ? 'বাকি (৳)' : 'Due (৳)'}
                        </label>
                        <div className="flex items-center gap-1 md:gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPaidInputOverride(null);
                              setDueInput(netPayable > 0 ? String(netPayable) : '');
                            }}
                            className="px-1.5 md:px-2 py-0.5 md:py-1 text-[9px] md:text-[11px] font-semibold leading-none rounded-2xs bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#C2410C] border border-[#FDBA74] whitespace-nowrap transition-colors cursor-pointer"
                          >
                            {t.fullDueBtn}
                          </button>
                          {dueAmountBDT > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPaidInputOverride(null);
                                setDueInput('');
                              }}
                              className="text-[9.5px] md:text-xs font-medium text-[#6B5E52] hover:text-[#1F1914] whitespace-nowrap cursor-pointer"
                            >
                              {t.clearDueBtn}
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="relative">
                        <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#8C7A6B]">
                          ৳
                        </span>
                        <input
                          id="sale-due-input"
                          type="text"
                          inputMode="numeric"
                          value={dueInput}
                          onChange={e => handleDueChange(e.target.value)}
                          placeholder="0"
                          className={`w-full pl-6 md:pl-8 pr-2 md:pr-3 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold rounded-xs border focus:outline-none transition-colors ${
                            dueAmountBDT > 0
                              ? 'bg-[#FFF7ED] border-[#F97316] text-[#C2410C]'
                              : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#1F1914] focus:border-[#2C241E]'
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Live Paid Now Input (Two-Way Connected to Due) & Remaining Due */}
                <div className="grid grid-cols-2 gap-2 md:gap-3.5 items-end">
                  {/* Paid Now Editable Input */}
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px]">
                      <label
                        htmlFor="sale-paid-now-input"
                        className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] whitespace-nowrap truncate"
                      >
                        {t.paidNowLabel}
                      </label>
                      {dueAmountBDT > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPaidInputOverride(null);
                            setDueInput('');
                          }}
                          className="text-[9.5px] md:text-xs font-medium text-[#15803D] hover:text-[#166534] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {language === 'bn' ? 'পুরো জমা' : 'Full Paid'}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#8C7A6B]">
                        ৳
                      </span>
                      <input
                        id="sale-paid-now-input"
                        type="text"
                        inputMode="numeric"
                        value={paidDisplayValue}
                        onChange={e => handlePaidNowChange(e.target.value)}
                        onBlur={handlePaidNowBlur}
                        placeholder="0"
                        className={`w-full pl-6 md:pl-8 pr-2 md:pr-3 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold rounded-xs border focus:outline-none transition-colors tabular-nums ${
                          paidAmountBDT > 0
                            ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#15803D] focus:border-[#15803D]'
                            : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#6B5E52] focus:border-[#2C241E]'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Remaining Due Mirror */}
                  <div className="min-w-0">
                    <span className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5 min-h-[18px] md:min-h-[22px] leading-tight truncate">
                      {t.remainingDueLabel}
                    </span>
                    <div
                      data-testid="sale-remaining-due-display"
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

                {/* Cash Received & Change Calculator */}
                {paidAmountBDT > 0 && (
                  <div className="pt-2 md:pt-2.5 border-t border-[#F2EFE9] space-y-1.5">
                    <div className="grid grid-cols-2 gap-2 md:gap-3 items-end">
                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label
                            htmlFor="sale-cash-received"
                            className="text-[11px] md:text-xs font-semibold text-[#2C241E] whitespace-nowrap truncate"
                          >
                            {language === 'bn' ? 'ক্রেতা দিয়েছেন (৳)' : 'Cash Received (৳)'}
                          </label>
                          {cashReceivedInput !== '' && (
                            <button
                              type="button"
                              onClick={() => setCashReceivedInput('')}
                              className="text-[9.5px] md:text-[11px] font-medium text-[#6B5E52] hover:text-[#1F1914] cursor-pointer shrink-0"
                            >
                              {language === 'bn' ? 'মুছুন' : 'Clear'}
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-sm text-[#8C7A6B]">
                            ৳
                          </span>
                          <input
                            id="sale-cash-received"
                            type="text"
                            inputMode="numeric"
                            value={cashReceivedInput}
                            onChange={e => handleCashReceivedChange(e.target.value)}
                            placeholder={String(paidAmountBDT)}
                            className={`w-full pl-6 pr-2 py-1.5 md:py-2 text-xs md:text-sm font-mono font-bold rounded-xs border focus:outline-none transition-colors ${
                              hasShortfall
                                ? 'bg-[#FEF2F2] border-[#DC2626] text-[#B91C1C]'
                                : changeAmountBDT > 0
                                  ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#15803D]'
                                  : 'bg-[#FAF8F5] border-[#DDD3C4] text-[#1F1914] focus:border-[#2C241E]'
                            }`}
                          />
                        </div>
                      </div>

                      <div className="min-w-0">
                        <span className="block text-[11px] md:text-xs font-semibold text-[#2C241E] mb-1 truncate">
                          {language === 'bn' ? 'ফেরত / ভাংতি (Change)' : 'Change to Return'}
                        </span>
                        <div
                          className={`w-full px-2.5 py-1.5 md:py-2 rounded-xs border font-mono font-bold text-xs md:text-sm flex items-center justify-between tabular-nums ${
                            hasShortfall
                              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                              : changeAmountBDT > 0
                                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                                : 'bg-[#FAF8F5] border-[#EFE9DF] text-[#6B5E52]'
                          }`}
                        >
                          {hasShortfall ? (
                            <span className="text-[11px] md:text-xs font-sans font-semibold truncate">
                              {language === 'bn'
                                ? `কম ৳${toBanglaDigits(shortfallBDT.toLocaleString())}`
                                : `Short ৳${shortfallBDT.toLocaleString()}`}
                            </span>
                          ) : (
                            <span>
                              ৳
                              {language === 'bn'
                                ? toBanglaDigits(changeAmountBDT.toLocaleString())
                                : changeAmountBDT.toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {hasShortfall && (
                      <div className="flex items-center justify-between gap-2 text-[10px] md:text-[11px] text-[#B91C1C]">
                        <span>
                          {language === 'bn'
                            ? `প্রদেয় ৳${toBanglaDigits(paidAmountBDT.toLocaleString())} এর চেয়ে ৳${toBanglaDigits(shortfallBDT.toLocaleString())} কম হয়েছে।`
                            : `Received is ৳${shortfallBDT.toLocaleString()} short of ৳${paidAmountBDT.toLocaleString()}.`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const nextDue = Math.min(netPayable, dueAmountBDT + shortfallBDT);
                            setDueInput(String(nextDue));
                            setCashReceivedInput('');
                          }}
                          className="px-2 py-0.5 font-semibold rounded-2xs bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#C2410C] border border-[#FDBA74] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {language === 'bn'
                            ? `৳${toBanglaDigits(shortfallBDT.toLocaleString())} বাকি করুন`
                            : `Add ৳${shortfallBDT.toLocaleString()} to Due`}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Customer Name / Mobile Input */}
                <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] space-y-1.5 md:space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="sale-customer-ref"
                      className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] block"
                    >
                      {t.customerRefLabel} {dueAmountBDT > 0 && <span className="text-[#C2410C]">*</span>}
                    </label>
                    {isMissingCustomerForDue ? (
                      <span className="text-[9.5px] md:text-xs font-semibold text-[#DC2626] whitespace-nowrap shrink-0">
                        {language === 'bn' ? 'যেকোনো তথ্য বা নোট লিখুন' : 'Any name or note required'}
                      </span>
                    ) : customerRef.trim().length > 0 ? (
                      <span className="text-[9.5px] md:text-xs font-semibold text-[#15803D] shrink-0">
                        {language === 'bn' ? 'খাতায় সংরক্ষিত হবে' : 'Saves to Ledger'}
                      </span>
                    ) : null}
                  </div>
                  <input
                    id="sale-customer-ref"
                    type="text"
                    value={customerRef}
                    onChange={e => {
                      setCustomerRef(e.target.value);
                      setSelectedSpecialCustomerId(undefined);
                    }}
                    required={dueAmountBDT > 0}
                    placeholder={t.customerRefPlaceholder}
                    className={`w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border rounded-xs text-[#1F1914] focus:outline-none ${
                      isMissingCustomerForDue
                        ? 'border-[#DC2626] bg-[#FEF2F2]/40 focus:border-[#DC2626]'
                        : 'border-[#DDD3C4] focus:border-[#2C241E]'
                    }`}
                  />
                  {specialCustomers.length > 0 && (
                    <div className="flex items-center gap-1 md:gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap">
                      <span className="text-[9.5px] md:text-xs text-[#8C7A6B] font-semibold shrink-0">
                        {language === 'bn' ? 'বিশেষ:' : 'Special:'}
                      </span>
                      {specialCustomers.map(sc => {
                        const val = `${sc.phone} · ${sc.name}`;
                        const isSelected = selectedSpecialCustomerId === sc.id || customerRef.trim() === val;
                        return (
                          <button
                            key={sc.id}
                            type="button"
                            onClick={() => {
                              if (isSelected) {
                                setCustomerRef('');
                                setSelectedSpecialCustomerId(undefined);
                              } else {
                                setCustomerRef(val);
                                setSelectedSpecialCustomerId(sc.id);
                              }
                            }}
                            className={`px-1.5 md:px-2.5 py-0.5 md:py-1 text-[10px] md:text-xs rounded-2xs border transition-colors cursor-pointer shrink-0 ${
                              isSelected
                                ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E]'
                                : 'bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#43372E] border-[#DDD3C4]'
                            }`}
                            title={`${sc.name} (${sc.phone})`}
                          >
                            {sc.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Anchored Footer: Total Bill + Action Buttons */}
          <div className="border-t border-[#E8E2D9] bg-[#FFFFFF] px-3.5 py-2 md:px-5 md:py-3 flex items-center justify-between gap-2 md:gap-3 shrink-0">
            <div className="min-w-0">
              <span className="text-[9px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B] block whitespace-nowrap leading-none">
                {discountBDT > 0 ? t.netPayableAfterDiscount : t.totalBillLabel}
              </span>
              <div className="flex items-baseline gap-1.5 md:gap-2 mt-0.5 md:mt-1 flex-wrap">
                <div className="font-mono font-bold text-base md:text-xl text-[#1F1914] leading-none tabular-nums">
                  <BdtPrice amount={netPayable} iconClassName="w-3.5 h-4 md:w-4 md:h-4.5" />
                </div>
                {discountBDT > 0 && (
                  <span className="text-[10px] md:text-xs line-through text-[#8C7A6B] font-mono tabular-nums">
                    ৳{grossAmount.toLocaleString()}
                  </span>
                )}
                {dueAmountBDT > 0 && (
                  <span className="text-[10px] md:text-xs font-mono font-bold text-[#C2410C] tabular-nums">
                    (
                    {language === 'bn'
                      ? `বাকি ৳${toBanglaDigits(dueAmountBDT.toLocaleString())}`
                      : `Due ৳${dueAmountBDT.toLocaleString()}`}
                    )
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 md:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3 md:px-4 py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
              >
                {t.cancelAction}
              </button>

              <button
                type="submit"
                data-testid="confirm-sale-submit-btn"
                disabled={
                  hasStockError ||
                  totalPieces <= 0 ||
                  isMissingCustomerForDue ||
                  !saleValidation.valid ||
                  hasShortfall
                }
                className="flex items-center justify-center gap-1.5 md:gap-2 px-3.5 md:px-5 py-2 text-xs md:text-[13px] font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] active:scale-[0.99] disabled:opacity-40 disabled:pointer-events-none rounded-xs transition-all shadow-sm cursor-pointer whitespace-nowrap"
              >
                <ShoppingBag className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#E2D4C3]" />
                <span>{t.confirmSaleActionBtn}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
