import React, { useState } from 'react';
import { ShoppingBag, Trash2, ArrowRight, AlertTriangle } from 'lucide-react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { BdtPrice } from './BdtPrice';
import { SaleConfirmationModal, MultiItemConfirmPayload } from './SaleConfirmationModal';
import { processAndPrintSale } from '../utils/thermalPrint';
import { formatVariantSpec } from '../utils/sku';
import { formatMultiItemSummaryLabel } from '../utils/posCart';
import { formatDualUnitTotals } from '../utils/units';
import { playScanSuccessSound, playAlertSound } from '../utils/sound';

interface ActiveBillBarProps {
  activeTab: string;
}

/**
 * Persistent Active POS Bill Bar & Global Multi-Item Checkout Host.
 * Allows scanning/adding products across Scanner and Stock Catalog into ONE shared customer bill,
 * then checking out once to generate ONE receipt, ONE payment/discount/due split, and atomic stock updates.
 */
export const ActiveBillBar: React.FC<ActiveBillBarProps> = ({ activeTab }) => {
  const {
    posCart,
    posCartTotals,
    updatePosCartQty,
    removeFromPosCart,
    clearPosCart,
    completeMultiItemPosSale,
    isCartCheckoutOpen,
    setIsCartCheckoutOpen,
    saveRetainedReceipt,
  } = useInventory();
  const { language, formatNumber } = useLanguage();
  const { isStaff, staffMemberName } = useAuth();
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const handleConfirmMultiItemSale = (payload: MultiItemConfirmPayload) => {
    setCheckoutError(null);
    const channelLabel = activeTab === 'inventory' ? 'Catalog POS' : 'POS Scanner';
    const operatorText = isStaff
      ? staffMemberName || (language === 'bn' ? 'স্টাফ' : 'Staff')
      : language === 'bn'
        ? 'অ্যাডমিন'
        : 'Owner';

    const res = completeMultiItemPosSale({
      items: payload.items.map(line => ({
        variantId: line.variantId,
        quantity: line.quantity,
        scannedPieceUids: line.scannedPieceUids,
      })),
      paymentMethod: payload.paymentMethod,
      customerRef: payload.customerRef,
      specialCustomerId: payload.specialCustomerId,
      discountBDT: payload.discountBDT,
      dueAmountBDT: payload.dueAmountBDT,
      receiptNumber: payload.receiptNumber,
      operatorLabel: operatorText,
      channelLabel,
    });

    if (!res.success) {
      playAlertSound();
      setCheckoutError(res.message);
      return;
    }

    playScanSuccessSound();
    clearPosCart();
    setIsCartCheckoutOpen(false);

    const summaryTitle = formatMultiItemSummaryLabel(payload.items, language);
    const spDisplay =
      payload.items.length > 1
        ? `${operatorText} (${language === 'bn' ? `${formatNumber(payload.items.length)} আইটেম` : `${payload.items.length} items`})`
        : `${summaryTitle} (${operatorText})`;
    const receiptItems = payload.items.map(line => ({
      productName: line.productName,
      sku: line.sku,
      unit: line.unit,
      spec: formatVariantSpec(line.size, line.color, '/'),
      pieceUids: line.scannedPieceUids,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      totalLinePrice: Math.round(line.unitPrice * line.quantity),
    }));

    const effectiveReceived = payload.receivedAmountBDT;
    const effectiveChange = Math.max(0, Math.round(payload.changeAmountBDT || 0));

    const populatedReceipt = processAndPrintSale(
      {
        uniqueBillRecordNo: res.receiptNumber || payload.receiptNumber,
        productNameOrSP: spDisplay,
        sku:
          receiptItems.length === 1
            ? `${receiptItems[0].sku}${receiptItems[0].spec ? ` (${receiptItems[0].spec})` : ''}`
            : `${receiptItems[0].sku} (+${receiptItems.length - 1})`,
        quantity: Math.round(receiptItems.reduce((sum, l) => sum + l.quantity, 0) * 100) / 100,
        unitPrice: receiptItems[0]?.unitPrice ?? 0,
        items: receiptItems,
        subTotal: payload.grossBDT,
        discount: payload.discountBDT,
        amountDue: payload.dueAmountBDT,
        receiveAmount: effectiveReceived,
        cashAmount: payload.paymentMethod === 'CASH' ? effectiveReceived : 0,
        cardAmount: payload.paymentMethod !== 'CASH' ? effectiveReceived : 0,
        change: effectiveChange,
        modeOfPayment:
          payload.paymentMethod === 'CASH'
            ? language === 'bn'
              ? 'ক্যাশ'
              : 'Cash'
            : payload.paymentMethod === 'BKASH'
              ? language === 'bn'
                ? 'বিকাশ / নগদ (MFS)'
                : 'bKash / Nagad (MFS)'
              : language === 'bn'
                ? 'কার্ড / অনলাইন'
                : 'Card / Online',
        grandTotal: payload.totalBDT,
        language,
      },
      { language }
    );
    saveRetainedReceipt(populatedReceipt);
  };

  if (posCart.length === 0 && !isCartCheckoutOpen) {
    return null;
  }

  return (
    <>
      {/* Compact Floating Active Bill Bar (never exceeds mobile sticky budget, clears bottom nav cleanly) */}
      {posCart.length > 0 && !isCartCheckoutOpen && (
        <div
          data-testid="active-bill-bar"
          className={`no-print fixed bottom-[76px] lg:bottom-6 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-md ${
            activeTab === 'scanner' ? 'lg:hidden' : ''
          }`}
        >
          {checkoutError && (
            <div className="mb-1.5 px-3 py-1.5 bg-[#FEF2F2] border border-[#FCA5A5] rounded-xs text-[11px] text-[#991B1B] flex items-center gap-1.5 shadow-md">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{checkoutError}</span>
            </div>
          )}
          <div className="bg-[#1F1914] text-[#FAF8F5] border border-[#43372E] rounded-sm px-3 py-2 sm:px-4 sm:py-2.5 shadow-xl flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xs bg-[#2C241E] border border-[#5A4D41] flex items-center justify-center shrink-0">
                <ShoppingBag className="w-4 h-4 text-[#D4AF37]" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] sm:text-xs font-semibold text-[#FAF8F5] truncate">
                  {language === 'bn'
                    ? `চলতি বিল · ${formatNumber(posCartTotals.lineCount)}টি আইটেম (${formatDualUnitTotals(posCartTotals.pieceCount, posCartTotals.gaugeCount, language)})`
                    : `Active Bill · ${posCartTotals.lineCount} item${posCartTotals.lineCount > 1 ? 's' : ''} (${formatDualUnitTotals(posCartTotals.pieceCount, posCartTotals.gaugeCount, language)})`}
                </div>
                <div className="font-mono font-bold text-xs sm:text-sm text-[#E2D4C3] tabular-nums leading-tight">
                  <BdtPrice amount={posCartTotals.grossBDT} iconClassName="w-3 h-3" />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={clearPosCart}
                aria-label={language === 'bn' ? 'বিল খালি করুন' : 'Clear active bill'}
                className="p-2 rounded-xs bg-[#2C241E] hover:bg-[#43372E] text-[#D1C6B4] hover:text-white border border-[#5A4D41] transition-colors cursor-pointer"
                title={language === 'bn' ? 'বিল খালি করুন' : 'Clear bill'}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="active-bill-checkout-btn"
                onClick={() => {
                  setCheckoutError(null);
                  setIsCartCheckoutOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xs bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#1F1914] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>{language === 'bn' ? 'বিল চেকআউট' : 'Checkout Bill'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Multi-Item Checkout Modal */}
      <SaleConfirmationModal
        isOpen={isCartCheckoutOpen}
        onClose={() => setIsCartCheckoutOpen(false)}
        items={posCart}
        onUpdateItemQty={updatePosCartQty}
        onRemoveItem={removeFromPosCart}
        onConfirmMultiItemSale={handleConfirmMultiItemSale}
      />
    </>
  );
};
