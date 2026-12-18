/**
 * Pure Analytics & Business Intelligence Engine for Arshod Clothing Boutique
 * Computes rolling 30-day sales velocity, revenue trends, top/slow-moving styles,
 * stockout risk forecasts, and structured CSV/JSON export files.
 */

import { 
  InventoryLog, 
  Variant, 
  Product, 
  Category, 
  TimeframeFilter,
  CustomDateRange,
  Analytics30DaySummary, 
  DailyMetricPoint, 
  ProductVelocityItem, 
  CategoryBIStats,
  DueRecord,
  DrawerTransaction,
  SpecialCustomer,
  StockUnit,
} from '../types/inventory';
import { resolveWholesalePrice } from './matrix';
import {
  getReturnLogQuantity,
  isExchangeInventoryLog,
  isReturnCreditPaymentEntry,
  isReturnInventoryLog,
  normalizeReceiptCode,
} from './ledger';
import { extractReceiptNumber } from './securityGuards';
import { getUnitForParentCategory, isGaugeParentCategory, roundStockQuantity } from './units';

export interface TimeframeBounds {
  start: Date;
  end: Date;
  numDays: number;
}

/**
 * Safely parses a local YYYY-MM-DD date string without UTC timezone drift.
 */
export const parseLocalDateKey = (dateStr?: string): Date | null => {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const parsed = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (
    isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== y ||
    parsed.getMonth() !== m - 1 ||
    parsed.getDate() !== d
  ) {
    return null;
  }
  return parsed;
};

/**
 * Computes exact local calendar bounds for a given TimeframeFilter.
 * - 'today': local today 00:00:00.000 -> 23:59:59.999 (1 day)
 * - 'yesterday': local yesterday 00:00:00.000 -> 23:59:59.999 (1 day)
 * - 'this_week': current local calendar week (Sunday 00:00:00.000 -> today 23:59:59.999)
 * - 'this_month': current local calendar month (1st 00:00:00.000 -> today 23:59:59.999)
 * - 'this_year': current local calendar year (Jan 1 00:00:00.000 -> today 23:59:59.999)
 * - '7d': last 7 calendar days including today (7 days)
 * - '14d': last 14 calendar days including today (14 days)
 * - 'last_month': full previous calendar month (1st 00:00:00.000 -> last day 23:59:59.999)
 * - 'custom': inclusive local startDate 00:00:00.000 -> endDate 23:59:59.999
 * - '30d': last 30 calendar days including today (30 days)
 */
export const getTimeframeBounds = (
  timeframe: TimeframeFilter,
  now: Date = new Date(),
  customRange?: CustomDateRange
): TimeframeBounds => {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  switch (timeframe) {
    case 'today': {
      const start = new Date(year, month, day, 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      return { start, end, numDays: 1 };
    }
    case 'yesterday': {
      const start = new Date(year, month, day - 1, 0, 0, 0, 0);
      const end = new Date(year, month, day - 1, 23, 59, 59, 999);
      return { start, end, numDays: 1 };
    }
    case 'this_week': {
      const start = new Date(year, month, day - now.getDay(), 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      const startDayMs = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
      const endDayMs = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
      const numDays = Math.max(1, Math.round((endDayMs - startDayMs) / 86400000) + 1);
      return { start, end, numDays };
    }
    case 'this_month': {
      const start = new Date(year, month, 1, 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      return { start, end, numDays: Math.max(1, day) };
    }
    case 'this_year': {
      const start = new Date(year, 0, 1, 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      const startDayMs = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
      const endDayMs = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
      const numDays = Math.max(1, Math.round((endDayMs - startDayMs) / 86400000) + 1);
      return { start, end, numDays };
    }
    case '7d': {
      const start = new Date(year, month, day - 6, 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      return { start, end, numDays: 7 };
    }
    case '14d': {
      const start = new Date(year, month, day - 13, 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      return { start, end, numDays: 14 };
    }
    case 'last_month': {
      const start = new Date(year, month - 1, 1, 0, 0, 0, 0);
      const end = new Date(year, month, 0, 23, 59, 59, 999);
      return { start, end, numDays: end.getDate() };
    }
    case 'custom': {
      const parsedStart = parseLocalDateKey(customRange?.startDate);
      const parsedEnd = parseLocalDateKey(customRange?.endDate);
      const fallbackStart = new Date(year, month, 1, 0, 0, 0, 0);
      const fallbackEnd = new Date(year, month, day, 0, 0, 0, 0);

      let s = parsedStart || parsedEnd || fallbackStart;
      let e = parsedEnd || parsedStart || fallbackEnd;
      if (s.getTime() > e.getTime()) {
        const tmp = s;
        s = e;
        e = tmp;
      }

      const start = new Date(s.getFullYear(), s.getMonth(), s.getDate(), 0, 0, 0, 0);
      const end = new Date(e.getFullYear(), e.getMonth(), e.getDate(), 23, 59, 59, 999);
      const startDayMs = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
      const endDayMs = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
      const numDays = Math.max(1, Math.round((endDayMs - startDayMs) / 86400000) + 1);
      return { start, end, numDays };
    }
    case '30d':
    default: {
      const start = new Date(year, month, day - 29, 0, 0, 0, 0);
      const end = new Date(year, month, day, 23, 59, 59, 999);
      return { start, end, numDays: 30 };
    }
  }
};

/**
 * Checks whether an ISO timestamp falls within the active TimeframeFilter bounds.
 */
export const isTimestampInTimeframe = (
  isoTimestamp: string | undefined,
  timeframe: TimeframeFilter,
  now: Date = new Date(),
  customRange?: CustomDateRange
): boolean => {
  if (!isoTimestamp) return false;
  const ts = new Date(isoTimestamp).getTime();
  if (isNaN(ts)) return false;
  const { start, end } = getTimeframeBounds(timeframe, now, customRange);
  return ts >= start.getTime() && ts <= end.getTime();
};

/**
 * Normalizes date to YYYY-MM-DD
 */
export const formatDateKey = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Format localized short date label, e.g. "24 Oct"
 */
export const formatShortDateLabel = (date: Date): string => {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

function resolveSaleImmediatePaidBDT(
  log: InventoryLog,
  netRevenue: number,
  dueByReceipt: Map<string, DueRecord>
): number {
  if (typeof log.paid_amount_bdt === 'number' && !isNaN(log.paid_amount_bdt)) {
    return Math.min(netRevenue, Math.max(0, Math.round(log.paid_amount_bdt)));
  }
  if (typeof log.due_amount_bdt === 'number' && !isNaN(log.due_amount_bdt)) {
    return Math.max(0, Math.round(netRevenue - Math.max(0, log.due_amount_bdt)));
  }
  const receipt = normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
  if (receipt) {
    const linkedDue = dueByReceipt.get(receipt);
    if (linkedDue) {
      const initialDue = Math.max(0, Math.round(linkedDue.initial_due_bdt ?? linkedDue.due_amount_bdt ?? 0));
      return Math.max(0, Math.round(netRevenue - initialDue));
    }
  }
  const notes = log.notes || '';
  const dueNoteMatch = notes.match(/(?:\bDue|বাকি):\s*৳?([\d,]+)/i);
  if (dueNoteMatch) {
    const parsedDue = Number(dueNoteMatch[1].replace(/,/g, '')) || 0;
    return Math.max(0, Math.round(netRevenue - parsedDue));
  }
  return netRevenue;
}

/**
 * Core Business Intelligence Calculation Function
 */
export const calculateAnalytics = (
  logs: InventoryLog[],
  variants: Variant[],
  products: Product[],
  categories: Category[],
  timeframe: TimeframeFilter = '7d',
  dues: DueRecord[] = [],
  referenceDate: Date = new Date(),
  customRange?: CustomDateRange,
  drawerTransactions?: DrawerTransaction[],
  specialCustomers: SpecialCustomer[] = []
): Analytics30DaySummary => {
  const bounds = getTimeframeBounds(timeframe, referenceDate, customRange);
  const numDays = Math.max(1, bounds.numDays);
  const useMonthlyBuckets = numDays > 92;

  const formatMonthKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

  // 1. Build lookup dictionaries for O(1) variant, product, category, and due lookups
  const variantMap = new Map<string, Variant>();
  variants.forEach(v => variantMap.set(v.id, v));

  const productMap = new Map<string, Product>();
  products.forEach(p => productMap.set(p.id, p));

  const categoryMap = new Map<string, Category>();
  categories.forEach(c => categoryMap.set(c.id, c));

  const dueByReceipt = new Map<string, DueRecord>();
  (dues || []).forEach(d => {
    const rec = normalizeReceiptCode(d.receipt_number);
    if (rec) dueByReceipt.set(rec, d);
  });

  // 1b. Cross-ledger due & wholesale reconciliation lookups
  const returnReceipts = new Set<string>();
  const returnReceiptsInWindow = new Set<string>();
  const catalogSaleReceipts = new Set<string>();
  const saleWholesaleByReceiptVariant = new Map<string, number>();
  const saleWholesaleByReceipt = new Map<string, number>();
  logs.forEach(l => {
    if (l.type === 'SALE') {
      const rec = normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes));
      if (rec) {
        catalogSaleReceipts.add(rec);
        const v = variantMap.get(l.variant_id);
        const p = v ? productMap.get(v.product_id) : undefined;
        const unitPrice = l.retail_price || v?.price || 0;
        const unitWh = l.wholesale_price || (v ? resolveWholesalePrice(v, p) : Math.round(unitPrice * 0.65));
        if (unitWh > 0) {
          if (!saleWholesaleByReceiptVariant.has(`${rec}::${l.variant_id}`)) {
            saleWholesaleByReceiptVariant.set(`${rec}::${l.variant_id}`, unitWh);
          }
          if (!saleWholesaleByReceipt.has(rec)) {
            saleWholesaleByReceipt.set(rec, unitWh);
          }
        }
      }
      return;
    }
    if (!isReturnInventoryLog(l)) return;
    const rec = normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes));
    if (!rec) return;
    returnReceipts.add(rec);
    if (isTimestampInTimeframe(l.created_at, timeframe, referenceDate, customRange)) {
      returnReceiptsInWindow.add(rec);
    }
  });

  // Track cash due collections & return waivers recorded on active DueRecords within the window
  // authoritatively from Due Tracker / Customer Ledger (independent of Cash Drawer).
  const dueCollectedInWindowByReceipt = new Map<string, number>();
  const returnWaivedInWindowRemainingByReceipt = new Map<string, number>();

  dueByReceipt.forEach((linkedDue, rec) => {
    let dueCollectedInWindow = 0;
    let dueWaivedInWindow = 0;
    if (Array.isArray(linkedDue.payments) && linkedDue.payments.length > 0) {
      linkedDue.payments.forEach(p => {
        if (!isTimestampInTimeframe(p.paid_at, timeframe, referenceDate, customRange)) return;
        const pAmt = Math.max(0, Math.round(p.amount || 0));
        if (isReturnCreditPaymentEntry(p)) {
          dueWaivedInWindow += pAmt;
        } else {
          dueCollectedInWindow += pAmt;
        }
      });
    } else if (
      !returnReceipts.has(rec) &&
      isTimestampInTimeframe(linkedDue.updated_at || linkedDue.created_at, timeframe, referenceDate, customRange)
    ) {
      dueCollectedInWindow = Math.max(
        0,
        Math.round((linkedDue.initial_due_bdt || 0) - (linkedDue.due_amount_bdt || 0))
      );
    }

    if (dueWaivedInWindow > 0) {
      returnWaivedInWindowRemainingByReceipt.set(rec, dueWaivedInWindow);
    }
    if (dueCollectedInWindow > 0) {
      dueCollectedInWindowByReceipt.set(rec, dueCollectedInWindow);
    }
  });

  // 2. Filter logs within the selected timeframe
  const windowLogs = logs.filter(log => isTimestampInTimeframe(log.created_at, timeframe, referenceDate, customRange));

  // 3. Initialize consecutive day (or month for >92-day custom windows) slots
  const dailyPointsMap = new Map<string, DailyMetricPoint>();
  if (useMonthlyBuckets) {
    let cursor = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), 1);
    const endMonth = new Date(bounds.end.getFullYear(), bounds.end.getMonth(), 1);
    let safety = 0;
    while (cursor.getTime() <= endMonth.getTime() && safety < 120) {
      const key = formatMonthKey(cursor);
      dailyPointsMap.set(key, {
        date: key,
        label: cursor.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }),
        salesRevenue: 0,
        salesUnits: 0,
        restockUnits: 0,
        returnedUnits: 0,
        adjustmentUnits: 0,
        netUnitsDelta: 0,
        discountAmount: 0,
      });
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      safety++;
    }
  } else {
    for (let i = 0; i < numDays; i++) {
      const d = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), bounds.start.getDate() + i);
      const key = formatDateKey(d);
      dailyPointsMap.set(key, {
        date: key,
        label: formatShortDateLabel(d),
        salesRevenue: 0,
        salesUnits: 0,
        restockUnits: 0,
        returnedUnits: 0,
        adjustmentUnits: 0,
        netUnitsDelta: 0,
        discountAmount: 0,
      });
    }
  }

  // 4. Per-variant sales, returns, and supplier restock accumulation
  const variantSalesMap = new Map<string, { unitsSold: number; revenueBDT: number }>();
  let grossSalesRevenueBDT = 0;
  let posImmediatePaidBDT = 0;
  let samePeriodDueCollectedBDT = 0;
  let samePeriodReturnDueWaivedBDT = 0;
  let periodUnpaidDueBDT = 0;
  let totalReturnedValueBDT = 0;
  let totalReturnRefundedBDT = 0;
  let grossSoldWholesaleBDT = 0;
  let returnedResellableWholesaleBDT = 0;
  let totalDiscountGivenBDT = 0;
  let grossUnitsSold = 0;
  let grossPieceUnitsSold = 0;
  let grossGaugeUnitsSold = 0;
  let totalUnitsReturned = 0;
  let totalPieceUnitsReturned = 0;
  let totalGaugeUnitsReturned = 0;
  let totalUnitsRestocked = 0;
  let totalPieceUnitsRestocked = 0;
  let totalGaugeUnitsRestocked = 0;
  let restockWholesaleSpendBDT = 0;
  let salesOrderCount = 0;

  windowLogs.forEach(log => {
    const logDate = new Date(log.created_at);
    const dateKey = useMonthlyBuckets ? formatMonthKey(logDate) : formatDateKey(logDate);
    const dayPoint = dailyPointsMap.get(dateKey);

    const variant = variantMap.get(log.variant_id);
    const prod = variant
      ? productMap.get(variant.product_id)
      : log.product_id
        ? productMap.get(log.product_id)
        : undefined;
    const isGauge = isGaugeParentCategory(prod?.parent_category) || log.unit === 'GAUGE';
    const price = log.retail_price || variant?.price || 0;
    const wholesaleUnit = log.wholesale_price || (variant ? resolveWholesalePrice(variant, prod) : Math.round(price * 0.65));
    const discount = typeof log.discount_amount === 'number' && log.discount_amount > 0 ? log.discount_amount : 0;

    if (log.type === 'SALE') {
      const units = roundStockQuantity(Math.abs(log.change_amount), isGauge);
      const grossRevenue = Math.round(units * price);
      const netRevenue = Math.max(0, grossRevenue - discount);
      const appliedExchangeCredit =
        typeof log.exchange_credit_bdt === 'number' && log.exchange_credit_bdt > 0
          ? Math.min(netRevenue, Math.round(log.exchange_credit_bdt))
          : 0;
      const effectiveBillableRevenue = Math.max(0, netRevenue - appliedExchangeCredit);
      const rawImmediatePaid = resolveSaleImmediatePaidBDT(log, effectiveBillableRevenue, dueByReceipt);
      let immediatePaid = rawImmediatePaid;

      const rawSaleDue = Math.max(0, effectiveBillableRevenue - rawImmediatePaid);
      const receipt = normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
      if (rawSaleDue > 0 && receipt && !dueByReceipt.has(receipt) && !returnReceipts.has(receipt)) {
        // Historical deleted unpaid due (no DueRecord & no Product Return): settle against sale so cash reconciles cleanly
        immediatePaid = effectiveBillableRevenue;
      }

      const effectiveSaleDue = Math.max(0, effectiveBillableRevenue - immediatePaid);
      if (effectiveSaleDue > 0) {
        let collectedOffset = 0;
        if (receipt) {
          const availDueCol = dueCollectedInWindowByReceipt.get(receipt) || 0;
          const byDue = Math.min(effectiveSaleDue, availDueCol);
          if (byDue > 0) {
            dueCollectedInWindowByReceipt.set(receipt, availDueCol - byDue);
            collectedOffset += byDue;
          }
        }
        samePeriodDueCollectedBDT += collectedOffset;

        const afterCollection = Math.max(0, effectiveSaleDue - collectedOffset);
        let waivedOffset = 0;
        if (afterCollection > 0 && receipt) {
          if (dueByReceipt.has(receipt)) {
            const waivedAvail = returnWaivedInWindowRemainingByReceipt.get(receipt) || 0;
            waivedOffset = Math.min(afterCollection, waivedAvail);
            if (waivedOffset > 0) {
              returnWaivedInWindowRemainingByReceipt.set(receipt, waivedAvail - waivedOffset);
            }
          } else if (returnReceiptsInWindow.has(receipt)) {
            waivedOffset = afterCollection;
          }
        }
        samePeriodReturnDueWaivedBDT += waivedOffset;
        periodUnpaidDueBDT += Math.max(0, afterCollection - waivedOffset);
      }

      grossUnitsSold = roundStockQuantity(grossUnitsSold + units, true);
      if (isGauge) {
        grossGaugeUnitsSold = roundStockQuantity(grossGaugeUnitsSold + units, true);
      } else {
        grossPieceUnitsSold += units;
      }
      grossSalesRevenueBDT += effectiveBillableRevenue;
      posImmediatePaidBDT += immediatePaid;
      grossSoldWholesaleBDT += Math.round(units * wholesaleUnit);
      totalDiscountGivenBDT += discount;
      salesOrderCount += 1;

      if (dayPoint) {
        dayPoint.salesUnits = roundStockQuantity(dayPoint.salesUnits + units, true);
        dayPoint.salesRevenue += effectiveBillableRevenue;
        dayPoint.netUnitsDelta = roundStockQuantity(dayPoint.netUnitsDelta - units, true);
        dayPoint.discountAmount = (dayPoint.discountAmount || 0) + discount;
      }

      const existing = variantSalesMap.get(log.variant_id) || { unitsSold: 0, revenueBDT: 0 };
      variantSalesMap.set(log.variant_id, {
        unitsSold: roundStockQuantity(existing.unitsSold + units, isGauge),
        revenueBDT: existing.revenueBDT + netRevenue,
      });
    } else if (isReturnInventoryLog(log)) {
      // Customer Product Return (or Exchange Restock-In): NEVER count as supplier restock or restock wholesale spend!
      const returnUnits = roundStockQuantity(getReturnLogQuantity(log), isGauge);
      const fullReturnedItemValue = Math.round(returnUnits * price);
      const isExchangeReturn = isExchangeInventoryLog(log);
      const exchangeCreditedPart =
        isExchangeReturn && typeof log.exchange_credit_bdt === 'number' && log.exchange_credit_bdt > 0
          ? Math.min(fullReturnedItemValue, Math.round(log.exchange_credit_bdt))
          : 0;
      const returnedVal = isExchangeReturn
        ? Math.max(0, fullReturnedItemValue - exchangeCreditedPart)
        : typeof log.refund_amount_bdt === 'number' && log.refund_amount_bdt > 0
          ? log.refund_amount_bdt
          : fullReturnedItemValue;

      let actualRefundBDT = 0;
      if (typeof log.refund_amount_bdt === 'number' && !isNaN(log.refund_amount_bdt)) {
        actualRefundBDT = Math.max(0, Math.round(log.refund_amount_bdt));
      } else if (!/no cash refund|নগদ ফেরত নেই/i.test(log.notes || '')) {
        const refundMatch = (log.notes || '').match(/(?:refunded|ক্যাশ ড্রয়ার থেকে ফেরত|নগদ ফেরত|রিফান্ড)\s*:?\s*-?৳?\s*([\d,]+)/i);
        if (refundMatch) {
          actualRefundBDT = Math.max(0, Number(refundMatch[1].replace(/,/g, '')) || 0);
        }
      }

      totalUnitsReturned = roundStockQuantity(totalUnitsReturned + returnUnits, true);
      if (isGauge) {
        totalGaugeUnitsReturned = roundStockQuantity(totalGaugeUnitsReturned + returnUnits, true);
      } else {
        totalPieceUnitsReturned += returnUnits;
      }
      totalReturnedValueBDT += Math.round(returnedVal);
      totalReturnRefundedBDT += actualRefundBDT;

      // Only resellable returns restore inventory COGS; defected returns remain a cost loss.
      // Always match the original SALE's wholesale cost (not a later-edited variant wholesale price)
      // and accumulate separately from gross sales so newest-first log order never clamps prematurely.
      if (!log.is_defected) {
        const retRec = normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
        const matchedSaleWholesale = retRec
          ? (saleWholesaleByReceiptVariant.get(`${retRec}::${log.variant_id}`) ??
              (!isExchangeReturn ? saleWholesaleByReceipt.get(retRec) : undefined))
          : undefined;
        const effectiveReturnWholesale = matchedSaleWholesale ?? wholesaleUnit;
        returnedResellableWholesaleBDT += Math.round(returnUnits * effectiveReturnWholesale);
      }

      if (dayPoint) {
        dayPoint.returnedUnits = roundStockQuantity((dayPoint.returnedUnits || 0) + returnUnits, true);
        dayPoint.salesUnits = roundStockQuantity(dayPoint.salesUnits - returnUnits, true);
        dayPoint.salesRevenue -= Math.round(returnedVal);
        if (!log.is_defected) {
          dayPoint.netUnitsDelta = roundStockQuantity(dayPoint.netUnitsDelta + returnUnits, true);
        }
      }

      const existing = variantSalesMap.get(log.variant_id) || { unitsSold: 0, revenueBDT: 0 };
      variantSalesMap.set(log.variant_id, {
        unitsSold: roundStockQuantity(existing.unitsSold - returnUnits, isGauge),
        revenueBDT: existing.revenueBDT - Math.round(isExchangeReturn ? fullReturnedItemValue : returnedVal),
      });
    } else if (log.type === 'RESTOCK') {
      const units = roundStockQuantity(Math.abs(log.change_amount), isGauge);
      totalUnitsRestocked = roundStockQuantity(totalUnitsRestocked + units, true);
      if (isGauge) {
        totalGaugeUnitsRestocked = roundStockQuantity(totalGaugeUnitsRestocked + units, true);
      } else {
        totalPieceUnitsRestocked += units;
      }
      restockWholesaleSpendBDT += Math.round(units * wholesaleUnit);

      if (dayPoint) {
        dayPoint.restockUnits = roundStockQuantity(dayPoint.restockUnits + units, true);
        dayPoint.netUnitsDelta = roundStockQuantity(dayPoint.netUnitsDelta + units, true);
      }
    } else if (log.type === 'ADJUSTMENT') {
      const adj = roundStockQuantity(log.change_amount, isGauge);
      if (dayPoint) {
        dayPoint.adjustmentUnits = roundStockQuantity(dayPoint.adjustmentUnits + adj, true);
        dayPoint.netUnitsDelta = roundStockQuantity(dayPoint.netUnitsDelta + adj, true);
      }
    }
  });

  // 4b. Non-catalog sales recorded directly in Due Tracker (createDueEntry without variant_id)
  // or VIP Customer Ledger (addSpecialCustomerTransaction without variant_id)
  const countedNonCatalogReceipts = new Set<string>();
  const nonCatalogUpfrontReceiptSet = new Set<string>();

  const reconcileNonCatalogSaleDue = (params: {
    receipt: string;
    totalBill: number;
    discount: number;
    initialPaid: number;
    createdAt: string;
    quantity: number;
    unit?: StockUnit;
  }) => {
    const { receipt, totalBill, discount, initialPaid, createdAt, quantity, unit } = params;
    if (totalBill <= 0 && initialPaid <= 0) return;

    const effectiveSaleDue = Math.max(0, totalBill - initialPaid);
    if (effectiveSaleDue > 0) {
      let collectedOffset = 0;
      if (receipt) {
        const availDueCol = dueCollectedInWindowByReceipt.get(receipt) || 0;
        const byDue = Math.min(effectiveSaleDue, availDueCol);
        if (byDue > 0) {
          dueCollectedInWindowByReceipt.set(receipt, availDueCol - byDue);
          collectedOffset += byDue;
        }
      }
      samePeriodDueCollectedBDT += collectedOffset;

      const afterCollection = Math.max(0, effectiveSaleDue - collectedOffset);
      let waivedOffset = 0;
      if (afterCollection > 0 && receipt) {
        if (dueByReceipt.has(receipt)) {
          const waivedAvail = returnWaivedInWindowRemainingByReceipt.get(receipt) || 0;
          waivedOffset = Math.min(afterCollection, waivedAvail);
          if (waivedOffset > 0) {
            returnWaivedInWindowRemainingByReceipt.set(receipt, waivedAvail - waivedOffset);
          }
        } else if (returnReceiptsInWindow.has(receipt)) {
          waivedOffset = afterCollection;
        }
      }
      samePeriodReturnDueWaivedBDT += waivedOffset;
      periodUnpaidDueBDT += Math.max(0, afterCollection - waivedOffset);
    }

    const isGauge = unit === 'GAUGE';
    const units = roundStockQuantity(Math.max(0, quantity), isGauge);
    if (units > 0) {
      grossUnitsSold = roundStockQuantity(grossUnitsSold + units, true);
      if (isGauge) {
        grossGaugeUnitsSold = roundStockQuantity(grossGaugeUnitsSold + units, true);
      } else {
        grossPieceUnitsSold += units;
      }
    }

    grossSalesRevenueBDT += totalBill;
    posImmediatePaidBDT += initialPaid;
    totalDiscountGivenBDT += discount;
    salesOrderCount += 1;
    if (receipt && initialPaid > 0) {
      nonCatalogUpfrontReceiptSet.add(receipt);
    }

    const saleDate = new Date(createdAt);
    const dateKey = useMonthlyBuckets ? formatMonthKey(saleDate) : formatDateKey(saleDate);
    const dayPoint = dailyPointsMap.get(dateKey);
    if (dayPoint) {
      dayPoint.salesUnits = roundStockQuantity(dayPoint.salesUnits + units, true);
      dayPoint.salesRevenue += totalBill;
      dayPoint.netUnitsDelta = roundStockQuantity(dayPoint.netUnitsDelta - units, true);
      dayPoint.discountAmount = (dayPoint.discountAmount || 0) + discount;
    }
  };

  (dues || []).forEach(d => {
    if (!d || (d.variant_id && d.variant_id.trim().length > 0)) return;
    if (!isTimestampInTimeframe(d.created_at, timeframe, referenceDate, customRange)) return;
    const rec = normalizeReceiptCode(d.receipt_number);
    if (rec && (catalogSaleReceipts.has(rec) || countedNonCatalogReceipts.has(rec))) return;

    const totalBill = Math.max(
      0,
      Math.round(Number(d.total_bill_bdt) || Number(d.initial_due_bdt) || Number(d.due_amount_bdt) || 0)
    );
    const initialDue = Math.max(
      0,
      Math.min(totalBill, Math.round(d.initial_due_bdt ?? d.due_amount_bdt ?? 0))
    );
    const initialPaid = Math.max(0, totalBill - initialDue);
    const discount = Math.max(0, Math.round(Number(d.discount_amount_bdt) || 0));

    if (rec) countedNonCatalogReceipts.add(rec);
    reconcileNonCatalogSaleDue({
      receipt: rec,
      totalBill,
      discount,
      initialPaid,
      createdAt: d.created_at,
      quantity: Number(d.quantity) || 0,
      unit: d.unit,
    });
  });

  (specialCustomers || []).forEach(sc => {
    (sc?.transactions || []).forEach(tx => {
      if (!tx || (tx.id && tx.id.startsWith('due-sync-'))) return;
      if (tx.variant_id && tx.variant_id.trim().length > 0) return;
      if (!isTimestampInTimeframe(tx.created_at, timeframe, referenceDate, customRange)) return;

      const rec = normalizeReceiptCode(tx.receipt_number);
      if (
        rec &&
        (catalogSaleReceipts.has(rec) ||
          countedNonCatalogReceipts.has(rec) ||
          dueByReceipt.has(rec))
      ) {
        return;
      }

      const totalBill = Math.max(0, Math.round(Number(tx.total_bill_bdt) || 0));
      const paid = Math.min(totalBill, Math.max(0, Math.round(Number(tx.paid_amount_bdt) || 0)));
      const discount = Math.max(0, Math.round(Number(tx.discount_amount_bdt) || 0));

      if (rec) countedNonCatalogReceipts.add(rec);
      reconcileNonCatalogSaleDue({
        receipt: rec,
        totalBill,
        discount,
        initialPaid: paid,
        createdAt: tx.created_at,
        quantity: Number(tx.quantity) || 0,
        unit: tx.unit,
      });
    });
  });

  const totalRevenueBDT = Math.max(0, Math.round(grossSalesRevenueBDT));
  const netSalesAfterReturnsBDT = Math.max(0, Math.round(grossSalesRevenueBDT - totalReturnedValueBDT));
  const soldWholesaleValuationBDT = Math.max(0, Math.round(grossSoldWholesaleBDT - returnedResellableWholesaleBDT));
  const saleTimeDueIssuedBDT = Math.max(0, totalRevenueBDT - posImmediatePaidBDT);
  const totalUnitsSold = Math.max(0, roundStockQuantity(grossUnitsSold - totalUnitsReturned, true));
  const totalPieceUnitsSold = Math.max(0, grossPieceUnitsSold - totalPieceUnitsReturned);
  const totalGaugeUnitsSold = Math.max(0, roundStockQuantity(grossGaugeUnitsSold - totalGaugeUnitsReturned, true));

  // Clamp per-day and per-variant net sales AFTER processing all logs (order-independent for newest-first arrays)
  dailyPointsMap.forEach(pt => {
    pt.salesUnits = Math.max(0, roundStockQuantity(pt.salesUnits, true));
    pt.salesRevenue = Math.max(0, Math.round(pt.salesRevenue));
  });
  variantSalesMap.forEach((val, key) => {
    const v = variantMap.get(key);
    const p = v ? productMap.get(v.product_id) : undefined;
    const isGauge = isGaugeParentCategory(p?.parent_category);
    variantSalesMap.set(key, {
      unitsSold: Math.max(0, roundStockQuantity(val.unitsSold, isGauge)),
      revenueBDT: Math.max(0, Math.round(val.revenueBDT)),
    });
  });

  if (drawerTransactions !== undefined) {
    const drawerCustomerRefundsBDT = drawerTransactions.reduce((sum, tx) => {
      if (tx.type !== 'EXPENSE' || tx.category !== 'Customer Refund') return sum;
      if (!isTimestampInTimeframe(tx.created_at, timeframe, referenceDate, customRange)) return sum;
      return sum + Math.max(0, Math.round(tx.amount_bdt || 0));
    }, 0);
    if (drawerCustomerRefundsBDT > 0 && totalReturnRefundedBDT === 0) {
      totalReturnRefundedBDT = drawerCustomerRefundsBDT;
    }
  }

  const dailyTrends = Array.from(dailyPointsMap.values());
  const netVolumeDelta = roundStockQuantity(totalUnitsRestocked - totalUnitsSold, true);
  const averageDailySalesBDT = Math.round(totalRevenueBDT / numDays);
  const averageOrderSize = salesOrderCount > 0 ? Number((totalUnitsSold / salesOrderCount).toFixed(1)) : 0;

  // 5. Compute Product Velocity & Ranking (Fast vs Slow Movers)
  const velocityItems: ProductVelocityItem[] = variants.map(variant => {
    const sales = variantSalesMap.get(variant.id) || { unitsSold: 0, revenueBDT: 0 };
    const prod = variant.product_id ? productMap.get(variant.product_id) : undefined;
    const prodName = prod ? prod.name : (variant.sku || 'Unknown Product');
    const unit: StockUnit = getUnitForParentCategory(prod?.parent_category);
    const wholesalePrice = resolveWholesalePrice(variant, prod);

    const turnoverRatio = variant.stock_quantity > 0 
      ? Number((sales.unitsSold / variant.stock_quantity).toFixed(2))
      : sales.unitsSold > 0 ? 99 : 0;

    // Daily consumption rate & projected stockout days
    let daysOfStockRemaining: number | null = null;
    if (sales.unitsSold > 0) {
      const dailyRunRate = sales.unitsSold / numDays;
      daysOfStockRemaining = Math.max(0, Math.round(variant.stock_quantity / dailyRunRate));
    }

    let velocityTier: 'fast_mover' | 'steady' | 'slow_mover' | 'stagnant' = 'stagnant';
    if (sales.unitsSold >= 5 || turnoverRatio >= 0.5) {
      velocityTier = 'fast_mover';
    } else if (sales.unitsSold > 0) {
      velocityTier = 'steady';
    } else if (variant.stock_quantity > 0) {
      velocityTier = 'slow_mover';
    }

    return {
      variantId: variant.id,
      productId: variant.product_id,
      parentCategory: prod?.parent_category,
      unit,
      sku: variant.sku,
      productName: prodName,
      size: variant.size,
      color: variant.color,
      price: variant.price,
      wholesalePrice,
      unitsSold: sales.unitsSold,
      revenueBDT: sales.revenueBDT,
      currentStock: variant.stock_quantity,
      minStockAlert: variant.min_stock_alert,
      turnoverRatio,
      daysOfStockRemaining,
      velocityTier,
    };
  });

  // Fast movers ranked by units sold and revenue
  const topFastMovers = velocityItems
    .filter(item => item.unitsSold > 0)
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenueBDT - a.revenueBDT)
    .slice(0, 8);

  // Slow movers: items with stock held but zero or minimal sales in the period
  const slowMovers = velocityItems
    .filter(item => item.currentStock > 0 && item.unitsSold === 0)
    .sort((a, b) => (b.currentStock * b.price) - (a.currentStock * a.price))
    .slice(0, 8);

  // Critical stockouts: active items with stock <= min alert, prioritized by days remaining
  const criticalStockouts = velocityItems
    .filter(item => item.currentStock <= item.minStockAlert)
    .sort((a, b) => {
      if (a.currentStock === 0 && b.currentStock > 0) return -1;
      if (b.currentStock === 0 && a.currentStock > 0) return 1;
      if (a.daysOfStockRemaining !== null && b.daysOfStockRemaining !== null) {
        return a.daysOfStockRemaining - b.daysOfStockRemaining;
      }
      return a.currentStock - b.currentStock;
    })
    .slice(0, 8)
    .map(item => ({
      variantId: item.variantId,
      parentCategory: item.parentCategory,
      unit: item.unit,
      sku: item.sku,
      productName: item.productName,
      currentStock: item.currentStock,
      minStockAlert: item.minStockAlert,
      daysOfStockRemaining: item.daysOfStockRemaining,
    }));

  // Valuation of inventory currently at or below minimum threshold
  const atRiskValuationBDT = velocityItems
    .filter(item => item.currentStock <= item.minStockAlert)
    .reduce((sum, item) => sum + Math.round(item.currentStock * item.price), 0);

  // 6. Total Retail vs Wholesale Inventory Valuation & Category Breakdown
  let totalPieceStockUnits = 0;
  let totalGaugeStockUnits = 0;
  variants.forEach(v => {
    const prod = productMap.get(v.product_id);
    const isGauge = isGaugeParentCategory(prod?.parent_category);
    const qty = Math.max(0, roundStockQuantity(v.stock_quantity || 0, isGauge));
    if (isGauge) {
      totalGaugeStockUnits = roundStockQuantity(totalGaugeStockUnits + qty, true);
    } else {
      totalPieceStockUnits += qty;
    }
  });
  const totalPhysicalStockUnits = roundStockQuantity(totalPieceStockUnits + totalGaugeStockUnits, true);
  const totalRetailValuationBDT = variants.reduce((sum, v) => sum + Math.round(Math.max(0, v.stock_quantity) * v.price), 0);
  const totalWholesaleValuationBDT = variants.reduce((sum, v) => {
    const prod = productMap.get(v.product_id);
    return sum + Math.round(Math.max(0, v.stock_quantity) * resolveWholesalePrice(v, prod));
  }, 0);

  const projectedGrossMarginBDT = Math.max(0, totalRetailValuationBDT - totalWholesaleValuationBDT);
  const averageMarkupPct = totalWholesaleValuationBDT > 0
    ? Number((((totalRetailValuationBDT - totalWholesaleValuationBDT) / totalWholesaleValuationBDT) * 100).toFixed(1))
    : 0;
  const averageRetailPriceBDT = totalPhysicalStockUnits > 0
    ? Math.round(totalRetailValuationBDT / totalPhysicalStockUnits)
    : 0;
  const averageWholesalePriceBDT = totalPhysicalStockUnits > 0
    ? Math.round(totalWholesaleValuationBDT / totalPhysicalStockUnits)
    : 0;
  
  const rawCategoryStats = categories.map(cat => {
    const isCatGauge = isGaugeParentCategory(cat.parent_category);
    const catUnit: StockUnit = isCatGauge ? 'GAUGE' : 'PIECE';
    // Products belonging to category
    const catProds = products.filter(p => p.category_id === cat.id);
    const catProdIds = new Set(catProds.map(p => p.id));
    const catVariants = variants.filter(v => catProdIds.has(v.product_id));

    const currentUnits = roundStockQuantity(
      catVariants.reduce((sum, v) => sum + Math.max(0, Number(v.stock_quantity) || 0), 0),
      isCatGauge
    );
    const currentValuationBDT = catVariants.reduce(
      (sum, v) => sum + Math.round(Math.max(0, Number(v.stock_quantity) || 0) * Math.max(0, Number(v.price) || 0)),
      0
    );
    const currentWholesaleValuationBDT = catVariants.reduce((sum, v) => {
      const prod = productMap.get(v.product_id);
      const unitWholesale = Math.max(0, resolveWholesalePrice(v, prod) || 0);
      return sum + Math.round(Math.max(0, Number(v.stock_quantity) || 0) * unitWholesale);
    }, 0);

    // Net sales in window for this category (deducting returns)
    const catVariantIds = new Set(catVariants.map(v => v.id));
    let catUnitsSold = 0;
    let catSalesRevenue = 0;

    windowLogs.forEach(l => {
      const belongsToCat = catVariantIds.has(l.variant_id) || (l.product_id && catProdIds.has(l.product_id));
      if (!belongsToCat) return;
      const v = variantMap.get(l.variant_id);
      const p = Math.max(0, Number(l.retail_price || v?.price) || 0);

      if (l.type === 'SALE') {
        const u = roundStockQuantity(Math.abs(Number(l.change_amount) || 0), isCatGauge);
        const disc = typeof l.discount_amount === 'number' && l.discount_amount > 0 ? l.discount_amount : 0;
        const netRev = Math.max(0, Math.round(u * p) - disc);
        const appliedCredit =
          typeof l.exchange_credit_bdt === 'number' && l.exchange_credit_bdt > 0
            ? Math.min(netRev, Math.round(l.exchange_credit_bdt))
            : 0;
        catUnitsSold = roundStockQuantity(catUnitsSold + u, isCatGauge);
        catSalesRevenue += Math.max(0, netRev - appliedCredit);
      } else if (isReturnInventoryLog(l)) {
        const u = roundStockQuantity(getReturnLogQuantity(l), isCatGauge);
        const fullRet = Math.round(u * p);
        const isExRet = isExchangeInventoryLog(l);
        const exCredited =
          isExRet && typeof l.exchange_credit_bdt === 'number' && l.exchange_credit_bdt > 0
            ? Math.min(fullRet, Math.round(l.exchange_credit_bdt))
            : 0;
        const retVal = isExRet
          ? Math.max(0, fullRet - exCredited)
          : typeof l.refund_amount_bdt === 'number' && l.refund_amount_bdt > 0
            ? l.refund_amount_bdt
            : fullRet;
        catUnitsSold = roundStockQuantity(catUnitsSold - u, isCatGauge);
        catSalesRevenue -= Math.round(retVal);
      }
    });

    catUnitsSold = Math.max(0, roundStockQuantity(catUnitsSold, isCatGauge));
    catSalesRevenue = Math.max(0, Math.round(catSalesRevenue));

    return {
      id: cat.id,
      name: cat.name,
      parentCategory: cat.parent_category,
      unit: catUnit,
      unitsSold: catUnitsSold,
      salesRevenueBDT: catSalesRevenue,
      currentUnits,
      currentValuationBDT,
      currentWholesaleValuationBDT,
    };
  });

  const totalCategorySalesRevenue = rawCategoryStats.reduce((sum, c) => sum + c.salesRevenueBDT, 0);
  const salesShareDenominator = totalCategorySalesRevenue > 0 ? totalCategorySalesRevenue : netSalesAfterReturnsBDT;
  const totalCategoryValuationBDT = rawCategoryStats.reduce((sum, c) => sum + c.currentValuationBDT, 0);
  const totalCategoryUnits = rawCategoryStats.reduce((sum, c) => sum + c.currentUnits, 0);
  const valuationShareDenominator = totalCategoryValuationBDT > 0 ? totalCategoryValuationBDT : totalRetailValuationBDT;
  const unitsShareDenominator = totalCategoryUnits > 0 ? totalCategoryUnits : totalPhysicalStockUnits;

  const categoryBreakdown: CategoryBIStats[] = rawCategoryStats
    .map(cat => {
      const rawInventoryShare = valuationShareDenominator > 0
        ? (cat.currentValuationBDT / valuationShareDenominator) * 100
        : unitsShareDenominator > 0
          ? (cat.currentUnits / unitsShareDenominator) * 100
          : 0;
      const rawSalesShare = salesShareDenominator > 0
        ? (cat.salesRevenueBDT / salesShareDenominator) * 100
        : 0;
      return {
        ...cat,
        inventorySharePct: Number(Math.min(100, Math.max(0, rawInventoryShare)).toFixed(1)),
        salesSharePct: Number(Math.min(100, Math.max(0, rawSalesShare)).toFixed(1)),
      };
    })
    .sort((a, b) => b.salesRevenueBDT - a.salesRevenueBDT || b.currentValuationBDT - a.currentValuationBDT);

  // 7. Compute Credit & Due Receivables Intelligence (বাকি খাতা) scoped to active timeframe
  let totalOutstandingDueBDT = 0;
  let totalInitialCreditBDT = 0;
  let totalCollectedFromDuesBDT = 0;
  let totalReturnDueWaivedBDT = 0;
  let activeDueAccountsCount = 0;
  let settledDueAccountsCount = 0;

  dues.forEach(d => {
    const createdInWindow = isTimestampInTimeframe(d.created_at, timeframe, referenceDate, customRange);

    if (createdInWindow) {
      totalOutstandingDueBDT += Math.max(0, d.due_amount_bdt || 0);
      totalInitialCreditBDT += Math.max(0, d.initial_due_bdt || d.due_amount_bdt || 0);
      if (d.status === 'PAID' || d.due_amount_bdt <= 0) {
        settledDueAccountsCount += 1;
      } else {
        activeDueAccountsCount += 1;
      }
    }

    const rec = normalizeReceiptCode(d.receipt_number);
    if (Array.isArray(d.payments) && d.payments.length > 0) {
      d.payments.forEach(p => {
        if (!isTimestampInTimeframe(p.paid_at, timeframe, referenceDate, customRange)) return;
        // Separate synthetic Return Credit Adjustments (due waivers) from real cash collections
        if (isReturnCreditPaymentEntry(p)) {
          totalReturnDueWaivedBDT += Math.max(0, p.amount || 0);
        } else {
          totalCollectedFromDuesBDT += Math.max(0, p.amount || 0);
        }
      });
    } else if (
      (!rec || !returnReceipts.has(rec)) &&
      isTimestampInTimeframe(d.updated_at || d.created_at, timeframe, referenceDate, customRange)
    ) {
      totalCollectedFromDuesBDT += Math.max(0, (d.initial_due_bdt || 0) - (d.due_amount_bdt || 0));
    }
  });

  return {
    timeframe,
    totalRevenueBDT,
    netSalesAfterReturnsBDT,
    posImmediatePaidBDT,
    saleTimeDueIssuedBDT,
    samePeriodDueCollectedBDT,
    samePeriodReturnDueWaivedBDT,
    periodUnpaidDueBDT,
    totalDiscountGivenBDT,
    grossUnitsSold,
    totalUnitsSold,
    totalPieceUnitsSold,
    totalGaugeUnitsSold,
    totalUnitsReturned,
    totalPieceUnitsReturned,
    totalGaugeUnitsReturned,
    totalReturnedValueBDT,
    totalReturnRefundedBDT,
    totalUnitsRestocked,
    totalPieceUnitsRestocked,
    totalGaugeUnitsRestocked,
    totalPieceStockUnits,
    totalGaugeStockUnits,
    netVolumeDelta,
    averageDailySalesBDT,
    averageOrderSize,
    activeVariantCount: variants.length,
    atRiskValuationBDT,
    totalRetailValuationBDT,
    totalWholesaleValuationBDT,
    soldWholesaleValuationBDT,
    projectedGrossMarginBDT,
    averageMarkupPct,
    restockWholesaleSpendBDT,
    averageRetailPriceBDT,
    averageWholesalePriceBDT,
    topFastMovers,
    slowMovers,
    criticalStockouts,
    dailyTrends,
    categoryBreakdown,
    nonCatalogUpfrontReceipts: Array.from(nonCatalogUpfrontReceiptSet),
    dueAnalytics: {
      totalOutstandingDueBDT,
      totalInitialCreditBDT,
      totalCollectedFromDuesBDT,
      totalReturnDueWaivedBDT,
      activeDueAccountsCount,
      settledDueAccountsCount,
    },
  };
};
