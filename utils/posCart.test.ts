import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addItemToPosCart,
  updatePosCartItemQty,
  removePosCartItem,
  getPosCartTotals,
  allocateBillAmountsAcrossItems,
  formatMultiItemSummaryLabel,
} from './posCart';
import { validateReturnAgainstBill } from './securityGuards';
import { InventoryLog, PosCartItem, SaleConfirmationItem } from '../types/inventory';

const sampleItemA: SaleConfirmationItem = {
  variantId: 'var-a',
  sku: 'MAL-PAN-REG-M-NVY',
  productName: 'Royal Panjabi',
  categoryName: 'Panjabi',
  parentCategory: 'MALE',
  size: 'M',
  color: 'Navy',
  unitPrice: 2500,
  currentStock: 5,
  scannedPieceUid: 'U-AAA111',
};

const sampleItemA2: SaleConfirmationItem = {
  ...sampleItemA,
  scannedPieceUid: 'U-AAA222',
};

const sampleItemB: SaleConfirmationItem = {
  variantId: 'var-b',
  sku: 'FEM-KUR-SLK-L-RED',
  productName: 'Silk Kurti',
  categoryName: 'Kurti',
  parentCategory: 'FEMALE',
  size: 'L',
  color: 'Red',
  unitPrice: 1850,
  currentStock: 2,
  scannedPieceUid: 'U-BBB111',
};

const sampleItemC: SaleConfirmationItem = {
  variantId: 'var-c',
  sku: 'KID-SHT-CTN-S-WHT',
  productName: 'Kids Cotton Shirt',
  categoryName: 'Shirts',
  parentCategory: 'KIDS',
  size: 'S',
  color: 'White',
  unitPrice: 950,
  currentStock: 10,
};

test('POS cart aggregates distinct UIDs of same SKU and blocks duplicate UID scan', () => {
  let cart: PosCartItem[] = [];

  const r1 = addItemToPosCart(cart, sampleItemA);
  assert.equal(r1.status, 'ADDED');
  cart = r1.cart;
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 1);
  assert.deepEqual(cart[0].scannedPieceUids, ['U-AAA111']);

  // Duplicate physical piece UID must be blocked
  const dup = addItemToPosCart(cart, sampleItemA);
  assert.equal(dup.status, 'DUPLICATE_UID');
  assert.equal(dup.cart[0].quantity, 1);

  // Second physical piece of same SKU groups into same line item
  const r2 = addItemToPosCart(cart, sampleItemA2);
  assert.equal(r2.status, 'INCREMENTED');
  cart = r2.cart;
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 2);
  assert.deepEqual(cart[0].scannedPieceUids, ['U-AAA111', 'U-AAA222']);

  // Add second and third different products
  cart = addItemToPosCart(cart, sampleItemB).cart;
  cart = addItemToPosCart(cart, sampleItemC, 3).cart;

  const totals = getPosCartTotals(cart);
  assert.equal(totals.lineCount, 3);
  assert.equal(totals.totalPieces, 6);
  assert.equal(totals.grossBDT, 2500 * 2 + 1850 * 1 + 950 * 3);
});

test('POS cart enforces stock caps, trims UIDs when quantity decreases, and removes items cleanly', () => {
  let cart: PosCartItem[] = [];
  cart = addItemToPosCart(cart, sampleItemA).cart;
  cart = addItemToPosCart(cart, sampleItemA2).cart;

  // Attempt to exceed stock of 5
  const over = addItemToPosCart(cart, { ...sampleItemA, scannedPieceUid: undefined }, 4);
  assert.equal(over.status, 'EXCEEDS_STOCK');

  // Step quantity down from 2 to 1 trims trailing UID
  cart = updatePosCartItemQty(cart, 'var-a', 1, 5);
  assert.equal(cart[0].quantity, 1);
  assert.deepEqual(cart[0].scannedPieceUids, ['U-AAA111']);

  // Step quantity to 0 removes item
  cart = updatePosCartItemQty(cart, 'var-a', 0, 5);
  assert.equal(cart.length, 0);

  // Explicit remove
  cart = addItemToPosCart(cart, sampleItemB).cart;
  cart = addItemToPosCart(cart, sampleItemC).cart;
  cart = removePosCartItem(cart, 'var-b');
  assert.equal(cart.length, 1);
  assert.equal(cart[0].variantId, 'var-c');
});

test('allocateBillAmountsAcrossItems distributes discount, paid, and due with exact Taka conservation', () => {
  const lines = [
    { variantId: 'var-a', sku: 'SKU-A', quantity: 2, unitPrice: 2500 }, // 5000
    { variantId: 'var-b', sku: 'SKU-B', quantity: 1, unitPrice: 1850 }, // 1850
    { variantId: 'var-c', sku: 'SKU-C', quantity: 3, unitPrice: 950 },  // 2850
  ];
  // Gross = 9700, Discount = 777 (odd number to test remainder handling), Net = 8923, Due = 3333, Paid = 5590
  const allocated = allocateBillAmountsAcrossItems(lines, 777, 3333);

  assert.equal(allocated.length, 3);
  const sumGross = allocated.reduce((s, a) => s + a.grossBDT, 0);
  const sumDiscount = allocated.reduce((s, a) => s + a.discountBDT, 0);
  const sumNet = allocated.reduce((s, a) => s + a.netTotalBDT, 0);
  const sumPaid = allocated.reduce((s, a) => s + a.paidAmountBDT, 0);
  const sumDue = allocated.reduce((s, a) => s + a.dueAmountBDT, 0);

  assert.equal(sumGross, 9700);
  assert.equal(sumDiscount, 777);
  assert.equal(sumNet, 8923);
  assert.equal(sumPaid, 5590);
  assert.equal(sumDue, 3333);

  for (const line of allocated) {
    assert.equal(line.grossBDT - line.discountBDT, line.netTotalBDT);
    assert.equal(line.paidAmountBDT + line.dueAmountBDT, line.netTotalBDT);
    assert.ok(line.discountBDT >= 0 && line.discountBDT <= line.grossBDT);
    assert.ok(line.dueAmountBDT >= 0 && line.dueAmountBDT <= line.netTotalBDT);
  }
});

test('7-day partial return works accurately per SKU on a shared multi-item receipt number', () => {
  const nowIso = new Date().toISOString();
  const allocated = allocateBillAmountsAcrossItems(
    [
      { variantId: 'var-a', sku: 'SKU-A', quantity: 2, unitPrice: 2000 }, // 4000
      { variantId: 'var-b', sku: 'SKU-B', quantity: 1, unitPrice: 1000 }, // 1000
    ],
    500, // 10% bill discount -> 400 on var-a (1800/pc), 100 on var-b (900/pc)
    0
  );

  const logs: InventoryLog[] = allocated.map((line, i) => ({
    id: `log-${i}`,
    variant_id: line.variantId,
    sku: line.sku,
    change_amount: -line.quantity,
    type: 'SALE',
    previous_stock: 10,
    new_stock: 10 - line.quantity,
    retail_price: line.unitPrice,
    discount_amount: line.discountBDT,
    receipt_number: 'REC-554433',
    paid_amount_bdt: line.paidAmountBDT,
    due_amount_bdt: line.dueAmountBDT,
    created_at: nowIso,
  }));

  const retA = validateReturnAgainstBill({
    logs,
    variantId: 'var-a',
    sku: 'SKU-A',
    receiptInput: 'REC-554433',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
  });
  assert.equal(retA.valid, true);
  assert.equal(retA.unitPaidBDT, 1800);
  assert.equal(retA.remainingReturnableQuantity, 2);

  const retB = validateReturnAgainstBill({
    logs,
    variantId: 'var-b',
    sku: 'SKU-B',
    receiptInput: 'REC-554433',
    requestedQuantity: 1,
    fallbackUnitPrice: 1000,
  });
  assert.equal(retB.valid, true);
  assert.equal(retB.unitPaidBDT, 900);
  assert.equal(retB.remainingReturnableQuantity, 1);

  const retWrong = validateReturnAgainstBill({
    logs,
    variantId: 'var-c',
    sku: 'SKU-C',
    receiptInput: 'REC-554433',
    requestedQuantity: 1,
    fallbackUnitPrice: 500,
  });
  assert.equal(retWrong.valid, false);
  assert.equal(retWrong.reason, 'SKU_MISMATCH');
});

test('formatMultiItemSummaryLabel produces crisp labels in English and Bangla', () => {
  assert.equal(
    formatMultiItemSummaryLabel([{ productName: 'Royal Panjabi', size: 'M', color: 'Navy', quantity: 1 }], 'en'),
    'Royal Panjabi (M · Navy)'
  );
  assert.equal(
    formatMultiItemSummaryLabel(
      [
        { productName: 'Royal Panjabi', quantity: 2 },
        { productName: 'Silk Kurti', quantity: 1 },
        { productName: 'Kids Shirt', quantity: 3 },
      ],
      'en'
    ),
    'Royal Panjabi + 2 more'
  );
  assert.equal(
    formatMultiItemSummaryLabel(
      [
        { productName: 'রয়েল পাঞ্জাবি', quantity: 2 },
        { productName: 'সিল্ক কুর্তি', quantity: 1 },
      ],
      'bn'
    ),
    'রয়েল পাঞ্জাবি + আরও ১টি'
  );
});

test('Scanner single-add mode (incrementExisting: false) adds item only once while billing + button still increments', () => {
  const noUidItem: SaleConfirmationItem = { ...sampleItemC, scannedPieceUid: undefined };
  let cart: PosCartItem[] = [];

  // First barcode scan adds 1 piece
  const first = addItemToPosCart(cart, noUidItem, 1, { incrementExisting: false });
  assert.equal(first.status, 'ADDED');
  cart = first.cart;
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 1);

  // Holding the same barcode in front of the scanner repeatedly NEVER increments past 1
  for (let i = 0; i < 8; i += 1) {
    const repeat = addItemToPosCart(cart, noUidItem, 1, { incrementExisting: false });
    assert.equal(repeat.status, 'ALREADY_IN_CART');
    assert.equal(repeat.cart[0].quantity, 1);
    cart = repeat.cart;
  }

  // User clicks the + button in Active Customer Bill -> increments cleanly up to stock
  cart = updatePosCartItemQty(cart, noUidItem.variantId, 2, noUidItem.currentStock);
  assert.equal(cart[0].quantity, 2);
  cart = updatePosCartItemQty(cart, noUidItem.variantId, 3, noUidItem.currentStock);
  assert.equal(cart[0].quantity, 3);

  // Another repeat camera scan STILL leaves manual quantity untouched at 3
  const afterManualPlus = addItemToPosCart(cart, noUidItem, 1, { incrementExisting: false });
  assert.equal(afterManualPlus.status, 'ALREADY_IN_CART');
  assert.equal(afterManualPlus.cart[0].quantity, 3);

  // Scanning a DIFFERENT product barcode still adds the new product cleanly
  const otherItem: SaleConfirmationItem = { ...sampleItemB, scannedPieceUid: undefined };
  const secondProduct = addItemToPosCart(cart, otherItem, 1, { incrementExisting: false });
  assert.equal(secondProduct.status, 'ADDED');
  assert.equal(secondProduct.cart.length, 2);
  assert.equal(secondProduct.cart[1].quantity, 1);
});

