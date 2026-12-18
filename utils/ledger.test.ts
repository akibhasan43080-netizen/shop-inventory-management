import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDueCustomerContactPatch,
  buildGeneralSaleCustomerContactPatch,
  computePeriodFinancials,
  computeReturnDueAdjustment,
  computeReturnRefundBounds,
  computeSpecialCustomerLedger,
  extractEditableCustomerContact,
  formatSummaryReportRemainingIncomeNote,
  getReturnLogQuantity,
  getStaffDrawerExpenses,
  isDueCollectionDrawerTransaction,
  isNonCatalogSaleDrawerAdvanceTransaction,
  isReturnCreditPaymentEntry,
  isReturnInventoryLog,
  isStaffRecordedDrawerExpense,
  normalizePhoneDigits,
  normalizeReceiptCode,
} from './ledger';
import { computeCashDrawerBalance } from './cashRegister';
import { computeStaffDrawerExpenseStats } from './staffDrawerReport';
import { calculateAnalytics } from './analytics';
import { validateReturnAgainstBill } from './securityGuards';
import { runGlobalSearch } from './globalSearch';
import {
  Category,
  DrawerTransaction,
  DueRecord,
  InventoryLog,
  Product,
  SpecialCustomer,
  Variant,
} from '../types/inventory';

const NOW_ISO = new Date().toISOString();

const SAMPLE_CATEGORIES: Category[] = [
  { id: 'cat-panjabi', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE' },
];

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'prod-1',
    name: 'Royal Jamdani Panjabi',
    design_code: 'RJP',
    parent_category: 'MALE',
    category_id: 'cat-panjabi',
    base_price: 2000,
    wholesale_price: 1200,
    description: 'Handloom Panjabi',
    created_at: NOW_ISO,
  },
];

const SAMPLE_VARIANTS: Variant[] = [
  {
    id: 'var-1',
    product_id: 'prod-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    size: '42',
    color: 'Navy',
    price: 2000,
    wholesale_price: 1200,
    stock_quantity: 10,
    min_stock_alert: 3,
    created_at: NOW_ISO,
  },
];

test('Full or partial due sale never inflates Pure Profit; subsequent due collection enters cash drawer cleanly with zero double-counting', () => {
  const logs: InventoryLog[] = [
    {
      id: 'log-sale-due',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      product_name: 'Royal Jamdani Panjabi',
      change_amount: -1,
      previous_stock: 11,
      new_stock: 10,
      type: 'SALE',
      retail_price: 2000,
      wholesale_price: 1200,
      discount_amount: 0,
      receipt_number: 'REC-100001',
      payment_method: 'CASH',
      paid_amount_bdt: 500,
      due_amount_bdt: 1500,
      notes: 'POS Sale · Receipt #REC-100001 · Paid: ৳500 · Due: ৳1500',
      created_at: NOW_ISO,
    },
  ];

  const dues: DueRecord[] = [
    {
      id: 'due-1',
      receipt_number: 'REC-100001',
      customer_name: 'Rahim Uddin',
      customer_phone: '01711000001',
      variant_id: 'var-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      product_name: 'Royal Jamdani Panjabi',
      quantity: 1,
      total_bill_bdt: 2000,
      discount_amount_bdt: 0,
      paid_amount_bdt: 500,
      due_amount_bdt: 1500,
      initial_due_bdt: 1500,
      status: 'PARTIAL',
      payment_method: 'CASH',
      payments: [],
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
  ];

  // Before collecting due: revenue (after discount) is ৳2,000, sale-time due is ৳1,500, remaining income is ৳500
  const summaryBefore = calculateAnalytics(logs, SAMPLE_VARIANTS, SAMPLE_PRODUCTS, SAMPLE_CATEGORIES, 'today', dues);
  assert.equal(summaryBefore.totalRevenueBDT, 2000);
  assert.equal(summaryBefore.saleTimeDueIssuedBDT, 1500);
  assert.equal(summaryBefore.posImmediatePaidBDT, 500);

  const finBefore = computePeriodFinancials({
    analyticsSummary: summaryBefore,
    drawerTransactions: [],
    timeframe: 'today',
  });
  assert.equal(finBefore.saleTimeDueIssuedBDT, 1500);
  assert.equal(finBefore.pureProfitBDT, 500);

  // After collecting ৳1,000 due via Due/Customer Ledger: (2000 - 1500) + 1000 = ৳1,500 directly in অবশিষ্ট আয়, ৳0 in Cash Drawer
  const duesAfter: DueRecord[] = [
    {
      ...dues[0],
      paid_amount_bdt: 1500,
      due_amount_bdt: 500,
      status: 'PARTIAL',
      payments: [
        {
          id: 'pay-due-1000',
          amount: 1000,
          payment_method: 'CASH',
          notes: 'Collected via বাকি খাতা',
          paid_at: NOW_ISO,
        },
      ],
      updated_at: NOW_ISO,
    },
  ];
  const summaryAfter = calculateAnalytics(logs, SAMPLE_VARIANTS, SAMPLE_PRODUCTS, SAMPLE_CATEGORIES, 'today', duesAfter);
  const finAfter = computePeriodFinancials({
    analyticsSummary: summaryAfter,
    drawerTransactions: [],
    timeframe: 'today',
  });
  assert.equal(finAfter.pureProfitBDT, 1500);
  assert.equal(finAfter.dueCollectedBDT, 1000);
  assert.equal(finAfter.drawerIncomeBDT, 0);
});

test('Option A sales revenue & cash-drawer reconciliation: ৳1,500 sale with ৳500 discount & ৳500 due across collection & returns', () => {
  const logs: InventoryLog[] = [
    {
      id: 'log-opt-a-1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 10,
      new_stock: 9,
      type: 'SALE',
      retail_price: 1500,
      wholesale_price: 900,
      discount_amount: 500,
      receipt_number: 'REC-300001',
      paid_amount_bdt: 500,
      due_amount_bdt: 500,
      notes: 'POS Sale · Receipt #REC-300001 · Due: ৳500',
      created_at: NOW_ISO,
    },
  ];
  const dues: DueRecord[] = [
    {
      id: 'due-opt-a-1',
      receipt_number: 'REC-300001',
      customer_name: 'Karim',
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
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
  ];

  // 1) At time of sale: Sales Revenue shows ৳1,000 (1500 - 500), Remaining Income = (1000 - 500) = ৳500
  const s1 = calculateAnalytics(logs, SAMPLE_VARIANTS, SAMPLE_PRODUCTS, SAMPLE_CATEGORIES, 'today', dues);
  assert.equal(s1.totalRevenueBDT, 1000);
  assert.equal(s1.totalDiscountGivenBDT, 500);
  assert.equal(s1.saleTimeDueIssuedBDT, 500);
  const f1 = computePeriodFinancials({ analyticsSummary: s1, drawerTransactions: [], timeframe: 'today' });
  assert.equal(f1.pureProfitBDT, 500);

  // 2) After collecting the ৳500 due via Due Tracker: Remaining Income = (1000 - 500) + 500 = ৳1,000, Drawer Income = ৳0
  const duesSettled: DueRecord[] = [
    {
      ...dues[0],
      paid_amount_bdt: 1000,
      due_amount_bdt: 0,
      status: 'PAID',
      payments: [
        {
          id: 'pay-opt-a-500',
          amount: 500,
          payment_method: 'CASH',
          notes: 'Full payment collected',
          paid_at: NOW_ISO,
        },
      ],
      updated_at: NOW_ISO,
    },
  ];
  const s2 = calculateAnalytics(logs, SAMPLE_VARIANTS, SAMPLE_PRODUCTS, SAMPLE_CATEGORIES, 'today', duesSettled);
  const f2 = computePeriodFinancials({
    analyticsSummary: s2,
    drawerTransactions: [],
    timeframe: 'today',
  });
  assert.equal(f2.pureProfitBDT, 1000);
  assert.equal(f2.dueCollectedBDT, 500);
  assert.equal(f2.drawerIncomeBDT, 0);

  // 3) If returned for ৳500 cash refund + ৳500 due waiver: Sales Revenue stays ৳1,000, Remaining Income = (1000 - 500) - 500 = ৳0
  const logsReturned: InventoryLog[] = [
    ...logs,
    {
      id: 'log-opt-a-ret',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 1,
      previous_stock: 9,
      new_stock: 10,
      type: 'RESTOCK',
      is_return: true,
      is_defected: false,
      return_quantity: 1,
      refund_amount_bdt: 500,
      retail_price: 1000,
      wholesale_price: 900,
      receipt_number: 'REC-300001',
      notes: 'Product Return for Bill #REC-300001 (+1 pcs) · Refunded -৳500 · Due Reduced -৳500',
      created_at: NOW_ISO,
    },
  ];
  const s3 = calculateAnalytics(logsReturned, SAMPLE_VARIANTS, SAMPLE_PRODUCTS, SAMPLE_CATEGORIES, 'today', dues);
  assert.equal(s3.totalRevenueBDT, 1000);
  assert.equal(s3.saleTimeDueIssuedBDT, 500);
  const f3 = computePeriodFinancials({
    analyticsSummary: s3,
    drawerTransactions: [
      {
        id: 'dtx-opt-a-refund',
        type: 'EXPENSE',
        amount_bdt: 500,
        category: 'Customer Refund',
        notes: 'Product Return Refund: Bill #REC-300001',
        recorded_by: 'Owner',
        created_at: NOW_ISO,
      },
    ],
    timeframe: 'today',
  });
  assert.equal(f3.pureProfitBDT, 0);
});

test('Resellable returns vs defected returns: never counted as restocks, defected keeps wholesale cost loss, and cash drawer refund nets Remaining Income', () => {
  const logs: InventoryLog[] = [
    {
      id: 'log-s1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -2,
      previous_stock: 12,
      new_stock: 10,
      type: 'SALE',
      retail_price: 2000,
      wholesale_price: 1200,
      discount_amount: 0,
      receipt_number: 'REC-200001',
      paid_amount_bdt: 4000,
      due_amount_bdt: 0,
      notes: 'POS Sale · Receipt #REC-200001',
      created_at: NOW_ISO,
    },
    // 1 pc resellable return -> restores COGS & deducts netSalesAfterReturnsBDT, while totalRevenueBDT keeps discount-only gross sales
    {
      id: 'log-r1',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 1,
      previous_stock: 10,
      new_stock: 11,
      type: 'RESTOCK',
      is_return: true,
      is_defected: false,
      return_quantity: 1,
      refund_amount_bdt: 2000,
      retail_price: 2000,
      wholesale_price: 1200,
      receipt_number: 'REC-200001',
      notes: 'Product Return · Bill #REC-200001 · Returned 1 pcs',
      created_at: NOW_ISO,
    },
  ];

  const summaryAfterResellable = calculateAnalytics(logs, SAMPLE_VARIANTS, SAMPLE_PRODUCTS, SAMPLE_CATEGORIES, 'today', []);
  assert.equal(summaryAfterResellable.grossUnitsSold, 2);
  assert.equal(summaryAfterResellable.totalUnitsSold, 1);
  assert.equal(summaryAfterResellable.totalUnitsReturned, 1);
  assert.equal(summaryAfterResellable.totalUnitsRestocked, 0);
  assert.equal(summaryAfterResellable.totalRevenueBDT, 4000);
  assert.equal(summaryAfterResellable.netSalesAfterReturnsBDT, 2000);
  assert.equal(summaryAfterResellable.soldWholesaleValuationBDT, 1200);

  // Now 2nd pc returned as DEFECTED (change_amount === 0, sellable stock unchanged, wholesale cost NOT restored)
  const logsWithDefected: InventoryLog[] = [
    ...logs,
    {
      id: 'log-r2-defected',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 0,
      previous_stock: 11,
      new_stock: 11,
      type: 'RESTOCK',
      is_return: true,
      is_defected: true,
      return_quantity: 1,
      refund_amount_bdt: 2000,
      retail_price: 2000,
      wholesale_price: 1200,
      receipt_number: 'REC-200001',
      notes: 'Product Return · Bill #REC-200001 · Defected Quarantine 1 pcs',
      created_at: NOW_ISO,
    },
  ];

  const summaryAfterDefected = calculateAnalytics(
    logsWithDefected,
    SAMPLE_VARIANTS,
    SAMPLE_PRODUCTS,
    SAMPLE_CATEGORIES,
    'today',
    []
  );
  assert.equal(summaryAfterDefected.totalUnitsSold, 0);
  assert.equal(summaryAfterDefected.totalUnitsReturned, 2);
  assert.equal(summaryAfterDefected.totalUnitsRestocked, 0);
  assert.equal(summaryAfterDefected.totalRevenueBDT, 4000);
  assert.equal(summaryAfterDefected.netSalesAfterReturnsBDT, 0);
  // Defected piece remains an absorbed wholesale cost loss (৳1,200)
  assert.equal(summaryAfterDefected.soldWholesaleValuationBDT, 1200);

  // When both returns are refunded from Cash Drawer, Remaining Income reaches ৳0
  const finAfterRefunds = computePeriodFinancials({
    analyticsSummary: summaryAfterDefected,
    drawerTransactions: [
      {
        id: 'dtx-ref-1',
        type: 'EXPENSE',
        amount_bdt: 2000,
        category: 'Customer Refund',
        notes: 'Refund 1',
        recorded_by: 'Owner',
        created_at: NOW_ISO,
      },
      {
        id: 'dtx-ref-2',
        type: 'EXPENSE',
        amount_bdt: 2000,
        category: 'Customer Refund',
        notes: 'Refund 2',
        recorded_by: 'Owner',
        created_at: NOW_ISO,
      },
    ],
    timeframe: 'today',
  });
  assert.equal(finAfterRefunds.pureProfitBDT, 0);
});

test('Anti-double-return security guard blocks returning again after a defected return with change_amount === 0', () => {
  const logs: InventoryLog[] = [
    {
      id: 'log-s-def',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: -1,
      previous_stock: 10,
      new_stock: 9,
      type: 'SALE',
      retail_price: 2000,
      receipt_number: 'REC-555555',
      notes: 'POS Sale · Receipt #REC-555555',
      created_at: NOW_ISO,
    },
    {
      id: 'log-ret-def',
      variant_id: 'var-1',
      product_id: 'prod-1',
      sku: 'MAL-PAN-RJP-42-NVY',
      change_amount: 0,
      previous_stock: 9,
      new_stock: 9,
      type: 'RESTOCK',
      is_return: true,
      is_defected: true,
      return_quantity: 1,
      receipt_number: 'REC-555555',
      notes: 'Product Return · Bill #REC-555555 · Defected Quarantine 1 pcs',
      created_at: NOW_ISO,
    },
  ];

  assert.equal(isReturnInventoryLog(logs[1]), true);
  assert.equal(getReturnLogQuantity(logs[1]), 1);

  const check = validateReturnAgainstBill({
    logs,
    variantId: 'var-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    receiptInput: 'REC-555555',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
  });

  assert.equal(check.valid, false);
  assert.equal(check.reason, 'ALREADY_RETURNED');
});

test('computeReturnDueAdjustment reduces open due cleanly without double-crediting cash refunds', () => {
  const baseDue: DueRecord = {
    id: 'due-ret-1',
    receipt_number: 'REC-777777',
    customer_name: 'Karim Mia',
    customer_phone: '01711999999',
    variant_id: 'var-1',
    sku: 'MAL-PAN-RJP-42-NVY',
    product_name: 'Royal Jamdani Panjabi',
    quantity: 2,
    total_bill_bdt: 2000,
    discount_amount_bdt: 0,
    paid_amount_bdt: 500,
    due_amount_bdt: 1500,
    initial_due_bdt: 1500,
    status: 'PARTIAL',
    payment_method: 'CASH',
    payments: [],
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  };

  // Credit-only return (no cash refund): full returned value reduces open due & total bill cleanly
  const creditAdj = computeReturnDueAdjustment({
    dueRecord: baseDue,
    returnQty: 1,
    unitBillValueBDT: 1000,
    cashRefundBDT: 0,
  });
  assert.ok(creditAdj);
  assert.equal(creditAdj.creditAppliedBDT, 1000);
  assert.equal(creditAdj.cashRefundAppliedBDT, 0);
  assert.equal(creditAdj.updatedDue.total_bill_bdt, 1000);
  assert.equal(creditAdj.updatedDue.paid_amount_bdt, 500);
  assert.equal(creditAdj.updatedDue.due_amount_bdt, 500);
  assert.equal(creditAdj.updatedDue.initial_due_bdt, 500);
  assert.equal(creditAdj.updatedDue.status, 'PARTIAL');
  assert.ok(creditAdj.paymentEntry && isReturnCreditPaymentEntry(creditAdj.paymentEntry));

  // Requesting ৳1,000 cash refund when customer only paid ৳500:
  // Hard-caps cash refund at ৳500 (paid_amount_bdt) and applies remaining ৳500 as due credit
  const cappedCashAdj = computeReturnDueAdjustment({
    dueRecord: baseDue,
    returnQty: 1,
    unitBillValueBDT: 1000,
    cashRefundBDT: 1000,
  });
  assert.ok(cappedCashAdj);
  assert.equal(cappedCashAdj.cashRefundAppliedBDT, 500);
  assert.equal(cappedCashAdj.creditAppliedBDT, 500);
  assert.equal(cappedCashAdj.updatedDue.paid_amount_bdt, 0);
  assert.equal(cappedCashAdj.updatedDue.due_amount_bdt, 1000);
  assert.equal(cappedCashAdj.updatedDue.total_bill_bdt, 1000);
  assert.equal(cappedCashAdj.updatedDue.status, 'PENDING');

  // Split: ৳400 refunded in cash, remaining ৳600 offsets open due -> settled cleanly
  const splitDue: DueRecord = {
    ...baseDue,
    paid_amount_bdt: 1400,
    due_amount_bdt: 600,
  };
  const splitAdj = computeReturnDueAdjustment({
    dueRecord: splitDue,
    returnQty: 1,
    unitBillValueBDT: 1000,
    cashRefundBDT: 400,
  });
  assert.ok(splitAdj);
  assert.equal(splitAdj.cashRefundAppliedBDT, 400);
  assert.equal(splitAdj.creditAppliedBDT, 600);
  assert.equal(splitAdj.updatedDue.total_bill_bdt, 1000);
  assert.equal(splitAdj.updatedDue.paid_amount_bdt, 1000);
  assert.equal(splitAdj.updatedDue.due_amount_bdt, 0);
  assert.equal(splitAdj.updatedDue.status, 'PAID');
});

test('computeReturnRefundBounds caps cash refund at customer paid_amount_bdt and waives open due first', () => {
  // 100% unpaid credit sale (Paid ৳0, Due ৳950) -> cash refund MUST be ৳0
  const unpaidBounds = computeReturnRefundBounds({
    returnedValueBDT: 950,
    linkedDue: { paid_amount_bdt: 0, due_amount_bdt: 950 },
  });
  assert.equal(unpaidBounds.hasOpenDue, true);
  assert.equal(unpaidBounds.maxCashRefundBDT, 0);
  assert.equal(unpaidBounds.recommendedCashRefundBDT, 0);
  assert.equal(unpaidBounds.dueWaivedAtRecommendedBDT, 950);

  // Partial due bill (Total ৳950, Paid ৳750, Due ৳200) -> waives ৳200 due, caps cash refund at ৳750
  const partialBounds = computeReturnRefundBounds({
    returnedValueBDT: 950,
    linkedDue: { paid_amount_bdt: 750, due_amount_bdt: 200 },
  });
  assert.equal(partialBounds.hasOpenDue, true);
  assert.equal(partialBounds.maxCashRefundBDT, 750);
  assert.equal(partialBounds.recommendedCashRefundBDT, 750);
  assert.equal(partialBounds.dueWaivedAtRecommendedBDT, 200);

  // Multi-item partial return (Paid ৳500, Due ৳1,500, returning 1 item = ৳1,000)
  // Recommended: waive ৳1,000 due first and refund ৳0 cash; max cash refund still capped at ৳500
  const multiItemBounds = computeReturnRefundBounds({
    returnedValueBDT: 1000,
    linkedDue: { paid_amount_bdt: 500, due_amount_bdt: 1500 },
  });
  assert.equal(multiItemBounds.maxCashRefundBDT, 500);
  assert.equal(multiItemBounds.recommendedCashRefundBDT, 0);
  assert.equal(multiItemBounds.dueWaivedAtRecommendedBDT, 1000);
});

test('isReturnCreditPaymentEntry separates return credit adjustments from real cash due collections', () => {
  assert.equal(
    isReturnCreditPaymentEntry({ notes: 'Return Credit Adjustment (-1 pc) · Bill #REC-125639' }),
    true
  );
  assert.equal(
    isReturnCreditPaymentEntry({ notes: 'Return Cash Refund (-1 pc)' }),
    true
  );
  assert.equal(
    isReturnCreditPaymentEntry({ notes: 'Cash installment paid at counter' }),
    false
  );
  assert.equal(isReturnCreditPaymentEntry({}), false);
});

test('computeSpecialCustomerLedger and runGlobalSearch compute identical VIP totals from live dues', () => {
  const sc: SpecialCustomer = {
    id: 'sc-1',
    name: 'Kamal Hossain',
    phone: '+8801711-223344',
    address: 'Dhanmondi, Dhaka',
    notes: 'Regular Eid client',
    transactions: [
      {
        id: 'tx-1',
        receipt_number: 'REC-300001',
        product_name: 'Royal Jamdani Panjabi',
        quantity: 1,
        total_bill_bdt: 2000,
        discount_amount_bdt: 0,
        paid_amount_bdt: 500,
        due_amount_bdt: 1500,
        payment_method: 'CASH',
        created_at: NOW_ISO,
      },
    ],
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  };

  // Live DueRecord reflects a subsequent ৳1,000 collection
  const dues: DueRecord[] = [
    {
      id: 'due-300',
      receipt_number: '#REC-300001',
      customer_name: 'Kamal Hossain',
      customer_phone: '01711223344',
      product_name: 'Royal Jamdani Panjabi',
      quantity: 1,
      total_bill_bdt: 2000,
      discount_amount_bdt: 0,
      paid_amount_bdt: 1500,
      due_amount_bdt: 500,
      initial_due_bdt: 1500,
      status: 'PARTIAL',
      payment_method: 'CASH',
      payments: [
        {
          id: 'p-1',
          amount: 1000,
          payment_method: 'CASH',
          paid_at: NOW_ISO,
        },
      ],
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
  ];

  assert.equal(normalizePhoneDigits('+8801711-223344'), '01711223344');
  assert.equal(normalizeReceiptCode('#rec-300001'), 'REC-300001');

  const ledger = computeSpecialCustomerLedger(sc, dues);
  assert.equal(ledger.totalBillBDT, 2000);
  assert.equal(ledger.totalIncomeBDT, 1500);
  assert.equal(ledger.totalDueBDT, 500);

  const searchRes = runGlobalSearch('Kamal', {
    products: SAMPLE_PRODUCTS,
    variants: SAMPLE_VARIANTS,
    categories: SAMPLE_CATEGORIES,
    specialCustomers: [sc],
    generalCustomerSales: [],
    dues,
    drawerTransactions: [],
    defectedItems: [],
    enrichedLogs: [],
  });

  assert.equal(searchRes.customers.length, 1);
  assert.equal(searchRes.customers[0].customerType, 'SPECIAL');
  assert.equal(searchRes.customers[0].totalPaidBDT, ledger.totalIncomeBDT);
  assert.equal(searchRes.customers[0].totalDueBDT, ledger.totalDueBDT);
});

test('isDueCollectionDrawerTransaction filters Due Collection rows while preserving regular & Due Advance cash drawer entries', () => {
  assert.equal(
    isDueCollectionDrawerTransaction({
      type: 'INCOME',
      category: 'Due Collection',
      notes: 'Due Collection #REC-100001',
    }),
    true
  );
  assert.equal(
    isDueCollectionDrawerTransaction({
      type: 'INCOME',
      category: 'বাকি আদায়',
      notes: 'বকেয়া জমা',
    }),
    true
  );
  assert.equal(
    isDueCollectionDrawerTransaction({
      type: 'INCOME',
      category: 'Due Advance',
      notes: 'Due Advance #REC-100002 · Custom manual due upfront cash',
      recorded_by: 'Store Owner (Due Entry)',
    }),
    false
  );
  assert.equal(
    isDueCollectionDrawerTransaction({
      type: 'INCOME',
      category: 'Tailoring',
      notes: 'Custom stitching charge',
    }),
    false
  );

  const reportNoteBn = formatSummaryReportRemainingIncomeNote(
    {
      salesRevenueBDT: 2000,
      periodUnpaidDueBDT: 0,
      returnRefundedBDT: 0,
      pureProfitBDT: 2500,
      priorPeriodDueCollectedBDT: 500,
      samePeriodDueCollectedBDT: 0,
      dueCollectedBDT: 500,
    },
    'bn',
    amt => `৳${amt}`
  );
  assert.equal(reportNoteBn.includes('পূর্বের বকেয়া আদায় ৳500'), true);
  assert.equal(reportNoteBn.includes('ড্রয়ার'), false);
});

test('isStaffRecordedDrawerExpense & computeStaffDrawerExpenseStats include only staff-account EXPENSE entries newest-first', () => {
  const now = new Date();
  const older = new Date(now.getTime() - 40 * 86400_000).toISOString();
  const today1 = now.toISOString();
  const today2 = new Date(now.getTime() - 1000).toISOString();

  const drawerTxs: DrawerTransaction[] = [
    {
      id: 'tx-staff-1',
      type: 'EXPENSE',
      amount_bdt: 6500,
      category: 'Shop Rent & Electricity',
      notes: 'Electricity bill paid by counter staff',
      recorded_by: 'Boutique Staff',
      created_at: today2,
    },
    {
      id: 'tx-staff-2',
      type: 'EXPENSE',
      amount_bdt: 450,
      category: 'Courier / Delivery',
      notes: 'Sundarban parcel delivery',
      recorded_by: 'Counter Staff',
      created_at: today1,
    },
    {
      id: 'tx-staff-old',
      type: 'EXPENSE',
      amount_bdt: 300,
      category: 'Tea & Snacks',
      notes: 'Guest snacks',
      recorded_by: 'Staff 1',
      created_at: older,
    },
    {
      id: 'tx-staff-inc',
      type: 'INCOME',
      amount_bdt: 1000,
      category: 'Tailoring',
      notes: 'Alteration fee received',
      recorded_by: 'Boutique Staff',
      created_at: today1,
    },
    {
      id: 'tx-owner-exp',
      type: 'EXPENSE',
      amount_bdt: 15000,
      category: 'Stock Purchase',
      notes: 'Owner supplier payment',
      recorded_by: 'Store Owner (Admin)',
      created_at: today1,
    },
    {
      id: 'tx-return',
      type: 'EXPENSE',
      amount_bdt: 800,
      category: 'Customer Refund',
      notes: 'Return refund',
      recorded_by: 'Product Return (Cash Drawer)',
      created_at: today1,
    },
  ];

  assert.equal(isStaffRecordedDrawerExpense(drawerTxs[0]), true);
  assert.equal(isStaffRecordedDrawerExpense(drawerTxs[3]), false);
  assert.equal(isStaffRecordedDrawerExpense(drawerTxs[4]), false);
  assert.equal(isStaffRecordedDrawerExpense(drawerTxs[5]), false);

  const sorted = getStaffDrawerExpenses(drawerTxs);
  assert.deepEqual(sorted.map(t => t.id), ['tx-staff-2', 'tx-staff-1', 'tx-staff-old']);

  const stats = computeStaffDrawerExpenseStats(drawerTxs, now);
  assert.equal(stats.count, 3);
  assert.equal(stats.totalAmountBDT, 7250);
  assert.equal(stats.todayCount, 2);
  assert.equal(stats.todayAmountBDT, 6950);
});

test('Owner-only contact edit patch builders strictly block staff and normalize Bangla digits', () => {
  // Staff cannot edit due or general customer contact info
  const staffDuePatch = buildDueCustomerContactPatch({
    isOwnerAdmin: false,
    customerName: 'Rafiqul Islam',
    customerPhone: '01711-000001',
  });
  assert.deepEqual(staffDuePatch, { allowed: false, reason: 'FORBIDDEN' });

  const staffGeneralPatch = buildGeneralSaleCustomerContactPatch({
    isOwnerAdmin: false,
    customerName: 'Rafiqul Islam',
    customerPhone: '01711-000001',
  });
  assert.deepEqual(staffGeneralPatch, { allowed: false, reason: 'FORBIDDEN' });

  // Owner due edit requires customer name and converts Bangla phone digits
  const emptyDueName = buildDueCustomerContactPatch({
    isOwnerAdmin: true,
    customerName: '   ',
    customerPhone: '01711000001',
  });
  assert.deepEqual(emptyDueName, { allowed: false, reason: 'NAME_REQUIRED' });

  const validDuePatch = buildDueCustomerContactPatch({
    isOwnerAdmin: true,
    customerName: '  Karim Mia  ',
    customerPhone: '০১৭১১-১২৩৪৫৬',
    nowIso: '2026-12-01T10:00:00.000Z',
  });
  assert.deepEqual(validDuePatch, {
    allowed: true,
    customer_name: 'Karim Mia',
    customer_phone: '01711-123456',
    updated_at: '2026-12-01T10:00:00.000Z',
  });

  // Owner general sale edit rebuilds customer_ref cleanly for combined, name-only, or phone-only
  const validGeneralBoth = buildGeneralSaleCustomerContactPatch({
    isOwnerAdmin: true,
    customerName: 'Nusrat Jahan',
    customerPhone: '০১৮১১-৯৯৮৮৭৭',
    nowIso: '2026-12-01T10:05:00.000Z',
  });
  assert.deepEqual(validGeneralBoth, {
    allowed: true,
    customer_name: 'Nusrat Jahan',
    customer_phone: '01811-998877',
    customer_ref: '01811-998877 · Nusrat Jahan',
    updated_at: '2026-12-01T10:05:00.000Z',
  });

  const validGeneralNameOnly = buildGeneralSaleCustomerContactPatch({
    isOwnerAdmin: true,
    customerName: 'Nusrat Jahan',
    customerPhone: '   ',
    nowIso: '2026-12-01T10:05:00.000Z',
  });
  assert.deepEqual(validGeneralNameOnly, {
    allowed: true,
    customer_name: 'Nusrat Jahan',
    customer_phone: '',
    customer_ref: 'Nusrat Jahan',
    updated_at: '2026-12-01T10:05:00.000Z',
  });

  const emptyGeneral = buildGeneralSaleCustomerContactPatch({
    isOwnerAdmin: true,
    customerName: '  ',
    customerPhone: '  ',
  });
  assert.deepEqual(emptyGeneral, { allowed: false, reason: 'CONTACT_REQUIRED' });
});

test('extractEditableCustomerContact avoids duplicating standalone phone numbers into Name input', () => {
  assert.deepEqual(
    extractEditableCustomerContact('01711-000001', '01711-000001', '01711-000001'),
    { name: '', phone: '01711-000001' }
  );
  assert.deepEqual(
    extractEditableCustomerContact('01711-000001 · Nusrat Jahan', 'Nusrat Jahan', '01711-000001'),
    { name: 'Nusrat Jahan', phone: '01711-000001' }
  );
  assert.deepEqual(
    extractEditableCustomerContact('রফিকুল ০১৭১১-১২৩৪৫৬', undefined, undefined),
    { name: 'রফিকুল', phone: '01711-123456' }
  );
});

test('computePeriodFinancials deduplicates matched Due Advance and VIP Customer Payment drawer entries while Cash Drawer Balance keeps them', () => {
  const now = new Date();
  const todayIso = now.toISOString();

  const dues: DueRecord[] = [
    {
      id: 'due-nc-adv',
      receipt_number: 'REC-500001',
      customer_name: 'Nadia',
      variant_id: '',
      product_name: 'Custom Embroidered Kurti',
      quantity: 1,
      total_bill_bdt: 5000,
      paid_amount_bdt: 2000,
      due_amount_bdt: 3000,
      initial_due_bdt: 3000,
      payment_method: 'CASH',
      status: 'PARTIAL',
      payments: [],
      created_at: todayIso,
      updated_at: todayIso,
    },
  ];

  const specialCustomers: SpecialCustomer[] = [
    {
      id: 'sc-vip',
      name: 'Mahmud VIP',
      phone: '01811-223344',
      created_at: todayIso,
      updated_at: todayIso,
      transactions: [
        {
          id: 'sctx-vip-1',
          receipt_number: 'REC-500002',
          product_name: 'Custom Bespoke Vest',
          quantity: 1,
          total_bill_bdt: 2500,
          paid_amount_bdt: 2500,
          due_amount_bdt: 0,
          payment_method: 'CASH',
          created_at: todayIso,
        },
      ],
    },
  ];

  const drawerTransactions: DrawerTransaction[] = [
    {
      id: 'drw-adv',
      type: 'INCOME',
      amount_bdt: 2000,
      category: 'Due Advance',
      notes: 'Due Advance #REC-500001 · Nadia (CASH)',
      recorded_by: 'Counter Staff (Due Entry)',
      created_at: todayIso,
    },
    {
      id: 'drw-vip',
      type: 'INCOME',
      amount_bdt: 2500,
      category: 'VIP Customer Payment',
      notes: 'VIP Sale #REC-500002 · Mahmud VIP · Custom Bespoke Vest (Cash)',
      recorded_by: 'Store Owner (Customer Ledger)',
      created_at: todayIso,
    },
    {
      id: 'drw-extra-inc',
      type: 'INCOME',
      amount_bdt: 300,
      category: 'Tailoring',
      notes: 'Hemming service',
      recorded_by: 'Counter Staff',
      created_at: todayIso,
    },
    {
      id: 'drw-exp',
      type: 'EXPENSE',
      amount_bdt: 400,
      category: 'Tea & Snacks',
      notes: 'Counter hospitality',
      recorded_by: 'Counter Staff',
      created_at: todayIso,
    },
  ];

  assert.equal(isNonCatalogSaleDrawerAdvanceTransaction(drawerTransactions[0]), true);
  assert.equal(isNonCatalogSaleDrawerAdvanceTransaction(drawerTransactions[1]), true);
  assert.equal(isNonCatalogSaleDrawerAdvanceTransaction(drawerTransactions[2]), false);

  const summary = calculateAnalytics(
    [],
    SAMPLE_VARIANTS,
    SAMPLE_PRODUCTS,
    SAMPLE_CATEGORIES,
    'today',
    dues,
    now,
    undefined,
    drawerTransactions,
    specialCustomers
  );

  const periodFin = computePeriodFinancials({
    analyticsSummary: summary,
    drawerTransactions,
    dues,
    timeframe: 'today',
    referenceDate: now,
  });

  // Sales = 5,000 + 2,500 = 7,500; Unpaid due = 3,000; Cash received on sales = 4,500
  // Extra drawer income (only Tailoring 300; advances NOT double-counted!) = 300; Expense = 400
  // Pure remaining income = 4,500 + 300 - 400 = 4,400
  assert.equal(periodFin.salesRevenueBDT, 7500);
  assert.equal(periodFin.periodUnpaidDueBDT, 3000);
  assert.equal(periodFin.drawerIncomeBDT, 300);
  assert.equal(periodFin.drawerExpenseBDT, 400);
  assert.equal(periodFin.pureProfitBDT, 4400);

  // Physical Cash Drawer balance STILL keeps Due Advance + VIP Customer Payment + Tailoring - Expense
  const cashBalance = computeCashDrawerBalance({ drawerTransactions });
  assert.equal(cashBalance.cumulativeIncomeBDT, 4800);
  assert.equal(cashBalance.cumulativeExpenseBDT, 400);
  assert.equal(cashBalance.cashBalanceBDT, 4400);
});

