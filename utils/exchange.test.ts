import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateExchangeFinancials,
  buildExchangeAuditNotes,
  buildOriginalSaleExchangePatch,
} from './exchange';
import { formatAuditNoteForDisplay } from './auditNotes';
import { calculateAnalytics } from './analytics';
import {
  computePeriodFinancials,
  computeReturnDueAdjustment,
  computeReturnRefundBounds,
  isExchangeInventoryLog,
  isReturnInventoryLog,
} from './ledger';
import { computeStaffAccountFinancialSummary } from './staffDrawerReport';
import type { Category, DrawerTransaction, DueRecord, InventoryLog, Product, Variant } from '../types/inventory';

const NOW_ISO = new Date().toISOString();

const CATEGORIES: Category[] = [
  { id: 'cat-1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE' },
];

const PRODUCTS: Product[] = [
  {
    id: 'prod-1',
    name: 'Royal Silk Panjabi',
    design_code: 'RSP-01',
    description: 'Royal Silk Panjabi',
    category_id: 'cat-1',
    parent_category: 'MALE',
    base_price: 2000,
    wholesale_price: 1200,
    created_at: NOW_ISO,
  },
  {
    id: 'prod-2',
    name: 'Embroidered Premium Panjabi',
    design_code: 'EPP-02',
    description: 'Embroidered Premium Panjabi',
    category_id: 'cat-1',
    parent_category: 'MALE',
    base_price: 3000,
    wholesale_price: 1800,
    created_at: NOW_ISO,
  },
];

const VARIANTS: Variant[] = [
  {
    id: 'var-m',
    product_id: 'prod-1',
    sku: 'ARS-RSP-M-BLK',
    size: 'M',
    color: 'Black',
    price: 2000,
    wholesale_price: 1200,
    stock_quantity: 5,
    min_stock_alert: 2,
    created_at: NOW_ISO,
  },
  {
    id: 'var-l',
    product_id: 'prod-1',
    sku: 'ARS-RSP-L-BLK',
    size: 'L',
    color: 'Black',
    price: 2000,
    wholesale_price: 1200,
    stock_quantity: 4,
    min_stock_alert: 2,
    created_at: NOW_ISO,
  },
  {
    id: 'var-prem',
    product_id: 'prod-2',
    sku: 'ARS-EPP-L-NVY',
    size: 'L',
    color: 'Navy',
    price: 3000,
    wholesale_price: 1800,
    stock_quantity: 3,
    min_stock_alert: 2,
    created_at: NOW_ISO,
  },
];

test('calculateExchangeFinancials: even size swap produces zero difference, zero due, zero refund', () => {
  const res = calculateExchangeFinancials({
    returnedUnitCreditBDT: 2000,
    returnQuantity: 1,
    replacementUnitPriceBDT: 2000,
    replacementQuantity: 1,
    discountInputBDT: 0,
    dueInputBDT: 0,
    refundSurplusFromDrawer: false,
    isOwnerAdmin: false,
  });

  assert.equal(res.outcome, 'EVEN');
  assert.equal(res.appliedExchangeCreditBDT, 2000);
  assert.equal(res.payableDifferenceBDT, 0);
  assert.equal(res.paidNowBDT, 0);
  assert.equal(res.safeDueBDT, 0);
  assert.equal(res.actualCashRefundBDT, 0);
});

test('calculateExchangeFinancials: upgrade with >15% staff discount and due calculates exact payable and paid now', () => {
  // Staff applies 600 discount on 3000 (20% — permitted cleanly with no 15% cap)
  const staffRes = calculateExchangeFinancials({
    returnedUnitCreditBDT: 2000,
    returnQuantity: 1,
    replacementUnitPriceBDT: 3000,
    replacementQuantity: 1,
    discountInputBDT: 600,
    dueInputBDT: 200,
    refundSurplusFromDrawer: false,
    isOwnerAdmin: false,
  });

  assert.equal(staffRes.outcome, 'UPGRADE');
  assert.equal(staffRes.discountExceedsStaffCap, false);
  assert.equal(staffRes.maxAllowedDiscountBDT, 3000);
  assert.equal(staffRes.safeDiscountBDT, 600);
  assert.equal(staffRes.replacementNetBDT, 2400);
  assert.equal(staffRes.appliedExchangeCreditBDT, 2000);
  assert.equal(staffRes.payableDifferenceBDT, 400);
  assert.equal(staffRes.safeDueBDT, 200);
  assert.equal(staffRes.paidNowBDT, 200);

  // Discount above replacement gross clamps cleanly to replacementGrossBDT
  const owner = calculateExchangeFinancials({
    returnedUnitCreditBDT: 2000,
    returnQuantity: 1,
    replacementUnitPriceBDT: 3000,
    replacementQuantity: 1,
    discountInputBDT: 5000,
    dueInputBDT: 150,
    refundSurplusFromDrawer: false,
    isOwnerAdmin: true,
  });

  assert.equal(owner.discountExceedsStaffCap, false);
  assert.equal(owner.safeDiscountBDT, 3000);
  assert.equal(owner.replacementNetBDT, 0);
  assert.equal(owner.payableDifferenceBDT, 0);
  assert.equal(owner.outcome, 'DOWNGRADE');
});

test('calculateExchangeFinancials: downgrade waives open due first before capping cash drawer refund', () => {
  // Returned 3000 item (originally paid 2400, open due 600), swapping for 2000 item => 1000 surplus
  // First 600 waives open due, remaining 400 refundable in cash
  const res = calculateExchangeFinancials({
    returnedUnitCreditBDT: 3000,
    returnQuantity: 1,
    replacementUnitPriceBDT: 2000,
    replacementQuantity: 1,
    discountInputBDT: 0,
    dueInputBDT: 0,
    refundSurplusFromDrawer: true,
    isOwnerAdmin: true,
    linkedDue: { paid_amount_bdt: 2400, due_amount_bdt: 600 },
  });

  assert.equal(res.outcome, 'DOWNGRADE');
  assert.equal(res.surplusCreditBDT, 1000);
  assert.equal(res.surplusDueWaivedBDT, 600);
  assert.equal(res.actualCashRefundBDT, 400);
  assert.equal(res.appliedExchangeCreditBDT, 2000);
});

test('buildExchangeAuditNotes generates complete, <=580-char descriptions and translates cleanly to English', () => {
  const financials = calculateExchangeFinancials({
    returnedUnitCreditBDT: 2000,
    returnQuantity: 1,
    replacementUnitPriceBDT: 3000,
    replacementQuantity: 1,
    discountInputBDT: 200,
    dueInputBDT: 300,
    refundSurplusFromDrawer: false,
    isOwnerAdmin: true,
  });

  const { restockNote, saleNote } = buildExchangeAuditNotes({
    originalReceiptNo: 'REC-111111',
    exchangeReceiptNo: 'REC-222222',
    returnedProductName: 'Royal Silk Panjabi',
    returnedSize: 'M',
    returnedColor: 'Black',
    returnedSku: 'ARS-RSP-M-BLK',
    replacementProductName: 'Embroidered Premium Panjabi',
    replacementSize: 'L',
    replacementColor: 'Navy',
    replacementSku: 'ARS-EPP-L-NVY',
    financials,
    paymentMethod: 'CASH',
    customerRef: 'Karim 01711000000',
    optionalNotes: 'Size upgrade requested',
    operatorLabel: 'স্টাফ',
  });

  assert.ok(restockNote.length <= 580);
  assert.ok(saleNote.length <= 580);
  assert.match(restockNote, /REC-111111/);
  assert.match(restockNote, /REC-222222/);
  assert.match(restockNote, /ARS-RSP-M-BLK/);
  assert.match(restockNote, /ARS-EPP-L-NVY/);
  assert.match(restockNote, /ছাড়: -৳200/);
  assert.match(restockNote, /বাকি: ৳300/);
  assert.match(saleNote, /জমা: ৳500/);

  const enRestock = formatAuditNoteForDisplay(restockNote, 'en');
  const enSale = formatAuditNoteForDisplay(saleNote, 'en');
  assert.match(enRestock, /Product Exchange — Returned & Restocked/);
  assert.match(enSale, /Product Exchange — Replacement Issued/);
  assert.match(enSale, /Discount: -৳200/);
  assert.match(enSale, /Due: ৳300/);

  // Long strings must still clamp safely <= 580 for Firestore rules
  const longNotes = buildExchangeAuditNotes({
    originalReceiptNo: 'REC-111111',
    exchangeReceiptNo: 'REC-222222',
    returnedProductName: 'A'.repeat(250),
    returnedSku: 'SKU-OLD',
    replacementProductName: 'B'.repeat(250),
    replacementSku: 'SKU-NEW',
    financials,
    paymentMethod: 'BKASH',
    optionalNotes: 'C'.repeat(300),
  });
  assert.ok(longNotes.restockNote.length <= 580);
  assert.ok(longNotes.saleNote.length <= 580);
});

test('Financial reconciliation: Original sale + Upgrade exchange (discount + due) has zero double-counting in Analytics & Staff Report', () => {
  // 1. Original Sale: Royal Silk Panjabi (2000 retail, 1200 wholesale), paid 2000 cash
  const origSale: InventoryLog = {
    id: 'log-orig',
    variant_id: 'var-m',
    product_id: 'prod-1',
    sku: 'ARS-RSP-M-BLK',
    product_name: 'Royal Silk Panjabi',
    size: 'M',
    color: 'Black',
    type: 'SALE',
    change_amount: -1,
    previous_stock: 5,
    new_stock: 4,
    retail_price: 2000,
    wholesale_price: 1200,
    discount_amount: 0,
    paid_amount_bdt: 2000,
    due_amount_bdt: 0,
    receipt_number: 'REC-100001',
    payment_method: 'CASH',
    recorded_by: 'স্টাফ',
    notes: 'পস বিক্রয় #REC-100001 · এন্ট্রি: স্টাফ',
    created_at: NOW_ISO,
  };

  // 2. Upgrade Exchange: Return var-m (2000 credit, restocked +1), Take var-prem (3000 retail, 1800 wholesale, 200 disc -> 2800 net)
  // Difference = 800 => Paid Now = 500, Due = 300
  const exRestock: InventoryLog = {
    id: 'log-ex-in',
    variant_id: 'var-m',
    product_id: 'prod-1',
    sku: 'ARS-RSP-M-BLK',
    product_name: 'Royal Silk Panjabi',
    size: 'M',
    color: 'Black',
    type: 'RESTOCK',
    change_amount: 1,
    previous_stock: 4,
    new_stock: 5,
    retail_price: 2000,
    wholesale_price: 1200,
    refund_amount_bdt: 0,
    receipt_number: 'REC-100001',
    is_exchange: true,
    exchange_credit_bdt: 2000,
    exchange_ref_receipt: 'REC-100002',
    exchange_counterpart_sku: 'ARS-EPP-L-NVY',
    recorded_by: 'স্টাফ',
    notes: 'পণ্য এক্সচেঞ্জ — ফেরত ও রিস্টক (মূল বিল #REC-100001 → #REC-100002) · এন্ট্রি: স্টাফ',
    created_at: NOW_ISO,
  };

  const exSale: InventoryLog = {
    id: 'log-ex-out',
    variant_id: 'var-prem',
    product_id: 'prod-2',
    sku: 'ARS-EPP-L-NVY',
    product_name: 'Embroidered Premium Panjabi',
    size: 'L',
    color: 'Navy',
    type: 'SALE',
    change_amount: -1,
    previous_stock: 3,
    new_stock: 2,
    retail_price: 3000,
    wholesale_price: 1800,
    discount_amount: 200,
    paid_amount_bdt: 500,
    due_amount_bdt: 300,
    receipt_number: 'REC-100002',
    payment_method: 'CASH',
    is_exchange: true,
    exchange_credit_bdt: 2000,
    exchange_ref_receipt: 'REC-100001',
    exchange_counterpart_sku: 'ARS-RSP-M-BLK',
    recorded_by: 'স্টাফ',
    notes: 'পণ্য এক্সচেঞ্জ — নতুন পণ্য ইস্যু (মূল বিল #REC-100001 → #REC-100002) · বাকি: ৳300 · এন্ট্রি: স্টাফ',
    created_at: NOW_ISO,
  };

  assert.equal(isReturnInventoryLog(exRestock), true);
  assert.equal(isExchangeInventoryLog(exRestock), true);
  assert.equal(isExchangeInventoryLog(exSale), true);
  assert.equal(isReturnInventoryLog(exSale), false);

  const logs = [exSale, exRestock, origSale];
  const dues: DueRecord[] = [
    {
      id: 'due-ex',
      customer_name: 'Karim',
      receipt_number: 'REC-100002',
      total_bill_bdt: 800,
      paid_amount_bdt: 500,
      due_amount_bdt: 300,
      initial_due_bdt: 300,
      status: 'PENDING',
      product_name: 'Embroidered Premium Panjabi',
      quantity: 1,
      payment_method: 'CASH',
      notes: 'Embroidered Premium Panjabi',
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
      payments: [],
    },
  ];
  const drawerTx: DrawerTransaction[] = [];

  const analytics = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'today', dues);
  // Net revenue must equal 2000 (orig) + 800 (upgrade difference) = 2800 (NOT 4800!)
  assert.equal(analytics.netSalesAfterReturnsBDT, 2800);
  assert.equal(analytics.totalDiscountGivenBDT, 200);
  // Net units sold: 1 (orig) - 1 (returned) + 1 (replacement) = 1 unit
  assert.equal(analytics.totalUnitsSold, 1);
  // Net wholesale COGS: 1200 (orig) - 1200 (restocked) + 1800 (replacement) = 1800
  assert.equal(analytics.soldWholesaleValuationBDT, 1800);
  // Cash collected immediately: 2000 (orig) + 500 (exchange paid now) = 2500
  assert.equal(analytics.posImmediatePaidBDT, 2500);
  // Sale-time due issued: 300
  assert.equal(analytics.saleTimeDueIssuedBDT, 300);

  const periodFin = computePeriodFinancials({
    analyticsSummary: analytics,
    dues,
    drawerTransactions: drawerTx,
    timeframe: 'today',
  });
  // Remaining Income (অবশিষ্ট আয়) must equal exact cash in hand = 2500
  assert.equal(periodFin.pureProfitBDT, 2500);

  const staffSummary = computeStaffAccountFinancialSummary({
    logs,
    variants: VARIANTS,
    drawerTransactions: drawerTx,
    dues,
  });
  // Staff sales revenue = 2000 + 800 = 2800, due issued = 300, remaining income = 2500
  assert.equal(staffSummary.salesRevenueBDT, 2800);
  assert.equal(staffSummary.saleTimeDueIssuedBDT, 300);
  assert.equal(staffSummary.remainingIncomeBDT, 2500);
});

test('Financial reconciliation: Downgrade exchange with cash drawer refund reconciles cash to exact net price', () => {
  // 1. Original Sale: 3000 paid cash
  const origSale: InventoryLog = {
    id: 'log-orig-2',
    variant_id: 'var-prem',
    product_id: 'prod-2',
    sku: 'ARS-EPP-L-NVY',
    product_name: 'Embroidered Premium Panjabi',
    type: 'SALE',
    change_amount: -1,
    previous_stock: 3,
    new_stock: 2,
    retail_price: 3000,
    wholesale_price: 1800,
    discount_amount: 0,
    paid_amount_bdt: 3000,
    due_amount_bdt: 0,
    receipt_number: 'REC-300001',
    payment_method: 'CASH',
    recorded_by: 'স্টাফ',
    notes: 'পস বিক্রয় #REC-300001 · এন্ট্রি: স্টাফ',
    created_at: NOW_ISO,
  };

  // 2. Downgrade Exchange: return 3000 item, take 2000 item -> applied credit = 2000, cash drawer refund = 1000
  const exRestock: InventoryLog = {
    id: 'log-ex-down-in',
    variant_id: 'var-prem',
    product_id: 'prod-2',
    sku: 'ARS-EPP-L-NVY',
    product_name: 'Embroidered Premium Panjabi',
    type: 'RESTOCK',
    change_amount: 1,
    previous_stock: 2,
    new_stock: 3,
    retail_price: 3000,
    wholesale_price: 1800,
    refund_amount_bdt: 1000,
    receipt_number: 'REC-300001',
    is_exchange: true,
    exchange_credit_bdt: 2000,
    exchange_ref_receipt: 'REC-300002',
    recorded_by: 'স্টাফ',
    notes: 'পণ্য এক্সচেঞ্জ — ফেরত ও রিস্টক (মূল বিল #REC-300001 → #REC-300002) · ক্যাশ ড্রয়ার থেকে ফেরত -৳1,000',
    created_at: NOW_ISO,
  };

  const exSale: InventoryLog = {
    id: 'log-ex-down-out',
    variant_id: 'var-m',
    product_id: 'prod-1',
    sku: 'ARS-RSP-M-BLK',
    product_name: 'Royal Silk Panjabi',
    type: 'SALE',
    change_amount: -1,
    previous_stock: 5,
    new_stock: 4,
    retail_price: 2000,
    wholesale_price: 1200,
    discount_amount: 0,
    paid_amount_bdt: 0,
    due_amount_bdt: 0,
    receipt_number: 'REC-300002',
    payment_method: 'CASH',
    is_exchange: true,
    exchange_credit_bdt: 2000,
    exchange_ref_receipt: 'REC-300001',
    recorded_by: 'স্টাফ',
    notes: 'পণ্য এক্সচেঞ্জ — নতুন পণ্য ইস্যু (মূল বিল #REC-300001 → #REC-300002)',
    created_at: NOW_ISO,
  };

  const drawerTx: DrawerTransaction[] = [
    {
      id: 'drw-ref-1',
      type: 'EXPENSE',
      amount_bdt: 1000,
      category: 'পণ্য রিটার্ন রিফান্ড',
      recorded_by: 'স্টাফ',
      notes: 'পণ্য এক্সচেঞ্জ পার্থক্য রিফান্ড (#REC-300002)',
      created_at: NOW_ISO,
    },
  ];

  const logs = [exSale, exRestock, origSale];
  const analytics = calculateAnalytics(logs, VARIANTS, PRODUCTS, CATEGORIES, 'today', [], new Date(), undefined, drawerTx);
  // Gross sales billable = 3000 (orig) + 0 (exchange net 2000 - credit 2000) = 3000
  // Returned uncredited surplus = 3000 - 2000 = 1000
  // Net sales after returns = 2000 (exact price of garment customer kept!)
  assert.equal(analytics.netSalesAfterReturnsBDT, 2000);
  assert.equal(analytics.totalUnitsSold, 1);
  assert.equal(analytics.soldWholesaleValuationBDT, 1200);

  const periodFin = computePeriodFinancials({
    analyticsSummary: analytics,
    dues: [],
    drawerTransactions: drawerTx,
    timeframe: 'today',
  });
  // Cash in hand = 3000 (orig paid) - 1000 (drawer refund) = 2000!
  assert.equal(periodFin.pureProfitBDT, 2000);

  const staffSummary = computeStaffAccountFinancialSummary({
    logs,
    variants: VARIANTS,
    drawerTransactions: drawerTx,
    dues: [],
  });
  // Staff cash in hand = 3000 (salesRevenueBDT) - 1000 (drawerExpenseBDT) = 2000!
  assert.equal(staffSummary.remainingIncomeBDT, 2000);
});

test('buildOriginalSaleExchangePatch updates original SALE log with REC-NEW link without reclassifying as EXCHANGE or RETURN', () => {
  const origSale: InventoryLog = {
    id: 'log-orig-patch',
    variant_id: 'var-m',
    product_id: 'prod-1',
    sku: 'ARS-RSP-M-BLK',
    product_name: 'Royal Silk Panjabi',
    size: 'M',
    color: 'Black',
    type: 'SALE',
    change_amount: -1,
    previous_stock: 5,
    new_stock: 4,
    retail_price: 2000,
    wholesale_price: 1200,
    discount_amount: 0,
    paid_amount_bdt: 2000,
    due_amount_bdt: 0,
    receipt_number: 'REC-555111',
    payment_method: 'CASH',
    recorded_by: 'স্টাফ',
    notes: 'পস বিক্রয় #REC-555111 · এন্ট্রি: স্টাফ',
    created_at: NOW_ISO,
  };

  const patch = buildOriginalSaleExchangePatch({
    existingNotes: origSale.notes,
    exchangeReceiptNo: 'REC-666222',
    replacementProductName: 'Embroidered Premium Panjabi',
    replacementSize: 'L',
    replacementColor: 'Navy',
    replacementSku: 'ARS-EPP-L-NVY',
    returnQuantity: 1,
    replacementQuantity: 1,
    exchangedAtIso: '2026-12-02T10:00:00.000Z',
  });

  assert.equal(patch.exchanged_to_receipt, 'REC-666222');
  assert.equal(patch.exchanged_to_sku, 'ARS-EPP-L-NVY');
  assert.equal(patch.exchanged_to_product_name, 'Embroidered Premium Panjabi (L/Navy)');
  assert.equal(patch.exchanged_at, '2026-12-02T10:00:00.000Z');
  assert.ok(patch.notes.length <= 580);
  assert.match(patch.notes, /#REC-666222/);
  assert.match(patch.notes, /ARS-EPP-L-NVY/);

  const updatedOrigSale: InventoryLog = { ...origSale, ...patch };
  // Must STILL classify strictly as SALE (not RETURN and not EXCHANGE)
  assert.equal(isExchangeInventoryLog(updatedOrigSale), false);
  assert.equal(isReturnInventoryLog(updatedOrigSale), false);

  const enFormatted = formatAuditNoteForDisplay(updatedOrigSale.notes, 'en');
  assert.match(enFormatted, /Exchanged for New Bill #REC-666222/);
  assert.match(enFormatted, /Sale #REC-555111/);

  // Long existing notes still preserve the exchange suffix and stay <= 580 chars
  const longPatch = buildOriginalSaleExchangePatch({
    existingNotes: 'X'.repeat(550),
    exchangeReceiptNo: 'REC-777333',
    replacementProductName: 'Silk Sharee',
    replacementSku: 'ARS-SHR-RED',
    returnQuantity: 2,
    replacementQuantity: 2,
    exchangedAtIso: NOW_ISO,
  });
  assert.ok(longPatch.notes.length <= 580);
  assert.match(longPatch.notes, /#REC-777333/);
});

test('categoryBreakdown reconciles cross-category exchange credits accurately', () => {
  const crossCategories: Category[] = [
    ...CATEGORIES,
    { id: 'cat-2', name: 'Sharee', slug: 'sharee', parent_category: 'FEMALE' },
  ];
  const crossProducts: Product[] = [
    ...PRODUCTS,
    {
      id: 'prod-sharee',
      name: 'Jamdani Sharee',
      design_code: 'JMD-01',
      description: 'Jamdani Sharee',
      category_id: 'cat-2',
      parent_category: 'FEMALE',
      base_price: 5000,
      wholesale_price: 3500,
      created_at: NOW_ISO,
    },
  ];
  const crossVariants: Variant[] = [
    ...VARIANTS,
    {
      id: 'var-sharee',
      product_id: 'prod-sharee',
      sku: 'ARS-JMD-FS-RED',
      size: 'Free',
      color: 'Red',
      price: 5000,
      wholesale_price: 3500,
      stock_quantity: 2,
      min_stock_alert: 1,
      created_at: NOW_ISO,
    },
  ];

  // Customer buys Panjabi (2000), exchanges it for Sharee (5000, paid 3000 upgrade)
  const logs: InventoryLog[] = [
    {
      id: 'c-orig',
      variant_id: 'var-m',
      product_id: 'prod-1',
      sku: 'ARS-RSP-M-BLK',
      product_name: 'Royal Silk Panjabi',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 5,
      new_stock: 4,
      retail_price: 2000,
      wholesale_price: 1200,
      receipt_number: 'REC-910001',
      exchanged_to_receipt: 'REC-910002',
      created_at: NOW_ISO,
    },
    {
      id: 'c-ret',
      variant_id: 'var-m',
      product_id: 'prod-1',
      sku: 'ARS-RSP-M-BLK',
      product_name: 'Royal Silk Panjabi',
      type: 'RESTOCK',
      change_amount: 1,
      previous_stock: 4,
      new_stock: 5,
      retail_price: 2000,
      wholesale_price: 1200,
      refund_amount_bdt: 0,
      receipt_number: 'REC-910001',
      is_exchange: true,
      exchange_credit_bdt: 2000,
      exchange_ref_receipt: 'REC-910002',
      created_at: NOW_ISO,
    },
    {
      id: 'c-out',
      variant_id: 'var-sharee',
      product_id: 'prod-sharee',
      sku: 'ARS-JMD-FS-RED',
      product_name: 'Jamdani Sharee',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 2,
      new_stock: 1,
      retail_price: 5000,
      wholesale_price: 3500,
      paid_amount_bdt: 3000,
      due_amount_bdt: 0,
      receipt_number: 'REC-910002',
      is_exchange: true,
      exchange_credit_bdt: 2000,
      exchange_ref_receipt: 'REC-910001',
      created_at: NOW_ISO,
    },
  ];

  const analytics = calculateAnalytics(logs, crossVariants, crossProducts, crossCategories, 'today', []);
  assert.equal(analytics.netSalesAfterReturnsBDT, 5000);
  const maleBreakdown = analytics.categoryBreakdown.find(c => c.parentCategory === 'MALE');
  const femaleBreakdown = analytics.categoryBreakdown.find(c => c.parentCategory === 'FEMALE');
  assert.ok(maleBreakdown && femaleBreakdown);
  // Panjabi received 2000 original cash before Sharee upgrade (3000 upgrade cash => sum equals 5000 without double counting!)
  assert.equal(maleBreakdown.salesRevenueBDT + femaleBreakdown.salesRevenueBDT, 5000);
  assert.equal(maleBreakdown.unitsSold + femaleBreakdown.unitsSold, 1);
});

test('Chained exchange-upgrade return and downgrade re-exchange honor priorExchangeCreditBDT when waiving due and capping refund', () => {
  // #REC-1 (2000 paid) upgraded to #REC-2 (3000 price: 2000 exchange_credit_bdt, 700 paid_now, 300 due).
  // linkedDue on #REC-2 has total_bill_bdt: 1000, paid_amount_bdt: 700, due_amount_bdt: 300.
  const linkedDue: DueRecord = {
    id: 'due-rec2',
    receipt_number: 'REC-2',
    customer_name: 'Nadia',
    product_name: 'Embroidered Premium Panjabi',
    quantity: 1,
    total_bill_bdt: 1000,
    initial_due_bdt: 300,
    paid_amount_bdt: 700,
    due_amount_bdt: 300,
    status: 'PENDING',
    payment_method: 'CASH',
    notes: 'Upgrade balance',
    payments: [],
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  };

  // A) Full return of 3000 garment on #REC-2: waives 300 due, refunds up to 2700 cash (700 paid on REC-2 + 2000 credit from REC-1)!
  const returnBounds = computeReturnRefundBounds({
    returnedValueBDT: 3000,
    linkedDue,
    exchangeCreditBDT: 2000,
  });
  assert.equal(returnBounds.openDueBDT, 300);
  assert.equal(returnBounds.maxCashRefundBDT, 2700);
  assert.equal(returnBounds.recommendedCashRefundBDT, 2700);
  assert.equal(returnBounds.dueWaivedAtRecommendedBDT, 300);

  const dueAdj = computeReturnDueAdjustment({
    dueRecord: linkedDue,
    unitBillValueBDT: 3000,
    cashRefundBDT: 2700,
    returnQty: 1,
    exchangeCreditBDT: 2000,
    nowIso: NOW_ISO,
  });
  assert.ok(dueAdj);
  assert.equal(dueAdj.updatedDue.due_amount_bdt, 0);
  assert.equal(dueAdj.updatedDue.status, 'PAID');

  // B) Re-exchange #REC-2 (3000 garment; paid 100 cash + 900 due on REC-2 + 2000 priorCredit)
  // downgraded to 1500 garment -> 1500 surplus:
  // First 900 waives open due on #REC-2, remaining 600 must be refundable (cannot be capped to 100 cash paid on REC-2)!
  const deepUpgradeDue: DueRecord = {
    ...linkedDue,
    paid_amount_bdt: 100,
    due_amount_bdt: 900,
    initial_due_bdt: 900,
  };
  const reExchangeFin = calculateExchangeFinancials({
    returnedUnitCreditBDT: 3000,
    returnQuantity: 1,
    replacementUnitPriceBDT: 1500,
    replacementQuantity: 1,
    discountInputBDT: 0,
    dueInputBDT: 0,
    refundSurplusFromDrawer: true,
    isOwnerAdmin: false,
    linkedDue: deepUpgradeDue,
    priorExchangeCreditBDT: 2000,
  });
  assert.equal(reExchangeFin.outcome, 'DOWNGRADE');
  assert.equal(reExchangeFin.surplusCreditBDT, 1500);
  assert.equal(reExchangeFin.surplusDueWaivedBDT, 900);
  assert.equal(reExchangeFin.maxSafeCashRefundBDT, 1500);
  assert.equal(reExchangeFin.actualCashRefundBDT, 600);
});
