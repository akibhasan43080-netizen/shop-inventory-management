import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  formatReceiptTimestamp,
  formatMoney,
  formatPaymentMode,
  formatReceiptNumber,
  getReceiptTranslations,
  subscribeToThermalReceipt,
  subscribeToOpenReceiptPreview,
  registerDirectReceiptPrintDispatcher,
  processAndPrintSale,
  resolveReceiptItems,
  formatReceiptLineQty,
  formatReceiptTotalQtySummary,
  PopulatedThermalReceiptState,
} from '../utils/thermalPrint';
import {
  ReceiptPaperMode,
  getSavedReceiptPaperMode,
  saveReceiptPaperMode,
  getReceiptPaperSpec,
  downloadReceiptHtml,
} from '../utils/receiptHtml';
import {
  DirectPrinterStatus,
  getDirectPrinterStatus,
  subscribeDirectPrinter,
  tryAutoReconnectDirectPrinter,
  connectUsbPrinter,
  connectSerialPrinter,
  disconnectDirectPrinter,
  printReceiptDirectly,
} from '../utils/directPrinter';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';
import { Printer, X, RefreshCw, Ruler, Download, Usb, Cable, Unplug } from 'lucide-react';

const DEFAULT_PREVIEW_STATE: PopulatedThermalReceiptState = {
  uniqueBillRecordNo: 'REC-000001',
  productNameOrSP: 'Sample Garment (Admin)',
  sku: 'STORE-GARMENT-01',
  quantity: 1,
  unitPrice: 0,
  subTotal: 0,
  discount: 0,
  amountDue: 0,
  receiveAmount: 0,
  cashAmount: 0,
  cardAmount: 0,
  change: 0,
  modeOfPayment: 'Cash',
  grandTotal: 0,
  dailyInvoiceSerial: 1,
  formattedDate: formatReceiptTimestamp(new Date(), 'en'),
  totalLinePrice: 0,
  items: [
    {
      productName: 'Sample Garment',
      sku: 'STORE-GARMENT-01',
      spec: 'Standard',
      quantity: 1,
      unitPrice: 0,
      totalLinePrice: 0,
    },
  ],
  timestampMs: Date.now(),
};

/**
 * Universal Printer-ready Sales Receipt component supporting 80mm POS thermal rolls,
 * 58mm mini Bluetooth/USB thermal printers, and standard A4/Letter inkjet/laser printers.
 */
export const ThermalReceipt: React.FC = () => {
  const { language } = useLanguage();
  const { branding } = useBranding();
  const rt = getReceiptTranslations(language);

  const [receiptState, setReceiptState] = useState<PopulatedThermalReceiptState>(() => {
    const now = new Date();
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      const savedSerial = parseInt(localStorage.getItem('daily_invoice_serial') || '1', 10);
      return {
        ...DEFAULT_PREVIEW_STATE,
        dailyInvoiceSerial: savedSerial > 0 ? savedSerial : 1,
        formattedDate: formatReceiptTimestamp(now, language),
        timestampMs: now.getTime(),
      };
    }
    return DEFAULT_PREVIEW_STATE;
  });

  const [isPreviewOpen, setIsPreviewOpen] = useState<boolean>(false);
  const [paperMode, setPaperMode] = useState<ReceiptPaperMode>(() => getSavedReceiptPaperMode());
  const [printNotice, setPrintNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [directStatus, setDirectStatus] = useState<DirectPrinterStatus>(() => getDirectPrinterStatus());
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToThermalReceipt(newState => {
      setReceiptState(newState);
      setIsPreviewOpen(true);
    });
    const unsubscribeOpenPreview = subscribeToOpenReceiptPreview(() => {
      setIsPreviewOpen(true);
    });
    const unsubscribePrinter = subscribeDirectPrinter(status => {
      setDirectStatus(status);
    });
    registerDirectReceiptPrintDispatcher({
      isReady: mode => mode !== 'A4' && getDirectPrinterStatus().connected,
      print: async (state, mode, lang) => {
        const res = await printReceiptDirectly(state, mode, lang);
        return { printed: res.printed };
      },
    });
    void tryAutoReconnectDirectPrinter();

    return () => {
      unsubscribe();
      unsubscribeOpenPreview();
      unsubscribePrinter();
      registerDirectReceiptPrintDispatcher(null);
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isPreviewOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPreviewOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPreviewOpen]);

  const showTempNotice = (text: string, tone: 'info' | 'error' = 'info') => {
    setPrintNotice({ tone, text });
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setPrintNotice(null);
      noticeTimerRef.current = null;
    }, 6000);
  };

  const handlePaperModeChange = (nextMode: ReceiptPaperMode) => {
    setPaperMode(nextMode);
    saveReceiptPaperMode(nextMode);
  };

  const handleConnectUsb = async () => {
    const res = await connectUsbPrinter();
    if (res.success && res.deviceName) {
      showTempNotice(rt.directConnectedLabel(res.deviceName), 'info');
    } else if (!res.cancelled && res.error) {
      showTempNotice(res.error, 'error');
    }
  };

  const handleConnectSerial = async () => {
    const res = await connectSerialPrinter();
    if (res.success && res.deviceName) {
      showTempNotice(rt.directConnectedLabel(res.deviceName), 'info');
    } else if (!res.cancelled && res.error) {
      showTempNotice(res.error, 'error');
    }
  };

  const handleDisconnectPrinter = async () => {
    await disconnectDirectPrinter();
    setPrintNotice(null);
  };

  const handleSimulateNewSaleSerial = () => {
    const randomSeed = Math.floor(100000 + Math.random() * 900000);
    processAndPrintSale(
      {
        uniqueBillRecordNo: `REC-${randomSeed}`,
        productNameOrSP:
          language === 'bn'
            ? 'টেস্ট প্রিন্ট পোশাক (কাউন্টার)'
            : 'Test Print Garment (Counter)',
        sku: `${branding.skuPrefix}-TEST-01`,
        quantity: 1,
        unitPrice: 1000,
        subTotal: 1000,
        discount: 0,
        amountDue: 0,
        receiveAmount: 1000,
        cashAmount: 1000,
        cardAmount: 0,
        change: 0,
        modeOfPayment: 'Cash',
        grandTotal: 1000,
        language,
      },
      { skipBrowserPrint: true, language }
    );
  };

  const handleDownloadHtml = (isFallback = false) => {
    downloadReceiptHtml(receiptState, paperMode, language);
    showTempNotice(rt.downloadedNotice(paperSpec.shortLabel, isFallback), 'info');
  };

  const triggerBrowserOsPrint = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    document.body.classList.remove('printing-tag-sheet');
    document.body.classList.add('printing-thermal-receipt');
    document.body.dataset.receiptPaper = paperMode;

    let beforePrintFired = false;
    const onBeforePrint = () => {
      beforePrintFired = true;
    };
    const cleanup = () => {
      document.body.classList.remove('printing-thermal-receipt');
      delete document.body.dataset.receiptPaper;
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', cleanup);
    };

    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', cleanup);

    try {
      window.print();
    } catch {
      cleanup();
      showTempNotice(rt.iframePrintBlockedNotice, 'error');
      return;
    }

    const isEmbeddedFrame = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    // Only alert if a sandboxed parent preview iframe blocked window.print() — NEVER hijack Print into HTML download
    window.setTimeout(() => {
      if (isEmbeddedFrame && !beforePrintFired && document.visibilityState === 'visible') {
        showTempNotice(rt.iframePrintBlockedNotice, 'error');
      }
    }, 400);

    window.setTimeout(cleanup, 3000);
  };

  const handleManualPrint = async () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    // 1. Direct POS Hardware Output (WebUSB / Web Serial ESC/POS) for zero-dialog instant printing
    if (paperMode !== 'A4') {
      const directRes = await printReceiptDirectly(receiptState, paperMode, language);
      if (directRes.printed) {
        showTempNotice(
          rt.directPrintedNotice(directRes.deviceName || 'POS Printer'),
          'info'
        );
        return;
      }
      if (directRes.error) {
        showTempNotice(rt.directPrintErrorNotice(directRes.error), 'error');
      }
    }

    // 2. Native Browser / OS Connected Printer Output (never redirects Print to HTML download)
    triggerBrowserOsPrint();
  };

  const paperSpec = getReceiptPaperSpec(paperMode, language);
  const localizedDate = receiptState.timestampMs
    ? formatReceiptTimestamp(new Date(receiptState.timestampMs), language)
    : language === 'bn'
      ? formatReceiptNumber(receiptState.formattedDate, 'bn')
      : receiptState.formattedDate;
  const localizedSerial = formatReceiptNumber(receiptState.dailyInvoiceSerial, language);
  const receiptItems = resolveReceiptItems(receiptState).map(item =>
    item.sku === DEFAULT_PREVIEW_STATE.sku
      ? { ...item, sku: `${branding.skuPrefix}-GARMENT-01` }
      : item
  );
  const showQtySummaryRow = receiptItems.length > 1 || receiptItems.some(i => i.unit === 'GAUGE');
  const localizedPaymentMode = formatPaymentMode(receiptState.modeOfPayment, language);
  const localizedSpDisplay =
    receiptState.productNameOrSP === DEFAULT_PREVIEW_STATE.productNameOrSP && language === 'bn'
      ? 'স্যাম্পল পোশাক (অ্যাডমিন)'
      : receiptState.productNameOrSP;

  return (
    <>
      {/* 1. ACTUAL PRINT-ONLY THERMAL RECEIPT CONTAINER (81.3mm x 140mm / 3.2in x 5.5in) */}
      <div
        id="store-thermal-receipt"
        className="thermal-receipt-print-container font-semibold text-black"
        aria-hidden="true"
      >
        {/* Header (Center aligned) */}
        <div className="text-center leading-tight">
          <div className="font-extrabold text-[16px] tracking-wide uppercase">
            {rt.brandName}
          </div>
          <div className="text-[11px] font-semibold">{rt.address}</div>
          <div className="text-[11px] font-semibold">{rt.contact}</div>
          <div className="font-extrabold text-[13px] mt-1 inline-block border-b-2 border-black pb-0.5">
            {rt.salesMemo}
          </div>
        </div>

        {/* Top Metadata (Left/Right aligned colon structure) */}
        <div className="mt-1.5 text-[10.5px] font-semibold leading-snug space-y-0.5">
          <div className="flex justify-between items-baseline gap-1">
            <span className="font-bold shrink-0">{rt.spLabel}</span>
            <span id="r-product-name" className="text-right truncate font-bold">
              {localizedSpDisplay}
            </span>
          </div>
          <div className="flex justify-between items-baseline gap-1">
            <span className="font-bold shrink-0">{rt.dateLabel}</span>
            <span id="r-date" className="text-right font-mono font-semibold">
              {localizedDate}
            </span>
          </div>
          <div className="flex justify-between items-baseline gap-2">
            <div>
              <span className="font-bold">{rt.invoiceNoLabel} </span>
              <span id="r-daily-invoice" className="font-mono font-extrabold">
                {localizedSerial}
              </span>
            </div>
            <div className="text-right">
              <span className="font-bold">{rt.billRecordLabel} </span>
              <span id="r-bill-id" className="font-mono font-extrabold">
                {receiptState.uniqueBillRecordNo}
              </span>
            </div>
          </div>
        </div>

        {/* Items Table */}
        <table className="w-full mt-1.5 text-[10.5px] font-semibold border-collapse">
          <thead>
            <tr className="border-t-2 border-b-2 border-dotted border-black font-extrabold">
              <th className="py-0.5 text-left w-[7%]">{rt.colIndex}</th>
              <th className="py-0.5 text-left w-[36%] pr-1">{rt.colItemSku}</th>
              <th className="py-0.5 text-center w-[15%] whitespace-nowrap">{rt.colQty}</th>
              <th className="py-0.5 text-right w-[21%] pr-1.5 whitespace-nowrap">{rt.colUnitPrice}</th>
              <th className="py-0.5 text-right w-[21%] whitespace-nowrap">{language === 'bn' ? 'মোট' : 'Total'}</th>
            </tr>
          </thead>
          <tbody id="r-items-tbody">
            {receiptItems.map((line, idx) => (
              <tr key={`${line.sku}-${idx}`} className="border-b border-dotted border-black align-top">
                <td className="py-1 text-left font-mono font-bold">
                  {formatReceiptNumber(idx + 1, language)}
                </td>
                <td className="py-1 text-left pr-1">
                  {line.productName && (
                    <div className="font-bold leading-tight">{line.productName}</div>
                  )}
                  <div className="font-mono font-semibold break-all text-[9.5px]">
                    {line.sku}
                    {line.spec ? ` (${line.spec})` : ''}
                  </div>
                </td>
                <td className="py-1 text-center font-mono font-bold whitespace-nowrap">
                  {formatReceiptLineQty(line, language)}
                </td>
                <td className="py-1 text-right font-mono font-semibold pr-1.5 whitespace-nowrap">
                  {formatMoney(line.unitPrice, language)}
                </td>
                <td className="py-1 text-right font-mono font-bold whitespace-nowrap">
                  {formatMoney(line.totalLinePrice, language)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {showQtySummaryRow && (
          <div className="flex justify-between items-center text-[9.5px] mt-1 font-mono font-bold">
            <span>
              {language === 'bn'
                ? `মোট আইটেম: ${formatReceiptNumber(receiptItems.length, language)}`
                : `Items: ${receiptItems.length}`}
            </span>
            <span className="font-extrabold">
              {formatReceiptTotalQtySummary(receiptItems, language)}
            </span>
          </div>
        )}

        {/* Financial Summary (Right aligned with colon/tabs) */}
        <div className="receipt-summary-block mt-1 text-[10.5px] font-semibold leading-tight space-y-0.5">
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.subTotalLabel}</span>
            <span id="r-sub-total" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.subTotal, language)}
            </span>
          </div>
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.discountLabel}</span>
            <span id="r-discount" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.discount, language)}
            </span>
          </div>
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.amountDueLabel}</span>
            <span id="r-amount-due" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.amountDue, language)}
            </span>
          </div>
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.receiveAmountLabel}</span>
            <span id="r-receive-amount" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.receiveAmount, language)}
            </span>
          </div>
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.cashAmountLabel}</span>
            <span id="r-cash-amount" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.cashAmount, language)}
            </span>
          </div>
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.cardAmountLabel}</span>
            <span id="r-card-amount" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.cardAmount, language)}
            </span>
          </div>
          <div className="flex justify-end items-baseline">
            <span className="w-28 text-right pr-1">{rt.changeLabel}</span>
            <span id="r-change" className="w-20 text-right font-mono font-bold">
              {formatMoney(receiptState.change, language)}
            </span>
          </div>

          <div className="flex justify-between items-baseline pt-1 border-t-2 border-dotted border-black mt-0.5">
            <span className="font-bold">
              {rt.modeOfPaymentLabel}{' '}
              <span id="r-payment-mode" className="font-extrabold">
                {localizedPaymentMode}
              </span>
            </span>
            <div className="text-right font-extrabold text-[12px]">
              <span>{rt.grandTotalLabel} </span>
              <span id="r-grand-total" className="font-mono text-[12.5px]">
                {formatMoney(receiptState.grandTotal, language)}
              </span>
            </div>
          </div>
        </div>

        {/* Return Policy Footers */}
        <div className="receipt-footer-block mt-1.5 pt-1 border-t-2 border-dotted border-black text-[9.5px] font-semibold leading-tight space-y-0.5">
          <div>{rt.policy1}</div>
          <div>{rt.policy2}</div>
          <div className="text-center font-extrabold text-[11px] tracking-widest pt-0.5">
            {rt.thankYou}
          </div>
          <div className="text-[9px] font-mono font-semibold pt-0.5">
            {rt.printDateLabel} <span id="r-print-date">{localizedDate}</span>
          </div>
        </div>
      </div>

      {/* 2. ON-SCREEN UNIVERSAL RECEIPT PREVIEW MODAL (NO-PRINT) */}
      {isPreviewOpen && typeof document !== 'undefined' && createPortal(
        <div
          data-testid="receipt-preview-modal"
          className="no-print fixed inset-0 z-[10050] bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-3 animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-label={rt.previewTitle}
          onClick={e => {
            if (e.target === e.currentTarget) setIsPreviewOpen(false);
          }}
        >
          <div className="bg-[#2C241E] border border-[#5A4D41] rounded-sm max-w-lg w-full shadow-2xl overflow-hidden flex flex-col max-h-[96vh]">
            {/* Preview Toolbar Header */}
            <div className="px-3.5 py-2 bg-[#1F1914] border-b border-[#43372E] flex items-center justify-between text-[#FAF8F5]">
              <div className="flex items-center gap-2">
                <Ruler className="w-4 h-4 text-[#D4AF37]" />
                <div>
                  <div className="text-xs font-bold tracking-wide">
                    {rt.previewTitle}
                  </div>
                  <div className="text-[10px] font-mono text-[#D1C6B4]">
                    {paperSpec.label}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPreviewOpen(false)}
                className="p-1 rounded-xs text-[#D1C6B4] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label={rt.closeAria}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Universal Printer Paper Size Selector */}
            <div className="px-3.5 py-2 bg-[#251E18] border-b border-[#43372E] flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#D1C6B4]">
                {rt.printerPaperLabel}
              </span>
              <div className="flex items-center gap-1" role="group" aria-label={rt.printerPaperLabel}>
                {(['80mm', '58mm', 'A4'] as ReceiptPaperMode[]).map(mode => {
                  const active = paperMode === mode;
                  const label = getReceiptPaperSpec(mode, language).shortLabel;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handlePaperModeChange(mode)}
                      aria-pressed={active}
                      className={`px-2.5 py-1 rounded-xs text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#FAF8F5] text-[#1F1914]'
                          : 'bg-[#362C24] text-[#D1C6B4] hover:bg-[#43372E] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Direct Hardware POS Printer Bar (USB / Serial ESC/POS for instant zero-dialog print) */}
            {paperMode !== 'A4' && (directStatus.supported || directStatus.connected) && (
              <div className="px-3.5 py-1.5 bg-[#1F1914] border-b border-[#43372E] flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 text-[10.5px] text-[#D1C6B4]">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      directStatus.connected ? 'bg-emerald-400' : 'bg-[#8C7A6B]'
                    }`}
                  />
                  {directStatus.connected ? (
                    <span className="font-semibold text-emerald-300">
                      {rt.directConnectedLabel(directStatus.deviceName || 'POS Printer')}
                    </span>
                  ) : (
                    <span className="font-medium">{rt.directPrinterLabel}</span>
                  )}
                </div>

                {directStatus.connected ? (
                  <button
                    type="button"
                    onClick={handleDisconnectPrinter}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-xs bg-[#362C24] hover:bg-[#43372E] text-[#E2D4C3] text-[10.5px] font-medium transition-colors cursor-pointer"
                  >
                    <Unplug className="w-3 h-3" />
                    <span>{rt.disconnectPrinterBtn}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    {directStatus.usbSupported && (
                      <button
                        type="button"
                        onClick={handleConnectUsb}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-xs bg-[#362C24] hover:bg-[#43372E] text-[#FAF8F5] text-[10.5px] font-semibold transition-colors cursor-pointer"
                      >
                        <Usb className="w-3 h-3 text-[#D4AF37]" />
                        <span>{rt.connectUsbBtn}</span>
                      </button>
                    )}
                    {directStatus.serialSupported && (
                      <button
                        type="button"
                        onClick={handleConnectSerial}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-xs bg-[#362C24] hover:bg-[#43372E] text-[#FAF8F5] text-[10.5px] font-semibold transition-colors cursor-pointer"
                      >
                        <Cable className="w-3 h-3 text-[#D4AF37]" />
                        <span>{rt.connectSerialBtn}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {printNotice && (
              <div
                data-testid="receipt-print-notice"
                className={`px-3.5 py-2 border-b text-[11px] font-medium ${
                  printNotice.tone === 'error'
                    ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                    : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                }`}
              >
                {printNotice.text}
              </div>
            )}

            {/* Paper Viewport (flex-1 min-h-0 + shrink-0 slip ensures tall multi-item receipts grow freely and scroll cleanly) */}
            <div
              data-testid="receipt-preview-viewport"
              className="flex-1 min-h-0 p-2.5 sm:p-4 bg-[#3B3129] overflow-y-auto flex flex-col items-center justify-start"
            >
              <div
                data-testid="receipt-preview-slip"
                data-paper-mode={paperMode}
                data-receipt-lang={language}
                style={{
                  width: paperSpec.slipWidthCss,
                  maxWidth: '100%',
                  fontFamily: "'JetBrains Mono', 'Noto Sans Bengali', ui-monospace, monospace",
                }}
                className={`shrink-0 h-auto overflow-visible bg-white text-black font-semibold shadow-2xl box-border select-text transition-all my-auto ${
                  paperMode === 'A4'
                    ? 'p-5 border border-gray-300'
                    : 'p-[2.5mm] border-t-4 border-b-4 border-dashed border-gray-300'
                } ${paperMode === '58mm' ? 'text-[9.5px]' : ''}`}
              >
                {/* Header (Center aligned) */}
                <div className="text-center leading-tight">
                  <div className={`font-extrabold tracking-wide uppercase ${paperMode === '58mm' ? 'text-[14px]' : paperMode === 'A4' ? 'text-[18px]' : 'text-[16px]'}`}>
                    {rt.brandName}
                  </div>
                  <div className={`font-semibold ${paperMode === '58mm' ? 'text-[10px]' : 'text-[11px]'}`}>
                    {rt.address}
                  </div>
                  <div className={`font-semibold ${paperMode === '58mm' ? 'text-[10px]' : 'text-[11px]'}`}>
                    {rt.contact}
                  </div>
                  <div className="font-extrabold text-[13px] mt-1 inline-block border-b-2 border-black pb-0.5">
                    {rt.salesMemo}
                  </div>
                </div>

                {/* Top Metadata (Left/Right aligned colon structure) */}
                <div className="mt-1.5 text-[10.5px] font-semibold leading-snug space-y-0.5">
                  <div className="flex justify-between items-baseline gap-1">
                    <span className="font-bold shrink-0">{rt.spLabel}</span>
                    <span className="text-right truncate font-bold">
                      {localizedSpDisplay}
                    </span>
                  </div>
                  <div className="flex justify-between items-baseline gap-1">
                    <span className="font-bold shrink-0">{rt.dateLabel}</span>
                    <span className="text-right font-mono font-semibold">
                      {localizedDate}
                    </span>
                  </div>
                  <div className="flex justify-between items-baseline gap-2 flex-wrap">
                    <div>
                      <span className="font-bold">{rt.invoiceNoLabel} </span>
                      <span className="font-mono font-extrabold">
                        {localizedSerial}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold">{rt.billRecordLabel} </span>
                      <span className="font-mono font-extrabold">
                        {receiptState.uniqueBillRecordNo}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full mt-1.5 text-[10.5px] font-semibold border-collapse">
                  <thead>
                    <tr className="border-t-2 border-b-2 border-dotted border-black font-extrabold">
                      <th className="py-0.5 text-left w-[7%]">{rt.colIndex}</th>
                      <th className="py-0.5 text-left w-[36%] pr-1">{rt.colItemSku}</th>
                      <th className="py-0.5 text-center w-[15%] whitespace-nowrap">{rt.colQty}</th>
                      <th className="py-0.5 text-right w-[21%] pr-1.5 whitespace-nowrap">{rt.colUnitPrice}</th>
                      <th className="py-0.5 text-right w-[21%] whitespace-nowrap">{language === 'bn' ? 'মোট' : 'Total'}</th>
                    </tr>
                  </thead>
                  <tbody data-testid="receipt-preview-items-tbody">
                    {receiptItems.map((line, idx) => (
                      <tr key={`${line.sku}-${idx}`} className="border-b border-dotted border-black align-top">
                        <td className="py-1 text-left font-mono font-bold">
                          {formatReceiptNumber(idx + 1, language)}
                        </td>
                        <td className="py-1 text-left pr-1">
                          {line.productName && (
                            <div className="font-bold leading-tight">{line.productName}</div>
                          )}
                          <div className="font-mono font-semibold break-all text-[9.5px]">
                            {line.sku}
                            {line.spec ? ` (${line.spec})` : ''}
                          </div>
                        </td>
                        <td className="py-1 text-center font-mono font-bold leading-tight">
                          {formatReceiptLineQty(line, language)}
                        </td>
                        <td className="py-1 text-right font-mono font-semibold pr-1.5 whitespace-nowrap">
                          {formatMoney(line.unitPrice, language)}
                        </td>
                        <td className="py-1 text-right font-mono font-bold whitespace-nowrap">
                          {formatMoney(line.totalLinePrice, language)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {showQtySummaryRow && (
                  <div className="flex justify-between items-center text-[9.5px] mt-1 font-mono font-bold">
                    <span>
                      {language === 'bn'
                        ? `মোট আইটেম: ${formatReceiptNumber(receiptItems.length, language)}`
                        : `Items: ${receiptItems.length}`}
                    </span>
                    <span className="font-extrabold">
                      {formatReceiptTotalQtySummary(receiptItems, language)}
                    </span>
                  </div>
                )}

                {/* Financial Summary (Right aligned with colon/tabs) */}
                <div className="mt-1 text-[10.5px] font-semibold leading-tight space-y-0.5">
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.subTotalLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.subTotal, language)}
                    </span>
                  </div>
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.discountLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.discount, language)}
                    </span>
                  </div>
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.amountDueLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.amountDue, language)}
                    </span>
                  </div>
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.receiveAmountLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.receiveAmount, language)}
                    </span>
                  </div>
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.cashAmountLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.cashAmount, language)}
                    </span>
                  </div>
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.cardAmountLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.cardAmount, language)}
                    </span>
                  </div>
                  <div className="flex justify-end items-baseline">
                    <span className="w-28 text-right pr-1">{rt.changeLabel}</span>
                    <span className="w-20 text-right font-mono font-bold">
                      {formatMoney(receiptState.change, language)}
                    </span>
                  </div>

                  <div className="flex justify-between items-baseline pt-1 border-t-2 border-dotted border-black mt-0.5 flex-wrap gap-1">
                    <span className="font-bold">
                      {rt.modeOfPaymentLabel}{' '}
                      <span className="font-extrabold">{localizedPaymentMode}</span>
                    </span>
                    <div className="text-right font-extrabold text-[12px]">
                      <span>{rt.grandTotalLabel} </span>
                      <span className="font-mono text-[12.5px]">
                        {formatMoney(receiptState.grandTotal, language)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Return Policy Footers */}
                <div className="mt-1.5 pt-1 border-t-2 border-dotted border-black text-[9.5px] font-semibold leading-tight space-y-0.5">
                  <div>{rt.policy1}</div>
                  <div>{rt.policy2}</div>
                  <div className="text-center font-extrabold text-[11px] tracking-widest pt-0.5">
                    {rt.thankYou}
                  </div>
                  <div className="text-[9px] font-mono font-semibold pt-0.5">
                    {rt.printDateLabel} <span>{localizedDate}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Preview Footer Controls */}
            <div className="px-3.5 py-2 bg-[#1F1914] border-t border-[#43372E] flex items-center justify-between gap-2 flex-wrap">
              {!receiptState.isRetainedLookup ? (
                <button
                  type="button"
                  onClick={handleSimulateNewSaleSerial}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xs bg-[#2C241E] hover:bg-[#43372E] text-[#E2D4C3] border border-[#5A4D41] text-xs font-medium transition-colors cursor-pointer"
                  title={rt.nextInvoiceTitle}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{rt.nextInvoiceBtn}</span>
                </button>
              ) : (
                <span className="text-[10.5px] font-mono text-[#D1C6B4]">
                  #{receiptState.uniqueBillRecordNo}
                </span>
              )}

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => handleDownloadHtml(false)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xs bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] border border-[#5A4D41] text-xs font-semibold transition-colors cursor-pointer"
                  title={rt.htmlPdfTitle}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{rt.htmlPdfBtn}</span>
                </button>
                <button
                  type="button"
                  data-testid="receipt-manual-print-btn"
                  disabled={directStatus.isPrinting}
                  onClick={handleManualPrint}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xs bg-[#FAF8F5] hover:bg-[#EFE9DF] disabled:opacity-60 text-[#1F1914] text-xs font-bold transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{directStatus.isPrinting ? rt.directPrintingBtn : rt.printBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPreviewOpen(false)}
                  className="px-3 py-1.5 rounded-xs bg-[#9A3412] hover:bg-[#7C2D12] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {rt.closeBtn}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
