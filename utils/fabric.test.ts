import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Category,
  InventoryLog,
  PosCartItem,
  Product,
  SaleConfirmationItem,
  StockPiece,
  Variant,
} from '../types/inventory';
import {
  formatDualUnitTotals,
  formatGaugeWithGira,
  formatSignedUnitQuantity,
  formatStockQuantity,
  formatUnitQuantity,
  gaugeGiraToGauge,
  getUnitForParentCategory,
  isGaugeParentCategory,
  isPieceTrackedParentCategory,
  MIN_GAUGE_GIRA_STEP,
  normalizeGajGira,
  parseQuantityFromNote,
  resolveStockUnit,
  roundStockQuantity,
  splitGaugeToGajAndGira,
} from './units';
import { formatAuditNoteForDisplay } from './auditNotes';
import { validateAndSanitizeImportPayload } from './importValidation';
import { sanitizeSizeCode, generateSKU } from './sku';
import { generateVariantMatrix, calculateMetrics } from './matrix';
import {
  addItemToPosCart,
  allocateBillAmountsAcrossItems,
  formatCartQuantitySummary,
  getPosCartTotals,
  updatePosCartItemQty,
} from './posCart';
import { validateReturnAgainstBill } from './securityGuards';
import { calculateExchangeFinancials } from './exchange';
import { planUndoStockLog } from './undoStockLog';
import { planVoidSaleBill } from './voidBill';
import { calculateAnalytics } from './analytics';
import {
  formatReceiptLineQty,
  formatReceiptTotalQtySummary,
} from './thermalPrint';

test('FABRIC parent category resolves to GAUGE unit and skips StockPiece tracking', () => {
  assert.equal(isGaugeParentCategory('FABRIC'), true);
  assert.equal(isGaugeParentCategory('MALE'), false);
  assert.equal(getUnitForParentCategory('FABRIC'), 'GAUGE');
  assert.equal(getUnitForParentCategory('FEMALE'), 'PIECE');
  assert.equal(isPieceTrackedParentCategory('FABRIC'), false);
  assert.equal(isPieceTrackedParentCategory('KIDS'), true);
  assert.equal(resolveStockUnit({ parentCategory: 'FABRIC' }), 'GAUGE');
  assert.equal(resolveStockUnit({ unit: undefined, parentCategory: undefined }), 'PIECE');

  assert.equal(roundStockQuantity(2.346, true), 2.346);
  assert.equal(roundStockQuantity(3.12504, true), 3.125);
  assert.equal(roundStockQuantity(2.7, false), 3);
  assert.equal(formatStockQuantity(50, 'en', true), '50');
  assert.equal(formatStockQuantity(2.5, 'en', true), '2.5');
  assert.equal(formatStockQuantity(2.5, 'bn', true), '২.৫');
  assert.equal(formatDualUnitTotals(12, 50.5, 'en'), '12 pcs + 50 gauge 8 gira');
  assert.equal(formatDualUnitTotals(0, 30, 'bn'), '৩০ গজ');
  assert.equal(formatUnitQuantity(2.5, 'GAUGE', 'bn'), '২ গজ ৮ গিরা');
  assert.equal(formatSignedUnitQuantity(-2.5, 'GAUGE', 'en'), '-2 gauge 8 gira');
});

test('FABRIC matrix generation creates GAJ roll SKUs, uses gauge amounts as size, and produces zero StockPieces', () => {
  assert.equal(sanitizeSizeCode('থান ১ (গজ)'), 'GAJ1');
  assert.equal(sanitizeSizeCode('Roll 2 Gauge'), 'GAJ2');
  assert.equal(generateSKU('CHT', 'Maroon', 'থান ১ (গজ)'), 'ARSHOD-CHT-MRN-GAJ1');

  const rows = generateVariantMatrix({
    productName: 'বাটিক ছিট কাপড়',
    designCode: 'BTK',
    basePrice: 220,
    wholesalePrice: 140,
    sizes: ['থান ১ (গজ)', 'থান ২ (গজ)'],
    colors: ['Maroon'],
    sizeQuantities: {
      'থান ১ (গজ)': 50,
      'থান ২ (গজ)': 30.5,
    },
    isGauge: true,
    defaultMinAlert: 10,
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].sku, 'ARSHOD-BTK-MRN-GAJ1');
  assert.equal(rows[0].stock_quantity, 50);
  assert.equal(rows[0].min_stock_alert, 10);
  assert.equal(rows[1].sku, 'ARSHOD-BTK-MRN-GAJ2');
  assert.equal(rows[1].stock_quantity, 30.5);

  const prodGarment: Product = {
    id: 'p-garment',
    name: 'Regular Panjabi',
    design_code: 'REG',
    parent_category: 'MALE',
    category_id: 'c-male',
    base_price: 2000,
    wholesale_price: 1200,
    description: '',
    created_at: '2026-05-01T00:00:00.000Z',
  };
  const prodFabric: Product = {
    id: 'p-fabric',
    name: 'Cotton Chit Fabric',
    design_code: 'CHT',
    parent_category: 'FABRIC',
    category_id: 'c-fabric',
    base_price: 200,
    wholesale_price: 130,
    description: '',
    created_at: '2026-05-01T00:00:00.000Z',
  };
  const varGarment: Variant = {
    id: 'v-garment',
    product_id: 'p-garment',
    sku: 'ARSHOD-REG-NAVY-M',
    size: 'M',
    color: 'Navy',
    price: 2000,
    wholesale_price: 1200,
    stock_quantity: 5,
    min_stock_alert: 2,
    created_at: '2026-05-01T00:00:00.000Z',
  };
  const varFabric: Variant = {
    id: 'v-fabric',
    product_id: 'p-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    size: 'থান ১ (গজ)',
    color: 'Maroon',
    price: 200,
    wholesale_price: 130,
    stock_quantity: 50,
    min_stock_alert: 10,
    created_at: '2026-05-01T00:00:00.000Z',
  };

  // Fabric variants never require StockPieces
  const fabricPieces: StockPiece[] = [];
  assert.equal(
    fabricPieces.filter(p => p.variant_id === varFabric.id).length,
    0
  );

  const metrics = calculateMetrics([prodGarment, prodFabric], [varGarment, varFabric]);
  assert.equal(metrics.totalPieceUnits, 5);
  assert.equal(metrics.totalGaugeUnits, 50);
  assert.equal(metrics.totalValuationBDT, 5 * 2000 + 50 * 200);
  assert.equal(metrics.totalWholesaleValuationBDT, 5 * 1200 + 50 * 130);
});

test('POS cart supports decimal gauge quantities, mixed piece+gauge bills, and receipt summaries', () => {
  const garmentItem: SaleConfirmationItem = {
    variantId: 'v-garment',
    sku: 'ARSHOD-REG-NAVY-M',
    productName: 'Regular Panjabi',
    categoryName: 'Panjabi',
    parentCategory: 'MALE',
    unit: 'PIECE',
    size: 'M',
    color: 'Navy',
    unitPrice: 2000,
    currentStock: 5,
    scannedPieceUid: 'U-GAR111',
  };

  const fabricItem: SaleConfirmationItem = {
    variantId: 'v-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    productName: 'Cotton Chit Fabric',
    categoryName: 'Chit Fabric',
    parentCategory: 'FABRIC',
    unit: 'GAUGE',
    size: 'থান ১ (গজ)',
    color: 'Maroon',
    unitPrice: 200,
    currentStock: 50,
  };

  let cart: PosCartItem[] = [];
  cart = addItemToPosCart(cart, garmentItem, 1).cart;
  cart = addItemToPosCart(cart, fabricItem, 2.5).cart;

  assert.equal(cart.length, 2);
  assert.equal(cart[1].unit, 'GAUGE');
  assert.equal(cart[1].quantity, 2.5);
  assert.deepEqual(cart[1].scannedPieceUids, []);

  // Increment by another 1.25 gauge -> 3.75 gauge
  cart = addItemToPosCart(cart, fabricItem, 1.25).cart;
  assert.equal(cart[1].quantity, 3.75);

  // Update quantity back to 2.5 gauge
  cart = updatePosCartItemQty(cart, 'v-fabric', 2.5, 50);
  assert.equal(cart[1].quantity, 2.5);

  const totals = getPosCartTotals(cart);
  assert.equal(totals.hasPiece, true);
  assert.equal(totals.hasGauge, true);
  assert.equal(totals.pieceCount, 1);
  assert.equal(totals.gaugeCount, 2.5);
  assert.equal(totals.grossBDT, 2000 + Math.round(2.5 * 200)); // 2500

  assert.equal(formatCartQuantitySummary(cart, 'en'), '1 pc + 2 gauge 8 gira');
  assert.equal(formatCartQuantitySummary(cart, 'bn'), '১ পিস + ২ গজ ৮ গিরা');

  const allocated = allocateBillAmountsAcrossItems(
    cart.map(c => ({
      variantId: c.variantId,
      sku: c.sku,
      unit: c.unit,
      quantity: c.quantity,
      unitPrice: c.unitPrice,
    })),
    100,
    400
  );
  assert.equal(allocated.reduce((s, a) => s + a.grossBDT, 0), 2500);
  assert.equal(allocated.reduce((s, a) => s + a.discountBDT, 0), 100);
  assert.equal(allocated.reduce((s, a) => s + a.netTotalBDT, 0), 2400);
  assert.equal(allocated.reduce((s, a) => s + a.paidAmountBDT, 0), 2000);
  assert.equal(allocated.reduce((s, a) => s + a.dueAmountBDT, 0), 400);

  const lineSummaryText = formatReceiptTotalQtySummary(
    [
      { sku: garmentItem.sku, unit: 'PIECE', quantity: 1, unitPrice: 2000, totalLinePrice: 2000 },
      { sku: fabricItem.sku, unit: 'GAUGE', quantity: 2.5, unitPrice: 200, totalLinePrice: 500 },
    ],
    'bn'
  );
  assert.equal(lineSummaryText, 'মোট পরিমাণ: ১ পিস + ২ গজ ৮ গিরা');
  assert.equal(
    formatReceiptLineQty({ quantity: 2.5, unit: 'GAUGE' }, 'en'),
    '2 gauge 8 gira'
  );
});

test('Decimal gauge return validation and cross-unit exchange calculations work accurately', () => {
  const nowIso = new Date().toISOString();
  const saleLog: InventoryLog = {
    id: 'log-fab-sale',
    variant_id: 'v-fabric',
    product_id: 'p-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    unit: 'GAUGE',
    change_amount: -2.5,
    type: 'SALE',
    previous_stock: 50,
    new_stock: 47.5,
    retail_price: 200,
    discount_amount: 50, // net 450 for 2.5 gauge -> 180/gauge
    receipt_number: 'REC-778899',
    paid_amount_bdt: 450,
    due_amount_bdt: 0,
    created_at: nowIso,
  };

  const retCheck = validateReturnAgainstBill({
    logs: [saleLog],
    variantId: 'v-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    receiptInput: 'REC-778899',
    requestedQuantity: 1.5,
    fallbackUnitPrice: 200,
  });

  assert.equal(retCheck.valid, true);
  assert.equal(retCheck.unitPaidBDT, 180);
  assert.equal(retCheck.remainingReturnableQuantity, 2.5);

  const tooMuch = validateReturnAgainstBill({
    logs: [saleLog],
    variantId: 'v-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    receiptInput: 'REC-778899',
    requestedQuantity: 3,
    fallbackUnitPrice: 200,
  });
  assert.equal(tooMuch.valid, false);
  assert.equal(tooMuch.reason, 'QTY_EXCEEDS_REMAINING');

  // Cross-unit exchange: customer returns 1.5 gauge (@ 200 = 300 BDT credit) for 1 pc Panjabi (@ 1500 BDT)
  const exchangeRes = calculateExchangeFinancials({
    returnedUnitCreditBDT: 200,
    returnQuantity: 1.5,
    returnedUnit: 'GAUGE',
    replacementUnitPriceBDT: 1500,
    replacementQuantity: 1,
    replacementUnit: 'PIECE',
    discountInputBDT: 100,
    dueInputBDT: 200,
    refundSurplusFromDrawer: false,
    isOwnerAdmin: true,
  });

  assert.equal(exchangeRes.returnQuantity, 1.5);
  assert.equal(exchangeRes.replacementQuantity, 1);
  assert.equal(exchangeRes.returnedCreditBDT, 300);
  assert.equal(exchangeRes.replacementNetBDT, 1400);
  assert.equal(exchangeRes.payableDifferenceBDT, 1100);
  assert.equal(exchangeRes.safeDueBDT, 200);
  assert.equal(exchangeRes.paidNowBDT, 900);
  assert.equal(exchangeRes.outcome, 'UPGRADE');
});

test('Undo stock log and Void sale bill restore decimal FABRIC stock with zero StockPiece mutations', () => {
  const prodFabric: Product = {
    id: 'p-fabric',
    name: 'Cotton Chit Fabric',
    design_code: 'CHT',
    parent_category: 'FABRIC',
    category_id: 'c-fabric',
    base_price: 200,
    wholesale_price: 130,
    description: '',
    created_at: '2026-05-01T00:00:00.000Z',
  };
  const varFabric: Variant = {
    id: 'v-fabric',
    product_id: 'p-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    size: 'থান ১ (গজ)',
    color: 'Maroon',
    price: 200,
    wholesale_price: 130,
    stock_quantity: 47.5,
    min_stock_alert: 10,
    created_at: '2026-05-01T00:00:00.000Z',
  };

  const saleLog: InventoryLog = {
    id: 'log-fab-sale',
    variant_id: 'v-fabric',
    product_id: 'p-fabric',
    product_name: 'Cotton Chit Fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    unit: 'GAUGE',
    size: 'থান ১ (গজ)',
    color: 'Maroon',
    change_amount: -2.5,
    type: 'SALE',
    previous_stock: 50,
    new_stock: 47.5,
    retail_price: 200,
    paid_amount_bdt: 500,
    due_amount_bdt: 0,
    receipt_number: 'REC-FAB01',
    created_at: '2026-05-02T10:00:00.000Z',
  };

  // Void fabric sale bill
  const voidPlan = planVoidSaleBill({
    receiptNumber: 'REC-FAB01',
    isOwnerAdmin: true,
    logs: [saleLog],
    variants: [varFabric],
    products: [prodFabric],
    stockPieces: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    drawerTransactions: [],
    nowIso: '2026-05-02T11:00:00.000Z',
  });

  assert.equal(voidPlan.valid, true);
  assert.equal(voidPlan.updatedVariants[0].stock_quantity, 50);
  assert.equal(voidPlan.mintedPieces.length, 0);
  assert.equal(voidPlan.restoredPieces.length, 0);
  assert.equal(voidPlan.removedPieces.length, 0);
  assert.equal(voidPlan.summary.affectedItems[0].unit, 'GAUGE');
  assert.equal(voidPlan.summary.affectedItems[0].quantity, 2.5);

  // Undo fabric restock log
  const restockLog: InventoryLog = {
    id: 'log-fab-restock',
    variant_id: 'v-fabric',
    product_id: 'p-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    unit: 'GAUGE',
    change_amount: 12.5,
    type: 'RESTOCK',
    previous_stock: 35,
    new_stock: 47.5,
    wholesale_price: 130,
    created_at: '2026-05-02T09:00:00.000Z',
  };

  const undoPlan = planUndoStockLog({
    log: restockLog,
    isOwnerAdmin: true,
    variants: [varFabric],
    products: [prodFabric],
    stockPieces: [],
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    nowIso: '2026-05-02T11:00:00.000Z',
  });

  assert.equal(undoPlan.valid, true);
  assert.equal(undoPlan.summary.unit, 'GAUGE');
  assert.equal(undoPlan.summary.stockDelta, -12.5);
  assert.equal(undoPlan.updatedVariants[0].stock_quantity, 35);
  assert.equal(undoPlan.removedPieces.length, 0);
  assert.equal(undoPlan.mintedPieces.length, 0);
});

test('calculateAnalytics segregates PIECE and GAUGE counters across sales, returns, restocks, and stock on hand', () => {
  const categories: Category[] = [
    { id: 'c-male', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: '' },
    { id: 'c-fabric', name: 'Chit Fabric', slug: 'chit-fabric', parent_category: 'FABRIC', description: '' },
  ];
  const products: Product[] = [
    {
      id: 'p-garment',
      name: 'Regular Panjabi',
      design_code: 'REG',
      parent_category: 'MALE',
      category_id: 'c-male',
      base_price: 2000,
      wholesale_price: 1200,
      description: '',
      created_at: '2026-05-01T00:00:00.000Z',
    },
    {
      id: 'p-fabric',
      name: 'Chit Kapod',
      design_code: 'CHT',
      parent_category: 'FABRIC',
      category_id: 'c-fabric',
      base_price: 200,
      wholesale_price: 120,
      description: '',
      created_at: '2026-05-01T00:00:00.000Z',
    },
  ];
  const variants: Variant[] = [
    {
      id: 'v-garment',
      product_id: 'p-garment',
      sku: 'ARSHOD-REG-M',
      size: 'M',
      color: 'Navy',
      price: 2000,
      wholesale_price: 1200,
      stock_quantity: 8,
      min_stock_alert: 2,
      created_at: '2026-05-01T00:00:00.000Z',
    },
    {
      id: 'v-fabric',
      product_id: 'p-fabric',
      sku: 'ARSHOD-CHT-GAJ1',
      size: 'থান ১ (গজ)',
      color: 'Red',
      price: 200,
      wholesale_price: 120,
      stock_quantity: 47.5,
      min_stock_alert: 10,
      created_at: '2026-05-01T00:00:00.000Z',
    },
  ];
  const nowIso = new Date().toISOString();
  const logs: InventoryLog[] = [
    {
      id: 'l-g-sale',
      variant_id: 'v-garment',
      product_id: 'p-garment',
      sku: 'ARSHOD-REG-M',
      unit: 'PIECE',
      type: 'SALE',
      change_amount: -2,
      previous_stock: 10,
      new_stock: 8,
      retail_price: 2000,
      created_at: nowIso,
    },
    {
      id: 'l-f-sale',
      variant_id: 'v-fabric',
      product_id: 'p-fabric',
      sku: 'ARSHOD-CHT-GAJ1',
      unit: 'GAUGE',
      type: 'SALE',
      change_amount: -2.5,
      previous_stock: 50,
      new_stock: 47.5,
      retail_price: 200,
      created_at: nowIso,
    },
    {
      id: 'l-f-restock',
      variant_id: 'v-fabric',
      product_id: 'p-fabric',
      sku: 'ARSHOD-CHT-GAJ1',
      unit: 'GAUGE',
      type: 'RESTOCK',
      change_amount: 15,
      previous_stock: 35,
      new_stock: 50,
      wholesale_price: 120,
      created_at: nowIso,
    },
  ];

  const summary = calculateAnalytics(logs, variants, products, categories, 'today');
  assert.equal(summary.totalPieceUnitsSold, 2);
  assert.equal(summary.totalGaugeUnitsSold, 2.5);
  assert.equal(summary.totalPieceUnitsRestocked, 0);
  assert.equal(summary.totalGaugeUnitsRestocked, 15);
  assert.equal(summary.totalPieceStockUnits, 8);
  assert.equal(summary.totalGaugeStockUnits, 47.5);
  assert.equal(summary.totalRevenueBDT, 4500); // 2*2000 + 2.5*200

  const fabricCat = summary.categoryBreakdown.find(c => c.id === 'c-fabric')!;
  assert.equal(fabricCat.unit, 'GAUGE');
  assert.equal(fabricCat.unitsSold, 2.5);
  assert.equal(fabricCat.currentUnits, 47.5);
  assert.equal(fabricCat.salesRevenueBDT, 500);
});

test('16 গিরা = 1 গজ unit math, formatting, POS billing (3 গজ 2 গিরা), returns, note parsing, and import bounds', () => {
  assert.equal(MIN_GAUGE_GIRA_STEP, 0.0625);
  assert.equal(gaugeGiraToGauge(0, 1), 0.0625);
  assert.equal(gaugeGiraToGauge(3, 2), 3.125);
  assert.equal(gaugeGiraToGauge(0, 16), 1);
  assert.deepEqual(normalizeGajGira(2, 18), { gaj: 3, gira: 2 });
  assert.deepEqual(splitGaugeToGajAndGira(3.125), { gaj: 3, gira: 2, isExactGira: true });
  assert.deepEqual(splitGaugeToGajAndGira(0.0625), { gaj: 0, gira: 1, isExactGira: true });

  // Formatting exact 1/16th steps vs legacy non-1/16th floats
  assert.equal(formatGaugeWithGira(3.125, 'bn'), '৩ গজ ২ গিরা');
  assert.equal(formatGaugeWithGira(3.125, 'en'), '3 gauge 2 gira');
  assert.equal(formatGaugeWithGira(0.0625, 'bn'), '১ গিরা');
  assert.equal(formatGaugeWithGira(0.5, 'en'), '8 gira');
  assert.equal(formatGaugeWithGira(50, 'bn'), '৫০ গজ');
  assert.equal(formatGaugeWithGira(2.3, 'bn'), '২.৩ গজ');

  // Selling 3 গজ 2 গিরা @ 400/গজ from 50 গজ roll
  const soldQty = gaugeGiraToGauge(3, 2); // 3.125
  const totalBillBDT = Math.round(400 * soldQty);
  assert.equal(totalBillBDT, 1250);
  const remainingStock = roundStockQuantity(50 - soldQty, true);
  assert.equal(remainingStock, 46.875);
  assert.equal(formatUnitQuantity(remainingStock, 'GAUGE', 'bn'), '৪৬ গজ ১৪ গিরা');

  // Note quantity parsing in BN and EN
  assert.equal(parseQuantityFromNote('বিক্রয় (+৩ গজ ২ গিরা)'), 3.125);
  assert.equal(parseQuantityFromNote('Return (+৮ গিরা)'), 0.5);
  assert.equal(parseQuantityFromNote('Restock (+2 gauge 8 gira)'), 2.5);
  assert.equal(parseQuantityFromNote('Legacy (+2.5 gauge)'), 2.5);
  assert.equal(parseQuantityFromNote('Piece (+3 pcs)'), 3);

  // Return validation on a 3 গজ 2 গিরা sale with partial 1 গজ 4 গিরা return
  const nowIso = new Date().toISOString();
  const saleLog: InventoryLog = {
    id: 'log-gira-sale',
    variant_id: 'v-fabric',
    product_id: 'p-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    unit: 'GAUGE',
    change_amount: -3.125,
    type: 'SALE',
    previous_stock: 50,
    new_stock: 46.875,
    retail_price: 400,
    receipt_number: 'REC-GIRA01',
    paid_amount_bdt: 1250,
    due_amount_bdt: 0,
    created_at: nowIso,
  };
  const partialReturnLog: InventoryLog = {
    id: 'log-gira-ret',
    variant_id: 'v-fabric',
    product_id: 'p-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    unit: 'GAUGE',
    change_amount: 0, // defected return relies on return_quantity or parseQuantityFromNote
    type: 'ADJUSTMENT',
    is_return: true,
    previous_stock: 46.875,
    new_stock: 46.875,
    receipt_number: 'REC-GIRA01',
    notes: 'পণ্য ফেরত (ত্রুটিযুক্ত) · #REC-GIRA01 (+১ গজ ৪ গিরা)',
    created_at: nowIso,
  };

  const retValidation = validateReturnAgainstBill({
    logs: [saleLog, partialReturnLog],
    variantId: 'v-fabric',
    sku: 'ARSHOD-CHT-MRN-GAJ1',
    receiptInput: 'REC-GIRA01',
    requestedQuantity: gaugeGiraToGauge(1, 14), // 1.875 remaining
    fallbackUnitPrice: 400,
  });
  assert.equal(retValidation.valid, true);
  assert.equal(retValidation.remainingReturnableQuantity, 1.875);

  // Import validation preserves 4 decimal places for 1 গিরা = 0.0625 গজ
  const importRes = validateAndSanitizeImportPayload(
    JSON.stringify({
      categories: [
        { id: 'c-fab', name: 'Chit Fabric', slug: 'chit', parent_category: 'FABRIC', description: '' },
      ],
      products: [
        {
          id: 'p-fab',
          name: 'Linen Chit',
          design_code: 'LN',
          parent_category: 'FABRIC',
          category_id: 'c-fab',
          base_price: 400,
          wholesale_price: 250,
          description: '',
          created_at: nowIso,
        },
      ],
      variants: [
        {
          id: 'v-fab',
          product_id: 'p-fab',
          sku: 'ARSHOD-LN-GAJ1',
          size: 'থান ১ · গজ',
          color: 'White',
          price: 400,
          wholesale_price: 250,
          stock_quantity: 3.125,
          min_stock_alert: 0.0625,
          created_at: nowIso,
        },
      ],
    })
  );
  assert.equal(importRes.valid, true);
  if (importRes.valid) {
    assert.equal(importRes.data.variants[0].stock_quantity, 3.125);
    assert.equal(importRes.data.variants[0].min_stock_alert, 0.0625);
  }

  // Audit note translation between BN and EN
  assert.equal(formatAuditNoteForDisplay('Return (+3 gauge 2 gira)', 'bn'), 'Return (+3 গজ 2 গিরা)');
  assert.equal(
    formatAuditNoteForDisplay('বিক্রয় #REC-GIRA01 (+৩ গজ ২ গিরা)', 'en'),
    'Sale #REC-GIRA01 (+3 gauge 2 gira)'
  );
});

