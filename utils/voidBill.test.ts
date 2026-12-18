import test from 'node:test';
import assert from 'node:assert/strict';
import { planVoidSaleBill } from './voidBill';
import { calculateAnalytics } from './analytics';
import {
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

const prodB: Product = {
  id: 'prod-2',
  name: 'Silk Kurti',
  design_code: 'SLK',
  parent_category: 'FEMALE',
  category_id: 'sub-female-kurti',
  base_price: 3000,
  wholesale_price: 1800,
  description: '',
  created_at: '2026-01-01T00:00:00.000Z',
};

const variantA: Variant = {
  id: 'var-a',
  product_id: 'prod-1',
  sku: 'ARSHOD-REG-NAVY-M',
  size: 'M',
  color: 'Navy',
  price: 2000,
  wholesale_price: 1200,
  stock_quantity: 3, // was 5 before selling 2
  min_stock_alert: 2,
  created_at: '2026-01-01T00:00:00.000Z',
};

const variantB: Variant = {
  id: 'var-b',
  product_id: 'prod-2',
  sku: 'ARSHOD-SLK-GOLD-L',
  size: 'L',
  color: 'Gold',
  price: 3000,
  wholesale_price: 1800,
  stock_quantity: 4, // was 5 before selling 1
  min_stock_alert: 2,
  created_at: '2026-01-01T00:00:00.000Z',
};

const makePieces = (): StockPiece[] => [
  {
    uid: 'U-AAA111',
    variant_id: 'var-a',
    product_id: 'prod-1',
    sku: 'ARSHOD-REG-NAVY-M',
    status: 'SOLD',
    source: 'INITIAL',
    batch_id: 'b-1',
    created_at: '2026-01-01T00:00:00.000Z',
    sold_at: '2026-05-01T10:00:00.000Z',
    receipt_number: 'REC-100001',
  },
  {
    uid: 'U-AAA222',
    variant_id: 'var-a',
    product_id: 'prod-1',
    sku: 'ARSHOD-REG-NAVY-M',
    status: 'SOLD',
    source: 'INITIAL',
    batch_id: 'b-1',
    created_at: '2026-01-01T00:00:00.000Z',
    sold_at: '2026-05-01T10:00:00.000Z',
    receipt_number: 'REC-100001',
  },
  {
    uid: 'U-AAA333',
    variant_id: 'var-a',
    product_id: 'prod-1',
    sku: 'ARSHOD-REG-NAVY-M',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-1',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'U-AAA444',
    variant_id: 'var-a',
    product_id: 'prod-1',
    sku: 'ARSHOD-REG-NAVY-M',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-1',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'U-AAA555',
    variant_id: 'var-a',
    product_id: 'prod-1',
    sku: 'ARSHOD-REG-NAVY-M',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-1',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'U-BBB111',
    variant_id: 'var-b',
    product_id: 'prod-2',
    sku: 'ARSHOD-SLK-GOLD-L',
    status: 'SOLD',
    source: 'INITIAL',
    batch_id: 'b-2',
    created_at: '2026-01-01T00:00:00.000Z',
    sold_at: '2026-05-01T10:00:00.000Z',
    receipt_number: 'REC-100001',
  },
  {
    uid: 'U-BBB222',
    variant_id: 'var-b',
    product_id: 'prod-2',
    sku: 'ARSHOD-SLK-GOLD-L',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-2',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'U-BBB333',
    variant_id: 'var-b',
    product_id: 'prod-2',
    sku: 'ARSHOD-SLK-GOLD-L',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-2',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'U-BBB444',
    variant_id: 'var-b',
    product_id: 'prod-2',
    sku: 'ARSHOD-SLK-GOLD-L',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-2',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    uid: 'U-BBB555',
    variant_id: 'var-b',
    product_id: 'prod-2',
    sku: 'ARSHOD-SLK-GOLD-L',
    status: 'IN_STOCK',
    source: 'INITIAL',
    batch_id: 'b-2',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

test('blocks Staff from voiding any bill', () => {
  const res = planVoidSaleBill({
    receiptNumber: 'REC-100001',
    isOwnerAdmin: false,
    logs: [],
    variants: [variantA],
    products: [prodA],
    stockPieces: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    drawerTransactions: [],
  });
  assert.equal(res.valid, false);
  assert.equal(res.reason, 'OWNER_ONLY');
});

test('voids multi-item bill with Due, restores exact piece UIDs to IN_STOCK, clears due/ledgers/drawer/receipt', () => {
  const nowIso = new Date().toISOString();
  const logs: InventoryLog[] = [
    {
      id: 'log-sale-1',
      variant_id: 'var-a',
      product_id: 'prod-1',
      product_name: 'Regular Panjabi',
      sku: 'ARSHOD-REG-NAVY-M',
      size: 'M',
      color: 'Navy',
      change_amount: -2,
      type: 'SALE',
      previous_stock: 5,
      new_stock: 3,
      retail_price: 2000,
      discount_amount: 500,
      paid_amount_bdt: 2000,
      due_amount_bdt: 1500,
      receipt_number: 'REC-100001',
      piece_uids: ['U-AAA111', 'U-AAA222'],
      created_at: nowIso,
    },
    {
      id: 'log-sale-2',
      variant_id: 'var-b',
      product_id: 'prod-2',
      product_name: 'Silk Kurti',
      sku: 'ARSHOD-SLK-GOLD-L',
      size: 'L',
      color: 'Gold',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 5,
      new_stock: 4,
      retail_price: 3000,
      paid_amount_bdt: 2500,
      due_amount_bdt: 500,
      receipt_number: 'REC-100001',
      piece_uids: ['U-BBB111'],
      created_at: nowIso,
    },
  ];

  const dues: DueRecord[] = [
    {
      id: 'due-1',
      receipt_number: 'REC-100001',
      customer_name: 'Karim',
      customer_phone: '01711112222',
      product_name: 'Regular Panjabi (+1 more)',
      quantity: 3,
      total_bill_bdt: 6500,
      paid_amount_bdt: 5000,
      due_amount_bdt: 1500,
      initial_due_bdt: 2000,
      payment_method: 'CASH',
      status: 'PARTIAL',
      payments: [],
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  const specialCustomers: SpecialCustomer[] = [
    {
      id: 'sc-1',
      name: 'Karim VIP',
      phone: '01711112222',
      transactions: [
        {
          id: 'tx-void',
          receipt_number: 'REC-100001',
          product_name: 'Regular Panjabi',
          quantity: 3,
          total_bill_bdt: 6500,
          paid_amount_bdt: 5000,
          due_amount_bdt: 1500,
          payment_method: 'CASH',
          created_at: nowIso,
        },
        {
          id: 'tx-keep',
          receipt_number: 'REC-999999',
          product_name: 'Other Sale',
          quantity: 1,
          total_bill_bdt: 1000,
          paid_amount_bdt: 1000,
          due_amount_bdt: 0,
          payment_method: 'CASH',
          created_at: nowIso,
        },
      ],
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  const generalCustomerSales: GeneralCustomerSaleRecord[] = [
    {
      id: 'gen-1',
      receipt_number: 'REC-100001',
      customer_ref: '01711112222 · Karim',
      sku: 'ARSHOD-REG-NAVY-M',
      product_name: 'Regular Panjabi',
      quantity: 3,
      unit_price_bdt: 2000,
      discount_amount_bdt: 500,
      total_bill_bdt: 6500,
      paid_amount_bdt: 5000,
      due_amount_bdt: 1500,
      payment_method: 'CASH',
      created_at: nowIso,
    },
  ];

  const drawerTransactions: DrawerTransaction[] = [
    {
      id: 'drw-due-1',
      type: 'INCOME',
      amount_bdt: 500,
      notes: 'Due Collection: #REC-100001 (Karim)',
      category: 'Due Collection',
      created_at: nowIso,
    },
    {
      id: 'drw-other-1',
      type: 'EXPENSE',
      amount_bdt: 200,
      notes: 'Tea & Snacks',
      category: 'Shop Expense',
      created_at: nowIso,
    },
  ];

  const res = planVoidSaleBill({
    receiptNumber: '#rec-100001',
    isOwnerAdmin: true,
    logs,
    variants: [variantA, variantB],
    products: [prodA, prodB],
    stockPieces: makePieces(),
    dues,
    specialCustomers,
    generalCustomerSales,
    drawerTransactions,
    retainedReceipts: {
      'REC-100001': {
        uniqueBillRecordNo: 'REC-100001',
        dailyInvoiceSerial: 1,
        formattedDate: '01/05/2026',
        timestampMs: 1,
        productNameOrSP: 'Regular Panjabi (+1 more)',
        sku: 'ARSHOD-REG-NAVY-M',
        quantity: 3,
        unitPrice: 2000,
        totalLinePrice: 7000,
        items: [],
        subTotal: 7000,
        discount: 500,
        amountDue: 1500,
        receiveAmount: 5000,
        cashAmount: 5000,
        cardAmount: 0,
        change: 0,
        modeOfPayment: 'Cash',
        grandTotal: 6500,
        language: 'en',
      },
    },
    nowIso,
  });

  assert.equal(res.valid, true);
  assert.equal(res.receiptNumber, 'REC-100001');
  assert.equal(res.summary.lineCount, 2);
  assert.equal(res.summary.restoredUnits, 3);
  assert.equal(res.summary.clearedDueCount, 1);
  assert.equal(res.summary.clearedDueAmountBDT, 1500);
  assert.equal(res.summary.removedCustomerRecordsCount, 2);
  assert.equal(res.summary.removedDrawerCount, 1);
  assert.equal(res.summary.hasRetainedReceipt, true);
  assert.equal(res.removedReceiptCode, 'REC-100001');

  const nextA = res.updatedVariants.find(v => v.id === 'var-a')!;
  const nextB = res.updatedVariants.find(v => v.id === 'var-b')!;
  assert.equal(nextA.stock_quantity, 5);
  assert.equal(nextB.stock_quantity, 5);

  // Exact Piece UIDs restored to IN_STOCK with sold_at & receipt_number cleared
  assert.deepEqual(res.restoredPieces.map(p => p.uid).sort(), ['U-AAA111', 'U-AAA222', 'U-BBB111']);
  res.restoredPieces.forEach(p => {
    assert.equal(p.status, 'IN_STOCK');
    assert.equal(p.sold_at, undefined);
    assert.equal(p.receipt_number, undefined);
  });

  assert.equal(res.mintedPieces.length, 0);
  assert.equal(res.nextPieces.filter(p => p.variant_id === 'var-a' && p.status === 'IN_STOCK').length, 5);
  assert.equal(res.nextPieces.filter(p => p.variant_id === 'var-b' && p.status === 'IN_STOCK').length, 5);

  assert.equal(res.changedSpecialCustomers.length, 1);
  assert.deepEqual(res.changedSpecialCustomers[0].transactions.map(t => t.receipt_number), ['REC-999999']);

  assert.deepEqual(res.removedDrawerTransactionIds, ['drw-due-1']);
  assert.deepEqual(res.removedDueIds, ['due-1']);
  assert.deepEqual(res.removedGeneralSaleIds, ['gen-1']);
  assert.deepEqual(res.removedLogIds.sort(), ['log-sale-1', 'log-sale-2']);

  // Verify calculateAnalytics reverts cleanly to 0 sales / 0 dues when void plan is applied
  const afterAnalytics = calculateAnalytics(
    logs.filter(l => !res.removedLogIds.includes(l.id)),
    res.updatedVariants,
    [prodA, prodB],
    [],
    'today',
    dues.filter(d => !res.removedDueIds.includes(d.id)),
    new Date(),
    undefined,
    drawerTransactions.filter(dt => !res.removedDrawerTransactionIds.includes(dt.id))
  );
  assert.equal(afterAnalytics.totalRevenueBDT, 0);
  assert.equal(afterAnalytics.totalUnitsSold, 0);
  assert.equal(afterAnalytics.posImmediatePaidBDT, 0);
  assert.equal(afterAnalytics.saleTimeDueIssuedBDT, 0);
  assert.equal(afterAnalytics.dueAnalytics?.totalOutstandingDueBDT, 0);
});

test('mints missing StockPiece UIDs when a legacy sale had no recorded piece_uids', () => {
  const res = planVoidSaleBill({
    receiptNumber: 'REC-LEGACY1',
    isOwnerAdmin: true,
    logs: [
      {
        id: 'legacy-1',
        variant_id: 'var-a',
        sku: 'ARSHOD-REG-NAVY-M',
        change_amount: -2,
        type: 'SALE',
        previous_stock: 2,
        new_stock: 0,
        receipt_number: 'REC-LEGACY1',
        created_at: '2026-05-01T10:00:00.000Z',
      },
    ],
    variants: [{ ...variantA, stock_quantity: 0 }],
    products: [prodA],
    stockPieces: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    drawerTransactions: [],
  });
  assert.equal(res.valid, true);
  assert.equal(res.updatedVariants[0].stock_quantity, 2);
  assert.equal(res.restoredPieces.length, 0);
  assert.equal(res.mintedPieces.length, 2);
  assert.equal(res.addedPieceUids.length, 2);
  assert.equal(res.nextPieces.filter(p => p.status === 'IN_STOCK').length, 2);
});

test('blocks voiding original bill if it has a subsequent customer return or exchange', () => {
  const logsWithReturn: InventoryLog[] = [
    {
      id: 's1',
      variant_id: 'var-a',
      sku: 'ARSHOD-REG-NAVY-M',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 4,
      new_stock: 3,
      receipt_number: 'REC-200001',
      created_at: '2026-05-01T10:00:00.000Z',
    },
    {
      id: 'r1',
      variant_id: 'var-a',
      sku: 'ARSHOD-REG-NAVY-M',
      change_amount: 1,
      type: 'RESTOCK',
      is_return: true,
      return_quantity: 1,
      previous_stock: 3,
      new_stock: 4,
      receipt_number: 'REC-200001',
      created_at: '2026-05-02T10:00:00.000Z',
    },
  ];
  const resReturn = planVoidSaleBill({
    receiptNumber: 'REC-200001',
    isOwnerAdmin: true,
    logs: logsWithReturn,
    variants: [variantA],
    products: [prodA],
    stockPieces: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    drawerTransactions: [],
  });
  assert.equal(resReturn.valid, false);
  assert.equal(resReturn.reason, 'HAS_SUBSEQUENT_RETURN');

  const logsWithExchange: InventoryLog[] = [
    {
      id: 's1',
      variant_id: 'var-a',
      sku: 'ARSHOD-REG-NAVY-M',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 4,
      new_stock: 3,
      receipt_number: 'REC-200002',
      exchanged_to_receipt: 'REC-300002',
      created_at: '2026-05-01T10:00:00.000Z',
    },
  ];
  const resExchange = planVoidSaleBill({
    receiptNumber: 'REC-200002',
    isOwnerAdmin: true,
    logs: logsWithExchange,
    variants: [variantA],
    products: [prodA],
    stockPieces: [],
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    drawerTransactions: [],
  });
  assert.equal(resExchange.valid, false);
  assert.equal(resExchange.reason, 'HAS_SUBSEQUENT_EXCHANGE');
});

test('voids an Exchange replacement bill cleanly: restores replacement stock & UIDs, reverses restock-in, unlinks original bill', () => {
  const origSale: InventoryLog = {
    id: 'orig-s1',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: -1,
    type: 'SALE',
    previous_stock: 4,
    new_stock: 3,
    receipt_number: 'REC-400001',
    exchanged_to_receipt: 'REC-400002',
    exchanged_to_sku: 'ARSHOD-SLK-GOLD-L',
    exchanged_to_product_name: 'Silk Kurti (L · Gold)',
    exchanged_at: '2026-05-02T10:00:00.000Z',
    notes: 'বিক্রয় #REC-400001 · [এক্সচেঞ্জকৃত → #REC-400002 · Silk Kurti]',
    created_at: '2026-05-01T10:00:00.000Z',
  };
  const exRestock: InventoryLog = {
    id: 'ex-in',
    variant_id: 'var-a',
    sku: 'ARSHOD-REG-NAVY-M',
    change_amount: 1,
    type: 'RESTOCK',
    is_return: true,
    is_exchange: true,
    return_quantity: 1,
    previous_stock: 3,
    new_stock: 4,
    receipt_number: 'REC-400001',
    exchange_ref_receipt: 'REC-400002',
    piece_uids: ['U-EXRET1'],
    created_at: '2026-05-02T09:59:59.000Z',
  };
  const exSale: InventoryLog = {
    id: 'ex-out',
    variant_id: 'var-b',
    sku: 'ARSHOD-SLK-GOLD-L',
    change_amount: -1,
    type: 'SALE',
    is_exchange: true,
    exchange_credit_bdt: 2000,
    previous_stock: 5,
    new_stock: 4,
    retail_price: 3000,
    paid_amount_bdt: 1000,
    due_amount_bdt: 0,
    receipt_number: 'REC-400002',
    exchange_ref_receipt: 'REC-400001',
    piece_uids: ['U-EXNEW1'],
    created_at: '2026-05-02T10:00:00.000Z',
  };

  const pieces: StockPiece[] = [
    {
      uid: 'U-EXRET1',
      variant_id: 'var-a',
      product_id: 'prod-1',
      sku: 'ARSHOD-REG-NAVY-M',
      status: 'IN_STOCK',
      source: 'RETURN',
      batch_id: 'b-ret',
      created_at: '2026-05-02T09:59:59.000Z',
    },
    {
      uid: 'U-EXNEW1',
      variant_id: 'var-b',
      product_id: 'prod-2',
      sku: 'ARSHOD-SLK-GOLD-L',
      status: 'SOLD',
      source: 'INITIAL',
      batch_id: 'b-2',
      created_at: '2026-01-01T00:00:00.000Z',
      sold_at: '2026-05-02T10:00:00.000Z',
      receipt_number: 'REC-400002',
    },
  ];

  const res = planVoidSaleBill({
    receiptNumber: 'REC-400002',
    isOwnerAdmin: true,
    logs: [exSale, exRestock, origSale],
    variants: [
      { ...variantA, stock_quantity: 4 },
      { ...variantB, stock_quantity: 4 },
    ],
    products: [prodA, prodB],
    stockPieces: pieces,
    dues: [],
    specialCustomers: [],
    generalCustomerSales: [],
    drawerTransactions: [],
    nowIso: '2026-05-03T12:00:00.000Z',
  });

  assert.equal(res.valid, true);
  assert.equal(res.isExchangeBill, true);
  assert.equal(res.updatedVariants.find(v => v.id === 'var-a')!.stock_quantity, 3);
  assert.equal(res.updatedVariants.find(v => v.id === 'var-b')!.stock_quantity, 5);
  assert.deepEqual(res.restoredPieces.map(p => p.uid), ['U-EXNEW1']);
  assert.deepEqual(res.removedPieces.map(p => p.uid), ['U-EXRET1']);
  assert.equal(res.removedPieces[0].status, 'REMOVED');
  assert.deepEqual(res.removedLogIds.sort(), ['ex-in', 'ex-out']);
  assert.equal(res.updatedOriginalSaleLogs.length, 1);
  assert.equal(res.updatedOriginalSaleLogs[0].exchanged_to_receipt, undefined);
  assert.equal(res.updatedOriginalSaleLogs[0].notes, 'বিক্রয় #REC-400001');
});
