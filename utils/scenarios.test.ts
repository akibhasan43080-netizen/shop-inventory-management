import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAnalytics } from './analytics';
import {
  computePeriodFinancials,
  computeReturnDueAdjustment,
  computeReturnRefundBounds,
  formatCompactRemainingIncomeSubtext,
  formatRemainingIncomeFormula,
  formatSummaryReportRemainingIncomeNote,
  reconcileDueDeletion,
} from './ledger';
import { buildHtmlReportDocument, formatReportCurrency, formatReportNumber } from './exportHtmlReport';
import { enrichAuditLog } from '../components/AuditLogDetailModal';
import {
  Category,
  DrawerTransaction,
  DueRecord,
  GeneralCustomerSaleRecord,
  InventoryLog,
  Product,
  SpecialCustomer,
  Variant,
} from '../types/inventory';

const CATEGORIES: Category[] = [
  { id: 'cat-1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' },
  { id: 'cat-2', name: 'Sharee', slug: 'sharee', parent_category: 'FEMALE', description: 'Sharee' },
];

const PRODUCTS: Product[] = [
  {
    id: 'prod-1',
    name: 'Royal Jamdani Panjabi',
    design_code: 'RJP',
    category_id: 'cat-1',
    parent_category: 'MALE',
    base_price: 1500,
    wholesale_price: 900,
    description: 'Test Panjabi',
    created_at: '2026-10-01T08:00:00.000Z',
  },
  {
    id: 'prod-2',
    name: 'Katan Silk Sharee',
    design_code: 'KSS',
    category_id: 'cat-2',
    parent_category: 'FEMALE',
    base_price: 3500,
    wholesale_price: 2200,
    description: 'Test Sharee',
    created_at: '2026-10-01T08:00:00.000Z',
  },
];

const VARIANTS: Variant[] = [
  {
    id: 'var-1',
    product_id: 'prod-1',
    size: '42',
    color: 'Navy',
    sku: 'MAL-PAN-RJP-42-NVY',
    price: 1500,
    wholesale_price: 900,
    stock_quantity: 20,
    min_stock_alert: 3,
    created_at: '2026-10-01T08:00:00.000Z',
  },
  {
    id: 'var-2',
    product_id: 'prod-2',
    size: 'Free',
    color: 'Maroon',
    sku: 'FEM-SHA-KSS-FREE-MRN',
    price: 3500,
    wholesale_price: 2200,
    stock_quantity: 10,
    min_stock_alert: 2,
    created_at: '2026-10-01T08:00:00.000Z',
  },
];

const REF_NOV_28 = new Date(2026, 10, 28, 14, 0, 0);
const NOV_ISO = new Date(2026, 10, 20, 12, 0, 0).toISOString();
const OCT_ISO = new Date(2026, 9, 15, 12, 0, 0).toISOString();

test('Scenario 1: Cash/Digital sale with discount only (৳1,500 item, ৳500 discount, ৳0 due)', () => {
  const logs: InventoryLog[] = [
    {
      id: 's1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 21,
      new_stock: 20,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 900,
      discount_amount: 500,
      paid_amount_bdt: 1000,
      due_amount_bdt: 0,
      receipt_number: 'REC-100001',
      created_at: NOV_ISO,
    },
  ];

  const summary = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28);
  const fin = computePeriodFinancials({ analyticsSummary: summary, drawerTransactions: [], timeframe: 'this_month', referenceDate: REF_NOV_28 });

  assert.equal(summary.totalRevenueBDT, 1000);
  assert.equal(summary.totalDiscountGivenBDT, 500);
  assert.equal(fin.saleTimeDueIssuedBDT, 0);
  assert.equal(fin.pureProfitBDT, 1000);
});

test('Scenario 2 & 3: Sale with ৳500 discount & ৳500 due, then partial + final due collections in same month', () => {
  const logs: InventoryLog[] = [
    {
      id: 's2',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 21,
      new_stock: 20,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 900,
      discount_amount: 500,
      paid_amount_bdt: 500,
      due_amount_bdt: 500,
      receipt_number: 'REC-100002',
      created_at: NOV_ISO,
    },
  ];
  const dues: DueRecord[] = [
    {
      id: 'due-2',
      receipt_number: 'REC-100002',
      customer_name: 'Hasan',
      product_name: 'Royal Jamdani Panjabi',
      quantity: 1,
      total_bill_bdt: 1000,
      discount_amount_bdt: 500,
      paid_amount_bdt: 1000,
      due_amount_bdt: 0,
      initial_due_bdt: 500,
      status: 'PAID',
      payment_method: 'CASH',
      payments: [
        { id: 'p1', amount: 300, payment_method: 'CASH', paid_at: new Date(2026, 10, 22, 11, 0).toISOString() },
        { id: 'p2', amount: 200, payment_method: 'BKASH', paid_at: new Date(2026, 10, 25, 16, 0).toISOString() },
      ],
      created_at: NOV_ISO,
      updated_at: new Date(2026, 10, 25, 16, 0).toISOString(),
    },
  ];
  const drawerTxs: DrawerTransaction[] = [
    { id: 'd1', type: 'INCOME', amount_bdt: 300, category: 'Due Collection', notes: 'Part 1', recorded_by: 'Owner', created_at: new Date(2026, 10, 22, 11, 0).toISOString() },
    { id: 'd2', type: 'INCOME', amount_bdt: 200, category: 'Due Collection', notes: 'Part 2', recorded_by: 'Owner', created_at: new Date(2026, 10, 25, 16, 0).toISOString() },
  ];

  // Before collection (open due with ৳0 collected so far)
  const openDues: DueRecord[] = [
    { ...dues[0], paid_amount_bdt: 500, due_amount_bdt: 500, status: 'PARTIAL', payments: [] },
  ];
  const sBefore = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', openDues, REF_NOV_28);
  const fBefore = computePeriodFinancials({ analyticsSummary: sBefore, drawerTransactions: [], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(sBefore.totalRevenueBDT, 1000);
  assert.equal(fBefore.saleTimeDueIssuedBDT, 500);
  assert.equal(fBefore.pureProfitBDT, 500);

  // After 300 + 200 collections (never added to Cash Drawer; credited directly into অবশিষ্ট আয়)
  const s = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', dues, REF_NOV_28);
  const fAfter = computePeriodFinancials({ analyticsSummary: s, drawerTransactions: drawerTxs, timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(fAfter.drawerIncomeBDT, 0);
  assert.equal(fAfter.dueCollectedBDT, 500);
  assert.equal(fAfter.pureProfitBDT, 1000);
  assert.equal(s.dueAnalytics?.totalCollectedFromDuesBDT, 500);
  assert.equal(s.dueAnalytics?.totalOutstandingDueBDT, 0);
});

test('Scenario 4: Cross-Month Due Collection (Sale in Oct, Collected in Nov, Reconciled in Year)', () => {
  const logs: InventoryLog[] = [
    {
      id: 's4',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 21,
      new_stock: 20,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 900,
      discount_amount: 500,
      paid_amount_bdt: 500,
      due_amount_bdt: 500,
      receipt_number: 'REC-100004',
      created_at: OCT_ISO,
    },
  ];
  const dues: DueRecord[] = [
    {
      id: 'due-4',
      receipt_number: 'REC-100004',
      customer_name: 'Nabil',
      product_name: 'Royal Jamdani Panjabi',
      quantity: 1,
      total_bill_bdt: 1000,
      discount_amount_bdt: 500,
      paid_amount_bdt: 1000,
      due_amount_bdt: 0,
      initial_due_bdt: 500,
      status: 'PAID',
      payment_method: 'CASH',
      payments: [{ id: 'p-nov', amount: 500, payment_method: 'CASH', paid_at: NOV_ISO }],
      created_at: OCT_ISO,
      updated_at: NOV_ISO,
    },
  ];
  const drawerTxs: DrawerTransaction[] = [
    { id: 'd-nov', type: 'INCOME', amount_bdt: 500, category: 'Due Collection', notes: 'Due #REC-100004', recorded_by: 'Owner', created_at: NOV_ISO },
  ];

  // October: ৳1,000 sales revenue, ৳500 cash remaining income
  const octSummary = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'last_month', dues, REF_NOV_28);
  const octFin = computePeriodFinancials({ analyticsSummary: octSummary, drawerTransactions: drawerTxs, timeframe: 'last_month', referenceDate: REF_NOV_28 });
  assert.equal(octSummary.totalRevenueBDT, 1000);
  assert.equal(octFin.saleTimeDueIssuedBDT, 500);
  assert.equal(octFin.drawerIncomeBDT, 0);
  assert.equal(octFin.pureProfitBDT, 500);

  // November: ৳0 sales revenue, ৳0 Cash Drawer income, ৳500 due collected added directly to অবশিষ্ট আয়
  const novSummary = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', dues, REF_NOV_28);
  const novFin = computePeriodFinancials({ analyticsSummary: novSummary, drawerTransactions: drawerTxs, timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(novSummary.totalRevenueBDT, 0);
  assert.equal(novFin.drawerIncomeBDT, 0);
  assert.equal(novFin.dueCollectedBDT, 500);
  assert.equal(novFin.priorPeriodDueCollectedBDT, 500);
  assert.equal(novFin.pureProfitBDT, 500);

  // Full Year: ৳1,000 sales revenue, ৳1,000 total cash remaining income (zero double-count!)
  const yrSummary = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_year', dues, REF_NOV_28);
  const yrFin = computePeriodFinancials({ analyticsSummary: yrSummary, drawerTransactions: drawerTxs, timeframe: 'this_year', referenceDate: REF_NOV_28 });
  assert.equal(yrSummary.totalRevenueBDT, 1000);
  assert.equal(yrFin.drawerIncomeBDT, 0);
  assert.equal(yrFin.pureProfitBDT, 1000);
});

test('Scenario 5 & 6: Resellable vs Defected Return with Cash Refund', () => {
  const baseSale: InventoryLog = {
    id: 's5',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: -1,
    previous_stock: 21,
    new_stock: 20,
    type: 'SALE',
    retail_price: 1500,
    wholesale_price: 900,
    discount_amount: 500,
    paid_amount_bdt: 1000,
    due_amount_bdt: 0,
    receipt_number: 'REC-100005',
    created_at: NOV_ISO,
  };
  const refundDrawer: DrawerTransaction = {
    id: 'd-ref-5',
    type: 'EXPENSE',
    amount_bdt: 1000,
    category: 'Customer Refund',
    notes: 'Refund #REC-100005',
    recorded_by: 'Owner',
    created_at: NOV_ISO,
  };

  // Resellable return
  const resellableReturn: InventoryLog = {
    id: 'r5-ok',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: 1,
    previous_stock: 20,
    new_stock: 21,
    type: 'RESTOCK',
    is_return: true,
    is_defected: false,
    return_quantity: 1,
    refund_amount_bdt: 1000,
    retail_price: 1000,
    wholesale_price: 900,
    receipt_number: 'REC-100005',
    notes: 'Product Return #REC-100005 (+1 pcs)',
    created_at: NOV_ISO,
  };
  const sumOk = calculateAnalytics([baseSale, resellableReturn], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28);
  const finOk = computePeriodFinancials({ analyticsSummary: sumOk, drawerTransactions: [refundDrawer], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(sumOk.totalRevenueBDT, 1000);
  assert.equal(sumOk.netSalesAfterReturnsBDT, 0);
  assert.equal(sumOk.soldWholesaleValuationBDT, 0);
  assert.equal(sumOk.totalUnitsRestocked, 0);
  assert.equal(finOk.pureProfitBDT, 0);

  // Defected return
  const defectedReturn: InventoryLog = {
    ...resellableReturn,
    id: 'r5-def',
    change_amount: 0,
    new_stock: 20,
    is_defected: true,
    notes: 'Product Return #REC-100005 (+1 pcs) · Defected',
  };
  const sumDef = calculateAnalytics([baseSale, defectedReturn], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28);
  const finDef = computePeriodFinancials({ analyticsSummary: sumDef, drawerTransactions: [refundDrawer], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(sumDef.totalRevenueBDT, 1000);
  assert.equal(sumDef.netSalesAfterReturnsBDT, 0);
  assert.equal(sumDef.soldWholesaleValuationBDT, 900); // absorbed loss
  assert.equal(sumDef.totalUnitsRestocked, 0);
  assert.equal(finDef.pureProfitBDT, 0);
});

test('Scenario 7: Return on Partial-Due Bill (৳500 cash refund + ৳500 due waiver)', () => {
  const saleLog: InventoryLog = {
    id: 's7',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: -1,
    previous_stock: 21,
    new_stock: 20,
    type: 'SALE',
    retail_price: 1500,
    wholesale_price: 900,
    discount_amount: 500,
    paid_amount_bdt: 500,
    due_amount_bdt: 500,
    receipt_number: 'REC-100007',
    created_at: NOV_ISO,
  };
  const initialDue: DueRecord = {
    id: 'due-7',
    receipt_number: 'REC-100007',
    customer_name: 'Tarek',
    product_name: 'Royal Jamdani Panjabi',
    quantity: 1,
    total_bill_bdt: 1000,
    discount_amount_bdt: 500,
    paid_amount_bdt: 500,
    due_amount_bdt: 500,
    initial_due_bdt: 500,
    status: 'PARTIAL',
    payment_method: 'CASH',
    payments: [],
    created_at: NOV_ISO,
    updated_at: NOV_ISO,
  };

  const bounds = computeReturnRefundBounds({ returnedValueBDT: 1000, linkedDue: initialDue });
  assert.equal(bounds.maxCashRefundBDT, 500);
  assert.equal(bounds.recommendedCashRefundBDT, 500);

  const adj = computeReturnDueAdjustment({
    dueRecord: initialDue,
    returnQty: 1,
    unitBillValueBDT: 1000,
    cashRefundBDT: 500,
    nowIso: NOV_ISO,
  });
  assert.ok(adj);
  assert.equal(adj.creditAppliedBDT, 500);
  assert.equal(adj.updatedDue.due_amount_bdt, 0);
  assert.equal(adj.updatedDue.status, 'PAID');

  const returnLog: InventoryLog = {
    id: 'r7',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: 1,
    previous_stock: 20,
    new_stock: 21,
    type: 'RESTOCK',
    is_return: true,
    is_defected: false,
    return_quantity: 1,
    refund_amount_bdt: 500,
    retail_price: 1000,
    wholesale_price: 900,
    receipt_number: 'REC-100007',
    notes: 'Product Return #REC-100007 (+1 pcs) · Refunded -৳500 · Due Reduced -৳500',
    created_at: NOV_ISO,
  };
  const drawerRefund: DrawerTransaction = {
    id: 'd-ref-7',
    type: 'EXPENSE',
    amount_bdt: 500,
    category: 'Customer Refund',
    notes: 'Refund #REC-100007',
    recorded_by: 'Owner',
    created_at: NOV_ISO,
  };

  const sum = calculateAnalytics([saleLog, returnLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [adj.updatedDue], REF_NOV_28);
  const fin = computePeriodFinancials({ analyticsSummary: sum, drawerTransactions: [drawerRefund], timeframe: 'this_month', referenceDate: REF_NOV_28 });

  // Return credit adjustment must NEVER count as cash due collection
  assert.equal(sum.dueAnalytics?.totalCollectedFromDuesBDT, 0);
  assert.equal(sum.dueAnalytics?.totalOutstandingDueBDT, 0);
  assert.equal(sum.totalRevenueBDT, 1000);
  assert.equal(fin.saleTimeDueIssuedBDT, 500);
  assert.equal(fin.drawerExpenseBDT, 500);
  assert.equal(fin.pureProfitBDT, 0);
});

test('Scenario 8: Exchange / Return WITHOUT cash refund leaves cash in drawer accurately', () => {
  const logs: InventoryLog[] = [
    {
      id: 's8',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 21,
      new_stock: 20,
      type: 'SALE',
      retail_price: 1000,
      wholesale_price: 900,
      discount_amount: 0,
      paid_amount_bdt: 1000,
      due_amount_bdt: 0,
      receipt_number: 'REC-100008',
      created_at: NOV_ISO,
    },
    {
      id: 'r8',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 1,
      previous_stock: 20,
      new_stock: 21,
      type: 'RESTOCK',
      is_return: true,
      is_defected: false,
      return_quantity: 1,
      refund_amount_bdt: 0,
      retail_price: 1000,
      wholesale_price: 900,
      receipt_number: 'REC-100008',
      notes: 'Product Return #REC-100008 (+1 pcs) · No Cash Refund',
      created_at: NOV_ISO,
    },
  ];

  const sum = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28);
  const fin = computePeriodFinancials({ analyticsSummary: sum, drawerTransactions: [], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(sum.totalRevenueBDT, 1000);
  assert.equal(sum.totalReturnRefundedBDT, 0);
  assert.equal(fin.drawerExpenseBDT, 0);
  assert.equal(fin.pureProfitBDT, 1000); // Cash remained in drawer
});

test('Scenario 9: Restock Paid from External Fund vs Paid from Cash Drawer', () => {
  const logs: InventoryLog[] = [
    {
      id: 's9',
      variant_id: 'var-2',
      product_id: 'prod-2',
      sku: 'FEM-SHA-KSS-FREE-MRN',
      change_amount: -2,
      previous_stock: 12,
      new_stock: 10,
      type: 'SALE',
      retail_price: 3500,
      wholesale_price: 2200,
      discount_amount: 0,
      paid_amount_bdt: 7000,
      due_amount_bdt: 0,
      receipt_number: 'REC-100009',
      created_at: NOV_ISO,
    },
    {
      id: 'restock-ext',
      variant_id: 'var-2',
      product_id: 'prod-2',
      sku: 'FEM-SHA-KSS-FREE-MRN',
      change_amount: 10,
      previous_stock: 10,
      new_stock: 20,
      type: 'RESTOCK',
      wholesale_price: 2200,
      notes: 'Supplier batch (External fund)',
      created_at: NOV_ISO,
    },
    {
      id: 'restock-drawer',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 2,
      previous_stock: 20,
      new_stock: 22,
      type: 'RESTOCK',
      wholesale_price: 900,
      notes: 'Restock Paid from Cash Drawer (-৳1,800)',
      created_at: NOV_ISO,
    },
  ];

  const drawerTxs: DrawerTransaction[] = [
    {
      id: 'd-restock',
      type: 'EXPENSE',
      amount_bdt: 1800,
      category: 'Stock Purchase',
      notes: 'Restock Paid from Drawer: 2 pcs @ ৳900',
      recorded_by: 'Restock Intake (Cash Drawer)',
      created_at: NOV_ISO,
    },
  ];

  const sum = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28);
  const fin = computePeriodFinancials({ analyticsSummary: sum, drawerTransactions: drawerTxs, timeframe: 'this_month', referenceDate: REF_NOV_28 });

  assert.equal(sum.totalUnitsRestocked, 12);
  assert.equal(sum.restockWholesaleSpendBDT, 23800); // 10*2200 + 2*900
  assert.equal(fin.drawerExpenseBDT, 1800); // Only drawer-paid restock hits Cash Drawer
  assert.equal(fin.pureProfitBDT, 5200); // 7000 - 1800
});

test('Scenario 10: Custom date range scoping + HTML Summary Report renders Option A formulas with zero legacy POS-paid strings', () => {
  const logs: InventoryLog[] = [
    {
      id: 's10-early',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 22,
      new_stock: 21,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 900,
      discount_amount: 0,
      paid_amount_bdt: 1500,
      due_amount_bdt: 0,
      receipt_number: 'REC-100010',
      created_at: new Date(2026, 10, 5, 12, 0).toISOString(), // Outside Nov 15..25
    },
    {
      id: 's10-in',
      variant_id: 'var-2',
      product_id: 'prod-2',
      sku: 'FEM-SHA-KSS-FREE-MRN',
      change_amount: -2,
      previous_stock: 12,
      new_stock: 10,
      type: 'SALE',
      retail_price: 3500,
      wholesale_price: 2200,
      discount_amount: 500,
      paid_amount_bdt: 5000,
      due_amount_bdt: 1500,
      receipt_number: 'REC-100011',
      created_at: NOV_ISO, // Nov 20 (inside Nov 15..25)
    },
  ];
  const dues: DueRecord[] = [
    {
      id: 'due-10',
      receipt_number: 'REC-100011',
      customer_name: 'Sadia',
      product_name: 'Katan Silk Sharee',
      quantity: 2,
      total_bill_bdt: 6500,
      discount_amount_bdt: 500,
      paid_amount_bdt: 5500,
      due_amount_bdt: 1000,
      initial_due_bdt: 1500,
      status: 'PARTIAL',
      payment_method: 'BKASH',
      payments: [{ id: 'p-10', amount: 500, payment_method: 'CASH', paid_at: new Date(2026, 10, 23, 14, 0).toISOString() }],
      created_at: NOV_ISO,
      updated_at: new Date(2026, 10, 23, 14, 0).toISOString(),
    },
  ];
  const drawerTxs: DrawerTransaction[] = [
    { id: 'd10-in', type: 'INCOME', amount_bdt: 500, category: 'Due Collection', notes: 'Due #REC-100011', recorded_by: 'Owner', created_at: new Date(2026, 10, 23, 14, 0).toISOString() },
    { id: 'd10-out', type: 'EXPENSE', amount_bdt: 250, category: 'Shop Utility', notes: 'Tea & snacks', recorded_by: 'Owner', created_at: new Date(2026, 10, 24, 18, 0).toISOString() },
  ];

  const customRange = { startDate: '2026-11-15', endDate: '2026-11-25' };
  const sum = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'custom', dues, REF_NOV_28, customRange);
  const fin = computePeriodFinancials({ analyticsSummary: sum, drawerTransactions: drawerTxs, timeframe: 'custom', referenceDate: REF_NOV_28, customRange });

  assert.equal(sum.grossUnitsSold, 2);
  assert.equal(sum.totalRevenueBDT, 6500); // 7000 - 500 discount (Nov 5 excluded)
  assert.equal(fin.saleTimeDueIssuedBDT, 1500);
  assert.equal(fin.drawerIncomeBDT, 0); // Due Collection excluded from Cash Drawer
  assert.equal(fin.dueCollectedBDT, 500); // Added directly to Remaining Income
  assert.equal(fin.drawerExpenseBDT, 250);
  assert.equal(fin.pureProfitBDT, 5250); // (6500 - 1500) + 500 - 250

  const html = buildHtmlReportDocument({
    filenamePrefix: 'arshod-analytics-summary-custom',
    title: 'হিসাব নিকাশ ও সারসংক্ষেপ রিপোর্ট',
    language: 'bn',
    periodLabel: '2026-11-15 → 2026-11-25',
    orientation: 'landscape',
    summaryCards: [
      {
        label: 'বিক্রয় আয়',
        value: formatReportCurrency(sum.totalRevenueBDT, 'bn'),
        sub: `${formatReportNumber(sum.grossUnitsSold, 'bn')} পিস বিক্রি · ডিসকাউন্ট বাদে মোট বিল`,
        tone: 'dark',
      },
      {
        label: 'ড্রয়ার আয়',
        value: formatReportCurrency(fin.drawerIncomeBDT, 'bn'),
        tone: 'positive',
      },
      {
        label: 'ড্রয়ার ব্যয়',
        value: formatReportCurrency(fin.drawerExpenseBDT, 'bn'),
        tone: 'danger',
      },
      {
        label: 'অবশিষ্ট আয়',
        value: formatReportCurrency(fin.pureProfitBDT, 'bn'),
        sub: 'বিক্রয় − নতুন বাকি + ড্রয়ার আয় − ড্রয়ার ব্যয়',
        tone: 'positive',
      },
    ],
    sections: [
      {
        title: 'আর্থিক, স্টক মূল্যায়ন ও বাকি সারসংক্ষেপ',
        headers: ['সূচক / বিবরণ', 'সংখ্যা / পিস', 'টাকার পরিমাণ (৳)', 'বিস্তারিত / অতিরিক্ত তথ্য'],
        rows: [
          ['বিক্রয় আয় (ডিসকাউন্ট বাদে)', `${formatReportNumber(sum.grossUnitsSold, 'bn')} পিস`, formatReportCurrency(sum.totalRevenueBDT, 'bn'), 'ডিসকাউন্ট বাদ'],
          [
            'অবশিষ্ট আয় (বাকি ও ক্যাশ ড্রয়ার সমন্বয়ের পর)',
            '—',
            formatReportCurrency(fin.pureProfitBDT, 'bn'),
            `বিক্রয় আয় (${formatReportCurrency(sum.totalRevenueBDT, 'bn')}) − নতুন বাকি (${formatReportCurrency(fin.saleTimeDueIssuedBDT, 'bn')}) + ড্রয়ার আয় (${formatReportCurrency(fin.drawerIncomeBDT, 'bn')}) − ড্রয়ার ব্যয় (${formatReportCurrency(fin.drawerExpenseBDT, 'bn')})`,
          ],
        ],
        numericColumns: [1, 2],
        summaryRowIndices: [1],
      },
    ],
  });

  assert.equal(html.includes('নগদ/ডিজিটাল জমা'), false);
  assert.equal(html.includes('৳ ৬,৫০০'), true);
  assert.equal(html.includes('৳ ৫,২৫০'), true);
  assert.equal(html.includes('বিক্রয় − নতুন বাকি + ড্রয়ার আয় − ড্রয়ার ব্যয়'), true);
});

test('Scenario 11: #REC-801421 (৳2,500 sale with ৳1,000 due, -৳1,400 net drawer flow) under Collection vs Return Forgiveness + enrichAuditLog', () => {
  const saleLog: InventoryLog = {
    id: 'log-801421',
    variant_id: 'var-1',
    product_id: 'prod-1',
    product_name: 'Royal Jamdani Panjabi',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: -2,
    previous_stock: 22,
    new_stock: 20,
    type: 'SALE',
    retail_price: 1250,
    wholesale_price: 900,
    discount_amount: 0,
    paid_amount_bdt: 1500,
    due_amount_bdt: 1000,
    receipt_number: 'REC-801421',
    payment_method: 'CASH',
    notes: 'POS Sale #REC-801421 · Paid: ৳1,500 · Due: ৳1,000',
    created_at: NOV_ISO,
  };

  // Path A: Due sorted out by collection (+৳1,000 Drawer Income), alongside ৳2,400 Drawer Expense -> net drawer flow = -৳1,400
  const collectedDue: DueRecord = {
    id: 'due-801421-a',
    receipt_number: 'REC-801421',
    customer_name: 'Karim',
    product_name: 'Royal Jamdani Panjabi',
    quantity: 2,
    total_bill_bdt: 2500,
    paid_amount_bdt: 2500,
    due_amount_bdt: 0,
    initial_due_bdt: 1000,
    status: 'PAID',
    payment_method: 'CASH',
    payments: [{ id: 'pay-col', amount: 1000, payment_method: 'CASH', paid_at: NOV_ISO }],
    created_at: NOV_ISO,
    updated_at: NOV_ISO,
  };
  const drawerPathA: DrawerTransaction[] = [
    { id: 'da-1', type: 'INCOME', amount_bdt: 1000, category: 'Due Collection', notes: 'Due Collection #REC-801421', created_at: NOV_ISO },
    { id: 'da-2', type: 'EXPENSE', amount_bdt: 2400, category: 'Shop Utility', notes: 'Rent / Expense', created_at: NOV_ISO },
  ];

  const sumA = calculateAnalytics([saleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [collectedDue], REF_NOV_28);
  const finA = computePeriodFinancials({ analyticsSummary: sumA, drawerTransactions: drawerPathA, timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(sumA.totalRevenueBDT, 2500);
  assert.equal(finA.drawerIncomeBDT, 0);
  assert.equal(finA.netDrawerFlowBDT, -2400);
  assert.equal(finA.dueCollectedBDT, 1000);
  // True cash remaining: ৳1,500 (at sale) + ৳1,000 (collected via বাকি খাতা) - ৳2,400 (expense) = ৳100
  assert.equal(finA.pureProfitBDT, 100);

  const enrichedA = enrichAuditLog(saleLog, VARIANTS, PRODUCTS, CATEGORIES, [collectedDue], drawerPathA, [], []);
  assert.equal(enrichedA.financials.netSaleTotal, 2500);
  assert.equal(enrichedA.financials.dueAmount, 0);
  assert.equal(enrichedA.financials.saleTimeDueAmount, 1000);
  assert.equal(enrichedA.financials.collectedDueAmount, 1000);
  assert.equal(enrichedA.financials.returnWaivedDueAmount, 0);

  // Path B: Due sorted out by Return Forgiveness (1 pc returned ৳1,250 -> ৳250 cash refund + ৳1,000 due waived)
  const openDueForReturn: DueRecord = {
    ...collectedDue,
    id: 'due-801421-b',
    paid_amount_bdt: 1500,
    due_amount_bdt: 1000,
    status: 'PARTIAL',
    payments: [],
  };
  const adj = computeReturnDueAdjustment({
    dueRecord: openDueForReturn,
    returnQty: 1,
    unitBillValueBDT: 1250,
    cashRefundBDT: 250,
    nowIso: NOV_ISO,
  });
  assert.ok(adj);
  assert.equal(adj.creditAppliedBDT, 1000);
  assert.equal(adj.updatedDue.due_amount_bdt, 0);
  assert.equal(adj.updatedDue.total_bill_bdt, 1250);

  const returnLog: InventoryLog = {
    id: 'ret-801421',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: 1,
    previous_stock: 20,
    new_stock: 21,
    type: 'RESTOCK',
    is_return: true,
    return_quantity: 1,
    refund_amount_bdt: 250,
    retail_price: 1250,
    wholesale_price: 900,
    receipt_number: 'REC-801421',
    notes: 'Product Return #REC-801421 (+1 pcs) · Refunded -৳250 · Due Reduced -৳1,000',
    created_at: NOV_ISO,
  };
  const drawerPathB: DrawerTransaction[] = [
    { id: 'db-1', type: 'EXPENSE', amount_bdt: 250, category: 'Customer Refund', notes: 'Refund #REC-801421', created_at: NOV_ISO },
    { id: 'db-2', type: 'EXPENSE', amount_bdt: 1150, category: 'Shop Utility', notes: 'Expense', created_at: NOV_ISO },
  ];
  const sumB = calculateAnalytics([saleLog, returnLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [adj.updatedDue], REF_NOV_28);
  const finB = computePeriodFinancials({ analyticsSummary: sumB, drawerTransactions: drawerPathB, timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(sumB.totalRevenueBDT, 2500);
  assert.equal(sumB.dueAnalytics?.totalReturnDueWaivedBDT, 1000);
  assert.equal(sumB.dueAnalytics?.totalCollectedFromDuesBDT, 0);
  assert.equal(finB.netDrawerFlowBDT, -1400);
  // True cash remaining: ৳1,500 (at sale) - ৳1,400 (drawer outflow incl. ৳250 refund) = ৳100
  assert.equal(finB.pureProfitBDT, 100);

  // Even after return reduces linkedDue.total_bill_bdt to 1250, enrichAuditLog MUST keep original SALE row netSaleTotal = 2500!
  const enrichedB = enrichAuditLog(saleLog, VARIANTS, PRODUCTS, CATEGORIES, [adj.updatedDue], drawerPathB, [], []);
  assert.equal(enrichedB.financials.netSaleTotal, 2500);
  assert.equal(enrichedB.financials.dueAmount, 0);
  assert.equal(enrichedB.financials.saleTimeDueAmount, 1000);
  assert.equal(enrichedB.financials.returnWaivedDueAmount, 1000);
});

test('Scenario 12: reconcileDueDeletion updates SALE logs & ledgers when deleting UNPAID due, but prevents double-counting when deleting SETTLED due', () => {
  const saleLog: InventoryLog = {
    id: 'log-del-1',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: -2,
    previous_stock: 22,
    new_stock: 20,
    type: 'SALE',
    retail_price: 1250,
    wholesale_price: 900,
    discount_amount: 0,
    paid_amount_bdt: 1500,
    due_amount_bdt: 1000,
    receipt_number: 'REC-801421',
    created_at: NOV_ISO,
  };
  const specialCustomers: SpecialCustomer[] = [
    {
      id: 'sc-1',
      name: 'Karim',
      phone: '01711000000',
      transactions: [
        {
          id: 'tx-1',
          receipt_number: 'REC-801421',
          product_name: 'Royal Jamdani Panjabi',
          quantity: 2,
          total_bill_bdt: 2500,
          paid_amount_bdt: 1500,
          due_amount_bdt: 1000,
          payment_method: 'CASH',
          created_at: NOV_ISO,
        },
      ],
      created_at: NOV_ISO,
      updated_at: NOV_ISO,
    },
  ];
  const generalSales: GeneralCustomerSaleRecord[] = [
    {
      id: 'gen-1',
      receipt_number: 'REC-801421',
      customer_ref: 'Karim',
      sku: 'MAL-PAN-RJP-42-NVY',
      product_name: 'Royal Jamdani Panjabi',
      quantity: 2,
      unit_price_bdt: 1250,
      discount_amount_bdt: 0,
      total_bill_bdt: 2500,
      paid_amount_bdt: 1500,
      due_amount_bdt: 1000,
      payment_method: 'CASH',
      created_at: NOV_ISO,
    },
  ];

  // Case A: Deleting an UNPAID due (৳1,000 still open) reconciles log + ledgers so বাকি=0 and অবশিষ্ট আয় reflects full ৳2,500
  const unpaidDue: DueRecord = {
    id: 'due-open',
    receipt_number: 'REC-801421',
    customer_name: 'Karim',
    product_name: 'Royal Jamdani Panjabi',
    quantity: 2,
    total_bill_bdt: 2500,
    paid_amount_bdt: 1500,
    due_amount_bdt: 1000,
    initial_due_bdt: 1000,
    status: 'PARTIAL',
    payment_method: 'CASH',
    payments: [],
    created_at: NOV_ISO,
    updated_at: NOV_ISO,
  };
  const resOpen = reconcileDueDeletion({
    deletedDue: unpaidDue,
    logs: [saleLog],
    specialCustomers,
    generalCustomerSales: generalSales,
    nowIso: NOV_ISO,
  });
  assert.equal(resOpen.changedLogs.length, 1);
  assert.equal(resOpen.updatedLogs[0].due_amount_bdt, 0);
  assert.equal(resOpen.updatedLogs[0].paid_amount_bdt, 2500);
  assert.equal(resOpen.updatedSpecialCustomers[0].transactions[0].due_amount_bdt, 0);
  assert.equal(resOpen.updatedSpecialCustomers[0].transactions[0].paid_amount_bdt, 2500);
  assert.equal(resOpen.updatedGeneralSales[0].due_amount_bdt, 0);
  assert.equal(resOpen.updatedGeneralSales[0].paid_amount_bdt, 2500);

  const sumAfterDeleteOpen = calculateAnalytics(resOpen.updatedLogs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28);
  const finAfterDeleteOpen = computePeriodFinancials({ analyticsSummary: sumAfterDeleteOpen, drawerTransactions: [], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finAfterDeleteOpen.saleTimeDueIssuedBDT, 0);
  assert.equal(finAfterDeleteOpen.pureProfitBDT, 2500);

  // Case B: Deleting an ALREADY SETTLED due (due_amount_bdt === 0) must NOT mutate SALE log (prevents double-count!)
  const settledDue: DueRecord = {
    ...unpaidDue,
    id: 'due-settled',
    paid_amount_bdt: 2500,
    due_amount_bdt: 0,
    status: 'PAID',
  };
  const resSettled = reconcileDueDeletion({
    deletedDue: settledDue,
    logs: [saleLog],
    specialCustomers,
    generalCustomerSales: generalSales,
    nowIso: NOV_ISO,
  });
  assert.equal(resSettled.changedLogs.length, 0);
  assert.equal(resSettled.updatedLogs[0].due_amount_bdt, 1000);
  assert.equal(resSettled.updatedLogs[0].paid_amount_bdt, 1500);
});

test('Scenario 13: Real-life cash-in-hand reconciliation across historical deleted dues, missing drawer rows, normal collection, return forgiveness, and cross-month timing', () => {
  const saleLog: InventoryLog = {
    id: 'log-801421-s13',
    variant_id: 'var-1',
    product_id: 'prod-1',
    product_name: 'Royal Jamdani Panjabi',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: -2,
    previous_stock: 22,
    new_stock: 20,
    type: 'SALE',
    retail_price: 1250,
    wholesale_price: 900,
    discount_amount: 0,
    paid_amount_bdt: 2000,
    due_amount_bdt: 500,
    receipt_number: 'REC-801421',
    payment_method: 'CASH',
    notes: 'POS Sale #REC-801421 · Paid: ৳2,000 · Due: ৳500',
    created_at: NOV_ISO,
  };

  const expense1400: DrawerTransaction = {
    id: 'exp-1400',
    type: 'EXPENSE',
    amount_bdt: 1400,
    category: 'Shop Utility',
    notes: 'Daily Shop Expense',
    created_at: NOV_ISO,
  };

  // (a) Historical deleted unpaid due (#REC-801421): DueRecord deleted previously, no return, no drawer Due Collection
  // Real cash in hand = ৳2,500 - ৳1,400 = ৳1,100
  const sumA = calculateAnalytics([saleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28, undefined, [expense1400]);
  const finA = computePeriodFinancials({ analyticsSummary: sumA, drawerTransactions: [expense1400], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finA.saleTimeDueIssuedBDT, 0);
  assert.equal(finA.pureProfitBDT, 1100);

  // (b) Collected due (DueRecord paid ৳500) WITHOUT a matching Cash Drawer row (legacy / deleted drawer entry)
  // Real cash in hand = ৳2,000 + ৳500 - ৳1,400 = ৳1,100
  const collectedDue: DueRecord = {
    id: 'due-801421-s13',
    receipt_number: 'REC-801421',
    customer_name: 'Karim',
    product_name: 'Royal Jamdani Panjabi',
    quantity: 2,
    total_bill_bdt: 2500,
    paid_amount_bdt: 2500,
    due_amount_bdt: 0,
    initial_due_bdt: 500,
    status: 'PAID',
    payment_method: 'CASH',
    payments: [{ id: 'pay-500', amount: 500, payment_method: 'CASH', paid_at: NOV_ISO }],
    created_at: NOV_ISO,
    updated_at: NOV_ISO,
  };
  const sumB = calculateAnalytics([saleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [collectedDue], REF_NOV_28, undefined, [expense1400]);
  const finB = computePeriodFinancials({ analyticsSummary: sumB, drawerTransactions: [expense1400], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finB.saleTimeDueIssuedBDT, 500);
  assert.equal(finB.dueCollectedBDT, 500);
  assert.equal(finB.drawerIncomeBDT, 0);
  assert.equal(finB.pureProfitBDT, 1100);

  // (c) Even if a legacy Cash Drawer Due Collection row exists alongside DueRecord.payments:
  // Cash Drawer ignores it (drawerIncomeBDT === 0) and real cash in hand stays ৳2,000 + ৳500 - ৳1,400 = ৳1,100 (NO double-counting!)
  const drawerDueCol: DrawerTransaction = {
    id: 'inc-500',
    type: 'INCOME',
    amount_bdt: 500,
    category: 'Due Collection',
    notes: 'Due Collection #REC-801421 · Karim (Cash)',
    created_at: NOV_ISO,
  };
  const sumC1 = calculateAnalytics([saleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [collectedDue], REF_NOV_28, undefined, [drawerDueCol, expense1400]);
  const finC1 = computePeriodFinancials({ analyticsSummary: sumC1, drawerTransactions: [drawerDueCol, expense1400], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finC1.saleTimeDueIssuedBDT, 500);
  assert.equal(finC1.drawerIncomeBDT, 0);
  assert.equal(finC1.pureProfitBDT, 1100);

  // And if total expense is ৳1,900 so net drawer flow = -৳1,900:
  // Real cash in hand = ৳2,000 + ৳500 (due collected) - ৳1,900 = ৳600
  const expense1900: DrawerTransaction = { ...expense1400, id: 'exp-1900', amount_bdt: 1900 };
  const sumC2 = calculateAnalytics([saleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [collectedDue], REF_NOV_28, undefined, [drawerDueCol, expense1900]);
  const finC2 = computePeriodFinancials({ analyticsSummary: sumC2, drawerTransactions: [drawerDueCol, expense1900], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finC2.netDrawerFlowBDT, -1900);
  assert.equal(finC2.pureProfitBDT, 600);

  // (d) Deleted ALREADY-COLLECTED due with legacy Drawer row + -৳1,400 expense
  // Must still equal ৳1,100 (never double-counted as ৳1,600!)
  const sumD = calculateAnalytics([saleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28, undefined, [drawerDueCol, expense1400]);
  const finD = computePeriodFinancials({ analyticsSummary: sumD, drawerTransactions: [drawerDueCol, expense1400], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finD.drawerIncomeBDT, 0);
  assert.equal(finD.pureProfitBDT, 1100);

  // (e) Return-forgiven due (whether DueRecord is kept OR deleted) + -৳1,400 expense
  // Customer paid ৳2,000 cash, returned goods to waive ৳500 due (৳0 extra cash) -> real cash in hand = ৳2,000 - ৳1,400 = ৳600
  const returnWaivedDue: DueRecord = {
    ...collectedDue,
    id: 'due-801421-ret',
    total_bill_bdt: 2000,
    paid_amount_bdt: 2000,
    due_amount_bdt: 0,
    status: 'PAID',
    payments: [{ id: 'pay-ret', amount: 500, payment_method: 'CASH', notes: 'Return Credit Adjustment (1 pcs returned)', paid_at: NOV_ISO }],
  };
  const returnLog: InventoryLog = {
    id: 'ret-801421-s13',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    change_amount: 1,
    previous_stock: 20,
    new_stock: 21,
    type: 'RESTOCK',
    is_return: true,
    return_quantity: 1,
    refund_amount_bdt: 0,
    retail_price: 500,
    wholesale_price: 300,
    receipt_number: 'REC-801421',
    notes: 'Product Return #REC-801421 (+1 pcs) · Due Reduced -৳500',
    created_at: NOV_ISO,
  };
  const sumE1 = calculateAnalytics([saleLog, returnLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [returnWaivedDue], REF_NOV_28, undefined, [expense1400]);
  const finE1 = computePeriodFinancials({ analyticsSummary: sumE1, drawerTransactions: [expense1400], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finE1.saleTimeDueIssuedBDT, 500);
  assert.equal(finE1.pureProfitBDT, 600);

  const sumE2 = calculateAnalytics([saleLog, returnLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [], REF_NOV_28, undefined, [expense1400]);
  const finE2 = computePeriodFinancials({ analyticsSummary: sumE2, drawerTransactions: [expense1400], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finE2.saleTimeDueIssuedBDT, 500);
  assert.equal(finE2.pureProfitBDT, 600);

  // (f) Cross-month sale (Oct) + collected in Nov with Drawer entry -> Oct = ৳2,000, Nov = +৳500, This Year = ৳2,500
  const octSaleLog: InventoryLog = { ...saleLog, id: 'log-oct-s13', receipt_number: 'REC-OCT-500', created_at: OCT_ISO };
  const octDueCollectedInNov: DueRecord = {
    ...collectedDue,
    id: 'due-oct-s13',
    receipt_number: 'REC-OCT-500',
    payments: [{ id: 'pay-nov', amount: 500, payment_method: 'CASH', paid_at: NOV_ISO }],
    created_at: OCT_ISO,
    updated_at: NOV_ISO,
  };
  const novDrawerCol: DrawerTransaction = {
    id: 'inc-oct-nov',
    type: 'INCOME',
    amount_bdt: 500,
    category: 'Due Collection',
    notes: 'Due Collection #REC-OCT-500 · Karim (Cash)',
    created_at: NOV_ISO,
  };

  const sumOct = calculateAnalytics([octSaleLog], VARIANTS, PRODUCTS, CATEGORIES, 'last_month', [octDueCollectedInNov], REF_NOV_28, undefined, [novDrawerCol]);
  const finOct = computePeriodFinancials({ analyticsSummary: sumOct, drawerTransactions: [novDrawerCol], timeframe: 'last_month', referenceDate: REF_NOV_28 });
  assert.equal(finOct.pureProfitBDT, 2000);

  const sumNov = calculateAnalytics([octSaleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_month', [octDueCollectedInNov], REF_NOV_28, undefined, [novDrawerCol]);
  const finNov = computePeriodFinancials({ analyticsSummary: sumNov, drawerTransactions: [novDrawerCol], timeframe: 'this_month', referenceDate: REF_NOV_28 });
  assert.equal(finNov.pureProfitBDT, 500);

  const sumYear = calculateAnalytics([octSaleLog], VARIANTS, PRODUCTS, CATEGORIES, 'this_year', [octDueCollectedInNov], REF_NOV_28, undefined, [novDrawerCol]);
  const finYear = computePeriodFinancials({ analyticsSummary: sumYear, drawerTransactions: [novDrawerCol], timeframe: 'this_year', referenceDate: REF_NOV_28 });
  assert.equal(finYear.pureProfitBDT, 2500);
});

test('Scenario 14: Live store sequence (৳3,500 sales, ৳1,000 settled dues = ৳700 collected + ৳300 return waived, -৳1,600 expense) shows ৳0 unpaid due and exact ৳1,600 real cash', () => {
  const NOV_29 = new Date(2026, 10, 29, 12, 0, 0);
  const NOV_29_ISO = NOV_29.toISOString();

  const logs: InventoryLog[] = [
    // #REC-801421 (test 1): ৳1,500 - ৳500 disc = ৳1,000 bill (Paid ৳500, Due ৳500)
    {
      id: 'l-801421',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'ARSHOD-TEST-S',
      change_amount: -1,
      previous_stock: 1,
      new_stock: 0,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 500,
      discount_amount: 500,
      paid_amount_bdt: 500,
      due_amount_bdt: 500,
      receipt_number: 'REC-801421',
      notes: 'POS Scanner #REC-801421 · Paid: ৳500 · Due: ৳500 · Customer: test 1',
      created_at: NOV_29_ISO,
    },
    // Return #REC-801421: Refunded ৳700 cash (500 + 200), waived remaining ৳300 due
    {
      id: 'l-801421-ret',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'ARSHOD-TEST-S',
      change_amount: 1,
      previous_stock: 0,
      new_stock: 1,
      type: 'RESTOCK',
      is_return: true,
      return_quantity: 1,
      refund_amount_bdt: 700,
      retail_price: 1500,
      wholesale_price: 500,
      receipt_number: 'REC-801421',
      notes: 'Product Return for Bill #REC-801421 (+1 pcs) · Refunded -৳700 from Cash Drawer',
      created_at: NOV_29_ISO,
    },
    // #REC-297286: Full cash ৳1,500
    {
      id: 'l-297286',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'ARSHOD-TEST-M',
      change_amount: -1,
      previous_stock: 2,
      new_stock: 1,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 500,
      discount_amount: 0,
      paid_amount_bdt: 1500,
      due_amount_bdt: 0,
      receipt_number: 'REC-297286',
      notes: 'Catalog POS #REC-297286 · Cash · Net: ৳1,500',
      created_at: NOV_29_ISO,
    },
    // #REC-743252 (test 2): ৳1,500 - ৳500 disc = ৳1,000 bill (Paid ৳500, Due ৳500 -> paid 200 + 300)
    {
      id: 'l-743252',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'ARSHOD-TEST-M',
      change_amount: -1,
      previous_stock: 1,
      new_stock: 0,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 500,
      discount_amount: 500,
      paid_amount_bdt: 500,
      due_amount_bdt: 500,
      receipt_number: 'REC-743252',
      notes: 'POS Scanner #REC-743252 · Paid: ৳500 · Due: ৳500 · Customer: test 2',
      created_at: NOV_29_ISO,
    },
  ];

  const dues: DueRecord[] = [
    {
      id: 'due-test-1',
      receipt_number: 'REC-801421',
      customer_name: 'test 1',
      product_name: 'test product',
      quantity: 1,
      total_bill_bdt: 0,
      paid_amount_bdt: 0,
      due_amount_bdt: 0,
      initial_due_bdt: 200,
      status: 'PAID',
      payment_method: 'CASH',
      payments: [
        { id: 'p1', amount: 200, payment_method: 'CASH', paid_at: NOV_29_ISO },
        { id: 'p2', amount: 300, payment_method: 'CASH', notes: 'Return Credit Adjustment (-1 pc)', paid_at: NOV_29_ISO },
      ],
      created_at: NOV_29_ISO,
      updated_at: NOV_29_ISO,
    },
    {
      id: 'due-test-2',
      receipt_number: 'REC-743252',
      customer_name: 'test 2',
      product_name: 'test product',
      quantity: 1,
      total_bill_bdt: 1000,
      paid_amount_bdt: 1000,
      due_amount_bdt: 0,
      initial_due_bdt: 500,
      status: 'PAID',
      payment_method: 'CASH',
      payments: [
        { id: 'p3', amount: 200, payment_method: 'CASH', paid_at: NOV_29_ISO },
        { id: 'p4', amount: 300, payment_method: 'CASH', paid_at: NOV_29_ISO },
      ],
      created_at: NOV_29_ISO,
      updated_at: NOV_29_ISO,
    },
  ];

  const drawer: DrawerTransaction[] = [
    { id: 'd1', type: 'INCOME', amount_bdt: 200, category: 'Due Collection', notes: 'Due Collection #REC-801421 · test 1 (Cash)', created_at: NOV_29_ISO },
    { id: 'd2', type: 'EXPENSE', amount_bdt: 700, category: 'Customer Refund', notes: 'Product Return Refund: Bill #REC-801421', created_at: NOV_29_ISO },
    { id: 'd3', type: 'EXPENSE', amount_bdt: 900, category: 'Stock Purchase', notes: 'Restock Paid from Drawer', created_at: NOV_29_ISO },
    { id: 'd4', type: 'INCOME', amount_bdt: 200, category: 'Due Collection', notes: 'Due Collection #REC-743252 · test 2 (Cash)', created_at: NOV_29_ISO },
    { id: 'd5', type: 'INCOME', amount_bdt: 300, category: 'Due Collection', notes: 'Due Collection #REC-743252 · test 2 (Cash)', created_at: NOV_29_ISO },
  ];

  const summary = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'today', dues, NOV_29, undefined, drawer);
  const fin = computePeriodFinancials({ analyticsSummary: summary, drawerTransactions: drawer, timeframe: 'today', referenceDate: NOV_29 });

  assert.equal(summary.totalRevenueBDT, 3500);
  // Return Refunds card shows actual cash refunded AFTER বাকি মওকুফ (৳700 cash refunded, ৳300 due waived — NOT ৳1,000!)
  assert.equal(summary.totalReturnRefundedBDT, 700);
  assert.equal(summary.dueAnalytics?.totalReturnDueWaivedBDT, 300);
  assert.equal(fin.periodUnpaidDueBDT, 0);
  assert.equal(fin.samePeriodDueCollectedBDT, 700);
  assert.equal(fin.samePeriodReturnDueWaivedBDT, 300);
  assert.equal(fin.extraDrawerIncomeBDT, 0);
  assert.equal(fin.drawerExpenseBDT, 1600);
  // Real-life cash in box: (500 + 200 - 700) + 1500 + (500 + 200 + 300) - 900 = 1600
  assert.equal(fin.pureProfitBDT, 1600);
  // Mathematical identity check
  assert.equal(
    fin.salesRevenueBDT - fin.periodUnpaidDueBDT - fin.samePeriodReturnDueWaivedBDT + fin.extraDrawerIncomeBDT - fin.drawerExpenseBDT,
    fin.pureProfitBDT
  );

  const formulaEn = formatRemainingIncomeFormula(fin, 'en', n => `৳${n.toLocaleString('en-US')}`);
  assert.equal(formulaEn.includes('Unpaid due'), false);
  assert.equal(formulaEn.includes('New due'), false);
  assert.equal(formulaEn, 'Sales ৳3,500 − Return due waived ৳300 − Drawer expense ৳1,600 (৳700 due collected incl. in Sales)');

  const compactEn = formatCompactRemainingIncomeSubtext(fin, 'en', n => `৳${n.toLocaleString('en-US')}`);
  assert.equal(compactEn.includes('Unpaid due'), false);
  assert.equal(compactEn.includes('Drawer out'), false);
  assert.equal(compactEn, 'Return waived: -৳300');
});

test('Scenario 15: Sold Stock Wholesale Value deducts original SALE wholesale cost on returns (not later-edited variant price) and is order-independent', () => {
  const NOV_29 = new Date(2026, 10, 29, 12, 0, 0);
  const NOV_29_ISO = NOV_29.toISOString();

  // Newest-first log order (exact Firestore/state order):
  // 1) Sale M @ ৳500 wh, 2) Sale M @ ৳500 wh, 3) Return S (#REC-801421) logged with edited wh ৳900, 4) Original Sale S (#REC-801421) @ ৳500 wh
  const newestFirstLogs: InventoryLog[] = [
    {
      id: 's-m2',
      variant_id: 'var-2',
      product_id: 'prod-2',
      sku: 'ARSHOD-TEST-M',
      change_amount: -1,
      previous_stock: 1,
      new_stock: 0,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 500,
      receipt_number: 'REC-743252',
      created_at: NOV_29_ISO,
    },
    {
      id: 's-m1',
      variant_id: 'var-2',
      product_id: 'prod-2',
      sku: 'ARSHOD-TEST-M',
      change_amount: -1,
      previous_stock: 2,
      new_stock: 1,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 500,
      receipt_number: 'REC-297286',
      created_at: NOV_29_ISO,
    },
    {
      id: 'r-s1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'ARSHOD-TEST-S',
      change_amount: 1,
      previous_stock: 0,
      new_stock: 1,
      type: 'RESTOCK',
      is_return: true,
      return_quantity: 1,
      refund_amount_bdt: 700,
      retail_price: 1500,
      wholesale_price: 900, // Later-edited variant wholesale price!
      receipt_number: 'REC-801421',
      notes: 'Product Return for Bill #REC-801421 (+1 pcs) · Refunded -৳700',
      created_at: NOV_29_ISO,
    },
    {
      id: 's-s1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'ARSHOD-TEST-S',
      change_amount: -1,
      previous_stock: 1,
      new_stock: 0,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 500, // Original sale wholesale cost!
      receipt_number: 'REC-801421',
      created_at: NOV_29_ISO,
    },
  ];

  // Net sold = 2 pcs @ ৳500 = ৳1,000 (NOT ৳600 from deducting ৳900!)
  const sum = calculateAnalytics(newestFirstLogs, VARIANTS, PRODUCTS, CATEGORIES, 'today', [], NOV_29);
  assert.equal(sum.totalUnitsSold, 2);
  assert.equal(sum.soldWholesaleValuationBDT, 1000);

  // Single sale + return in newest-first order (return comes BEFORE sale in array) -> must equal ৳0 (NOT ৳500!)
  const singleReturnFirst = [newestFirstLogs[2], newestFirstLogs[3]];
  const sumZero = calculateAnalytics(singleReturnFirst, VARIANTS, PRODUCTS, CATEGORIES, 'today', [], NOV_29);
  assert.equal(sumZero.totalUnitsSold, 0);
  assert.equal(sumZero.soldWholesaleValuationBDT, 0);
});

test('Scenario 16: Summary HTML Report Remaining Income formula follows Option A cleanly without double-subtracting return refunds', () => {
  // Live store case: Sales ৳4,700, Return Due Waived ৳300, Drawer Expense ৳1,600 (incl. ৳700 cash refund), Remaining Income ৳2,800
  const bnLive = formatSummaryReportRemainingIncomeNote(
    {
      salesRevenueBDT: 4700,
      periodUnpaidDueBDT: 0,
      samePeriodReturnDueWaivedBDT: 300,
      drawerIncomeBDT: 0,
      drawerExpenseBDT: 1600,
      pureProfitBDT: 2800,
    },
    'bn',
    amt => formatReportCurrency(amt, 'bn')
  );
  assert.equal(bnLive, 'বিক্রয় ৳ ৪,৭০০ − রিটার্নে বাকি মওকুফ ৳ ৩০০ − ড্রয়ার ব্যয় ৳ ১,৬০০');

  // Positive net drawer case: Sales ৳5,000, Drawer Income ৳300, Drawer Expense ৳0 -> Remaining Income ৳5,300
  const bnPos = formatSummaryReportRemainingIncomeNote(
    {
      salesRevenueBDT: 5000,
      periodUnpaidDueBDT: 0,
      samePeriodReturnDueWaivedBDT: 0,
      drawerIncomeBDT: 300,
      drawerExpenseBDT: 0,
      pureProfitBDT: 5300,
    },
    'bn',
    amt => formatReportCurrency(amt, 'bn')
  );
  assert.equal(bnPos, 'বিক্রয় ৳ ৫,০০০ + ড্রয়ার আয় ৳ ৩০০');

  // Mixed case: Sales ৳6,500, Unpaid Due ৳1,000, Drawer Expense ৳750 (incl. ৳500 cash refund + ৳250 shop expense) -> Remaining Income ৳4,750
  const enMixed = formatSummaryReportRemainingIncomeNote(
    {
      salesRevenueBDT: 6500,
      periodUnpaidDueBDT: 1000,
      samePeriodReturnDueWaivedBDT: 0,
      drawerIncomeBDT: 0,
      drawerExpenseBDT: 750,
      pureProfitBDT: 4750,
    },
    'en',
    amt => formatReportCurrency(amt, 'en')
  );
  assert.equal(enMixed, 'Sales ৳ 6,500 − Unpaid due ৳ 1,000 − Drawer expense ৳ 750');
});

test('Scenario 17: Option A all-in-one monthly example (discount, same-month due collection, prior-month due collection, return with বাকি মওকুফ + cash refund, drawer income & expense)', () => {
  const NOV_20_ISO = new Date(2026, 10, 20, 12, 0, 0).toISOString();
  const DEC_03 = new Date(2026, 11, 3, 18, 0, 0);
  const DEC_01_ISO = new Date(2026, 11, 1, 11, 0, 0).toISOString();
  const DEC_02_ISO = new Date(2026, 11, 2, 14, 0, 0).toISOString();
  const DEC_03_ISO = new Date(2026, 11, 3, 15, 0, 0).toISOString();

  const logs: InventoryLog[] = [
    // Sale 1: ৳5,500 gross - ৳500 discount = ৳5,000 full cash
    {
      id: 's17-sale-1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 20,
      new_stock: 19,
      type: 'SALE',
      retail_price: 5500,
      wholesale_price: 3000,
      discount_amount: 500,
      paid_amount_bdt: 5000,
      due_amount_bdt: 0,
      receipt_number: 'REC-170001',
      created_at: DEC_01_ISO,
    },
    // Sale 2: ৳3,000 (Paid ৳1,000, Due ৳2,000 -> later paid ৳800 in Dec -> unpaid ৳1,200)
    {
      id: 's17-sale-2',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 19,
      new_stock: 18,
      type: 'SALE',
      retail_price: 3000,
      wholesale_price: 1800,
      discount_amount: 0,
      paid_amount_bdt: 1000,
      due_amount_bdt: 2000,
      receipt_number: 'REC-170002',
      created_at: DEC_01_ISO,
    },
    // Sale 3: ৳2,000 (Paid ৳600, Due ৳1,400 -> returned in Dec: ৳1,400 বাকি মওকুফ + ৳600 cash refunded)
    {
      id: 's17-sale-3',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 18,
      new_stock: 17,
      type: 'SALE',
      retail_price: 2000,
      wholesale_price: 1200,
      discount_amount: 0,
      paid_amount_bdt: 600,
      due_amount_bdt: 1400,
      receipt_number: 'REC-170003',
      created_at: DEC_02_ISO,
    },
    {
      id: 's17-ret-3',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 1,
      previous_stock: 17,
      new_stock: 18,
      type: 'RESTOCK',
      is_return: true,
      return_quantity: 1,
      refund_amount_bdt: 600,
      retail_price: 2000,
      wholesale_price: 1200,
      receipt_number: 'REC-170003',
      notes: 'পণ্য রিটার্ন (বিল #REC-170003) (+1 পিস) · ক্যাশ ড্রয়ার থেকে ফেরত -৳600 · বাকি মওকুফ -৳1,400',
      created_at: DEC_03_ISO,
    },
  ];

  const dues: DueRecord[] = [
    // Prior-month due from Nov, ৳1,000 collected in Dec
    {
      id: 's17-due-prev',
      receipt_number: 'REC-169999',
      customer_name: 'Prior Customer',
      product_name: 'Panjabi',
      quantity: 1,
      total_bill_bdt: 2000,
      paid_amount_bdt: 2000,
      due_amount_bdt: 0,
      initial_due_bdt: 1000,
      status: 'PAID',
      payment_method: 'CASH',
      payments: [{ id: 'p-prev', amount: 1000, payment_method: 'CASH', paid_at: DEC_02_ISO }],
      created_at: NOV_20_ISO,
      updated_at: DEC_02_ISO,
    },
    // Sale 2 due: ৳2,000 initial, ৳800 collected in Dec -> ৳1,200 open
    {
      id: 's17-due-2',
      receipt_number: 'REC-170002',
      customer_name: 'Customer Two',
      product_name: 'Panjabi',
      quantity: 1,
      total_bill_bdt: 3000,
      paid_amount_bdt: 1800,
      due_amount_bdt: 1200,
      initial_due_bdt: 2000,
      status: 'PARTIAL',
      payment_method: 'CASH',
      payments: [{ id: 'p-2', amount: 800, payment_method: 'CASH', paid_at: DEC_02_ISO }],
      created_at: DEC_01_ISO,
      updated_at: DEC_02_ISO,
    },
    // Sale 3 due: ৳1,400 waived on return + ৳600 refunded
    {
      id: 's17-due-3',
      receipt_number: 'REC-170003',
      customer_name: 'Customer Three',
      product_name: 'Panjabi',
      quantity: 1,
      total_bill_bdt: 0,
      paid_amount_bdt: 0,
      due_amount_bdt: 0,
      initial_due_bdt: 1400,
      status: 'PAID',
      payment_method: 'CASH',
      payments: [
        {
          id: 'p-3-waive',
          amount: 1400,
          payment_method: 'CASH',
          notes: 'Return Credit Adjustment (1 pcs returned)',
          paid_at: DEC_03_ISO,
        },
      ],
      created_at: DEC_02_ISO,
      updated_at: DEC_03_ISO,
    },
  ];

  const drawer: DrawerTransaction[] = [
    { id: 's17-drw-1', type: 'INCOME', amount_bdt: 500, category: 'Tailoring', notes: 'Alteration fee', created_at: DEC_02_ISO },
    { id: 's17-drw-2', type: 'EXPENSE', amount_bdt: 600, category: 'Customer Refund', notes: 'Product Return Refund: Bill #REC-170003', created_at: DEC_03_ISO },
    { id: 's17-drw-3', type: 'EXPENSE', amount_bdt: 400, category: 'Packaging', notes: 'Bags & tea', created_at: DEC_03_ISO },
  ];

  const summary = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'this_month', dues, DEC_03, undefined, drawer);
  const fin = computePeriodFinancials({ analyticsSummary: summary, drawerTransactions: drawer, timeframe: 'this_month', referenceDate: DEC_03 });

  // Sales Revenue (after ৳500 discount) = 5,000 + 3,000 + 2,000 = 10,000
  assert.equal(summary.totalRevenueBDT, 10000);
  // Return Refunds card = strictly actual cash refunded after বাকি মওকুফ = ৳600 (NOT ৳2,000!)
  assert.equal(summary.totalReturnRefundedBDT, 600);
  assert.equal(summary.dueAnalytics?.totalReturnDueWaivedBDT, 1400);
  assert.equal(summary.dueAnalytics?.totalOutstandingDueBDT, 1200);
  assert.equal(summary.dueAnalytics?.totalCollectedFromDuesBDT, 1800); // 800 same-month + 1000 prior-month
  assert.equal(fin.periodUnpaidDueBDT, 1200);
  assert.equal(fin.samePeriodReturnDueWaivedBDT, 1400);
  assert.equal(fin.samePeriodDueCollectedBDT, 800);
  assert.equal(fin.priorPeriodDueCollectedBDT, 1000);
  assert.equal(fin.drawerIncomeBDT, 500);
  assert.equal(fin.drawerExpenseBDT, 1000); // 600 cash refund + 400 shop expense
  // Option A exact reconciliation: 10,000 - 1,200 - 1,400 + 1,000 + (500 - 1,000) = 7,900
  assert.equal(fin.pureProfitBDT, 7900);
  assert.equal(
    fin.salesRevenueBDT -
      fin.periodUnpaidDueBDT -
      fin.samePeriodReturnDueWaivedBDT +
      fin.priorPeriodDueCollectedBDT +
      (fin.drawerIncomeBDT - fin.drawerExpenseBDT),
    7900
  );
});




