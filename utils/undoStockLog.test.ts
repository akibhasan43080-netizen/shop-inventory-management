import test from 'node:test';
import assert from 'node:assert/strict';
import { planUndoStockLog } from './undoStockLog';
import {
  DefectedItemRecord,
  DrawerTransaction,
  DueRecord,
  GeneralCustomerSaleRecord,
  InventoryLog,
  Product,
  SpecialCustomer,
  StockPiece,
  Variant,
} from '../types/inventory';

const prodA: Product = {
  id: 'prod-1',
  name: 'Regular Panjabi',
  design_code: 'REG',
  parent_category: 'MALE',
  category_id: 'sub-male-panjabi',
  base_price: 2000,
  wholesale_price: 1200,
  description: '',
  created_at: '2026-01-01T00:00:00.000Z',
};

const baseVariant: Variant = {
  id: 'var-a',
  product_id: 'prod-1',
  sku: 'ARSHOD-REG-NAVY-M',
  size: 'M',
  color: 'Navy',
  price: 2000,
  wholesale_price: 1200,
  stock_quantity: 5,
  min_stock_alert: 2,
  created_at: '2026-01-01T00:00:00.000Z',
};

const makePiece = (
  uid: string,
  status: StockPiece['status'] = 'IN_STOCK',
  source: StockPiece['source'] = 'RESTOCK',
  extra?: Partial<StockPiece>
): StockPiece => ({
  uid,
  variant_id: 'var-a',
  product_id: 'prod-1',
  sku: 'ARSHOD-REG-NAVY-M',
  status,
  source,
  batch_id: 'batch-1',
  created_at: '2026-05-01T10:00:00.000Z',
  ...extra,
});

test('non-owner staff cannot undo stock changes (OWNER_ONLY)', () => {
  const log: InventoryLog = {
    id: 'log-r1',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 2,
    type: 'RESTOCK',
    previous_stock: 3,
    new_stock: 5,
    created_at: '2026-05-01T10:00:00.000Z',
  };

  const plan = planUndoStockLog({
    log,
    isOwnerAdmin: false,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [],
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });

  assert.equal(plan.valid, false);
  assert.equal(plan.reason, 'OWNER_ONLY');
});

test('sale bill and exchange return logs defer to Cancel Bill flow', () => {
  const saleLog: InventoryLog = {
    id: 'log-s1',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: -1,
    type: 'SALE',
    previous_stock: 5,
    new_stock: 4,
    receipt_number: 'REC-100001',
    created_at: '2026-05-01T10:00:00.000Z',
  };

  const salePlan = planUndoStockLog({
    log: saleLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [],
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });
  assert.equal(salePlan.valid, false);
  assert.equal(salePlan.reason, 'USE_CANCEL_BILL_FOR_SALE');

  const exReturnLog: InventoryLog = {
    id: 'log-ex-ret',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 1,
    type: 'RESTOCK',
    is_return: true,
    is_exchange: true,
    receipt_number: 'REC-100001',
    exchange_ref_receipt: 'REC-100002',
    previous_stock: 4,
    new_stock: 5,
    created_at: '2026-05-02T10:00:00.000Z',
  };

  const exPlan = planUndoStockLog({
    log: exReturnLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [],
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });
  assert.equal(exPlan.valid, false);
  assert.equal(exPlan.reason, 'USE_CANCEL_BILL_FOR_EXCHANGE');
  assert.equal(exPlan.exchangeRefReceipt, 'REC-100002');
});

test('undoes supplier restock: subtracts stock, removes exact batch UIDs, and deletes linked Cash Drawer expense', () => {
  const restockTime = '2026-05-03T11:00:00.000Z';
  const restockLog: InventoryLog = {
    id: 'log-restock-1',
    variant_id: 'var-a',
    product_id: 'prod-1',
    product_name: 'Regular Panjabi',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 3,
    type: 'RESTOCK',
    previous_stock: 2,
    new_stock: 5,
    wholesale_price: 1200,
    piece_uids: ['U-NEW001', 'U-NEW002', 'U-NEW003'],
    notes: 'Supplier Intake · ক্যাশ ড্রয়ার থেকে পরিশোধ (-৳3,600)',
    created_at: restockTime,
  };

  const pieces: StockPiece[] = [
    makePiece('U-OLD001', 'IN_STOCK', 'INITIAL'),
    makePiece('U-OLD002', 'IN_STOCK', 'INITIAL'),
    makePiece('U-NEW001', 'IN_STOCK', 'RESTOCK'),
    makePiece('U-NEW002', 'IN_STOCK', 'RESTOCK'),
    makePiece('U-NEW003', 'IN_STOCK', 'RESTOCK'),
  ];

  const drawerTx: DrawerTransaction = {
    id: 'dt-restock-1',
    type: 'EXPENSE',
    amount_bdt: 3600,
    category: 'Stock Purchase',
    recorded_by: 'মাল রিসিভ (ক্যাশ ড্রয়ার)',
    notes: 'ক্যাশ ড্রয়ার থেকে মাল রিসিভ: Regular Panjabi (ARSHOD-REG-NAVY-M) (+3 পিস, প্রতি পিস ৳1,200)',
    created_at: '2026-05-03T11:00:00.500Z',
  };

  const unrelatedDrawerTx: DrawerTransaction = {
    id: 'dt-other',
    type: 'EXPENSE',
    amount_bdt: 500,
    category: 'Tea & Snacks',
    recorded_by: 'Owner',
    notes: 'Evening snacks',
    created_at: '2026-05-03T11:00:01.000Z',
  };

  const plan = planUndoStockLog({
    log: restockLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: pieces,
    drawerTransactions: [drawerTx, unrelatedDrawerTx],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    nowIso: '2026-05-04T09:00:00.000Z',
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.kind, 'RESTOCK');
  assert.equal(plan.variantDelta?.delta, -3);
  assert.equal(plan.variantDelta?.newStock, 2);
  assert.equal(plan.updatedVariants[0].stock_quantity, 2);
  assert.deepEqual(plan.summary.removedPieceUids, ['U-NEW001', 'U-NEW002', 'U-NEW003']);
  assert.equal(plan.nextPieces.filter(p => p.status === 'IN_STOCK').length, 2);
  assert.deepEqual(plan.removedDrawerTransactionIds, ['dt-restock-1']);
  assert.equal(plan.summary.removedDrawerAmountBDT, 3600);
  assert.deepEqual(plan.removedLogIds, ['log-restock-1']);
});

test('blocks restock undo if pieces from that batch were already sold', () => {
  const restockLog: InventoryLog = {
    id: 'log-restock-2',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 2,
    type: 'RESTOCK',
    previous_stock: 4,
    new_stock: 6,
    piece_uids: ['U-BAT001', 'U-BAT002'],
    created_at: '2026-05-03T11:00:00.000Z',
  };

  const pieces: StockPiece[] = [
    makePiece('U-OLD001', 'IN_STOCK'),
    makePiece('U-OLD002', 'IN_STOCK'),
    makePiece('U-OLD003', 'IN_STOCK'),
    makePiece('U-OLD004', 'IN_STOCK'),
    makePiece('U-BAT001', 'SOLD', 'RESTOCK', { receipt_number: 'REC-999111' }),
    makePiece('U-BAT002', 'IN_STOCK', 'RESTOCK'),
  ];

  const plan = planUndoStockLog({
    log: restockLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: pieces,
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });

  assert.equal(plan.valid, false);
  assert.equal(plan.reason, 'PIECES_ALREADY_SOLD');
});

test('undoes resellable customer return: removes stock + UIDs + Cash Drawer refund + restores Due & Customer Ledgers', () => {
  const returnTime = '2026-05-05T14:00:00.000Z';
  const returnLog: InventoryLog = {
    id: 'log-ret-1',
    variant_id: 'var-a',
    product_id: 'prod-1',
    product_name: 'Regular Panjabi',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 1,
    type: 'RESTOCK',
    is_return: true,
    is_defected: false,
    return_quantity: 1,
    refund_amount_bdt: 500,
    receipt_number: 'REC-777001',
    previous_stock: 4,
    new_stock: 5,
    piece_uids: ['U-RET001'],
    notes: 'পণ্য রিটার্ন (বিল #REC-777001) (+1 পিস) · ক্যাশ ড্রয়ার থেকে ফেরত -৳500 · বাকি মওকুফ -৳1,500',
    created_at: returnTime,
  };

  const dueBeforeUndo: DueRecord = {
    id: 'due-1',
    receipt_number: 'REC-777001',
    customer_name: 'Tariqul',
    customer_phone: '01700000001',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    product_name: 'Regular Panjabi',
    quantity: 2,
    total_bill_bdt: 2000, // reduced from 4000
    paid_amount_bdt: 1500, // reduced from 2000 after 500 refund
    due_amount_bdt: 500, // reduced from 2000 after 1500 credit
    initial_due_bdt: 500,
    payment_method: 'CASH',
    status: 'PARTIAL',
    payments: [
      {
        id: 'retcr-123',
        amount: 1500,
        payment_method: 'CASH',
        notes: 'Return Credit Adjustment (-1 pc) · Resellable Return',
        paid_at: returnTime,
      },
    ],
    created_at: '2026-05-01T10:00:00.000Z',
    updated_at: returnTime,
  };

  const specialCustomer: SpecialCustomer = {
    id: 'sc-1',
    name: 'Tariqul',
    phone: '01700000001',
    transactions: [
      {
        id: 'sctx-1',
        receipt_number: 'REC-777001',
        product_name: 'Regular Panjabi',
        quantity: 2,
        total_bill_bdt: 2000,
        paid_amount_bdt: 1500,
        due_amount_bdt: 500,
        payment_method: 'CASH',
        notes: 'VIP bill · [Returned 1 pc · Refund -৳500 · Due Credit -৳1500]',
        created_at: '2026-05-01T10:00:00.000Z',
      },
    ],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: returnTime,
  };

  const generalSale: GeneralCustomerSaleRecord = {
    id: 'gen-1',
    receipt_number: 'REC-777001',
    customer_ref: 'Tariqul (01700000001)',
    sku: 'ARSHOD-REG-NAVY-M',
    product_name: 'Regular Panjabi',
    quantity: 2,
    unit_price_bdt: 2000,
    discount_amount_bdt: 0,
    total_bill_bdt: 2000,
    paid_amount_bdt: 1500,
    due_amount_bdt: 500,
    payment_method: 'CASH',
    created_at: '2026-05-01T10:00:00.000Z',
  };

  const drawerRefund: DrawerTransaction = {
    id: 'dt-ret-1',
    type: 'EXPENSE',
    amount_bdt: 500,
    category: 'Customer Refund',
    recorded_by: 'Store Owner (Product Return)',
    notes: 'Product Return Refund: Bill #REC-777001 · Regular Panjabi (ARSHOD-REG-NAVY-M) (1 pc)',
    created_at: returnTime,
  };

  const plan = planUndoStockLog({
    log: returnLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [
      makePiece('U-1', 'IN_STOCK'),
      makePiece('U-2', 'IN_STOCK'),
      makePiece('U-3', 'IN_STOCK'),
      makePiece('U-4', 'IN_STOCK'),
      makePiece('U-RET001', 'IN_STOCK', 'RETURN'),
    ],
    drawerTransactions: [drawerRefund],
    defectedItems: [],
    dues: [dueBeforeUndo],
    specialCustomers: [specialCustomer],
    generalCustomerSales: [generalSale],
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.kind, 'RETURN_RESELLABLE');
  assert.equal(plan.variantDelta?.delta, -1);
  assert.equal(plan.variantDelta?.newStock, 4);
  assert.deepEqual(plan.summary.removedPieceUids, ['U-RET001']);
  assert.deepEqual(plan.removedDrawerTransactionIds, ['dt-ret-1']);
  assert.equal(plan.updatedDue?.due_amount_bdt, 2000);
  assert.equal(plan.updatedDue?.paid_amount_bdt, 2000);
  assert.equal(plan.updatedDue?.total_bill_bdt, 4000);
  assert.equal(plan.updatedDue?.payments.length, 0);
  assert.equal(plan.changedSpecialCustomers[0].transactions[0].due_amount_bdt, 2000);
  assert.equal(plan.changedSpecialCustomers[0].transactions[0].paid_amount_bdt, 2000);
  assert.equal(plan.changedSpecialCustomers[0].transactions[0].notes, 'VIP bill');
  assert.equal(plan.changedGeneralSales[0].due_amount_bdt, 2000);
  assert.equal(plan.changedGeneralSales[0].paid_amount_bdt, 2000);
});

test('undoes defected return: keeps sellable stock untouched and removes defected item + refund expense', () => {
  const defTime = '2026-05-06T12:00:00.000Z';
  const defLog: InventoryLog = {
    id: 'log-def-1',
    variant_id: 'var-a',
    product_id: 'prod-1',
    product_name: 'Regular Panjabi',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 0,
    type: 'RESTOCK',
    is_return: true,
    is_defected: true,
    return_quantity: 1,
    refund_amount_bdt: 2000,
    receipt_number: 'REC-888001',
    previous_stock: 5,
    new_stock: 5,
    notes: 'পণ্য রিটার্ন (বিল #REC-888001) (+1 পিস) · ত্রুটিযুক্ত পণ্য · ক্যাশ ড্রয়ার থেকে ফেরত -৳2,000',
    created_at: defTime,
  };

  const defRecord: DefectedItemRecord = {
    id: 'def-rec-1',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    product_name: 'Regular Panjabi',
    category_name: 'Panjabi',
    parent_category: 'MALE',
    size: 'M',
    color: 'Navy',
    quantity: 1,
    unit_price_bdt: 2000,
    wholesale_price_bdt: 1200,
    notes: 'বিল #REC-888001 · Stitch tear',
    created_at: defTime,
  };

  const drawerRefund: DrawerTransaction = {
    id: 'dt-def-1',
    type: 'EXPENSE',
    amount_bdt: 2000,
    category: 'Customer Refund',
    recorded_by: 'Store Owner (Product Return)',
    notes: 'Product Return Refund: Bill #REC-888001 · Regular Panjabi (ARSHOD-REG-NAVY-M) (1 pc) [Defected]',
    created_at: defTime,
  };

  const plan = planUndoStockLog({
    log: defLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [],
    drawerTransactions: [drawerRefund],
    defectedItems: [defRecord],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.kind, 'RETURN_DEFECTED');
  assert.equal(plan.variantDelta, undefined);
  assert.equal(plan.summary.stockDelta, 0);
  assert.deepEqual(plan.removedDefectedItemIds, ['def-rec-1']);
  assert.deepEqual(plan.removedDrawerTransactionIds, ['dt-def-1']);
  assert.deepEqual(plan.removedLogIds, ['log-def-1']);
});

test('undoes negative and positive manual stock adjustments with 1-to-1 StockPiece reconciliation', () => {
  // 1) Negative adjustment (-2) undone -> adds +2 and restores exact REMOVED piece UIDs to IN_STOCK
  const negAdjLog: InventoryLog = {
    id: 'log-adj-neg',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: -2,
    type: 'ADJUSTMENT',
    previous_stock: 5,
    new_stock: 3,
    piece_uids: ['U-ADJ001', 'U-ADJ002'],
    notes: 'স্টক আপডেট (5 → 3 পিস)',
    created_at: '2026-05-07T09:00:00.000Z',
  };

  const variantAt3: Variant = { ...baseVariant, stock_quantity: 3 };
  const piecesAt3: StockPiece[] = [
    makePiece('U-1', 'IN_STOCK'),
    makePiece('U-2', 'IN_STOCK'),
    makePiece('U-3', 'IN_STOCK'),
    makePiece('U-ADJ001', 'REMOVED', 'INITIAL', { sold_at: '2026-05-07T09:00:00.000Z' }),
    makePiece('U-ADJ002', 'REMOVED', 'INITIAL', { sold_at: '2026-05-07T09:00:00.000Z' }),
  ];

  const negPlan = planUndoStockLog({
    log: negAdjLog,
    isOwnerAdmin: true,
    variants: [variantAt3],
    products: [prodA],
    stockPieces: piecesAt3,
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });

  assert.equal(negPlan.valid, true);
  assert.equal(negPlan.kind, 'ADJUSTMENT_DECREASE');
  assert.equal(negPlan.variantDelta?.delta, 2);
  assert.equal(negPlan.variantDelta?.newStock, 5);
  assert.deepEqual(negPlan.summary.restoredPieceUids, ['U-ADJ001', 'U-ADJ002']);
  assert.equal(negPlan.nextPieces.filter(p => p.status === 'IN_STOCK').length, 5);

  // 2) Positive adjustment (+2) undone -> subtracts -2 and removes added UIDs
  const posAdjLog: InventoryLog = {
    id: 'log-adj-pos',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 2,
    type: 'ADJUSTMENT',
    previous_stock: 3,
    new_stock: 5,
    piece_uids: ['U-PLUS01', 'U-PLUS02'],
    notes: 'Manual count correction (+2)',
    created_at: '2026-05-08T09:00:00.000Z',
  };

  const posPlan = planUndoStockLog({
    log: posAdjLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [
      makePiece('U-1', 'IN_STOCK'),
      makePiece('U-2', 'IN_STOCK'),
      makePiece('U-3', 'IN_STOCK'),
      makePiece('U-PLUS01', 'IN_STOCK', 'ADJUSTMENT'),
      makePiece('U-PLUS02', 'IN_STOCK', 'ADJUSTMENT'),
    ],
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });

  assert.equal(posPlan.valid, true);
  assert.equal(posPlan.kind, 'ADJUSTMENT_INCREASE');
  assert.equal(posPlan.variantDelta?.delta, -2);
  assert.equal(posPlan.variantDelta?.newStock, 3);
  assert.deepEqual(posPlan.summary.removedPieceUids, ['U-PLUS01', 'U-PLUS02']);
});

test('blocks adjustment undo cleanly when variant was deleted from catalog', () => {
  const delWriteOffLog: InventoryLog = {
    id: 'log-del-99',
    variant_id: 'deleted-var',
    sku: 'ARSHOD-DEL-M',
    change_amount: -4,
    type: 'ADJUSTMENT',
    previous_stock: 4,
    new_stock: 0,
    notes: 'সাইজ/ভ্যারিয়েন্ট মুছে ফেলা হয়েছে',
    created_at: '2026-05-08T10:00:00.000Z',
  };

  const plan = planUndoStockLog({
    log: delWriteOffLog,
    isOwnerAdmin: true,
    variants: [baseVariant],
    products: [prodA],
    stockPieces: [],
    drawerTransactions: [],
    defectedItems: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
  });

  assert.equal(plan.valid, false);
  assert.equal(plan.reason, 'VARIANT_NOT_FOUND');
});
