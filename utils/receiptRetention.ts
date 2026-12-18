import {
  InventoryLog,
  Variant,
  Product,
  DueRecord,
  GeneralCustomerSaleRecord,
  SpecialCustomer,
  SpecialCustomerTransaction,
  PaymentMethod,
  BillLineItemSummary,
} from '../types/inventory';
import {
  PopulatedThermalReceiptState,
  ThermalReceiptLineItem,
  ReceiptLanguage,
  formatPaymentMode,
  formatReceiptTimestamp,
  resolveReceiptItems,
} from './thermalPrint';
import { isReturnCreditPaymentEntry, normalizeReceiptCode } from './ledger';
import { extractReceiptNumber } from './securityGuards';
import { formatVariantSpec } from './sku';
import { formatMultiItemSummaryLabel } from './posCart';
import { formatDateKey } from './analytics';
import { ExchangeFinancialResult } from './exchange';
import { toBanglaDigits } from '../i18n/translations';

import { resolveStockUnit, roundStockQuantity } from './units';

export const RETAINED_RECEIPTS_STORAGE_KEY = 'store_pos_receipts_v1';
export const MAX_LOCALLY_CACHED_RECEIPTS = 500;

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function safeNonNegNumber(val: unknown, fallback = 0, max = 10_000_000): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.round(num));
}

function safePositiveInt(val: unknown, fallback = 1, max = 100_000): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(max, Math.round(num));
}

function safePositiveStockQty(val: unknown, fallback = 1, max = 100_000, isPieceOnly = false): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  const clamped = Math.min(max, num);
  return isPieceOnly ? Math.max(1, Math.round(clamped)) : Math.max(0.01, Math.round(clamped * 100) / 100);
}

function sanitizeLineItem(raw: unknown): ThermalReceiptLineItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const sku = clampString(obj.sku, 80);
  if (!sku) return null;

  const unit = obj.unit === 'GAUGE' ? 'GAUGE' : obj.unit === 'PIECE' ? 'PIECE' : undefined;
  const quantity = safePositiveStockQty(obj.quantity, 1, 10_000, unit === 'PIECE');
  const unitPrice = safeNonNegNumber(obj.unitPrice, 0);
  const totalLinePrice =
    typeof obj.totalLinePrice === 'number' && Number.isFinite(obj.totalLinePrice) && obj.totalLinePrice >= 0
      ? safeNonNegNumber(obj.totalLinePrice, Math.round(quantity * unitPrice))
      : Math.round(quantity * unitPrice);

  const item: ThermalReceiptLineItem = {
    sku,
    quantity,
    unitPrice,
    totalLinePrice,
  };

  if (unit) item.unit = unit;

  const productName = clampString(obj.productName, 160);
  if (productName) item.productName = productName;

  const spec = clampString(obj.spec, 80);
  if (spec) item.spec = spec;

  if (Array.isArray(obj.pieceUids)) {
    const cleanUids = obj.pieceUids
      .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      .map(u => clampString(u, 64))
      .slice(0, 100);
    if (cleanUids.length > 0) item.pieceUids = cleanUids;
  }

  return item;
}

/**
 * Normalizes and validates a retained receipt record loaded from Firestore, localStorage, or checkout.
 */
export function normalizeRetainedReceiptRecord(
  raw: unknown
): PopulatedThermalReceiptState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const normalizedBill = normalizeReceiptCode(
    typeof obj.uniqueBillRecordNo === 'string' ? obj.uniqueBillRecordNo : ''
  );
  if (!normalizedBill || !/^REC-[A-Z0-9_-]{3,50}$/.test(normalizedBill)) {
    return null;
  }

  const sanitizedItems = Array.isArray(obj.items)
    ? obj.items
        .map(sanitizeLineItem)
        .filter((item): item is ThermalReceiptLineItem => item !== null)
        .slice(0, 100)
    : [];

  const fallbackSku = clampString(obj.sku, 160) || sanitizedItems[0]?.sku || normalizedBill;
  const rawQty = safePositiveStockQty(obj.quantity, 1, 10_000);
  const rawUnitPrice = safeNonNegNumber(obj.unitPrice, sanitizedItems[0]?.unitPrice ?? 0);

  const items =
    sanitizedItems.length > 0
      ? sanitizedItems
      : resolveReceiptItems({
          sku: fallbackSku,
          quantity: rawQty,
          unitPrice: rawUnitPrice,
          totalLinePrice: safeNonNegNumber(obj.totalLinePrice, Math.round(rawQty * rawUnitPrice)),
        });

  const quantity = Math.round(items.reduce((s, it) => s + it.quantity, 0) * 100) / 100;
  const computedSubTotal = items.reduce((s, it) => s + it.totalLinePrice, 0);
  const subTotal = safeNonNegNumber(obj.subTotal, computedSubTotal);
  const totalLinePrice = safeNonNegNumber(obj.totalLinePrice, computedSubTotal);
  const discount = safeNonNegNumber(obj.discount, 0);
  const grandTotal = safeNonNegNumber(obj.grandTotal, Math.max(0, subTotal - discount));
  const amountDue = safeNonNegNumber(obj.amountDue, 0);
  const receiveAmount = safeNonNegNumber(obj.receiveAmount, Math.max(0, grandTotal - amountDue));
  const cashAmount = safeNonNegNumber(obj.cashAmount, 0);
  const cardAmount = safeNonNegNumber(obj.cardAmount, 0);
  const change = safeNonNegNumber(obj.change, 0);

  const dailyInvoiceSerial = safePositiveInt(obj.dailyInvoiceSerial, 1, 100_000);
  const timestampMs =
    typeof obj.timestampMs === 'number' && Number.isFinite(obj.timestampMs) && obj.timestampMs > 0
      ? Math.round(obj.timestampMs)
      : undefined;
  const language: ReceiptLanguage = obj.language === 'bn' ? 'bn' : 'en';
  const formattedDate =
    clampString(obj.formattedDate, 80) ||
    formatReceiptTimestamp(new Date(timestampMs || Date.now()), language);

  const normalized: PopulatedThermalReceiptState = {
    uniqueBillRecordNo: normalizedBill,
    productNameOrSP: clampString(obj.productNameOrSP, 200) || items[0]?.productName || 'Counter Sale',
    sku: fallbackSku,
    quantity: Math.max(0.01, quantity),
    unitPrice: rawUnitPrice,
    items,
    subTotal,
    discount,
    amountDue,
    receiveAmount,
    cashAmount,
    cardAmount,
    change,
    modeOfPayment: clampString(obj.modeOfPayment, 80) || 'Cash',
    grandTotal,
    dailyInvoiceSerial,
    formattedDate,
    totalLinePrice,
    language,
  };

  if (timestampMs !== undefined) {
    normalized.timestampMs = timestampMs;
  }

  return normalized;
}

export interface RetainedReceiptFirestoreDoc {
  uniqueBillRecordNo: string;
  productNameOrSP: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  items: ThermalReceiptLineItem[];
  subTotal: number;
  discount: number;
  amountDue: number;
  receiveAmount: number;
  cashAmount: number;
  cardAmount: number;
  change: number;
  modeOfPayment: string;
  grandTotal: number;
  dailyInvoiceSerial: number;
  formattedDate: string;
  totalLinePrice: number;
  timestampMs: number;
  language: ReceiptLanguage;
  created_at: string;
  recorded_by?: string;
  recorded_role?: 'STAFF' | 'OWNER';
}

/**
 * Produces a strictly schema-compliant Firestore `/receipts/{receiptId}` document
 * with zero `undefined` values and exact field bounds matching `firestore.rules`.
 */
export function buildRetainedReceiptFirestoreDoc(
  state: PopulatedThermalReceiptState,
  meta?: {
    recorded_by?: string;
    recorded_role?: 'STAFF' | 'OWNER';
    created_at?: string;
  }
): RetainedReceiptFirestoreDoc | null {
  const clean = normalizeRetainedReceiptRecord(state);
  if (!clean) return null;

  const tsMs =
    typeof clean.timestampMs === 'number' && clean.timestampMs > 0
      ? clean.timestampMs
      : Date.now();
  const resolvedItems = resolveReceiptItems(clean).slice(0, 100);

  const docData: RetainedReceiptFirestoreDoc = {
    uniqueBillRecordNo: clean.uniqueBillRecordNo,
    productNameOrSP: clean.productNameOrSP,
    sku: clean.sku,
    quantity: Math.max(0.01, Math.round(clean.quantity * 100) / 100),
    unitPrice: clean.unitPrice,
    items: resolvedItems,
    subTotal: clean.subTotal,
    discount: clean.discount,
    amountDue: clean.amountDue,
    receiveAmount: clean.receiveAmount,
    cashAmount: clean.cashAmount,
    cardAmount: clean.cardAmount,
    change: clean.change,
    modeOfPayment: clean.modeOfPayment,
    grandTotal: clean.grandTotal,
    dailyInvoiceSerial: Math.max(1, Math.round(clean.dailyInvoiceSerial)),
    formattedDate: clean.formattedDate,
    totalLinePrice: clean.totalLinePrice,
    timestampMs: Math.round(tsMs),
    language: clean.language === 'bn' ? 'bn' : 'en',
    created_at: clampString(meta?.created_at, 64) || new Date(tsMs).toISOString(),
  };

  const recordedBy = clampString(meta?.recorded_by, 120);
  if (recordedBy) docData.recorded_by = recordedBy;
  if (meta?.recorded_role === 'OWNER' || meta?.recorded_role === 'STAFF') {
    docData.recorded_role = meta.recorded_role;
  }

  return docData;
}

/**
 * Trims and serializes retained receipts to a bounded JSON string for localStorage caching.
 */
export function serializeRetainedReceiptsMap(
  receiptsMap: Record<string, PopulatedThermalReceiptState>,
  maxCount = MAX_LOCALLY_CACHED_RECEIPTS
): PopulatedThermalReceiptState[] {
  const entries = Object.values(receiptsMap)
    .map(normalizeRetainedReceiptRecord)
    .filter((r): r is PopulatedThermalReceiptState => r !== null)
    .sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));

  return entries.slice(0, Math.max(1, maxCount));
}

export function deserializeRetainedReceiptsMap(
  raw: unknown
): Record<string, PopulatedThermalReceiptState> {
  const map: Record<string, PopulatedThermalReceiptState> = {};
  if (!raw) return map;

  const values = Array.isArray(raw)
    ? raw
    : typeof raw === 'object'
      ? Object.values(raw as Record<string, unknown>)
      : [];

  for (const item of values) {
    const clean = normalizeRetainedReceiptRecord(item);
    if (clean) {
      map[clean.uniqueBillRecordNo] = clean;
    }
  }
  return map;
}

/**
 * Deterministically computes the historical daily invoice serial (1, 2, 3...)
 * for a given receipt on its local calendar date from chronological SALE logs.
 */
export function computeHistoricalDailyInvoiceSerial(
  receiptNo: string,
  referenceTimestampIso: string,
  logs: InventoryLog[]
): number {
  const targetBill = normalizeReceiptCode(receiptNo);
  const refDate = new Date(referenceTimestampIso);
  if (!targetBill || Number.isNaN(refDate.getTime())) return 1;

  const targetDayKey = formatDateKey(refDate);
  const sameDaySales = (logs || [])
    .filter(l => {
      if (l.type !== 'SALE') return false;
      const d = new Date(l.created_at);
      if (Number.isNaN(d.getTime())) return false;
      return formatDateKey(d) === targetDayKey;
    })
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const seenBills: string[] = [];
  for (const log of sameDaySales) {
    const code = normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
    if (code && !seenBills.includes(code)) {
      seenBills.push(code);
    }
  }

  const idx = seenBills.indexOf(targetBill);
  return idx >= 0 ? idx + 1 : Math.max(1, seenBills.length);
}

/**
 * Builds a complete retainable receipt snapshot when a One-Step Product Exchange completes.
 */
export function buildRetainedReceiptForExchange(params: {
  exchangeReceiptNo: string;
  originalReceiptNo: string;
  returnedVariant: Variant;
  replacementVariant: Variant;
  replacementProduct?: Product;
  replacementQuantity: number;
  replacementPieceUids?: string[];
  financials: ExchangeFinancialResult;
  paymentMethod: PaymentMethod;
  operatorLabel?: string;
  dailyInvoiceSerial?: number;
  timestampIso: string;
  language?: ReceiptLanguage;
}): PopulatedThermalReceiptState {
  const lang: ReceiptLanguage = params.language === 'bn' ? 'bn' : 'en';
  const tsDate = new Date(params.timestampIso);
  const timestampMs = Number.isNaN(tsDate.getTime()) ? Date.now() : tsDate.getTime();
  const formattedDate = formatReceiptTimestamp(new Date(timestampMs), lang);

  const replacementName = params.replacementProduct?.name || params.replacementVariant.sku;
  const spec = formatVariantSpec(params.replacementVariant.size, params.replacementVariant.color, '/');
  const replacementUnit = resolveStockUnit({ parentCategory: params.replacementProduct?.parent_category });
  const isGauge = replacementUnit === 'GAUGE';
  const qty = Math.max(isGauge ? 0.01 : 1, roundStockQuantity(params.replacementQuantity, isGauge));
  const unitPrice = Math.max(0, Math.round(params.replacementVariant.price));
  const gross = Math.round(unitPrice * qty);

  const exchangeAndDiscountDeduction = Math.min(
    gross,
    Math.max(
      0,
      Math.round(params.financials.safeDiscountBDT + params.financials.appliedExchangeCreditBDT)
    )
  );
  const grandTotal = Math.max(0, gross - exchangeAndDiscountDeduction);
  const amountDue = Math.min(grandTotal, Math.max(0, Math.round(params.financials.safeDueBDT)));
  const receiveAmount = Math.max(0, Math.round(params.financials.paidNowBDT));
  const cashAmount = params.paymentMethod === 'CASH' ? receiveAmount : 0;
  const cardAmount = params.paymentMethod !== 'CASH' ? receiveAmount : 0;

  const opText = params.operatorLabel?.trim() || (lang === 'bn' ? 'কাউন্টার' : 'Counter');
  const spDisplay = `${replacementName} (Exch ← #${normalizeReceiptCode(params.originalReceiptNo)} · ${opText})`;

  const lineItem: ThermalReceiptLineItem = {
    productName: replacementName,
    sku: params.replacementVariant.sku,
    spec: spec || undefined,
    pieceUids:
      !isGauge && params.replacementPieceUids && params.replacementPieceUids.length > 0
        ? [...params.replacementPieceUids]
        : undefined,
    quantity: qty,
    unitPrice,
    totalLinePrice: gross,
    unit: replacementUnit,
  };

  return {
    uniqueBillRecordNo: normalizeReceiptCode(params.exchangeReceiptNo),
    productNameOrSP: spDisplay.slice(0, 200),
    sku: `${params.replacementVariant.sku}${spec ? ` (${spec})` : ''}`,
    quantity: qty,
    unitPrice,
    items: [lineItem],
    subTotal: gross,
    discount: exchangeAndDiscountDeduction,
    amountDue,
    receiveAmount,
    cashAmount,
    cardAmount,
    change: 0,
    modeOfPayment: formatPaymentMode(params.paymentMethod, lang),
    grandTotal,
    dailyInvoiceSerial: Math.max(1, Math.round(params.dailyInvoiceSerial || 1)),
    formattedDate,
    totalLinePrice: gross,
    timestampMs,
    language: lang,
  };
}

function parsePaymentMethodFromNotes(notes?: string): PaymentMethod {
  const n = notes || '';
  if (/\bbkash\b|\bmfs\b|বিকাশ|নগদ\s*\(mfs\)/i.test(n)) return 'BKASH';
  if (/\bcard\b|\bonline\b|কার্ড|অনলাইন/i.test(n)) return 'CARD';
  return 'CASH';
}

function parseDiscountFromNotes(notes?: string): number {
  const match = (notes || '').match(/(?:Discount|ছাড়):\s*-?৳?([\d,]+)/i);
  return match ? Math.max(0, Number(match[1].replace(/,/g, '')) || 0) : 0;
}

function parseDueFromNotes(notes?: string): number {
  const match = (notes || '').match(/(?:\bDue|বাকি):\s*৳?([\d,]+)/i);
  return match ? Math.max(0, Number(match[1].replace(/,/g, '')) || 0) : 0;
}

function parseOperatorFromLog(log: InventoryLog, fallbackLang: ReceiptLanguage): string {
  if (log.recorded_by && log.recorded_by.trim()) {
    return log.recorded_by.trim();
  }
  const noteMatch = (log.notes || '').match(/(?:এন্ট্রি|Entry|By):\s*([^·|]+)/i);
  if (noteMatch && noteMatch[1]?.trim()) {
    return noteMatch[1].trim();
  }
  if (log.recorded_role === 'STAFF') {
    return fallbackLang === 'bn' ? 'স্টাফ' : 'Staff';
  }
  return fallbackLang === 'bn' ? 'অ্যাডমিন' : 'Owner';
}

function mapLedgerItemsToReceiptItems(
  items: BillLineItemSummary[],
  variants: Variant[],
  products: Product[]
): ThermalReceiptLineItem[] {
  return items.map(it => {
    const variant = variants.find(v => v.id === it.variant_id || v.sku === it.sku);
    const product = products.find(p => p.id === variant?.product_id || p.name === it.product_name);
    const size = it.size || variant?.size || '';
    const color = it.color || variant?.color || '';
    const unit = resolveStockUnit({ unit: it.unit, parentCategory: product?.parent_category });
    const isGauge = unit === 'GAUGE';
    const qty = Math.max(isGauge ? 0.01 : 1, roundStockQuantity(it.quantity || 1, isGauge));
    const unitPrice = Math.max(0, Math.round(it.unit_price_bdt ?? variant?.price ?? product?.base_price ?? 0));
    const totalLinePrice =
      typeof it.line_total_bdt === 'number' && it.line_total_bdt >= 0
        ? Math.round(it.line_total_bdt)
        : Math.round(unitPrice * qty);

    return {
      productName: it.product_name || product?.name || it.sku,
      sku: it.sku || variant?.sku || '',
      spec: formatVariantSpec(size, color, '/') || undefined,
      pieceUids: !isGauge && it.piece_uids && it.piece_uids.length > 0 ? [...it.piece_uids] : undefined,
      quantity: qty,
      unitPrice,
      totalLinePrice,
      unit,
    };
  });
}

export interface ReconstructReceiptInput {
  receiptNumber: string;
  clickedLog?: InventoryLog;
  logs: InventoryLog[];
  variants: Variant[];
  products: Product[];
  dues: DueRecord[];
  generalCustomerSales: GeneralCustomerSaleRecord[];
  specialCustomers: SpecialCustomer[];
  language?: ReceiptLanguage;
}

/**
 * Reconstructs a complete duplicate receipt deterministically from Stock History SALE logs
 * and linked ledgers when an explicit checkout snapshot is unavailable (legacy/seed bills).
 */
export function reconstructReceiptFromLogs(
  input: ReconstructReceiptInput
): PopulatedThermalReceiptState | null {
  const targetBill = normalizeReceiptCode(input.receiptNumber);
  if (!targetBill) return null;

  const lang: ReceiptLanguage = input.language === 'bn' ? 'bn' : 'en';

  // Deduplicate logs (merging clickedLog so paginated rows outside the 500 window are always included)
  const mergedLogsMap = new Map<string, InventoryLog>();
  (input.logs || []).forEach(l => mergedLogsMap.set(l.id, l));
  if (input.clickedLog) {
    mergedLogsMap.set(input.clickedLog.id, input.clickedLog);
  }
  const allLogs = Array.from(mergedLogsMap.values());

  const matchingSaleLogs = allLogs
    .filter(l => {
      if (l.type !== 'SALE') return false;
      const code = normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes));
      return code === targetBill;
    })
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const linkedDue = (input.dues || []).find(
    d => normalizeReceiptCode(d.receipt_number) === targetBill
  );
  const linkedGeneralSale = (input.generalCustomerSales || []).find(
    g => normalizeReceiptCode(g.receipt_number) === targetBill
  );

  let linkedSpecialTx:
    | { customer: SpecialCustomer; tx: SpecialCustomerTransaction }
    | undefined;
  for (const sc of input.specialCustomers || []) {
    const found = (sc.transactions || []).find(
      t => normalizeReceiptCode(t.receipt_number) === targetBill
    );
    if (found) {
      linkedSpecialTx = { customer: sc, tx: found };
      break;
    }
  }

  const ledgerItems =
    linkedDue?.items ||
    linkedGeneralSale?.items ||
    linkedSpecialTx?.tx.items ||
    undefined;

  const primaryLog = matchingSaleLogs[0] || (input.clickedLog?.type === 'SALE' ? input.clickedLog : undefined);

  // If neither matching SALE logs nor ledger items exist, fallback to clickedLog context if it carries price/sku
  let lineItems: ThermalReceiptLineItem[] = [];
  if (ledgerItems && ledgerItems.length > matchingSaleLogs.length) {
    lineItems = mapLedgerItemsToReceiptItems(ledgerItems, input.variants, input.products);
  } else if (matchingSaleLogs.length > 0) {
    lineItems = matchingSaleLogs.map(log => {
      const variant = input.variants.find(v => v.id === log.variant_id || v.sku === log.sku);
      const product = input.products.find(
        p => p.id === (log.product_id || variant?.product_id) || p.name === log.product_name
      );
      const productName = log.product_name || product?.name || log.sku;
      const sku = log.sku || variant?.sku || '';
      const spec = formatVariantSpec(log.size || variant?.size || '', log.color || variant?.color || '', '/');
      const unit = resolveStockUnit({ unit: log.unit, parentCategory: product?.parent_category });
      const isGauge = unit === 'GAUGE';
      const qty = Math.max(isGauge ? 0.01 : 1, roundStockQuantity(Math.abs(log.change_amount || 0) || 1, isGauge));
      const unitPrice = Math.max(
        0,
        Math.round(
          log.retail_price ??
            linkedGeneralSale?.unit_price_bdt ??
            variant?.price ??
            product?.base_price ??
            0
        )
      );
      return {
        productName,
        sku,
        spec: spec || undefined,
        pieceUids: !isGauge && log.piece_uids && log.piece_uids.length > 0 ? [...log.piece_uids] : undefined,
        quantity: qty,
        unitPrice,
        totalLinePrice: Math.round(unitPrice * qty),
        unit,
      };
    });
  } else if (ledgerItems && ledgerItems.length > 0) {
    lineItems = mapLedgerItemsToReceiptItems(ledgerItems, input.variants, input.products);
  } else if (linkedGeneralSale || linkedDue || linkedSpecialTx) {
    const sku = linkedGeneralSale?.sku || linkedDue?.sku || linkedSpecialTx?.tx.sku || targetBill;
    const variant = input.variants.find(v => v.sku === sku || v.id === (linkedGeneralSale?.variant_id || linkedDue?.variant_id));
    const product = input.products.find(p => p.id === variant?.product_id);
    const unit = resolveStockUnit({
      unit: linkedGeneralSale?.unit || linkedDue?.unit || linkedSpecialTx?.tx.unit,
      parentCategory: product?.parent_category,
    });
    const isGauge = unit === 'GAUGE';
    const productName =
      linkedGeneralSale?.product_name ||
      linkedDue?.product_name ||
      linkedSpecialTx?.tx.product_name ||
      product?.name ||
      sku;
    const qty = Math.max(
      isGauge ? 0.01 : 1,
      roundStockQuantity(
        linkedGeneralSale?.quantity ?? linkedDue?.quantity ?? linkedSpecialTx?.tx.quantity ?? 1,
        isGauge
      )
    );
    const unitPrice = Math.max(
      0,
      Math.round(linkedGeneralSale?.unit_price_bdt ?? variant?.price ?? product?.base_price ?? 0)
    );
    lineItems = [
      {
        productName,
        sku,
        spec: formatVariantSpec(
          linkedGeneralSale?.size || variant?.size || '',
          linkedGeneralSale?.color || variant?.color || '',
          '/'
        ) || undefined,
        quantity: qty,
        unitPrice,
        totalLinePrice: Math.round(unitPrice * qty),
        unit,
      },
    ];
  } else if (input.clickedLog) {
    // Fallback when reconstructing from an isolated RETURN/RESTOCK log whose original SALE isn't loaded
    const cl = input.clickedLog;
    const variant = input.variants.find(v => v.id === cl.variant_id || v.sku === cl.sku);
    const product = input.products.find(
      p => p.id === (cl.product_id || variant?.product_id) || p.name === cl.product_name
    );
    const unit = resolveStockUnit({ unit: cl.unit, parentCategory: product?.parent_category });
    const isGauge = unit === 'GAUGE';
    const productName = cl.product_name || product?.name || cl.sku;
    const qty = Math.max(
      isGauge ? 0.01 : 1,
      roundStockQuantity(cl.return_quantity || Math.abs(cl.change_amount || 0) || 1, isGauge)
    );
    const unitPrice = Math.max(0, Math.round(cl.retail_price ?? variant?.price ?? product?.base_price ?? 0));
    lineItems = [
      {
        productName,
        sku: cl.sku || variant?.sku || targetBill,
        spec: formatVariantSpec(cl.size || variant?.size || '', cl.color || variant?.color || '', '/') || undefined,
        quantity: qty,
        unitPrice,
        totalLinePrice: Math.round(unitPrice * qty),
        unit,
      },
    ];
  }

  if (lineItems.length === 0) return null;

  const totalPieces = Math.round(lineItems.reduce((s, it) => s + it.quantity, 0) * 100) / 100;
  const subTotal = lineItems.reduce((s, it) => s + it.totalLinePrice, 0);

  // Compute exact checkout-time discount, exchange credit, due, and paid amounts
  const sumLogDiscounts = matchingSaleLogs.reduce(
    (s, l) => s + Math.max(0, Math.round(l.discount_amount || 0)),
    0
  );
  const sumLogExchangeCredits = matchingSaleLogs.reduce(
    (s, l) => s + (l.is_exchange ? Math.max(0, Math.round(l.exchange_credit_bdt || 0)) : 0),
    0
  );
  const ledgerDiscount =
    linkedGeneralSale?.discount_amount_bdt ??
    linkedSpecialTx?.tx.discount_amount_bdt ??
    linkedDue?.discount_amount_bdt ??
    (primaryLog ? parseDiscountFromNotes(primaryLog.notes) : 0);

  const rawDiscount = sumLogDiscounts > 0 ? sumLogDiscounts : Math.max(0, Math.round(ledgerDiscount || 0));
  const totalDeduction = Math.min(subTotal, rawDiscount + sumLogExchangeCredits);
  const grandTotal = Math.max(0, subTotal - totalDeduction);

  // Prefer immutable checkout-time paid_amount_bdt / due_amount_bdt on InventoryLog entries
  // so subsequent due collections or returns NEVER mutate the reconstructed original receipt.
  const hasImmutableLogAmounts =
    matchingSaleLogs.length > 0 &&
    matchingSaleLogs.some(
      l => typeof l.due_amount_bdt === 'number' || typeof l.paid_amount_bdt === 'number'
    );

  let amountDue = 0;
  let receiveAmount = grandTotal;

  if (hasImmutableLogAmounts) {
    const saleDueSum = matchingSaleLogs.reduce(
      (s, l) => s + Math.max(0, Math.round(l.due_amount_bdt || 0)),
      0
    );
    const hasAllPaidFields = matchingSaleLogs.every(l => typeof l.paid_amount_bdt === 'number');
    const salePaidSum = matchingSaleLogs.reduce(
      (s, l) => s + (typeof l.paid_amount_bdt === 'number' ? Math.max(0, Math.round(l.paid_amount_bdt)) : 0),
      0
    );
    amountDue = Math.min(grandTotal, saleDueSum);
    receiveAmount = hasAllPaidFields ? salePaidSum : Math.max(0, grandTotal - amountDue);
  } else if (linkedDue) {
    const returnWaivedDueAmount = (linkedDue.payments || []).reduce(
      (sum, p) => (isReturnCreditPaymentEntry(p) ? sum + Math.max(0, p.amount || 0) : sum),
      0
    );
    const initialDue = Math.max(
      0,
      Math.round((linkedDue.initial_due_bdt ?? linkedDue.due_amount_bdt ?? 0) + returnWaivedDueAmount)
    );
    amountDue = Math.min(grandTotal, initialDue);
    receiveAmount = Math.max(0, grandTotal - amountDue);
  } else if (primaryLog) {
    amountDue = Math.min(grandTotal, parseDueFromNotes(primaryLog.notes));
    receiveAmount = Math.max(0, grandTotal - amountDue);
  } else if (linkedGeneralSale) {
    amountDue = Math.min(grandTotal, Math.max(0, Math.round(linkedGeneralSale.due_amount_bdt || 0)));
    receiveAmount = Math.max(0, Math.round(linkedGeneralSale.paid_amount_bdt ?? grandTotal - amountDue));
  }

  const netPayableDueFree = Math.max(0, grandTotal - amountDue);
  const change = Math.max(0, receiveAmount - netPayableDueFree);

  const paymentMethod: PaymentMethod =
    primaryLog?.payment_method ||
    linkedGeneralSale?.payment_method ||
    linkedSpecialTx?.tx.payment_method ||
    linkedDue?.payment_method ||
    parsePaymentMethodFromNotes(primaryLog?.notes || input.clickedLog?.notes);

  const cashAmount = paymentMethod === 'CASH' ? receiveAmount : 0;
  const cardAmount = paymentMethod !== 'CASH' ? receiveAmount : 0;

  const refTimestampIso =
    primaryLog?.created_at ||
    linkedGeneralSale?.created_at ||
    linkedDue?.created_at ||
    linkedSpecialTx?.tx.created_at ||
    input.clickedLog?.created_at ||
    new Date().toISOString();

  const refDate = new Date(refTimestampIso);
  const timestampMs = Number.isNaN(refDate.getTime()) ? Date.now() : refDate.getTime();
  const formattedDate = formatReceiptTimestamp(new Date(timestampMs), lang);

  const dailyInvoiceSerial = computeHistoricalDailyInvoiceSerial(
    targetBill,
    refTimestampIso,
    allLogs
  );

  const operatorText = primaryLog
    ? parseOperatorFromLog(primaryLog, lang)
    : lang === 'bn'
      ? 'অ্যাডমিন'
      : 'Owner';

  const firstItem = lineItems[0];
  const primaryUid = firstItem.pieceUids?.[0];
  const spSummary =
    lineItems.length > 1
      ? `${operatorText} (${lang === 'bn' ? `${toBanglaDigits(lineItems.length)} আইটেম` : `${lineItems.length} items`})`
      : primaryLog?.is_exchange && primaryLog.exchange_ref_receipt
        ? `${firstItem.productName || firstItem.sku} (Exch ← #${normalizeReceiptCode(primaryLog.exchange_ref_receipt)} · ${operatorText})`
        : `${firstItem.productName || firstItem.sku} (${operatorText})`;

  const summarySku =
    lineItems.length === 1
      ? `${firstItem.sku}${primaryUid ? ` · ${primaryUid}` : ''}${firstItem.spec ? ` (${firstItem.spec})` : ''}`
      : `${firstItem.sku} (+${lineItems.length - 1})`;

  const formattedSummaryName =
    lineItems.length > 1
      ? spSummary
      : `${firstItem.productName ? firstItem.productName : formatMultiItemSummaryLabel([], lang)} (${operatorText})`;

  return {
    uniqueBillRecordNo: targetBill,
    productNameOrSP: (lineItems.length > 1 || (primaryLog?.is_exchange && primaryLog.exchange_ref_receipt)
      ? spSummary
      : formattedSummaryName
    ).slice(0, 200),
    sku: summarySku,
    quantity: totalPieces,
    unitPrice: firstItem.unitPrice,
    items: lineItems,
    subTotal,
    discount: totalDeduction,
    amountDue,
    receiveAmount,
    cashAmount,
    cardAmount,
    change,
    modeOfPayment: formatPaymentMode(paymentMethod, lang),
    grandTotal,
    dailyInvoiceSerial,
    formattedDate,
    totalLinePrice: subTotal,
    timestampMs,
    language: lang,
  };
}

/**
 * Resolves the exact receipt to display for a Stock History row:
 * 1. Exact saved checkout snapshot from `retainedReceipts`
 * 2. Deterministic ledger & log reconstruction fallback (for legacy/seed bills)
 */
export function resolveRetainedReceiptForBill(
  params: ReconstructReceiptInput & {
    retainedReceipts: Record<string, PopulatedThermalReceiptState>;
  }
): PopulatedThermalReceiptState | null {
  const targetBill = normalizeReceiptCode(params.receiptNumber);
  if (!targetBill) return null;

  const saved = params.retainedReceipts[targetBill];
  if (saved) {
    const clean = normalizeRetainedReceiptRecord(saved);
    if (clean) return clean;
  }

  return reconstructReceiptFromLogs(params);
}
