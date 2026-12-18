import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStaffDrawerReportHtml,
  buildStaffDrawerReportOptions,
  computeStaffAccountFinancialSummary,
  getStaffSalesLogs,
} from './staffDrawerReport';
import { DrawerTransaction, DueRecord, InventoryLog, Product, Variant } from '../types/inventory';

const NOW_ISO = '2026-12-01T10:00:00.000Z';

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'prod-1',
    name: 'Regular Panjabi',
    design_code: 'REG',
    parent_category: 'MALE',
    category_id: 'cat-panjabi',
    base_price: 3000,
    wholesale_price: 1800,
    description: 'Cotton Panjabi',
    created_at: NOW_ISO,
  },
];

const SAMPLE_VARIANTS: Variant[] = [
  {
    id: 'var-panjabi',
    product_id: 'prod-1',
    sku: 'ARSHOD-REG-NVY-L',
    size: 'L',
    color: 'Navy',
    price: 3000,
    wholesale_price: 1800,
    stock_quantity: 10,
    min_stock_alert: 3,
    created_at: NOW_ISO,
  },
];

test('computeStaffAccountFinancialSummary strictly isolates staff-account sales, expenses, and remaining income from owner records', () => {
  const logs: InventoryLog[] = [
    // Staff cash sale: 2 x 3000 - 200 discount = 5,800 (paid 5,800, due 0)
    {
      id: 'log-staff-1',
      variant_id: 'var-panjabi',
      sku: 'ARSHOD-REG-NVY-L',
      change_amount: -2,
      type: 'SALE',
      previous_stock: 12,
      new_stock: 10,
      retail_price: 3000,
      discount_amount: 200,
      paid_amount_bdt: 5800,
      due_amount_bdt: 0,
      receipt_number: 'REC-200001',
      recorded_role: 'STAFF',
      recorded_by: 'Counter Staff',
      created_at: NOW_ISO,
    },
    // Staff partial-due sale via legacy note attribution: 1 x 3000 = 3,000 (paid 2,000, due 1,000)
    {
      id: 'log-staff-2',
      variant_id: 'var-panjabi',
      sku: 'ARSHOD-REG-NVY-L',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 10,
      new_stock: 9,
      retail_price: 3000,
      paid_amount_bdt: 2000,
      due_amount_bdt: 1000,
      receipt_number: 'REC-200002',
      notes: 'স্ক্যানার বিক্রয় #REC-200002 · নগদ · এন্ট্রি: স্টাফ',
      created_at: NOW_ISO,
    },
    // Owner sale (MUST BE EXCLUDED): 3 x 3000 = 9,000
    {
      id: 'log-owner-1',
      variant_id: 'var-panjabi',
      sku: 'ARSHOD-REG-NVY-L',
      change_amount: -3,
      type: 'SALE',
      previous_stock: 9,
      new_stock: 6,
      retail_price: 3000,
      paid_amount_bdt: 9000,
      due_amount_bdt: 0,
      receipt_number: 'REC-200003',
      recorded_role: 'OWNER',
      recorded_by: 'Store Owner',
      created_at: NOW_ISO,
    },
    // Owner sale via legacy Bangla note (MUST BE EXCLUDED)
    {
      id: 'log-owner-2',
      variant_id: 'var-panjabi',
      sku: 'ARSHOD-REG-NVY-L',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 6,
      new_stock: 5,
      retail_price: 3000,
      paid_amount_bdt: 3000,
      due_amount_bdt: 0,
      notes: 'স্ক্যানার বিক্রয় #REC-200004 · এন্ট্রি: অ্যাডমিন',
      created_at: NOW_ISO,
    },
  ];

  const dues: DueRecord[] = [
    {
      id: 'due-staff-1',
      receipt_number: 'REC-200002',
      customer_name: 'Karim',
      product_name: 'Regular Panjabi',
      quantity: 1,
      total_bill_bdt: 3000,
      paid_amount_bdt: 2400,
      due_amount_bdt: 600,
      initial_due_bdt: 1000,
      payment_method: 'CASH',
      status: 'PARTIAL',
      recorded_role: 'STAFF',
      payments: [
        {
          id: 'pay-staff-1',
          amount: 400,
          payment_method: 'CASH',
          recorded_role: 'STAFF',
          recorded_by: 'Counter Staff',
          paid_at: NOW_ISO,
        },
        {
          id: 'pay-owner-1',
          amount: 300,
          payment_method: 'CASH',
          recorded_role: 'OWNER',
          recorded_by: 'Store Owner',
          paid_at: NOW_ISO,
        },
      ],
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    },
  ];

  const drawerTransactions: DrawerTransaction[] = [
    {
      id: 'drw-s1',
      type: 'EXPENSE',
      amount_bdt: 500,
      category: 'Shop Utility',
      notes: 'Tea & snacks for counter',
      recorded_by: 'Boutique Staff',
      recorded_role: 'STAFF',
      created_at: NOW_ISO,
    },
    {
      id: 'drw-s2',
      type: 'EXPENSE',
      amount_bdt: 350,
      category: 'Transport',
      notes: 'Courier pickup fee',
      recorded_by: 'Counter Staff',
      created_at: NOW_ISO,
    },
    {
      id: 'drw-o1',
      type: 'EXPENSE',
      amount_bdt: 2000,
      category: 'Rent',
      notes: 'Shop rent advance',
      recorded_by: 'Store Owner (Admin)',
      recorded_role: 'OWNER',
      created_at: NOW_ISO,
    },
  ];

  const staffOnlyLogs = getStaffSalesLogs(logs);
  assert.equal(staffOnlyLogs.length, 2);
  assert.deepEqual(
    staffOnlyLogs.map((l) => l.id).sort(),
    ['log-staff-1', 'log-staff-2']
  );

  const fin = computeStaffAccountFinancialSummary({
    logs,
    variants: SAMPLE_VARIANTS,
    drawerTransactions,
    dues,
  });

  assert.equal(fin.salesRevenueBDT, 8800);
  assert.equal(fin.salesUnits, 3);
  assert.equal(fin.saleTimeDueIssuedBDT, 1000);
  assert.equal(fin.dueCollectedBDT, 400);
  assert.equal(fin.drawerExpenseBDT, 850);
  assert.equal(fin.drawerExpenseCount, 2);
  assert.equal(fin.remainingIncomeBDT, 7350);
});

test('Staff HTML report renders ONLY 3 KPI cards, omits top metadata, and renders both Staff Sales History and Staff Expense History tables', () => {
  const logs: InventoryLog[] = [
    {
      id: 'log-s1',
      variant_id: 'var-panjabi',
      product_id: 'prod-1',
      sku: 'ARSHOD-REG-NVY-L',
      change_amount: -2,
      type: 'SALE',
      previous_stock: 10,
      new_stock: 8,
      retail_price: 3000,
      discount_amount: 200,
      paid_amount_bdt: 5800,
      due_amount_bdt: 0,
      receipt_number: 'REC-777001',
      payment_method: 'BKASH',
      recorded_role: 'STAFF',
      recorded_by: 'Counter Staff',
      created_at: NOW_ISO,
    },
    {
      id: 'log-owner-excluded',
      variant_id: 'var-panjabi',
      product_id: 'prod-1',
      sku: 'ARSHOD-REG-NVY-L',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 8,
      new_stock: 7,
      retail_price: 3000,
      paid_amount_bdt: 3000,
      due_amount_bdt: 0,
      receipt_number: 'REC-OWNER-999',
      payment_method: 'CASH',
      recorded_role: 'OWNER',
      recorded_by: 'Store Owner',
      created_at: NOW_ISO,
    },
  ];

  const drawerTransactions: DrawerTransaction[] = [
    {
      id: 'drw-s1',
      type: 'EXPENSE',
      amount_bdt: 650,
      category: 'Shop Utility',
      notes: 'Evening lights & tea',
      recorded_by: 'Boutique Staff',
      recorded_role: 'STAFF',
      created_at: NOW_ISO,
    },
  ];

  const { options } = buildStaffDrawerReportOptions({
    logs,
    variants: SAMPLE_VARIANTS,
    products: SAMPLE_PRODUCTS,
    drawerTransactions,
    dues: [],
    language: 'bn',
    referenceDate: new Date(NOW_ISO),
  });

  // 1. Metadata strip removed
  assert.deepEqual(options.metadata, []);

  // 2. Strictly 3 summary cards: বিক্রয় আয়, ড্রয়ার ব্যয়, অবশিষ্ট আয়
  assert.equal(options.summaryCards?.length, 3);
  assert.deepEqual(
    options.summaryCards?.map((c) => c.label),
    ['বিক্রয় আয়', 'ড্রয়ার ব্যয়', 'অবশিষ্ট আয়']
  );

  // 3. Two table sections: Staff Cash Drawer Expense History ON TOP OF Staff Sales History
  assert.equal(options.sections?.length, 2);
  const [expenseSection, salesSection] = options.sections!;

  assert.equal(expenseSection.title, 'স্টাফ ক্যাশ ড্রয়ার ব্যয় হিস্ট্রি');
  assert.deepEqual(expenseSection.headers, [
    'তারিখ ও সময়',
    'খাত / ক্যাটাগরি',
    'ব্যয়ের পরিমাণ',
    'বিস্তারিত বিবরণ / নোট',
    'এন্ট্রিকারী',
  ]);
  assert.equal(expenseSection.rows.length, 2);

  assert.equal(salesSection.title, 'স্টাফ বিক্রয় হিস্ট্রি');
  assert.deepEqual(salesSection.headers, [
    'তারিখ ও সময়',
    'রসিদ নং',
    'পণ্য / কোড',
    'পরিমাণ',
    'বিক্রয় মূল্য',
    'পেমেন্ট',
  ]);
  // 1 staff sale row + 1 summary row (owner sale REC-OWNER-999 strictly excluded!)
  assert.equal(salesSection.rows.length, 2);
  assert.equal(String(salesSection.rows[0][1]), '#REC-777001');
  assert.equal(String(salesSection.rows[0][2]).includes('Regular Panjabi'), true);

  // 4. Generated HTML contains both tables with Cash Drawer Expense History first, excludes owner sale, and omits removed metadata/cards
  const html = buildStaffDrawerReportHtml({
    logs,
    variants: SAMPLE_VARIANTS,
    products: SAMPLE_PRODUCTS,
    drawerTransactions,
    dues: [],
    language: 'bn',
    referenceDate: new Date(NOW_ISO),
  });

  assert.equal(html.includes('class="meta-strip"'), false);
  assert.equal(html.includes('অ্যাকাউন্টের ধরন'), false);
  assert.equal(html.includes('Boutique / Counter Staff'), false);
  assert.equal(html.includes('মোট ব্যয় এন্ট্রি'), false);
  assert.equal(html.includes('REC-OWNER-999'), false);

  assert.equal(html.includes('বিক্রয় আয়'), true);
  assert.equal(html.includes('ড্রয়ার ব্যয়'), true);
  assert.equal(html.includes('অবশিষ্ট আয়'), true);
  assert.equal(html.includes('স্টাফ বিক্রয় হিস্ট্রি'), true);
  assert.equal(html.includes('#REC-777001'), true);
  assert.equal(html.includes('সর্বমোট স্টাফ বিক্রয়'), true);
  assert.equal(html.includes('স্টাফ ক্যাশ ড্রয়ার ব্যয় হিস্ট্রি'), true);
  assert.equal(html.includes('সর্বমোট স্টাফ ব্যয়'), true);
  assert.equal(html.includes('Evening lights &amp; tea'), true);

  const expenseIdx = html.indexOf('স্টাফ ক্যাশ ড্রয়ার ব্যয় হিস্ট্রি');
  const salesIdx = html.indexOf('স্টাফ বিক্রয় হিস্ট্রি');
  assert.ok(expenseIdx > -1 && salesIdx > -1 && expenseIdx < salesIdx);
});
