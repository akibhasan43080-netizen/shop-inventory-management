import { DrawerTransaction, DueRecord, InventoryLog, Product, Variant } from '../types/inventory';
import { isTimestampInTimeframe } from './analytics';
import { formatAuditNoteForDisplay, formatDrawerCategoryLabel } from './auditNotes';
import { getActiveBranding } from '../config/branding';
import {
  buildHtmlReportDocument,
  downloadHtmlReport,
  formatReportCurrency,
  formatReportNumber,
  HtmlReportOptions,
  HtmlReportTableSection,
  ReportLanguage,
} from './exportHtmlReport';
import { formatDateTime } from './formatters';
import {
  getStaffDrawerExpenses,
  isReturnCreditPaymentEntry,
  isStaffRecordedDrawerTransaction,
  isStaffRecordedDuePayment,
  isStaffRecordedInventoryLog,
  normalizeReceiptCode,
} from './ledger';
import { extractReceiptNumber } from './securityGuards';
import { formatDualUnitTotals, formatUnitQuantity, isGaugeParentCategory, roundStockQuantity } from './units';

export interface StaffDrawerExpenseReportSummary {
  count: number;
  totalAmountBDT: number;
  todayCount: number;
  todayAmountBDT: number;
  monthCount: number;
  monthAmountBDT: number;
  salesRevenueBDT?: number;
  salesUnits?: number;
  salesCount?: number;
  remainingIncomeBDT?: number;
}

export interface StaffAccountFinancialSummary {
  salesRevenueBDT: number;
  salesUnits: number;
  salesPieceUnits?: number;
  salesGaugeUnits?: number;
  salesLogCount: number;
  saleTimeDueIssuedBDT: number;
  dueCollectedBDT: number;
  drawerIncomeBDT: number;
  drawerExpenseBDT: number;
  drawerExpenseCount: number;
  remainingIncomeBDT: number;
}

export function getStaffSalesLogs(logs: InventoryLog[]): InventoryLog[] {
  return (logs || [])
    .filter((log) => log.type === 'SALE' && log.change_amount < 0 && isStaffRecordedInventoryLog(log))
    .slice()
    .sort((a, b) => {
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });
}

export function computeStaffDrawerExpenseStats(
  drawerTransactions: DrawerTransaction[],
  referenceDate: Date = new Date()
): StaffDrawerExpenseReportSummary & { expenses: DrawerTransaction[] } {
  const expenses = getStaffDrawerExpenses(drawerTransactions);

  let totalAmountBDT = 0;
  let todayCount = 0;
  let todayAmountBDT = 0;
  let monthCount = 0;
  let monthAmountBDT = 0;

  for (const tx of expenses) {
    const amt = Math.max(0, Math.round(Number(tx.amount_bdt) || 0));
    totalAmountBDT += amt;
    if (isTimestampInTimeframe(tx.created_at, 'today', referenceDate)) {
      todayCount += 1;
      todayAmountBDT += amt;
    }
    if (isTimestampInTimeframe(tx.created_at, 'this_month', referenceDate)) {
      monthCount += 1;
      monthAmountBDT += amt;
    }
  }

  return {
    expenses,
    count: expenses.length,
    totalAmountBDT,
    todayCount,
    todayAmountBDT,
    monthCount,
    monthAmountBDT,
  };
}

/**
 * Computes Staff-account-only Sales Revenue (বিক্রয় আয়), Drawer Expense (ড্রয়ার ব্যয়),
 * and Remaining Income (অবশিষ্ট আয়) using the store's exact reconciled ledger formula:
 *   অবশিষ্ট আয় = (বিক্রয় আয় − বিক্রয়-কালীন বাকি) + স্টাফ বকেয়া আদায় + স্টাফ ড্রয়ার আয় − স্টাফ ড্রয়ার ব্যয়
 */
export function computeStaffAccountFinancialSummary(params: {
  logs?: InventoryLog[];
  variants?: Variant[];
  drawerTransactions: DrawerTransaction[];
  dues?: DueRecord[];
}): StaffAccountFinancialSummary {
  const { logs = [], variants = [], drawerTransactions = [], dues = [] } = params;

  const variantPriceMap = new Map<string, number>();
  for (const v of variants) {
    variantPriceMap.set(v.id, Math.max(0, Math.round(Number(v.price) || 0)));
  }

  const dueByReceipt = new Map<string, DueRecord>();
  for (const d of dues) {
    const rec = normalizeReceiptCode(d.receipt_number);
    if (rec) dueByReceipt.set(rec, d);
  }

  let salesRevenueBDT = 0;
  let salesUnits = 0;
  let salesPieceUnits = 0;
  let salesGaugeUnits = 0;
  let salesLogCount = 0;
  let saleTimeDueIssuedBDT = 0;

  // Track receipt-level fallback due deduction once per receipt if log lacks explicit paid/due amounts
  const attributedReceiptDues = new Set<string>();

  for (const log of getStaffSalesLogs(logs)) {
    const isGauge = log.unit === 'GAUGE';
    const qty = Math.abs(roundStockQuantity(Number(log.change_amount) || 0, true));
    if (qty <= 0) continue;

    const unitPrice =
      typeof log.retail_price === 'number' && !isNaN(log.retail_price) && log.retail_price > 0
        ? Math.round(log.retail_price)
        : variantPriceMap.get(log.variant_id) ?? 0;
    const gross = Math.max(0, Math.round(qty * unitPrice));
    const discount = Math.max(0, Math.round(Number(log.discount_amount) || 0));
    const netRevenue = Math.max(0, gross - discount);
    const exchangeCredit =
      typeof log.exchange_credit_bdt === 'number' && log.exchange_credit_bdt > 0
        ? Math.min(netRevenue, Math.round(log.exchange_credit_bdt))
        : 0;
    const effectiveBillable = Math.max(0, netRevenue - exchangeCredit);

    salesRevenueBDT += effectiveBillable;
    salesUnits = roundStockQuantity(salesUnits + qty, true);
    if (isGauge || !Number.isInteger(qty)) {
      salesGaugeUnits = roundStockQuantity(salesGaugeUnits + qty, true);
    } else {
      salesPieceUnits += qty;
    }
    salesLogCount += 1;

    // Resolve sale-time due issued for this staff sale
    if (typeof log.due_amount_bdt === 'number' && !isNaN(log.due_amount_bdt)) {
      saleTimeDueIssuedBDT += Math.min(effectiveBillable, Math.max(0, Math.round(log.due_amount_bdt)));
    } else if (typeof log.paid_amount_bdt === 'number' && !isNaN(log.paid_amount_bdt)) {
      const paid = Math.min(effectiveBillable, Math.max(0, Math.round(log.paid_amount_bdt)));
      saleTimeDueIssuedBDT += Math.max(0, effectiveBillable - paid);
    } else {
      const rec = normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
      if (rec && !attributedReceiptDues.has(rec)) {
        const linkedDue = dueByReceipt.get(rec);
        if (linkedDue) {
          attributedReceiptDues.add(rec);
          const initialDue = Math.max(
            0,
            Math.round(linkedDue.initial_due_bdt ?? linkedDue.due_amount_bdt ?? 0)
          );
          saleTimeDueIssuedBDT += Math.min(effectiveBillable, initialDue);
        }
      }
    }
  }

  let dueCollectedBDT = 0;
  for (const d of dues) {
    if (Array.isArray(d.payments) && d.payments.length > 0) {
      for (const p of d.payments) {
        if (isReturnCreditPaymentEntry(p)) continue;
        if (!isStaffRecordedDuePayment(p, d)) continue;
        dueCollectedBDT += Math.max(0, Math.round(Number(p.amount) || 0));
      }
    }
  }

  let drawerIncomeBDT = 0;
  let drawerExpenseBDT = 0;
  let drawerExpenseCount = 0;

  for (const tx of drawerTransactions) {
    if (!isStaffRecordedDrawerTransaction(tx)) continue;
    const amt = Math.max(0, Math.round(Number(tx.amount_bdt) || 0));
    if (tx.type === 'INCOME') {
      drawerIncomeBDT += amt;
    } else {
      drawerExpenseBDT += amt;
      drawerExpenseCount += 1;
    }
  }

  const remainingIncomeBDT =
    salesRevenueBDT - saleTimeDueIssuedBDT + dueCollectedBDT + drawerIncomeBDT - drawerExpenseBDT;

  return {
    salesRevenueBDT,
    salesUnits,
    salesPieceUnits,
    salesGaugeUnits,
    salesLogCount,
    saleTimeDueIssuedBDT,
    dueCollectedBDT,
    drawerIncomeBDT,
    drawerExpenseBDT,
    drawerExpenseCount,
    remainingIncomeBDT,
  };
}

function formatSalePaymentLabel(
  method: InventoryLog['payment_method'],
  dueBDT: number,
  language: ReportLanguage
): string {
  const isBn = language === 'bn';
  const base =
    method === 'BKASH'
      ? isBn
        ? 'বিকাশ/নগদ'
        : 'bKash/Nagad'
      : method === 'CARD'
        ? isBn
          ? 'কার্ড/অনলাইন'
          : 'Card/Online'
        : isBn
          ? 'নগদ'
          : 'Cash';
  if (dueBDT > 0) {
    return isBn
      ? `${base} (বাকি ${formatReportCurrency(dueBDT, language)})`
      : `${base} (Due ${formatReportCurrency(dueBDT, language)})`;
  }
  return base;
}

export function buildStaffDrawerReportOptions(params: {
  drawerTransactions: DrawerTransaction[];
  logs?: InventoryLog[];
  variants?: Variant[];
  products?: Product[];
  dues?: DueRecord[];
  language: ReportLanguage;
  referenceDate?: Date;
}): {
  options: HtmlReportOptions;
  summary: StaffDrawerExpenseReportSummary;
  financials: StaffAccountFinancialSummary;
} {
  const { drawerTransactions, logs = [], variants = [], products = [], dues = [], language } = params;
  const referenceDate = params.referenceDate ?? new Date();
  const isBn = language === 'bn';
  const stats = computeStaffDrawerExpenseStats(drawerTransactions, referenceDate);
  const financials = computeStaffAccountFinancialSummary({
    logs,
    variants,
    drawerTransactions,
    dues,
  });

  const variantMap = new Map<string, Variant>();
  for (const v of variants) {
    variantMap.set(v.id, v);
  }
  const productMap = new Map<string, Product>();
  for (const p of products) {
    productMap.set(p.id, p);
  }
  const dueByReceipt = new Map<string, DueRecord>();
  for (const d of dues) {
    const rec = normalizeReceiptCode(d.receipt_number);
    if (rec) dueByReceipt.set(rec, d);
  }

  // 1. Staff Sales History Section
  const staffSalesLogs = getStaffSalesLogs(logs);
  const salesHeaders = isBn
    ? ['তারিখ ও সময়', 'রসিদ নং', 'পণ্য / কোড', 'পরিমাণ', 'বিক্রয় মূল্য', 'পেমেন্ট']
    : ['Date & Time', 'Receipt #', 'Item / SKU', 'Qty', 'Net Sale', 'Payment'];

  const attributedReceiptDuesForTable = new Set<string>();
  let computedPieceUnits = 0;
  let computedGaugeUnits = 0;
  const salesRows: (string | number)[][] = staffSalesLogs.map((log) => {
    const variant = variantMap.get(log.variant_id);
    const product =
      (log.product_id ? productMap.get(log.product_id) : undefined) ||
      (variant ? productMap.get(variant.product_id) : undefined);
    const isGauge = isGaugeParentCategory(product?.parent_category) || log.unit === 'GAUGE';
    const qty = Math.abs(roundStockQuantity(Number(log.change_amount) || 0, isGauge));
    if (isGauge) {
      computedGaugeUnits = roundStockQuantity(computedGaugeUnits + qty, true);
    } else {
      computedPieceUnits += qty;
    }

    const unitPrice =
      typeof log.retail_price === 'number' && !isNaN(log.retail_price) && log.retail_price > 0
        ? Math.round(log.retail_price)
        : variant?.price ?? 0;
    const gross = Math.max(0, Math.round(qty * Math.round(unitPrice)));
    const discount = Math.max(0, Math.round(Number(log.discount_amount) || 0));
    const netRevenue = Math.max(0, gross - discount);
    const exchangeCredit =
      typeof log.exchange_credit_bdt === 'number' && log.exchange_credit_bdt > 0
        ? Math.min(netRevenue, Math.round(log.exchange_credit_bdt))
        : 0;
    const effectiveBillable = Math.max(0, netRevenue - exchangeCredit);

    const receiptCode = normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
    let dueBDT = 0;
    if (typeof log.due_amount_bdt === 'number' && !isNaN(log.due_amount_bdt)) {
      dueBDT = Math.min(effectiveBillable, Math.max(0, Math.round(log.due_amount_bdt)));
    } else if (typeof log.paid_amount_bdt === 'number' && !isNaN(log.paid_amount_bdt)) {
      dueBDT = Math.max(
        0,
        effectiveBillable - Math.min(effectiveBillable, Math.max(0, Math.round(log.paid_amount_bdt)))
      );
    } else if (receiptCode && !attributedReceiptDuesForTable.has(receiptCode)) {
      const linkedDue = dueByReceipt.get(receiptCode);
      if (linkedDue) {
        attributedReceiptDuesForTable.add(receiptCode);
        dueBDT = Math.min(
          effectiveBillable,
          Math.max(0, Math.round(linkedDue.initial_due_bdt ?? linkedDue.due_amount_bdt ?? 0))
        );
      }
    }

    const baseName = log.product_name?.trim() || product?.name?.trim() || log.sku;
    const sizeVal = log.size || variant?.size || '';
    const colorVal = log.color || variant?.color || '';
    const specParts = [sizeVal, colorVal].filter(Boolean);
    const specText = specParts.length > 0 ? ` (${specParts.join(' / ')})` : '';
    const skuSuffix = log.sku && baseName !== log.sku ? ` · ${log.sku}` : '';
    const discountTag =
      discount > 0
        ? isBn
          ? ` · ছাড় ${formatReportCurrency(discount, language)}`
          : ` · Disc ${formatReportCurrency(discount, language)}`
        : '';
    const exchangeTag =
      log.is_exchange || exchangeCredit > 0
        ? isBn
          ? ` · এক্সচেঞ্জ (ক্রেডিট ${formatReportCurrency(exchangeCredit, language)})`
          : ` · Exchange (Credit ${formatReportCurrency(exchangeCredit, language)})`
        : '';
    const exchangedToCode = normalizeReceiptCode(log.exchanged_to_receipt);
    const exchangedToTag = exchangedToCode
      ? isBn
        ? ` · বিনিময়কৃত → #${exchangedToCode}${log.exchanged_to_product_name ? ` (${log.exchanged_to_product_name})` : ''}`
        : ` · Exchanged → #${exchangedToCode}${log.exchanged_to_product_name ? ` (${log.exchanged_to_product_name})` : ''}`
      : '';

    return [
      formatDateTime(log.created_at),
      receiptCode ? `#${receiptCode}` : '—',
      `${baseName}${specText}${skuSuffix}${discountTag}${exchangeTag}${exchangedToTag}`,
      formatUnitQuantity(qty, isGauge ? 'GAUGE' : 'PIECE', language),
      formatReportCurrency(effectiveBillable, language),
      formatSalePaymentLabel(log.payment_method, dueBDT, language),
    ];
  });

  const salesSummaryQtyText = formatDualUnitTotals(computedPieceUnits, computedGaugeUnits, language);

  const salesSummaryRowIndices: number[] = [];
  if (salesRows.length > 0) {
    salesSummaryRowIndices.push(salesRows.length);
    salesRows.push([
      isBn ? 'সর্বমোট স্টাফ বিক্রয়' : 'Total Staff Sales',
      isBn
        ? `${formatReportNumber(staffSalesLogs.length, language)} টি এন্ট্রি`
        : `${formatReportNumber(staffSalesLogs.length, language)} entries`,
      '—',
      salesSummaryQtyText,
      formatReportCurrency(financials.salesRevenueBDT, language),
      financials.saleTimeDueIssuedBDT > 0
        ? isBn
          ? `বাকি: ${formatReportCurrency(financials.saleTimeDueIssuedBDT, language)}`
          : `Due: ${formatReportCurrency(financials.saleTimeDueIssuedBDT, language)}`
        : isBn
          ? 'স্টাফ অ্যাকাউন্ট'
          : 'Staff Account',
    ]);
  }

  const salesHistorySection: HtmlReportTableSection = {
    title: isBn ? 'স্টাফ বিক্রয় হিস্ট্রি' : 'Staff Sales History',
    subtitle: isBn
      ? 'শুধুমাত্র স্টাফ অ্যাকাউন্ট থেকে সম্পন্ন সকল বিক্রয়ের তালিকা'
      : 'All sales completed from Staff accounts',
    headers: salesHeaders,
    rows: salesRows,
    numericColumns: [3, 4],
    monoColumns: [1],
    nowrapColumns: [0, 1, 3, 4, 5],
    summaryRowIndices: salesSummaryRowIndices,
    emptyMessage: isBn
      ? 'স্টাফ অ্যাকাউন্ট থেকে এখনো কোনো বিক্রয় রেকর্ড করা হয়নি।'
      : 'No sales have been recorded from Staff accounts yet.',
  };

  // 2. Staff Cash Drawer Expense History Section (Preserved as is)
  const expenseHeaders = isBn
    ? ['তারিখ ও সময়', 'খাত / ক্যাটাগরি', 'ব্যয়ের পরিমাণ', 'বিস্তারিত বিবরণ / নোট', 'এন্ট্রিকারী']
    : ['Date & Time', 'Category / Account Head', 'Expense Amount', 'Detailed Notes', 'Recorded By'];

  const expenseRows: (string | number)[][] = stats.expenses.map((tx) => [
    formatDateTime(tx.created_at),
    tx.category ? formatDrawerCategoryLabel(tx.category, language) : isBn ? 'সাধারণ' : 'General',
    formatReportCurrency(-Math.abs(Math.round(Number(tx.amount_bdt) || 0)), language),
    formatAuditNoteForDisplay(tx.notes, language) || '—',
    tx.recorded_by?.trim() || (isBn ? 'স্টাফ অ্যাকাউন্ট' : 'Boutique Staff'),
  ]);

  const expenseSummaryRowIndices: number[] = [];
  if (expenseRows.length > 0) {
    expenseSummaryRowIndices.push(expenseRows.length);
    expenseRows.push([
      isBn ? 'সর্বমোট স্টাফ ব্যয়' : 'Total Staff Expenses',
      isBn
        ? `${formatReportNumber(stats.count, language)} টি ব্যয় এন্ট্রি`
        : `${formatReportNumber(stats.count, language)} expense entries`,
      formatReportCurrency(-stats.totalAmountBDT, language),
      isBn
        ? `আজ: ${formatReportCurrency(stats.todayAmountBDT, language)} · চলতি মাস: ${formatReportCurrency(stats.monthAmountBDT, language)}`
        : `Today: ${formatReportCurrency(stats.todayAmountBDT, language)} · This Month: ${formatReportCurrency(stats.monthAmountBDT, language)}`,
      isBn ? 'স্টাফ অ্যাকাউন্ট' : 'Staff Account',
    ]);
  }

  const expenseHistorySection: HtmlReportTableSection = {
    title: isBn ? 'স্টাফ ক্যাশ ড্রয়ার ব্যয় হিস্ট্রি' : 'Staff Cash Drawer Expense History',
    subtitle: isBn
      ? 'স্টাফ অ্যাকাউন্ট থেকে রেকর্ডকৃত সকল ক্যাশ ড্রয়ার ব্যয়ের তালিকা'
      : 'All Cash Drawer expenses recorded from Staff accounts',
    headers: expenseHeaders,
    rows: expenseRows,
    numericColumns: [2],
    nowrapColumns: [0, 1, 2],
    summaryRowIndices: expenseSummaryRowIndices,
    emptyMessage: isBn
      ? 'স্টাফ অ্যাকাউন্ট থেকে এখনো কোনো ক্যাশ ড্রয়ার ব্যয় রেকর্ড করা হয়নি।'
      : 'No Cash Drawer expenses have been recorded from Staff accounts yet.',
  };

  const options: HtmlReportOptions = {
    filenamePrefix: `${getActiveBranding('en').slug}-staff-drawer-expenses`,
    title: isBn ? 'স্টাফ অ্যাকাউন্ট বিবরণী' : 'Staff Account Report',
    subtitle: isBn
      ? 'শুধুমাত্র স্টাফ অ্যাকাউন্টের বিক্রয় আয়, ড্রয়ার ব্যয়, অবশিষ্ট আয় এবং ড্রয়ার ব্যয় ও বিক্রয়ের তালিকা।'
      : 'Staff-account-only Sales Revenue, Drawer Expense, Remaining Income, Expense History, and Sales History.',
    language,
    generatedAt: referenceDate,
    periodLabel: isBn ? 'স্টাফ অ্যাকাউন্ট হিসাব (সকল সময়)' : 'Staff Account Summary (All Recorded)',
    orientation: 'portrait',
    metadata: [],
    summaryCards: [
      {
        label: isBn ? 'বিক্রয় আয়' : 'Sales Revenue',
        value: formatReportCurrency(financials.salesRevenueBDT, language),
        sub: isBn
          ? `স্টাফ বিক্রয়: ${salesSummaryQtyText}`
          : `Staff sales: ${salesSummaryQtyText}`,
        tone: 'dark',
      },
      {
        label: isBn ? 'ড্রয়ার ব্যয়' : 'Drawer Expense',
        value: formatReportCurrency(-financials.drawerExpenseBDT, language),
        sub: isBn
          ? `${formatReportNumber(financials.drawerExpenseCount, language)} টি ব্যয় এন্ট্রি`
          : `${formatReportNumber(financials.drawerExpenseCount, language)} expense entries`,
        tone: 'danger',
      },
      {
        label: isBn ? 'অবশিষ্ট আয়' : 'Remaining Income',
        value: formatReportCurrency(financials.remainingIncomeBDT, language),
        sub: isBn
          ? 'বিক্রয় আয় ও ড্রয়ার সমন্বয়ের পর'
          : 'After staff sales & drawer adjustment',
        tone: financials.remainingIncomeBDT >= 0 ? 'positive' : 'danger',
      },
    ],
    sections: [expenseHistorySection, salesHistorySection],
  };

  return {
    options,
    financials,
    summary: {
      count: stats.count,
      totalAmountBDT: stats.totalAmountBDT,
      todayCount: stats.todayCount,
      todayAmountBDT: stats.todayAmountBDT,
      monthCount: stats.monthCount,
      monthAmountBDT: stats.monthAmountBDT,
      salesRevenueBDT: financials.salesRevenueBDT,
      salesUnits: financials.salesUnits,
      salesCount: staffSalesLogs.length,
      remainingIncomeBDT: financials.remainingIncomeBDT,
    },
  };
}

export function buildStaffDrawerReportHtml(params: {
  drawerTransactions: DrawerTransaction[];
  logs?: InventoryLog[];
  variants?: Variant[];
  products?: Product[];
  dues?: DueRecord[];
  language: ReportLanguage;
  referenceDate?: Date;
}): string {
  const { options } = buildStaffDrawerReportOptions(params);
  return buildHtmlReportDocument(options);
}

export function exportStaffDrawerExpensesReport(params: {
  drawerTransactions: DrawerTransaction[];
  logs?: InventoryLog[];
  variants?: Variant[];
  products?: Product[];
  dues?: DueRecord[];
  language: ReportLanguage;
  referenceDate?: Date;
}): StaffDrawerExpenseReportSummary {
  const { options, summary } = buildStaffDrawerReportOptions(params);
  downloadHtmlReport(options);
  return summary;
}
