import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PAGE_SIZE,
  LIVE_STOCK_LIMIT,
  SEARCH_QUERY_LIMIT,
  buildPrefixBounds,
  mergeUniqueById,
  deriveDueMetricsFromAggregates,
  deriveCashBalanceFromAggregates,
} from './firestoreQueries';

test('Firestore query cap constants enforce bounded reads', () => {
  assert.equal(DEFAULT_PAGE_SIZE, 30);
  assert.equal(LIVE_STOCK_LIMIT, 50);
  assert.equal(SEARCH_QUERY_LIMIT, 20);
});

test('buildPrefixBounds trims whitespace and returns valid lexicographical prefix range', () => {
  assert.equal(buildPrefixBounds('   '), null);
  assert.equal(buildPrefixBounds(''), null);

  const bounds = buildPrefixBounds('  ARSH-101 ');
  assert.deepEqual(bounds, {
    start: 'ARSH-101',
    end: 'ARSH-101\uf8ff',
  });
});

test('mergeUniqueById deduplicates records cleanly and supports append/prepend ordering', () => {
  const existing = [
    { id: 'a', name: 'Old A' },
    { id: 'b', name: 'B' },
  ];
  const incoming = [
    { id: 'b', name: 'Updated B' },
    { id: 'c', name: 'C' },
  ];

  const appended = mergeUniqueById(existing, incoming, false);
  assert.deepEqual(appended, [
    { id: 'a', name: 'Old A' },
    { id: 'b', name: 'Updated B' },
    { id: 'c', name: 'C' },
  ]);

  const prepended = mergeUniqueById(existing, incoming, true);
  assert.deepEqual(prepended, [
    { id: 'b', name: 'Updated B' },
    { id: 'c', name: 'C' },
    { id: 'a', name: 'Old A' },
  ]);
});

test('deriveDueMetricsFromAggregates computes full-ledger totals from server aggregates', () => {
  const metrics = deriveDueMetricsFromAggregates({
    activeCount: 12,
    settledCount: 38,
    activeOutstandingBDT: 45500,
    activeInitialBDT: 60000,
    activePaidBDT: 14500,
    settledInitialBDT: 95000,
    settledPaidBDT: 95000,
  });

  assert.equal(metrics.activeCount, 12);
  assert.equal(metrics.settledCount, 38);
  assert.equal(metrics.totalCount, 50);
  assert.equal(metrics.totalOutstandingBDT, 45500);
  assert.equal(metrics.totalCollectedDuesBDT, 109500);
  assert.equal(metrics.totalCreditExtendedBDT, 155000);
});

test('deriveCashBalanceFromAggregates subtracts expenses and legacy due-collection entries', () => {
  const stats = deriveCashBalanceFromAggregates({
    incomeCount: 40,
    expenseCount: 15,
    cumulativeIncomeBDT: 250000,
    cumulativeExpenseBDT: 45000,
    legacyDueCollectionBDT: 5000,
  });

  assert.equal(stats.totalCount, 55);
  assert.equal(stats.cumulativeIncomeBDT, 250000);
  assert.equal(stats.cumulativeExpenseBDT, 45000);
  assert.equal(stats.cashBalanceBDT, 200000);
});
