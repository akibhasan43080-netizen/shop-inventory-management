import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAnalytics, formatDateKey, getTimeframeBounds, isTimestampInTimeframe } from './analytics';
import { Product, Variant, InventoryLog, Category, DueRecord, SpecialCustomer } from '../types/inventory';

test('formatDateKey formats Date to YYYY-MM-DD', () => {
  const d = new Date('2026-10-27T12:00:00Z');
  const key = formatDateKey(d);
  assert.equal(key, '2026-10-27');
});

test('calculateAnalytics accurately aggregates 30-day KPIs and daily timeline', () => {
  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' }
  ];

  const products: Product[] = [
    {
      id: 'p1',
      name: 'Regular Panjabi',
      design_code: 'REG',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 3500,
      description: 'Test',
      created_at: new Date().toISOString()
    }
  ];

  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      size: 'M',
      color: 'Navy',
      sku: 'ARSHOD-REG-NAVY-M',
      price: 3500,
      stock_quantity: 4,
      min_stock_alert: 5,
      created_at: new Date().toISOString()
    },
    {
      id: 'v2',
      product_id: 'p1',
      size: 'L',
      color: 'Navy',
      sku: 'ARSHOD-REG-NAVY-L',
      price: 3500,
      stock_quantity: 12,
      min_stock_alert: 3,
      created_at: new Date().toISOString()
    }
  ];

  const now = new Date();
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const logs: InventoryLog[] = [
    {
      id: 'l1',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -2,
      previous_stock: 6,
      new_stock: 4,
      notes: 'Customer sale',
      created_at: now.toISOString()
    },
    {
      id: 'l2',
      variant_id: 'v2',
      sku: 'ARSHOD-REG-NAVY-L',
      type: 'RESTOCK',
      change_amount: 10,
      previous_stock: 2,
      new_stock: 12,
      notes: 'New lot intake',
      created_at: yesterday.toISOString()
    }
  ];

  const summary = calculateAnalytics(logs, variants, products, categories, '30d');

  assert.equal(summary.totalUnitsSold, 2);
  assert.equal(summary.totalUnitsRestocked, 10);
  assert.equal(summary.totalRevenueBDT, 7000); // 2 * 3500
  assert.equal(summary.totalDiscountGivenBDT, 0);
  assert.ok(summary.dailyTrends.length > 0);
  assert.equal(summary.criticalStockouts.length, 1);
  assert.equal(summary.criticalStockouts[0].sku, 'ARSHOD-REG-NAVY-M');
  assert.equal(summary.topFastMovers[0].sku, 'ARSHOD-REG-NAVY-M');
});

test('calculateAnalytics correctly deducts discount from revenue and aggregates totalDiscountGivenBDT', () => {
  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' }
  ];

  const products: Product[] = [
    {
      id: 'p1',
      name: 'Designer Panjabi',
      design_code: 'DES',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 4000,
      description: 'Test',
      created_at: new Date().toISOString()
    }
  ];

  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      size: '42',
      color: 'White',
      sku: 'MAL-PAN-DES-42-WHT',
      price: 4000,
      stock_quantity: 8,
      min_stock_alert: 2,
      created_at: new Date().toISOString()
    }
  ];

  const now = new Date();

  // Sale of 2 units @ 4000 = 8000 gross with 500 BDT discount -> net 7500 BDT
  const logs: InventoryLog[] = [
    {
      id: 'l1',
      variant_id: 'v1',
      sku: 'MAL-PAN-DES-42-WHT',
      type: 'SALE',
      change_amount: -2,
      previous_stock: 10,
      new_stock: 8,
      discount_amount: 500,
      notes: 'Sale with promotional discount',
      created_at: now.toISOString()
    }
  ];

  const summary = calculateAnalytics(logs, variants, products, categories, '30d');

  assert.equal(summary.totalUnitsSold, 2);
  assert.equal(summary.totalDiscountGivenBDT, 500);
  assert.equal(summary.totalRevenueBDT, 7500); // 8000 - 500
});

test('calculateAnalytics filters logs accurately for today and yesterday timeframes', () => {
  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' }
  ];

  const products: Product[] = [
    {
      id: 'p1',
      name: 'Regular Panjabi',
      design_code: 'REG',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 3000,
      description: 'Test',
      created_at: new Date().toISOString()
    }
  ];

  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      size: 'M',
      color: 'White',
      sku: 'MAL-PAN-REG-40-WHT',
      price: 3000,
      stock_quantity: 10,
      min_stock_alert: 2,
      created_at: new Date().toISOString()
    }
  ];

  const todayIso = new Date().toISOString();
  const yesterdayIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const logs: InventoryLog[] = [
    {
      id: 'l_today',
      variant_id: 'v1',
      sku: 'MAL-PAN-REG-40-WHT',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 11,
      new_stock: 10,
      retail_price: 3000,
      created_at: todayIso
    },
    {
      id: 'l_yesterday',
      variant_id: 'v1',
      sku: 'MAL-PAN-REG-40-WHT',
      type: 'SALE',
      change_amount: -3,
      previous_stock: 14,
      new_stock: 11,
      retail_price: 3000,
      created_at: yesterdayIso
    }
  ];

  const todaySummary = calculateAnalytics(logs, variants, products, categories, 'today');
  assert.equal(todaySummary.totalUnitsSold, 1);
  assert.equal(todaySummary.totalRevenueBDT, 3000);

  const yesterdaySummary = calculateAnalytics(logs, variants, products, categories, 'yesterday');
  assert.equal(yesterdaySummary.totalUnitsSold, 3);
  assert.equal(yesterdaySummary.totalRevenueBDT, 9000);
});

test('calculateAnalytics supports last_month calendar boundaries and filters dueAnalytics by timeframe', () => {
  const refDate = new Date(2026, 10, 26, 12, 0, 0); // Nov 26, 2026 -> Last month = Oct 2026 (31 days)
  const bounds = getTimeframeBounds('last_month', refDate);
  assert.equal(bounds.numDays, 31);
  assert.equal(formatDateKey(bounds.start), '2026-10-01');
  assert.equal(formatDateKey(bounds.end), '2026-10-31');

  assert.equal(isTimestampInTimeframe(new Date(2026, 9, 15, 10, 0, 0).toISOString(), 'last_month', refDate), true);
  assert.equal(isTimestampInTimeframe(new Date(2026, 10, 2, 10, 0, 0).toISOString(), 'last_month', refDate), false);
  assert.equal(isTimestampInTimeframe(new Date(2026, 8, 30, 23, 0, 0).toISOString(), 'last_month', refDate), false);

  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' }
  ];
  const products: Product[] = [
    {
      id: 'p1',
      name: 'Regular Panjabi',
      design_code: 'REG',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 2500,
      description: 'Test',
      created_at: new Date(2026, 9, 1).toISOString()
    }
  ];
  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      size: 'M',
      color: 'Navy',
      sku: 'ARSHOD-REG-NAVY-M',
      price: 2500,
      stock_quantity: 10,
      min_stock_alert: 2,
      created_at: new Date(2026, 9, 1).toISOString()
    }
  ];

  const logs: InventoryLog[] = [
    {
      id: 'l_oct',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -2,
      previous_stock: 12,
      new_stock: 10,
      retail_price: 2500,
      created_at: new Date(2026, 9, 12, 14, 0, 0).toISOString(), // Oct 12
    },
    {
      id: 'l_nov',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -5,
      previous_stock: 15,
      new_stock: 10,
      retail_price: 2500,
      created_at: new Date(2026, 10, 20, 14, 0, 0).toISOString(), // Nov 20 (excluded from last_month)
    }
  ];

  const dues: DueRecord[] = [
    {
      id: 'due_oct',
      receipt_number: 'REC-100001',
      customer_name: 'Oct Customer',
      variant_id: 'v1',
      product_name: 'Regular Panjabi',
      quantity: 1,
      total_bill_bdt: 2500,
      paid_amount_bdt: 1000,
      due_amount_bdt: 1500,
      initial_due_bdt: 2000,
      payment_method: 'CASH',
      status: 'PARTIAL',
      payments: [
        { id: 'pay1', amount: 500, payment_method: 'CASH', paid_at: new Date(2026, 9, 20, 10, 0, 0).toISOString() }
      ],
      created_at: new Date(2026, 9, 12, 14, 0, 0).toISOString(),
      updated_at: new Date(2026, 9, 20, 10, 0, 0).toISOString(),
    },
    {
      id: 'due_nov',
      receipt_number: 'REC-100002',
      customer_name: 'Nov Customer',
      variant_id: 'v1',
      product_name: 'Regular Panjabi',
      quantity: 1,
      total_bill_bdt: 2500,
      paid_amount_bdt: 500,
      due_amount_bdt: 2000,
      initial_due_bdt: 2000,
      payment_method: 'CASH',
      status: 'PENDING',
      payments: [],
      created_at: new Date(2026, 10, 20, 14, 0, 0).toISOString(),
      updated_at: new Date(2026, 10, 20, 14, 0, 0).toISOString(),
    }
  ];

  const lastMonthSummary = calculateAnalytics(logs, variants, products, categories, 'last_month', dues, refDate);
  assert.equal(lastMonthSummary.dailyTrends.length, 31);
  assert.equal(lastMonthSummary.dailyTrends[0].date, '2026-10-01');
  assert.equal(lastMonthSummary.dailyTrends[30].date, '2026-10-31');
  assert.equal(lastMonthSummary.totalUnitsSold, 2);
  assert.equal(lastMonthSummary.totalRevenueBDT, 5000);
  assert.equal(lastMonthSummary.dueAnalytics?.totalOutstandingDueBDT, 1500);
  assert.equal(lastMonthSummary.dueAnalytics?.totalCollectedFromDuesBDT, 500);
  assert.equal(lastMonthSummary.dueAnalytics?.activeDueAccountsCount, 1);
});

test('getTimeframeBounds and calculateAnalytics accurately scope this_week, this_month, this_year, and custom dates', () => {
  // Saturday Nov 28, 2026 -> this_week = Sun Nov 22 .. Sat Nov 28 (7 days)
  // this_month = Nov 1 .. Nov 28 (28 days); this_year = Jan 1 .. Nov 28 (332 days, monthly buckets)
  const refDate = new Date(2026, 10, 28, 15, 0, 0);

  const weekBounds = getTimeframeBounds('this_week', refDate);
  assert.equal(formatDateKey(weekBounds.start), '2026-11-22');
  assert.equal(formatDateKey(weekBounds.end), '2026-11-28');
  assert.equal(weekBounds.numDays, 7);

  const monthBounds = getTimeframeBounds('this_month', refDate);
  assert.equal(formatDateKey(monthBounds.start), '2026-11-01');
  assert.equal(formatDateKey(monthBounds.end), '2026-11-28');
  assert.equal(monthBounds.numDays, 28);

  const yearBounds = getTimeframeBounds('this_year', refDate);
  assert.equal(formatDateKey(yearBounds.start), '2026-01-01');
  assert.equal(formatDateKey(yearBounds.end), '2026-11-28');
  assert.equal(yearBounds.numDays, 332);

  const customBounds = getTimeframeBounds('custom', refDate, {
    startDate: '2026-11-10',
    endDate: '2026-11-25',
  });
  assert.equal(formatDateKey(customBounds.start), '2026-11-10');
  assert.equal(formatDateKey(customBounds.end), '2026-11-25');
  assert.equal(customBounds.numDays, 16);

  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' }
  ];
  const products: Product[] = [
    {
      id: 'p1',
      name: 'Regular Panjabi',
      design_code: 'REG',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 2000,
      description: 'Test',
      created_at: new Date(2025, 11, 1).toISOString(),
    }
  ];
  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      size: 'M',
      color: 'Navy',
      sku: 'ARSHOD-REG-NAVY-M',
      price: 2000,
      stock_quantity: 10,
      min_stock_alert: 2,
      created_at: new Date(2025, 11, 1).toISOString(),
    }
  ];

  const logs: InventoryLog[] = [
    {
      id: 'l_last_year',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -5,
      previous_stock: 20,
      new_stock: 15,
      retail_price: 2000,
      created_at: new Date(2025, 11, 15, 12, 0, 0).toISOString(), // Dec 2025 (excluded from 2026)
    },
    {
      id: 'l_march',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -2,
      previous_stock: 15,
      new_stock: 13,
      retail_price: 2000,
      created_at: new Date(2026, 2, 10, 12, 0, 0).toISOString(), // Mar 10, 2026
    },
    {
      id: 'l_nov_12',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 13,
      new_stock: 12,
      retail_price: 2000,
      created_at: new Date(2026, 10, 12, 12, 0, 0).toISOString(), // Nov 12, 2026
    },
    {
      id: 'l_nov_24',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 12,
      new_stock: 11,
      retail_price: 2000,
      created_at: new Date(2026, 10, 24, 12, 0, 0).toISOString(), // Nov 24, 2026 (this_week)
    },
    {
      id: 'l_today',
      variant_id: 'v1',
      sku: 'ARSHOD-REG-NAVY-M',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 11,
      new_stock: 10,
      retail_price: 2000,
      created_at: new Date(2026, 10, 28, 12, 0, 0).toISOString(), // Nov 28, 2026 (today)
    },
  ];

  const todaySummary = calculateAnalytics(logs, variants, products, categories, 'today', [], refDate);
  assert.equal(todaySummary.totalUnitsSold, 1);
  assert.equal(todaySummary.totalRevenueBDT, 2000);

  const weekSummary = calculateAnalytics(logs, variants, products, categories, 'this_week', [], refDate);
  assert.equal(weekSummary.totalUnitsSold, 2);
  assert.equal(weekSummary.totalRevenueBDT, 4000);
  assert.equal(weekSummary.dailyTrends.length, 7);

  const monthSummary = calculateAnalytics(logs, variants, products, categories, 'this_month', [], refDate);
  assert.equal(monthSummary.totalUnitsSold, 3);
  assert.equal(monthSummary.totalRevenueBDT, 6000);
  assert.equal(monthSummary.dailyTrends.length, 28);

  const yearSummary = calculateAnalytics(logs, variants, products, categories, 'this_year', [], refDate);
  assert.equal(yearSummary.totalUnitsSold, 5);
  assert.equal(yearSummary.totalRevenueBDT, 10000);
  assert.equal(yearSummary.dailyTrends.length, 11); // Jan .. Nov monthly buckets

  const customSummary = calculateAnalytics(logs, variants, products, categories, 'custom', [], refDate, {
    startDate: '2026-11-10',
    endDate: '2026-11-25',
  });
  assert.equal(customSummary.totalUnitsSold, 2); // Nov 12 + Nov 24 only
  assert.equal(customSummary.totalRevenueBDT, 4000);
});

test('topFastMovers, slowMovers, and categoryBreakdown reconcile shares cleanly even with cross-period returns', () => {
  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE', description: 'Panjabi' },
    { id: 'c2', name: 'Sharee', slug: 'sharee', parent_category: 'FEMALE', description: 'Sharee' },
  ];
  const products: Product[] = [
    {
      id: 'p1',
      name: 'Silk Panjabi',
      design_code: 'SP',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 2000,
      wholesale_price: 1200,
      description: 'Test',
      created_at: new Date(2026, 9, 1).toISOString(),
    },
    {
      id: 'p2',
      name: 'Katan Sharee',
      design_code: 'KS',
      category_id: 'c2',
      parent_category: 'FEMALE',
      base_price: 4000,
      wholesale_price: 2600,
      description: 'Test',
      created_at: new Date(2026, 9, 1).toISOString(),
    },
  ];
  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      size: 'M',
      color: 'Navy',
      sku: 'MAL-SP-M-NVY',
      price: 2000,
      wholesale_price: 1200,
      stock_quantity: 5,
      min_stock_alert: 2,
      created_at: new Date(2026, 9, 1).toISOString(),
    },
    {
      id: 'v2',
      product_id: 'p1',
      size: 'L',
      color: '',
      sku: 'MAL-SP-L',
      price: 2000,
      wholesale_price: 1200,
      stock_quantity: 10,
      min_stock_alert: 2,
      created_at: new Date(2026, 9, 1).toISOString(),
    },
    {
      id: 'v3',
      product_id: 'p2',
      size: 'Free',
      color: 'Red',
      sku: 'FEM-KS-FS-RED',
      price: 4000,
      wholesale_price: 2600,
      stock_quantity: 3,
      min_stock_alert: 1,
      created_at: new Date(2026, 9, 1).toISOString(),
    },
  ];

  const refDate = new Date(2026, 10, 28, 12, 0, 0);
  const logs: InventoryLog[] = [
    // Yesterday: Panjabi v2 sold 1 unit
    {
      id: 'log_yday',
      variant_id: 'v2',
      product_id: 'p1',
      sku: 'MAL-SP-L',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 11,
      new_stock: 10,
      retail_price: 2000,
      created_at: new Date(2026, 10, 27, 15, 0, 0).toISOString(),
    },
    // Today: v2 returned (cross-period return), v1 sold 1 unit (2000), v3 sold 1 unit (4000)
    {
      id: 'log_ret_today',
      variant_id: 'v2',
      product_id: 'p1',
      sku: 'MAL-SP-L',
      type: 'RESTOCK',
      is_return: true,
      change_amount: 1,
      previous_stock: 9,
      new_stock: 10,
      retail_price: 2000,
      refund_amount_bdt: 2000,
      created_at: new Date(2026, 10, 28, 10, 0, 0).toISOString(),
    },
    {
      id: 'log_v1_today',
      variant_id: 'v1',
      product_id: 'p1',
      sku: 'MAL-SP-M-NVY',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 6,
      new_stock: 5,
      retail_price: 2000,
      created_at: new Date(2026, 10, 28, 11, 0, 0).toISOString(),
    },
    {
      id: 'log_v3_today',
      variant_id: 'v3',
      product_id: 'p2',
      sku: 'FEM-KS-FS-RED',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 4,
      new_stock: 3,
      retail_price: 4000,
      created_at: new Date(2026, 10, 28, 11, 30, 0).toISOString(),
    },
  ];

  const summary = calculateAnalytics(logs, variants, products, categories, 'today', [], refDate);
  // Top Fast Movers should include v3 and v1 (ordered by units then revenue => v3 4000 first, v1 2000 second)
  assert.equal(summary.topFastMovers.length, 2);
  assert.equal(summary.topFastMovers[0].sku, 'FEM-KS-FS-RED');
  assert.equal(summary.topFastMovers[1].sku, 'MAL-SP-M-NVY');
  // Slow Movers should include v2 (currentStock 10 > 0, net unitsSold in today = 0)
  assert.equal(summary.slowMovers.length, 1);
  assert.equal(summary.slowMovers[0].sku, 'MAL-SP-L');
  // Category shares should normalize cleanly across active category revenue (4000 / 4000 = 100%, or Sharee 100%, Panjabi 0% because Panjabi had 2000 sale - 2000 return = 0)
  const sharee = summary.categoryBreakdown.find(c => c.id === 'c2')!;
  const panjabi = summary.categoryBreakdown.find(c => c.id === 'c1')!;
  assert.equal(sharee.salesRevenueBDT, 4000);
  assert.equal(panjabi.salesRevenueBDT, 0);
  assert.equal(sharee.salesSharePct, 100);
  assert.equal(panjabi.salesSharePct, 0);
  assert.equal(panjabi.currentValuationBDT, 30000);
  assert.equal(sharee.currentValuationBDT, 12000);
  assert.equal(panjabi.inventorySharePct, 71.4);
  assert.equal(sharee.inventorySharePct, 28.6);
});

test('calculateAnalytics counts non-catalog Due Tracker and VIP Customer sales without duplicating catalog SALE logs', () => {
  const refDate = new Date(2026, 10, 28, 18, 0, 0);
  const todayIso = new Date(2026, 10, 28, 12, 0, 0).toISOString();

  const categories: Category[] = [
    { id: 'c1', name: 'Panjabi', slug: 'panjabi', parent_category: 'MALE' },
  ];
  const products: Product[] = [
    {
      id: 'p1',
      name: 'Cotton Panjabi',
      design_code: 'CTN',
      category_id: 'c1',
      parent_category: 'MALE',
      base_price: 2000,
      wholesale_price: 1200,
      description: 'Cotton',
      created_at: todayIso,
    },
  ];
  const variants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      sku: 'MAL-PAN-CTN-M-WHT',
      size: 'M',
      color: 'White',
      price: 2000,
      wholesale_price: 1200,
      stock_quantity: 5,
      min_stock_alert: 2,
      created_at: todayIso,
    },
  ];

  // One catalog SALE log on #REC-100001 (should NOT be duplicated if also present in dues/specialCustomers)
  const logs: InventoryLog[] = [
    {
      id: 'log-cat-1',
      variant_id: 'v1',
      product_id: 'p1',
      sku: 'MAL-PAN-CTN-M-WHT',
      type: 'SALE',
      change_amount: -1,
      previous_stock: 6,
      new_stock: 5,
      retail_price: 2000,
      paid_amount_bdt: 1000,
      due_amount_bdt: 1000,
      receipt_number: 'REC-100001',
      created_at: todayIso,
    },
  ];

  const dues: DueRecord[] = [
    // Matching catalog SALE #REC-100001 — already counted via InventoryLog
    {
      id: 'due-cat-1',
      receipt_number: 'REC-100001',
      customer_name: 'Hasan',
      variant_id: 'v1',
      sku: 'MAL-PAN-CTN-M-WHT',
      product_name: 'Cotton Panjabi',
      quantity: 1,
      total_bill_bdt: 2000,
      paid_amount_bdt: 1000,
      due_amount_bdt: 1000,
      initial_due_bdt: 1000,
      payment_method: 'CASH',
      status: 'PENDING',
      payments: [],
      created_at: todayIso,
      updated_at: todayIso,
    },
    // Non-catalog Due Entry #REC-200001: bill 3,500, advance paid 1,500, remaining due 2,000, plus same-day payment 500
    {
      id: 'due-noncat-1',
      receipt_number: 'REC-200001',
      customer_name: 'Salma',
      variant_id: '',
      product_name: 'Custom Stitching + Shawl',
      quantity: 2,
      total_bill_bdt: 3500,
      paid_amount_bdt: 2000,
      due_amount_bdt: 1500,
      initial_due_bdt: 2000,
      payment_method: 'CASH',
      status: 'PARTIAL',
      payments: [
        {
          id: 'pay-nc-1',
          amount: 500,
          payment_method: 'CASH',
          paid_at: todayIso,
        },
      ],
      created_at: todayIso,
      updated_at: todayIso,
    },
  ];

  const specialCustomers: SpecialCustomer[] = [
    {
      id: 'sc-1',
      name: 'Tariq VIP',
      phone: '01711-000111',
      created_at: todayIso,
      updated_at: todayIso,
      transactions: [
        // Direct non-catalog VIP cash sale #REC-300001 (no InventoryLog, no DueRecord)
        {
          id: 'sctx-vip-1',
          receipt_number: 'REC-300001',
          product_name: 'Custom Sherwani Order',
          quantity: 1,
          total_bill_bdt: 4500,
          discount_amount_bdt: 500,
          paid_amount_bdt: 4500,
          due_amount_bdt: 0,
          payment_method: 'BKASH',
          created_at: todayIso,
        },
      ],
    },
  ];

  const summary = calculateAnalytics(
    logs,
    variants,
    products,
    categories,
    'today',
    dues,
    refDate,
    undefined,
    [],
    specialCustomers
  );

  // Total Sales Revenue = 2,000 (catalog) + 3,500 (non-catalog due) + 4,500 (non-catalog VIP) = 10,000
  assert.equal(summary.totalRevenueBDT, 10000);
  // Immediate paid at sale time = 1,000 (catalog) + 1,500 (Due Advance) + 4,500 (VIP Payment) = 7,000
  assert.equal(summary.posImmediatePaidBDT, 7000);
  // Sale-time due = 1,000 + 2,000 = 3,000; 500 collected same day => remaining unpaid 2,500
  assert.equal(summary.saleTimeDueIssuedBDT, 3000);
  assert.equal(summary.samePeriodDueCollectedBDT, 500);
  assert.equal(summary.periodUnpaidDueBDT, 2500);
  assert.equal(summary.totalDiscountGivenBDT, 500);
  assert.equal(summary.totalUnitsSold, 4);
  assert.deepEqual(
    (summary.nonCatalogUpfrontReceipts || []).sort(),
    ['REC-200001', 'REC-300001']
  );
  assert.equal(summary.dailyTrends[0].salesRevenue, 10000);
});



