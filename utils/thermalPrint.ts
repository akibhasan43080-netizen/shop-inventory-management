import { toBanglaDigits } from '../i18n/translations';
import { getActiveBranding } from '../config/branding';
import { StockUnit } from '../types/inventory';
import { formatDualUnitTotals, formatStockQuantity, formatUnitQuantity, roundStockQuantity } from './units';

export type ReceiptLanguage = 'en' | 'bn';

export interface ThermalReceiptLineItem {
  productName?: string;
  sku: string;
  spec?: string;
  unit?: StockUnit;
  pieceUids?: string[];
  quantity: number;
  unitPrice: number;
  totalLinePrice: number;
}

export interface ThermalSalePrintData {
  uniqueBillRecordNo: string; // e.g., REC-876854
  productNameOrSP: string;    // Product Name / Sales Person
  sku: string;                // Primary Item SKU (or summary SKU for multi-item)
  quantity: number;           // Total quantity across all items
  unitPrice: number;          // Unit price (for single-item)
  items?: ThermalReceiptLineItem[]; // Full multi-item line breakdown
  subTotal: number;
  discount: number;
  amountDue: number;
  receiveAmount: number;
  cashAmount: number;
  cardAmount: number;
  change: number;
  modeOfPayment: 'Cash' | 'bKash' | 'Card' | string;
  grandTotal: number;
  language?: ReceiptLanguage;
}

export interface PopulatedThermalReceiptState extends ThermalSalePrintData {
  dailyInvoiceSerial: number;
  formattedDate: string;
  totalLinePrice: number;
  items?: ThermalReceiptLineItem[];
  timestampMs?: number;
  language?: ReceiptLanguage;
  /** Transient UI-only flag indicating this receipt was reopened from historical lookup */
  isRetainedLookup?: boolean;
}

export function resolveReceiptItems(
  receipt: Pick<ThermalSalePrintData, 'items' | 'sku' | 'quantity' | 'unitPrice'> & { totalLinePrice?: number }
): ThermalReceiptLineItem[] {
  if (Array.isArray(receipt.items) && receipt.items.length > 0) {
    return receipt.items.map(item => {
      const rawQty = Number(item.quantity);
      const isGauge = item.unit === 'GAUGE' || (Number.isFinite(rawQty) && !Number.isInteger(rawQty));
      const qty = isGauge
        ? Math.max(0.01, roundStockQuantity(rawQty || 1, true))
        : Math.max(1, roundStockQuantity(rawQty || 1, false));
      const unitPrice = Math.max(0, Math.round(Number(item.unitPrice) || 0));
      const totalLinePrice =
        typeof item.totalLinePrice === 'number' && item.totalLinePrice >= 0
          ? Math.round(item.totalLinePrice)
          : Math.round(qty * unitPrice);
      return {
        ...item,
        unit: item.unit ?? (isGauge ? 'GAUGE' : 'PIECE'),
        quantity: qty,
        unitPrice,
        totalLinePrice,
      };
    });
  }
  const rawQty = Number(receipt.quantity);
  const isGauge = Number.isFinite(rawQty) && !Number.isInteger(rawQty);
  const qty = isGauge
    ? Math.max(0.01, roundStockQuantity(rawQty || 1, true))
    : Math.max(1, roundStockQuantity(rawQty || 1, false));
  const unitPrice = Math.max(0, Math.round(Number(receipt.unitPrice) || 0));
  const totalLinePrice =
    typeof receipt.totalLinePrice === 'number' && receipt.totalLinePrice >= 0
      ? Math.round(receipt.totalLinePrice)
      : Math.round(qty * unitPrice);
  return [
    {
      sku: receipt.sku,
      unit: isGauge ? 'GAUGE' : 'PIECE',
      quantity: qty,
      unitPrice,
      totalLinePrice,
    },
  ];
}

export function formatReceiptLineQty(
  item: Pick<ThermalReceiptLineItem, 'quantity' | 'unit'>,
  language: ReceiptLanguage = 'en'
): string {
  const isGauge = item.unit === 'GAUGE' || (Number.isFinite(item.quantity) && !Number.isInteger(item.quantity));
  if (isGauge) {
    return formatUnitQuantity(item.quantity, 'GAUGE', language);
  }
  return formatStockQuantity(item.quantity, language, false);
}

export function formatReceiptTotalQtySummary(
  items: ThermalReceiptLineItem[],
  language: ReceiptLanguage = 'en'
): string {
  let pieceQty = 0;
  let gaugeQty = 0;
  for (const item of items) {
    const isGauge = item.unit === 'GAUGE' || (Number.isFinite(item.quantity) && !Number.isInteger(item.quantity));
    if (isGauge) {
      gaugeQty += Number(item.quantity) || 0;
    } else {
      pieceQty += Number(item.quantity) || 0;
    }
  }
  const totalsText = formatDualUnitTotals(pieceQty, gaugeQty, language);
  return language === 'bn' ? `মোট পরিমাণ: ${totalsText}` : `Total Qty: ${totalsText}`;
}

export interface ReceiptTranslations {
  brandName: string;
  address: string;
  contact: string;
  salesMemo: string;
  spLabel: string;
  dateLabel: string;
  invoiceNoLabel: string;
  billRecordLabel: string;
  invoiceShortLabel: string;
  billShortLabel: string;
  colIndex: string;
  colItemSku: string;
  colQty: string;
  colUnitPrice: string;
  colTotalPrice: string;
  colTotalShort: string;
  subTotalLabel: string;
  discountLabel: string;
  amountDueLabel: string;
  receiveAmountLabel: string;
  cashAmountLabel: string;
  cardAmountLabel: string;
  cardMfsLabel: string;
  changeLabel: string;
  modeOfPaymentLabel: string;
  payShortLabel: string;
  grandTotalLabel: string;
  policy1: string;
  policy2: string;
  thankYou: string;
  printDateLabel: string;
  previewButton: string;
  previewButtonTitle: string;
  previewTitle: string;
  closeAria: string;
  printerPaperLabel: string;
  nextInvoiceBtn: string;
  nextInvoiceTitle: string;
  htmlPdfBtn: string;
  htmlPdfTitle: string;
  printBtn: string;
  printSavePdfBtn: string;
  closeBtn: string;
  directPrinterLabel: string;
  connectUsbBtn: string;
  connectSerialBtn: string;
  disconnectPrinterBtn: string;
  directConnectedLabel: (name: string) => string;
  directPrintingBtn: string;
  directPrintedNotice: (name: string) => string;
  directPrintErrorNotice: (msg: string) => string;
  iframePrintBlockedNotice: string;
  invoiceHeading: (serial: string) => string;
  downloadedNotice: (paperMode: string, isFallback: boolean) => string;
}

const RECEIPT_TRANSLATIONS: Record<ReceiptLanguage, ReceiptTranslations> = {
  en: {
    brandName: 'YOUR STORE NAME',
    address: '123 Market Street, Your City',
    contact: 'Contact: +880 1XXX-XXXXXX',
    salesMemo: 'Sales Memo',
    spLabel: 'SP :',
    dateLabel: 'Date :',
    invoiceNoLabel: 'Invoice No :',
    billRecordLabel: 'Bill Record :',
    invoiceShortLabel: 'Invoice:',
    billShortLabel: 'Bill:',
    colIndex: '#',
    colItemSku: 'Item (SKU)',
    colQty: 'Qty',
    colUnitPrice: 'U. Price',
    colTotalPrice: 'TotalPrice',
    colTotalShort: 'Total',
    subTotalLabel: 'Sub Total :',
    discountLabel: 'Discount / Less :',
    amountDueLabel: 'Amount Due :',
    receiveAmountLabel: 'Receive Amount :',
    cashAmountLabel: 'Cash Amount :',
    cardAmountLabel: 'Card Amount :',
    cardMfsLabel: 'Card / MFS :',
    changeLabel: 'Change :',
    modeOfPaymentLabel: 'Mode of Payment:',
    payShortLabel: 'Pay:',
    grandTotalLabel: 'Grand Total:',
    policy1: '• Dirty or Used Clothes cannot be Exchanged',
    policy2: '• Sold goods can be exchanged within 7 days with cash memo',
    thankYou: '• THANK YOU *',
    printDateLabel: 'Print Date:',
    previewButton: 'Receipt Preview',
    previewButtonTitle: 'Open Universal Receipt Preview (80mm / 58mm / A4)',
    previewTitle: 'Universal Receipt Preview',
    closeAria: 'Close receipt preview',
    printerPaperLabel: 'Printer / Paper:',
    nextInvoiceBtn: 'Next Invoice #',
    nextInvoiceTitle: 'Test incrementing the Daily Invoice Serial',
    htmlPdfBtn: 'HTML / PDF',
    htmlPdfTitle: 'Download offline printable HTML / PDF receipt',
    printBtn: 'Print',
    printSavePdfBtn: 'Print / Save PDF',
    closeBtn: 'Close',
    directPrinterLabel: 'Direct POS Printer:',
    connectUsbBtn: 'Connect USB',
    connectSerialBtn: 'Serial / BT',
    disconnectPrinterBtn: 'Disconnect',
    directConnectedLabel: name => `Connected: ${name}`,
    directPrintingBtn: 'Sending to Printer...',
    directPrintedNotice: name => `Receipt sent directly to ${name} — printed immediately.`,
    directPrintErrorNotice: msg => `Direct printer error (${msg}). Trying browser print...`,
    iframePrintBlockedNotice:
      'Browser print dialog is blocked inside this preview frame. Connect a USB/Serial POS printer above, or open the app URL in a normal browser tab to print directly.',
    invoiceHeading: serial => `YOUR STORE NAME — Invoice #${serial}`,
    downloadedNotice: (paperMode, isFallback) =>
      isFallback
        ? `Browser print blocked in preview — downloaded printable ${paperMode} receipt HTML.`
        : `Downloaded printable ${paperMode} receipt HTML.`,
  },
  bn: {
    brandName: 'আপনার দোকানের নাম',
    address: '১২৩ মার্কেট রোড, আপনার শহর',
    contact: 'যোগাযোগ: +৮৮০ ১XXX-XXXXXX',
    salesMemo: 'বিক্রয় মেমো',
    spLabel: 'পণ্য / বিক্রেতা :',
    dateLabel: 'তারিখ :',
    invoiceNoLabel: 'ইনভয়েস নং :',
    billRecordLabel: 'বিল নং :',
    invoiceShortLabel: 'ইনভয়েস:',
    billShortLabel: 'বিল:',
    colIndex: 'নং',
    colItemSku: 'পণ্য (SKU)',
    colQty: 'পরিমাণ',
    colUnitPrice: 'দর',
    colTotalPrice: 'মোট',
    colTotalShort: 'মোট',
    subTotalLabel: 'উপ-মোট :',
    discountLabel: 'ছাড় :',
    amountDueLabel: 'বাকি :',
    receiveAmountLabel: 'প্রাপ্ত টাকা :',
    cashAmountLabel: 'নগদ :',
    cardAmountLabel: 'কার্ড / এমএফএস :',
    cardMfsLabel: 'কার্ড / এমএফএস :',
    changeLabel: 'ফেরত :',
    modeOfPaymentLabel: 'পেমেন্ট মাধ্যম:',
    payShortLabel: 'মাধ্যম:',
    grandTotalLabel: 'সর্বমোট:',
    policy1: '• ময়লা বা ব্যবহৃত কাপড় পরিবর্তনযোগ্য নয়',
    policy2: '• বিক্রিত পণ্য ক্যাশ মেমোসহ ৭ দিনের মধ্যে পরিবর্তনযোগ্য',
    thankYou: '• ধন্যবাদ *',
    printDateLabel: 'প্রিন্ট তারিখ:',
    previewButton: 'মেমো প্রিভিউ',
    previewButtonTitle: 'বিক্রয় মেমো প্রিভিউ খুলুন (৮০মিমি / ৫৮মিমি / A4)',
    previewTitle: 'বিক্রয় মেমো প্রিভিউ',
    closeAria: 'মেমো প্রিভিউ বন্ধ করুন',
    printerPaperLabel: 'প্রিন্টার / কাগজ:',
    nextInvoiceBtn: 'পরবর্তী ইনভয়েস #',
    nextInvoiceTitle: 'দৈনিক ইনভয়েস নম্বর টেস্ট করুন',
    htmlPdfBtn: 'HTML / PDF',
    htmlPdfTitle: 'অফলাইন প্রিন্টযোগ্য HTML / PDF মেমো ডাউনলোড করুন',
    printBtn: 'প্রিন্ট',
    printSavePdfBtn: 'প্রিন্ট / PDF সেভ করুন',
    closeBtn: 'বন্ধ করুন',
    directPrinterLabel: 'সরাসরি প্রিন্টার:',
    connectUsbBtn: 'USB প্রিন্টার',
    connectSerialBtn: 'সিরিয়াল / ব্লুটুথ',
    disconnectPrinterBtn: 'বিচ্ছিন্ন',
    directConnectedLabel: name => `সংযুক্ত: ${name}`,
    directPrintingBtn: 'প্রিন্টারে পাঠানো হচ্ছে...',
    directPrintedNotice: name => `${name}-এ সরাসরি প্রিন্ট সিগন্যাল পাঠানো হয়েছে।`,
    directPrintErrorNotice: msg => `সরাসরি প্রিন্ট ত্রুটি (${msg}) — ব্রাউজার প্রিন্ট চালু হচ্ছে...`,
    iframePrintBlockedNotice:
      'প্রিভিউ ফ্রেমে ব্রাউজার প্রিন্ট ডায়ালগ ব্লক করা আছে — উপরের USB/Serial বাটনে প্রিন্টার সংযুক্ত করুন অথবা ব্রাউজারের নতুন ট্যাবে অ্যাপটি খুলে সরাসরি প্রিন্ট করুন।',
    invoiceHeading: serial => `আপনার দোকানের নাম — ইনভয়েস #${serial}`,
    downloadedNotice: (paperMode, isFallback) =>
      isFallback
        ? `প্রিভিউ উইন্ডোতে সরাসরি প্রিন্ট ব্লক থাকায় ${paperMode} প্রিন্টযোগ্য মেমো HTML ডাউনলোড হয়েছে।`
        : `${paperMode} প্রিন্টযোগ্য মেমো HTML ডাউনলোড হয়েছে।`,
  },
};

export function resolveActiveReceiptLanguage(explicit?: ReceiptLanguage): ReceiptLanguage {
  if (explicit === 'bn' || explicit === 'en') return explicit;
  if (typeof document !== 'undefined') {
    const docLang = document.documentElement?.lang;
    if (docLang === 'bn' || docLang === 'en') return docLang;
  }
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem('store_pos_lang_pref_v1');
    if (stored === 'bn' || stored === 'en') return stored;
  }
  return 'en';
}

export function getReceiptTranslations(language: ReceiptLanguage = 'en'): ReceiptTranslations {
  const base = RECEIPT_TRANSLATIONS[language] ?? RECEIPT_TRANSLATIONS.en;
  const active = getActiveBranding(language);
  const brandName = language === 'bn' ? active.storeName : active.storeName.toUpperCase();
  const contactPrefix = language === 'bn' ? 'যোগাযোগ:' : 'Contact:';
  return {
    ...base,
    brandName,
    address: active.location,
    contact: `${contactPrefix} ${active.phone}`,
    invoiceHeading: serial => `${brandName} — ${language === 'bn' ? 'ইনভয়েস' : 'Invoice'} #${serial}`,
  };
}

export function formatReceiptNumber(val: number | string, language: ReceiptLanguage = 'en'): string {
  const str = String(val);
  return language === 'bn' ? toBanglaDigits(str) : str;
}

export function formatPaymentMode(mode: string, language: ReceiptLanguage = 'en'): string {
  const norm = (mode || '').trim().toLowerCase();
  if (!norm) return language === 'bn' ? 'ক্যাশ' : 'Cash';
  if (norm.includes('bkash') || norm.includes('mfs') || norm.includes('বিকাশ') || norm.includes('নগদ')) {
    return language === 'bn' ? 'বিকাশ / নগদ (MFS)' : 'bKash / Nagad (MFS)';
  }
  if (norm.includes('card') || norm.includes('online') || norm.includes('কার্ড') || norm.includes('অনলাইন')) {
    return language === 'bn' ? 'কার্ড / অনলাইন' : 'Card / Online';
  }
  if (norm.includes('cash') || norm.includes('ক্যাশ')) {
    return language === 'bn' ? 'ক্যাশ' : 'Cash';
  }
  return mode;
}

/**
 * Formats a Date into 'DD-MMM-YYYY  hh:mm a' (or localized Bangla equivalent)
 */
export function formatReceiptTimestamp(
  date: Date = new Date(),
  language: ReceiptLanguage = 'en'
): string {
  const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthsBn = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];

  const dd = String(date.getDate()).padStart(2, '0');
  const mmm = (language === 'bn' ? monthsBn : monthsEn)[date.getMonth()];
  const yyyy = date.getFullYear();

  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const isPm = hours >= 12;
  const ampm = language === 'bn' ? (isPm ? 'অপরাহ্ণ' : 'পূর্বাহ্ণ') : (isPm ? 'PM' : 'AM');
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const hh = String(hours).padStart(2, '0');

  const formatted = `${dd}-${mmm}-${yyyy}  ${hh}:${minutes} ${ampm}`;
  return language === 'bn' ? toBanglaDigits(formatted) : formatted;
}

function setElementText(id: string, value: string | number) {
  const el = document.getElementById(id);
  if (el) {
    el.innerText = String(value);
  }
}

export function formatMoney(amount: number, language: ReceiptLanguage = 'en'): string {
  const formatted = Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return language === 'bn' ? toBanglaDigits(formatted) : formatted;
}

type ReceiptListener = (state: PopulatedThermalReceiptState) => void;
const listeners = new Set<ReceiptListener>();
const previewListeners = new Set<() => void>();

export function subscribeToThermalReceipt(listener: ReceiptListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeToOpenReceiptPreview(listener: () => void): () => void {
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
  };
}

export function openReceiptPreviewModal(): void {
  previewListeners.forEach(listener => listener());
}

export interface DirectPrintDispatcher {
  isReady: (paperMode: '80mm' | '58mm' | 'A4') => boolean;
  print: (
    state: PopulatedThermalReceiptState,
    paperMode: '80mm' | '58mm' | 'A4',
    language: ReceiptLanguage
  ) => Promise<{ printed: boolean }>;
}

let registeredDirectDispatcher: DirectPrintDispatcher | null = null;

export function registerDirectReceiptPrintDispatcher(
  dispatcher: DirectPrintDispatcher | null
): void {
  registeredDirectDispatcher = dispatcher;
}

/**
 * Daily Invoice Reset & Instant Thermal Receipt Print Trigger
 * Called the moment the cashier confirms checkout.
 */
export function processAndPrintSale(
  saleData: ThermalSalePrintData,
  options?: { skipBrowserPrint?: boolean; language?: ReceiptLanguage }
): PopulatedThermalReceiptState {
  const activeLanguage = resolveActiveReceiptLanguage(options?.language ?? saleData.language);

  // 1. Calculate Daily Resetting Invoice Serial
  const todayDateStr = new Date().toISOString().slice(0, 10);
  let currentDailySerial = 1;

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    const lastStoredDate = localStorage.getItem('last_sale_date');
    currentDailySerial = parseInt(localStorage.getItem('daily_invoice_serial') || '0', 10);

    if (lastStoredDate !== todayDateStr) {
      currentDailySerial = 1; // New calendar day: reset to 1
      localStorage.setItem('last_sale_date', todayDateStr);
    } else {
      currentDailySerial += 1;
    }
    localStorage.setItem('daily_invoice_serial', currentDailySerial.toString());
  }

  const now = new Date();
  const timestampMs = now.getTime();
  const nowFormatted = formatReceiptTimestamp(now, activeLanguage);
  const resolvedItems = resolveReceiptItems(saleData);
  const totalLinePrice = resolvedItems.reduce((sum, item) => sum + item.totalLinePrice, 0);
  const totalQuantity = roundStockQuantity(
    resolvedItems.reduce((sum, item) => sum + item.quantity, 0),
    true
  );
  const localizedPaymentMode = formatPaymentMode(saleData.modeOfPayment, activeLanguage);

  const populatedState: PopulatedThermalReceiptState = {
    ...saleData,
    quantity: totalQuantity,
    items: resolvedItems,
    modeOfPayment: localizedPaymentMode,
    dailyInvoiceSerial: currentDailySerial,
    formattedDate: nowFormatted,
    totalLinePrice,
    timestampMs,
    language: activeLanguage,
  };

  if (typeof document !== 'undefined') {
    // 2. Populate header & summary DOM fields synchronously
    setElementText('r-daily-invoice', formatReceiptNumber(currentDailySerial, activeLanguage));
    setElementText('r-bill-id', saleData.uniqueBillRecordNo);
    setElementText('r-product-name', saleData.productNameOrSP);
    setElementText('r-date', nowFormatted);

    // Populate Financial Summary Rows
    setElementText('r-sub-total', formatMoney(saleData.subTotal, activeLanguage));
    setElementText('r-discount', formatMoney(saleData.discount, activeLanguage));
    setElementText('r-amount-due', formatMoney(saleData.amountDue, activeLanguage));
    setElementText('r-receive-amount', formatMoney(saleData.receiveAmount, activeLanguage));
    setElementText('r-cash-amount', formatMoney(saleData.cashAmount, activeLanguage));
    setElementText('r-card-amount', formatMoney(saleData.cardAmount, activeLanguage));
    setElementText('r-change', formatMoney(saleData.change, activeLanguage));
    setElementText('r-payment-mode', localizedPaymentMode);
    setElementText('r-grand-total', formatMoney(saleData.grandTotal, activeLanguage));
    setElementText('r-print-date', nowFormatted);
  }

  // Notify React receipt renderer & preview modal subscribers
  listeners.forEach(listener => listener(populatedState));

  // 3. Zero-friction Print Execution:
  // If a direct USB/Serial ESC/POS printer is connected (and paperMode is 80mm/58mm),
  // stream output directly to the hardware printer immediately without browser dialog.
  // Otherwise use native browser/OS print (window.print) after React commits all line rows.
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !options?.skipBrowserPrint) {
    const savedPaper =
      typeof localStorage !== 'undefined' ? localStorage.getItem('store_pos_receipt_paper_size_v1') : null;
    const paperMode: '80mm' | '58mm' | 'A4' =
      savedPaper === '58mm' || savedPaper === 'A4' ? savedPaper : '80mm';

    const triggerBrowserPrint = () => {
      document.body.classList.remove('printing-tag-sheet');
      document.body.classList.add('printing-thermal-receipt');
      document.body.dataset.receiptPaper = paperMode;

      const cleanupPrintMode = () => {
        document.body.classList.remove('printing-thermal-receipt');
        delete document.body.dataset.receiptPaper;
        window.removeEventListener('afterprint', cleanupPrintMode);
      };
      window.addEventListener('afterprint', cleanupPrintMode);

      try {
        window.print();
      } catch {
        cleanupPrintMode();
      }

      setTimeout(cleanupPrintMode, 3000);
    };

    if (registeredDirectDispatcher && registeredDirectDispatcher.isReady(paperMode)) {
      registeredDirectDispatcher
        .print(populatedState, paperMode, activeLanguage)
        .then(res => {
          if (!res.printed) {
            setTimeout(triggerBrowserPrint, 60);
          }
        })
        .catch(() => {
          setTimeout(triggerBrowserPrint, 60);
        });
    } else {
      setTimeout(triggerBrowserPrint, 60);
    }
  }

  return populatedState;
}

/**
 * Reopens an archived/historical receipt preview directly from saved snapshot or ledger
 * reconstruction without incrementing daily_invoice_serial or triggering auto-print.
 */
export function openRetainedThermalReceiptPreview(
  receiptState: PopulatedThermalReceiptState,
  languageOverride?: ReceiptLanguage
): PopulatedThermalReceiptState {
  const activeLanguage = resolveActiveReceiptLanguage(languageOverride ?? receiptState.language);
  const resolvedItems = resolveReceiptItems(receiptState);
  const totalLinePrice = resolvedItems.reduce((sum, item) => sum + item.totalLinePrice, 0);
  const totalQuantity = roundStockQuantity(
    resolvedItems.reduce((sum, item) => sum + item.quantity, 0),
    true
  );
  const localizedPaymentMode = formatPaymentMode(receiptState.modeOfPayment, activeLanguage);
  const effectiveDateStr = receiptState.timestampMs
    ? formatReceiptTimestamp(new Date(receiptState.timestampMs), activeLanguage)
    : receiptState.formattedDate;

  const populatedState: PopulatedThermalReceiptState = {
    ...receiptState,
    quantity: totalQuantity,
    items: resolvedItems,
    totalLinePrice,
    modeOfPayment: localizedPaymentMode,
    formattedDate: effectiveDateStr,
    language: activeLanguage,
    isRetainedLookup: true,
  };

  if (typeof document !== 'undefined') {
    setElementText('r-daily-invoice', formatReceiptNumber(populatedState.dailyInvoiceSerial, activeLanguage));
    setElementText('r-bill-id', populatedState.uniqueBillRecordNo);
    setElementText('r-product-name', populatedState.productNameOrSP);
    setElementText('r-date', effectiveDateStr);
    setElementText('r-sub-total', formatMoney(populatedState.subTotal, activeLanguage));
    setElementText('r-discount', formatMoney(populatedState.discount, activeLanguage));
    setElementText('r-amount-due', formatMoney(populatedState.amountDue, activeLanguage));
    setElementText('r-receive-amount', formatMoney(populatedState.receiveAmount, activeLanguage));
    setElementText('r-cash-amount', formatMoney(populatedState.cashAmount, activeLanguage));
    setElementText('r-card-amount', formatMoney(populatedState.cardAmount, activeLanguage));
    setElementText('r-change', formatMoney(populatedState.change, activeLanguage));
    setElementText('r-payment-mode', localizedPaymentMode);
    setElementText('r-grand-total', formatMoney(populatedState.grandTotal, activeLanguage));
    setElementText('r-print-date', effectiveDateStr);
  }

  listeners.forEach(listener => listener(populatedState));
  return populatedState;
}

// Attach to window for external / console compatibility if needed
if (typeof window !== 'undefined') {
  (window as unknown as { processAndPrintSale?: typeof processAndPrintSale }).processAndPrintSale =
    processAndPrintSale;
}
