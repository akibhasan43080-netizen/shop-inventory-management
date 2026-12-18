import React, { useState, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  PlusCircle, 
  ChevronRight, 
  PackagePlus, 
  FileText,
  Minus,
  Plus,
  Coins,
  Wallet,
  Check
} from 'lucide-react';
import { RestockConfirmationItem, ParentCategory, StockUnit } from '../types/inventory';
import { getParentCategoryLabel as resolveParentCategoryLabel } from '../utils/categories';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { toBanglaDigits } from '../i18n/translations';
import { BdtPrice } from './BdtPrice';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { formatVariantSpec } from '../utils/sku';
import { sanitizeNumericInput } from '../utils/banglaInput';
import {
  formatUnitQuantity,
  getPerUnitSuffix,
  isGaugeParentCategory,
  MIN_GAUGE_GIRA_STEP,
  roundStockQuantity,
} from '../utils/units';

interface RestockConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: RestockConfirmationItem | null;
  initialAmount?: number;
  onConfirmRestock: (params: {
    variantId: string;
    amount: number;
    wholesalePrice: number;
    consignmentRef: string;
    batchNotes: string;
    paidFromDrawer?: boolean;
  }) => void;
}

export const RestockConfirmationModal: React.FC<RestockConfirmationModalProps> = ({
  isOpen,
  onClose,
  item,
  initialAmount = 5,
  onConfirmRestock,
}) => {
  const { t, language } = useLanguage();
  const { isOwnerAdmin } = useAuth();
  const titleId = useId();

  const [amount, setAmount] = useState<number>(initialAmount);
  const [wholesalePriceInput, setWholesalePriceInput] = useState<string>('');
  const [consignmentRef, setConsignmentRef] = useState<string>('');
  const [paidFromDrawer, setPaidFromDrawer] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen && item) {
      const openIsGauge = item.unit === 'GAUGE' || isGaugeParentCategory(item.parentCategory);
      const minOpen = openIsGauge ? MIN_GAUGE_GIRA_STEP : 1;
      setAmount(Math.max(minOpen, roundStockQuantity(initialAmount, openIsGauge)));
      const defaultWholesale =
        typeof item.wholesalePrice === 'number' && item.wholesalePrice > 0
          ? item.wholesalePrice
          : item.unitPrice
            ? Math.round(item.unitPrice * 0.65)
            : 0;
      setWholesalePriceInput(defaultWholesale > 0 ? String(defaultWholesale) : '');
      setConsignmentRef('');
      setPaidFromDrawer(false);
    }
  }, [isOpen, item, initialAmount]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !item || typeof document === 'undefined') return null;

  const isGauge = item.unit === 'GAUGE' || isGaugeParentCategory(item.parentCategory);
  const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
  const minAmt = isGauge ? MIN_GAUGE_GIRA_STEP : 1;

  const retailUnitPrice = item.unitPrice || 0;
  const parsedWholesalePrice = Math.max(0, Math.round(Number(wholesalePriceInput) || 0));
  const effectiveWholesalePrice =
    parsedWholesalePrice > 0
      ? parsedWholesalePrice
      : item.wholesalePrice && item.wholesalePrice > 0
        ? item.wholesalePrice
        : Math.round(retailUnitPrice * 0.65);

  const safeAmount = Math.max(minAmt, roundStockQuantity(amount, isGauge));
  const newTotalStock = roundStockQuantity(item.currentStock + safeAmount, isGauge);
  const batchWholesaleCost = Math.round(effectiveWholesalePrice * safeAmount);
  const unitMarginBDT = Math.max(0, retailUnitPrice - effectiveWholesalePrice);

  const handleAmountChange = (newAmt: number) => {
    setAmount(Math.max(minAmt, Math.min(10000, roundStockQuantity(newAmt, isGauge))));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (safeAmount <= 0) return;

    const trimmedRef = consignmentRef.trim();
    const perUnitBn = getPerUnitSuffix(unit, 'bn');
    const qtyBn = formatUnitQuantity(safeAmount, unit, 'bn');
    const wholesaleNote =
      isOwnerAdmin && effectiveWholesalePrice > 0
        ? ` · পাইকারি দর: ৳${effectiveWholesalePrice.toLocaleString()}${perUnitBn}`
        : '';
    const batchNotes = trimmedRef
      ? `নতুন মাল রিসিভ · চালান/রেফারেন্স: ${trimmedRef} (+${qtyBn})${wholesaleNote}`
      : `নতুন মাল রিসিভ (+${qtyBn})${wholesaleNote}`;

    onConfirmRestock({
      variantId: item.variantId,
      amount: safeAmount,
      wholesalePrice: isOwnerAdmin ? effectiveWholesalePrice : 0,
      consignmentRef: trimmedRef,
      batchNotes,
      paidFromDrawer: isOwnerAdmin ? paidFromDrawer : false,
    });
  };

  const getParentCategoryLabel = (cat: ParentCategory) =>
    resolveParentCategoryLabel(cat, language);

  const formatNumber = (num: number) => {
    return language === 'bn' ? toBanglaDigits(num) : num.toString();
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
            <div className="w-7 h-7 md:w-8.5 md:h-8.5 rounded-xs bg-[#15803D] text-[#FAF8F5] flex items-center justify-center shadow-xs shrink-0">
              <PackagePlus className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#DCFCE7]" />
            </div>
            <div className="min-w-0">
              <span className="text-[9.5px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B] block leading-none">
                {t.confirmRestockModalKicker}
              </span>
              <h2 id={titleId} className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight mt-0.5 truncate">
                {t.confirmRestockModalTitle}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] p-1.5 rounded-xs transition-colors cursor-pointer shrink-0"
            aria-label={t.dismiss}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <div className="p-2.5 md:p-4 overflow-y-auto flex-1">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
              {/* LEFT COLUMN: Garment Identification + Inbound Quantity Stepper */}
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2.5 md:gap-3.5 shadow-2xs">
                {/* Garment Identification */}
                <div className="space-y-1 md:space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] md:text-xs text-[#8C7A6B]">
                    <span className="font-semibold text-[#1F1914]">
                      {getParentCategoryLabel(item.parentCategory)}
                    </span>
                    <ChevronRight className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#B8A99B] shrink-0" />
                    <span className="font-medium text-[#43372E] truncate">
                      {item.categoryName}
                    </span>
                    <span className="ml-auto font-mono text-[10px] md:text-xs font-bold text-[#1F1914] bg-[#EFE9DF] px-1.5 py-0.5 md:px-2 md:py-1 rounded-2xs shrink-0">
                      {item.sku}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 md:gap-3 pt-1 md:pt-2.5 border-t border-[#F2EFE9]">
                    <div className="min-w-0">
                      <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] truncate leading-tight">
                        {item.productName}
                      </h3>
                      <div className="text-[10.5px] md:text-xs text-[#6B5E52] flex items-center gap-1.5 md:gap-2 flex-wrap mt-0.5 md:mt-1">
                        <span className="font-medium">{formatVariantSpec(item.size, item.color)}</span>
                        <span className="text-[#DDD3C4]">|</span>
                        <span>
                          {t.currentInStockLabel}{' '}
                          <strong className="font-mono text-[#1F1914]">
                            {formatUnitQuantity(item.currentStock, unit, language)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {retailUnitPrice > 0 && (
                      <div className="text-right shrink-0">
                        <span className="text-[9px] md:text-[10.5px] uppercase font-bold text-[#8C7A6B] block tracking-wider leading-none">
                          {t.retailPriceShort}
                        </span>
                        <div className="font-mono font-bold text-sm md:text-lg text-[#1F1914] mt-0.5 md:mt-1">
                          <BdtPrice amount={retailUnitPrice} iconClassName="w-3 h-3.5 md:w-3.5 md:h-4" />
                          {isGauge && (
                            <span className="text-[10px] md:text-xs font-normal text-[#8C7A6B] ml-0.5">
                              {getPerUnitSuffix(unit, language)}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Inbound Quantity Stepper */}
                <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] flex items-center justify-between gap-2 md:gap-3 flex-wrap">
                  <div className="min-w-0">
                    <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block leading-tight">
                      {isGauge
                        ? language === 'bn'
                          ? 'যোগ হবে (গজ ও গিরা)'
                          : 'Restock Quantity (Gauge & Gira)'
                        : t.restockQuantityLabel}
                    </label>
                    {isGauge && (
                      <span className="text-[9.5px] md:text-[10.5px] text-[#8C7A6B] font-medium block mt-0.5">
                        {t.giraConversionHint}
                      </span>
                    )}
                    <span className="text-[10px] md:text-[11px] text-[#6B5E52] font-mono block mt-0.5 md:mt-1">
                      {t.stockImpactLabel}: {formatUnitQuantity(item.currentStock, unit, language)} →{' '}
                      <strong className="text-[#15803D]">
                        {formatUnitQuantity(newTotalStock, unit, language)} (+{formatUnitQuantity(safeAmount, unit, language)})
                      </strong>
                    </span>
                  </div>

                  {isGauge ? (
                    <GaugeGiraInput
                      size="md"
                      min={minAmt}
                      max={10000}
                      value={safeAmount}
                      onChange={val => handleAmountChange(val)}
                      data-testid="restock-gauge-gira-input"
                    />
                  ) : (
                    <div className="flex items-center gap-1 md:gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAmountChange(safeAmount - 1)}
                        disabled={safeAmount <= minAmt}
                        className="w-8 h-8 md:w-9 md:h-9 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] active:scale-95 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-all cursor-pointer"
                        aria-label="Decrease restock quantity"
                      >
                        <Minus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                      </button>

                      <NumericInput
                        allowDecimal={false}
                        min={minAmt}
                        max={10000}
                        value={safeAmount}
                        onValueChange={val => handleAmountChange(val)}
                        className="w-14 h-8 md:w-16 md:h-9 text-center font-mono font-bold text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                      />

                      <button
                        type="button"
                        onClick={() => handleAmountChange(safeAmount + 1)}
                        className="w-8 h-8 md:w-9 md:h-9 rounded-xs bg-[#FAF8F5] border border-[#DDD3C4] text-[#1F1914] hover:bg-[#EFE9DF] active:scale-95 flex items-center justify-center transition-all cursor-pointer"
                        aria-label="Increase restock quantity"
                      >
                        <Plus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Stock Valuation / Tag Minting Note (balances Left Column cleanly on PC) */}
                <div className="flex items-center justify-between text-[10.5px] md:text-xs bg-[#FAF8F5] px-2.5 py-1.5 md:px-3.5 md:py-2.5 rounded-xs border border-[#EFE9DF]">
                  <span className="text-[#6B5E52]">
                    {isGauge
                      ? language === 'bn'
                        ? 'রোল বারকোড স্টক (SKU ভিত্তিক):'
                        : 'Roll SKU Stock Intake:'
                      : language === 'bn'
                        ? 'নতুন ইউনিক পিস ট্যাগ:'
                        : 'New Unique Piece Tags:'}
                  </span>
                  <strong className="font-mono md:text-sm text-[#15803D]">
                    +{formatUnitQuantity(safeAmount, unit, language)}
                  </strong>
                </div>
              </div>

              {/* RIGHT COLUMN: Wholesale & Payment (Owner) + Consignment Lot Ref */}
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                {isOwnerAdmin ? (
                  <>
                    {/* Wholesale Price per Unit & Margin (Owner Admin Only) */}
                    <div className="space-y-1 md:space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] md:text-[13px] font-semibold text-[#78350F] flex items-center gap-1.5">
                          <Coins className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#B45309] shrink-0" />
                          <span>{t.restockWholesaleInputLabel}</span>
                        </label>
                        <span className="text-[10px] md:text-xs font-mono text-[#78350F] shrink-0">
                          {language === 'bn' ? 'মুনাফা:' : 'Margin:'}{' '}
                          <strong className="text-[#15803D]">
                            +৳{formatNumber(unitMarginBDT)}{getPerUnitSuffix(unit, language)}
                          </strong>
                        </span>
                      </div>

                      <div className="relative">
                        <span className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 font-mono font-bold text-xs md:text-base text-[#92400E]">
                          ৳
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={wholesalePriceInput}
                          onChange={e => setWholesalePriceInput(sanitizeNumericInput(e.target.value, { allowDecimal: true }))}
                          placeholder={language === 'bn' ? 'যেমন: ২১০০' : 'e.g. 2100'}
                          className="w-full pl-6 md:pl-8 pr-2.5 md:pr-3.5 py-1.5 md:py-2.5 text-xs md:text-base font-mono font-bold bg-[#FFFBEB] border border-[#F59E0B] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#B45309]"
                          required
                        />
                      </div>
                    </div>

                    {/* Payment Source Toggle (Owner Admin Only) */}
                    <div className="pt-2 md:pt-4 border-t border-[#F2EFE9] space-y-1.5 md:space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] flex items-center gap-1.5">
                          <Wallet className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#B45309] shrink-0" />
                          <span>{t.restockPaymentSourceLabel}</span>
                        </span>
                        {paidFromDrawer && (
                          <span className="text-[9.5px] md:text-xs font-mono font-bold px-1.5 md:px-2 py-0.5 rounded-2xs bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] shrink-0">
                            -৳{formatNumber(batchWholesaleCost)}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 md:gap-2.5">
                        <button
                          type="button"
                          onClick={() => setPaidFromDrawer(false)}
                          className={`py-1.5 md:py-3 px-2 md:px-3 rounded-xs text-[10.5px] md:text-[13px] font-semibold border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                            !paidFromDrawer
                              ? 'bg-[#2C241E] text-[#FAF8F5] border-[#2C241E] shadow-2xs'
                              : 'bg-[#FAF8F5] text-[#6B5E52] border-[#DDD3C4] hover:bg-[#EFE9DF]'
                          }`}
                        >
                          {!paidFromDrawer && <Check className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#D4AF37] shrink-0" />}
                          <span className="truncate">{t.restockPayExternalPill}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPaidFromDrawer(true)}
                          className={`py-1.5 md:py-3 px-2 md:px-3 rounded-xs text-[10.5px] md:text-[13px] font-semibold border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                            paidFromDrawer
                              ? 'bg-[#B91C1C] text-white border-[#991B1B] shadow-2xs'
                              : 'bg-[#FAF8F5] text-[#78350F] border-[#F59E0B] hover:bg-[#FEF3C7]'
                          }`}
                        >
                          {paidFromDrawer && <Check className="w-3 h-3 md:w-3.5 md:h-3.5 text-white shrink-0" />}
                          <span className="truncate">{t.restockPayFromDrawerPill}</span>
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  /* Staff Stock Intake Summary (Zero wholesale data leaked) */
                  <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-xs p-2.5 md:p-4 space-y-1 md:space-y-2.5 text-xs md:text-sm">
                    <span className="text-[10px] md:text-xs uppercase tracking-wider font-semibold text-[#15803D] block">
                      {language === 'bn' ? 'স্টক রিসিভ সারাংশ' : 'Stock Intake Summary'}
                    </span>
                    <div className="flex items-center justify-between text-[11px] md:text-sm text-[#43372E]">
                      <span>{language === 'bn' ? 'বর্তমান স্টক:' : 'Current Stock:'}</span>
                      <strong className="font-mono">{formatUnitQuantity(item.currentStock, unit, language)}</strong>
                    </div>
                    <div className="flex items-center justify-between text-[11px] md:text-sm text-[#15803D]">
                      <span>{language === 'bn' ? 'নতুন যুক্ত হবে:' : 'Incoming Intake:'}</span>
                      <strong className="font-mono">+{formatUnitQuantity(safeAmount, unit, language)}</strong>
                    </div>
                    <div className="flex items-center justify-between text-xs md:text-base font-bold text-[#15803D] pt-1 md:pt-2 border-t border-[#BBF7D0]">
                      <span>{language === 'bn' ? 'রিস্টকের পর মোট:' : 'Projected Total:'}</span>
                      <span className="font-mono">{formatUnitQuantity(newTotalStock, unit, language)}</span>
                    </div>
                  </div>
                )}

                {/* Consignment / Lot Reference */}
                <div className="pt-2 md:pt-4 border-t border-[#F2EFE9] space-y-1 md:space-y-2">
                  <label className="text-[11px] md:text-[13px] font-semibold text-[#2C241E] flex items-center gap-1.5">
                    <FileText className="w-3 h-3 md:w-3.5 md:h-3.5 text-[#644A32] shrink-0" />
                    <span>{t.consignmentRefLabel}</span>
                  </label>
                  <input
                    type="text"
                    value={consignmentRef}
                    onChange={e => setConsignmentRef(e.target.value)}
                    placeholder={t.consignmentPlaceholder}
                    className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 md:gap-3 px-3.5 py-2 md:px-5 md:py-3 border-t border-[#E8E2D9] bg-[#FFFFFF] shrink-0">
            <div className="min-w-0">
              {isOwnerAdmin ? (
                <>
                  <span className="text-[9px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#92400E] block whitespace-nowrap leading-none">
                    {language === 'bn' ? 'মোট পাইকারি ক্রয় মূল্য' : 'Batch Wholesale Cost'}
                  </span>
                  <div className="font-mono font-bold text-base md:text-xl text-[#B45309] leading-none mt-0.5 md:mt-1">
                    <BdtPrice amount={batchWholesaleCost} iconClassName="w-3.5 h-4 md:w-4 md:h-4.5" />
                  </div>
                </>
              ) : (
                <>
                  <span className="text-[9px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#15803D] block whitespace-nowrap leading-none">
                    {language === 'bn' ? 'রিস্টকের পর মোট স্টক' : 'New Total Stock'}
                  </span>
                  <div className="font-mono font-bold text-base md:text-xl text-[#15803D] leading-none mt-0.5 md:mt-1">
                    {formatUnitQuantity(newTotalStock, unit, language)}
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-1.5 md:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3 md:px-4 py-2 md:py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
              >
                {t.cancelBtn}
              </button>

              <button
                type="submit"
                disabled={safeAmount <= 0}
                className="flex items-center justify-center gap-1.5 md:gap-2 px-3.5 md:px-5 py-2 md:py-2 text-xs md:text-[13px] font-bold text-white bg-[#15803D] hover:bg-[#166534] active:scale-[0.99] disabled:opacity-40 disabled:pointer-events-none rounded-xs transition-all shadow-sm cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#DCFCE7]" />
                <span>{t.confirmRestockActionBtn}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
