import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripUndefinedDeep,
  buildStaffDuePaymentPatch,
  buildStaffPieceUpdatePatch,
  filterBackfillPiecesForRole,
  STAFF_DUE_UPDATE_ALLOWED_KEYS,
  STAFF_PIECE_UPDATE_ALLOWED_KEYS,
} from './firestoreSanitize';
import {
  banglaToEnglishDigits,
  sanitizeDigitsOnly,
  sanitizeNumericInput,
  calculateRetailFromMarkup,
  calculateMarkupFromRetail,
  computeSaleChange,
  getQuickCashSuggestions,
} from './banglaInput';
import {
  validateStaffSale,
  validateReturnAgainstBill,
  validateCashDrawerEntry,
  canAccessTab,
  evaluatePinLockout,
  recordFailedPinAttempt,
  clearPinLockout,
  normalizeReceiptInput,
} from './securityGuards';
import { buildRetainedReceiptFirestoreDoc } from './receiptRetention';
import {
  computeReturnDueAdjustment,
  computeReturnRefundBounds,
  computeSpecialCustomerLedger,
  computePeriodFinancials,
  reconcileDueDeletion,
} from './ledger';
import { calculateAnalytics } from './analytics';
import {
  resolveCollisionFreeDesignCode,
  generateSKU,
  ensureUniqueSKUs,
} from './sku';
import {
  applyStockChange,
  calculateMetrics,
} from './matrix';
import {
  mintStockPieces,
  reconcilePiecesOnStockChange,
  backfillMissingPiecesForVariants,
} from './pieceUid';
import { filterScannerLookupItems } from './scannerLookup';
import {
  DEMO_CATEGORY_IDS,
  DEMO_DEFECTED_IDS,
  DEMO_DRAWER_IDS,
  DEMO_DUE_IDS,
  DEMO_GENERAL_SALE_IDS,
  DEMO_LOG_IDS,
  DEMO_PRODUCT_IDS,
  DEMO_SPECIAL_CUSTOMER_IDS,
  DEMO_VARIANT_IDS,
  RESETTABLE_SETTING_DOC_IDS,
  STORE_DATA_COLLECTIONS,
  isUntouchedDemoDataset,
} from './freshStart';
import {
  Category,
  DueRecord,
  InventoryLog,
  Product,
  SpecialCustomer,
  StockPiece,
  Variant,
  DrawerTransaction,
} from '../types/inventory';

// ---------------------------------------------------------------------------
// 1. FIRESTORE SANITIZATION & STAFF RBAC COMPLIANCE (Audit Bugs #1-#4)
// ---------------------------------------------------------------------------

test('Audit Bug #2: stripUndefinedDeep removes nested undefined properties without dropping valid falsy values', () => {
  const payload = {
    id: 'log-def-1',
    product_id: undefined,
    product_name: undefined,
    receipt_number: undefined,
    change_amount: 0,
    is_defected: true,
    is_return: true,
    notes: '',
    nested: {
      a: 1,
      b: undefined,
      c: false,
      d: null,
    },
    items: [
      { id: '1', optional: undefined },
      undefined,
      { id: '2', optional: 'ok' },
    ],
  };

  const cleaned = stripUndefinedDeep(payload) as Record<string, unknown>;
  assert.equal('product_id' in cleaned, false);
  assert.equal('product_name' in cleaned, false);
  assert.equal('receipt_number' in cleaned, false);
  assert.equal(cleaned.change_amount, 0);
  assert.equal(cleaned.is_defected, true);
  assert.equal(cleaned.notes, '');
  assert.deepEqual(cleaned.nested, { a: 1, c: false, d: null });
  assert.deepEqual(cleaned.items, [{ id: '1' }, { id: '2', optional: 'ok' }]);
});

test('Audit Bug #3: buildStaffDuePaymentPatch emits strictly firestore.rules-allowlisted keys', () => {
  const due: DueRecord = {
    id: 'due-100',
    receipt_number: 'REC-100100',
    customer_name: 'Karim Uddin',
    customer_phone: '01711000000',
    variant_id: 'var-1',
    sku: 'AR-ML-PNJ-L-BLK',
    product_name: 'Royal Panjabi',
    quantity: 1,
    total_bill_bdt: 3000,
    initial_due_bdt: 2000,
    paid_amount_bdt: 1500,
    due_amount_bdt: 1500,
    status: 'PARTIAL',
    payment_method: 'CASH',
    notes: 'Half paid',
    payments: [
      { id: 'pay-1', amount: 500, payment_method: 'CASH', notes: 'Installment 1', paid_at: '2026-06-01T10:00:00.000Z' },
    ],
    created_at: '2026-06-01T09:00:00.000Z',
    updated_at: '2026-06-01T10:00:00.000Z',
  };

  const patch = buildStaffDuePaymentPatch(due);
  const allowedSet = new Set<string>(STAFF_DUE_UPDATE_ALLOWED_KEYS);
  for (const key of Object.keys(patch)) {
    assert.equal(allowedSet.has(key), true, `Unexpected key "${key}" not allowed by firestore.rules`);
    assert.notEqual(patch[key], undefined, `Key "${key}" must not be undefined`);
  }
  assert.equal('id' in patch, false);
  assert.equal('customer_name' in patch, false);
  assert.equal(patch.paid_amount_bdt, 1500);
  assert.equal(patch.due_amount_bdt, 1500);
  assert.equal(patch.status, 'PARTIAL');
});

test('Audit Bug #4: buildStaffPieceUpdatePatch emits strictly firestore.rules-allowlisted piece keys', () => {
  const piece: StockPiece = {
    uid: 'AP-123456',
    variant_id: 'var-1',
    product_id: 'prod-1',
    sku: 'AR-ML-PNJ-L-BLK',
    status: 'SOLD',
    created_at: '2026-06-01T09:00:00.000Z',
    sold_at: '2026-06-01T12:00:00.000Z',
    receipt_number: 'REC-100100',
    source: 'INITIAL',
    batch_id: 'batch-1',
  };

  const patch = buildStaffPieceUpdatePatch(piece, '2026-06-01T12:00:00.000Z');
  const allowedSet = new Set<string>(STAFF_PIECE_UPDATE_ALLOWED_KEYS);
  for (const key of Object.keys(patch)) {
    assert.equal(allowedSet.has(key), true, `Unexpected piece key "${key}"`);
  }
  assert.equal('uid' in patch, false);
  assert.equal('sku' in patch, false);
  assert.equal('source' in patch, false);
  assert.equal(patch.status, 'SOLD');
  assert.equal(patch.receipt_number, 'REC-100100');
});

test('Audit Bug #1: filterBackfillPiecesForRole prevents Staff from writing REMOVED pieces or writing without Firebase session', () => {
  const added: StockPiece[] = [
    { uid: 'AP-100001', variant_id: 'v1', product_id: 'p1', sku: 'S1', status: 'IN_STOCK', source: 'INITIAL', batch_id: 'b1', created_at: '2026-06-01T00:00:00Z' },
  ];
  const removed: StockPiece[] = [
    { uid: 'AP-100002', variant_id: 'v1', product_id: 'p1', sku: 'S1', status: 'REMOVED', source: 'INITIAL', batch_id: 'b1', created_at: '2026-06-01T00:00:00Z' },
  ];

  assert.deepEqual(
    filterBackfillPiecesForRole({ isOwnerAdmin: false, hasFirebaseSession: false, addedPieces: added, updatedPieces: removed }),
    []
  );
  assert.deepEqual(
    filterBackfillPiecesForRole({ isOwnerAdmin: false, hasFirebaseSession: true, addedPieces: added, updatedPieces: removed }),
    added
  );
  assert.equal(
    filterBackfillPiecesForRole({ isOwnerAdmin: true, hasFirebaseSession: true, addedPieces: added, updatedPieces: removed }).length,
    2
  );
});

// ---------------------------------------------------------------------------
// 2. END-TO-END POS SALE + DISCOUNT + DUE + CHANGE + BANGLA AVRO SCENARIO
// ---------------------------------------------------------------------------

test('POS Sale Scenario: Bangla Avro inputs, staff >15% discount allowed, partial due, and change calculation', () => {
  const qty = Number(sanitizeDigitsOnly('২')); // 2 pcs
  const unitPrice = 2400;
  const gross = qty * unitPrice; // 4800

  // Staff can apply >15% discount (e.g. ৳1,000 = 20.8% off ৳4,800) without cap rejection
  const largeStaffDiscount = validateStaffSale({
    isOwnerAdmin: false,
    grossAmountBDT: gross,
    discountBDT: 1000,
    dueAmountBDT: 0,
    customerRef: '',
  });
  assert.equal(largeStaffDiscount.valid, true);
  assert.equal(largeStaffDiscount.maxAllowedDiscountBDT, gross);

  // Staff applies 600 BDT discount with 1200 due but no customer -> blocked
  const blockedNoCustomer = validateStaffSale({
    isOwnerAdmin: false,
    grossAmountBDT: gross,
    discountBDT: 600,
    dueAmountBDT: 1200,
    customerRef: ' ',
  });
  assert.equal(blockedNoCustomer.valid, false);
  assert.equal(blockedNoCustomer.errorCode, 'DUE_REQUIRES_CUSTOMER');

  // Valid partial-due sale with customer name
  const validStaff = validateStaffSale({
    isOwnerAdmin: false,
    grossAmountBDT: gross,
    discountBDT: 600,
    dueAmountBDT: 1200,
    customerRef: 'রফিক মিয়া ০১৭১১০০০০০০',
  });
  assert.equal(validStaff.valid, true);

  // Net bill = 4200, paid now = 3000, customer hands ৳৩৫০০ in Bangla digits -> ৳500 change
  const netBill = gross - 600;
  const paidNow = netBill - 1200;
  const change = computeSaleChange(paidNow, '৩৫০০');
  assert.equal(change.receivedAmountBDT, 3500);
  assert.equal(change.changeAmountBDT, 500);
  assert.equal(change.shortfallBDT, 0);

  // Underpayment check: customer hands ৳২৫০০ against ৳৩০০০ paidNow -> ৳500 shortfall, ৳0 change
  const shortChange = computeSaleChange(paidNow, '২৫০০');
  assert.equal(shortChange.changeAmountBDT, 0);
  assert.equal(shortChange.shortfallBDT, 500);

  // Quick cash suggestions are strictly above paidNow (e.g. ৳3100, ৳3500, ৳4000)
  const suggestions = getQuickCashSuggestions(paidNow);
  assert.ok(suggestions.length > 0 && suggestions.every(s => s > paidNow));
});

// ---------------------------------------------------------------------------
// 3. END-TO-END RETURN, 7-DAY BILL GUARD, DUE WAIVER & REFUND CAP SCENARIO
// ---------------------------------------------------------------------------

test('Return Lifecycle Scenario: 7-day verification, partial-due waiver + refund cap, anti-double-return block', () => {
  const nowMs = new Date('2026-06-05T12:00:00.000Z').getTime();
  const saleLog: InventoryLog = {
    id: 'log-sale-1',
    variant_id: 'var-panjabi-1',
    sku: 'AR-ML-PNJ-L-BLK',
    change_amount: -2,
    type: 'SALE',
    previous_stock: 10,
    new_stock: 8,
    retail_price: 2500,
    wholesale_price: 1500,
    discount_amount: 400,
    paid_amount_bdt: 2600,
    due_amount_bdt: 2000,
    receipt_number: 'REC-778899',
    notes: 'POS Sale #REC-778899',
    created_at: '2026-06-02T10:00:00.000Z', // 3 days ago
  };

  // 1. Validate using Bangla digits for receipt number
  const checkOk = validateReturnAgainstBill({
    logs: [saleLog],
    variantId: 'var-panjabi-1',
    sku: 'AR-ML-PNJ-L-BLK',
    receiptInput: '৭৭৮৮৯৯',
    requestedQuantity: 1,
    fallbackUnitPrice: 2500,
    nowMs,
  });
  assert.equal(checkOk.valid, true);
  assert.equal(checkOk.receiptNumber, 'REC-778899');
  assert.equal(checkOk.unitPaidBDT, 2300); // (5000 - 400) / 2

  // 2. Wrong SKU blocked
  const checkWrongSku = validateReturnAgainstBill({
    logs: [saleLog],
    variantId: 'var-other',
    sku: 'AR-FM-SHR-FREE-RED',
    receiptInput: 'REC-778899',
    requestedQuantity: 1,
    fallbackUnitPrice: 2500,
    nowMs,
  });
  assert.equal(checkWrongSku.valid, false);
  assert.equal(checkWrongSku.reason, 'SKU_MISMATCH');

  // 3. Expired bill (8 days old) blocked
  const eightDaysLaterMs = new Date('2026-06-11T12:00:00.000Z').getTime();
  const checkExpired = validateReturnAgainstBill({
    logs: [saleLog],
    variantId: 'var-panjabi-1',
    sku: 'AR-ML-PNJ-L-BLK',
    receiptInput: 'REC-778899',
    requestedQuantity: 1,
    fallbackUnitPrice: 2500,
    nowMs: eightDaysLaterMs,
  });
  assert.equal(checkExpired.valid, false);
  assert.equal(checkExpired.reason, 'BILL_EXPIRED');

  // 4. Partial-due return accounting: return 1 pc worth ৳2,300 against ৳2,000 unpaid due
  // -> ৳2,000 waives unpaid due first, recommended cash refund = ৳300, max cash refund <= paidSoFar (2300)
  const linkedDue: DueRecord = {
    id: 'due-778899',
    receipt_number: 'REC-778899',
    customer_name: 'Salma Begum',
    customer_phone: '01811223344',
    variant_id: 'var-panjabi-1',
    sku: 'AR-ML-PNJ-L-BLK',
    product_name: 'Silk Panjabi',
    quantity: 2,
    total_bill_bdt: 4600,
    initial_due_bdt: 2000,
    paid_amount_bdt: 2600,
    due_amount_bdt: 2000,
    status: 'PARTIAL',
    payment_method: 'CASH',
    payments: [],
    created_at: '2026-06-02T10:00:00.000Z',
    updated_at: '2026-06-02T10:00:00.000Z',
  };

  const bounds = computeReturnRefundBounds({
    returnedValueBDT: 2300,
    linkedDue,
  });
  assert.equal(bounds.dueWaivedAtRecommendedBDT, 2000);
  assert.equal(bounds.recommendedCashRefundBDT, 300);
  assert.equal(bounds.maxCashRefundBDT, 2300);

  const dueAdj = computeReturnDueAdjustment({
    dueRecord: linkedDue,
    unitBillValueBDT: 2300,
    cashRefundBDT: 300,
    returnQty: 1,
    nowIso: '2026-06-05T12:00:00.000Z',
  });
  assert.ok(dueAdj !== null);
  assert.equal(dueAdj.updatedDue.due_amount_bdt, 0);
  assert.equal(dueAdj.updatedDue.paid_amount_bdt, 2300);
  assert.equal(dueAdj.updatedDue.total_bill_bdt, 2300);
  assert.equal(dueAdj.updatedDue.status, 'PAID');

  // 5. Anti-double-return: once 2 pcs are returned (1 resellable + 1 defected), any further return is blocked
  const logsAfterReturns: InventoryLog[] = [
    saleLog,
    {
      ...saleLog,
      id: 'log-ret-1',
      type: 'RESTOCK',
      change_amount: 1,
      is_return: true,
      return_quantity: 1,
      notes: 'Return #REC-778899',
      created_at: '2026-06-03T10:00:00.000Z',
    },
    {
      ...saleLog,
      id: 'log-ret-2',
      type: 'RESTOCK',
      change_amount: 0,
      is_defected: true,
      is_return: true,
      return_quantity: 1,
      notes: 'Defected Return #REC-778899',
      created_at: '2026-06-04T10:00:00.000Z',
    },
  ];
  const checkDoubleReturn = validateReturnAgainstBill({
    logs: logsAfterReturns,
    variantId: 'var-panjabi-1',
    sku: 'AR-ML-PNJ-L-BLK',
    receiptInput: 'REC-778899',
    requestedQuantity: 1,
    fallbackUnitPrice: 2500,
    nowMs,
  });
  assert.equal(checkDoubleReturn.valid, false);
  assert.equal(checkDoubleReturn.reason, 'ALREADY_RETURNED');
});

// ---------------------------------------------------------------------------
// 4. MATRIX PRICING BIDIRECTIONAL MATH & COLLISION-FREE DESIGN CODES
// ---------------------------------------------------------------------------

test('Matrix Creator Scenario: bidirectional wholesale <-> markup <-> retail & unique design codes', () => {
  assert.equal(calculateRetailFromMarkup(1000, 35), 1350);
  assert.equal(calculateMarkupFromRetail(1000, 1350), '35');
  assert.equal(calculateRetailFromMarkup(-50, 35), null);
  assert.equal(calculateMarkupFromRetail(0, 1350), null);

  // Avro Bangla numeric input sanitization
  assert.equal(sanitizeNumericInput('১,২৫০.৫০', { allowDecimal: true }), '1250.50');
  assert.equal(banglaToEnglishDigits('০১৭১২৩৪৫৬৭৮'), '01712345678');

  // Unique design codes across sub-categories: never allow same code for different products
  const codeForDifferentSubCat = resolveCollisionFreeDesignCode(
    'GBD',
    ['Black'],
    ['L'],
    ['ARSHOD-GBD-BLK-L'],
    'ARSHOD',
    ['GBD']
  );
  assert.notEqual(codeForDifferentSubCat, 'GBD');
  assert.equal(codeForDifferentSubCat, 'GBD2');

  const sku = generateSKU(codeForDifferentSubCat, 'Black', 'XL');
  assert.equal(sku, 'ARSHOD-GBD2-BLK-XL');
  assert.deepEqual(ensureUniqueSKUs(['ARSHOD-GBD-BLK-L'], ['ARSHOD-GBD-BLK-L']), ['ARSHOD-GBD-BLK-L-2']);
});

// ---------------------------------------------------------------------------
// 5. STOCK PIECE UID LIFECYCLE & INVENTORY METRICS RECONCILIATION
// ---------------------------------------------------------------------------

test('Stock Piece UID & Metrics Scenario: mint, sell, restock, backfill, and dashboard KPI math', () => {
  const usedUids = new Set<string>();
  const variant: Variant = {
    id: 'v-1',
    product_id: 'p-1',
    sku: 'AR-ML-PNJ-L-WHT',
    size: 'L',
    color: 'White',
    price: 2000,
    wholesale_price: 1200,
    stock_quantity: 5,
    min_stock_alert: 3,
    created_at: '2026-06-01T00:00:00Z',
    updated_at: '2026-06-01T00:00:00Z',
  };

  const minted = mintStockPieces({
    variantId: variant.id,
    productId: variant.product_id,
    sku: variant.sku,
    count: 5,
    usedUids,
    source: 'INITIAL',
  });
  assert.equal(minted.length, 5);
  assert.equal(usedUids.size, 5);

  // Sell 2 pcs -> stock goes 5 -> 3, 2 pieces marked SOLD, 3 remain IN_STOCK
  const stockResult = applyStockChange(variant, -2, 'SALE', 'POS Sale', 1200, 100);
  assert.equal(stockResult.updatedVariant.stock_quantity, 3);
  assert.equal(stockResult.log.discount_amount, 100);

  const soldReconcile = reconcilePiecesOnStockChange({
    variant,
    newStock: 3,
    changeAmount: -2,
    type: 'SALE',
    pieces: minted,
    usedUids,
    receiptNumber: 'REC-111222',
  });
  assert.equal(soldReconcile.removedPieces.length, 2);
  assert.equal(soldReconcile.removedPieces.every(p => p.status === 'SOLD' && p.receipt_number === 'REC-111222'), true);
  assert.equal(soldReconcile.nextPieces.filter(p => p.status === 'IN_STOCK').length, 3);

  // Clamps stock at 0 on excessive negative delta
  const clampedZero = applyStockChange(stockResult.updatedVariant, -10, 'ADJUSTMENT');
  assert.equal(clampedZero.updatedVariant.stock_quantity, 0);

  // Backfill detects mismatch when variant has 4 in stock but only 3 IN_STOCK pieces
  const backfill = backfillMissingPiecesForVariants(
    [{ ...variant, stock_quantity: 4 }],
    soldReconcile.nextPieces,
    usedUids
  );
  assert.equal(backfill.changed, true);
  assert.equal(backfill.addedPieces.length, 1);

  // Dashboard metrics math
  const metrics = calculateMetrics(
    [{ id: 'p-1', category_id: 'c-1', name: 'Panjabi', parent_category: 'MALE', design_code: 'PNJ', base_price: 2000, description: 'Royal Panjabi', created_at: '2026-06-01T00:00:00Z' }],
    [{ ...variant, stock_quantity: 3 }]
  );
  assert.equal(metrics.totalPhysicalUnits, 3);
  assert.equal(metrics.totalValuationBDT, 6000);
  assert.equal(metrics.totalWholesaleValuationBDT, 3600);
  assert.equal(metrics.projectedGrossMarginBDT, 2400);
  assert.equal(metrics.lowStockCount, 1); // 3 <= min_stock_alert (3)
});

// ---------------------------------------------------------------------------
// 6. ANALYTICS P&L, CASH DRAWER GUARD, RBAC & PIN LOCKOUT SCENARIOS
// ---------------------------------------------------------------------------

test('Cash Drawer, Financial P&L Reconciliation, Customer Ledger & RBAC Scenario', () => {
  // Cash drawer staff guard: > 5000 BDT expense allowed for staff when category & notes provided
  const staffLargeExp = validateCashDrawerEntry({
    isOwnerAdmin: false,
    type: 'EXPENSE',
    amountBDT: 6000,
    category: 'Shop Utilities',
    notes: 'Monthly electricity bill',
  });
  assert.equal(staffLargeExp.valid, true);

  const ownerLargeExp = validateCashDrawerEntry({
    isOwnerAdmin: true,
    type: 'EXPENSE',
    amountBDT: 15000,
    category: 'Stock Purchase',
    notes: 'Supplier lot payment',
  });
  assert.equal(ownerLargeExp.valid, true);

  // RBAC route isolation: staff can access scanner & matrix, cannot access analytics or customers
  assert.equal(canAccessTab('scanner', false), true);
  assert.equal(canAccessTab('matrix', false), true);
  assert.equal(canAccessTab('analytics', false), false);
  assert.equal(canAccessTab('customers', false), false);
  assert.equal(canAccessTab('matrix', true), true);
  assert.equal(canAccessTab('analytics', true), true);
  assert.equal(canAccessTab('customers', true), true);

  // PIN Lockout: 5 failed attempts locks for 60s
  let lock = clearPinLockout();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 5; i++) {
    lock = recordFailedPinAttempt(lock, t0);
  }
  const evalLock = evaluatePinLockout(lock, t0 + 10_000);
  assert.equal(evalLock.isLocked, true);
  assert.equal(evalLock.remainingSeconds, 50);

  // Financial P&L reconciliation: net sales, unpaid due, drawer income/expense, remaining income
  const refDate = new Date('2026-06-05T15:00:00.000Z');
  const cats: Category[] = [{ id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE' }];
  const prods: Product[] = [
    { id: 'p1', category_id: 'c1', name: 'Panjabi', parent_category: 'MALE', design_code: 'PNJ', base_price: 2000, description: 'Cotton Panjabi', created_at: '2026-06-01T00:00:00Z' },
  ];
  const vars: Variant[] = [
    { id: 'v1', product_id: 'p1', sku: 'AR-ML-PNJ-L-BLK', size: 'L', color: 'Black', price: 2000, wholesale_price: 1200, stock_quantity: 8, min_stock_alert: 3, created_at: '2026-06-01T00:00:00Z' },
  ];
  const periodLogs: InventoryLog[] = [
    {
      id: 'l1',
      variant_id: 'v1',
      sku: 'AR-ML-PNJ-L-BLK',
      change_amount: -2,
      type: 'SALE',
      previous_stock: 10,
      new_stock: 8,
      retail_price: 2000,
      wholesale_price: 1200,
      discount_amount: 200,
      paid_amount_bdt: 2800,
      due_amount_bdt: 1000,
      receipt_number: 'REC-900001',
      created_at: '2026-06-05T10:00:00.000Z',
    },
  ];
  const periodDrawer: DrawerTransaction[] = [
    {
      id: 'd1',
      type: 'INCOME',
      amount_bdt: 500,
      category: 'Due Collection',
      notes: 'Due Collection #REC-900001',
      created_at: '2026-06-05T11:00:00.000Z',
    },
    {
      id: 'd2',
      type: 'EXPENSE',
      amount_bdt: 300,
      category: 'Tea & Snacks',
      notes: 'Evening tea for shop',
      created_at: '2026-06-05T12:00:00.000Z',
    },
  ];
  const dueRec: DueRecord = {
    id: 'due-900001',
    receipt_number: 'REC-900001',
    customer_name: 'Hasan Ali',
    customer_phone: '01712345678',
    product_name: 'Panjabi',
    quantity: 2,
    total_bill_bdt: 3800,
    initial_due_bdt: 1000,
    paid_amount_bdt: 3300,
    due_amount_bdt: 500,
    status: 'PARTIAL',
    payment_method: 'CASH',
    payments: [{ id: 'p1', amount: 500, payment_method: 'CASH', paid_at: '2026-06-05T11:00:00.000Z' }],
    created_at: '2026-06-05T10:00:00.000Z',
    updated_at: '2026-06-05T11:00:00.000Z',
  };

  const analyticsSummary = calculateAnalytics(
    periodLogs,
    vars,
    prods,
    cats,
    'today',
    [dueRec],
    refDate,
    undefined,
    periodDrawer
  );
  const fin = computePeriodFinancials({
    analyticsSummary,
    drawerTransactions: periodDrawer,
    timeframe: 'today',
    referenceDate: refDate,
  });

  assert.equal(analyticsSummary.totalRevenueBDT, 3800); // 4000 - 200 discount
  assert.equal(analyticsSummary.soldWholesaleValuationBDT, 2400); // 2 * 1200 COGS
  assert.equal(analyticsSummary.totalRevenueBDT - analyticsSummary.soldWholesaleValuationBDT, 1400);
  // Legacy Due Collection drawer entry is ignored in Cash Drawer Income; due collection credits অবশিষ্ট আয় directly
  assert.equal(fin.drawerIncomeBDT, 0);
  assert.equal(fin.dueCollectedBDT, 500);
  assert.equal(fin.drawerExpenseBDT, 300);
  // Remaining cash = (3800 - 1000 due) + 500 due collection - 300 expense = 3000
  assert.equal(fin.pureProfitBDT, 3000);

  // Special customer ledger sync & due deletion reconciliation
  const sc: SpecialCustomer = {
    id: 'sc-1',
    name: 'Hasan Ali',
    phone: '01712345678',
    transactions: [
      {
        id: 'tx-1',
        receipt_number: 'REC-900001',
        product_name: 'Panjabi',
        quantity: 2,
        total_bill_bdt: 3800,
        paid_amount_bdt: 2800,
        due_amount_bdt: 1000,
        payment_method: 'CASH',
        created_at: '2026-06-05T10:00:00.000Z',
      },
    ],
    created_at: '2026-06-01T00:00:00.000Z',
    updated_at: '2026-06-05T10:00:00.000Z',
  };
  const ledger = computeSpecialCustomerLedger(sc, [dueRec]);
  assert.equal(ledger.totalIncomeBDT, 3300);
  assert.equal(ledger.totalDueBDT, 500);

  const afterDel = reconcileDueDeletion({
    deletedDue: dueRec,
    logs: periodLogs,
    specialCustomers: [sc],
    generalCustomerSales: [],
    nowIso: '2026-06-05T13:00:00.000Z',
  });
  // Clears only the remaining unpaid ৳500 without double-counting the ৳500 already collected into Cash Drawer
  assert.equal(afterDel.changedLogs.length, 1);
  assert.equal(afterDel.changedLogs[0].due_amount_bdt, 500);
  assert.equal(afterDel.changedLogs[0].paid_amount_bdt, 3300);
});

// ---------------------------------------------------------------------------
// 7. SCANNER LIVE LOOKUP SCENARIO (BANGLA NAME, UID, SKU)
// ---------------------------------------------------------------------------

test('Scanner Live Lookup Scenario: matches Bangla product name, UID with Bangla digits, and SKU', () => {
  const items = [
    { code: 'AP-445566', sku: 'AR-ML-GBD-L-BLK', productName: 'গেবাডিন পেন্ট', spec: 'L · Black', variantId: 'v1', isPieceUid: true },
    { code: 'AP-778899', sku: 'AR-FM-SHR-FREE-RED', productName: 'জামদানি শাড়ি', spec: 'Free · Red', variantId: 'v2', isPieceUid: true },
  ];

  assert.equal(filterScannerLookupItems(items, '').length, 2);
  assert.equal(filterScannerLookupItems(items, 'গেবাডিন').length, 1);
  assert.equal(filterScannerLookupItems(items, '৪৪৫৫৬৬')[0].code, 'AP-445566');
  assert.equal(filterScannerLookupItems(items, 'SHR')[0].code, 'AP-778899');
  assert.equal(filterScannerLookupItems(items, 'nonexistent-xyz').length, 0);
});

// ---------------------------------------------------------------------------
// 8. AUDIT REGRESSION GUARDS (RECEIPT INPUT, FIRESTORE DOC BOUNDS, CUSTOM PAYLOADS)
// ---------------------------------------------------------------------------

test('Audit Regression: normalizeReceiptInput handles bare/Bangla 4-10 digit receipts and hash prefixes', () => {
  assert.equal(normalizeReceiptInput('123456'), 'REC-123456');
  assert.equal(normalizeReceiptInput('১২৩৪৫৬'), 'REC-123456');
  assert.equal(normalizeReceiptInput('#rec-998877'), 'REC-998877');
  assert.equal(normalizeReceiptInput(' #১২৩৪ '), 'REC-1234');
});

test('Audit Regression: buildRetainedReceiptFirestoreDoc strips undefined and preserves schema integers', () => {
  const doc = buildRetainedReceiptFirestoreDoc(
    {
      uniqueBillRecordNo: 'REC-654321',
      productNameOrSP: 'Cotton Panjabi (Staff)',
      sku: 'AR-ML-PNJ-L-BLK',
      quantity: 2,
      unitPrice: 1850,
      items: [
        {
          productName: 'Cotton Panjabi',
          sku: 'AR-ML-PNJ-L-BLK',
          spec: undefined,
          quantity: 2,
          unitPrice: 1850,
          totalLinePrice: 3700,
          pieceUids: ['AP-100001', 'AP-100002'],
        },
      ],
      subTotal: 3700,
      discount: 200,
      amountDue: 500,
      receiveAmount: 3000,
      cashAmount: 3000,
      cardAmount: 0,
      change: 0,
      modeOfPayment: 'Cash',
      grandTotal: 3500,
      dailyInvoiceSerial: 4,
      formattedDate: '05 Jun 2026, 02:30 PM',
      totalLinePrice: 3700,
      timestampMs: 1780677000000,
      language: 'en',
    },
    { recorded_by: undefined, recorded_role: 'STAFF', created_at: '2026-06-05T14:30:00.000Z' }
  );

  assert.ok(doc !== null);
  assert.equal('recorded_by' in doc, false);
  assert.equal(doc.recorded_role, 'STAFF');
  assert.equal(Number.isInteger(doc.grandTotal), true);
  assert.equal(Number.isInteger(doc.timestampMs), true);
  assert.equal('spec' in doc.items[0], false);
});

test('Audit Regression: stripUndefinedDeep clears optional undefined fields on special/general sale records', () => {
  const customGeneralSale = stripUndefinedDeep({
    id: 'gcs-1',
    receipt_number: 'REC-887766',
    customer_name: 'Walk-in',
    customer_phone: '01700000000',
    variant_id: undefined,
    sku: undefined,
    product_name: 'Custom Tailoring',
    size: undefined,
    color: undefined,
    quantity: 1,
    unit_price_bdt: 1500,
    total_bill_bdt: 1500,
    paid_amount_bdt: 1500,
    due_amount_bdt: 0,
    payment_method: 'CASH',
    created_at: '2026-06-05T14:30:00.000Z',
  }) as Record<string, unknown>;

  for (const [k, v] of Object.entries(customGeneralSale)) {
    assert.notEqual(v, undefined, `Field ${k} must not be undefined`);
  }
  assert.equal('variant_id' in customGeneralSale, false);
  assert.equal('sku' in customGeneralSale, false);
});

test('Fresh Start Safety: isUntouchedDemoDataset purges untouched demo seeds and protects any real user data', () => {
  assert.equal(isUntouchedDemoDataset({}), false);

  const untouchedPayload = {
    categories: DEMO_CATEGORY_IDS.map(id => ({ id })),
    products: DEMO_PRODUCT_IDS.map(id => ({ id })),
    variants: DEMO_VARIANT_IDS.map(id => ({ id })),
    logs: DEMO_LOG_IDS.map(id => ({ id })),
    dues: DEMO_DUE_IDS.map(id => ({ id })),
    drawerTransactions: DEMO_DRAWER_IDS.map(id => ({ id })),
    specialCustomers: DEMO_SPECIAL_CUSTOMER_IDS.map(id => ({ id })),
    generalCustomerSales: DEMO_GENERAL_SALE_IDS.map(id => ({ id })),
    defectedItems: DEMO_DEFECTED_IDS.map(id => ({ id })),
    stockPieces: [{ source: 'MIGRATION', variant_id: DEMO_VARIANT_IDS[0] }],
  };
  assert.equal(isUntouchedDemoDataset(untouchedPayload), true);

  // Adding a single real product, log, due, drawer tx, or fresh-minted stock piece must block purge
  assert.equal(
    isUntouchedDemoDataset({
      ...untouchedPayload,
      products: [...untouchedPayload.products, { id: 'prod-user-1' }],
    }),
    false
  );
  assert.equal(
    isUntouchedDemoDataset({
      ...untouchedPayload,
      logs: [...untouchedPayload.logs, { id: 'log-1780000000000-ab12' }],
    }),
    false
  );
  assert.equal(
    isUntouchedDemoDataset({
      ...untouchedPayload,
      drawerTransactions: [...untouchedPayload.drawerTransactions, { id: 'drw-1780000000000-xy99' }],
    }),
    false
  );
  assert.equal(
    isUntouchedDemoDataset({
      ...untouchedPayload,
      stockPieces: [{ source: 'INITIAL', variant_id: DEMO_VARIANT_IDS[0] }],
    }),
    false
  );
});

test('Empty Catalog Lookup: filterScannerLookupItems safely returns [] when inventory is empty', () => {
  assert.deepEqual(filterScannerLookupItems([], ''), []);
  assert.deepEqual(filterScannerLookupItems([], 'ARSHOD-123'), []);
});

test('Full Wipe Scope: STORE_DATA_COLLECTIONS clears all business data while preserving auth, PIN, and Sheets settings', () => {
  for (const col of [
    'categories',
    'products',
    'variants',
    'stock_pieces',
    'inventory_logs',
    'due_records',
    'drawer_transactions',
    'special_customers',
    'general_customer_sales',
    'defected_items',
    'receipts',
    'daily_analytics',
  ]) {
    assert.ok(STORE_DATA_COLLECTIONS.includes(col), `Missing clearable store collection: ${col}`);
  }
  assert.equal(STORE_DATA_COLLECTIONS.includes('owner_accounts'), false);
  assert.equal(STORE_DATA_COLLECTIONS.includes('users'), false);
  assert.equal(STORE_DATA_COLLECTIONS.includes('settings'), false);
  assert.equal(RESETTABLE_SETTING_DOC_IDS.includes('pin_check'), false);
  assert.equal(RESETTABLE_SETTING_DOC_IDS.includes('security'), false);
  assert.equal(RESETTABLE_SETTING_DOC_IDS.includes('google_sheets'), false);
});

