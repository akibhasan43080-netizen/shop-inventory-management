import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCashDrawerBalance } from './cashRegister';
import { getTimeframeBounds } from './analytics';
import { DrawerTransaction } from '../types/inventory';

test('computeCashDrawerBalance carries over across days, clamps >= 0, and ignores Due Collection', () => {
  const day1Morning = new Date(2026, 9, 10, 10, 30, 0, 0).toISOString();
  const day1Evening = new Date(2026, 9, 10, 19, 0, 0, 0).toISOString();
  const day2Afternoon = new Date(2026, 9, 11, 14, 0, 0, 0).toISOString();
  const day3Morning = new Date(2026, 9, 12, 9, 0, 0, 0).toISOString();

  const txs: DrawerTransaction[] = [
    {
      id: 'd1-inc',
      type: 'INCOME',
      amount_bdt: 5000,
      notes: 'Cash float added by owner',
      category: 'Owner Float',
      created_at: day1Morning,
    },
    {
      id: 'd1-due-legacy',
      type: 'INCOME',
      amount_bdt: 9999,
      notes: 'Due collection: #REC-1001',
      category: 'Due Collection',
      created_at: day1Morning,
    },
    {
      id: 'd1-exp',
      type: 'EXPENSE',
      amount_bdt: 1500,
      notes: 'Staff snacks & courier',
      category: 'Courier',
      created_at: day1Evening,
    },
    {
      id: 'd2-exp',
      type: 'EXPENSE',
      amount_bdt: 4200,
      notes: 'Restock cash payment',
      category: 'Stock Purchase',
      created_at: day2Afternoon,
    },
    {
      id: 'd3-inc',
      type: 'INCOME',
      amount_bdt: 1200,
      notes: 'Alteration fee income',
      category: 'General',
      created_at: day3Morning,
    },
  ];

  // End of Day 1: 5000 - 1500 = 3500
  const endDay1 = new Date(2026, 9, 10, 23, 59, 59, 999);
  const resDay1 = computeCashDrawerBalance({ drawerTransactions: txs, upToDate: endDay1 });
  assert.equal(resDay1.cumulativeIncomeBDT, 5000);
  assert.equal(resDay1.cumulativeExpenseBDT, 1500);
  assert.equal(resDay1.rawNetBDT, 3500);
  assert.equal(resDay1.cashBalanceBDT, 3500);

  // Morning of Day 2 (before Day 2 expense): balance STILL carries over 3500 (never resets to 0!)
  const morningDay2 = getTimeframeBounds('yesterday', new Date(2026, 9, 12, 8, 0, 0, 0));
  assert.equal(
    computeCashDrawerBalance({
      drawerTransactions: txs,
      upToDate: new Date(2026, 9, 11, 10, 0, 0, 0),
    }).cashBalanceBDT,
    3500
  );

  // End of Day 2: 5000 - (1500 + 4200) = -700 => clamps cleanly to 0 (cannot go negative)
  const resDay2 = computeCashDrawerBalance({
    drawerTransactions: txs,
    upToDate: morningDay2.end,
  });
  assert.equal(resDay2.rawNetBDT, -700);
  assert.equal(resDay2.cashBalanceBDT, 0);

  // End of Day 3 cumulative: (5000 + 1200) - (1500 + 4200) = +500
  const resDay3 = computeCashDrawerBalance({
    drawerTransactions: txs,
    upToDate: new Date(2026, 9, 12, 23, 59, 59, 999),
  });
  assert.equal(resDay3.cumulativeIncomeBDT, 6200);
  assert.equal(resDay3.cumulativeExpenseBDT, 5700);
  assert.equal(resDay3.cashBalanceBDT, 500);

  // Category filter check
  const courierOnly = computeCashDrawerBalance({
    drawerTransactions: txs,
    categoryFilter: 'Courier',
  });
  assert.equal(courierOnly.rawNetBDT, -1500);
  assert.equal(courierOnly.cashBalanceBDT, 0);
});

test('computeCashDrawerBalance handles empty ledger cleanly', () => {
  const empty = computeCashDrawerBalance({ drawerTransactions: [] });
  assert.equal(empty.cumulativeIncomeBDT, 0);
  assert.equal(empty.cumulativeExpenseBDT, 0);
  assert.equal(empty.rawNetBDT, 0);
  assert.equal(empty.cashBalanceBDT, 0);
});
