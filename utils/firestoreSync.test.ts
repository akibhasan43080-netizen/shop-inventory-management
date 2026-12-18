import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFirestoreSyncError,
  shouldDropCloudSyncOnListenerError,
  isPieceUidFormat,
  doesRangePredateLoadedTail,
  mergeLiveTailWithCachedDocs,
  mergeDuesWithCache,
  trimRetainedReceiptsForCache,
} from './firestoreSync';
import { DueRecord } from '../types/inventory';
import { PopulatedThermalReceiptState } from './thermalPrint';

test('classifyFirestoreSyncError detects quota, offline, permission, and unknown errors', () => {
  assert.equal(classifyFirestoreSyncError({ code: 'resource-exhausted', message: 'Quota exceeded.' }), 'QUOTA_EXCEEDED');
  assert.equal(classifyFirestoreSyncError(new Error('Cloud Firestore Quota Exceeded')), 'QUOTA_EXCEEDED');
  assert.equal(classifyFirestoreSyncError({ code: 'unavailable', message: 'client is offline' }), 'OFFLINE_UNAVAILABLE');
  assert.equal(classifyFirestoreSyncError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }), 'PERMISSION_DENIED');
  assert.equal(classifyFirestoreSyncError(new Error('Unexpected parse error')), 'UNKNOWN');
});

test('shouldDropCloudSyncOnListenerError avoids dropping offline for non-critical permission errors', () => {
  assert.equal(shouldDropCloudSyncOnListenerError({ code: 'resource-exhausted' }, false), true);
  assert.equal(shouldDropCloudSyncOnListenerError({ code: 'unavailable' }, false), true);
  assert.equal(shouldDropCloudSyncOnListenerError({ code: 'permission-denied' }, false), false);
  assert.equal(shouldDropCloudSyncOnListenerError({ code: 'permission-denied' }, true), true);
});

test('isPieceUidFormat recognizes valid U-* piece UIDs and rejects SKUs/names', () => {
  assert.equal(isPieceUidFormat('U-ABCD1234'), true);
  assert.equal(isPieceUidFormat('  u-9f2k  '), true);
  assert.equal(isPieceUidFormat('REG-BLK-M'), false);
  assert.equal(isPieceUidFormat('U-12'), false);
  assert.equal(isPieceUidFormat('SAMPLE-001'), false);
});

test('doesRangePredateLoadedTail only triggers when loaded window is full and range starts earlier', () => {
  const fullWindow = [
    { created_at: '2026-12-03T10:00:00.000Z' },
    { created_at: '2026-11-20T10:00:00.000Z' },
    { created_at: '2026-11-15T10:00:00.000Z' },
  ];
  assert.equal(doesRangePredateLoadedTail('2026-11-01T00:00:00.000Z', fullWindow, 3), true);
  assert.equal(doesRangePredateLoadedTail('2026-11-16T00:00:00.000Z', fullWindow, 3), false);
  // Not full -> entire collection already loaded, no fetch needed
  assert.equal(doesRangePredateLoadedTail('2026-01-01T00:00:00.000Z', fullWindow, 10), false);
});

test('mergeLiveTailWithCachedDocs purges deleted items inside authoritative window and retains older history', () => {
  const cached = [
    { id: 'd5', created_at: '2026-12-05T10:00:00Z', val: 'old-d5' },
    { id: 'd4-voided', created_at: '2026-12-04T10:00:00Z', val: 'deleted-in-cloud' },
    { id: 'd3', created_at: '2026-12-03T10:00:00Z', val: 'old-d3' },
    { id: 'd2', created_at: '2026-12-02T10:00:00Z', val: 'old-d2' },
    { id: 'd1', created_at: '2026-12-01T10:00:00Z', val: 'historical-d1' },
  ];
  // Live tail limit=2 returned d5 (updated) and d3 -> d4-voided was deleted inside window, d1 is older than cutoff
  const live = [
    { id: 'd5', created_at: '2026-12-05T10:00:00Z', val: 'fresh-d5' },
    { id: 'd3', created_at: '2026-12-03T10:00:00Z', val: 'fresh-d3' },
  ];

  const merged = mergeLiveTailWithCachedDocs({
    liveDocs: live,
    cachedDocs: cached,
    liveLimit: 2,
    isAuthoritative: true,
    maxCached: 10,
  });

  assert.deepEqual(merged.map(m => m.id), ['d5', 'd3', 'd2', 'd1']);
  assert.equal(merged[0].val, 'fresh-d5');
  assert.equal(merged.some(m => m.id === 'd4-voided'), false);

  // When authoritative snapshot has fewer docs than limit, cached ghosts are completely cleared
  const fullSmallDb = mergeLiveTailWithCachedDocs({
    liveDocs: [live[0]],
    cachedDocs: cached,
    liveLimit: 5,
    isAuthoritative: true,
  });
  assert.deepEqual(fullSmallDb.map(m => m.id), ['d5']);
});

const makeDue = (overrides: Partial<DueRecord> & { id: string; created_at: string }): DueRecord => ({
  receipt_number: `REC-${overrides.id}`,
  customer_name: 'Customer',
  customer_phone: '01711111111',
  variant_id: 'var-1',
  sku: 'SKU-1',
  product_name: 'Item',
  quantity: 1,
  total_bill_bdt: 1000,
  paid_amount_bdt: 500,
  initial_due_bdt: 500,
  due_amount_bdt: 500,
  payment_method: 'CASH',
  status: 'PENDING',
  payments: [],
  updated_at: overrides.created_at,
  ...overrides,
});

test('mergeDuesWithCache keeps old unpaid dues, retains older paid history, and drops deleted unpaid ghosts', () => {
  const oldUnpaid = makeDue({ id: 'due-old-unpaid', created_at: '2026-01-05T10:00:00Z', status: 'PARTIAL', due_amount_bdt: 300 });
  const recentPaid = makeDue({ id: 'due-recent-paid', created_at: '2026-12-03T10:00:00Z', status: 'PAID', due_amount_bdt: 0, paid_amount_bdt: 1000 });
  const olderPaid = makeDue({ id: 'due-older-paid', created_at: '2026-02-01T10:00:00Z', status: 'PAID', due_amount_bdt: 0, paid_amount_bdt: 1000 });
  const deletedOldUnpaid = makeDue({ id: 'due-deleted-ghost', created_at: '2026-01-01T10:00:00Z', status: 'PENDING', due_amount_bdt: 200 });

  const merged = mergeDuesWithCache({
    unpaidDocs: [oldUnpaid],
    recentDocs: [recentPaid],
    cachedDocs: [recentPaid, olderPaid, oldUnpaid, deletedOldUnpaid],
    recentLimit: 1,
    isUnpaidAuthoritative: true,
    isRecentAuthoritative: true,
    maxCached: 10,
  });

  assert.deepEqual(merged.map(d => d.id), ['due-recent-paid', 'due-older-paid', 'due-old-unpaid']);
});

test('trimRetainedReceiptsForCache keeps newest receipts within cap', () => {
  const map: Record<string, PopulatedThermalReceiptState> = {};
  for (let i = 1; i <= 5; i++) {
    const id = `REC-00000${i}`;
    map[id] = {
      uniqueBillRecordNo: id,
      productNameOrSP: 'Panjabi',
      sku: 'SKU',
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
      formattedDate: '2026-12-03',
      totalLinePrice: 1000,
      timestampMs: i * 1000,
    };
  }
  const trimmed = trimRetainedReceiptsForCache(map, 2);
  assert.deepEqual(Object.keys(trimmed).sort(), ['REC-000004', 'REC-000005']);
});
