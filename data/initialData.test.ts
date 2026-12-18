import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_CATEGORIES,
  INITIAL_PRODUCTS,
  INITIAL_VARIANTS,
  INITIAL_LOGS,
  INITIAL_DUES,
  INITIAL_DRAWER_TRANSACTIONS,
  INITIAL_SPECIAL_CUSTOMERS,
  INITIAL_GENERAL_CUSTOMER_SALES,
  INITIAL_DEFECTED_ITEMS,
  SYSTEM_DRAWER_CATEGORIES,
  DEFAULT_DRAWER_CATEGORIES,
} from './initialData';
import { calculateAnalytics } from '../utils/analytics';
import { computePeriodFinancials } from '../utils/ledger';
import { calculateMetrics } from '../utils/matrix';
import { computeCashDrawerBalance } from '../utils/cashRegister';

test('Fresh start exports empty placeholder datasets while preserving drawer config categories', () => {
  assert.deepEqual(INITIAL_CATEGORIES, []);
  assert.deepEqual(INITIAL_PRODUCTS, []);
  assert.deepEqual(INITIAL_VARIANTS, []);
  assert.deepEqual(INITIAL_LOGS, []);
  assert.deepEqual(INITIAL_DUES, []);
  assert.deepEqual(INITIAL_DRAWER_TRANSACTIONS, []);
  assert.deepEqual(INITIAL_SPECIAL_CUSTOMERS, []);
  assert.deepEqual(INITIAL_GENERAL_CUSTOMER_SALES, []);
  assert.deepEqual(INITIAL_DEFECTED_ITEMS, []);

  assert.ok(SYSTEM_DRAWER_CATEGORIES.includes('Customer Refund'));
  assert.ok(SYSTEM_DRAWER_CATEGORIES.includes('Stock Purchase'));
  assert.ok(DEFAULT_DRAWER_CATEGORIES.length >= 4);
});

test('Zero-record fresh-start analytics, KPIs, and cash drawer balance remain exact zeros across all timeframes', () => {
  const now = new Date();
  const metrics = calculateMetrics(INITIAL_PRODUCTS, INITIAL_VARIANTS);
  assert.equal(metrics.totalStyles, 0);
  assert.equal(metrics.totalPhysicalUnits, 0);
  assert.equal(metrics.totalValuationBDT, 0);
  assert.equal(metrics.totalWholesaleValuationBDT, 0);
  assert.equal(metrics.projectedGrossMarginBDT, 0);
  assert.equal(metrics.lowStockCount, 0);
  assert.equal(metrics.outOfStockCount, 0);

  const drawerBalance = computeCashDrawerBalance({
    drawerTransactions: INITIAL_DRAWER_TRANSACTIONS,
  });
  assert.equal(drawerBalance.cumulativeIncomeBDT, 0);
  assert.equal(drawerBalance.cumulativeExpenseBDT, 0);
  assert.equal(drawerBalance.rawNetBDT, 0);
  assert.equal(drawerBalance.cashBalanceBDT, 0);

  for (const tf of ['today', 'this_week', 'this_month', 'this_year'] as const) {
    const summary = calculateAnalytics(
      INITIAL_LOGS,
      INITIAL_VARIANTS,
      INITIAL_PRODUCTS,
      INITIAL_CATEGORIES,
      tf,
      INITIAL_DUES,
      now,
      undefined,
      INITIAL_DRAWER_TRANSACTIONS
    );
    const financials = computePeriodFinancials({
      analyticsSummary: summary,
      drawerTransactions: INITIAL_DRAWER_TRANSACTIONS,
      timeframe: tf,
      referenceDate: now,
    });

    assert.equal(summary.totalRevenueBDT, 0);
    assert.equal(summary.totalUnitsSold, 0);
    assert.equal(summary.soldWholesaleValuationBDT, 0);
    assert.equal(financials.posImmediatePaidBDT, 0);
    assert.equal(financials.dueCollectedBDT, 0);
    assert.equal(financials.drawerIncomeBDT, 0);
    assert.equal(financials.drawerExpenseBDT, 0);
    assert.equal(financials.pureProfitBDT, 0);
    assert.equal(Number.isNaN(financials.pureProfitBDT), false);
  }
});
