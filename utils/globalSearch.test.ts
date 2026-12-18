import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSearchText, runGlobalSearch, GlobalSearchDataset } from './globalSearch';

const sampleDataset: GlobalSearchDataset = {
  categories: [
    { id: 'cat-1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: '' },
    { id: 'cat-2', name: 'Sharee', slug: 'sharee', parent_category: 'FEMALE', description: '' },
  ],
  products: [
    {
      id: 'prod-1',
      name: 'Regular Panjabi',
      design_code: 'REG',
      parent_category: 'MALE',
      category_id: 'cat-1',
      base_price: 3200,
      wholesale_price: 2100,
      description: 'Cotton festive wear',
      created_at: '2026-11-01T10:00:00Z',
    },
    {
      id: 'prod-2',
      name: 'Dhakai Muslin Sharee',
      design_code: 'MUS',
      parent_category: 'FEMALE',
      category_id: 'cat-2',
      base_price: 12500,
      wholesale_price: 8500,
      description: 'Bridal gold zari',
      created_at: '2026-11-02T10:00:00Z',
    },
  ],
  variants: [
    {
      id: 'var-1',
      product_id: 'prod-1',
      size: 'M',
      color: 'Navy',
      sku: 'ARSHOD-REG-NAVY-M',
      price: 3200,
      wholesale_price: 2100,
      stock_quantity: 14,
      min_stock_alert: 3,
      created_at: '2026-11-01T10:00:00Z',
    },
    {
      id: 'var-2',
      product_id: 'prod-2',
      size: 'Free Size',
      color: 'Gold',
      sku: 'ARSHOD-MUS-GLD-FREE',
      price: 12500,
      wholesale_price: 8500,
      stock_quantity: 2,
      min_stock_alert: 3,
      created_at: '2026-11-02T10:00:00Z',
    },
  ],
  enrichedLogs: [
    {
      log: {
        id: 'log-1',
        variant_id: 'var-1',
        sku: 'ARSHOD-REG-NAVY-M',
        product_name: 'Regular Panjabi',
        change_amount: -1,
        previous_stock: 15,
        new_stock: 14,
        type: 'SALE',
        notes: 'Bill #REC-876854 · Paid via Cash',
        created_at: '2026-11-22T12:00:00Z',
      },
      variant: undefined,
      product: undefined,
      category: undefined,
      parentCategoryLabelEn: 'Men',
      parentCategoryLabelBn: 'পুরুষ',
      subCategoryLabelEn: 'Panjabi',
      subCategoryLabelBn: 'পাঞ্জাবি',
      unit: 'PIECE',
      receiptNumber: 'REC-876854',
      paymentMethod: 'CASH',
      isReturn: false,
      isExchange: false,
      exchangeCreditBDT: 0,
      exchangeRefReceipt: null,
      exchangedToReceipt: null,
      exchangedToSku: null,
      exchangedToProductName: null,
      isPaidFromDrawer: false,
      isRefundedFromDrawer: false,
      customerInfo: { name: 'Tanvir Ahmed', phone: '01819-330412', ref: 'Tanvir Ahmed', isSpecialCustomer: true },
      financials: {
        unitRetailPrice: 3200,
        unitWholesalePrice: 2100,
        quantity: 1,
        grossRetailTotal: 3200,
        discountAmount: 0,
        netSaleTotal: 3200,
        totalWholesaleCost: 2100,
        estimatedProfit: 1100,
        paidAmount: 3200,
        dueAmount: 0,
      },
      linkedDue: undefined,
      linkedGeneralSale: undefined,
      linkedDrawerTransactions: [],
      searchableText: 'rec-876854 regular panjabi tanvir ahmed',
    },
  ],
  dues: [
    {
      id: 'due-1',
      receipt_number: 'REC-519042',
      customer_name: 'Tanvir Ahmed',
      customer_phone: '01819-330412',
      product_name: 'Jamdani Silk Panjabi',
      quantity: 1,
      total_bill_bdt: 4800,
      paid_amount_bdt: 2000,
      due_amount_bdt: 2800,
      initial_due_bdt: 2800,
      payment_method: 'CASH',
      status: 'PARTIAL',
      payments: [],
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-20T10:00:00Z',
    },
  ],
  specialCustomers: [
    {
      id: 'sc-1',
      name: 'Tanvir Ahmed',
      phone: '01819-330412',
      address: 'Kulaura',
      notes: 'Regular Eid patron',
      transactions: [],
      created_at: '2026-10-01T10:00:00Z',
      updated_at: '2026-11-20T10:00:00Z',
    },
  ],
  generalCustomerSales: [],
  drawerTransactions: [
    {
      id: 'dr-1',
      type: 'EXPENSE',
      category: 'Electricity Bill',
      amount_bdt: 1450,
      notes: 'November shop meter bill',
      recorded_by: 'Owner',
      created_at: '2026-11-21T10:00:00Z',
    },
  ],
  defectedItems: [
    {
      id: 'def-1',
      variant_id: 'var-1',
      sku: 'ARSHOD-REG-NAVY-M',
      product_name: 'Regular Panjabi',
      category_name: 'Panjabi',
      parent_category: 'MALE',
      size: 'M',
      color: 'Navy',
      quantity: 1,
      unit_price_bdt: 3200,
      notes: 'Button tear',
      created_at: '2026-11-21T11:00:00Z',
    },
  ],
};

test('normalizeSearchText converts Bangla digits and strips currency punctuation', () => {
  assert.equal(normalizeSearchText('৳ ৩,২০০'), '3200');
  assert.equal(normalizeSearchText('০১৮১৯'), '01819');
});

test('runGlobalSearch groups matches cleanly across products, customers, dues, transactions, drawer, and defected items', () => {
  // Search by customer name hits special customer, due ledger, and transaction
  const byCustomer = runGlobalSearch('Tanvir', sampleDataset);
  assert.equal(byCustomer.customers.length, 1);
  assert.equal(byCustomer.dues.length, 1);
  assert.equal(byCustomer.transactions.length, 1);
  assert.equal(byCustomer.products.length, 0);

  // Multi-token product search with Bangla price digits
  const byProduct = runGlobalSearch('navy ৩২০০', sampleDataset);
  assert.equal(byProduct.products.length, 1);
  assert.equal(byProduct.products[0].sku, 'ARSHOD-REG-NAVY-M');

  // Receipt number search
  const byReceipt = runGlobalSearch('#REC-876854', sampleDataset);
  assert.equal(byReceipt.transactions.length, 1);
  assert.equal(byReceipt.transactions[0].enriched.receiptNumber, 'REC-876854');

  // Cash drawer expense search
  const byDrawer = runGlobalSearch('electricity', sampleDataset);
  assert.equal(byDrawer.drawer.length, 1);
  assert.equal(byDrawer.drawer[0].transaction.amount_bdt, 1450);

  // Defected search
  const byDefected = runGlobalSearch('button tear', sampleDataset);
  assert.equal(byDefected.defected.length, 1);

  // Staff RBAC scope: includeCustomers: false excludes customers while preserving dues
  const staffScoped = runGlobalSearch('Tanvir', {
    ...sampleDataset,
    includeCustomers: false,
    includeDrawer: false,
    includeDefected: false,
  });
  assert.equal(staffScoped.customers.length, 0);
  assert.equal(staffScoped.dues.length, 1);

  // Empty query returns zero results
  const empty = runGlobalSearch('   ', sampleDataset);
  assert.equal(empty.totalCount, 0);
});

test('runGlobalSearch matches BOYS (ছেলে) and GIRLS (মেয়ে) parent categories cleanly', () => {
  const extendedDataset: GlobalSearchDataset = {
    ...sampleDataset,
    categories: [
      ...sampleDataset.categories,
      { id: 'cat-boys', name: 'Boys Panjabi & Shirts', slug: 'boys-panjabi-shirts', parent_category: 'BOYS', description: '' },
      { id: 'cat-girls', name: 'Girls Frock & Dress', slug: 'girls-frock-dress', parent_category: 'GIRLS', description: '' },
    ],
    products: [
      ...sampleDataset.products,
      {
        id: 'prod-boys',
        name: 'Eid Cotton Boys Panjabi',
        design_code: 'BPJ',
        parent_category: 'BOYS',
        category_id: 'cat-boys',
        base_price: 1650,
        wholesale_price: 1100,
        description: 'Boys festive panjabi',
        created_at: '2026-11-05T10:00:00Z',
      },
      {
        id: 'prod-girls',
        name: 'Floral Cotton Girls Frock',
        design_code: 'GFR',
        parent_category: 'GIRLS',
        category_id: 'cat-girls',
        base_price: 1850,
        wholesale_price: 1200,
        description: 'Girls party frock',
        created_at: '2026-11-05T10:00:00Z',
      },
    ],
    variants: [
      ...sampleDataset.variants,
      {
        id: 'var-boys',
        product_id: 'prod-boys',
        size: '8-10Y',
        color: 'Sky Blue',
        sku: 'ARSHOD-BPJ-SKY-810Y',
        price: 1650,
        wholesale_price: 1100,
        stock_quantity: 5,
        min_stock_alert: 2,
        created_at: '2026-11-05T10:00:00Z',
      },
      {
        id: 'var-girls',
        product_id: 'prod-girls',
        size: '8-10Y',
        color: 'Pink',
        sku: 'ARSHOD-GFR-PNK-810Y',
        price: 1850,
        wholesale_price: 1200,
        stock_quantity: 4,
        min_stock_alert: 2,
        created_at: '2026-11-05T10:00:00Z',
      },
    ],
  };

  const boysBn = runGlobalSearch('ছেলে', extendedDataset);
  assert.equal(boysBn.products.length, 1);
  assert.equal(boysBn.products[0].parentCategory, 'BOYS');

  const girlsBn = runGlobalSearch('মেয়ে', extendedDataset);
  assert.equal(girlsBn.products.length, 1);
  assert.equal(girlsBn.products[0].parentCategory, 'GIRLS');
});

