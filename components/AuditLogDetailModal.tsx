import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  InventoryLog,
  Variant,
  Product,
  Category,
  DueRecord,
  DrawerTransaction,
  SpecialCustomer,
  SpecialCustomerTransaction,
  GeneralCustomerSaleRecord,
  StockPiece,
  DefectedItemRecord,
  StockUnit,
} from '../types/inventory';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { openRetainedThermalReceiptPreview } from '../utils/thermalPrint';
import { resolveRetainedReceiptForBill } from '../utils/receiptRetention';
import { planVoidSaleBill, VoidSaleBillPlan } from '../utils/voidBill';
import { planUndoStockLog, UndoStockLogPlan } from '../utils/undoStockLog';
import { BdtPrice } from './BdtPrice';
import { formatDateTime } from '../utils/formatters';
import {
  getReturnLogQuantity,
  isDueCollectionDrawerTransaction,
  isExchangeInventoryLog,
  isReturnCreditPaymentEntry,
  isReturnInventoryLog,
  normalizeReceiptCode,
} from '../utils/ledger';
import { formatAuditNoteForDisplay } from '../utils/auditNotes';
import {
  getParentCategoryLabel,
  getParentCategorySearchKeywords,
  getSubCategoryLabel,
} from '../utils/categories';
import {
  formatDualUnitTotals,
  formatStockQuantity,
  formatUnitQuantity,
  getPerUnitSuffix,
  getUnitLabel,
  isGaugeParentCategory,
  resolveStockUnit,
} from '../utils/units';
import {
  X,
  Package,
  ArrowDownRight,
  ArrowUpRight,
  RefreshCcw,
  Receipt,
  User,
  Phone,
  CreditCard,
  Wallet,
  BookOpen,
  Tag,
  ExternalLink,
  Layers,
  Clock,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  FileText,
  ArrowLeftRight,
  Ban,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';

// Convert Bangla digits to English digits for normalized cross-language search
export const normalizeDigitsToEn = (input: string): string => {
  const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(input || '').replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
};

export interface EnrichedAuditLogData {
  log: InventoryLog;
  variant?: Variant;
  product?: Product;
  category?: Category;
  parentCategoryLabelEn: string;
  parentCategoryLabelBn: string;
  subCategoryLabelEn: string;
  subCategoryLabelBn: string;
  unit: StockUnit;
  receiptNumber: string | null;
  isReturn: boolean;
  isExchange: boolean;
  exchangeCreditBDT: number;
  exchangeRefReceipt: string | null;
  exchangedToReceipt: string | null;
  exchangedToSku: string | null;
  exchangedToProductName: string | null;
  isPaidFromDrawer: boolean;
  isRefundedFromDrawer: boolean;
  paymentMethod: string | null;
  customerInfo: {
    name?: string;
    phone?: string;
    address?: string;
    ref?: string;
    isSpecialCustomer: boolean;
  } | null;
  financials: {
    quantity: number;
    unitRetailPrice: number;
    unitWholesalePrice: number;
    grossRetailTotal: number;
    discountAmount: number;
    netSaleTotal: number;
    totalWholesaleCost: number;
    estimatedProfit: number;
    paidAmount?: number;
    dueAmount?: number;
    saleTimeDueAmount?: number;
    returnWaivedDueAmount?: number;
    collectedDueAmount?: number;
    refundAmount?: number;
  };
  linkedDue?: DueRecord;
  linkedGeneralSale?: GeneralCustomerSaleRecord;
  linkedSpecialCustomer?: {
    customer: SpecialCustomer;
    transaction?: SpecialCustomerTransaction;
  };
  linkedDrawerTransactions: DrawerTransaction[];
  searchableText: string;
}

const getSubCategoryBn = (name: string): string => {
  const translated = getSubCategoryLabel(name, 'bn');
  if (translated !== name) return translated;
  switch (name.toLowerCase()) {
    case 'sharee':
      return 'শাড়ি শাড়ি';
    default:
      return name;
  }
};

const getParentCategoryBn = (cat: string): string => {
  const keywords = getParentCategorySearchKeywords(cat as any);
  return keywords || cat;
};

export function enrichAuditLog(
  log: InventoryLog,
  variants: Variant[],
  products: Product[],
  categories: Category[],
  dues: DueRecord[],
  drawerTransactions: DrawerTransaction[],
  specialCustomers: SpecialCustomer[],
  generalCustomerSales: GeneralCustomerSaleRecord[]
): EnrichedAuditLogData {
  const variant = variants.find((v) => v.id === log.variant_id || v.sku === log.sku);
  const product = products.find(
    (p) => p.id === (log.product_id || variant?.product_id) || p.name === log.product_name
  );
  const category = categories.find((c) => c.id === product?.category_id);

  const parentCat = product?.parent_category || category?.parent_category || 'MALE';
  const unit = resolveStockUnit({ unit: log.unit, parentCategory: parentCat });
  const parentCategoryLabelEn = getParentCategoryLabel(parentCat, 'en');
  const parentCategoryLabelBn = getParentCategoryLabel(parentCat, 'bn');

  const subCategoryLabelEn = category?.name || 'General';
  const subCategoryLabelBn = getSubCategoryBn(subCategoryLabelEn);

  const notes = log.notes || '';
  const isReturn = isReturnInventoryLog(log);
  const isExchange = isExchangeInventoryLog(log);
  const exchangeCreditBDT =
    isExchange && typeof log.exchange_credit_bdt === 'number' && !isNaN(log.exchange_credit_bdt)
      ? Math.max(0, Math.round(log.exchange_credit_bdt))
      : 0;
  const exchangeRefReceipt = log.exchange_ref_receipt
    ? normalizeReceiptCode(log.exchange_ref_receipt)
    : null;
  const exchangedToReceipt = log.exchanged_to_receipt
    ? normalizeReceiptCode(log.exchanged_to_receipt)
    : null;
  const exchangedToSku = log.exchanged_to_sku || null;
  const exchangedToProductName = log.exchanged_to_product_name || null;
  const isPaidFromDrawer = /paid from cash drawer|ক্যাশ ড্রয়ার থেকে পরিশোধ/i.test(notes);
  const isRefundedFromDrawer =
    (typeof log.refund_amount_bdt === 'number' && log.refund_amount_bdt > 0) ||
    /refunded.*from cash drawer|ক্যাশ ড্রয়ার থেকে ফেরত/i.test(notes);

  // Extract Receipt / Bill Number e.g. REC-876854 (prefer structured field, fallback to notes)
  const receiptMatch = notes.match(/#?(REC-\d{4,10})/i);
  const receiptNumber = log.receipt_number
    ? normalizeReceiptCode(log.receipt_number)
    : receiptMatch
      ? receiptMatch[1].toUpperCase()
      : null;

  // Match linked records across databases safely
  const linkedDue = receiptNumber
    ? (dues || []).find(
        (d) =>
          normalizeReceiptCode(d?.receipt_number) === receiptNumber
      )
    : undefined;

  const linkedGeneralSale = receiptNumber
    ? (generalCustomerSales || []).find(
        (g) =>
          (g?.receipt_number || '').toUpperCase().replace(/^#/, '') === receiptNumber
      )
    : undefined;

  let linkedSpecialCustomer:
    | { customer: SpecialCustomer; transaction?: SpecialCustomerTransaction }
    | undefined;

  if (receiptNumber) {
    for (const sc of specialCustomers || []) {
      const tx = (sc?.transactions || []).find(
        (t) => (t?.receipt_number || '').toUpperCase().replace(/^#/, '') === receiptNumber
      );
      if (tx) {
        linkedSpecialCustomer = { customer: sc, transaction: tx };
        break;
      }
    }
  }

  // If no receipt match for special customer, check if notes mention a special customer's phone or name
  if (!linkedSpecialCustomer && notes) {
    for (const sc of specialCustomers || []) {
      if (
        (sc?.phone && notes.includes(sc.phone)) ||
        (sc?.name && notes.toLowerCase().includes(sc.name.toLowerCase()))
      ) {
        linkedSpecialCustomer = { customer: sc };
        break;
      }
    }
  }

  // Match Cash Drawer transactions by receipt number or timestamp proximity + SKU (never display Due Collection entries)
  const logTime = new Date(log.created_at).getTime();
  const linkedDrawerTransactions = drawerTransactions.filter((dt) => {
    if (isDueCollectionDrawerTransaction(dt)) return false;
    const dtNotes = dt.notes || '';
    if (receiptNumber && dtNotes.toUpperCase().includes(receiptNumber)) {
      return true;
    }
    if (log.sku && dtNotes.toUpperCase().includes(log.sku.toUpperCase())) {
      const dtTime = new Date(dt.created_at).getTime();
      if (!isNaN(logTime) && !isNaN(dtTime) && Math.abs(logTime - dtTime) <= 120000) {
        return true;
      }
    }
    return false;
  });

  // Extract payment method (prefer structured log field)
  let paymentMethod: string | null =
    log.payment_method ||
    linkedGeneralSale?.payment_method ||
    linkedSpecialCustomer?.transaction?.payment_method ||
    linkedDue?.payment_method ||
    null;

  if (!paymentMethod) {
    if (/\bbkash\b|\bmfs\b|বিকাশ|নগদ\s*\(mfs\)/i.test(notes)) paymentMethod = 'BKASH';
    else if (/\bcard\b|\bonline\b|কার্ড|অনলাইন/i.test(notes)) paymentMethod = 'CARD';
    else if (/\bcash\b|ক্যাশ|নগদ/i.test(notes)) paymentMethod = 'CASH';
  }

  // Extract customer info from linked databases or log notes
  let customerInfo: EnrichedAuditLogData['customerInfo'] = null;
  if (linkedSpecialCustomer) {
    customerInfo = {
      name: linkedSpecialCustomer.customer.name,
      phone: linkedSpecialCustomer.customer.phone,
      address: linkedSpecialCustomer.customer.address,
      ref: `${linkedSpecialCustomer.customer.name} (${linkedSpecialCustomer.customer.phone})`,
      isSpecialCustomer: true,
    };
  } else if (linkedDue) {
    customerInfo = {
      name: linkedDue.customer_name,
      phone: linkedDue.customer_phone,
      ref: linkedDue.customer_phone
        ? `${linkedDue.customer_name} (${linkedDue.customer_phone})`
        : linkedDue.customer_name,
      isSpecialCustomer: false,
    };
  } else if (linkedGeneralSale) {
    customerInfo = {
      name: linkedGeneralSale.customer_name,
      phone: linkedGeneralSale.customer_phone,
      ref: linkedGeneralSale.customer_ref,
      isSpecialCustomer: false,
    };
  } else {
    const rawRef =
      (log.customer_ref && log.customer_ref.trim()) ||
      (notes.match(/(?:Customer(?:\s*Ref)?|ক্রেতা):\s*([^·|]+)/i)?.[1]?.trim() ?? '');
    if (rawRef) {
      const phoneMatch = rawRef.match(/(?:\+?88)?(01[3-9]\d{8})/);
      customerInfo = {
        ref: rawRef,
        phone: phoneMatch ? phoneMatch[1] : undefined,
        name: rawRef.replace(/(?:\+?88)?01[3-9]\d{8}/, '').replace(/[()-]/g, '').trim() || undefined,
        isSpecialCustomer: false,
      };
    }
  }

  // Financial calculations (defected returns keep change_amount === 0, so use getReturnLogQuantity)
  const quantity = isReturn ? getReturnLogQuantity(log) : Math.abs(log.change_amount || 0);
  const unitRetailPrice =
    log.retail_price ??
    linkedGeneralSale?.unit_price_bdt ??
    variant?.price ??
    product?.base_price ??
    0;
  const unitWholesalePrice =
    log.wholesale_price ??
    variant?.wholesale_price ??
    product?.wholesale_price ??
    Math.round(unitRetailPrice * 0.65);

  const grossRetailTotal = Math.round(unitRetailPrice * quantity);
  let discountAmount =
    log.discount_amount ??
    linkedGeneralSale?.discount_amount_bdt ??
    linkedSpecialCustomer?.transaction?.discount_amount_bdt ??
    linkedDue?.discount_amount_bdt ??
    0;

  if (!discountAmount) {
    const discMatch = notes.match(/(?:Discount|ছাড়):\s*-?৳?([\d,]+)/i);
    if (discMatch) {
      discountAmount = Number(discMatch[1].replace(/,/g, '')) || 0;
    }
  }

  const netSaleTotal =
    log.type === 'SALE' && grossRetailTotal > 0
      ? Math.max(0, grossRetailTotal - discountAmount)
      : linkedGeneralSale?.total_bill_bdt ??
        linkedSpecialCustomer?.transaction?.total_bill_bdt ??
        linkedDue?.total_bill_bdt ??
        Math.max(0, grossRetailTotal - discountAmount);

  const totalWholesaleCost = Math.round(unitWholesalePrice * quantity);
  const estimatedProfit =
    log.type === 'SALE' ? netSaleTotal - totalWholesaleCost : 0;

  let refundAmount: number | undefined;
  if (isReturn) {
    if (typeof log.refund_amount_bdt === 'number') {
      refundAmount = log.refund_amount_bdt;
    } else {
      const refundMatch = notes.match(/(?:Refunded|ক্যাশ ড্রয়ার থেকে ফেরত|নগদ ফেরত|রিফান্ড)\s*:?\s*-?৳?([\d,]+)/i);
      if (refundMatch) {
        refundAmount = Number(refundMatch[1].replace(/,/g, '')) || 0;
      } else if (linkedDrawerTransactions.length > 0) {
        refundAmount = linkedDrawerTransactions[0].amount_bdt;
      }
    }
  }

  const returnWaivedDueAmount = (linkedDue?.payments || []).reduce(
    (sum, p) => (isReturnCreditPaymentEntry(p) ? sum + Math.max(0, p.amount || 0) : sum),
    0
  );
  const collectedDueAmount = linkedDue
    ? Array.isArray(linkedDue.payments) && linkedDue.payments.length > 0
      ? linkedDue.payments.reduce(
          (sum, p) => (!isReturnCreditPaymentEntry(p) ? sum + Math.max(0, p.amount || 0) : sum),
          0
        )
      : Math.max(0, (linkedDue.initial_due_bdt || 0) - (linkedDue.due_amount_bdt || 0))
    : 0;

  const dueNoteMatch = notes.match(/(?:\bDue|বাকি):\s*৳?([\d,]+)/i);
  const parsedNoteDue = dueNoteMatch ? Number(dueNoteMatch[1].replace(/,/g, '')) || 0 : 0;

  const dueAmount =
    linkedDue?.due_amount_bdt ??
    linkedGeneralSale?.due_amount_bdt ??
    linkedSpecialCustomer?.transaction?.due_amount_bdt ??
    log.due_amount_bdt ??
    0;

  const saleTimeDueAmount =
    log.type === 'SALE'
      ? typeof log.due_amount_bdt === 'number' && !isNaN(log.due_amount_bdt)
        ? Math.max(0, Math.round(log.due_amount_bdt))
        : linkedDue
          ? Math.max(0, Math.round((linkedDue.initial_due_bdt ?? linkedDue.due_amount_bdt ?? 0) + returnWaivedDueAmount))
          : parsedNoteDue || Math.max(0, Math.round(dueAmount))
      : 0;

  const paidAmount =
    linkedDue?.paid_amount_bdt ??
    linkedGeneralSale?.paid_amount_bdt ??
    linkedSpecialCustomer?.transaction?.paid_amount_bdt ??
    log.paid_amount_bdt ??
    (log.type === 'SALE' ? Math.max(0, netSaleTotal - saleTimeDueAmount) : undefined);

  // Build comprehensive searchable index across all related databases
  const typeAliases =
    log.type === 'SALE'
      ? 'sale বিক্রি বিক্রয় সেল'
      : isReturn
        ? 'return restock রিটার্ন ফেরত রিস্টক'
        : log.type === 'RESTOCK'
          ? 'restock রিস্টক মজুত ইনটেক'
          : 'adjustment সমন্বয় এডজাস্টমেন্ট';

  const paymentAliases =
    paymentMethod === 'BKASH'
      ? 'bkash nagad mfs বিকাশ নগদ মোবাইল ব্যাংকিং'
      : paymentMethod === 'CARD'
        ? 'card online কার্ড অনলাইন পিওএস'
        : paymentMethod === 'CASH'
          ? 'cash ক্যাশ নগদ'
          : '';

  const rawSearchParts = [
    log.id,
    log.sku,
    log.product_name,
    log.size || variant?.size,
    log.color || variant?.color,
    log.type,
    typeAliases,
    paymentMethod,
    paymentAliases,
    notes,
    receiptNumber,
    receiptNumber ? `#${receiptNumber}` : '',
    isExchange || exchangedToReceipt ? 'exchange এক্সচেঞ্জ বদল বিনিময় বিনিময়কৃত swap' : '',
    exchangeRefReceipt,
    exchangeRefReceipt ? `#${exchangeRefReceipt}` : '',
    exchangedToReceipt,
    exchangedToReceipt ? `#${exchangedToReceipt}` : '',
    exchangedToSku,
    exchangedToProductName,
    log.exchange_counterpart_sku,
    formatDateTime(log.created_at),
    log.created_at,
    String(quantity),
    String(unitRetailPrice),
    String(unitWholesalePrice),
    String(netSaleTotal),
    String(discountAmount),
    product?.name,
    product?.design_code,
    product?.description,
    parentCat,
    parentCategoryLabelEn,
    parentCategoryLabelBn,
     getParentCategoryBn(parentCat),
    subCategoryLabelEn,
    subCategoryLabelBn,
    customerInfo?.name,
    customerInfo?.phone,
    customerInfo?.address,
    customerInfo?.ref,
    customerInfo?.isSpecialCustomer ? 'special customer vip বিশেষ কাস্টমার' : '',
    linkedDue ? `due বাকি বকেয়া ${linkedDue.status} ${linkedDue.customer_name} ${linkedDue.customer_phone || ''}` : '',
    ...linkedDrawerTransactions.map((d) => `${d.notes || ''} ${d.recorded_by || ''} ${d.amount_bdt}`),
  ];

  const joinedSearch = rawSearchParts.filter(Boolean).join(' ').toLowerCase();
  const searchableText = `${joinedSearch} ${normalizeDigitsToEn(joinedSearch)}`;

  return {
    log,
    variant,
    product,
    category,
    parentCategoryLabelEn,
    parentCategoryLabelBn,
    subCategoryLabelEn,
    subCategoryLabelBn,
    unit,
    receiptNumber,
    isReturn,
    isExchange,
    exchangeCreditBDT,
    exchangeRefReceipt,
    exchangedToReceipt,
    exchangedToSku,
    exchangedToProductName,
    isPaidFromDrawer,
    isRefundedFromDrawer,
    paymentMethod,
    customerInfo,
    financials: {
      quantity,
      unitRetailPrice,
      unitWholesalePrice,
      grossRetailTotal,
      discountAmount,
      netSaleTotal,
      totalWholesaleCost,
      estimatedProfit,
      paidAmount,
      dueAmount,
      saleTimeDueAmount,
      returnWaivedDueAmount,
      collectedDueAmount,
      refundAmount,
    },
    linkedDue,
    linkedGeneralSale,
    linkedSpecialCustomer,
    linkedDrawerTransactions,
    searchableText,
  };
}

export function matchesThoroughAuditSearch(
  enriched: EnrichedAuditLogData,
  query: string
): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;

  const normalizedQuery = normalizeDigitsToEn(trimmed);
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);

  return tokens.every((token) => enriched.searchableText.includes(token));
}

interface AuditLogDetailModalProps {
  data: EnrichedAuditLogData | null;
  onClose: () => void;
  onViewCatalog?: (variantId: string) => void;
  onPrintTag?: (variantId: string) => void;
  onQuickRestock?: (variantId: string) => void;
  onNavigateTab?: (tab: 'dues' | 'customers') => void;
  onOpenSpecialCustomer?: (customerId: string) => void;
  onOpenDueRecord?: (dueId: string, searchQuery: string) => void;
  onBillVoided?: (plan: VoidSaleBillPlan) => void;
  onStockLogUndone?: (plan: UndoStockLogPlan) => void;
  extraLogs?: InventoryLog[];
}

export const AuditLogDetailModal: React.FC<AuditLogDetailModalProps> = ({
  data,
  onClose,
  onViewCatalog,
  onPrintTag,
  onQuickRestock,
  onNavigateTab,
  onOpenSpecialCustomer,
  onOpenDueRecord,
  onBillVoided,
  onStockLogUndone,
  extraLogs,
}) => {
  const { language, t, formatNumber } = useLanguage();
  const { isOwnerAdmin } = useAuth();
  const {
    logs: contextLogs,
    variants: contextVariants,
    products: contextProducts,
    stockPieces: contextStockPieces,
    dues: contextDues,
    defectedItems: contextDefectedItems,
    generalCustomerSales: contextGeneralSales,
    specialCustomers: contextSpecialCustomers,
    drawerTransactions: contextDrawerTransactions,
    retainedReceipts,
    getOrFetchRetainedReceipt,
    voidSaleBill,
    prepareVoidBillAssets,
    undoStockLog,
    prepareUndoStockLogAssets,
  } = useInventory();
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const [receiptLookupError, setReceiptLookupError] = useState<string | null>(null);
  const [isVoidConfirmOpen, setIsVoidConfirmOpen] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const [isPreparingVoid, setIsPreparingVoid] = useState(false);
  const [voidAssets, setVoidAssets] = useState<{
    extraLogs: InventoryLog[];
    extraPieces: StockPiece[];
  } | null>(null);
  const [isUndoConfirmOpen, setIsUndoConfirmOpen] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [isPreparingUndo, setIsPreparingUndo] = useState(false);
  const [undoAssets, setUndoAssets] = useState<{
    extraPieces: StockPiece[];
    extraDefectedItems: DefectedItemRecord[];
    extraDues: DueRecord[];
    extraGeneralSales: GeneralCustomerSaleRecord[];
  } | null>(null);

  useEffect(() => {
    setReceiptLookupError(null);
    setIsVoidConfirmOpen(false);
    setVoidError(null);
    setIsPreparingVoid(false);
    setVoidAssets(null);
    setIsUndoConfirmOpen(false);
    setUndoError(null);
    setIsPreparingUndo(false);
    setUndoAssets(null);
  }, [data?.log?.id]);

  useEffect(() => {
    if (!data) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-testid="receipt-preview-modal"]')) {
          return;
        }
        if (document.querySelector('[data-testid="void-bill-confirm-modal"]')) {
          setIsVoidConfirmOpen(false);
          setVoidError(null);
          return;
        }
        if (document.querySelector('[data-testid="undo-stock-confirm-modal"]')) {
          setIsUndoConfirmOpen(false);
          setUndoError(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [data, onClose]);

  if (!data) return null;

  const {
    log,
    variant,
    product,
    parentCategoryLabelEn,
    parentCategoryLabelBn,
    subCategoryLabelEn,
    subCategoryLabelBn,
    receiptNumber,
    isReturn,
    isExchange,
    exchangeCreditBDT,
    exchangeRefReceipt,
    exchangedToReceipt,
    exchangedToSku,
    exchangedToProductName,
    isPaidFromDrawer,
    isRefundedFromDrawer,
    paymentMethod,
    customerInfo,
    financials,
    linkedDue,
    linkedDrawerTransactions,
  } = data;

  const isSale = log.type === 'SALE';
  const isRestock = log.type === 'RESTOCK';
  const voidTargetReceipt =
    isSale && receiptNumber
      ? receiptNumber
      : isExchange && isReturn && exchangeRefReceipt
        ? exchangeRefReceipt
        : null;
  const size = log.size || variant?.size || '—';
  const color = log.color || variant?.color || '—';
  const productName = log.product_name || product?.name || log.sku;
  const itemUnit = resolveStockUnit({
    unit: data.unit ?? log.unit,
    parentCategory: product?.parent_category || data.category?.parent_category,
  });
  const isGauge = isGaugeParentCategory(product?.parent_category || data.category?.parent_category) || itemUnit === 'GAUGE';
  const unitLabel = getUnitLabel(itemUnit, language, true);
  const perUnitSuffix = getPerUnitSuffix(itemUnit, language);

  const getBadgeConfig = () => {
    if (isExchange && isReturn) {
      return {
        label:
          language === 'bn'
            ? 'পণ্য এক্সচেঞ্জ (ফেরত ও রিস্টক)'
            : 'Product Exchange (Returned & Restocked)',
        bg: 'bg-[#EEF2FF] border-[#C7D2FE] text-[#4338CA]',
        icon: ArrowLeftRight,
      };
    }
    if (isExchange && isSale) {
      return {
        label:
          language === 'bn'
            ? 'পণ্য এক্সচেঞ্জ (নতুন পণ্য)'
            : 'Product Exchange (Replacement Issued)',
        bg: 'bg-[#EEF2FF] border-[#C7D2FE] text-[#4338CA]',
        icon: ArrowLeftRight,
      };
    }
    if (isReturn && log.is_defected) {
      return {
        label: language === 'bn' ? 'ত্রুটিযুক্ত পণ্য রিটার্ন (Defected)' : 'Defected Return (Not Restocked)',
        bg: 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]',
        icon: AlertCircle,
      };
    }
    if (isReturn) {
      return {
        label: language === 'bn' ? 'পণ্য রিটার্ন (Product Return)' : 'Product Return (Restocked)',
        bg: 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]',
        icon: RefreshCcw,
      };
    }
    if (isSale) {
      return {
        label: language === 'bn' ? 'বিক্রয় (Sale Transaction)' : 'Sale Transaction',
        bg: 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]',
        icon: ArrowDownRight,
      };
    }
    if (isRestock) {
      return {
        label: language === 'bn' ? 'রিস্টক / মজুত বৃদ্ধি (Restock)' : 'Stock Intake / Restock',
        bg: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]',
        icon: ArrowUpRight,
      };
    }
    return {
      label: language === 'bn' ? 'স্টক সমন্বয় (Adjustment)' : 'Stock Adjustment',
      bg: 'bg-[#F5EFE6] border-[#E8E2D9] text-[#5A4D41]',
      icon: Package,
    };
  };

  const badge = getBadgeConfig();
  const BadgeIcon = badge.icon;

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 no-print"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-[#FFFFFF] text-[#2C241E] border border-[#E8E2D9] rounded-sm max-w-4xl w-full max-h-[95vh] flex flex-col shadow-2xl overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 py-2.5 bg-[#FAF8F5] border-b border-[#E8E2D9] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10.5px] font-bold uppercase tracking-wider border ${badge.bg}`}
              >
                <BadgeIcon className="w-3 h-3" />
                <span>{badge.label}</span>
              </span>

              {receiptNumber && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10.5px] font-mono font-bold bg-[#2C241E] text-[#FAF8F5]">
                  <Receipt className="w-3 h-3 text-[#D4AF37]" />
                  <span>#{receiptNumber}</span>
                </span>
              )}

              {exchangeRefReceipt && exchangeRefReceipt !== receiptNumber && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10.5px] font-mono font-bold bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]">
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>
                    {isReturn
                      ? language === 'bn'
                        ? `নতুন বিল: #${exchangeRefReceipt}`
                        : `New Bill: #${exchangeRefReceipt}`
                      : language === 'bn'
                        ? `মূল বিল: #${exchangeRefReceipt}`
                        : `Orig Bill: #${exchangeRefReceipt}`}
                  </span>
                </span>
              )}

              {exchangedToReceipt && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10.5px] font-mono font-bold bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]">
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>
                    {language === 'bn'
                      ? `এক্সচেঞ্জকৃত → #${exchangedToReceipt}`
                      : `Exchanged → #${exchangedToReceipt}`}
                  </span>
                </span>
              )}

              {paymentMethod && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10.5px] font-mono font-semibold bg-[#F5EFE6] text-[#43372E] border border-[#DDD3C4]">
                  <CreditCard className="w-3 h-3 text-[#8C7A6B]" />
                  <span>
                    {paymentMethod === 'CASH'
                      ? 'ক্যাশ (Cash)'
                      : paymentMethod === 'BKASH'
                        ? 'বিকাশ / নগদ (MFS)'
                        : paymentMethod === 'CARD'
                          ? 'অনলাইন (online)'
                          : paymentMethod}
                  </span>
                </span>
              )}

              <span className="text-[11px] text-[#8C7A6B] font-mono ml-auto hidden sm:inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                <span>{formatDateTime(log.created_at)}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-2 mt-0.5">
              <h2 className="font-serif-luxury text-base sm:text-lg font-bold text-[#1F1914] truncate">
                {productName}
              </h2>
              <span className="text-[10.5px] text-[#8C7A6B] font-mono">
                ID: {log.id}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xs text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] transition-colors cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 overflow-y-auto md:overflow-visible text-xs">
          {/* Row 1: Product Lineage + Stock Delta Flow side-by-side */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Garment Details */}
            <div className="md:col-span-7 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs p-3 space-y-2">
              <div className="flex items-center justify-between border-b border-[#E8E2D9] pb-1.5">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#644A32] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    {language === 'bn'
                      ? 'পোশাকের বিবরণ ও ক্যাটালগ তথ্য'
                      : 'Garment Details & Catalog Lineage'}
                  </span>
                </span>
                <span className="font-mono font-bold text-[11px] text-[#1F1914] bg-[#FFFFFF] px-2 py-0.5 rounded-2xs border border-[#E8E2D9]">
                  {log.sku}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <div className="text-[10px] text-[#8C7A6B]">
                    {language === 'bn' ? 'ক্যাটালগ বিভাগ' : 'Category'}
                  </div>
                  <div className="font-semibold text-[#1F1914] mt-0.5 truncate">
                    {language === 'bn'
                      ? `${parentCategoryLabelBn} › ${subCategoryLabelBn}`
                      : `${parentCategoryLabelEn} › ${subCategoryLabelEn}`}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C7A6B]">
                    {language === 'bn' ? 'ডিজাইন কোড' : 'Design Code'}
                  </div>
                  <div className="font-semibold text-[#1F1914] font-mono mt-0.5 truncate">
                    {product?.design_code || '—'}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C7A6B]">
                    {isGauge
                      ? language === 'bn' ? 'রোল ও রঙ' : 'Roll & Color'
                      : language === 'bn' ? 'সাইজ ও রঙ' : 'Size & Color'}
                  </div>
                  <div className="font-semibold text-[#1F1914] font-mono mt-0.5 truncate">
                    {size} · {color}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C7A6B]">
                    {language === 'bn' ? 'বর্তমান স্টক' : 'Live Stock'}
                  </div>
                  <div className="font-bold text-[#1F1914] font-mono mt-0.5">
                    {variant ? formatUnitQuantity(variant.stock_quantity, itemUnit, language) : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Stock Quantity Change Flow */}
            <div className="md:col-span-5 grid grid-cols-3 gap-2">
              <div className="p-2.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs flex flex-col items-center justify-center text-center">
                <div className="text-[10px] text-[#8C7A6B] uppercase font-semibold">
                  {language === 'bn' ? 'পূর্ববর্তী' : 'Before'}
                </div>
                <div className="text-base sm:text-lg font-bold text-[#1F1914] font-mono mt-0.5 tabular-nums">
                  {formatStockQuantity(log.previous_stock ?? 0, language, isGauge)}
                </div>
                <span className="text-[10px] text-[#8C7A6B]">{unitLabel}</span>
              </div>

              <div
                className={`p-2.5 border rounded-xs flex flex-col items-center justify-center text-center ${
                  isReturn && log.is_defected
                    ? 'bg-[#FFF7ED] border-[#FDBA74]'
                    : log.change_amount > 0
                      ? 'bg-[#F0FDF4] border-[#BBF7D0]'
                      : 'bg-[#FEF2F2] border-[#FECACA]'
                }`}
              >
                <div
                  className={`text-[10px] uppercase font-semibold ${
                    isReturn && log.is_defected
                      ? 'text-[#9A3412]'
                      : log.change_amount > 0
                        ? 'text-[#166534]'
                        : 'text-[#991B1B]'
                  }`}
                >
                  {isSale
                    ? language === 'bn' ? 'বিক্রিত' : 'Sold'
                    : isReturn && log.is_defected
                      ? language === 'bn' ? 'ত্রুটিযুক্ত ফেরত' : 'Defected'
                      : isReturn
                        ? language === 'bn' ? 'ফেরত' : 'Return'
                        : language === 'bn' ? 'রিস্টক' : 'Restock'}
                </div>
                <div
                  className={`text-base sm:text-lg font-bold font-mono mt-0.5 tabular-nums ${
                    isReturn && log.is_defected
                      ? 'text-[#C2410C]'
                      : log.change_amount > 0
                        ? 'text-[#15803D]'
                        : 'text-[#B91C1C]'
                  }`}
                >
                  {isReturn && log.is_defected
                    ? formatStockQuantity(financials.quantity, language, isGauge)
                    : log.change_amount > 0
                      ? `+${formatStockQuantity(log.change_amount, language, isGauge)}`
                      : formatStockQuantity(log.change_amount, language, isGauge)}
                </div>
                <span className={`text-[10px] ${isReturn && log.is_defected ? 'text-[#9A3412]' : log.change_amount > 0 ? 'text-[#166534]' : 'text-[#991B1B]'}`}>
                  {isReturn && log.is_defected
                    ? language === 'bn' ? 'মজুত অপরিবর্তিত' : 'Not restocked'
                    : unitLabel}
                </span>
              </div>

              <div className="p-2.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs flex flex-col items-center justify-center text-center">
                <div className="text-[10px] text-[#8C7A6B] uppercase font-semibold">
                  {language === 'bn' ? 'পরবর্তী' : 'After'}
                </div>
                <div className="text-base sm:text-lg font-bold text-[#1F1914] font-mono mt-0.5 tabular-nums">
                  {formatStockQuantity(log.new_stock ?? 0, language, isGauge)}
                </div>
                <span className="text-[10px] text-[#8C7A6B]">{unitLabel}</span>
              </div>
            </div>
          </div>

          {/* Row 2: Financial Breakdown */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-xs p-3 space-y-2">
            <div className="flex items-center justify-between border-b border-[#E8E2D9] pb-1.5">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#1F1914] flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#644A32]" />
                <span>
                  {language === 'bn'
                    ? 'আর্থিক হিসাব ও মূল্যের বিস্তারিত বিবরণ'
                    : 'Financial & Pricing Breakdown'}
                </span>
              </span>
              {isPaidFromDrawer && (
                <span className="text-[10px] font-semibold text-[#B91C1C] bg-[#FEF2F2] px-2 py-0.5 rounded-2xs border border-[#FECACA]">
                  {language === 'bn' ? 'ক্যাশ ড্রয়ার থেকে পরিশোধিত' : 'Paid from Cash Drawer'}
                </span>
              )}
              {isRefundedFromDrawer && (
                <span className="text-[10px] font-semibold text-[#B91C1C] bg-[#FEF2F2] px-2 py-0.5 rounded-2xs border border-[#FECACA]">
                  {language === 'bn' ? 'ক্যাশ ড্রয়ার থেকে রিফান্ড' : 'Refunded from Cash Drawer'}
                </span>
              )}
            </div>

            {isSale ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                  <div className="p-2 bg-[#FAF8F5] rounded-2xs border border-[#F0EBE1]">
                    <div className="text-[10px] text-[#8C7A6B]">
                      {isGauge
                        ? language === 'bn' ? 'প্রতি গজ খুচরা' : 'Unit Retail (/gauge)'
                        : language === 'bn' ? 'প্রতি পিস খুচরা' : 'Unit Retail'}
                    </div>
                    <div className="text-sm font-bold text-[#1F1914] font-serif-luxury mt-0.5 tabular-nums">
                      <BdtPrice amount={financials.unitRetailPrice} />
                    </div>
                  </div>

                  <div className="p-2 bg-[#FAF8F5] rounded-2xs border border-[#F0EBE1]">
                    <div className="text-[10px] text-[#8C7A6B]">
                      {language === 'bn'
                        ? `মোট (${formatUnitQuantity(financials.quantity, itemUnit, language)})`
                        : `Subtotal (${formatUnitQuantity(financials.quantity, itemUnit, language)})`}
                    </div>
                    <div className="text-sm font-bold text-[#1F1914] font-serif-luxury mt-0.5 tabular-nums">
                      <BdtPrice amount={financials.grossRetailTotal} />
                    </div>
                  </div>

                  <div className="p-2 bg-[#FFFBEB] rounded-2xs border border-[#FDE68A]">
                    <div className="text-[10px] text-[#92400E]">
                      {language === 'bn' ? 'প্রদত্ত ছাড়' : 'Discount'}
                    </div>
                    <div className="text-sm font-bold text-[#B45309] font-serif-luxury mt-0.5 tabular-nums">
                      {financials.discountAmount > 0 ? (
                        <>
                          -<BdtPrice amount={financials.discountAmount} />
                        </>
                      ) : (
                        <span>৳০</span>
                      )}
                    </div>
                  </div>

                  <div className="p-2 bg-[#F0FDF4] rounded-2xs border border-[#BBF7D0]">
                    <div className="text-[10px] text-[#166534] font-semibold">
                      {language === 'bn' ? 'চূড়ান্ত বিল' : 'Net Bill'}
                    </div>
                    <div className="text-sm font-bold text-[#15803D] font-serif-luxury mt-0.5 tabular-nums">
                      <BdtPrice amount={financials.netSaleTotal} />
                    </div>
                  </div>

                  <div className="p-2 bg-[#FAF8F5] rounded-2xs border border-[#F0EBE1]">
                    <div className="text-[10px] text-[#8C7A6B]">
                      {language === 'bn' ? 'পাইকারি ক্রয়' : 'Wholesale'}
                    </div>
                    <div className="text-sm font-bold text-[#5A4D41] font-serif-luxury mt-0.5 tabular-nums">
                      <BdtPrice amount={financials.totalWholesaleCost} />
                    </div>
                  </div>

                  <div className="p-2 bg-[#FAF8F5] rounded-2xs border border-[#F0EBE1]">
                    <div className="text-[10px] text-[#8C7A6B]">
                      {language === 'bn' ? 'আনুমানিক লাভ' : 'Margin'}
                    </div>
                    <div
                      className={`text-sm font-bold font-serif-luxury mt-0.5 tabular-nums ${
                        financials.estimatedProfit >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {financials.estimatedProfit >= 0 ? '+' : '-'}
                      <BdtPrice amount={Math.abs(financials.estimatedProfit)} />
                    </div>
                  </div>
                </div>

                {isExchange && exchangeCreditBDT > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <div className="px-2.5 py-1.5 bg-[#EEF2FF] border border-[#C7D2FE] rounded-2xs flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#3730A3] font-sans">
                        {language === 'bn' ? 'ফেরত পণ্যের ক্রেডিট' : 'Exchange Credit'}
                      </span>
                      <strong className="text-[#4338CA]">-৳{formatNumber(exchangeCreditBDT)}</strong>
                    </div>
                    <div className="px-2.5 py-1.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-2xs flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#6B5E52] font-sans">
                        {language === 'bn' ? 'পার্থক্য বিল' : 'Net Difference'}
                      </span>
                      <strong className="text-[#1F1914]">
                        ৳{formatNumber(Math.max(0, financials.netSaleTotal - exchangeCreditBDT))}
                      </strong>
                    </div>
                    <div className="px-2.5 py-1.5 bg-[#F0FDF4] border border-[#BBF7D0] rounded-2xs flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#166534] font-sans">
                        {language === 'bn' ? 'এক্সচেঞ্জে নগদ জমা' : 'Paid at Exchange'}
                      </span>
                      <strong className="text-[#15803D]">
                        ৳
                        {formatNumber(
                          typeof log.paid_amount_bdt === 'number'
                            ? log.paid_amount_bdt
                            : Math.max(
                                0,
                                financials.netSaleTotal -
                                  exchangeCreditBDT -
                                  (financials.saleTimeDueAmount ?? 0)
                              )
                        )}
                      </strong>
                    </div>
                  </div>
                )}

                {exchangedToReceipt && (
                  <div className="px-3 py-2 bg-[#EEF2FF] border border-[#C7D2FE] rounded-2xs flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-[#3730A3] font-semibold">
                      <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-[#4338CA]" />
                      <span>
                        {language === 'bn'
                          ? `পরবর্তীতে এক্সচেঞ্জকৃত → নতুন বিল #${exchangedToReceipt}`
                          : `Later Exchanged → New Bill #${exchangedToReceipt}`}
                      </span>
                    </div>
                    <div className="font-mono text-[#312E81]">
                      {[exchangedToProductName, exchangedToSku].filter(Boolean).join(' · ') || `#${exchangedToReceipt}`}
                    </div>
                  </div>
                )}

                {((financials.saleTimeDueAmount ?? 0) > 0 ||
                  (financials.dueAmount ?? 0) > 0 ||
                  (financials.returnWaivedDueAmount ?? 0) > 0) && (() => {
                    const saleDue = financials.saleTimeDueAmount ?? 0;
                    const posPaid =
                      typeof log.paid_amount_bdt === 'number'
                        ? log.paid_amount_bdt
                        : Math.max(0, financials.netSaleTotal - exchangeCreditBDT - saleDue);
                    const openDue = financials.dueAmount ?? 0;
                    const waivedDue = financials.returnWaivedDueAmount ?? 0;
                    const collectedDue = financials.collectedDueAmount ?? 0;
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                        <div className="px-2.5 py-1.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-2xs flex items-center justify-between text-[11px] font-mono">
                          <span className="text-[#6B5E52] font-sans">
                            {language === 'bn' ? 'বিক্রয়ের সময় জমা' : 'Paid at Sale'}
                          </span>
                          <strong className="text-[#15803D]">৳{formatNumber(posPaid)}</strong>
                        </div>
                        <div className="px-2.5 py-1.5 bg-[#FFF7ED] border border-[#FED7AA] rounded-2xs flex items-center justify-between text-[11px] font-mono">
                          <span className="text-[#9A3412] font-sans">
                            {language === 'bn' ? 'বিক্রয়ের সময় বাকি' : 'Due at Sale'}
                          </span>
                          <strong className="text-[#C2410C]">৳{formatNumber(saleDue)}</strong>
                        </div>
                        <div
                          className={`px-2.5 py-1.5 border rounded-2xs flex items-center justify-between text-[11px] font-mono ${
                            openDue > 0
                              ? 'bg-[#FEF2F2] border-[#FECACA]'
                              : waivedDue > 0
                                ? 'bg-[#EFF6FF] border-[#BFDBFE]'
                                : 'bg-[#F0FDF4] border-[#BBF7D0]'
                          }`}
                        >
                          <span
                            className={`font-sans ${
                              openDue > 0
                                ? 'text-[#991B1B]'
                                : waivedDue > 0
                                  ? 'text-[#1E40AF]'
                                  : 'text-[#166534]'
                            }`}
                          >
                            {openDue > 0
                              ? language === 'bn'
                                ? 'বর্তমান বকেয়া'
                                : 'Current Open Due'
                              : waivedDue > 0
                                ? language === 'bn'
                                  ? 'রিটার্নে বাকি মওকুফ'
                                  : 'Waived via Return'
                                : language === 'bn'
                                  ? 'বকেয়া আদায় সম্পন্ন'
                                  : 'Due Settled'}
                          </span>
                          <strong
                            className={
                              openDue > 0
                                ? 'text-[#B91C1C]'
                                : waivedDue > 0
                                  ? 'text-[#1D4ED8]'
                                  : 'text-[#15803D]'
                            }
                          >
                            ৳{formatNumber(openDue > 0 ? openDue : waivedDue > 0 ? waivedDue : collectedDue || saleDue)}
                          </strong>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            ) : isReturn ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="p-2.5 bg-[#EFF6FF] rounded-2xs border border-[#BFDBFE]">
                  <div className="text-[10px] text-[#1E40AF]">
                    {language === 'bn' ? 'ফেরত পোশাকের খুচরা মূল্য' : 'Returned Item Value'}
                  </div>
                  <div className="text-sm font-bold text-[#1D4ED8] font-serif-luxury mt-0.5 tabular-nums">
                    <BdtPrice amount={financials.grossRetailTotal} />
                  </div>
                </div>

                <div className="p-2.5 bg-[#FAF8F5] rounded-2xs border border-[#E8E2D9]">
                  <div className="text-[10px] text-[#8C7A6B]">
                    {language === 'bn' ? 'নগদ রিফান্ড স্ট্যাটাস' : 'Cash Refund Status'}
                  </div>
                  <div className="text-xs font-bold text-[#1F1914] mt-0.5">
                    {isRefundedFromDrawer
                      ? language === 'bn'
                        ? 'ক্যাশ ড্রয়ার থেকে নগদ ফেরত দেওয়া হয়েছে'
                        : 'Refunded from Shop Cash Drawer'
                      : language === 'bn'
                        ? 'নগদ ফেরত দেওয়া হয়নি (এক্সচেঞ্জ/স্টোর ক্রেডিট)'
                        : 'No Cash Refund Deducted'}
                  </div>
                </div>

                <div className="p-2.5 bg-[#FEF2F2] rounded-2xs border border-[#FECACA]">
                  <div className="text-[10px] text-[#991B1B]">
                    {language === 'bn' ? 'ফেরত প্রদত্ত টাকা (Refund)' : 'Refunded Amount'}
                  </div>
                  <div className="text-sm font-bold text-[#B91C1C] font-serif-luxury mt-0.5 tabular-nums">
                    <BdtPrice amount={financials.refundAmount ?? 0} />
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="p-2.5 bg-[#FFFBEB] rounded-2xs border border-[#FDE68A]">
                  <div className="text-[10px] text-[#92400E]">
                    {isGauge
                      ? language === 'bn' ? 'প্রতি গজ পাইকারি ক্রয়মূল্য' : 'Unit Wholesale (/gauge)'
                      : language === 'bn' ? 'প্রতি পিস পাইকারি ক্রয়মূল্য' : 'Unit Wholesale Cost'}
                  </div>
                  <div className="text-sm font-bold text-[#B45309] font-serif-luxury mt-0.5 tabular-nums">
                    <BdtPrice amount={financials.unitWholesalePrice} />
                  </div>
                </div>

                <div className="p-2.5 bg-[#FFFBEB] rounded-2xs border border-[#FDE68A]">
                  <div className="text-[10px] text-[#92400E]">
                    {language === 'bn'
                      ? `মোট পাইকারি চালান খরচ (${formatUnitQuantity(financials.quantity, itemUnit, language)})`
                      : `Total Restock Batch Spend (${formatUnitQuantity(financials.quantity, itemUnit, language)})`}
                  </div>
                  <div className="text-sm font-bold text-[#B45309] font-serif-luxury mt-0.5 tabular-nums">
                    <BdtPrice amount={financials.totalWholesaleCost} />
                  </div>
                </div>

                <div className="p-2.5 bg-[#F0FDF4] rounded-2xs border border-[#BBF7D0]">
                  <div className="text-[10px] text-[#166534]">
                    {language === 'bn'
                      ? 'যুক্ত স্টকের মোট খুচরা মূল্যমান'
                      : 'Added Retail Stock Valuation'}
                  </div>
                  <div className="text-sm font-bold text-[#15803D] font-serif-luxury mt-0.5 tabular-nums">
                    <BdtPrice amount={financials.grossRetailTotal} />{' '}
                    <span className="text-[10px] font-mono font-normal text-[#166534]">
                      (৳{formatNumber(financials.unitRetailPrice)}{perUnitSuffix})
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Row 3: Customer / Due Links + Audit Memo side-by-side */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {(customerInfo || linkedDue) && (
              <div className="md:col-span-6 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-2.5">
                {customerInfo && (
                  <div className="p-2.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#644A32] flex items-center gap-1">
                        <User className="w-3 h-3" />
                        <span>{language === 'bn' ? 'ক্রেতার তথ্য' : 'Customer Details'}</span>
                      </span>
                      {customerInfo.isSpecialCustomer && (
                        <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-2xs bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A]">
                          <Sparkles className="w-2.5 h-2.5" />
                          <span>{language === 'bn' ? 'বিশেষ' : 'Special'}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        {customerInfo.name && <span className="font-bold text-[#1F1914]">{customerInfo.name}</span>}
                        {customerInfo.phone && (
                          <span className="font-mono text-[11px] text-[#5A4D41] flex items-center gap-1">
                            <Phone className="w-3 h-3 text-[#8C7A6B]" />
                            {customerInfo.phone}
                          </span>
                        )}
                        {customerInfo.ref && !customerInfo.name && (
                          <span className="font-medium text-[#1F1914]">{customerInfo.ref}</span>
                        )}
                      </div>
                      {isOwnerAdmin && (onOpenSpecialCustomer || onNavigateTab) && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            if (data.linkedSpecialCustomer && onOpenSpecialCustomer) {
                              onOpenSpecialCustomer(data.linkedSpecialCustomer.customer.id);
                            } else {
                              onNavigateTab?.('customers');
                            }
                          }}
                          className="text-[10.5px] font-semibold text-[#2C241E] hover:underline cursor-pointer"
                        >
                          {language === 'bn' ? 'কাস্টমার খাতা →' : 'Customer Ledger →'}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {linkedDue && (
                  <div className="p-2.5 bg-[#FFF7ED] border border-[#FED7AA] rounded-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#9A3412] flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        <span>{language === 'bn' ? 'বাকি খাতা হিসাব' : 'Linked Due Ledger'}</span>
                      </span>
                      <span
                        className={`text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded-2xs ${
                          linkedDue.status === 'PAID'
                            ? 'bg-[#DCFCE7] text-[#15803D]'
                            : 'bg-[#FFEDD5] text-[#C2410C]'
                        }`}
                      >
                        {linkedDue.status === 'PAID'
                          ? language === 'bn' ? 'পরিশোধিত' : 'PAID'
                          : language === 'bn' ? 'বকেয়া' : linkedDue.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs font-mono">
                      <div className="flex items-center gap-3">
                        <span>
                          <span className="text-[10px] text-[#9A3412] font-sans mr-1">
                            {language === 'bn' ? 'জমা:' : 'Paid:'}
                          </span>
                          <strong className="text-[#15803D]">৳{formatNumber(linkedDue.paid_amount_bdt)}</strong>
                        </span>
                        <span>
                          <span className="text-[10px] text-[#9A3412] font-sans mr-1">
                            {language === 'bn' ? 'বাকি:' : 'Due:'}
                          </span>
                          <strong className="text-[#C2410C]">৳{formatNumber(linkedDue.due_amount_bdt)}</strong>
                        </span>
                      </div>
                      {(onOpenDueRecord || onNavigateTab) && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            if (onOpenDueRecord) {
                              onOpenDueRecord(linkedDue.id, linkedDue.receipt_number);
                            } else {
                              onNavigateTab?.('dues');
                            }
                          }}
                          className="text-[10.5px] font-sans font-semibold text-[#C2410C] hover:underline cursor-pointer"
                        >
                          {language === 'bn' ? 'বাকি খাতা →' : 'Due Tracker →'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Complete Transaction Notes & Cash Drawer Sync */}
            <div className={`${customerInfo || linkedDue ? 'md:col-span-6' : 'md:col-span-12'} p-3 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs space-y-1.5`}>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#644A32] flex items-center gap-1.5">
                <FileText className="w-3 h-3" />
                <span>
                  {language === 'bn'
                    ? 'লেনদেন মেমো ও অডিট নোট'
                    : 'Complete Audit Memo & Notes'}
                </span>
              </div>
              <p className="text-[11.5px] text-[#1F1914] leading-snug break-words">
                {formatAuditNoteForDisplay(log.notes, language) || (language === 'bn' ? 'কোনো অতিরিক্ত নোট নেই' : 'No additional notes recorded.')}
              </p>

              {linkedDrawerTransactions.length > 0 && (
                <div className="pt-1.5 border-t border-[#E8E2D9] space-y-1">
                  {linkedDrawerTransactions.map((dt) => (
                    <div
                      key={dt.id}
                      className="flex items-center justify-between text-[10.5px] bg-[#FFFFFF] px-2 py-1 rounded-2xs border border-[#E8E2D9]"
                    >
                      <span className="truncate text-[#5A4D41] mr-2">{formatAuditNoteForDisplay(dt.notes, language)}</span>
                      <span
                        className={`font-bold shrink-0 ${
                          dt.type === 'EXPENSE' ? 'text-[#B91C1C]' : 'text-[#15803D]'
                        }`}
                      >
                        {dt.type === 'EXPENSE' ? '-' : '+'}৳{formatNumber(dt.amount_bdt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="px-4 py-2.5 bg-[#FAF8F5] border-t border-[#E8E2D9] flex flex-col gap-1.5 shrink-0">
          {receiptLookupError && (
            <div className="text-[11px] font-medium text-[#B91C1C]">
              {receiptLookupError}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {receiptNumber && (
                <button
                  type="button"
                  data-testid="audit-view-receipt-btn"
                  disabled={loadingReceipt}
                  onClick={async () => {
                    if (!receiptNumber || loadingReceipt) return;
                    setReceiptLookupError(null);
                    setLoadingReceipt(true);
                    try {
                      const fetched = await getOrFetchRetainedReceipt(receiptNumber);
                      const resolved = resolveRetainedReceiptForBill({
                        receiptNumber,
                        clickedLog: log,
                        logs:
                          extraLogs && extraLogs.length > 0
                            ? [...contextLogs, ...extraLogs]
                            : contextLogs,
                        variants: contextVariants,
                        products: contextProducts,
                        dues: contextDues,
                        generalCustomerSales: contextGeneralSales,
                        specialCustomers: contextSpecialCustomers,
                        retainedReceipts: fetched
                          ? { ...retainedReceipts, [fetched.uniqueBillRecordNo]: fetched }
                          : retainedReceipts,
                        language: language === 'bn' ? 'bn' : 'en',
                      });

                      if (!resolved) {
                        setReceiptLookupError(
                          language === 'bn'
                            ? 'এই বিলের রসিদ তথ্য পাওয়া যায়নি।'
                            : 'Receipt details not available for this record.'
                        );
                        return;
                      }

                      openRetainedThermalReceiptPreview(
                        resolved,
                        language === 'bn' ? 'bn' : 'en'
                      );
                    } finally {
                      setLoadingReceipt(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FFF7ED] hover:bg-[#FFEDD5] disabled:opacity-60 text-[#9A3412] border border-[#FDBA74] rounded-xs transition-colors cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5 text-[#9A3412]" />
                  <span>
                    {loadingReceipt
                      ? language === 'bn'
                        ? 'লোড হচ্ছে...'
                        : 'Loading...'
                      : language === 'bn'
                        ? 'রসিদ দেখুন'
                        : 'View Receipt'}
                  </span>
                </button>
              )}

              {onViewCatalog && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onViewCatalog(log.variant_id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] rounded-xs transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>{language === 'bn' ? 'ক্যাটালগে পোশাকটি দেখুন' : 'View in Stock Catalog'}</span>
                </button>
              )}

              {onQuickRestock && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onQuickRestock(log.variant_id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FFFFFF] hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                >
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#15803D]" />
                  <span>{language === 'bn' ? 'দ্রুত রিস্টক' : 'Quick Restock'}</span>
                </button>
              )}

              {isOwnerAdmin && voidTargetReceipt && (
                <button
                  type="button"
                  data-testid="audit-void-bill-btn"
                  disabled={isPreparingVoid}
                  onClick={async () => {
                    setVoidError(null);
                    setVoidAssets(null);
                    setIsPreparingVoid(true);
                    setIsVoidConfirmOpen(true);
                    try {
                      const assets = await prepareVoidBillAssets(voidTargetReceipt, log);
                      setVoidAssets(assets);
                    } finally {
                      setIsPreparingVoid(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-60 text-[#B91C1C] border border-[#FECACA] rounded-xs transition-colors cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5 text-[#B91C1C]" />
                  <span>
                    {isExchange && isReturn
                      ? language === 'bn'
                        ? `এক্সচেঞ্জ বাতিল (#${voidTargetReceipt})`
                        : `Cancel Exchange (#${voidTargetReceipt})`
                      : language === 'bn'
                        ? 'বিল বাতিল'
                        : 'Cancel Bill'}
                  </span>
                </button>
              )}

              {isOwnerAdmin && !voidTargetReceipt && (
                <button
                  type="button"
                  data-testid="audit-undo-stock-btn"
                  disabled={isPreparingUndo}
                  onClick={async () => {
                    setUndoError(null);
                    setUndoAssets(null);
                    setIsPreparingUndo(true);
                    setIsUndoConfirmOpen(true);
                    try {
                      const assets = await prepareUndoStockLogAssets(log);
                      setUndoAssets(assets);
                    } finally {
                      setIsPreparingUndo(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-60 text-[#B91C1C] border border-[#FECACA] rounded-xs transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#B91C1C]" />
                  <span>
                    {language === 'bn' ? 'স্টক পরিবর্তন বাতিল (Undo)' : 'Undo Stock Change'}
                  </span>
                </button>
              )}

              {onPrintTag && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onPrintTag(log.variant_id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#FFFFFF] hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5 text-[#644A32]" />
                  <span>{language === 'bn' ? 'বারকোড ট্যাগ প্রিন্ট' : 'Print Barcode Tag'}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold bg-[#EFE9DF] hover:bg-[#E2D9CC] text-[#1F1914] rounded-xs transition-colors cursor-pointer ml-auto"
            >
              {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  const mergedVoidExtraLogs = [
    ...(extraLogs || []),
    ...(voidAssets?.extraLogs || []),
  ];
  const mergedVoidExtraPieces = voidAssets?.extraPieces || [];
  const mergedVoidStockPieces =
    mergedVoidExtraPieces.length > 0
      ? (() => {
          const map = new Map<string, StockPiece>();
          contextStockPieces.forEach(p => {
            if (p?.uid) map.set(p.uid.trim().toUpperCase(), p);
          });
          mergedVoidExtraPieces.forEach(p => {
            if (p?.uid && !map.has(p.uid.trim().toUpperCase())) {
              map.set(p.uid.trim().toUpperCase(), p);
            }
          });
          return Array.from(map.values());
        })()
      : contextStockPieces;

  const voidPreview =
    isVoidConfirmOpen && !isPreparingVoid && isOwnerAdmin && voidTargetReceipt
      ? planVoidSaleBill({
          receiptNumber: voidTargetReceipt,
          clickedLog: log,
          isOwnerAdmin,
          logs:
            mergedVoidExtraLogs.length > 0
              ? [...contextLogs, ...mergedVoidExtraLogs]
              : contextLogs,
          variants: contextVariants,
          products: contextProducts,
          stockPieces: mergedVoidStockPieces,
          dues: contextDues,
          specialCustomers: contextSpecialCustomers,
          generalCustomerSales: contextGeneralSales,
          drawerTransactions: contextDrawerTransactions,
          retainedReceipts,
        })
      : null;

  const voidConfirmModal =
    isVoidConfirmOpen && (isPreparingVoid || voidPreview) ? (
      <div
        data-testid="void-bill-confirm-modal"
        className="fixed inset-0 z-[10060] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 no-print"
        onClick={() => {
          if (isPreparingVoid) return;
          setIsVoidConfirmOpen(false);
          setVoidError(null);
        }}
        role="dialog"
        aria-modal="true"
      >
        <div
          className="w-full max-w-md bg-[#FFFFFF] text-[#1F1914] border border-[#E8E2D9] rounded-sm shadow-2xl overflow-hidden animate-fade-in max-h-[90vh] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 py-3 bg-[#FEF2F2] border-b border-[#FECACA] flex items-start gap-3 shrink-0">
            <div className="w-9 h-9 rounded-full bg-[#FEE2E2] border border-[#FECACA] flex items-center justify-center shrink-0 text-[#B91C1C]">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-serif-luxury text-base font-bold text-[#991B1B]">
                  {language === 'bn' ? 'বিল বাতিল নিশ্চিত করুন' : 'Confirm Cancel Bill'}
                </h3>
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-[#2C241E] text-[#FAF8F5] rounded-2xs">
                  #{voidPreview ? voidPreview.receiptNumber : voidTargetReceipt}
                </span>
              </div>
              <p className="text-[11.5px] text-[#7F1D1D] mt-0.5 leading-snug">
                {language === 'bn'
                  ? 'ভুল বিক্রয় বাতিল করলে স্টক, পিস ট্যাগ (UID) এবং সংশ্লিষ্ট বাকি/লেনদেন হিসাব সম্পূর্ণ আগের অবস্থায় ফিরে যাবে।'
                  : 'Voiding reverses stock, restores piece barcode UIDs to IN_STOCK, and clears linked due & ledger entries.'}
              </p>
            </div>
          </div>

          <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
            {isPreparingVoid || !voidPreview ? (
              <div className="py-6 text-center text-[#6B5E52] font-medium">
                {language === 'bn' ? 'বিল ও পিস ট্যাগ তথ্য লোড হচ্ছে...' : 'Loading bill and piece UID details...'}
              </div>
            ) : !voidPreview.valid ? (
              <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] rounded-xs text-[#B91C1C] font-medium leading-relaxed">
                {language === 'bn'
                  ? voidPreview.errorMessageBn || 'এই বিল বাতিল করা সম্ভব নয়।'
                  : voidPreview.errorMessageEn || 'Unable to void this bill.'}
              </div>
            ) : (
              <>
                <div className="p-2.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#644A32]">
                    {(() => {
                      let pieceTotal = 0;
                      let gaugeTotal = 0;
                      voidPreview.summary.affectedItems.forEach((it) => {
                        if (resolveStockUnit({ unit: it.unit }) === 'GAUGE') {
                          gaugeTotal += it.quantity;
                        } else {
                          pieceTotal += it.quantity;
                        }
                      });
                      const dualText = formatDualUnitTotals(pieceTotal, gaugeTotal, language);
                      return language === 'bn'
                        ? `স্টকে ফেরত যাবে (${dualText})`
                        : `Stock Returning (${dualText})`;
                    })()}
                  </div>
                  <div className="space-y-1">
                    {voidPreview.summary.affectedItems.map((item) => {
                      const voidItemUnit = resolveStockUnit({ unit: item.unit });
                      const voidItemIsGauge = voidItemUnit === 'GAUGE';
                      return (
                        <div
                          key={item.variantId}
                          className="flex items-center justify-between gap-2 text-[11.5px] bg-[#FFFFFF] px-2 py-1 rounded-2xs border border-[#E8E2D9]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-[#1F1914] truncate">
                              {item.productName} ({item.size} · {item.color})
                            </div>
                            <div className="text-[10px] font-mono text-[#8C7A6B] truncate">
                              {item.sku} · {formatStockQuantity(item.previousStock, language, voidItemIsGauge)} → {formatStockQuantity(item.newStock, language, voidItemIsGauge)}
                            </div>
                          </div>
                          <span className="font-mono font-bold text-[#15803D] shrink-0">
                            +{formatUnitQuantity(item.quantity, voidItemUnit, language)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {voidPreview.summary.restoredPieceUids.length > 0 && (
                  <div className="p-2.5 bg-[#F0FDF4] border border-[#BBF7D0] rounded-xs space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#166534]">
                      {language === 'bn'
                        ? `সচল হবে ${formatNumber(voidPreview.summary.restoredPieceUids.length)}টি পিস ট্যাগ (IN_STOCK)`
                        : `Restoring ${voidPreview.summary.restoredPieceUids.length} Piece UID(s) to IN_STOCK`}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {voidPreview.summary.restoredPieceUids.slice(0, 6).map((uid) => (
                        <span
                          key={uid}
                          className="px-1.5 py-0.5 bg-[#FFFFFF] border border-[#BBF7D0] text-[#15803D] font-mono text-[10px] font-bold rounded-2xs"
                        >
                          {uid}
                        </span>
                      ))}
                      {voidPreview.summary.restoredPieceUids.length > 6 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-mono text-[#166534]">
                          +{formatNumber(voidPreview.summary.restoredPieceUids.length - 6)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs">
                    <div className="text-[10px] text-[#8C7A6B]">
                      {language === 'bn' ? 'বাতিল বিক্রয় বিল' : 'Cancelled Sale'}
                    </div>
                    <div className="font-serif-luxury font-bold text-sm text-[#1F1914] tabular-nums">
                      ৳{formatNumber(voidPreview.summary.billNetTotalBDT)}
                    </div>
                  </div>
                  <div
                    className={`p-2 border rounded-xs ${
                      voidPreview.summary.clearedDueAmountBDT > 0 || voidPreview.summary.clearedDueCount > 0
                        ? 'bg-[#FFF7ED] border-[#FDBA74]'
                        : 'bg-[#FAF8F5] border-[#E8E2D9]'
                    }`}
                  >
                    <div className="text-[10px] text-[#9A3412]">
                      {language === 'bn' ? 'মুছে যাওয়া বাকি' : 'Linked Due Cleared'}
                    </div>
                    <div className="font-serif-luxury font-bold text-sm text-[#C2410C] tabular-nums">
                      ৳{formatNumber(voidPreview.summary.clearedDueAmountBDT)}
                    </div>
                  </div>
                </div>

                {voidPreview.isExchangeBill && voidPreview.summary.reversedExchangeRestock && (() => {
                  const rev = voidPreview.summary.reversedExchangeRestock;
                  const revQtyStr = formatUnitQuantity(rev.quantity, resolveStockUnit({ unit: rev.unit }), language);
                  return (
                    <div className="p-2 bg-[#EEF2FF] border border-[#C7D2FE] rounded-xs text-[11px] text-[#3730A3]">
                      {language === 'bn'
                        ? `এক্সচেঞ্জ বাতিল: ফেরত নেওয়া ${rev.sku} (-${revQtyStr}) বাদ যাবে এবং মূল বিল #${voidPreview.reversedExchangeOrigReceipt || ''} থেকে এক্সচেঞ্জ লিংক মুছে যাবে।`
                        : `Exchange reversal: removes ${revQtyStr} of ${rev.sku} and unlinks #${voidPreview.reversedExchangeOrigReceipt || ''}.`}
                    </div>
                  );
                })()}
              </>
            )}

            {voidError && (
              <div className="p-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xs text-[#B91C1C] text-[11.5px] font-medium">
                {voidError}
              </div>
            )}
          </div>

          <div className="px-4 py-2.5 bg-[#FAF8F5] border-t border-[#E8E2D9] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              data-testid="void-bill-cancel-btn"
              disabled={isPreparingVoid}
              onClick={() => {
                setIsVoidConfirmOpen(false);
                setVoidError(null);
              }}
              className="px-3.5 py-1.5 text-xs font-semibold bg-[#FFFFFF] hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
            >
              {language === 'bn' ? 'ফিরে যান' : 'Keep Bill'}
            </button>
            <button
              type="button"
              data-testid="void-bill-confirm-btn"
              disabled={isPreparingVoid || !voidPreview?.valid}
              onClick={() => {
                if (!voidPreview?.valid) return;
                const res = voidSaleBill(voidPreview.receiptNumber, {
                  clickedLog: log,
                  extraLogs: mergedVoidExtraLogs,
                  extraPieces: mergedVoidExtraPieces,
                });
                if (!res.success) {
                  setVoidError(
                    language === 'bn'
                      ? res.plan?.errorMessageBn || 'বিল বাতিল করা যায়নি।'
                      : res.message
                  );
                  return;
                }
                setIsVoidConfirmOpen(false);
                setVoidError(null);
                onClose();
                if (res.plan) {
                  onBillVoided?.(res.plan);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 disabled:cursor-not-allowed text-[#FFFFFF] rounded-xs transition-colors cursor-pointer"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'হ্যাঁ, বাতিল করুন' : 'Yes, Cancel Bill'}</span>
            </button>
          </div>
        </div>
      </div>
    ) : null;

  const mergeById = <T extends { id: string }>(base: T[], extra?: T[]): T[] => {
    if (!extra || extra.length === 0) return base;
    const map = new Map<string, T>();
    base.forEach(item => map.set(item.id, item));
    extra.forEach(item => {
      if (!map.has(item.id)) map.set(item.id, item);
    });
    return Array.from(map.values());
  };

  const mergedUndoStockPieces =
    undoAssets && undoAssets.extraPieces.length > 0
      ? (() => {
          const map = new Map<string, StockPiece>();
          contextStockPieces.forEach(p => {
            if (p?.uid) map.set(p.uid.trim().toUpperCase(), p);
          });
          undoAssets.extraPieces.forEach(p => {
            if (p?.uid && !map.has(p.uid.trim().toUpperCase())) {
              map.set(p.uid.trim().toUpperCase(), p);
            }
          });
          return Array.from(map.values());
        })()
      : contextStockPieces;

  const undoPreview =
    isUndoConfirmOpen && !isPreparingUndo && isOwnerAdmin && !voidTargetReceipt
      ? planUndoStockLog({
          log,
          isOwnerAdmin,
          variants: contextVariants,
          products: contextProducts,
          stockPieces: mergedUndoStockPieces,
          drawerTransactions: contextDrawerTransactions,
          defectedItems: mergeById(contextDefectedItems, undoAssets?.extraDefectedItems),
          dues: mergeById(contextDues, undoAssets?.extraDues),
          specialCustomers: contextSpecialCustomers,
          generalCustomerSales: mergeById(contextGeneralSales, undoAssets?.extraGeneralSales),
        })
      : null;

  const undoConfirmModal =
    isUndoConfirmOpen && (isPreparingUndo || undoPreview) ? (
      <div
        data-testid="undo-stock-confirm-modal"
        className="fixed inset-0 z-[10060] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 no-print"
        onClick={() => {
          if (isPreparingUndo) return;
          setIsUndoConfirmOpen(false);
          setUndoError(null);
        }}
        role="dialog"
        aria-modal="true"
      >
        <div
          className="w-full max-w-md bg-[#FFFFFF] text-[#1F1914] border border-[#E8E2D9] rounded-sm shadow-2xl overflow-hidden animate-fade-in max-h-[90vh] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 py-3 bg-[#FEF2F2] border-b border-[#FECACA] flex items-start gap-3 shrink-0">
            <div className="w-9 h-9 rounded-full bg-[#FEE2E2] border border-[#FECACA] flex items-center justify-center shrink-0 text-[#B91C1C]">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-serif-luxury text-base font-bold text-[#991B1B]">
                  {language === 'bn' ? 'স্টক পরিবর্তন বাতিল নিশ্চিত করুন' : 'Confirm Undo Stock Change'}
                </h3>
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-[#2C241E] text-[#FAF8F5] rounded-2xs">
                  {log.sku}
                </span>
              </div>
              <p className="text-[11.5px] text-[#7F1D1D] mt-0.5 leading-snug">
                {language === 'bn'
                  ? 'বাতিল করলে স্টক সংখ্যা, পিস ট্যাগ (UID) এবং সংশ্লিষ্ট ক্যাশ ড্রয়ার/বাকি/ত্রুটিযুক্ত রেকর্ড আগের অবস্থায় ফিরে যাবে।'
                  : 'Undoing reverses this stock movement, updates piece UIDs, and cleans up linked Cash Drawer, Defected, or Due adjustments.'}
              </p>
            </div>
          </div>

          <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
            {isPreparingUndo || !undoPreview ? (
              <div className="py-6 text-center text-[#6B5E52] font-medium">
                {language === 'bn' ? 'স্টক ও পিস ট্যাগ তথ্য যাচাই হচ্ছে...' : 'Checking stock & piece UID details...'}
              </div>
            ) : !undoPreview.valid ? (
              <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] rounded-xs text-[#B91C1C] font-medium leading-relaxed">
                {language === 'bn'
                  ? undoPreview.errorMessageBn || 'এই স্টক পরিবর্তন বাতিল করা সম্ভব নয়।'
                  : undoPreview.errorMessageEn || 'Unable to undo this stock change.'}
              </div>
            ) : (
              <>
                <div className="p-2.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#644A32]">
                    {language === 'bn' ? 'স্টক পরিবর্তন পূর্বাবস্থায় ফিরবে' : 'Stock Quantity Reversal'}
                  </div>
                  {(() => {
                    const undoUnit = resolveStockUnit({
                      unit: undoPreview.summary.unit,
                      parentCategory: product?.parent_category,
                    });
                    const undoIsGauge = undoUnit === 'GAUGE';
                    return (
                      <div className="flex items-center justify-between gap-2 text-[11.5px] bg-[#FFFFFF] px-2.5 py-1.5 rounded-2xs border border-[#E8E2D9]">
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[#1F1914] truncate">
                            {undoPreview.summary.productName} ({undoPreview.summary.size} · {undoPreview.summary.color})
                          </div>
                          <div className="text-[10px] font-mono text-[#8C7A6B] truncate">
                            {undoPreview.summary.sku} · {formatStockQuantity(undoPreview.summary.previousStock, language, undoIsGauge)} → {formatUnitQuantity(undoPreview.summary.newStock, undoUnit, language)}
                          </div>
                        </div>
                        <span
                          className={`font-mono font-bold shrink-0 ${
                            undoPreview.summary.stockDelta > 0
                              ? 'text-[#15803D]'
                              : undoPreview.summary.stockDelta < 0
                                ? 'text-[#B91C1C]'
                                : 'text-[#6B5E52]'
                          }`}
                        >
                          {undoPreview.summary.stockDelta > 0
                            ? `+${formatStockQuantity(undoPreview.summary.stockDelta, language, undoIsGauge)}`
                            : undoPreview.summary.stockDelta < 0
                              ? `-${formatStockQuantity(Math.abs(undoPreview.summary.stockDelta), language, undoIsGauge)}`
                              : '0'}
                        </span>
                      </div>
                    );
                  })()}
                </div>

                {undoPreview.summary.removedPieceUids.length > 0 && (
                  <div className="p-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xs space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#991B1B]">
                      {language === 'bn'
                        ? `বাতিল হবে ${formatNumber(undoPreview.summary.removedPieceUids.length)}টি পিস ট্যাগ (REMOVED)`
                        : `Removing ${undoPreview.summary.removedPieceUids.length} Piece UID(s)`}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {undoPreview.summary.removedPieceUids.slice(0, 6).map((uid) => (
                        <span
                          key={uid}
                          className="px-1.5 py-0.5 bg-[#FFFFFF] border border-[#FECACA] text-[#B91C1C] font-mono text-[10px] font-bold rounded-2xs"
                        >
                          {uid}
                        </span>
                      ))}
                      {undoPreview.summary.removedPieceUids.length > 6 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-mono text-[#991B1B]">
                          +{formatNumber(undoPreview.summary.removedPieceUids.length - 6)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {(undoPreview.summary.restoredPieceUids.length > 0 || undoPreview.summary.mintedPieceUids.length > 0) && (
                  <div className="p-2.5 bg-[#F0FDF4] border border-[#BBF7D0] rounded-xs space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#166534]">
                      {language === 'bn'
                        ? `সচল হবে ${formatNumber(undoPreview.summary.restoredPieceUids.length + undoPreview.summary.mintedPieceUids.length)}টি পিস ট্যাগ (IN_STOCK)`
                        : `Restoring ${undoPreview.summary.restoredPieceUids.length + undoPreview.summary.mintedPieceUids.length} Piece UID(s) to IN_STOCK`}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {[...undoPreview.summary.restoredPieceUids, ...undoPreview.summary.mintedPieceUids]
                        .slice(0, 6)
                        .map((uid) => (
                          <span
                            key={uid}
                            className="px-1.5 py-0.5 bg-[#FFFFFF] border border-[#BBF7D0] text-[#15803D] font-mono text-[10px] font-bold rounded-2xs"
                          >
                            {uid}
                          </span>
                        ))}
                      {undoPreview.summary.restoredPieceUids.length + undoPreview.summary.mintedPieceUids.length > 6 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-mono text-[#166534]">
                          +{formatNumber(undoPreview.summary.restoredPieceUids.length + undoPreview.summary.mintedPieceUids.length - 6)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {(undoPreview.summary.removedDrawerCount > 0 ||
                  undoPreview.summary.removedDefectedCount > 0 ||
                  undoPreview.summary.restoredDueAmountBDT > 0 ||
                  undoPreview.summary.restoredDuePaidBDT > 0) && (
                  <div className="grid grid-cols-2 gap-2">
                    {undoPreview.summary.removedDrawerCount > 0 && (
                      <div className="p-2 bg-[#FFFBEB] border border-[#FDE68A] rounded-xs">
                        <div className="text-[10px] text-[#92400E]">
                          {language === 'bn' ? 'ক্যাশ ড্রয়ার খরচ বাতিল' : 'Cash Drawer Reverted'}
                        </div>
                        <div className="font-serif-luxury font-bold text-sm text-[#92400E] tabular-nums">
                          ৳{formatNumber(undoPreview.summary.removedDrawerAmountBDT)}
                        </div>
                      </div>
                    )}
                    {undoPreview.summary.removedDefectedCount > 0 && (
                      <div className="p-2 bg-[#FEF2F2] border border-[#FECACA] rounded-xs">
                        <div className="text-[10px] text-[#991B1B]">
                          {language === 'bn' ? 'ত্রুটিযুক্ত এন্ট্রি বাদ' : 'Defected Entry Removed'}
                        </div>
                        <div className="font-serif-luxury font-bold text-sm text-[#B91C1C] tabular-nums">
                          {formatUnitQuantity(
                            undoPreview.summary.removedDefectedUnits,
                            resolveStockUnit({ unit: undoPreview.summary.unit, parentCategory: product?.parent_category }),
                            language
                          )}
                        </div>
                      </div>
                    )}
                    {(undoPreview.summary.restoredDueAmountBDT > 0 || undoPreview.summary.restoredDuePaidBDT > 0) && (
                      <div className="p-2 bg-[#FFF7ED] border border-[#FDBA74] rounded-xs col-span-2">
                        <div className="text-[10px] text-[#9A3412]">
                          {language === 'bn' ? 'বাকি খাতা ও ক্রেতা হিসাব পূর্বাবস্থায় ফিরবে' : 'Due & Customer Ledger Reverted'}
                        </div>
                        <div className="text-[11px] font-semibold text-[#C2410C] tabular-nums mt-0.5">
                          {undoPreview.summary.restoredDueAmountBDT > 0
                            ? `${language === 'bn' ? 'বাকি পুনঃযোগ' : 'Due restored'}: +৳${formatNumber(undoPreview.summary.restoredDueAmountBDT)}`
                            : ''}
                          {undoPreview.summary.restoredDueAmountBDT > 0 && undoPreview.summary.restoredDuePaidBDT > 0
                            ? ' · '
                            : ''}
                          {undoPreview.summary.restoredDuePaidBDT > 0
                            ? `${language === 'bn' ? 'পরিশোধ পুনঃযোগ' : 'Paid restored'}: +৳${formatNumber(undoPreview.summary.restoredDuePaidBDT)}`
                            : ''}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {undoError && (
              <div className="p-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xs text-[#B91C1C] text-[11.5px] font-medium">
                {undoError}
              </div>
            )}
          </div>

          <div className="px-4 py-2.5 bg-[#FAF8F5] border-t border-[#E8E2D9] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              data-testid="undo-stock-cancel-btn"
              disabled={isPreparingUndo}
              onClick={() => {
                setIsUndoConfirmOpen(false);
                setUndoError(null);
              }}
              className="px-3.5 py-1.5 text-xs font-semibold bg-[#FFFFFF] hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
            >
              {language === 'bn' ? 'ফিরে যান' : 'Keep Record'}
            </button>
            <button
              type="button"
              data-testid="undo-stock-confirm-btn"
              disabled={isPreparingUndo || !undoPreview?.valid}
              onClick={() => {
                if (!undoPreview?.valid) return;
                const res = undoStockLog(log, undoAssets || undefined);
                if (!res.success) {
                  setUndoError(
                    language === 'bn'
                      ? res.plan?.errorMessageBn || 'স্টক পরিবর্তন বাতিল করা যায়নি।'
                      : res.message
                  );
                  return;
                }
                setIsUndoConfirmOpen(false);
                setUndoError(null);
                onClose();
                if (res.plan) {
                  onStockLogUndone?.(res.plan);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 disabled:cursor-not-allowed text-[#FFFFFF] rounded-xs transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'হ্যাঁ, বাতিল করুন' : 'Yes, Undo Change'}</span>
            </button>
          </div>
        </div>
      </div>
    ) : null;

  return typeof document !== 'undefined'
    ? createPortal(
        <>
          {modalContent}
          {voidConfirmModal}
          {undoConfirmModal}
        </>,
        document.body
      )
    : modalContent;
};
