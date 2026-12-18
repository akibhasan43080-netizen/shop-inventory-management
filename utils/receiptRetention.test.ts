import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRetainedReceiptRecord,
  buildRetainedReceiptFirestoreDoc,
  serializeRetainedReceiptsMap,
  deserializeRetainedReceiptsMap,
  computeHistoricalDailyInvoiceSerial,
  buildRetainedReceiptForExchange,
  reconstructReceiptFromLogs,
  resolveRetainedReceiptForBill,
} from './receiptRetention';
import {
  subscribeToThermalReceipt,
  openRetainedThermalReceiptPreview,
  PopulatedThermalReceiptState,
} from './thermalPrint';
import { calculateExchangeFinancials } from './exchange';
import { InventoryLog, Variant, Product, DueRecord } from '../types/inventory';

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'prod-panjabi',
    name: 'Royal Cotton Panjabi',
    design_code: 'REG',
    parent_category: 'MALE',
    category_id: 'cat-panjabi',
    base_price: 3200,
    wholesale_price: 2100,
    description: 'Fine cotton',
    created_at: '2026-10-01T10:00:00.000Z',
  },
  {
    id: 'prod-shirt',
    name: 'European Linen Shirt',
    design_code: 'LIN',
    parent_category: 'MALE',
    category_id: 'cat-shirt',
    base_price: 2650,
    wholesale_price: 1750,
    description: 'Linen',
    created_at: '2026-10-01T10:00:00.000Z',
  },
];

const SAMPLE_VARIANTS: Variant[] = [
  {
    id: 'var-panjabi-m',
    product_id: 'prod-panjabi',
    sku: 'ARSHOD-REG-NAVY-M',
    size: 'M',
    color: 'Navy',
    price: 3200,
    wholesale_price: 2100,
    stock_quantity: 10,
    min_stock_alert: 3,
    created_at: '2026-10-01T10:00:00.000Z',
  },
  {
    id: 'var-panjabi-l',
    product_id: 'prod-panjabi',
    sku: 'ARSHOD-REG-NAVY-L',
    size: 'L',
    color: 'Navy',
    price: 3500,
    wholesale_price: 2300,
    stock_quantity: 6,
    min_stock_alert: 2,
    created_at: '2026-10-01T10:00:00.000Z',
  },
  {
    id: 'var-shirt-m',
    product_id: 'prod-shirt',
    sku: 'ARSHOD-LIN-WHT-M',
    size: 'M',
    color: 'White',
    price: 2650,
    wholesale_price: 1750,
    stock_quantity: 8,
    min_stock_alert: 2,
    created_at: '2026-10-01T10:00:00.000Z',
  },
];

test('normalizeRetainedReceiptRecord & buildRetainedReceiptFirestoreDoc produce clean schema-safe documents with cash/change fidelity', () => {
  const originalState: PopulatedThermalReceiptState = {
    uniqueBillRecordNo: '#rec-512098',
    productNameOrSP: 'Owner (2 items)',
    sku: 'ARSHOD-REG-NAVY-M (+1)',
    quantity: 2,
    unitPrice: 3200,
    items: [
      {
        productName: 'Royal Cotton Panjabi',
        sku: 'ARSHOD-REG-NAVY-M',
        spec: 'M/Navy',
        pieceUids: ['U-A1B2C3'],
        quantity: 1,
        unitPrice: 3200,
        totalLinePrice: 3200,
      },
      {
        productName: 'European Linen Shirt',
        sku: 'ARSHOD-LIN-WHT-M',
        spec: 'M/White',
        quantity: 1,
        unitPrice: 2650,
        totalLinePrice: 2650,
      },
    ],
    subTotal: 5850,
    discount: 350,
    amountDue: 1000,
    receiveAmount: 5000,
    cashAmount: 5000,
    cardAmount: 0,
    change: 500,
    modeOfPayment: 'Cash',
    grandTotal: 5500,
    dailyInvoiceSerial: 4,
    formattedDate: '12-Nov-2026  04:15 PM',
    totalLinePrice: 5850,
    timestampMs: 1794497700000,
    language: 'en',
    isRetainedLookup: true, // Transient flag must NEVER leak into Firestore payload
  };

  const docData = buildRetainedReceiptFirestoreDoc(originalState, {
    recorded_by: 'Store Owner',
    recorded_role: 'OWNER',
  });

  assert.ok(docData);
  assert.equal(docData.uniqueBillRecordNo, 'REC-512098');
  assert.equal(docData.dailyInvoiceSerial, 4);
  assert.equal(docData.timestampMs, 1794497700000);
  assert.equal(docData.subTotal, 5850);
  assert.equal(docData.discount, 350);
  assert.equal(docData.amountDue, 1000);
  assert.equal(docData.receiveAmount, 5000);
  assert.equal(docData.cashAmount, 5000);
  assert.equal(docData.change, 500);
  assert.equal(docData.grandTotal, 5500);
  assert.equal(docData.items.length, 2);
  assert.equal('isRetainedLookup' in docData, false);
  // Check zero undefined values anywhere in Firestore payload
  assert.equal(JSON.stringify(docData).includes('undefined'), false);

  const normalized = normalizeRetainedReceiptRecord(docData);
  assert.ok(normalized);
  assert.equal(normalized.dailyInvoiceSerial, 4);
  assert.equal(normalized.change, 500);
});

test('openRetainedThermalReceiptPreview preserves original serial and timestamp and flags isRetainedLookup', () => {
  const archived: PopulatedThermalReceiptState = {
    uniqueBillRecordNo: 'REC-771122',
    productNameOrSP: 'Royal Cotton Panjabi (Staff)',
    sku: 'ARSHOD-REG-NAVY-M (M/Navy)',
    quantity: 1,
    unitPrice: 3200,
    items: [
      {
        productName: 'Royal Cotton Panjabi',
        sku: 'ARSHOD-REG-NAVY-M',
        spec: 'M/Navy',
        quantity: 1,
        unitPrice: 3200,
        totalLinePrice: 3200,
      },
    ],
    subTotal: 3200,
    discount: 200,
    amountDue: 0,
    receiveAmount: 3500,
    cashAmount: 3500,
    cardAmount: 0,
    change: 500,
    modeOfPayment: 'Cash',
    grandTotal: 3000,
    dailyInvoiceSerial: 12,
    formattedDate: '05-Nov-2026  02:30 PM',
    totalLinePrice: 3200,
    timestampMs: 1793889000000,
    language: 'en',
  };

  let received: PopulatedThermalReceiptState | null = null;
  const unsub = subscribeToThermalReceipt(state => {
    received = state;
  });

  try {
    openRetainedThermalReceiptPreview(archived, 'en');
    assert.ok(received);
    assert.equal((received as PopulatedThermalReceiptState).uniqueBillRecordNo, 'REC-771122');
    assert.equal((received as PopulatedThermalReceiptState).dailyInvoiceSerial, 12);
    assert.equal((received as PopulatedThermalReceiptState).timestampMs, 1793889000000);
    assert.equal((received as PopulatedThermalReceiptState).change, 500);
    assert.equal((received as PopulatedThermalReceiptState).receiveAmount, 3500);
    assert.equal((received as PopulatedThermalReceiptState).isRetainedLookup, true);
  } finally {
    unsub();
  }
});

test('reconstructReceiptFromLogs rebuilds multi-item shared #REC bill accurately even after later due collection', () => {
  const logs: InventoryLog[] = [
    {
      id: 'log-early',
      variant_id: 'var-shirt-m',
      product_id: 'prod-shirt',
      product_name: 'European Linen Shirt',
      sku: 'ARSHOD-LIN-WHT-M',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 9,
      new_stock: 8,
      retail_price: 2650,
      receipt_number: 'REC-100001',
      payment_method: 'CASH',
      paid_amount_bdt: 2650,
      due_amount_bdt: 0,
      created_at: '2026-11-10T04:10:00.000Z',
    },
    {
      id: 'log-multi-1',
      variant_id: 'var-panjabi-m',
      product_id: 'prod-panjabi',
      product_name: 'Royal Cotton Panjabi',
      sku: 'ARSHOD-REG-NAVY-M',
      size: 'M',
      color: 'Navy',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 11,
      new_stock: 10,
      retail_price: 3200,
      discount_amount: 164,
      receipt_number: 'REC-654321',
      payment_method: 'BKASH',
      paid_amount_bdt: 2490,
      due_amount_bdt: 546,
      recorded_by: 'Ayesha',
      recorded_role: 'STAFF',
      created_at: '2026-11-10T08:00:00.000Z',
    },
    {
      id: 'log-multi-2',
      variant_id: 'var-shirt-m',
      product_id: 'prod-shirt',
      product_name: 'European Linen Shirt',
      sku: 'ARSHOD-LIN-WHT-M',
      size: 'M',
      color: 'White',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 8,
      new_stock: 7,
      retail_price: 2650,
      discount_amount: 136,
      receipt_number: 'REC-654321',
      payment_method: 'BKASH',
      paid_amount_bdt: 2060,
      due_amount_bdt: 454,
      recorded_by: 'Ayesha',
      recorded_role: 'STAFF',
      created_at: '2026-11-10T08:00:01.000Z',
    },
  ];

  // DueRecord later got fully PAID off by customer — reconstructed original receipt MUST still show checkout due (1,000) & paid (4,550)!
  const settledDue: DueRecord = {
    id: 'due-1',
    receipt_number: 'REC-654321',
    customer_name: 'Karim Mia',
    customer_phone: '01711111111',
    product_name: 'Royal Cotton Panjabi + 1 more',
    quantity: 2,
    total_bill_bdt: 5550,
    discount_amount_bdt: 300,
    paid_amount_bdt: 5550,
    due_amount_bdt: 0,
    initial_due_bdt: 1000,
    payment_method: 'BKASH',
    status: 'PAID',
    payments: [
      {
        id: 'pay-1',
        amount: 1000,
        payment_method: 'CASH',
        paid_at: '2026-11-15T10:00:00.000Z',
      },
    ],
    created_at: '2026-11-10T08:00:00.000Z',
    updated_at: '2026-11-15T10:00:00.000Z',
  };

  const receipt = reconstructReceiptFromLogs({
    receiptNumber: 'REC-654321',
    logs,
    variants: SAMPLE_VARIANTS,
    products: SAMPLE_PRODUCTS,
    dues: [settledDue],
    generalCustomerSales: [],
    specialCustomers: [],
    language: 'en',
  });

  assert.ok(receipt);
  assert.equal(receipt.uniqueBillRecordNo, 'REC-654321');
  assert.equal(receipt.dailyInvoiceSerial, 2); // Second distinct bill on 2026-11-10
  assert.equal(receipt.items?.length, 2);
  assert.equal(receipt.quantity, 2);
  assert.equal(receipt.subTotal, 5850);
  assert.equal(receipt.discount, 300);
  assert.equal(receipt.grandTotal, 5550);
  assert.equal(receipt.amountDue, 1000);
  assert.equal(receipt.receiveAmount, 4550);
  assert.equal(receipt.cardAmount, 4550);
  assert.equal(receipt.cashAmount, 0);
  assert.equal(receipt.modeOfPayment, 'bKash / Nagad (MFS)');
  assert.equal(receipt.timestampMs, new Date('2026-11-10T08:00:00.000Z').getTime());
});

test('resolveRetainedReceiptForBill prefers exact saved checkout snapshot over reconstructed log fallback', () => {
  const savedReceipt: PopulatedThermalReceiptState = {
    uniqueBillRecordNo: 'REC-990011',
    productNameOrSP: 'Royal Cotton Panjabi (Owner)',
    sku: 'ARSHOD-REG-NAVY-M (M/Navy)',
    quantity: 1,
    unitPrice: 3200,
    items: [
      {
        productName: 'Royal Cotton Panjabi',
        sku: 'ARSHOD-REG-NAVY-M',
        spec: 'M/Navy',
        quantity: 1,
        unitPrice: 3200,
        totalLinePrice: 3200,
      },
    ],
    subTotal: 3200,
    discount: 200,
    amountDue: 0,
    receiveAmount: 4000,
    cashAmount: 4000,
    cardAmount: 0,
    change: 1000,
    modeOfPayment: 'Cash',
    grandTotal: 3000,
    dailyInvoiceSerial: 9,
    formattedDate: '12-Nov-2026  06:45 PM',
    totalLinePrice: 3200,
    timestampMs: 1794506700000,
    language: 'en',
  };

  const resolved = resolveRetainedReceiptForBill({
    receiptNumber: '#rec-990011',
    retainedReceipts: { 'REC-990011': savedReceipt },
    logs: [],
    variants: SAMPLE_VARIANTS,
    products: SAMPLE_PRODUCTS,
    dues: [],
    generalCustomerSales: [],
    specialCustomers: [],
    language: 'en',
  });

  assert.ok(resolved);
  assert.equal(resolved.dailyInvoiceSerial, 9);
  assert.equal(resolved.receiveAmount, 4000);
  assert.equal(resolved.change, 1000);
});

test('buildRetainedReceiptForExchange records accurate credit deduction, difference payable, due, and paid amount', () => {
  const financials = calculateExchangeFinancials({
    returnedUnitCreditBDT: 3200,
    returnQuantity: 1,
    replacementUnitPriceBDT: 3500,
    replacementQuantity: 1,
    discountInputBDT: 50,
    dueInputBDT: 100,
    refundSurplusFromDrawer: false,
    isOwnerAdmin: true,
  });

  const exReceipt = buildRetainedReceiptForExchange({
    exchangeReceiptNo: 'REC-445566',
    originalReceiptNo: 'REC-112233',
    returnedVariant: SAMPLE_VARIANTS[0],
    replacementVariant: SAMPLE_VARIANTS[1],
    replacementProduct: SAMPLE_PRODUCTS[0],
    replacementQuantity: 1,
    financials,
    paymentMethod: 'CASH',
    operatorLabel: 'Owner',
    dailyInvoiceSerial: 3,
    timestampIso: '2026-11-11T09:15:00.000Z',
    language: 'en',
  });

  assert.equal(exReceipt.uniqueBillRecordNo, 'REC-445566');
  assert.equal(exReceipt.subTotal, 3500);
  assert.equal(exReceipt.discount, 3250); // 50 disc + 3200 returned credit
  assert.equal(exReceipt.grandTotal, 250); // Payable upgrade difference
  assert.equal(exReceipt.amountDue, 100);
  assert.equal(exReceipt.receiveAmount, 150);
  assert.equal(exReceipt.cashAmount, 150);
  assert.equal(exReceipt.dailyInvoiceSerial, 3);
  assert.match(exReceipt.productNameOrSP, /#REC-112233/);
});

test('serializeRetainedReceiptsMap caps and sorts newest first & roundtrips cleanly', () => {
  const map: Record<string, PopulatedThermalReceiptState> = {};
  for (let i = 1; i <= 5; i++) {
    map[`REC-10000${i}`] = {
      uniqueBillRecordNo: `REC-10000${i}`,
      productNameOrSP: 'Owner',
      sku: 'SKU-1',
      quantity: 1,
      unitPrice: 1000,
      subTotal: 1000,
      discount: 0,
      amountDue: 0,
      receiveAmount: 1000,
      cashAmount: 1000,
      cardAmount: 0,
      change: 0,
      modeOfPayment: 'Cash',
      grandTotal: 1000,
      dailyInvoiceSerial: i,
      formattedDate: '01-Nov-2026  10:00 AM',
      totalLinePrice: 1000,
      timestampMs: 1793500000000 + i * 1000,
    };
  }

  const serialized = serializeRetainedReceiptsMap(map, 3);
  assert.equal(serialized.length, 3);
  assert.equal(serialized[0].uniqueBillRecordNo, 'REC-100005');

  const deserialized = deserializeRetainedReceiptsMap(serialized);
  assert.equal(Object.keys(deserialized).length, 3);
  assert.ok(deserialized['REC-100005']);
  assert.equal(computeHistoricalDailyInvoiceSerial('REC-MISSING', '2026-11-11T09:00:00.000Z', []), 1);
});
